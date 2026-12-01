"""Paired Chrome bridge HTTP API.

This router owns pairing, bridge device management, bridge status and browser
snapshot ingestion. Product inventory/business endpoints remain in
:mod:`app.product_api`.
"""

from __future__ import annotations

import os
import re
import secrets
import uuid
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select

from app import billing, db, jobs, models
from app.auth import (
    RequestContext,
    extension_context,
    rate_limiter,
    require_context,
    require_write_context,
    token_hash,
    utcnow,
)
from app.bridge_package import extension_source_version
from app.constants import Channel, ListingStatus
from app.product_models import ExtensionCredential, ExtensionPairing
from app.workspace_ingest import record_favourites_checkpoint, record_workspace_snapshot
from app.vinted_publication import recover_publication_evidence

router = APIRouter()
APP_NAME = os.getenv("APP_NAME", "Reseller Dashboard").strip() or "Reseller Dashboard"


class PairingCompleteRequest(BaseModel):
    code: str
    extension_version: str | None = None
    device_name: str = "Chrome"


class WorkspaceBrowserSyncPayload(BaseModel):
    collected_at: float
    current_user: dict[str, Any]
    listings: list[dict[str, Any]]
    notifications: list[dict[str, Any]]
    orders: list[dict[str, Any]]
    # Optional so older bridge releases remain compatible during an in-place
    # extension update.
    favourites: list[dict[str, Any]] = Field(default_factory=list)
    favourites_complete: bool = False
    favourites_state: str | None = None
    favourites_reported: int | None = Field(default=None, ge=0)
    collection_id: str | None = Field(default=None, max_length=100)
    collection_started_at: float | None = None
    market_results: list[dict[str, Any]] = Field(default_factory=list)
    extension_version: str | None = None
    inventory_complete: bool = False


def validate_collection_started_at(value: float | None) -> None:
    if value is not None and not utcnow().timestamp() - 1800 <= value <= utcnow().timestamp() + 30:
        raise HTTPException(status_code=422, detail="Invalid or expired collection start")


@router.post("/api/extension/collection-start")
def collection_start(context: RequestContext = Depends(extension_context)):
    if not billing.workspace_can_write(context.workspace):
        raise HTTPException(status_code=402, detail="Workspace is read-only")
    return {"ok": True, "started_at": utcnow().timestamp(), "collection_id": uuid.uuid4().hex}


class FavouritesCheckpointRequest(BaseModel):
    favourites: list[dict[str, Any]] = Field(min_length=1, max_length=2880)
    favourites_reported: int | None = Field(default=None, ge=0)
    details_only: bool = False
    collection_id: str | None = Field(default=None, max_length=100)
    collection_started_at: float | None = None


@router.post("/api/extension/favourites-checkpoint")
def extension_favourites_checkpoint(
    payload: FavouritesCheckpointRequest,
    context: RequestContext = Depends(extension_context),
):
    if not billing.workspace_can_write(context.workspace):
        raise HTTPException(status_code=402, detail="Workspace is read-only until the subscription is active or trialing")
    validate_collection_started_at(payload.collection_started_at)
    return record_favourites_checkpoint(
        context.workspace.id,
        {**payload.model_dump(), "collected_at": utcnow().timestamp()},
    )


class ListingAgeUpdate(BaseModel):
    external_id: str
    listed_age_seconds: int = Field(ge=0)
    listed_age_text: str | None = None
    observed_at: float | None = None


class ListingAgeBatchRequest(BaseModel):
    ages: list[ListingAgeUpdate] = Field(default_factory=list, max_length=100)


def _serialize_workspace(workspace: models.Workspace) -> dict[str, Any]:
    return {
        "id": str(workspace.id),
        "name": workspace.name,
        "slug": workspace.slug,
        "billing_status": workspace.billing_status,
        "trial_ends_at": (
            workspace.trial_ends_at.isoformat() if workspace.trial_ends_at else None
        ),
        "settings": dict(workspace.settings or {}),
    }


@router.post("/api/app/extension/pairings")
def start_pairing(context: RequestContext = Depends(require_write_context)):
    raw = "-".join((secrets.token_hex(2).upper(), secrets.token_hex(2).upper()))
    with db.session_scope() as session:
        session.add(
            ExtensionPairing(
                workspace_id=context.workspace.id,
                user_id=context.user.id,
                code_hash=token_hash(raw),
                expires_at=utcnow() + timedelta(minutes=10),
            )
        )
    return {"code": raw, "expires_in_seconds": 600}


@router.get("/api/app/extension/devices")
def extension_devices(context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        rows = session.execute(
            select(ExtensionCredential)
            .where(ExtensionCredential.workspace_id == context.workspace.id)
            .order_by(ExtensionCredential.created_at.desc())
        ).scalars().all()
    latest = extension_source_version()
    return {
        "latest_version": latest,
        "download_url": f"/downloads/reseller-chrome-bridge-v{latest}.zip",
        "devices": [
            {
                "id": str(row.id),
                "name": row.name,
                "extension_version": row.extension_version,
                "last_seen_at": row.last_seen_at.isoformat() if row.last_seen_at else None,
                "revoked": row.revoked_at is not None,
                "created_at": row.created_at.isoformat(),
            }
            for row in rows
        ],
    }


@router.delete("/api/app/extension/devices/{credential_id}")
def revoke_extension(
    credential_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    with db.session_scope() as session:
        row = session.get(ExtensionCredential, credential_id)
        if row is None or row.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Extension device not found")
        row.revoked_at = utcnow()
    return {"ok": True}


@router.post("/api/extension/pair")
def complete_pairing(payload: PairingCompleteRequest, request: Request):
    ip = request.client.host if request.client else "unknown"
    rate_limiter.check(f"extension-pair:{ip}", limit=20, window_seconds=900)
    code = payload.code.strip().upper()
    now = utcnow()
    with db.session_scope() as session:
        pairing = session.execute(
            select(ExtensionPairing).where(
                ExtensionPairing.code_hash == token_hash(code),
                ExtensionPairing.claimed_at.is_(None),
                ExtensionPairing.expires_at > now,
            )
        ).scalar_one_or_none()
        if pairing is None:
            raise HTTPException(status_code=400, detail="Pairing code is invalid or expired")

        workspace = session.get(models.Workspace, pairing.workspace_id)
        if workspace is None or not billing.workspace_can_write(workspace):
            raise HTTPException(
                status_code=402,
                detail="Workspace is read-only until the subscription is active or trialing",
            )

        raw_token = secrets.token_urlsafe(42)
        credential = ExtensionCredential(
            workspace_id=pairing.workspace_id,
            user_id=pairing.user_id,
            name=(payload.device_name or "Chrome")[:200],
            token_hash=token_hash(raw_token),
            extension_version=payload.extension_version,
            last_seen_at=now,
        )
        session.add(credential)
        pairing.claimed_at = now
        session.flush()
        workspace_name = workspace.name

    return {
        "ok": True,
        "token": raw_token,
        "workspace": workspace_name,
        "app_name": APP_NAME,
    }


@router.post("/api/extension/listing-ages")
def extension_listing_ages(
    payload: ListingAgeBatchRequest,
    context: RequestContext = Depends(extension_context),
):
    if not billing.workspace_can_write(context.workspace):
        raise HTTPException(
            status_code=402,
            detail="Workspace is read-only until the subscription is active or trialing",
        )

    updates = {
        str(row.external_id).strip(): row
        for row in payload.ages
        if str(row.external_id).strip()
    }
    if not updates:
        return {"ok": True, "updated": 0, "missing": []}

    with db.session_scope() as session:
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.channel == "vinted",
                models.ChannelListing.external_id.in_(list(updates)),
            )
        ).scalars().all()
        seen: set[str] = set()
        now = utcnow()
        for listing in listings:
            row = updates.get(str(listing.external_id))
            if row is None:
                continue
            extra = dict(listing.extra or {})
            extra["listed_age_seconds"] = int(row.listed_age_seconds)
            extra["listed_age_source"] = "vinted_page_uploaded"
            extra["listed_age_text"] = (
                str(row.listed_age_text or "").strip()[:200] or None
            )
            extra["listed_age_observed_at"] = now.isoformat()
            listing.extra = extra
            listing.last_seen_at = max(listing.last_seen_at, now)
            seen.add(str(listing.external_id))

        if context.extension is not None:
            extension = session.get(ExtensionCredential, context.extension.id)
            if extension is not None:
                extension.last_seen_at = now

    return {
        "ok": True,
        "updated": len(seen),
        "missing": sorted(set(updates) - seen),
    }


@router.get("/api/extension/listing-age-evidence")
def extension_listing_age_evidence(context: RequestContext = Depends(extension_context)):
    """Only verified publication evidence for the paired workspace's Vinted listings."""
    with db.session_scope() as session:
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.channel == Channel.VINTED,
                models.ChannelListing.status.in_(("active", "reserved", "hidden", "draft")),
            )
        ).scalars().all()
        evidence = recover_publication_evidence(session, listings)
        return {
            "ages": {
                str(row.external_id): evidence[row.id]
                for row in listings if row.id in evidence
            },
        }


@router.get("/api/extension/status")
def extension_status(context: RequestContext = Depends(extension_context)):
    latest = extension_source_version()
    return {
        "ok": True,
        "workspace": _serialize_workspace(context.workspace),
        "app_name": APP_NAME,
        "latest_version": latest,
        "installed_version": (
            context.extension.extension_version if context.extension else None
        ),
    }


class BridgeHeartbeatRequest(BaseModel):
    extension_version: str = Field(max_length=23)


@router.post("/api/extension/heartbeat")
def extension_heartbeat(
    payload: BridgeHeartbeatRequest,
    context: RequestContext = Depends(extension_context),
):
    """Report the actual running version without collecting Vinted data."""
    if not re.fullmatch(r"[0-9]{1,5}(?:\.[0-9]{1,5}){0,3}", payload.extension_version):
        raise HTTPException(status_code=422, detail="Invalid bridge version")
    if context.extension is None:
        raise HTTPException(status_code=401, detail="Bridge credential required")
    with db.session_scope() as session:
        row = session.get(ExtensionCredential, context.extension.id)
        if row is None or row.revoked_at is not None:
            raise HTTPException(status_code=401, detail="Bridge credential revoked")
        row.extension_version = payload.extension_version
        row.last_seen_at = utcnow()
    return {"ok": True, "latest_version": extension_source_version()}


@router.post("/api/extension/browser-sync")
def extension_browser_sync(
    payload: WorkspaceBrowserSyncPayload,
    context: RequestContext = Depends(extension_context),
):
    if not billing.workspace_can_write(context.workspace):
        raise HTTPException(
            status_code=402,
            detail="Workspace is read-only until the subscription is active or trialing",
        )

    validate_collection_started_at(payload.collection_started_at)
    data = payload.model_dump()
    version = payload.extension_version or (
        context.extension.extension_version if context.extension else None
    )
    result = record_workspace_snapshot(
        context.workspace.id,
        data,
        extension_version=version,
    )

    # BIBLIO has been retired. Vinted updates must never create FTP jobs.

    if context.extension is not None and version:
        with db.session_scope() as session:
            row = session.get(ExtensionCredential, context.extension.id)
            if row is not None:
                row.extension_version = version
                row.last_seen_at = utcnow()

    return {
        "ok": True,
        **result,

    }
