"""Workspace-scoped product API.

Inventory, sales, analytics, connector and account endpoints live here.
Chrome bridge pairing/sync endpoints are owned by :mod:`app.bridge_api`.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode, urlsplit

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, StrictInt
from sqlalchemy import and_, func, select, update
from sqlalchemy.orm import aliased, defer

from app import billing, db, jobs, listing_assistant, models, stock_intake, store_stock_audit, learning_data
from app.category_fields import edit_attribute, public_table_attributes
from app.stock_relations import record_physical_quantity, confirm_physical_relation, is_physical, is_provisional
from app.diagnostics import build_bundle, recent_logs, redact_text
from app.bridge_package import extension_source_version
from app.vinted_publication import recover_publication_evidence
from app import vinted_favourites as favourite_exports
from app.connectors.development import contract as marketplace_contract
from app.marketplace_operations import (
    queue_operation, retry_operation, serialize as serialize_marketplace_operation,
    start_inline, complete_operation, fail_operation,
)
from app.product_models import MarketplaceOperation, CrossChannelAction, ListingIntervention
from app.listing_performance import change_history
from app.product_models import SellerWorkflowState
from app.reseller_models import RestorationRecord, SourcingAssessment, RestorationPhoto
from app.seller_workflows import states_for, shipping_rows, preparation_rows, operational_tasks, visible_tasks, validate_preparation_stage

from app.auth import (
    RequestContext,
    clear_session_cookies,
    extension_context,
    create_session,
    hash_password,
    rate_limiter,
    require_context,
    require_write_context,
    set_session_cookies,
    token_hash,
    utcnow,
    verify_password,
)
from app.constants import (
    BillingStatus,
    Channel,
    ChannelAccountStatus,
    ItemCategory,
    ItemStatus,
    ListingStatus,
    MembershipRole,
    SyncRunStatus,
    KNOWN_ITEM_CATEGORIES,
)
from app.connectors.base import Capability, connector_catalog
from app.connectors.hosted import (
    _trusted_vinted_image_url,
    exchange_etsy_authorization_code,
    ebay_configured,
    has_credentials as has_workspace_connector_credentials,
    test_ebay_workspace,
    test_bigcommerce_workspace,
    test_depop_workspace,
    test_etsy_workspace,
    test_shopify_workspace,
    test_squarespace_workspace,
    test_wix_workspace,
    test_woocommerce_workspace,
    update_woocommerce_workspace_stock,
    read_woocommerce_workspace_stock,
    update_shopify_workspace_stock,
    read_shopify_workspace_stock,
)
from app.connectors.wix_stock import read_wix_workspace_stock, update_wix_workspace_stock
from app.connectors.wix_price import read_wix_workspace_price, update_wix_workspace_price
from app.connectors.woocommerce_price import read_woocommerce_workspace_price, update_woocommerce_workspace_price
from app.connectors.woocommerce_content import read_woocommerce_workspace_content, update_woocommerce_workspace_content
from app.connectors.woocommerce_close import (
    read_woocommerce_workspace_publication, unpublish_woocommerce_workspace_product,
)
from app.connectors.shopify_close import (
    read_shopify_workspace_publication, unpublish_shopify_workspace_product,
)
from app import listing_content
from app.connectors.shopify_price import read_shopify_workspace_price, update_shopify_workspace_price
from app.connectors.workspace_sync import recompute_inventory_item
from app import cross_listing, vestiaire
from app.cross_channel import (
    acknowledge_manual_action,
    reconcile_sale_state,
    retry_action,
    serialize_actions,
    unlinked_sale_reconciliation,
)
from app.crypto import decrypt_json, encrypt_json, using_derived_key
from app.import_export import (
    apply_inventory_import,
    inventory_export_rows,
    parse_table,
    preview_inventory_import,
    EXPORT_HEADERS,
    render_csv,
    render_xlsx,
    suggest_mapping,
)
from app.product_models import (
    AuthSession,
    ConnectorCredential,
    ExportJob,
    ExtensionCredential,
    ImportJob,
    MappingPreset,
    BackgroundJob,
)
from app.reconciliation import apply_reconciliation_merges, reconciliation_suggestions
from app.purchase_costs import apply_purchase_cost, purchase_cost_suggestions
from app.book_costs import LISTING_COST_SETTING, LEGACY_BOOK_COST_SETTING, effective_item_cost
from app.runtime_config import is_production, public_app_origin, safe_runtime_summary
from app.stock_policy import sale_counts_as_sold
from app.sale_costs import (
    sale_acquisition_cost, sale_book_quantity, record_sale_acquisition_cost,
    record_sale_book_quantity,
)
from app.strategy import strategy_settings
from app.vinted_analytics import build_vinted_analytics, daily_snapshot_series
import json
from app.workspace_bootstrap import (
    BOOTSTRAP_OWNER_EMAIL,
    get_or_create_channel_account,
)


from app.reseller_tools import router as reseller_router, inventory_financial_fields

router = APIRouter()
from app.photo_api import router as photo_router
router.include_router(reseller_router)
router.include_router(photo_router)
APP_NAME = os.getenv("APP_NAME", "Reseller Dashboard").strip() or "Reseller Dashboard"


ETSY_OAUTH_SCOPES = ("listings_r", "transactions_r")
ETSY_OAUTH_CALLBACK_PATH = "/api/app/connectors/etsy/oauth/callback"

CONNECTOR_PREFILL_KEYS: dict[str, tuple[str, ...]] = {
    Channel.EBAY: ("client_id", "site_id", "compatibility_level"),
    Channel.ETSY: ("keystring", "shop_id", "order_days", "currency"),
    Channel.WOOCOMMERCE: ("store_url", "order_days", "currency"),
    Channel.SHOPIFY: ("store_domain", "api_version", "order_days", "currency"),
    Channel.BIGCOMMERCE: ("store_hash", "order_days", "currency"),
    Channel.SQUARESPACE: ("order_days", "currency"),
    Channel.WIX: ("site_id", "order_days", "currency"),
    Channel.DEPOP: ("environment", "order_days", "currency"),
}
ETSY_OAUTH_TTL = timedelta(minutes=10)


def _etsy_oauth_redirect_uri() -> str | None:
    origin = public_app_origin()
    return f"{origin}{ETSY_OAUTH_CALLBACK_PATH}" if origin else None


def _etsy_oauth_authorized(values: dict[str, Any]) -> bool:
    return bool(
        str(values.get("oauth_token") or "").strip()
        or str(values.get("refresh_token") or "").strip()
    )


def _etsy_pkce_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


class RegisterRequest(BaseModel):
    email: str
    password: str
    display_name: str | None = None
    workspace_name: str | None = None


class LoginRequest(BaseModel):
    email: str
    password: str


class DiagnosticsDownloadRequest(BaseModel):
    browser_logs: list[dict[str, Any]] = Field(default_factory=list, max_length=1000)


class InventoryCreateRequest(BaseModel):
    sku: str
    title: str
    category: str = ItemCategory.GENERAL
    quantity: int = 1
    condition: str | None = None
    cost_cents: int | None = None
    currency: str = "EUR"
    location: str | None = None
    notes: str | None = None
    attributes: dict[str, Any] = Field(default_factory=dict)


class InventoryPatchRequest(BaseModel):
    title: str | None = None
    category: str | None = None
    quantity: int | None = None
    condition: str | None = None
    cost_cents: int | None = None
    currency: str | None = None
    location: str | None = None
    notes: str | None = None
    status: str | None = None
    attributes: dict[str, Any] | None = None


class InventoryFieldRequest(BaseModel):
    field: str = Field(min_length=1, max_length=64)
    value: str | None = Field(default=None, max_length=500)


class ContentFieldsRequest(BaseModel):
    fields: list[str] = Field(min_length=1, max_length=2)


class InventoryBulkRequest(BaseModel):
    item_ids: list[uuid.UUID]
    quantity: StrictInt | None = Field(default=None, ge=0, le=100000)
    attribute_fields: dict[str, str | None] | None = None
    category: str | None = None
    condition: str | None = None
    cost_cents: int | None = None
    default_price_cents: int | None = None
    currency: str | None = None
    location: str | None = None
    status: str | None = None


class InventoryAverageCostRequest(BaseModel):
    cost_cents: int = Field(ge=0)
    currency: str = "EUR"
    scope: str = "active"
    overwrite_existing: bool = False
    preview: bool = True


class QuickListingCreateRequest(BaseModel):
    sku: str | None = None
    title: str
    description: str = ""
    category: str = ItemCategory.GENERAL
    item_type: str | None = None
    brand: str | None = None
    size: str | None = None
    colour: str | None = None
    material: str | None = None
    condition: str | None = None
    barcode: str | None = None
    author: str | None = None
    isbn: str | None = None
    subtitle: str | None = None
    publisher: str | None = None
    edition: str | None = None
    binding: str | None = None
    language: str | None = None
    publish_date: str | None = None
    publication_year: int | None = None
    pages: int | None = Field(default=None, ge=0)
    measurements: str | None = None
    waist_cm: str | None = None
    inside_leg_cm: str | None = None
    pit_to_pit_cm: str | None = None
    length_cm: str | None = None
    price_cents: int
    cost_cents: int | None = None
    currency: str = "EUR"
    location: str | None = None
    notes: str | None = None
    photo_count: int = 0
    analysis_used: bool = False


class CrossListPublishRequest(BaseModel):
    source_listing_id: uuid.UUID | None = None
    title: str | None = None
    description: str | None = None
    price_cents: int | None = Field(default=None, ge=0)


class VestiaireManualRequest(BaseModel):
    action: str
    source_listing_id: uuid.UUID | None = None
    title: str | None = Field(default=None, max_length=500)
    description: str | None = Field(default=None, max_length=20000)
    brand: str | None = Field(default=None, max_length=200)
    category: str | None = Field(default=None, max_length=200)
    subcategory: str | None = Field(default=None, max_length=200)
    condition: str | None = Field(default=None, max_length=200)
    size: str | None = Field(default=None, max_length=200)
    colour: str | None = Field(default=None, max_length=200)
    material: str | None = Field(default=None, max_length=200)
    measurements: str | None = Field(default=None, max_length=2000)
    price_cents: int | None = Field(default=None, gt=0, le=100000000)
    external_id: str | None = Field(default=None, max_length=30)
    url: str | None = Field(default=None, max_length=1000)
    order_reference: str | None = Field(default=None, max_length=200)
    sale_cents: int | None = Field(default=None, gt=0, le=100000000)


class BarcodeLookupRequest(BaseModel):
    code: str


class StockIntakeItemRequest(BaseModel):
    sku: str | None = None
    barcode: str | None = None
    barcode_format: str | None = None
    title: str
    category: str = ItemCategory.GENERAL
    condition: str | None = None
    cost_cents: int | None = Field(default=None, ge=0)
    price_cents: int | None = Field(default=None, ge=0)
    currency: str = "EUR"
    location: str | None = None
    notes: str | None = None
    author: str | None = None
    isbn: str | None = None
    publisher: str | None = None
    edition: str | None = None
    subtitle: str | None = None
    binding: str | None = None
    language: str | None = None
    publish_date: str | None = None
    publication_year: int | None = None
    pages: int | None = Field(default=None, ge=0)
    cover_url: str | None = None
    source_url: str | None = None


class StockIntakeBatchRequest(BaseModel):
    items: list[StockIntakeItemRequest] = Field(min_length=1, max_length=100)


class OnboardingRequest(BaseModel):
    primary_category: str | None = None
    completed: bool | None = None


class ListingLinkRequest(BaseModel):
    listing_id: str


class ReconciliationMergeInstruction(BaseModel):
    target_item_id: uuid.UUID
    source_item_id: uuid.UUID


class ReconciliationApplyRequest(BaseModel):
    merges: list[ReconciliationMergeInstruction]


class SaleLinkRequest(BaseModel):
    inventory_item_id: uuid.UUID


class PurchaseCostApplyRequest(BaseModel):
    inventory_item_id: uuid.UUID
    cost_cents: int = Field(ge=0)


class SaleAcquisitionCostRequest(BaseModel):
    cost_cents: int | None = Field(default=None, ge=0)


class SaleBookQuantityRequest(BaseModel):
    quantity: int | None = Field(default=None, ge=1, le=1000)


class SaleAverageCostRequest(BaseModel):
    cost_cents: int = Field(ge=0)
    currency: str = "EUR"
    scope: str = "all"
    overwrite_existing: bool = False
    assume_one_when_unknown: bool = False
    preview: bool = True


class MappingPresetRequest(BaseModel):
    name: str
    direction: str = "import"
    file_type: str = "csv"
    mapping: dict[str, str]
    options: dict[str, Any] = Field(default_factory=dict)


class ConnectorCredentialsRequest(BaseModel):
    values: dict[str, str]


class SettingsRequest(BaseModel):
    name: str | None = None
    settings: dict[str, Any] | None = None
    default_listing_cost_cents: int | None = Field(default=None, ge=0, le=10_000_000)
    bundle_discount_bps: int | None = Field(default=None,ge=0,le=10000)
    # Older clients may still submit the previous field until they refresh.
    default_book_cost_cents: int | None = Field(default=None, ge=0, le=10_000_000)


class DeleteWorkspaceRequest(BaseModel):
    confirm: str


def _slug(text: str) -> str:
    value = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return value[:180] or "workspace"


def _unique_slug(session, wanted: str) -> str:
    base = _slug(wanted)
    candidate = base
    suffix = 2
    while session.execute(
        select(models.Workspace.id).where(models.Workspace.slug == candidate)
    ).scalar_one_or_none() is not None:
        candidate = f"{base}-{suffix}"
        suffix += 1
    return candidate


def _serialize_workspace(workspace: models.Workspace) -> dict[str, Any]:
    return {
        "id": str(workspace.id),
        "name": workspace.name,
        "slug": workspace.slug,
        "billing_status": workspace.billing_status,
        "trial_ends_at": workspace.trial_ends_at.isoformat() if workspace.trial_ends_at else None,
        "settings": dict(workspace.settings or {}),
    }


def _effective_item_ask(item: models.InventoryItem, listings: list[models.ChannelListing] | None = None):
    from app.reseller_economics import effective_ask
    return effective_ask(item,listings or [])


def _serialize_item(item: models.InventoryItem, listings: list[models.ChannelListing] | None = None) -> dict[str, Any]:
    rows = list(listings or [])
    attributes = dict(item.attributes or {})
    default_price = attributes.get("default_price_cents")
    effective_ask, effective_ask_source = _effective_item_ask(item, rows)
    cost, cost_source = effective_item_cost(item, item.workspace.settings)
    if item.cost_cents is None and cost_source == "default_listing":
        attributes["cost_source"] = "default_listing"
    potential_margin = (
        int(effective_ask) - int(cost)
        if effective_ask is not None and cost is not None
        else None
    )
    return {
        "id": str(item.id),
        "sku": item.sku,
        "title": item.title,
        "category": item.category,
        "quantity": item.quantity,
        "stock_authority": ("physical" if is_physical(item) else "provisional" if is_provisional(item) else "legacy"),
        "relation_confirmed_at": attributes.get("relationship_confirmed_at"),
        "condition": item.condition,
        "cost_cents": cost,
        "recorded_cost_cents": item.cost_cents,
        "cost_source": cost_source,
        "default_price_cents": default_price,
        "effective_ask_cents": effective_ask,
        "effective_ask_source": effective_ask_source,
        "potential_margin_cents": potential_margin,
        "currency": item.currency,
        "location": item.location,
        "notes": item.notes,
        "status": item.status,
        "attributes": attributes,
        "created_at": item.created_at.isoformat() if item.created_at else None,
        "updated_at": item.updated_at.isoformat() if item.updated_at else None,
        "listings": [
            {
                "id": str(row.id),
                "channel": row.channel,
                "external_id": row.external_id,
                "external_sku": row.external_sku,
                "title": row.title,
                "price_cents": row.price_cents,
                "currency": row.currency,
                "status": row.status,
                "url": row.url,
                "quantity": row.quantity,
                "last_seen_at": row.last_seen_at.isoformat() if row.last_seen_at else None,
            }
            for row in rows
        ],
    }


def _csrf_from_request(request: Request) -> str | None:
    return request.cookies.get("reseller_csrf")


@router.post("/api/auth/register")
def register(payload: RegisterRequest, request: Request, response: Response):
    ip = request.client.host if request.client else "unknown"
    rate_limiter.check(f"register:{ip}", limit=8, window_seconds=3600)
    email = payload.email.strip().lower()
    if "@" not in email or len(email) > 320:
        raise HTTPException(status_code=400, detail="Enter a valid email address")
    try:
        hashed = hash_password(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with db.session_scope() as session:
        user = session.execute(select(models.User).where(models.User.email == email)).scalar_one_or_none()
        if user is not None and user.hashed_password:
            raise HTTPException(status_code=409, detail="An account with this email already exists")

        if user is None:
            # Fresh self-hosted installs often already contain the unclaimed
            # bootstrap owner created by the legacy migration.  Adopt that
            # account on the first real registration so historical data stays
            # attached instead of creating an unrelated empty workspace.
            password_users = session.execute(
                select(func.count(models.User.id)).where(models.User.hashed_password.is_not(None))
            ).scalar_one()
            placeholder = None
            if int(password_users or 0) == 0:
                placeholder = session.execute(
                    select(models.User).where(
                        models.User.email == BOOTSTRAP_OWNER_EMAIL,
                        models.User.hashed_password.is_(None),
                    )
                ).scalar_one_or_none()
            if placeholder is not None:
                placeholder.email = email
                user = placeholder
            else:
                user = models.User(email=email, is_active=True)
                session.add(user)
                session.flush()

        user.hashed_password = hashed
        user.display_name = payload.display_name or user.display_name or email.split("@", 1)[0]

        membership = session.execute(
            select(models.Membership).where(models.Membership.user_id == user.id)
        ).scalars().first()
        if membership is None:
            name = (payload.workspace_name or f"{user.display_name}'s workspace").strip()
            billing_status, trial_ends_at = billing.new_workspace_billing()
            workspace = models.Workspace(
                name=name,
                slug=_unique_slug(session, name),
                is_personal=True,
                billing_status=billing_status,
                trial_ends_at=trial_ends_at,
                settings={
                    "onboarding": {
                        "completed": False,
                        "primary_category": None,
                    }
                },
            )
            session.add(workspace)
            session.flush()
            session.add(
                models.Membership(
                    user_id=user.id,
                    workspace_id=workspace.id,
                    role=MembershipRole.OWNER,
                )
            )
        session.flush()
        session.expunge(user)

    raw, csrf = create_session(user, request)
    set_session_cookies(response, raw, csrf)
    return {"ok": True, "email": user.email, "csrf_token": csrf}


@router.post("/api/auth/login")
def login(payload: LoginRequest, request: Request, response: Response):
    ip = request.client.host if request.client else "unknown"
    rate_limiter.check(f"login:{ip}:{payload.email.lower()}", limit=10, window_seconds=900)
    email = payload.email.strip().lower()
    with db.session_scope() as session:
        user = session.execute(select(models.User).where(models.User.email == email)).scalar_one_or_none()
        if user is None or not verify_password(payload.password, user.hashed_password) or not user.is_active:
            raise HTTPException(status_code=401, detail="Invalid email or password")
        session.expunge(user)
    raw, csrf = create_session(user, request)
    set_session_cookies(response, raw, csrf)
    return {"ok": True, "email": user.email, "csrf_token": csrf}


@router.post("/api/auth/logout")
def logout(request: Request, response: Response):
    raw = request.cookies.get("reseller_session")
    if raw:
        with db.session_scope() as session:
            auth_session = session.execute(
                select(AuthSession).where(AuthSession.token_hash == token_hash(raw))
            ).scalar_one_or_none()
            if auth_session is not None:
                session.delete(auth_session)
    clear_session_cookies(response)
    return {"ok": True}


@router.get("/api/auth/me")
def me(request: Request, context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        rows = session.execute(
            select(models.Membership, models.Workspace)
            .join(models.Workspace, models.Workspace.id == models.Membership.workspace_id)
            .where(models.Membership.user_id == context.user.id)
            .order_by(models.Membership.created_at)
        ).all()
    return {
        "user": {
            "id": str(context.user.id),
            "email": context.user.email,
            "display_name": context.user.display_name,
        },
        "workspace": _serialize_workspace(context.workspace),
        "workspaces": [
            {**_serialize_workspace(workspace), "role": membership.role}
            for membership, workspace in rows
        ],
        "csrf_token": _csrf_from_request(request),
        "app_name": APP_NAME,
        "bridge_version": extension_source_version(),
        "billing": {
            "enabled": billing.BILLING_ENABLED,
            **billing.write_access(context.workspace),
        },
    }


@router.get("/api/app/onboarding")
def onboarding(context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        inventory_count = session.execute(
            select(func.count(models.InventoryItem.id)).where(
                models.InventoryItem.workspace_id == context.workspace.id
            )
        ).scalar_one()
        active_devices = session.execute(
            select(func.count(ExtensionCredential.id)).where(
                ExtensionCredential.workspace_id == context.workspace.id,
                ExtensionCredential.revoked_at.is_(None),
            )
        ).scalar_one()
        accounts = session.execute(
            select(models.ChannelAccount).where(
                models.ChannelAccount.workspace_id == context.workspace.id
            )
        ).scalars().all()
        connected_channels = sorted({
            account.channel
            for account in accounts
            if account.status == ChannelAccountStatus.CONNECTED
        })
        suggestions = reconciliation_suggestions(session, context.workspace.id)

    workspace_settings = dict(context.workspace.settings or {})
    saved = dict(workspace_settings.get("onboarding") or {})
    explicit = bool(saved)
    completed = bool(saved.get("completed")) if explicit else bool(inventory_count)
    saved_category = saved.get("primary_category")
    primary_category = str(saved_category or ItemCategory.GENERAL)
    if primary_category not in {*KNOWN_ITEM_CATEGORIES, "mixed"}:
        primary_category = ItemCategory.GENERAL

    return {
        "completed": completed,
        "primary_category": primary_category,
        "existing_workspace": not explicit and bool(inventory_count),
        "inventory_count": int(inventory_count or 0),
        "connected_channels": connected_channels,
        "vinted_bridge_paired": bool(active_devices),
        "reconciliation_count": len(suggestions),
        "steps": {
            "choose_category": saved_category in {*KNOWN_ITEM_CATEGORIES, "mixed"},
            "stock_loaded": bool(inventory_count),
            "marketplace_connected": bool(active_devices or connected_channels),
            "matches_reviewed": not bool(suggestions),
        },
    }


@router.put("/api/app/onboarding")
def update_onboarding(
    payload: OnboardingRequest,
    context: RequestContext = Depends(require_write_context),
):
    allowed = {*KNOWN_ITEM_CATEGORIES, "mixed"}
    if payload.primary_category is not None and payload.primary_category not in allowed:
        raise HTTPException(status_code=400, detail="Unknown primary inventory category")
    with db.session_scope() as session:
        workspace = session.get(models.Workspace, context.workspace.id)
        settings = dict(workspace.settings or {})
        onboarding = dict(settings.get("onboarding") or {})
        if payload.primary_category is not None:
            onboarding["primary_category"] = payload.primary_category
        if payload.completed is not None:
            onboarding["completed"] = bool(payload.completed)
        settings["onboarding"] = onboarding
        workspace.settings = settings
        session.flush()
        result = dict(onboarding)
    return {"ok": True, "onboarding": result}


@router.get("/api/app/inventory")
def inventory(
    q: str = "",
    status: str = "",
    category: str = "",
    context: RequestContext = Depends(require_context),
):
    with db.session_scope() as session:
        query = select(models.InventoryItem).where(
            models.InventoryItem.workspace_id == context.workspace.id
        )
        if status:
            query = query.where(models.InventoryItem.status == status)
        if category:
            query = query.where(models.InventoryItem.category == category)
        if q.strip():
            needle = f"%{q.strip()}%"
            query = query.where(
                models.InventoryItem.title.ilike(needle) | models.InventoryItem.sku.ilike(needle)
            )
        items = session.execute(query.order_by(models.InventoryItem.updated_at.desc()).limit(5000)).scalars().all()
        ids = [item.id for item in items]
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.inventory_item_id.in_(ids) if ids else False,
            )
        ).scalars().all() if ids else []
        by_item: dict[uuid.UUID, list[models.ChannelListing]] = {}
        for listing in listings:
            if listing.inventory_item_id:
                by_item.setdefault(listing.inventory_item_id, []).append(listing)
        serialized = [_serialize_item(item, by_item.get(item.id, [])) for item in items]
        inventory_financial_fields(session, context.workspace.id, items, serialized)
        return {"items": serialized, "count": len(items)}


def _listing_age_fields(listing, extra, now):
    listed_at = extra.get("listed_at")
    listed_at_source = (
        str(extra.get("listed_at_source") or "vinted")
        if listed_at
        else None
    )
    listed_age_seconds = None
    age_source = str(extra.get("listed_age_source") or "").strip()
    raw_age = extra.get("listed_age_seconds")
    trusted_relative_age = (
        listing.channel != Channel.VINTED
        or age_source.startswith("vinted_page")
    )
    try:
        if trusted_relative_age and raw_age not in (None, ""):
            listed_age_seconds = max(0, int(float(raw_age)))
            observed_raw = extra.get("listed_age_observed_at")
            if observed_raw:
                observed = datetime.fromisoformat(
                    str(observed_raw).replace("Z", "+00:00")
                )
                if observed.tzinfo is None:
                    observed = observed.replace(tzinfo=timezone.utc)
                listed_age_seconds += max(
                    0,
                    int((now - observed.astimezone(timezone.utc)).total_seconds()),
                )
    except (TypeError, ValueError, OverflowError):
        listed_age_seconds = None
    return {
        "listed_at": listed_at,
        "listed_at_source": listed_at_source,
        "listed_age_seconds": listed_age_seconds,
        "age_calculated_at": now.isoformat() if listed_age_seconds is not None else None,
        "listed_age_source": (
            age_source
            if listed_age_seconds is not None and age_source
            else None
        ),
        "listed_age_text": (
            extra.get("listed_age_text")
            if listed_age_seconds is not None
            else None
        ),
    }


def _listing_thumbnail_url(extra: dict[str, Any]) -> str | None:
    """Return one stored listing photo, without fetching remote content."""
    photos = extra.get("image_urls")
    candidates = (photos if isinstance(photos, list) else []) + [extra.get("image_url")]
    for value in candidates:
        if not isinstance(value, str) or not value.strip() or len(value) > 4096:
            continue
        try:
            url = urlsplit(value.strip())
            if url.scheme == "https" and url.hostname and not url.username and not url.password:
                return value.strip()
        except ValueError:
            continue
    return None


@router.get("/api/app/listings")
def listings(
    channel: str = "",
    context: RequestContext = Depends(require_context),
    recover_ages: bool = True,
    age_only: bool = False,
):
    """Workspace listing feed with the latest analytics snapshot.

    Filtering/sorting is intentionally done in the product UI so the old
    Vinted-style controls remain instant while the same view can include
    multiple marketplaces.
    """
    with db.session_scope() as session:
        # Select only this workspace's bounded listings first. The composite
        # unique index (channel_listing_id, captured_at) serves one backward
        # lookup per listing, rather than grouping the entire history table.
        query = select(models.ChannelListing).where(
            models.ChannelListing.workspace_id == context.workspace.id
        )
        if channel.strip():
            query = query.where(models.ChannelListing.channel == channel.strip().lower())
        listings_page = query.order_by(models.ChannelListing.first_seen_at.desc()).limit(5000).subquery()
        listing_row = aliased(models.ChannelListing, listings_page)
        history = aliased(models.ListingSnapshot)
        latest_id = (
            select(history.id)
            .where(history.channel_listing_id == listing_row.id)
            .order_by(history.captured_at.desc())
            .limit(1)
            .correlate(listing_row)
            .scalar_subquery()
        )
        rows = session.execute(
            select(listing_row, models.ListingSnapshot)
            .options(defer(models.ListingSnapshot.raw))
            .outerjoin(models.ListingSnapshot, models.ListingSnapshot.id == latest_id)
            .order_by(listing_row.first_seen_at.desc())
        ).all()
        pending_age_ids = set()
        publication_by_id = recover_publication_evidence(
            session, [listing for listing, _ in rows],
            snapshot_ids={listing.id: snapshot.id if snapshot else None for listing, snapshot in rows},
            include_history=recover_ages,
            pending_ids=pending_age_ids,
        )
        if age_only:
            now = datetime.now(timezone.utc)
            ages = [
                {"id": str(listing.id), **_listing_age_fields(listing, publication_by_id[listing.id], now)}
                for listing, _ in rows if listing.id in publication_by_id
            ]
            return {"listings": ages, "count": len(ages)}
        age_history_pending = bool(pending_age_ids)
        linked_item_ids = {
            listing.inventory_item_id
            for listing, _snapshot in rows
            if listing.inventory_item_id is not None
        }
        linked_items = (
            session.execute(
                select(models.InventoryItem).where(
                    models.InventoryItem.workspace_id == context.workspace.id,
                    models.InventoryItem.id.in_(linked_item_ids),
                )
            ).scalars().all()
            if linked_item_ids
            else []
        )
        item_by_id = {item.id: item for item in linked_items}
        item_category_by_id = {item.id: item.category for item in linked_items}

    result = []
    now = datetime.now(timezone.utc)
    for listing, snapshot in rows:
        extra = {**(listing.extra or {}), **publication_by_id.get(listing.id, {})}
        linked_item = item_by_id.get(listing.inventory_item_id)
        linked_attrs = dict(linked_item.attributes or {}) if linked_item is not None else {}
        result.append(
            {
                "id": str(listing.id),
                "inventory_item_id": (
                    str(listing.inventory_item_id) if listing.inventory_item_id else None
                ),
                "inventory_category": (
                    item_category_by_id.get(listing.inventory_item_id)
                    if listing.inventory_item_id
                    else None
                ),
                "table_attributes": public_table_attributes(linked_attrs),
                "condition": linked_item.condition if linked_item else None,
                "channel": listing.channel,
                "external_id": listing.external_id,
                "external_sku": listing.external_sku,
                "title": listing.title,
                "status": listing.status,
                "price_cents": listing.price_cents,
                "currency": listing.currency,
                "quantity": listing.quantity,
                "url": listing.url,
                "image_url": _listing_thumbnail_url(extra),
                **_listing_age_fields(listing, extra, now),
                "first_seen_at": (
                    listing.first_seen_at.isoformat() if listing.first_seen_at else None
                ),
                "last_seen_at": (
                    listing.last_seen_at.isoformat() if listing.last_seen_at else None
                ),
                "views": snapshot.views if snapshot else None,
                "favourites": snapshot.favourites if snapshot else None,
                "snapshot_at": (
                    snapshot.captured_at.isoformat() if snapshot else None
                ),
            }
        )
    response = {"listings": result, "count": len(result)}
    if not recover_ages:
        response["age_history_pending"] = age_history_pending
    return response


@router.get("/api/app/vinted-favourites")
def vinted_favourites(context: RequestContext = Depends(require_context)):
    """Current favourites and explicit sync coverage for the connected workspace."""
    with db.session_scope() as session:
        rows = session.execute(
            select(models.VintedFavourite).where(
                models.VintedFavourite.workspace_id == context.workspace.id,
                models.VintedFavourite.removed_at.is_(None),
            ).order_by(
                models.VintedFavourite.last_seen_at.desc(),
                models.VintedFavourite.first_seen_at.desc(),
            ).limit(5000)
        ).scalars().all()
        account = session.execute(select(models.ChannelAccount).where(
            models.ChannelAccount.workspace_id == context.workspace.id,
            models.ChannelAccount.channel == Channel.VINTED,
        ).limit(1)).scalar_one_or_none()
        from app.workspace_ingest import classify_vinted_category
        result = [favourite_exports.serialize_favourite(row) for row in rows]
        for row in result:
            metadata = row.get("metadata") or {}
            row["inventory_category"] = (
                classify_vinted_category(metadata.get("category"))
                or (ItemCategory.BOOK if metadata.get("isbn") or metadata.get("author") else None)
            )
        sync = dict((account.config or {}).get("favourites_sync") or {}) if account else {}
    return {"favourites": result, "count": len(result), "sync": sync}


def _favourite_export_rows(context, ids):
    with db.session_scope() as session:
        rows = session.execute(select(models.VintedFavourite).where(
            models.VintedFavourite.workspace_id == context.workspace.id,
            models.VintedFavourite.id.in_(ids),
            models.VintedFavourite.removed_at.is_(None),
        )).scalars().all()
        by_id = {row.id: favourite_exports.serialize_favourite(row) for row in rows}
        if len(by_id) != len(set(ids)):
            raise HTTPException(status_code=404, detail="Favourite not found in this workspace")
        return [by_id[i] for i in dict.fromkeys(ids)]


def _favourite_export_response(data, available, total, media_type, filename):
    return Response(content=data, media_type=media_type, headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "no-store",
        "X-Photos-Available": str(available),
        "X-Photos-Total": str(total),
    })


@router.get("/api/app/vinted-favourites/{item_id}/export.png")
def vinted_favourite_png(item_id: uuid.UUID, context: RequestContext = Depends(require_context)):
    rate_limiter.check(f"favourite-export:{context.workspace.id}", limit=40, window_seconds=60)
    row = _favourite_export_rows(context, [item_id])[0]
    data, available, total = favourite_exports.export_png(row)
    return _favourite_export_response(data, available, total, "image/png", f"vinted-{row['external_id']}.png")


@router.get("/api/extension/favourites/{item_id}/export.png")
def extension_favourite_png(
    item_id: uuid.UUID, workspace_id: uuid.UUID,
    context: RequestContext = Depends(extension_context),
):
    # The secure extension copy page must be paired to the same workspace as
    # the dashboard tab that requested it.
    if context.workspace.id != workspace_id:
        raise HTTPException(status_code=403, detail="Bridge is paired to another workspace")
    return vinted_favourite_png(item_id, context)


class FavouriteExportRequest(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=favourite_exports.MAX_EXPORT_ITEMS)


@router.post("/api/app/vinted-favourites/export.pdf")
def vinted_favourites_pdf(payload: FavouriteExportRequest, context: RequestContext = Depends(require_context)):
    rate_limiter.check(f"favourite-pdf:{context.workspace.id}", limit=5, window_seconds=60)
    rows = _favourite_export_rows(context, payload.ids)
    data, available, total = favourite_exports.export_pdf(rows)
    return _favourite_export_response(data, available, total, "application/pdf", "vinted-favourites.pdf")


@router.get("/api/app/listing-assistant/status")
def listing_assistant_status(
    context: RequestContext = Depends(require_context),
):
    return {
        **listing_assistant.provider_status(),
        "manual_workflow_available": True,
    }


@router.post("/api/app/listing-assistant/analyze")
async def listing_assistant_analyze(
    request: Request,
    photos: list[UploadFile] = File(...),
    hints_json: str = Form("{}"),
    context: RequestContext = Depends(require_write_context),
):
    rate_limiter.check(
        f"listing-analysis:{context.user.id}",
        limit=30,
        window_seconds=900,
    )
    try:
        hints = json.loads(hints_json or "{}")
        if not isinstance(hints, dict):
            raise ValueError("Listing hints must be an object")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Listing hints are invalid JSON") from exc

    selected: list[tuple[str, bytes]] = []
    try:
        if len(photos) > listing_assistant.MAX_PHOTOS:
            raise ValueError(
                f"Use at most {listing_assistant.MAX_PHOTOS} photos"
            )
        for photo in photos:
            body = await photo.read(listing_assistant.MAX_PHOTO_BYTES + 1)
            if len(body) > listing_assistant.MAX_PHOTO_BYTES:
                raise ValueError("Each photo must be 8 MB or smaller")
            selected.append((str(photo.content_type or ""), body))
        result = listing_assistant.analyze_photos(selected, hints=hints)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {
        "analysis": result,
        "photo_count": len(selected),
        "photos_stored": False,
    }


@router.post("/api/app/listing-assistant/create")
def listing_assistant_create(
    payload: QuickListingCreateRequest,
    context: RequestContext = Depends(require_write_context),
):
    values = payload.model_dump()
    values["listing_creation_source"] = (
        "photo_ai" if payload.analysis_used else "quick_listing"
    )
    try:
        with db.session_scope() as session:
            item = listing_assistant.create_master_item(
                session,
                context.workspace.id,
                values,
            )
            result = _serialize_item(item, [])
            package = listing_assistant.listing_package(item)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return {
        "ok": True,
        "item": result,
        "listing_package": package,
    }


@router.post("/api/app/stock-intake/barcode/decode")
async def stock_intake_barcode_decode(
    image: UploadFile = File(...),
    context: RequestContext = Depends(require_context),
):
    rate_limiter.check(
        f"barcode-decode:{context.user.id}",
        limit=1200,
        window_seconds=900,
    )
    body = await image.read(stock_intake.MAX_BARCODE_IMAGE_BYTES + 1)
    try:
        barcodes = stock_intake.decode_barcode_image(
            str(image.content_type or ""),
            body,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"barcodes": barcodes, "count": len(barcodes)}


@router.post("/api/app/stock-intake/barcode/lookup")
def stock_intake_barcode_lookup(
    payload: BarcodeLookupRequest,
    context: RequestContext = Depends(require_context),
):
    rate_limiter.check(
        f"barcode-lookup:{context.user.id}",
        limit=240,
        window_seconds=900,
    )
    info = stock_intake.classify_barcode(payload.code)
    if not info["code"]:
        raise HTTPException(status_code=400, detail="Barcode is empty")

    metadata = None
    warning = None
    if info["kind"] == "isbn":
        try:
            metadata = stock_intake.lookup_isbn(str(info["isbn"]))
        except (ValueError, RuntimeError) as exc:
            warning = str(exc)

    existing: list[dict[str, Any]] = []
    isbn = str(info.get("isbn") or "").strip()
    if isbn:
        with db.session_scope() as session:
            rows = session.execute(
                select(models.InventoryItem).where(
                    models.InventoryItem.workspace_id == context.workspace.id,
                    models.InventoryItem.category == ItemCategory.BOOK,
                )
            ).scalars().all()
            for row in rows:
                attributes = dict(row.attributes or {})
                if stock_intake.normalize_barcode(attributes.get("isbn")) != isbn:
                    continue
                existing.append(
                    {
                        "id": str(row.id),
                        "sku": row.sku,
                        "title": row.title,
                        "condition": row.condition,
                        "location": row.location,
                        "status": row.status,
                    }
                )

    return {
        **info,
        "metadata": metadata,
        "metadata_warning": warning,
        "existing_copies": existing,
        "existing_copy_count": len(existing),
    }


@router.post("/api/app/stock-intake/items")
def stock_intake_create_items(
    payload: StockIntakeBatchRequest,
    context: RequestContext = Depends(require_write_context),
):
    created: list[dict[str, Any]] = []
    try:
        with db.session_scope() as session:
            for incoming in payload.items:
                values = incoming.model_dump()
                title = str(values.get("title") or "").strip()
                if not title:
                    raise ValueError("Every stock item needs a title")
                category = str(values.get("category") or ItemCategory.GENERAL).strip().lower()
                if category not in KNOWN_ITEM_CATEGORIES:
                    raise ValueError(f"Unknown item category: {category}")
                currency = str(values.get("currency") or "EUR").strip().upper()
                if len(currency) != 3 or not currency.isalpha():
                    raise ValueError("Currency must be a 3-letter code")
                sku = str(values.get("sku") or "").strip() or listing_assistant.auto_sku(
                    session,
                    context.workspace.id,
                    category,
                )
                duplicate = session.execute(
                    select(models.InventoryItem.id).where(
                        models.InventoryItem.workspace_id == context.workspace.id,
                        models.InventoryItem.sku == sku,
                    )
                ).scalar_one_or_none()
                if duplicate is not None:
                    raise ValueError(f"SKU already exists: {sku}")

                attributes: dict[str, Any] = {
                    "stock_intake_source": "barcode_scan",
                }
                barcode = stock_intake.normalize_barcode(values.get("barcode"))
                if barcode:
                    attributes["barcode"] = barcode
                barcode_format = str(values.get("barcode_format") or "").strip()
                if barcode_format:
                    attributes["barcode_format"] = barcode_format
                for key in (
                    "author",
                    "publisher",
                    "edition",
                    "subtitle",
                    "binding",
                    "language",
                    "publish_date",
                    "cover_url",
                    "source_url",
                ):
                    value = values.get(key)
                    if value not in (None, ""):
                        attributes[key] = value
                if values.get("publication_year") is not None:
                    attributes["publication_year"] = int(values["publication_year"])
                if values.get("pages") is not None:
                    attributes["pages"] = int(values["pages"])
                isbn = stock_intake.normalize_barcode(values.get("isbn"))
                if isbn:
                    attributes["isbn"] = isbn
                if values.get("price_cents") is not None:
                    attributes["default_price_cents"] = int(values["price_cents"])

                item = models.InventoryItem(
                    workspace_id=context.workspace.id,
                    sku=sku,
                    title=title,
                    category=category,
                    quantity=1,
                    condition=str(values.get("condition") or "").strip() or None,
                    cost_cents=(
                        int(values["cost_cents"])
                        if values.get("cost_cents") is not None
                        else None
                    ),
                    currency=currency,
                    location=str(values.get("location") or "").strip() or None,
                    notes=str(values.get("notes") or "").strip() or None,
                    status=ItemStatus.ACTIVE,
                    attributes=attributes,
                )
                session.add(item)
                session.flush()
                record_physical_quantity(session, item, 1)
                created.append(_serialize_item(item, []))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "created": created, "count": len(created)}


@router.post("/api/app/inventory")
def create_inventory_item(
    payload: InventoryCreateRequest,
    context: RequestContext = Depends(require_write_context),
):
    sku = payload.sku.strip()
    title = payload.title.strip()
    if not sku or not title:
        raise HTTPException(status_code=400, detail="SKU and title are required")
    if payload.quantity < 0:
        raise HTTPException(status_code=400, detail="Quantity cannot be negative")
    if payload.category not in KNOWN_ITEM_CATEGORIES:
        raise HTTPException(status_code=400, detail="Unknown item category")
    with db.session_scope() as session:
        exists = session.execute(
            select(models.InventoryItem.id).where(
                models.InventoryItem.workspace_id == context.workspace.id,
                models.InventoryItem.sku == sku,
            )
        ).scalar_one_or_none()
        if exists:
            raise HTTPException(status_code=409, detail="SKU already exists")
        item = models.InventoryItem(
            workspace_id=context.workspace.id,
            sku=sku,
            title=title,
            category=payload.category,
            quantity=payload.quantity,
            condition=payload.condition,
            cost_cents=payload.cost_cents,
            currency=payload.currency,
            location=payload.location,
            notes=payload.notes,
            status=ItemStatus.ACTIVE if payload.quantity > 0 else ItemStatus.ARCHIVED,
            attributes={**payload.attributes, "category_user_selected": True},
        )
        session.add(item)
        session.flush()
        record_physical_quantity(session, item, payload.quantity)
        result = _serialize_item(item, [])
    return {"ok": True, "item": result}


@router.post("/api/app/inventory/bulk")
def bulk_update_inventory(
    payload: InventoryBulkRequest,
    context: RequestContext = Depends(require_write_context),
):
    item_ids = list(dict.fromkeys(payload.item_ids))
    if not item_ids:
        raise HTTPException(status_code=400, detail="Select at least one inventory item")
    if len(item_ids) > 1000:
        raise HTTPException(status_code=400, detail="Bulk edit is limited to 1000 items")
    values = payload.model_dump(exclude_unset=True)
    values.pop("item_ids", None)
    attribute_updates = values.pop("attribute_fields", None) or {}
    if len(attribute_updates) > 20:
        raise HTTPException(status_code=400, detail="At most 20 attribute fields per bulk edit")
    try:
        for field, value in attribute_updates.items():
            edit_attribute({}, field, value)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not values and not attribute_updates:
        raise HTTPException(status_code=400, detail="Choose at least one field to update")
    if "quantity" in values and (values["quantity"] is None or "status" in values or "category" in values):
        raise HTTPException(status_code=422, detail="Set counted quantity separately from status or category")
    if "category" in values:
        if values["category"] not in KNOWN_ITEM_CATEGORIES:
            raise HTTPException(status_code=400, detail="Unknown item category")
    if "status" in values:
        if values["status"] not in {
            ItemStatus.ACTIVE,
            ItemStatus.SOLD,
            ItemStatus.ARCHIVED,
        }:
            raise HTTPException(status_code=400, detail="Unknown item status")
    if "currency" in values:
        currency = str(values["currency"] or "").strip().upper()
        if len(currency) != 3 or not currency.isalpha():
            raise HTTPException(status_code=400, detail="Currency must be a 3-letter code")
        values["currency"] = currency
    for money_field in ("cost_cents", "default_price_cents"):
        if values.get(money_field) is not None and int(values[money_field]) < 0:
            raise HTTPException(status_code=400, detail=f"{money_field} cannot be negative")

    with db.session_scope() as session:
        items = session.execute(
            select(models.InventoryItem).where(
                models.InventoryItem.workspace_id == context.workspace.id,
                models.InventoryItem.id.in_(item_ids),
            )
        ).scalars().all()
        if len(items) != len(item_ids):
            raise HTTPException(status_code=404, detail="One or more inventory items were not found")
        if "quantity" in values and any(not is_physical(item) or item.category != "book" for item in items):
            raise HTTPException(status_code=422, detail="Counted copies require confirmed physical book stock")
        for item in items:
            for field in ("category", "condition", "cost_cents", "currency", "location", "status"):
                if field in values:
                    setattr(item, field, values[field])
            if "quantity" in values:
                record_physical_quantity(session, item, values["quantity"])
            if "cost_cents" in values:
                attributes = dict(item.attributes or {})
                if values["cost_cents"] is not None:
                    attributes["cost_source"] = "manual_item"
                    attributes.pop("cost_source_adjusted", None)
                elif attributes.get("cost_source") in {"manual_item", "default_book", "default_listing"}:
                    attributes.pop("cost_source", None)
                item.attributes = attributes
            if "default_price_cents" in values or "category" in values:
                attributes = dict(item.attributes or {})
                if "default_price_cents" in values:
                    attributes["default_price_cents"] = values["default_price_cents"]
                if "category" in values:
                    attributes["category_user_selected"] = True
                item.attributes = attributes
            try:
                for field, value in attribute_updates.items():
                    item.attributes = edit_attribute(item.attributes, field, value)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        session.flush()
    return {"ok": True, "updated": len(items)}


@router.post("/api/app/inventory/average-cost")
def sweep_inventory_average_cost(
    payload: InventoryAverageCostRequest,
    context: RequestContext = Depends(require_write_context),
):
    """Apply a per-unit average acquisition cost, without changing marketplace listings."""
    currency = str(payload.currency or "").strip().upper()
    if len(currency) != 3 or not currency.isalpha():
        raise HTTPException(status_code=400, detail="Currency must be a 3-letter code")
    if payload.scope not in ("active", "all"):
        raise HTTPException(status_code=400, detail="Scope must be active or all")
    with db.session_scope() as session:
        statement = select(models.InventoryItem).where(
            models.InventoryItem.workspace_id == context.workspace.id,
        )
        if payload.scope == "active":
            statement = statement.where(models.InventoryItem.status == ItemStatus.ACTIVE)
        items = session.execute(statement).scalars().all()
        compatible = [
            item for item in items
            if str(item.currency or "EUR").upper() == currency
        ]
        eligible = [
            item for item in compatible
            if payload.overwrite_existing or item.cost_cents is None
        ]
        if not payload.preview:
            for item in eligible:
                item.cost_cents = payload.cost_cents
                attributes = dict(item.attributes or {})
                attributes["cost_source"] = "average_bulk"
                attributes.pop("cost_source_adjusted", None)
                item.attributes = attributes
            session.flush()
        units = sum(max(0, int(item.quantity or 0)) for item in eligible)
    return {
        "ok": True,
        "preview": payload.preview,
        "scope": payload.scope,
        "currency": currency,
        "cost_cents": payload.cost_cents,
        "matching_items": len(items),
        "eligible_items": len(eligible),
        "already_costed": len(compatible) - len(eligible),
        "other_currency": len(items) - len(compatible),
        "affected_units": units,
        "estimated_cost_cents": units * payload.cost_cents,
        "updated": 0 if payload.preview else len(eligible),
    }


@router.patch("/api/app/inventory/{item_id}")
def update_inventory_item(
    item_id: uuid.UUID,
    payload: InventoryPatchRequest,
    context: RequestContext = Depends(require_write_context),
):
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        values = payload.model_dump(exclude_unset=True)
        if "quantity" in values and values["quantity"] is not None and values["quantity"] < 0:
            raise HTTPException(status_code=400, detail="Quantity cannot be negative")
        if "category" in values and values["category"] not in KNOWN_ITEM_CATEGORIES:
            raise HTTPException(status_code=400, detail="Unknown item category")
        if "attributes" in values and values["attributes"] is not None:
            # Internal stock relation provenance is not client-editable.
            protected = {"stock_authority", "stock_base_quantity", "relationship_confirmed_at",
                         "connector_import_placeholder", "connector_import_channel",
                         "connector_import_external_id", "connector_import_sku", "category_user_selected"}
            values["attributes"] = {
                **{k: v for k, v in dict(item.attributes or {}).items() if k in protected},
                **{k: v for k, v in dict(values["attributes"]).items() if k not in protected},
            }
        for key, value in values.items():
            setattr(item, key, value)
        if "category" in values:
            item.attributes = {**(item.attributes or {}), "category_user_selected": True}
        if "cost_cents" in values:
            attributes = dict(item.attributes or {})
            # Editing a purchase cost is an explicit exception, never an
            # accidental reapplication of the book-wide estimated default.
            if values["cost_cents"] is None:
                if attributes.get("cost_source") in {"manual_item", "default_book", "default_listing"}:
                    attributes.pop("cost_source", None)
            else:
                attributes["cost_source"] = "manual_item"
                attributes.pop("cost_source_adjusted", None)
            item.attributes = attributes
        if "quantity" in values and values["quantity"] is not None:
            record_physical_quantity(session, item, int(item.quantity or 0))
        session.flush()
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.inventory_item_id == item.id,
                models.ChannelListing.workspace_id == context.workspace.id,
            )
        ).scalars().all()
        result = _serialize_item(item, listings)
    return {"ok": True, "item": result}


@router.patch("/api/app/inventory/{item_id}/field")
def update_inventory_field(
    item_id: uuid.UUID,
    payload: InventoryFieldRequest,
    context: RequestContext = Depends(require_write_context),
):
    with db.session_scope() as session:
        item = session.execute(
            select(models.InventoryItem).where(
                models.InventoryItem.id == item_id,
                models.InventoryItem.workspace_id == context.workspace.id,
            ).with_for_update()
        ).scalar_one_or_none()
        if item is None:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        try:
            if payload.field in {"condition", "location"}:
                value = (payload.value or "").strip() or None
                limit = 100 if payload.field == "condition" else 200
                if value and len(value) > limit:
                    raise ValueError(f"{payload.field.title()} is limited to {limit} characters")
                setattr(item, payload.field, value)
            elif payload.field == "title":
                title = (payload.value or "").strip()
                if not title:
                    raise ValueError("Title cannot be empty")
                item.title = title
            else:
                item.attributes = edit_attribute(item.attributes, payload.field, payload.value)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        session.flush()
    return {"ok": True}


def _cross_list_destination_status(
    session,
    workspace: models.Workspace,
    item_id: uuid.UUID,
    candidate: dict[str, Any],
    info: dict[str, Any],
) -> dict[str, Any]:
    channel = str(info["channel"])
    existing = cross_listing.existing_channel_listing(
        session,
        workspace.id,
        item_id,
        channel,
    )

    if channel == Channel.VESTIAIRE:
        manual = vestiaire.preview(session, workspace.id, item_id, candidate)
        status = "listed" if manual["listing"] and manual["listing"]["status"] == "active" else "manual"
        if not manual["eligible"] and not manual["listing"]:
            status = "not_writable"
        return {"channel": channel, "display_name": info["display_name"],
                "status": status, "reason": "Prepare and track manually; no API connection needed."
                if status != "not_writable" else "Only fashion inventory is suitable.",
                "action": "vestiaire" if status != "not_writable" else None,
                "configured": True, "writable": False, "manual": manual}

    if existing is not None:
        return {
            "channel": channel,
            "display_name": info["display_name"],
            "status": "listed",
            "reason": "This physical item is already linked to a listing on this destination.",
            "action": "open" if existing.url else None,
            "listing_id": str(existing.id),
            "url": existing.url,
            "configured": True,
            "writable": Capability.CREATE_LISTING in set(info.get("capabilities") or []),
        }

    configured = (
        ebay_configured(workspace.id)
        if channel == Channel.EBAY
        else has_workspace_connector_credentials(workspace.id, channel)
    )
    writable = Capability.CREATE_LISTING in set(info.get("capabilities") or [])
    if writable:
        if not configured:
            return {
                "channel": channel,
                "display_name": info["display_name"],
                "status": "connect",
                "reason": f"Connect {info['display_name']} with write-capable credentials first.",
                "action": "connect",
                "configured": False,
                "writable": True,
            }
        if candidate.get("missing"):
            return {
                "channel": channel,
                "display_name": info["display_name"],
                "status": "needs_fields",
                "reason": "Missing: " + ", ".join(str(value) for value in candidate["missing"]),
                "action": "edit",
                "configured": True,
                "writable": True,
            }
        return {
            "channel": channel,
            "display_name": info["display_name"],
            "status": "ready",
            "reason": "Ready to create a new listing from the Vinted/master data.",
            "action": "publish",
            "configured": True,
            "writable": True,
        }

    if channel == Channel.EBAY:
        reason = (
            "Direct create needs an eBay category and seller listing policies "
            "(shipping, returns and payment) before it can be published safely."
        )
    elif channel == Channel.ETSY:
        reason = (
            "Direct create needs Etsy listings_w permission plus taxonomy, "
            "maker and creation-era fields."
        )
    elif channel == Channel.DEPOP:
        reason = (
            "This connector currently has approved-partner read access only; "
            "a supported product-create contract is not configured."
        )
    else:
        reason = (
            "This connector currently imports catalog data but its product-create "
            "adapter has not been implemented yet."
        )
    return {
        "channel": channel,
        "display_name": info["display_name"],
        "status": "not_writable",
        "reason": reason,
        "action": None,
        "configured": configured,
        "writable": False,
    }


@router.get("/api/app/inventory/{item_id}/marketplace-status")
def item_marketplace_status(
    item_id: uuid.UUID,
    context: RequestContext = Depends(require_context),
):
    """Item-specific channel relationships, proofs and operation history.

    Never guess that a remote marketplace accepted a write from a successful
    transport job. No network calls or stock changes happen on this GET.
    """
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.inventory_item_id == item_id,
            ).order_by(models.ChannelListing.channel, models.ChannelListing.external_id)
        ).scalars().all()
        listing_ids = [row.id for row in listings]
        operation_filter = MarketplaceOperation.inventory_item_id == item_id
        if listing_ids:
            operation_filter = operation_filter | MarketplaceOperation.channel_listing_id.in_(listing_ids)
        operations = session.execute(
            select(MarketplaceOperation).where(
                MarketplaceOperation.workspace_id == context.workspace.id,
                operation_filter,
            ).order_by(MarketplaceOperation.created_at.desc(), MarketplaceOperation.id.desc()).limit(40)
        ).scalars().all()
        actions = session.execute(
            select(CrossChannelAction).where(
                CrossChannelAction.workspace_id == context.workspace.id,
                CrossChannelAction.inventory_item_id == item_id,
            ).order_by(CrossChannelAction.created_at.desc()).limit(30)
        ).scalars().all()
        related_ops: dict[uuid.UUID, list[MarketplaceOperation]] = {}
        for op in operations:
            if op.channel_listing_id:
                related_ops.setdefault(op.channel_listing_id, []).append(op)
        pending_closes = {
            action.channel_listing_id: action
            for action in reversed(actions)
            if action.channel in {Channel.WOOCOMMERCE, Channel.SHOPIFY}
            and action.status in {"attention", "error", "running"}
        }
        rows = []
        for listing in listings:
            extra = dict(listing.extra or {})
            recent = related_ops.get(listing.id, [])
            is_store_stock = listing.channel in {Channel.WOOCOMMERCE, Channel.SHOPIFY, Channel.WIX}
            latest_stock_check = extra.get("stock_last_checked_at") or extra.get("stock_synced_at")
            stock_check_quantity = extra.get("stock_last_remote_quantity")
            if stock_check_quantity is None and extra.get("stock_remote_readback_verified"):
                stock_check_quantity = extra.get("stock_synced_quantity")
            stock_verification = "not_checked"
            if is_store_stock and latest_stock_check:
                if type(stock_check_quantity) is int and stock_check_quantity != int(item.quantity or 0):
                    stock_verification = "stock_mismatch"
                elif (
                    extra.get("stock_remote_readback_verified")
                    and type(stock_check_quantity) is int
                    and stock_check_quantity == int(item.quantity or 0)
                ):
                    stock_verification = "stock_checked"
                else:
                    stock_verification = "stock_stale"
            close_action = pending_closes.get(listing.id)
            needs_attention = (
                close_action is not None
                or                 any(op.status in {"attention", "failed"} for op in recent)
                or stock_verification in {"stock_mismatch", "stock_stale"}
                or (listing.channel in {Channel.WOOCOMMERCE, Channel.SHOPIFY, Channel.WIX} and bool(extra.get("price_last_checked_at")) and (
                    extra.get("price_last_master_cents") != (item.attributes or {}).get("default_price_cents")
                    or extra.get("price_last_remote_cents") != (item.attributes or {}).get("default_price_cents")
                ))
            )
            close_check = extra.get("close_check") or {}
            can_check_close = (
                listing.channel in {Channel.WOOCOMMERCE, Channel.SHOPIFY}
                and close_action is not None
                and is_physical(item)
                and int(item.quantity or 0) == 0
                and bool(re.fullmatch(
                    r"[1-9][0-9]*" if listing.channel == Channel.WOOCOMMERCE
                    else r"gid://shopify/ProductVariant/[1-9][0-9]*",
                    str(listing.external_id or ""),
                ))
                and bool(str(listing.external_sku or "").strip())
            )
            rows.append({
                "close_action_id": str(close_action.id) if can_check_close else None,
                "can_check_woocommerce_close": can_check_close and listing.channel == Channel.WOOCOMMERCE,
                "can_check_shopify_close": can_check_close and listing.channel == Channel.SHOPIFY,
                "close_remote_status": close_check.get("status") if can_check_close else None,
                "close_checked_at": close_check.get("checked_at") if can_check_close else None,
                "listing_id": str(listing.id),
                "channel": listing.channel,
                "external_id": listing.external_id,
                "external_sku": listing.external_sku,
                "title": listing.title,
                "status": listing.status,
                "quantity": listing.quantity,
                "url": listing.url,
                "last_seen_at": listing.last_seen_at.isoformat() if listing.last_seen_at else None,
                "link_source": extra.get("master_link_source"),
                "last_operation": serialize_marketplace_operation(recent[0]) if recent else None,
                "attention": needs_attention,
                "verification": stock_verification,
                "verified_at": latest_stock_check if is_store_stock else None,
                "remote_stock_quantity": (
                    stock_check_quantity if type(stock_check_quantity) is int else None
                ) if is_store_stock else None,
                "can_open_remote": bool(listing.url),
                "price_verification": (
                    "not_checked" if not extra.get("price_last_checked_at")
                    else "price_stale" if (
                        extra.get("price_last_master_cents") != (item.attributes or {}).get("default_price_cents")
                        or extra.get("price_last_external_id") != listing.external_id
                        or extra.get("price_last_sku") != listing.external_sku
                        or extra.get("price_last_currency") != str(item.currency or "").strip().upper()
                        or not extra.get("price_remote_readback_verified")
                        and extra.get("price_last_remote_cents") == (item.attributes or {}).get("default_price_cents")
                    )
                    else "price_mismatch" if extra.get("price_last_remote_cents") != (item.attributes or {}).get("default_price_cents")
                    else "price_checked"
                ) if listing.channel in {Channel.WOOCOMMERCE, Channel.SHOPIFY, Channel.WIX} else None,
                "remote_price_cents": extra.get("price_last_remote_cents") if listing.channel in {Channel.WOOCOMMERCE, Channel.SHOPIFY, Channel.WIX} else None,
                "price_verified_at": extra.get("price_last_checked_at") if listing.channel in {Channel.WOOCOMMERCE, Channel.SHOPIFY, Channel.WIX} else None,
                "can_sync_woocommerce_price": (
                    listing.channel == Channel.WOOCOMMERCE
                    and is_physical(item)
                    and type((item.attributes or {}).get("default_price_cents")) is int
                    and 0 < (item.attributes or {}).get("default_price_cents") <= 2000000
                    and bool(str(item.currency or "").strip())
                    and (not listing.currency or str(listing.currency).upper() == str(item.currency).upper())
                    and bool(str(listing.external_sku or "").strip())
                    and bool(re.fullmatch(r"(?:[1-9][0-9]*:)?[1-9][0-9]*", str(listing.external_id or "")))
                ),
                "can_sync_shopify_price": (
                    listing.channel == Channel.SHOPIFY
                    and is_physical(item)
                    and type((item.attributes or {}).get("default_price_cents")) is int
                    and 0 < (item.attributes or {}).get("default_price_cents") <= 2000000
                    and bool(re.fullmatch(r"[A-Z]{3}", str(item.currency or "").strip().upper()))
                    and (not listing.currency or str(listing.currency).upper() == str(item.currency).upper())
                    and bool(str(listing.external_sku or "").strip())
                    and bool(re.fullmatch(r"gid://shopify/ProductVariant/[1-9][0-9]*",
                                          str(listing.external_id or "")))
                ),
                "can_sync_wix_price": (
                    listing.channel == Channel.WIX
                    and is_physical(item)
                    and type((item.attributes or {}).get("default_price_cents")) is int
                    and 0 < (item.attributes or {}).get("default_price_cents") <= 2000000
                    and bool(re.fullmatch(r"[A-Z]{3}", str(item.currency or "").strip().upper()))
                    and (not listing.currency or str(listing.currency).upper() == str(item.currency).upper())
                    and bool(str(listing.external_sku or "").strip())
                    and bool(re.fullmatch(r"[0-9a-fA-F-]{36}:[0-9a-fA-F-]{36}",
                                          str(listing.external_id or "")))
                ),
                "can_sync_woocommerce_stock": (
                    listing.channel == Channel.WOOCOMMERCE
                    and is_physical(item)
                    and bool(re.fullmatch(r"(?:[1-9][0-9]*:)?[1-9][0-9]*", str(listing.external_id or "")))
                    and (":" not in str(listing.external_id) or bool(str(listing.external_sku or "").strip()))
                ),
                "can_sync_shopify_stock": (
                    listing.channel == Channel.SHOPIFY
                    and is_physical(item)
                    and bool(re.fullmatch(r"gid://shopify/ProductVariant/[1-9][0-9]*", str(listing.external_id or "")))
                    and bool(str(listing.external_sku or "").strip())
                ),
                "can_sync_wix_stock": (
                    listing.channel == Channel.WIX
                    and is_physical(item)
                    and bool(str(listing.external_sku or "").strip())
                    and len(str(listing.external_id or "").split(":")) == 2
                ),
            })
        return {
            "item": {"id": str(item.id), "title": item.title, "sku": item.sku,
                     "quantity": item.quantity, "status": item.status,
                     "currency": item.currency,
                     "default_price_cents": (item.attributes or {}).get("default_price_cents")},
            "listings": rows,
            "operations": [serialize_marketplace_operation(op) for op in operations],
            "closure_actions": [
                {"id": str(action.id), "channel": action.channel, "status": action.status,
                 "type": action.action_type, "listing_id": str(action.channel_listing_id),
                 "needs_reopen": bool((action.detail or {}).get("needs_reopen")),
                 "reopen_reason": (action.detail or {}).get("reopen_reason")}
                for action in actions
            ],
            "notes": {
                "publish": "Use Publish to other marketplaces to review required fields and supported destinations.",
                "update": "Edit the physical item first, then use a supported marketplace edit adapter.",
                "close": "Closing another marketplace listing must follow stock/sale reconciliation. A manual remote close is not inferred from this page.",
                "verify": "Use a supported read-only marketplace check to verify publication.",
            },
        }


def _woo_price_link(session, workspace_id: uuid.UUID, item_id: uuid.UUID):
    item = session.get(models.InventoryItem, item_id)
    if item is None or item.workspace_id != workspace_id:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    if not is_physical(item):
        raise HTTPException(status_code=409, detail="Confirm physical stock before changing store prices")
    amount = (item.attributes or {}).get("default_price_cents")
    if type(amount) is not int or not 0 < amount <= 2000000:
        raise HTTPException(status_code=409, detail="Set a valid default asking price before checking WooCommerce")
    currency = str(item.currency or "").strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", currency):
        raise HTTPException(status_code=409, detail="Set the item's three-letter currency first")
    listings = session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id == workspace_id,
        models.ChannelListing.inventory_item_id == item_id,
        models.ChannelListing.channel == Channel.WOOCOMMERCE,
    )).scalars().all()
    if len(listings) != 1:
        raise HTTPException(status_code=409, detail="Expected one linked WooCommerce listing")
    listing = listings[0]
    if (not re.fullmatch(r"(?:[1-9][0-9]*:)?[1-9][0-9]*", str(listing.external_id or ""))
            or not str(listing.external_sku or "").strip()):
        raise HTTPException(status_code=409, detail="A WooCommerce product/variation ID and confirmed SKU are required")
    if listing.currency and str(listing.currency).upper() != currency:
        raise HTTPException(status_code=409, detail="Linked listing and inventory currencies differ")
    return item, listing, amount, currency


def _content_link(session, workspace_id: uuid.UUID, item_id: uuid.UUID):
    item = session.get(models.InventoryItem, item_id)
    if item is None or item.workspace_id != workspace_id:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    if not is_physical(item):
        raise HTTPException(status_code=409, detail="Confirm the physical item before remote content updates")
    listings = session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id == workspace_id,
        models.ChannelListing.inventory_item_id == item_id,
        models.ChannelListing.channel == Channel.WOOCOMMERCE,
    )).scalars().all()
    if len(listings) != 1:
        raise HTTPException(status_code=409, detail="Exactly one WooCommerce listing is required")
    listing = listings[0]
    if (not re.fullmatch(r"(?:[1-9][0-9]*:)?[1-9][0-9]*", str(listing.external_id or ""))
            or not str(listing.external_sku or "").strip()):
        raise HTTPException(status_code=409, detail="A confirmed WooCommerce product ID and SKU are required")
    return item, listing


@router.get("/api/app/inventory/{item_id}/content-comparison")
def item_content_comparison(
    item_id: uuid.UUID, context: RequestContext = Depends(require_context),
):
    """Compare only recorded listing snapshots; never suggest these are live."""
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        master = listing_content.master_values(item)
        listings = session.execute(select(models.ChannelListing).where(
            models.ChannelListing.workspace_id == context.workspace.id,
            models.ChannelListing.inventory_item_id == item_id,
        ).order_by(models.ChannelListing.channel)).scalars().all()
        result = []
        for listing in listings:
            extra = dict(listing.extra or {})
            cached = extra.get("content_check") or {}
            checked = cached.get("checked_at")
            current_master = listing_content.fingerprint(master)
            confirmed = (
                listing.channel == Channel.WOOCOMMERCE
                and cached.get("external_id") == listing.external_id
                and cached.get("sku") == listing.external_sku
                and cached.get("master_fingerprint") == current_master
            )
            if confirmed and isinstance(cached.get("fields"), dict):
                remote = cached["fields"]
                source = "previous_live_check"
                editable = set(cached.get("writable_fields") or [])
            else:
                remote = listing_content.saved_listing_values(listing)
                source = "imported_snapshot"
                editable = set()
                checked = None
            result.append({
                "listing_id": str(listing.id), "channel": listing.channel,
                "source": source, "checked_at": checked,
                "remote_id": listing.external_id,
                "fields": listing_content.rows(
                    master, remote, source=source, writable=editable,
                ),
                "can_check_live": (
                    listing.channel == Channel.WOOCOMMERCE
                    and is_physical(item)
                    and bool(re.fullmatch(r"(?:[1-9][0-9]*:)?[1-9][0-9]*",
                                          str(listing.external_id or "")))
                    and bool(str(listing.external_sku or "").strip())
                ),
                "notes": ("Only a live WooCommerce check can enable editing."
                          if listing.channel == Channel.WOOCOMMERCE else
                          "Imported snapshot only; this is not a live marketplace check."),
            })
    return {"item_id": str(item_id), "master": master, "listings": result}


@router.post("/api/app/inventory/{item_id}/marketplaces/woocommerce/check-content")
def check_woocommerce_item_content(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Read the exact remote fields; store snapshot with provenance for review."""
    with db.session_scope() as session:
        item, listing = _content_link(session, context.workspace.id, item_id)
        expected = (
            listing.id, listing.external_id, listing.external_sku,
            listing_content.fingerprint(listing_content.master_values(item)),
        )
    try:
        remote = read_woocommerce_workspace_content(
            context.workspace.id, external_id=expected[1],
            expected_sku=expected[2],
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not inspect WooCommerce listing content") from exc
    with db.session_scope() as session:
        item, listing = _content_link(session, context.workspace.id, item_id)
        master = listing_content.master_values(item)
        if (listing.id != expected[0] or listing.external_id != expected[1]
                or listing.external_sku != expected[2]
                or listing_content.fingerprint(master) != expected[3]):
            raise HTTPException(status_code=409, detail="Item or marketplace link changed during inspection")
        checked = utcnow().isoformat()
        extra = dict(listing.extra or {})
        extra["content_check"] = {
            "checked_at": checked, "external_id": expected[1], "sku": expected[2],
            "remote_fingerprint": remote["fingerprint"],
            "master_fingerprint": expected[3],
            "fields": remote["fields"],
            "writable_fields": remote["writable_fields"],
        }
        listing.extra = extra
        # A content check can reconcile only a previously uncertain content
        # operation, and only by observing the exact fields previously sent.
        previous = session.execute(select(MarketplaceOperation).where(
            MarketplaceOperation.workspace_id == context.workspace.id,
            MarketplaceOperation.channel_listing_id == listing.id,
            MarketplaceOperation.operation_type == "update",
            MarketplaceOperation.target_key == f"{listing.id}:content",
            MarketplaceOperation.status.in_(["attention", "needs_verification"]),
        ).order_by(MarketplaceOperation.created_at.desc())).scalars().first()
        if previous:
            sent = (previous.job_payload or {}).get("changes")
            intent = dict(previous.job_payload or {})
            if (
                isinstance(sent, dict) and sent
                and intent.get("scope") == "content"
                and intent.get("external_id") == expected[1]
                and intent.get("sku") == expected[2]
                and all(master.get(key) == value for key, value in sent.items())
            ):
                matches = all(remote["fields"].get(key) == value
                              for key, value in sent.items())
                previous.status = "succeeded" if matches else "attention"
                previous.verification = "remote_verified" if matches else "remote_mismatch"
                previous.last_error = None if matches else "Content still differs after remote inspection"
                previous.completed_at = utcnow()
                previous.active_key = None
        return {
            "ok": True, "source": "live_woocommerce",
            "checked_at": checked,
            "fields": listing_content.rows(
                master, remote["fields"], source="live_woocommerce",
                writable=set(remote["writable_fields"]),
            ),
            "note": "Read-only content check; no remote fields changed.",
        }


@router.post("/api/app/inventory/{item_id}/marketplaces/woocommerce/content")
def update_woocommerce_item_content(
    item_id: uuid.UUID, payload: ContentFieldsRequest,
    context: RequestContext = Depends(require_write_context),
):
    """Explicit field-selection write. No unselected field is sent remotely."""
    selected = list(dict.fromkeys(payload.fields))
    if any(key not in {"title", "description"} for key in selected):
        raise HTTPException(status_code=422, detail="Only title and description are editable")
    with db.session_scope() as session:
        item, listing = _content_link(session, context.workspace.id, item_id)
        master = listing_content.master_values(item)
        extra = dict(listing.extra or {})
        check = extra.get("content_check") or {}
        try:
            checked_at = datetime.fromisoformat(str(check.get("checked_at")))
            recent = checked_at.tzinfo is not None and (
                timedelta(0) <= utcnow() - checked_at <= timedelta(minutes=5)
            )
        except (ValueError, TypeError):
            recent = False
        if (not recent or check.get("external_id") != listing.external_id
                or check.get("sku") != listing.external_sku
                or check.get("master_fingerprint") != listing_content.fingerprint(master)
                or not isinstance(check.get("remote_fingerprint"), str)
                or not set(selected).issubset(set(check.get("writable_fields") or []))):
            raise HTTPException(status_code=409, detail="Check WooCommerce content again before updating")
        changes = {key: master.get(key) for key in selected}
        if any(not value or len(value) > listing_content.MAX_TEXT[key]
               for key, value in changes.items()):
            raise HTTPException(status_code=409, detail="Selected master fields must be nonempty and within length limits")
        remote = check.get("fields") or {}
        if any(changes[key] == remote.get(key) for key in selected):
            raise HTTPException(status_code=409, detail="Select only fields that differ")
        listing_id, external_id, sku = listing.id, listing.external_id, listing.external_sku
        expected_master = listing_content.fingerprint(master)
        expected_remote = check["remote_fingerprint"]
    try:
        op_id = start_inline(
            context.workspace.id, Channel.WOOCOMMERCE, "update",
            f"{listing_id}:content", inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, op_id)
        op.job_payload = {
            "scope": "content", "changes": changes,
            "external_id": external_id, "sku": sku,
        }
    try:
        outcome = update_woocommerce_workspace_content(
            context.workspace.id, external_id=external_id, expected_sku=sku,
            expected_fingerprint=expected_remote, changes=changes,
        )
        with db.session_scope() as session:
            item, listing = _content_link(session, context.workspace.id, item_id)
            if (listing.id != listing_id or listing.external_id != external_id
                    or listing.external_sku != sku
                    or listing_content.fingerprint(listing_content.master_values(item)) != expected_master):
                raise RuntimeError("Item or WooCommerce link changed after content write; inspect remote listing")
            extra = dict(listing.extra or {})
            extra.pop("content_check", None)  # Force a new read for subsequent edits.
            if "description" in changes:
                extra["description"] = changes["description"]
            listing.extra = extra
            if "title" in changes:
                listing.title = changes["title"]
        complete_operation(op_id, outcome)
        return {"ok": True, "remote_verified": True,
                "updated_fields": selected, "operation_id": str(op_id)}
    except Exception as exc:
        fail_operation(op_id, str(exc))
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(status_code=502, detail=(
            "WooCommerce content update not confirmed. Check the live listing "
            "before attempting another write."
        )) from exc



def _woocommerce_close_link(session, workspace_id: uuid.UUID, item_id: uuid.UUID):
    """Require a single linked simple product and an actual consuming sale."""
    item = session.get(models.InventoryItem, item_id)
    if item is None or item.workspace_id != workspace_id:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    if not is_physical(item):
        raise HTTPException(status_code=409, detail="Confirm the physical stock record first")
    recompute_inventory_item(session, item)
    if int(item.quantity or 0) != 0:
        raise HTTPException(status_code=409, detail="Physical stock is available; cannot close the listing")
    consuming = session.execute(select(models.Sale).where(
        models.Sale.workspace_id == workspace_id,
        models.Sale.inventory_item_id == item_id,
        models.Sale.direction == "sell",
    )).scalars().all()
    if not any(sale_counts_as_sold(sale) for sale in consuming):
        raise HTTPException(status_code=409, detail="No confirmed sale consumed this physical stock")
    listings = session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id == workspace_id,
        models.ChannelListing.inventory_item_id == item_id,
        models.ChannelListing.channel == Channel.WOOCOMMERCE,
    )).scalars().all()
    if len(listings) != 1:
        raise HTTPException(status_code=409, detail="Exactly one WooCommerce listing is required")
    listing = listings[0]
    if (not re.fullmatch(r"[1-9][0-9]*", str(listing.external_id or ""))
            or not str(listing.external_sku or "").strip()):
        raise HTTPException(status_code=409, detail="Only simple WooCommerce products with a linked SKU are supported")
    actions = session.execute(select(CrossChannelAction).where(
        CrossChannelAction.workspace_id == workspace_id,
        CrossChannelAction.inventory_item_id == item_id,
        CrossChannelAction.channel_listing_id == listing.id,
        CrossChannelAction.channel == Channel.WOOCOMMERCE,
    ).order_by(CrossChannelAction.created_at.desc())).scalars().all()
    action = next((a for a in actions if a.status in {"attention", "error", "running"}), None)
    if action is None:
        raise HTTPException(status_code=409, detail="No outstanding sold-out closure task")
    return item, listing, action


@router.post("/api/app/inventory/{item_id}/marketplaces/woocommerce/check-close")
def check_woocommerce_item_closure(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Read publication status. Reconcile an uncertain write without resending it."""
    with db.session_scope() as session:
        _item, listing, action = _woocommerce_close_link(session, context.workspace.id, item_id)
        expected = listing.id, listing.external_id, listing.external_sku, action.id
    try:
        remote = read_woocommerce_workspace_publication(
            context.workspace.id, external_id=expected[1], expected_sku=expected[2],
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not check WooCommerce publication status") from exc
    with db.session_scope() as session:
        _item, listing, action = _woocommerce_close_link(session, context.workspace.id, item_id)
        if (listing.id, listing.external_id, listing.external_sku, action.id) != expected:
            raise HTTPException(status_code=409, detail="Closure task or link changed during inspection")
        checked = utcnow()
        extra = dict(listing.extra or {})
        extra["close_check"] = {
            "checked_at": checked.isoformat(), "external_id": expected[1],
            "sku": expected[2], "status": remote["status"],
            "fingerprint": remote["fingerprint"],
        }
        listing.extra = extra
        unresolved = session.execute(select(MarketplaceOperation).where(
            MarketplaceOperation.workspace_id == context.workspace.id,
            MarketplaceOperation.channel_listing_id == listing.id,
            MarketplaceOperation.operation_type == "close",
            MarketplaceOperation.target_key == f"{listing.id}:unpublish",
            MarketplaceOperation.status.in_(["attention", "needs_verification"]),
        ).order_by(MarketplaceOperation.created_at.desc())).scalars().first()
        if unresolved is not None:
            intent = dict(unresolved.job_payload or {})
            if (intent.get("scope") == "unpublish"
                    and intent.get("expected_status") == "draft"
                    and intent.get("external_id") == expected[1]
                    and intent.get("sku") == expected[2]):
                verified = remote["status"] == "draft"
                unresolved.status = "succeeded" if verified else "attention"
                unresolved.verification = "remote_verified" if verified else "remote_mismatch"
                unresolved.last_error = (
                    None if verified else
                    "Product remains published now; the earlier unpublish outcome is uncertain"
                )
                unresolved.active_key = None
                unresolved.completed_at = checked
        if remote["status"] == "draft":
            listing.status = ListingStatus.ENDED
            listing.quantity = 0
            action.status = "success"
            action.mode = "remote"
            action.completed_at = checked
            action.last_error = None
            action.detail = {**dict(action.detail or {}), "remote": "draft_verified",
                             "checked_at": checked.isoformat()}
        elif unresolved is not None:
            action.status = "attention"
            action.mode = "manual"
            action.last_error = "WooCommerce remains published; review before attempting closure again"
        return {"ok": True, "status": remote["status"],
                "can_unpublish": remote["can_unpublish"],
                "verified_closed": remote["status"] == "draft",
                "checked_at": checked.isoformat(),
                "note": "Read-only WooCommerce publication check."}


@router.post("/api/app/inventory/{item_id}/marketplaces/woocommerce/close")
def unpublish_woocommerce_item_after_sale(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """An explicitly confirmed, single-record unpublish after a recent remote check."""
    with db.session_scope() as session:
        _item, listing, action = _woocommerce_close_link(session, context.workspace.id, item_id)
        check = (listing.extra or {}).get("close_check") or {}
        try:
            checked_at = datetime.fromisoformat(str(check.get("checked_at")))
            recent = checked_at.tzinfo is not None and (
                timedelta(0) <= utcnow() - checked_at <= timedelta(minutes=5)
            )
        except (TypeError, ValueError):
            recent = False
        if (not recent or listing.status not in {ListingStatus.ACTIVE, getattr(ListingStatus, "RESERVED", "reserved")}
                or action.status != "attention"
                or check.get("external_id") != listing.external_id
                or check.get("sku") != listing.external_sku
                or check.get("status") != "publish"
                or not isinstance(check.get("fingerprint"), str)):
            raise HTTPException(status_code=409, detail="Check the published WooCommerce listing again before closing")
        listing_id, external_id, sku, action_id = (
            listing.id, listing.external_id, listing.external_sku, action.id
        )
        expected_fingerprint = check["fingerprint"]
    try:
        op_id = start_inline(
            context.workspace.id, Channel.WOOCOMMERCE, "close",
            f"{listing_id}:unpublish", inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, op_id)
        op.job_payload = {
            "scope": "unpublish", "expected_status": "draft",
            "external_id": external_id, "sku": sku,
        }
        action = session.get(CrossChannelAction, action_id)
        action.status = "running"
        action.mode = "remote"
        action.attempts += 1
    try:
        result = unpublish_woocommerce_workspace_product(
            context.workspace.id, external_id=external_id, expected_sku=sku,
            expected_fingerprint=expected_fingerprint,
        )
        with db.session_scope() as session:
            listing = session.get(models.ChannelListing, listing_id)
            action = session.get(CrossChannelAction, action_id)
            item = session.get(models.InventoryItem, item_id)
            if (listing is None or listing.workspace_id != context.workspace.id
                    or listing.inventory_item_id != item_id or listing.external_id != external_id
                    or listing.external_sku != sku or item is None
                    or item.workspace_id != context.workspace.id):
                raise RuntimeError("WooCommerce link changed after unpublishing; inspect remote product")
            listing.status = ListingStatus.ENDED
            listing.quantity = 0
            extra = dict(listing.extra or {})
            extra.pop("close_check", None)
            extra["remote_unpublished_at"] = utcnow().isoformat()
            listing.extra = extra
            action.status = "success"
            action.completed_at = utcnow()
            action.last_error = None
            action.detail = {**dict(action.detail or {}), "remote": "draft_verified"}
            recompute_inventory_item(session, item)
            if int(item.quantity or 0) > 0:
                action.detail = {
                    **dict(action.detail or {}), "needs_reopen": True,
                    "reopen_reason": "Stock restored while WooCommerce unpublish was in flight",
                }
        complete_operation(op_id, result)
        return {"ok": True, "remote_verified": True,
                "status": "draft", "operation_id": str(op_id)}
    except Exception as exc:
        fail_operation(op_id, str(exc))
        with db.session_scope() as session:
            action = session.get(CrossChannelAction, action_id)
            if action and action.status == "running":
                action.status = "attention"
                action.mode = "manual"
                action.last_error = "Remote unpublish not confirmed; check publication status"
                action.completed_at = utcnow()
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(status_code=502, detail=(
            "WooCommerce closure was not confirmed. Check publication status before attempting another write."
        )) from exc


def _shopify_close_link(session, workspace_id: uuid.UUID, item_id: uuid.UUID):
    """Require a linked Shopify variant; remote adapter validates sole variant."""
    item = session.get(models.InventoryItem, item_id)
    if item is None or item.workspace_id != workspace_id:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    if not is_physical(item):
        raise HTTPException(status_code=409, detail="Confirm the physical stock record first")
    recompute_inventory_item(session, item)
    if int(item.quantity or 0) != 0:
        raise HTTPException(status_code=409, detail="Physical stock is available; cannot close the listing")
    consuming = session.execute(select(models.Sale).where(
        models.Sale.workspace_id == workspace_id,
        models.Sale.inventory_item_id == item_id,
        models.Sale.direction == "sell",
    )).scalars().all()
    if not any(sale_counts_as_sold(sale) for sale in consuming):
        raise HTTPException(status_code=409, detail="No confirmed sale consumed this physical stock")
    listings = session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id == workspace_id,
        models.ChannelListing.inventory_item_id == item_id,
        models.ChannelListing.channel == Channel.SHOPIFY,
    )).scalars().all()
    if len(listings) != 1:
        raise HTTPException(status_code=409, detail="Exactly one Shopify listing is required")
    listing = listings[0]
    if (not re.fullmatch(r"gid://shopify/ProductVariant/[1-9][0-9]*", str(listing.external_id or ""))
            or not str(listing.external_sku or "").strip()):
        raise HTTPException(status_code=409, detail="A linked Shopify ProductVariant ID and SKU are required")
    actions = session.execute(select(CrossChannelAction).where(
        CrossChannelAction.workspace_id == workspace_id,
        CrossChannelAction.inventory_item_id == item_id,
        CrossChannelAction.channel_listing_id == listing.id,
        CrossChannelAction.channel == Channel.SHOPIFY,
    ).order_by(CrossChannelAction.created_at.desc())).scalars().all()
    action = next((a for a in actions if a.status in {"attention", "error", "running"}), None)
    if action is None:
        raise HTTPException(status_code=409, detail="No outstanding sold-out closure task")
    return item, listing, action


@router.post("/api/app/inventory/{item_id}/marketplaces/shopify/check-close")
def check_shopify_item_closure(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Read publication status. Reconcile an uncertain write without resending it."""
    with db.session_scope() as session:
        _item, listing, action = _shopify_close_link(session, context.workspace.id, item_id)
        expected = listing.id, listing.external_id, listing.external_sku, action.id
    try:
        remote = read_shopify_workspace_publication(
            context.workspace.id, external_id=expected[1], expected_sku=expected[2],
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not check Shopify publication status") from exc
    with db.session_scope() as session:
        _item, listing, action = _shopify_close_link(session, context.workspace.id, item_id)
        if (listing.id, listing.external_id, listing.external_sku, action.id) != expected:
            raise HTTPException(status_code=409, detail="Closure task or link changed during inspection")
        checked = utcnow()
        extra = dict(listing.extra or {})
        extra["close_check"] = {
            "checked_at": checked.isoformat(), "external_id": expected[1],
            "sku": expected[2], "status": remote["status"],
            "fingerprint": remote["fingerprint"],
        }
        listing.extra = extra
        unresolved = session.execute(select(MarketplaceOperation).where(
            MarketplaceOperation.workspace_id == context.workspace.id,
            MarketplaceOperation.channel_listing_id == listing.id,
            MarketplaceOperation.operation_type == "close",
            MarketplaceOperation.target_key == f"{listing.id}:unpublish",
            MarketplaceOperation.status.in_(["attention", "needs_verification"]),
        ).order_by(MarketplaceOperation.created_at.desc())).scalars().first()
        if unresolved is not None:
            intent = dict(unresolved.job_payload or {})
            if (intent.get("scope") == "unpublish"
                    and intent.get("expected_status") == "draft"
                    and intent.get("external_id") == expected[1]
                    and intent.get("sku") == expected[2]):
                verified = remote["status"] == "draft"
                unresolved.status = "succeeded" if verified else "attention"
                unresolved.verification = "remote_verified" if verified else "remote_mismatch"
                unresolved.last_error = (
                    None if verified else
                    "Product remains published now; the earlier unpublish outcome is uncertain"
                )
                unresolved.active_key = None
                unresolved.completed_at = checked
        if remote["status"] == "draft":
            listing.status = ListingStatus.ENDED
            listing.quantity = 0
            action.status = "success"
            action.mode = "remote"
            action.completed_at = checked
            action.last_error = None
            action.detail = {**dict(action.detail or {}), "remote": "draft_verified",
                             "checked_at": checked.isoformat()}
        elif unresolved is not None:
            action.status = "attention"
            action.mode = "manual"
            action.last_error = "Shopify product remains active; review before attempting closure again"
        return {"ok": True, "status": remote["status"],
                "can_unpublish": remote["can_unpublish"],
                "verified_closed": remote["status"] == "draft",
                "checked_at": checked.isoformat(),
                "note": "Read-only Shopify publication check."}


@router.post("/api/app/inventory/{item_id}/marketplaces/shopify/close")
def unpublish_shopify_item_after_sale(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """An explicitly confirmed, single-record unpublish after a recent remote check."""
    with db.session_scope() as session:
        _item, listing, action = _shopify_close_link(session, context.workspace.id, item_id)
        check = (listing.extra or {}).get("close_check") or {}
        try:
            checked_at = datetime.fromisoformat(str(check.get("checked_at")))
            recent = checked_at.tzinfo is not None and (
                timedelta(0) <= utcnow() - checked_at <= timedelta(minutes=5)
            )
        except (TypeError, ValueError):
            recent = False
        if (not recent or listing.status not in {ListingStatus.ACTIVE, getattr(ListingStatus, "RESERVED", "reserved")}
                or action.status != "attention"
                or check.get("external_id") != listing.external_id
                or check.get("sku") != listing.external_sku
                or check.get("status") != "active"
                or not isinstance(check.get("fingerprint"), str)):
            raise HTTPException(status_code=409, detail="Check the published Shopify listing again before closing")
        listing_id, external_id, sku, action_id = (
            listing.id, listing.external_id, listing.external_sku, action.id
        )
        expected_fingerprint = check["fingerprint"]
    try:
        op_id = start_inline(
            context.workspace.id, Channel.SHOPIFY, "close",
            f"{listing_id}:unpublish", inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, op_id)
        op.job_payload = {
            "scope": "unpublish", "expected_status": "draft",
            "external_id": external_id, "sku": sku,
        }
        action = session.get(CrossChannelAction, action_id)
        action.status = "running"
        action.mode = "remote"
        action.attempts += 1
    try:
        result = unpublish_shopify_workspace_product(
            context.workspace.id, external_id=external_id, expected_sku=sku,
            expected_fingerprint=expected_fingerprint,
        )
        with db.session_scope() as session:
            listing = session.get(models.ChannelListing, listing_id)
            action = session.get(CrossChannelAction, action_id)
            item = session.get(models.InventoryItem, item_id)
            if (listing is None or listing.workspace_id != context.workspace.id
                    or listing.inventory_item_id != item_id or listing.external_id != external_id
                    or listing.external_sku != sku or item is None
                    or item.workspace_id != context.workspace.id):
                raise RuntimeError("Shopify link changed after unpublishing; inspect remote product")
            listing.status = ListingStatus.ENDED
            listing.quantity = 0
            extra = dict(listing.extra or {})
            extra.pop("close_check", None)
            extra["remote_unpublished_at"] = utcnow().isoformat()
            listing.extra = extra
            action.status = "success"
            action.completed_at = utcnow()
            action.last_error = None
            action.detail = {**dict(action.detail or {}), "remote": "draft_verified"}
            recompute_inventory_item(session, item)
            if int(item.quantity or 0) > 0:
                action.detail = {
                    **dict(action.detail or {}), "needs_reopen": True,
                    "reopen_reason": "Stock restored while Shopify unpublish was in flight",
                }
        complete_operation(op_id, result)
        return {"ok": True, "remote_verified": True,
                "status": "draft", "operation_id": str(op_id)}
    except Exception as exc:
        fail_operation(op_id, str(exc))
        with db.session_scope() as session:
            action = session.get(CrossChannelAction, action_id)
            if action and action.status == "running":
                action.status = "attention"
                action.mode = "manual"
                action.last_error = "Remote unpublish not confirmed; check publication status"
                action.completed_at = utcnow()
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(status_code=502, detail=(
            "Shopify closure was not confirmed. Check publication status before attempting another write."
        )) from exc


@router.post("/api/app/inventory/{item_id}/marketplaces/woocommerce/check-price")
def verify_woocommerce_item_price(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Observe the linked store regular price, without changing it."""
    with db.session_scope() as session:
        item, listing, desired, currency = _woo_price_link(
            session, context.workspace.id, item_id,
        )
        listing_id, external_id, sku = listing.id, listing.external_id, listing.external_sku
    try:
        remote = read_woocommerce_workspace_price(
            context.workspace.id, external_id=external_id, expected_sku=sku,
            expected_currency=currency,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not read WooCommerce regular price") from exc
    with db.session_scope() as session:
        _item, current, latest_desired, current_currency = _woo_price_link(
            session, context.workspace.id, item_id,
        )
        if (current.id != listing_id or current.external_id != external_id
                or current.external_sku != sku or current_currency != currency
                or latest_desired != desired):
            raise HTTPException(status_code=409, detail="Item or store link changed during price inspection")
        observed = remote["regular_price_cents"]
        matches = observed == desired
        extra = dict(current.extra or {})
        now = utcnow().isoformat()
        extra.update({
            "price_last_checked_at": now, "price_last_remote_cents": observed,
            "price_last_master_cents": desired,
            "price_last_external_id": external_id, "price_last_sku": sku,
            "price_last_currency": currency,
            "price_remote_readback_verified": matches,
        })
        current.extra = extra
        # Only price checks can clear a previous ambiguous price write.
        unresolved = session.execute(select(MarketplaceOperation).where(
            MarketplaceOperation.workspace_id == context.workspace.id,
            MarketplaceOperation.channel_listing_id == listing_id,
            MarketplaceOperation.operation_type == "update",
            MarketplaceOperation.target_key == f"{listing_id}:price",
            MarketplaceOperation.status.in_(["attention", "needs_verification"]),
        ).order_by(MarketplaceOperation.created_at.desc())).scalars().first()
        if unresolved is not None:
            was_sent = (unresolved.job_payload or {}).get("price_cents")
            intent = dict(unresolved.job_payload or {})
            if (
                type(was_sent) is int
                and intent.get("scope") == "price"
                and intent.get("external_id") == external_id
                and intent.get("sku") == sku
                and intent.get("currency") == currency
                and desired == was_sent
            ):
                confirmed = observed == was_sent
                unresolved.status = "succeeded" if confirmed else "attention"
                unresolved.verification = "remote_verified" if confirmed else "remote_mismatch"
                unresolved.last_error = (
                    None if confirmed else "WooCommerce regular price differs after uncertain update"
                )
                unresolved.active_key = None
                unresolved.completed_at = utcnow()
        if matches:
            current.price_cents = observed
        return {
            "ok": True, "matches": matches, "local_price_cents": desired,
            "remote_price_cents": observed, "currency": currency,
            "note": "Read-only WooCommerce price check; no remote change.",
        }


@router.post("/api/app/inventory/{item_id}/marketplaces/woocommerce/price")
def update_woocommerce_item_price(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Explicit one-field price update after a recent, matching remote snapshot."""
    with db.session_scope() as session:
        item, listing, desired, currency = _woo_price_link(
            session, context.workspace.id, item_id,
        )
        extra = dict(listing.extra or {})
        checked = extra.get("price_last_checked_at")
        try:
            checked_at = datetime.fromisoformat(str(checked))
            recent = checked_at.tzinfo is not None and (
                timedelta(0) <= utcnow() - checked_at <= timedelta(minutes=5)
            )
        except (ValueError, TypeError):
            recent = False
        observed = extra.get("price_last_remote_cents")
        if (not recent or type(observed) is not int
                or extra.get("price_last_master_cents") != desired
                or extra.get("price_last_external_id") != listing.external_id
                or extra.get("price_last_sku") != listing.external_sku
                or extra.get("price_last_currency") != currency):
            raise HTTPException(status_code=409, detail="Check the current WooCommerce price before updating")
        listing_id, external_id, sku = listing.id, listing.external_id, listing.external_sku
    try:
        op_id = start_inline(
            context.workspace.id, Channel.WOOCOMMERCE, "update",
            f"{listing_id}:price", inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    # Preserve the desired price for safe reconciliation if the remote PUT
    # succeeds but our response/readback becomes uncertain.
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, op_id)
        op.job_payload = {"scope": "price", "price_cents": desired,
                          "old_price_cents": observed, "currency": currency,
                          "external_id": external_id, "sku": sku}
    try:
        result = update_woocommerce_workspace_price(
            context.workspace.id, external_id=external_id,
            expected_sku=sku, expected_currency=currency,
            old_price_cents=observed, new_price_cents=desired,
        )
        with db.session_scope() as session:
            _item, current, latest_desired, latest_currency = _woo_price_link(
                session, context.workspace.id, item_id,
            )
            if (current.id != listing_id or current.external_id != external_id
                    or current.external_sku != sku or latest_currency != currency
                    or latest_desired != desired):
                raise RuntimeError("Item or store link changed during WooCommerce price update")
            current.price_cents = desired
            extra = dict(current.extra or {})
            now = utcnow().isoformat()
            extra.update({
                "price_last_checked_at": now, "price_last_remote_cents": desired,
                "price_last_master_cents": desired,
                "price_last_external_id": external_id, "price_last_sku": sku,
                "price_last_currency": currency,
                "price_remote_readback_verified": True,
            })
            current.extra = extra
        complete_operation(op_id, result)
        return {"ok": True, "operation_id": str(op_id), **result}
    except Exception as exc:
        fail_operation(op_id, str(exc))
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(status_code=502, detail=(
            "WooCommerce price update was not confirmed. Check the remote "
            "price before attempting another update."
        )) from exc


@router.post("/api/app/inventory/{item_id}/marketplaces/woocommerce/stock")
def update_woocommerce_item_stock(
    item_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    """Update the linked WooCommerce simple product or stock-managed variation."""
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        if not is_physical(item):
            raise HTTPException(status_code=409, detail="Confirm this physical stock before remote updates")
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.inventory_item_id == item_id,
                models.ChannelListing.channel == Channel.WOOCOMMERCE,
            )
        ).scalars().all()
        if len(listings) != 1:
            raise HTTPException(status_code=409, detail="Expected exactly one linked WooCommerce listing")
        listing = listings[0]
        if not re.fullmatch(r"(?:[1-9][0-9]*:)?[1-9][0-9]*", str(listing.external_id or "")):
            raise HTTPException(status_code=409, detail="Expected a WooCommerce product ID or parent:variation IDs")
        if ":" in str(listing.external_id) and not str(listing.external_sku or "").strip():
            raise HTTPException(status_code=409, detail="A linked variation SKU is required")
        external_id, expected_sku = listing.external_id, listing.external_sku
        quantity = int(item.quantity or 0)
        listing_id = listing.id

    try:
        operation_id = start_inline(
            context.workspace.id, Channel.WOOCOMMERCE, "update", str(listing_id),
            inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    # Persist what was actually requested BEFORE the remote write begins.
    # Recovery must never infer an old request from today's stock count.
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, operation_id)
        op.job_payload = {
            "scope": "stock", "quantity": quantity,
            "external_id": external_id, "sku": expected_sku,
        }
    try:
        result = update_woocommerce_workspace_stock(
            context.workspace.id,
            external_id=external_id,
            expected_sku=expected_sku,
            quantity=quantity,
        )
        with db.session_scope() as session:
            listing = session.get(models.ChannelListing, listing_id)
            item = session.get(models.InventoryItem, item_id)
            if (
                listing is None or item is None
                or item.workspace_id != context.workspace.id
                or listing.workspace_id != context.workspace.id
                or listing.channel != Channel.WOOCOMMERCE
                or listing.inventory_item_id != item_id
                or listing.external_id != external_id
                or listing.external_sku != expected_sku
                or not is_physical(item)
                or int(item.quantity or 0) != quantity
            ):
                raise RuntimeError(
                    "Physical inventory changed during the remote update; "
                    "reconcile WooCommerce stock before the next write"
                )
            listing.quantity = quantity
            listing.status = result["status"]
            extra = dict(listing.extra or {})
            extra["stock_synced_at"] = utcnow().isoformat()
            extra["stock_synced_quantity"] = quantity
            extra["stock_remote_readback_verified"] = True
            extra["stock_last_checked_at"] = utcnow().isoformat()
            extra["stock_last_remote_quantity"] = quantity
            listing.extra = extra
        complete_operation(operation_id, result)
        return {"ok": True, "operation_id": str(operation_id), **result}
    except Exception as exc:
        fail_operation(operation_id, str(exc))
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(
            status_code=502,
            detail="WooCommerce stock update was not confirmed. Inspect the remote product "
                   "before sending another update.",
        ) from exc


@router.post("/api/app/inventory/{item_id}/marketplaces/woocommerce/check-stock")
def verify_woocommerce_item_stock(
    item_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    """Remote GET-only observation; resolve ambiguous update attempts safely."""
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        if not is_physical(item):
            raise HTTPException(status_code=409, detail="Stock has not been confirmed")
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.inventory_item_id == item_id,
                models.ChannelListing.channel == Channel.WOOCOMMERCE,
            )
        ).scalars().all()
        if len(listings) != 1:
            raise HTTPException(status_code=409, detail="Expected one linked WooCommerce listing")
        listing = listings[0]
        listing_id = listing.id
        external_id, expected_sku = listing.external_id, listing.external_sku
    try:
        remote = read_woocommerce_workspace_stock(
            context.workspace.id, external_id=external_id, expected_sku=expected_sku
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not read WooCommerce stock") from exc
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        listing = session.get(models.ChannelListing, listing_id)
        if (
            item is None or listing is None
            or item.workspace_id != context.workspace.id
            or listing.workspace_id != context.workspace.id
            or not is_physical(item)
            or listing.channel != Channel.WOOCOMMERCE
            or listing.inventory_item_id != item_id
            or listing.external_id != external_id
            or listing.external_sku != expected_sku
        ):
            raise HTTPException(status_code=409, detail="Stock link changed during inspection")
        desired = int(item.quantity or 0)
        matches = (
            remote["manage_stock"] and remote["quantity"] == desired
            and remote["stock_status"] == ("instock" if desired else "outofstock")
        )
        relevant = session.execute(
            select(MarketplaceOperation).where(
                MarketplaceOperation.workspace_id == context.workspace.id,
                MarketplaceOperation.channel_listing_id == listing_id,
                MarketplaceOperation.operation_type == "update",
                MarketplaceOperation.target_key == str(listing_id),
                MarketplaceOperation.status.in_(["attention", "needs_verification"]),
            ).order_by(MarketplaceOperation.created_at.desc())
        ).scalars().first()
        if relevant is not None:
            # A normal Check stock compares against today's master quantity.
            # Only reconcile the *old write* when its original intent and
            # exact remote identity were recorded before that write.
            intent = dict(relevant.job_payload or {})
            proven = (
                intent.get("scope") == "stock"
                and intent.get("external_id") == external_id
                and intent.get("sku") == expected_sku
                and type(intent.get("quantity")) is int
                and intent["quantity"] == desired
            )
            if proven:
                relevant.status = "succeeded" if matches else "attention"
                relevant.verification = "remote_verified" if matches else "remote_mismatch"
                relevant.last_error = (
                    None if matches else
                    "Remote stock differs now. That does not prove the earlier update failed."
                )
                relevant.active_key = None
                relevant.completed_at = utcnow()
        if matches:
            listing.quantity = desired
            listing.status = remote["status"]
            extra = dict(listing.extra or {})
            extra["stock_synced_at"] = utcnow().isoformat()
            extra["stock_synced_quantity"] = desired
            extra["stock_remote_readback_verified"] = True
            listing.extra = extra
        else:
            extra = dict(listing.extra or {})
            extra["stock_remote_readback_verified"] = False
            listing.extra = extra
        extra = dict(listing.extra or {})
        extra["stock_last_checked_at"] = utcnow().isoformat()
        extra["stock_last_remote_quantity"] = remote["quantity"]
        listing.extra = extra
        return {
            "ok": True, "matches": bool(matches),
            "local_quantity": desired, "remote_quantity": remote["quantity"],
            "remote_status": remote["status"],
            "manage_stock": remote["manage_stock"],
            "note": "Read-only marketplace check; no remote product was changed.",
        }


@router.post("/api/app/inventory/{item_id}/marketplaces/shopify/stock")
def update_shopify_item_stock(
    item_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    """Synchronize confirmed physical stock to a single-location Shopify variant."""
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        if not is_physical(item):
            raise HTTPException(status_code=409, detail="Confirm this physical stock before remote updates")
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.inventory_item_id == item_id,
                models.ChannelListing.channel == Channel.SHOPIFY,
            )
        ).scalars().all()
        if len(listings) != 1:
            raise HTTPException(status_code=409, detail="Expected exactly one linked Shopify variant")
        listing = listings[0]
        if not re.fullmatch(r"gid://shopify/ProductVariant/[1-9][0-9]*", str(listing.external_id or "")):
            raise HTTPException(status_code=409, detail="A Shopify variant ID is required")
        if not str(listing.external_sku or "").strip():
            raise HTTPException(status_code=409, detail="A linked Shopify SKU is required")
        external_id, expected_sku = listing.external_id, listing.external_sku
        quantity = int(item.quantity or 0)
        listing_id = listing.id

    try:
        operation_id = start_inline(
            context.workspace.id, Channel.SHOPIFY, "update", str(listing_id),
            inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    # Persist what was actually requested BEFORE the remote write begins.
    # Recovery must never infer an old request from today's stock count.
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, operation_id)
        op.job_payload = {
            "scope": "stock", "quantity": quantity,
            "external_id": external_id, "sku": expected_sku,
        }
    try:
        result = update_shopify_workspace_stock(
            context.workspace.id,
            external_id=external_id,
            expected_sku=expected_sku,
            quantity=quantity,
            idempotency_key=str(operation_id),
        )
        with db.session_scope() as session:
            listing = session.get(models.ChannelListing, listing_id)
            item = session.get(models.InventoryItem, item_id)
            if (
                listing is None or item is None
                or item.workspace_id != context.workspace.id
                or listing.workspace_id != context.workspace.id
                or listing.channel != Channel.SHOPIFY
                or listing.inventory_item_id != item_id
                or listing.external_id != external_id
                or listing.external_sku != expected_sku
                or not is_physical(item)
                or int(item.quantity or 0) != quantity
            ):
                raise RuntimeError(
                    "Physical inventory changed during the remote update; "
                    "reconcile Shopify stock before the next write"
                )
            listing.quantity = quantity
            listing.status = result["status"]
            extra = dict(listing.extra or {})
            extra["stock_synced_at"] = utcnow().isoformat()
            extra["stock_synced_quantity"] = quantity
            extra["stock_remote_readback_verified"] = True
            extra["stock_last_checked_at"] = utcnow().isoformat()
            extra["stock_last_remote_quantity"] = quantity
            listing.extra = extra
        complete_operation(operation_id, result)
        return {"ok": True, "operation_id": str(operation_id), **result}
    except Exception as exc:
        fail_operation(operation_id, str(exc))
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(
            status_code=502,
            detail="Shopify stock update was not confirmed. Inspect the remote product "
                   "before sending another update.",
        ) from exc


@router.post("/api/app/inventory/{item_id}/marketplaces/shopify/check-stock")
def verify_shopify_item_stock(
    item_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    """Check one Shopify variant without changing it; resolve ambiguous writes."""
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        if not is_physical(item):
            raise HTTPException(status_code=409, detail="Stock has not been confirmed")
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.inventory_item_id == item_id,
                models.ChannelListing.channel == Channel.SHOPIFY,
            )
        ).scalars().all()
        if len(listings) != 1:
            raise HTTPException(status_code=409, detail="Expected exactly one linked Shopify variant")
        listing = listings[0]
        listing_id = listing.id
        external_id, expected_sku = listing.external_id, listing.external_sku
    try:
        remote = read_shopify_workspace_stock(
            context.workspace.id, external_id=external_id, expected_sku=expected_sku
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not read Shopify stock") from exc
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        listing = session.get(models.ChannelListing, listing_id)
        if (
            item is None or listing is None
            or item.workspace_id != context.workspace.id
            or listing.workspace_id != context.workspace.id
            or not is_physical(item)
            or listing.channel != Channel.SHOPIFY
            or listing.inventory_item_id != item_id
            or listing.external_id != external_id
            or listing.external_sku != expected_sku
        ):
            raise HTTPException(status_code=409, detail="Stock link changed during inspection")
        desired = int(item.quantity or 0)
        matches = (
            remote["manage_stock"] and remote["quantity"] == desired
            and remote["stock_status"] == ("instock" if desired else "outofstock")
        )
        relevant = session.execute(
            select(MarketplaceOperation).where(
                MarketplaceOperation.workspace_id == context.workspace.id,
                MarketplaceOperation.channel_listing_id == listing_id,
                MarketplaceOperation.operation_type == "update",
                MarketplaceOperation.target_key == str(listing_id),
                MarketplaceOperation.status.in_(["attention", "needs_verification"]),
            ).order_by(MarketplaceOperation.created_at.desc())
        ).scalars().first()
        if relevant is not None:
            # A normal Check stock compares against today's master quantity.
            # Only reconcile the *old write* when its original intent and
            # exact remote identity were recorded before that write.
            intent = dict(relevant.job_payload or {})
            proven = (
                intent.get("scope") == "stock"
                and intent.get("external_id") == external_id
                and intent.get("sku") == expected_sku
                and type(intent.get("quantity")) is int
                and intent["quantity"] == desired
            )
            if proven:
                relevant.status = "succeeded" if matches else "attention"
                relevant.verification = "remote_verified" if matches else "remote_mismatch"
                relevant.last_error = (
                    None if matches else
                    "Remote stock differs now. That does not prove the earlier update failed."
                )
                relevant.active_key = None
                relevant.completed_at = utcnow()
        if matches:
            listing.quantity = desired
            listing.status = remote["status"]
            extra = dict(listing.extra or {})
            extra["stock_synced_at"] = utcnow().isoformat()
            extra["stock_synced_quantity"] = desired
            extra["stock_remote_readback_verified"] = True
            listing.extra = extra
        else:
            extra = dict(listing.extra or {})
            extra["stock_remote_readback_verified"] = False
            listing.extra = extra
        extra = dict(listing.extra or {})
        extra["stock_last_checked_at"] = utcnow().isoformat()
        extra["stock_last_remote_quantity"] = remote["quantity"]
        listing.extra = extra
        return {
            "ok": True, "matches": bool(matches),
            "local_quantity": desired, "remote_quantity": remote["quantity"],
            "remote_status": remote["status"],
            "manage_stock": remote["manage_stock"],
            "note": "Read-only marketplace check; no remote product was changed.",
        }


def _shopify_price_link(session, workspace_id: uuid.UUID, item_id: uuid.UUID):
    item = session.get(models.InventoryItem, item_id)
    if item is None or item.workspace_id != workspace_id:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    if not is_physical(item):
        raise HTTPException(status_code=409, detail="Confirm physical stock before changing store prices")
    amount = (item.attributes or {}).get("default_price_cents")
    if type(amount) is not int or not 0 < amount <= 2000000:
        raise HTTPException(status_code=409, detail="Set a valid default asking price before checking Shopify")
    currency = str(item.currency or "").strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", currency):
        raise HTTPException(status_code=409, detail="Set the item's three-letter currency first")
    listings = session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id == workspace_id,
        models.ChannelListing.inventory_item_id == item_id,
        models.ChannelListing.channel == Channel.SHOPIFY,
    )).scalars().all()
    if len(listings) != 1:
        raise HTTPException(status_code=409, detail="Expected one linked Shopify listing")
    listing = listings[0]
    if (not re.fullmatch(r"gid://shopify/ProductVariant/[1-9][0-9]*", str(listing.external_id or ""))
            or not str(listing.external_sku or "").strip()):
        raise HTTPException(status_code=409, detail="A Shopify variant ID and confirmed SKU are required")
    if listing.currency and str(listing.currency).upper() != currency:
        raise HTTPException(status_code=409, detail="Linked listing and inventory currencies differ")
    return item, listing, amount, currency


@router.post("/api/app/inventory/{item_id}/marketplaces/shopify/check-price")
def verify_shopify_item_price(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Observe the linked Shopify variant base price without changing it."""
    with db.session_scope() as session:
        item, listing, desired, currency = _shopify_price_link(
            session, context.workspace.id, item_id,
        )
        listing_id, external_id, sku = listing.id, listing.external_id, listing.external_sku
    try:
        remote = read_shopify_workspace_price(
            context.workspace.id, external_id=external_id, expected_sku=sku,
            expected_currency=currency,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not read Shopify base price") from exc
    with db.session_scope() as session:
        _item, current, latest_desired, current_currency = _shopify_price_link(
            session, context.workspace.id, item_id,
        )
        if (current.id != listing_id or current.external_id != external_id
                or current.external_sku != sku or current_currency != currency
                or latest_desired != desired):
            raise HTTPException(status_code=409, detail="Item or store link changed during price inspection")
        observed = remote["regular_price_cents"]
        matches = observed == desired
        extra = dict(current.extra or {})
        now = utcnow().isoformat()
        extra.update({
            "price_last_checked_at": now, "price_last_remote_cents": observed,
            "price_last_master_cents": desired,
            "price_last_external_id": external_id, "price_last_sku": sku,
            "price_last_currency": currency,
            "price_remote_readback_verified": matches,
        })
        current.extra = extra
        # Only price checks can clear a previous ambiguous price write.
        unresolved = session.execute(select(MarketplaceOperation).where(
            MarketplaceOperation.workspace_id == context.workspace.id,
            MarketplaceOperation.channel_listing_id == listing_id,
            MarketplaceOperation.operation_type == "update",
            MarketplaceOperation.target_key == f"{listing_id}:price",
            MarketplaceOperation.status.in_(["attention", "needs_verification"]),
        ).order_by(MarketplaceOperation.created_at.desc())).scalars().first()
        if unresolved is not None:
            was_sent = (unresolved.job_payload or {}).get("price_cents")
            intent = dict(unresolved.job_payload or {})
            if (
                type(was_sent) is int
                and intent.get("scope") == "price"
                and intent.get("external_id") == external_id
                and intent.get("sku") == sku
                and intent.get("currency") == currency
                and desired == was_sent
            ):
                confirmed = observed == was_sent
                unresolved.status = "succeeded" if confirmed else "attention"
                unresolved.verification = "remote_verified" if confirmed else "remote_mismatch"
                unresolved.last_error = (
                    None if confirmed else "Shopify base price differs after uncertain update"
                )
                unresolved.active_key = None
                unresolved.completed_at = utcnow()
        if matches:
            current.price_cents = observed
        return {
            "ok": True, "matches": matches, "local_price_cents": desired,
            "remote_price_cents": observed, "currency": currency,
            "note": "Read-only Shopify price check; no remote change.",
        }


@router.post("/api/app/inventory/{item_id}/marketplaces/shopify/price")
def update_shopify_item_price(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Explicit one-field price update after a recent, matching remote snapshot."""
    with db.session_scope() as session:
        item, listing, desired, currency = _shopify_price_link(
            session, context.workspace.id, item_id,
        )
        extra = dict(listing.extra or {})
        checked = extra.get("price_last_checked_at")
        try:
            checked_at = datetime.fromisoformat(str(checked))
            recent = checked_at.tzinfo is not None and (
                timedelta(0) <= utcnow() - checked_at <= timedelta(minutes=5)
            )
        except (ValueError, TypeError):
            recent = False
        observed = extra.get("price_last_remote_cents")
        if (not recent or type(observed) is not int
                or extra.get("price_last_master_cents") != desired
                or extra.get("price_last_external_id") != listing.external_id
                or extra.get("price_last_sku") != listing.external_sku
                or extra.get("price_last_currency") != currency):
            raise HTTPException(status_code=409, detail="Check the current Shopify price before updating")
        listing_id, external_id, sku = listing.id, listing.external_id, listing.external_sku
    try:
        op_id = start_inline(
            context.workspace.id, Channel.SHOPIFY, "update",
            f"{listing_id}:price", inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    # Preserve the desired price for safe reconciliation if the GraphQL mutation
    # succeeds but the response/readback becomes uncertain.
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, op_id)
        op.job_payload = {"scope": "price", "price_cents": desired,
                          "old_price_cents": observed, "currency": currency,
                          "external_id": external_id, "sku": sku}
    try:
        result = update_shopify_workspace_price(
            context.workspace.id, external_id=external_id,
            expected_sku=sku, expected_currency=currency,
            old_price_cents=observed, new_price_cents=desired,
        )
        with db.session_scope() as session:
            _item, current, latest_desired, latest_currency = _shopify_price_link(
                session, context.workspace.id, item_id,
            )
            if (current.id != listing_id or current.external_id != external_id
                    or current.external_sku != sku or latest_currency != currency
                    or latest_desired != desired):
                raise RuntimeError("Item or store link changed during Shopify price update")
            current.price_cents = desired
            extra = dict(current.extra or {})
            now = utcnow().isoformat()
            extra.update({
                "price_last_checked_at": now, "price_last_remote_cents": desired,
                "price_last_master_cents": desired,
                "price_last_external_id": external_id, "price_last_sku": sku,
                "price_last_currency": currency,
                "price_remote_readback_verified": True,
            })
            current.extra = extra
        complete_operation(op_id, result)
        return {"ok": True, "operation_id": str(op_id), **result}
    except Exception as exc:
        fail_operation(op_id, str(exc))
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(status_code=502, detail=(
            "Shopify price update was not confirmed. Check the remote "
            "price before attempting another update."
        )) from exc



def _wix_price_link(session, workspace_id: uuid.UUID, item_id: uuid.UUID):
    item = session.get(models.InventoryItem, item_id)
    if item is None or item.workspace_id != workspace_id:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    if not is_physical(item):
        raise HTTPException(status_code=409, detail="Confirm physical stock before changing store prices")
    amount = (item.attributes or {}).get("default_price_cents")
    if type(amount) is not int or not 0 < amount <= 2000000:
        raise HTTPException(status_code=409, detail="Set a valid default asking price before checking Wix")
    currency = str(item.currency or "").strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", currency):
        raise HTTPException(status_code=409, detail="Set the item's three-letter currency first")
    listings = session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id == workspace_id,
        models.ChannelListing.inventory_item_id == item_id,
        models.ChannelListing.channel == Channel.WIX,
    )).scalars().all()
    if len(listings) != 1:
        raise HTTPException(status_code=409, detail="Expected one linked Wix listing")
    listing = listings[0]
    if (not re.fullmatch(r"[0-9a-fA-F-]{36}:[0-9a-fA-F-]{36}", str(listing.external_id or ""))
            or not str(listing.external_sku or "").strip()):
        raise HTTPException(status_code=409, detail="A Wix product:variant ID and confirmed SKU are required")
    if listing.currency and str(listing.currency).upper() != currency:
        raise HTTPException(status_code=409, detail="Linked listing and inventory currencies differ")
    return item, listing, amount, currency


@router.post("/api/app/inventory/{item_id}/marketplaces/wix/check-price")
def verify_wix_item_price(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Observe Wix Catalog V3 default-variant actual price without changing it."""
    with db.session_scope() as session:
        item, listing, desired, currency = _wix_price_link(
            session, context.workspace.id, item_id,
        )
        listing_id, external_id, sku = listing.id, listing.external_id, listing.external_sku
    try:
        remote = read_wix_workspace_price(
            context.workspace.id, external_id=external_id, expected_sku=sku,
            expected_currency=currency,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not read Wix actual price") from exc
    with db.session_scope() as session:
        _item, current, latest_desired, current_currency = _wix_price_link(
            session, context.workspace.id, item_id,
        )
        if (current.id != listing_id or current.external_id != external_id
                or current.external_sku != sku or current_currency != currency
                or latest_desired != desired):
            raise HTTPException(status_code=409, detail="Item or store link changed during price inspection")
        observed = remote["regular_price_cents"]
        matches = observed == desired
        extra = dict(current.extra or {})
        now = utcnow().isoformat()
        extra.update({
            "price_last_checked_at": now, "price_last_remote_cents": observed,
            "price_last_master_cents": desired,
            "price_last_external_id": external_id, "price_last_sku": sku,
            "price_last_currency": currency,
            "price_remote_readback_verified": matches,
        })
        current.extra = extra
        # Only price checks can clear a previous ambiguous price write.
        unresolved = session.execute(select(MarketplaceOperation).where(
            MarketplaceOperation.workspace_id == context.workspace.id,
            MarketplaceOperation.channel_listing_id == listing_id,
            MarketplaceOperation.operation_type == "update",
            MarketplaceOperation.target_key == f"{listing_id}:price",
            MarketplaceOperation.status.in_(["attention", "needs_verification"]),
        ).order_by(MarketplaceOperation.created_at.desc())).scalars().first()
        if unresolved is not None:
            was_sent = (unresolved.job_payload or {}).get("price_cents")
            intent = dict(unresolved.job_payload or {})
            if (
                type(was_sent) is int
                and intent.get("scope") == "price"
                and intent.get("external_id") == external_id
                and intent.get("sku") == sku
                and intent.get("currency") == currency
                and desired == was_sent
            ):
                confirmed = observed == was_sent
                unresolved.status = "succeeded" if confirmed else "attention"
                unresolved.verification = "remote_verified" if confirmed else "remote_mismatch"
                unresolved.last_error = (
                    None if confirmed else "Wix actual price differs after uncertain update"
                )
                unresolved.active_key = None
                unresolved.completed_at = utcnow()
        if matches:
            current.price_cents = observed
        return {
            "ok": True, "matches": matches, "local_price_cents": desired,
            "remote_price_cents": observed, "currency": currency,
            "note": "Read-only Wix price check; no remote change.",
        }


@router.post("/api/app/inventory/{item_id}/marketplaces/wix/price")
def update_wix_item_price(
    item_id: uuid.UUID, context: RequestContext = Depends(require_write_context),
):
    """Update a default Wix variant price after a recent remote snapshot."""
    with db.session_scope() as session:
        item, listing, desired, currency = _wix_price_link(
            session, context.workspace.id, item_id,
        )
        extra = dict(listing.extra or {})
        checked = extra.get("price_last_checked_at")
        try:
            checked_at = datetime.fromisoformat(str(checked))
            recent = checked_at.tzinfo is not None and (
                timedelta(0) <= utcnow() - checked_at <= timedelta(minutes=5)
            )
        except (ValueError, TypeError):
            recent = False
        observed = extra.get("price_last_remote_cents")
        if (not recent or type(observed) is not int
                or extra.get("price_last_master_cents") != desired
                or extra.get("price_last_external_id") != listing.external_id
                or extra.get("price_last_sku") != listing.external_sku
                or extra.get("price_last_currency") != currency):
            raise HTTPException(status_code=409, detail="Check the current Wix price before updating")
        listing_id, external_id, sku = listing.id, listing.external_id, listing.external_sku
    try:
        op_id = start_inline(
            context.workspace.id, Channel.WIX, "update",
            f"{listing_id}:price", inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    # Preserve the desired price for safe reconciliation if the revision-checked PATCH
    # succeeds but the response/readback becomes uncertain.
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, op_id)
        op.job_payload = {"scope": "price", "price_cents": desired,
                          "old_price_cents": observed, "currency": currency,
                          "external_id": external_id, "sku": sku}
    try:
        result = update_wix_workspace_price(
            context.workspace.id, external_id=external_id,
            expected_sku=sku, expected_currency=currency,
            old_price_cents=observed, new_price_cents=desired,
        )
        with db.session_scope() as session:
            _item, current, latest_desired, latest_currency = _wix_price_link(
                session, context.workspace.id, item_id,
            )
            if (current.id != listing_id or current.external_id != external_id
                    or current.external_sku != sku or latest_currency != currency
                    or latest_desired != desired):
                raise RuntimeError("Item or store link changed during Wix price update")
            current.price_cents = desired
            extra = dict(current.extra or {})
            now = utcnow().isoformat()
            extra.update({
                "price_last_checked_at": now, "price_last_remote_cents": desired,
                "price_last_master_cents": desired,
                "price_last_external_id": external_id, "price_last_sku": sku,
                "price_last_currency": currency,
                "price_remote_readback_verified": True,
            })
            current.extra = extra
        complete_operation(op_id, result)
        return {"ok": True, "operation_id": str(op_id), **result}
    except Exception as exc:
        fail_operation(op_id, str(exc))
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(status_code=502, detail=(
            "Wix price update was not confirmed. Check the remote "
            "price before attempting another update."
        )) from exc




@router.post("/api/app/inventory/{item_id}/marketplaces/wix/stock")
def update_wix_item_stock(
    item_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    """Explicit Wix V3 single-location stock sync using inventory revisions."""
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        if not is_physical(item):
            raise HTTPException(status_code=409, detail="Confirm this physical stock before remote updates")
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.inventory_item_id == item_id,
                models.ChannelListing.channel == Channel.WIX,
            )
        ).scalars().all()
        if len(listings) != 1:
            raise HTTPException(status_code=409, detail="Expected exactly one linked Wix variant")
        listing = listings[0]
        parts = str(listing.external_id or "").split(":")
        try:
            if len(parts) != 2 or any(str(uuid.UUID(value)) != value.lower() for value in parts):
                raise ValueError("Invalid Wix product:variant ID")
        except (ValueError, AttributeError):
            raise HTTPException(status_code=409, detail="A Wix product:variant identity is required")
        if not str(listing.external_sku or "").strip():
            raise HTTPException(status_code=409, detail="A linked Wix SKU is required")
        external_id, expected_sku = listing.external_id, listing.external_sku
        quantity = int(item.quantity or 0)
        listing_id = listing.id

    try:
        operation_id = start_inline(
            context.workspace.id, Channel.WIX, "update", str(listing_id),
            inventory_item_id=item_id,
            channel_listing_id=listing_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    # Persist what was actually requested BEFORE the remote write begins.
    # Recovery must never infer an old request from today's stock count.
    with db.session_scope() as session:
        op = session.get(MarketplaceOperation, operation_id)
        op.job_payload = {
            "scope": "stock", "quantity": quantity,
            "external_id": external_id, "sku": expected_sku,
        }
    try:
        result = update_wix_workspace_stock(
            context.workspace.id,
            external_id=external_id,
            expected_sku=expected_sku,
            quantity=quantity,
        )
        with db.session_scope() as session:
            listing = session.get(models.ChannelListing, listing_id)
            item = session.get(models.InventoryItem, item_id)
            if (
                listing is None or item is None
                or item.workspace_id != context.workspace.id
                or listing.workspace_id != context.workspace.id
                or listing.channel != Channel.WIX
                or listing.inventory_item_id != item_id
                or listing.external_id != external_id
                or listing.external_sku != expected_sku
                or not is_physical(item)
                or int(item.quantity or 0) != quantity
            ):
                raise RuntimeError(
                    "Physical inventory changed during the remote update; "
                    "reconcile Wix stock before the next write"
                )
            listing.quantity = quantity
            listing.status = result["status"]
            extra = dict(listing.extra or {})
            extra["stock_synced_at"] = utcnow().isoformat()
            extra["stock_synced_quantity"] = quantity
            extra["stock_remote_readback_verified"] = True
            extra["stock_last_checked_at"] = utcnow().isoformat()
            extra["stock_last_remote_quantity"] = quantity
            listing.extra = extra
        complete_operation(operation_id, result)
        return {"ok": True, "operation_id": str(operation_id), **result}
    except Exception as exc:
        fail_operation(operation_id, str(exc))
        if isinstance(exc, ValueError):
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        raise HTTPException(
            status_code=502,
            detail="Wix stock update was not confirmed. Inspect the remote product "
                   "before sending another update.",
        ) from exc


@router.post("/api/app/inventory/{item_id}/marketplaces/wix/check-stock")
def verify_wix_item_stock(
    item_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    """Check one Wix variant without changing it; resolve ambiguous writes."""
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        if item is None or item.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        if not is_physical(item):
            raise HTTPException(status_code=409, detail="Stock has not been confirmed")
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.inventory_item_id == item_id,
                models.ChannelListing.channel == Channel.WIX,
            )
        ).scalars().all()
        if len(listings) != 1:
            raise HTTPException(status_code=409, detail="Expected exactly one linked Wix variant")
        listing = listings[0]
        listing_id = listing.id
        external_id, expected_sku = listing.external_id, listing.external_sku
    try:
        remote = read_wix_workspace_stock(
            context.workspace.id, external_id=external_id, expected_sku=expected_sku
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Could not read Wix stock") from exc
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        listing = session.get(models.ChannelListing, listing_id)
        if (
            item is None or listing is None
            or item.workspace_id != context.workspace.id
            or listing.workspace_id != context.workspace.id
            or not is_physical(item)
            or listing.channel != Channel.WIX
            or listing.inventory_item_id != item_id
            or listing.external_id != external_id
            or listing.external_sku != expected_sku
        ):
            raise HTTPException(status_code=409, detail="Stock link changed during inspection")
        desired = int(item.quantity or 0)
        matches = (
            remote["manage_stock"] and remote["quantity"] == desired
            and remote["stock_status"] == ("instock" if desired else "outofstock")
        )
        relevant = session.execute(
            select(MarketplaceOperation).where(
                MarketplaceOperation.workspace_id == context.workspace.id,
                MarketplaceOperation.channel_listing_id == listing_id,
                MarketplaceOperation.operation_type == "update",
                MarketplaceOperation.target_key == str(listing_id),
                MarketplaceOperation.status.in_(["attention", "needs_verification"]),
            ).order_by(MarketplaceOperation.created_at.desc())
        ).scalars().first()
        if relevant is not None:
            # A normal Check stock compares against today's master quantity.
            # Only reconcile the *old write* when its original intent and
            # exact remote identity were recorded before that write.
            intent = dict(relevant.job_payload or {})
            proven = (
                intent.get("scope") == "stock"
                and intent.get("external_id") == external_id
                and intent.get("sku") == expected_sku
                and type(intent.get("quantity")) is int
                and intent["quantity"] == desired
            )
            if proven:
                relevant.status = "succeeded" if matches else "attention"
                relevant.verification = "remote_verified" if matches else "remote_mismatch"
                relevant.last_error = (
                    None if matches else
                    "Remote stock differs now. That does not prove the earlier update failed."
                )
                relevant.active_key = None
                relevant.completed_at = utcnow()
        if matches:
            listing.quantity = desired
            listing.status = remote["status"]
            extra = dict(listing.extra or {})
            extra["stock_synced_at"] = utcnow().isoformat()
            extra["stock_synced_quantity"] = desired
            extra["stock_remote_readback_verified"] = True
            listing.extra = extra
        else:
            extra = dict(listing.extra or {})
            extra["stock_remote_readback_verified"] = False
            listing.extra = extra
        extra = dict(listing.extra or {})
        extra["stock_last_checked_at"] = utcnow().isoformat()
        extra["stock_last_remote_quantity"] = remote["quantity"]
        listing.extra = extra
        return {
            "ok": True, "matches": bool(matches),
            "local_quantity": desired, "remote_quantity": remote["quantity"],
            "remote_status": remote["status"],
            "manage_stock": remote["manage_stock"],
            "note": "Read-only marketplace check; no remote product was changed.",
        }


@router.get("/api/app/inventory/{item_id}/cross-list")
def cross_list_preview(
    item_id: uuid.UUID,
    source_listing_id: uuid.UUID | None = None,
    context: RequestContext = Depends(require_context),
):
    try:
        with db.session_scope() as session:
            candidate = cross_listing.build_candidate(
                session,
                context.workspace.id,
                item_id,
                source_listing_id=source_listing_id,
            )
            destination_order = {
                Channel.WOOCOMMERCE: 1,
                Channel.SHOPIFY: 2,
                Channel.WIX: 3,
                Channel.EBAY: 4,
                Channel.ETSY: 5,
                Channel.BIGCOMMERCE: 6,
                Channel.SQUARESPACE: 7,
                Channel.DEPOP: 8,
                Channel.VESTIAIRE: 1,
            }
            destination_infos = [
                info
                for info in connector_catalog()
                if info["channel"] not in {
                    Channel.VINTED,
                    Channel.CSV,
                    Channel.EXCEL,
                }
            ]
            destination_infos.sort(
                key=lambda info: destination_order.get(info["channel"], 99)
            )
            destinations = [
                _cross_list_destination_status(
                    session,
                    context.workspace,
                    item_id,
                    candidate,
                    info,
                )
                for info in destination_infos
            ]
    except ValueError as exc:
        detail = str(exc)
        raise HTTPException(
            status_code=404 if detail == "Inventory item not found" else 400,
            detail=detail,
        ) from exc
    return {
        **candidate,
        "destinations": destinations,
    }


@router.post("/api/app/inventory/{item_id}/vestiaire")
def vestiaire_save(item_id: uuid.UUID, payload: VestiaireManualRequest,
                   context: RequestContext = Depends(require_write_context)):
    try:
        with db.session_scope() as session:
            # Lock before reading candidate or current stock, including cross-item references.
            from app.reseller_repository import lock_workspace
            lock_workspace(session, context.workspace.id)
            vestiaire.owned_item(session, context.workspace.id, item_id, lock=True)
            candidate = cross_listing.build_candidate(session, context.workspace.id, item_id,
                source_listing_id=payload.source_listing_id)
            return vestiaire.save(session, context.workspace, item_id, candidate, payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=404 if str(exc) == "Inventory item not found" else 400, detail=str(exc)) from exc


@router.get("/api/app/inventory/{item_id}/vestiaire/photos.zip")
def vestiaire_photos(item_id: uuid.UUID, context: RequestContext = Depends(require_context)):
    rate_limiter.check(f"vestiaire-export:{context.workspace.id}", limit=20, window_seconds=60)
    with db.session_scope() as session:
        try:
            item = vestiaire.owned_item(session, context.workspace.id, item_id)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        draft = (item.attributes or {}).get(vestiaire.DRAFT_KEY)
        if not draft:
            raise HTTPException(status_code=400, detail="Save a reviewed draft first")
        draft = dict(draft)
        local_photos = list(session.scalars(select(RestorationPhoto.image).where(
            RestorationPhoto.workspace_id == context.workspace.id,
            RestorationPhoto.item_id == item_id, RestorationPhoto.phase == "listing"
        ).order_by(RestorationPhoto.position, RestorationPhoto.created_at, RestorationPhoto.id).limit(12)))
    data, count, total = vestiaire.export_zip(draft, local_photos=local_photos)
    return Response(content=data, media_type="application/zip", headers={
        "Content-Disposition": 'attachment; filename="vestiaire-listing.zip"',
        "Cache-Control":"no-store", "X-Photos-Available":str(count), "X-Photos-Total":str(total),
    })


@router.post("/api/app/inventory/{item_id}/cross-list/{channel}")
def cross_list_publish(
    item_id: uuid.UUID,
    channel: str,
    payload: CrossListPublishRequest,
    context: RequestContext = Depends(require_write_context),
):
    channel = channel.strip().lower()
    if channel not in cross_listing.DIRECT_CREATE_CHANNELS:
        raise HTTPException(
            status_code=400,
            detail=f"{channel} direct publishing is not implemented yet.",
        )
    if not has_workspace_connector_credentials(context.workspace.id, channel):
        raise HTTPException(
            status_code=400,
            detail=f"Connect {channel} with write-capable credentials before publishing.",
        )
    try:
        with db.session_scope() as session:
            candidate = cross_listing.build_candidate(
                session,
                context.workspace.id,
                item_id,
                source_listing_id=payload.source_listing_id,
            )
        overrides = payload.model_dump(exclude_unset=True)
        overrides.pop("source_listing_id", None)
        if overrides:
            candidate = cross_listing.apply_overrides(candidate, overrides)
        if candidate.get("missing"):
            raise ValueError("Listing is missing: " + ", ".join(map(str, candidate["missing"])))
        with db.session_scope() as session:
            if cross_listing.existing_channel_listing(session, context.workspace.id, item_id, channel):
                raise ValueError("This physical item already has a listing on this marketplace.")
        operation_id = start_inline(
            context.workspace.id, channel, "publish", str(item_id),
            inventory_item_id=item_id,
        )
        try:
            result = cross_listing.publish(
                context.workspace.id, item_id, channel, candidate,
            )
        except Exception as exc:
            # The remote call may have succeeded before a response or local
            # linkage failed. Block blind duplicate creation on retry.
            fail_operation(operation_id, str(exc))
            raise
        complete_operation(operation_id, result)
        return {**result, "operation_id": str(operation_id)}
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/app/inventory/{item_id}/link")
def link_listing(
    item_id: uuid.UUID,
    payload: ListingLinkRequest,
    context: RequestContext = Depends(require_write_context),
):
    try:
        listing_id = uuid.UUID(payload.listing_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid listing id") from exc
    with db.session_scope() as session:
        item = session.get(models.InventoryItem, item_id)
        listing = session.get(models.ChannelListing, listing_id)
        if (
            item is None or listing is None
            or item.workspace_id != context.workspace.id
            or listing.workspace_id != context.workspace.id
        ):
            raise HTTPException(status_code=404, detail="Item or listing not found")
        previous_item_id = listing.inventory_item_id
        if previous_item_id and previous_item_id != item.id:
            associated_sales = session.execute(
                select(models.Sale.id).where(
                    models.Sale.workspace_id == context.workspace.id,
                    models.Sale.inventory_item_id == previous_item_id,
                ).limit(1)
            ).first()
            if associated_sales:
                raise HTTPException(
                    status_code=409,
                    detail="This listing's previous stock record has linked sales. "
                           "Use Reconcile → merge items so sales and listings move together.",
                )
        confirm_physical_relation(session, item)
        listing.inventory_item_id = item.id
        extra = dict(listing.extra or {})
        extra["master_link_confirmed_at"] = utcnow().isoformat()
        extra["master_link_source"] = "user"
        listing.extra = extra
        session.flush()
        recompute_inventory_item(session, item)
        if previous_item_id and previous_item_id != item.id:
            previous = session.get(models.InventoryItem, previous_item_id)
            if previous is not None and previous.workspace_id == context.workspace.id:
                recompute_inventory_item(session, previous)
    return {"ok": True}


@router.get("/api/app/inventory/store-stock-audit")
def get_store_stock_audit(context: RequestContext = Depends(require_context)):
    """Return last bulk read-only audit; never contacts marketplaces on GET."""
    return store_stock_audit.latest(context.workspace.id)


@router.post("/api/app/inventory/store-stock-audit")
def start_store_stock_audit(context: RequestContext = Depends(require_write_context)):
    """Queue one background read-only remote stock scan, never a stock update."""
    with db.session_scope() as session:
        count = len(store_stock_audit.candidates(session, context.workspace.id))
    if count == 0:
        raise HTTPException(status_code=409, detail="No linked physical stock in supported stores")
    if count > store_stock_audit.MAX_TARGETS:
        raise HTTPException(
            status_code=409,
            detail="Too many linked store listings for one check (limit 100). No scan was started.",
        )
    job_id = jobs.enqueue_unique(
        store_stock_audit.JOB_TYPE, {"version": 1}, context.workspace.id,
    )
    return {"ok": True, "job_id": str(job_id), "eligible": count,
            "message": "Stock check queued. No marketplace quantities will be changed."}


@router.get("/api/app/inventory/relationship-audit")
def inventory_relationship_audit(context: RequestContext = Depends(require_context)):
    """Read-only, workspace-scoped inventory relationship warnings.

    Exact-SKU matches and same-title/ISBN suggestions are *not* merges.
    Only the user's explicit reconciliation may assert physical identity.
    """
    with db.session_scope() as session:
        items = session.execute(
            select(models.InventoryItem).where(
                models.InventoryItem.workspace_id == context.workspace.id,
            )
        ).scalars().all()
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
            )
        ).scalars().all()
        by_id = {item.id: item for item in items}
        provisional = [
            {
                "item_id": str(item.id), "sku": item.sku, "title": item.title,
                "channel": (item.attributes or {}).get("connector_import_channel"),
            } for item in items if is_provisional(item)
        ]
        orphan = [
            {"listing_id": str(row.id), "channel": row.channel, "external_id": row.external_id}
            for row in listings if row.inventory_item_id not in by_id
        ]
        sku_refs: dict[str, set[uuid.UUID]] = {}
        for row in listings:
            sku = str(row.external_sku or "").strip().upper()
            if sku and row.inventory_item_id in by_id:
                sku_refs.setdefault(sku, set()).add(row.inventory_item_id)
        shared_skus = [
            {"sku": sku, "item_ids": sorted(str(value) for value in item_ids)}
            for sku, item_ids in sku_refs.items() if len(item_ids) > 1
        ]
        shared_skus.sort(key=lambda row: row["sku"])
        per_market: dict[tuple[uuid.UUID, str], list[str]] = {}
        for row in listings:
            if row.inventory_item_id in by_id and row.status == ListingStatus.ACTIVE:
                per_market.setdefault((row.inventory_item_id, row.channel), []).append(row.external_id)
        multi_active = [
            {
                "item_id": str(item_id),
                "channel": channel,
                "external_ids": sorted(external_ids),
            }
            for (item_id, channel), external_ids in per_market.items()
            if len(external_ids) > 1
        ]
        suggestions = reconciliation_suggestions(session, context.workspace.id)
    return {
        "stock_items": len(items),
        "physical": sum(is_physical(item) for item in items),
        "provisional": provisional,
        "legacy_unclassified": sum(not is_physical(item) and not is_provisional(item) for item in items),
        "unlinked_listings": orphan,
        "shared_marketplace_skus": shared_skus,
        "multi_active_same_market": multi_active,
        "duplicate_candidates": [
            {
                "confidence": row["confidence"],
                "reasons": row["reasons"],
                "item_a_id": row["item_a"]["id"],
                "item_b_id": row["item_b"]["id"],
            }
            for row in suggestions
        ],
        "policy": "Suggestions and shared SKUs never merge stock automatically.",
    }


@router.get("/api/app/reconciliation")
def reconciliation(context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        suggestions = reconciliation_suggestions(session, context.workspace.id)
    return {
        "suggestions": suggestions,
        "count": len(suggestions),
        "high_confidence": sum(1 for row in suggestions if row["confidence"] == "high"),
        "policy": {
            "automatic_merges": False,
            "fuzzy_matching": False,
            "signals": [
                "exact SKU",
                "exact ISBN",
                "exact title + author",
                "exact title + publisher + publication year",
                "exact title + brand + size",
            ],
        },
    }


@router.post("/api/app/reconciliation/apply")
def apply_reconciliation(
    payload: ReconciliationApplyRequest,
    context: RequestContext = Depends(require_write_context),
):
    merge_pairs = [(row.target_item_id, row.source_item_id) for row in payload.merges]
    try:
        with db.session_scope() as session:
            results = apply_reconciliation_merges(
                session,
                context.workspace.id,
                merge_pairs,
            )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "ok": True,
        "merged": results,
        "count": sum(len(row["merged_source_item_ids"]) for row in results),
    }


@router.get("/api/app/today")
def today(context: RequestContext = Depends(require_context)):
    settings = strategy_settings(context.workspace.settings)
    now = datetime.now(timezone.utc)
    with db.session_scope() as session:
        behavior = build_vinted_analytics(
            session,
            context.workspace.id,
            days=30,
            strategy=settings,
            now=now,
            listing_limit=None,
        )
        actions: list[dict[str, Any]] = []
        work_queue: list[dict[str, Any]] = []

        for row in behavior.get("listings") or []:
            recommendation = row.get("recommendation") or {}
            if recommendation.get("priority", 0):
                label, priority = recommendation["label"], recommendation["priority"]
            elif recommendation.get("kind") == "insufficient" and row.get("age_days") is not None and row["age_days"] >= settings["very_stale_days"]:
                label, priority = "Review stale listing evidence", 50
            else:
                continue
            action = {
                "listing_id": row["listing_id"],
                "item_id": row.get("item_id"),
                "title": row["title"],
                "channel": Channel.VINTED,
                "action": label,
                "priority": priority,
                "age_days": row["age_days"],
                "favourites": row["favourites"],
                "favourites_gain": row["favourites_gain_7d"],
                "views_gain": row["views_gain_7d"],
                "url": row.get("url"),
            }
            actions.append(action)
            detail_parts = [recommendation.get("reason", "Review listing")]
            if row["age_days"] is not None:
                detail_parts.append(f'{row["age_days"]} days online')
            if row.get("favourites") is not None:
                detail_parts.append(f'{row["favourites"]} favourites')
            if row.get("views_gain_7d"):
                detail_parts.append(f'+{row["views_gain_7d"]} views in 7d')
            work_queue.append(
                {
                    "id": f'listing:{row["listing_id"]}',
                    "kind": "listing",
                    "priority": priority,
                    "title": row["title"],
                    "label": label,
                    "detail": " · ".join(detail_parts),
                    "view": "analytics",
                    "listing_id": row["listing_id"],
                    "url": row.get("url"),
                }
            )

        actions.sort(key=lambda row: (-row["priority"], -(row["age_days"] or 0)))

        cross_channel_actions = serialize_actions(session, context.workspace.id, limit=50)
        stock_attention = [
            row for row in cross_channel_actions
            if row["status"] in {"queued", "running", "attention", "error"}
        ]
        for row in stock_attention:
            title = (row.get("item") or {}).get("title") or (row.get("listing") or {}).get("title") or "Sold item"
            priority = 120 if row["status"] == "error" else 115 if row["status"] == "attention" else 90
            work_queue.append(
                {
                    "id": f'stock:{row["id"]}',
                    "kind": "stock_action",
                    "priority": priority,
                    "title": title,
                    "label": "Close sold stock listing",
                    "detail": f'{row["channel"]} · {row["status"]}'
                    + (f' · {row["last_error"]}' if row.get("last_error") else ""),
                    "view": "reconcile",
                    "stock_action": row,
                }
            )

        sale_reconciliation = unlinked_sale_reconciliation(session, context.workspace.id)
        if sale_reconciliation["review_count"]:
            count = int(sale_reconciliation["review_count"])
            work_queue.append(
                {
                    "id": "reconcile:sales",
                    "kind": "reconcile",
                    "priority": 110,
                    "title": f'Resolve {count} ambiguous sold order' + ("" if count == 1 else "s"),
                    "label": "Review matches",
                    "detail": "The exact title matches more than one physical stock item.",
                    "view": "reconcile",
                }
            )

        # Real purchase matching remains available in Sales as an optional
        # exception workflow. A default €1/book estimate must not create a
        # recurring Today task demanding costs for every new stock item.
        cost_matches = purchase_cost_suggestions(session, context.workspace.id)

        workflow_states = states_for(session, context.workspace.id)
        open_sales = shipping_rows(session, context.workspace.id, workflow_states)
        prep = preparation_rows(session, context.workspace.id, workflow_states)
        work_queue.extend(operational_tasks(session, context.workspace.id, workflow_states, open_sales, prep, now))
        status_only = [row for row in open_sales if row["stage"] == "dispatched" or row["remote_sent"]]
        # The aggregate is a navigation shortcut; individual unshipped orders
        # are represented exactly once as actionable shipping tasks.
        if status_only:
            count = len(status_only)
            work_queue.append(
                {
                    "id": "sales:open",
                    "kind": "open_sales",
                    "priority": 100,
                    "title": f'{count} dispatched order' + ("" if count == 1 else "s") + " still open",
                    "label": "Check order status",
                    "detail": "Review marketplace delivery or transaction status.",
                    "view": "sales",
                }
            )

        recent_jobs = session.execute(
            select(BackgroundJob)
            .where(BackgroundJob.workspace_id == context.workspace.id)
            .order_by(BackgroundJob.created_at.desc())
            .limit(100)
        ).scalars().all()
        latest_by_type: dict[str, BackgroundJob] = {}
        for job in recent_jobs:
            latest_by_type.setdefault(job.job_type, job)
        for job_type, job in latest_by_type.items():
            if job.status != "error" or job_type in {"noop", "cross_channel_close"}:
                continue
            label = job_type.removesuffix("_sync").replace("_", " ").strip().title()
            work_queue.append(
                {
                    "id": f'job:{job.id}',
                    "kind": "connector_error",
                    "priority": 105,
                    "title": f'{label} needs attention',
                    "label": "Open connections",
                    "detail": job.last_error or "The latest background job failed.",
                    "view": "connections",
                }
            )

        work_queue = visible_tasks(work_queue, workflow_states, now)
        work_queue.sort(key=lambda row: (-int(row["priority"]), str(row["title"]).casefold()))

    return {
        "actions": actions[:50],
        "count": len(actions),
        "strategy": settings,
        "cross_channel_actions": stock_attention,
        "unlinked_sell_count": sale_reconciliation["review_count"],
        "purchase_cost_suggestion_count": cost_matches["count"],
        "open_sell_order_count": len(open_sales),
        "work_queue": work_queue,
        "work_queue_count": len(work_queue),
    }


class WorkflowInput(BaseModel):
    stage: str | None = None
    note: str | None = Field(default=None, max_length=1000)
    deadline: str | None = Field(default=None, max_length=10)
    carrier: str | None = Field(default=None, max_length=100)
    tracking: str | None = Field(default=None, max_length=200)
    days: int = Field(default=1, ge=0, le=30)
    confirm: bool = False


@router.get("/api/app/workflows")
def seller_workflows(include_closed: bool=False, context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        states = states_for(session, context.workspace.id)
        return {"shipping": shipping_rows(session, context.workspace.id, states, include_closed=include_closed),
                "preparation": preparation_rows(session, context.workspace.id, states)}


def _apply_workflow(session,workspace_id,kind,target,payload,now, *, prepared=None):
    if kind in {"shipping", "prep"}:
        try:
            identity = uuid.UUID(target)
        except ValueError:
            raise HTTPException(422, "Invalid task identity")
        states = prepared[0] if prepared is not None else states_for(session, workspace_id)
        if kind == "shipping":
            rows = prepared[1] if prepared is not None else shipping_rows(session, workspace_id, states)
            valid = {"pending", "packed", "dispatched"}
            if payload.stage == "dispatched" and not payload.confirm:
                raise HTTPException(422, "Confirm physical dispatch first")
            if payload.deadline:
                try:
                    parsed = datetime.strptime(payload.deadline, "%Y-%m-%d")
                    if parsed.strftime("%Y-%m-%d") != payload.deadline:
                        raise ValueError()
                except ValueError:
                    raise HTTPException(422, "Invalid shipping deadline")
        else:
            rows = preparation_rows(session, workspace_id, states)
            valid = {"inspect", "restore", "photograph", "ready"}
        row = next((r for r in rows if r["id"] == str(identity)), None)
        if row is None:
            raise HTTPException(404, "Task is no longer available")
        if payload.stage not in valid:
            raise HTTPException(422, "Invalid workflow stage")
        if kind == "prep" and payload.stage == "restore" and row["category"] != "bag":
            raise HTTPException(422, "Restoration stage is for bags")
        if kind == "prep" and row["category"] == "bag":
            repair = session.execute(select(RestorationRecord).where(
                RestorationRecord.workspace_id == workspace_id, RestorationRecord.item_id == identity)).scalar_one_or_none()
            try:
                validate_preparation_stage(payload.stage, (repair.data if repair else {}).get("tasks", []))
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
        if kind=="shipping" and payload.stage=="packed" and not row["ready"] and not payload.confirm:
            raise HTTPException(422,"Confirm payment and shipping requirements before packing")
        if kind == "shipping" and row["remote_sent"] and payload.stage != "dispatched":
            raise HTTPException(409, "Marketplace already reports shipment")
        key = kind + ":" + str(identity)
        data = {**(states.get(key) or {}),"stage":payload.stage}
        for field in ("note","deadline","carrier","tracking"):
            if field in payload.model_fields_set and (field=="note" or kind=="shipping"):
                data[field]=getattr(payload,field) or None
    elif kind in {"snooze","dismiss"}:
        prefix, _, identity = target.partition(":")
        if prefix not in {"listing", "prep", "drop", "source"} or len(target) > 190:
            raise HTTPException(422, "Task cannot be snoozed")
        try:
            ident = uuid.UUID(identity.split(":", 1)[0])
        except ValueError:
            raise HTTPException(422, "Invalid task identity")
        model = {"listing":models.ChannelListing, "prep":models.InventoryItem, "drop":models.VintedFavourite, "source":SourcingAssessment}[prefix]
        obj = session.get(model, ident)
        if obj is None or obj.workspace_id != workspace_id or (prefix=="source" and obj.kind!="source"):
            raise HTTPException(404, "Task not found")
        if kind=="dismiss" and prefix!="drop":
            raise HTTPException(422,"Only a specific price-drop event can be dismissed")
        key = kind + ":" + target
        data = {"until": (now + timedelta(days=payload.days)).isoformat()} if kind=="snooze" else {"dismissed_at":now.isoformat()}
    else:
        raise HTTPException(422, "Unknown workflow")
    record = session.get(SellerWorkflowState, (workspace_id, key))
    if record is None:
        record = SellerWorkflowState(workspace_id=workspace_id, task_key=key)
        session.add(record)
    record.data = data
    record.updated_at = now
    return {"saved": True, "data": data}



def _lock_workflow_workspace(session,workspace_id):
    session.execute(update(models.Workspace).where(models.Workspace.id == workspace_id)
                    .values(updated_at=models.Workspace.updated_at))


class WorkflowBatchInput(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1,max_length=100)
    stage: str
    confirm: bool = False


@router.post("/api/app/workflows/shipping/batch")
def batch_shipping(payload: WorkflowBatchInput, context: RequestContext=Depends(require_write_context)):
    if len(set(payload.ids))!=len(payload.ids):
        raise HTTPException(422,"Duplicate order selected")
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock_workflow_workspace(session,ws)
        now=datetime.now(timezone.utc)
        states = states_for(session, ws)
        rows = shipping_rows(session, ws, states)
        for identity in payload.ids:
            _apply_workflow(session,ws,"shipping",str(identity),WorkflowInput(stage=payload.stage,confirm=payload.confirm),now,prepared=(states, rows))
        return {"updated":len(payload.ids)}


@router.put("/api/app/workflows/{kind}/{target:path}")
def update_seller_workflow(kind: str, target: str, payload: WorkflowInput,
                           context: RequestContext = Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock_workflow_workspace(session,ws)
        return _apply_workflow(session,ws,kind,target,payload,datetime.now(timezone.utc))


@router.get("/api/app/cross-channel-actions")
def cross_channel_actions(context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        rows = serialize_actions(session, context.workspace.id)
        sale_reconciliation = unlinked_sale_reconciliation(
            session,
            context.workspace.id,
        )
    return {
        "actions": rows,
        "unlinked_sales": sale_reconciliation["review"],
        "unlinked_sell_count": sale_reconciliation["review_count"],
        "historical_unmatched_sell_count": sale_reconciliation["historical_unmatched_count"],
    }


@router.post("/api/app/cross-channel-actions/{action_id}/acknowledge")
def acknowledge_cross_channel_action(
    action_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    try:
        with db.session_scope() as session:
            action = acknowledge_manual_action(session, context.workspace.id, action_id)
            result = {"id": str(action.id), "status": action.status}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "action": result}


@router.post("/api/app/cross-channel-actions/{action_id}/retry")
def retry_cross_channel_action(
    action_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    try:
        with db.session_scope() as session:
            action = retry_action(session, context.workspace.id, action_id)
            result = {"id": str(action.id), "status": action.status}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "action": result}


@router.post("/api/app/sales/{sale_id}/link")
def link_sale_to_inventory(
    sale_id: uuid.UUID,
    payload: SaleLinkRequest,
    context: RequestContext = Depends(require_write_context),
):
    with db.session_scope() as session:
        sale = session.get(models.Sale, sale_id)
        item = session.get(models.InventoryItem, payload.inventory_item_id)
        if (
            sale is None
            or item is None
            or sale.workspace_id != context.workspace.id
            or item.workspace_id != context.workspace.id
        ):
            raise HTTPException(status_code=404, detail="Sale or inventory item not found")
        sale.inventory_item_id = item.id
        session.flush()
        created = reconcile_sale_state(session, sale)
        result = {
            "sale_id": str(sale.id),
            "inventory_item_id": str(item.id),
            "actions_created": len(created),
        }
    return {"ok": True, **result}


@router.get("/api/app/purchase-cost-suggestions")
def purchase_cost_suggestion_rows(
    context: RequestContext = Depends(require_context),
):
    with db.session_scope() as session:
        return purchase_cost_suggestions(session, context.workspace.id)


@router.post("/api/app/purchases/{purchase_id}/apply-cost")
def apply_purchase_cost_to_inventory(
    purchase_id: uuid.UUID,
    payload: PurchaseCostApplyRequest,
    context: RequestContext = Depends(require_write_context),
):
    try:
        with db.session_scope() as session:
            result = apply_purchase_cost(
                session,
                context.workspace.id,
                purchase_id=purchase_id,
                inventory_item_id=payload.inventory_item_id,
                cost_cents=payload.cost_cents,
            )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **result}


@router.patch("/api/app/sales/{sale_id}/book-quantity")
def update_sale_book_quantity(
    sale_id: uuid.UUID,
    payload: SaleBookQuantityRequest,
    context: RequestContext = Depends(require_write_context),
):
    with db.session_scope() as session:
        sale = session.get(models.Sale, sale_id)
        if sale is None or sale.workspace_id != context.workspace.id or not sale_counts_as_sold(sale):
            raise HTTPException(status_code=404, detail="Sale not found")
        record_sale_book_quantity(sale, payload.quantity, str(context.user.id))
        session.flush()
        item = session.get(models.InventoryItem, sale.inventory_item_id) if sale.inventory_item_id else None
        if item is not None and item.workspace_id == context.workspace.id and is_physical(item):
            # A corrected bundle size also changes physical stock consumption.
            from app.connectors.workspace_sync import recompute_inventory_item

            recompute_inventory_item(session, item)
        count, count_source = sale_book_quantity(sale)
        cents, cost_source = sale_acquisition_cost(sale, item)
    return {
        "ok": True, "sale_id": str(sale_id),
        "book_quantity": count, "quantity_source": count_source,
        "cost_cents": cents, "cost_source": cost_source,
    }


@router.patch("/api/app/sales/{sale_id}/acquisition-cost")
def update_sale_acquisition_cost(
    sale_id: uuid.UUID,
    payload: SaleAcquisitionCostRequest,
    context: RequestContext = Depends(require_write_context),
):
    with db.session_scope() as session:
        sale = session.get(models.Sale, sale_id)
        if sale is None or sale.workspace_id != context.workspace.id or not sale_counts_as_sold(sale):
            raise HTTPException(status_code=404, detail="Completed sale not found")
        record_sale_acquisition_cost(sale, payload.cost_cents, "manual_sale", str(context.user.id))
        session.flush()
        item = session.get(models.InventoryItem, sale.inventory_item_id) if sale.inventory_item_id else None
        cents, source = sale_acquisition_cost(sale, item)
    return {"ok": True, "sale_id": str(sale_id), "cost_cents": cents, "cost_source": source}


@router.post("/api/app/sales/average-cost")
def backfill_sale_average_cost(
    payload: SaleAverageCostRequest,
    context: RequestContext = Depends(require_write_context),
):
    currency = str(payload.currency or "").strip().upper()
    if len(currency) != 3 or not currency.isalpha():
        raise HTTPException(status_code=400, detail="Currency must be a 3-letter code")
    if payload.scope not in {"all", "30", "90", "180", "365", "ytd"}:
        raise HTTPException(status_code=400, detail="Invalid sale period")
    now = datetime.now(timezone.utc)
    since = None if payload.scope == "all" else _analytics_period_window(payload.scope, 90, now)[0]
    with db.session_scope() as session:
        stmt = select(models.Sale).where(
            models.Sale.workspace_id == context.workspace.id,
            models.Sale.direction == "sell",
        )
        if since is not None:
            stmt = stmt.where(models.Sale.occurred_at >= since, models.Sale.occurred_at <= now)
        sold = [row for row in session.execute(stmt).scalars().all() if sale_counts_as_sold(row)]
        ids = {row.inventory_item_id for row in sold if row.inventory_item_id}
        items = {
            item.id: item for item in session.execute(
                select(models.InventoryItem).where(
                    models.InventoryItem.workspace_id == context.workspace.id,
                    models.InventoryItem.id.in_(ids),
                )
            ).scalars().all()
        } if ids else {}
        compatible = [
            row for row in sold if str(row.currency or "EUR").upper() == currency
        ]
        uncosted = [
            row for row in compatible
            if payload.overwrite_existing
            or sale_acquisition_cost(row, items.get(row.inventory_item_id))[0] is None
            or sale_acquisition_cost(row, items.get(row.inventory_item_id))[1]
            in {"default_book", "default_book_assumed_quantity"}
        ]
        unknown = [row for row in uncosted if sale_book_quantity(row)[0] is None]
        eligible = [
            row for row in uncosted
            if payload.assume_one_when_unknown or sale_book_quantity(row)[0] is not None
        ]
        affected_books = sum(sale_book_quantity(row)[0] or 1 for row in eligible)
        if not payload.preview:
            for row in eligible:
                record_sale_acquisition_cost(
                    row, payload.cost_cents, "estimated_bulk", str(context.user.id),
                )
            session.flush()
        known_revenue = sum(row.total_cents is not None for row in eligible)
    return {
        "ok": True, "preview": payload.preview, "scope": payload.scope,
        "currency": currency, "cost_cents": payload.cost_cents,
        "matching_sales": len(sold), "eligible_sales": len(eligible),
        "already_costed": len(compatible) - len(eligible),
        "other_currency": len(sold) - len(compatible),
        "with_sale_amount": known_revenue,
        "unknown_quantity_sales": len(unknown),
        "inferred_quantity_sales": sum(
            sale_book_quantity(row)[1] in {"title_bundle", "title_single"}
            for row in eligible
        ),
        "skipped_unknown_quantity_sales": 0 if payload.assume_one_when_unknown else len(unknown),
        "assumed_one_quantity_sales": len(unknown) if payload.assume_one_when_unknown else 0,
        "eligible_books": affected_books,
        "estimated_cost_cents": affected_books * payload.cost_cents,
        "updated": 0 if payload.preview else len(eligible),
    }


@router.get("/api/app/sales")
def sales(context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        rows = session.execute(
            select(models.Sale)
            .where(models.Sale.workspace_id == context.workspace.id)
            .order_by(models.Sale.occurred_at.desc(), models.Sale.last_seen_at.desc())
            .limit(1000)
        ).scalars().all()
        ids = {row.inventory_item_id for row in rows if row.inventory_item_id}
        items = {
            item.id: item for item in session.execute(
                select(models.InventoryItem).where(
                    models.InventoryItem.workspace_id == context.workspace.id,
                    models.InventoryItem.id.in_(ids),
                )
            ).scalars().all()
        } if ids else {}
    return {
        "sales": [
            {
                "id": str(row.id),
                "channel": row.channel,
                "external_order_id": row.external_order_id,
                "inventory_item_id": str(row.inventory_item_id) if row.inventory_item_id else None,
                "direction": row.direction,
                "inventory_category": items[row.inventory_item_id].category if row.inventory_item_id in items else None,
                "table_attributes": public_table_attributes(items[row.inventory_item_id].attributes) if row.inventory_item_id in items else {},
                "counts_as_sold": sale_counts_as_sold(row),
                "title": row.title,
                "counterparty": row.counterparty,
                "total_cents": row.total_cents,
                "currency": row.currency,
                "acquisition_cost_cents": sale_acquisition_cost(
                    row, items.get(row.inventory_item_id),
                )[0] if sale_counts_as_sold(row) else None,
                "acquisition_cost_source": sale_acquisition_cost(
                    row, items.get(row.inventory_item_id),
                )[1] if sale_counts_as_sold(row) else None,
                "book_quantity": sale_book_quantity(row)[0] if sale_counts_as_sold(row) else None,
                "quantity_source": sale_book_quantity(row)[1] if sale_counts_as_sold(row) else None,
                "acquisition_unit_cost_cents": (
                    (row.extra or {}).get("acquisition_unit_cost_cents")
                    if (row.extra or {}).get("acquisition_cost_source") == "estimated_bulk"
                    else None
                ),
                "status": row.status,
                "is_closed": row.is_closed,
                "occurred_at": row.occurred_at.isoformat() if row.occurred_at else None,
            }
            for row in rows
        ]
    }


def _analytics_period_window(
    period: str | None, days: int, now: datetime
) -> tuple[datetime, int, str]:
    """One UTC period boundary used by summary, history and Vinted insights."""
    if period is not None:
        if period == "ytd":
            since = datetime(now.year, 1, 1, tzinfo=timezone.utc)
            return since, (now - since).days + 1, "YTD"
        if period not in {"30", "90", "180", "365"}:
            raise HTTPException(status_code=422, detail="Invalid analytics period")
        days = int(period)
    days = max(7, min(int(days or 90), 365))
    return now - timedelta(days=days), days, f"{days} days"


@router.get("/api/app/analytics")
def analytics(
    period: str | None = None,
    context: RequestContext = Depends(require_context),
):
    now = datetime.now(timezone.utc)
    year_start = datetime(now.year, 1, 1, tzinfo=timezone.utc)
    period_since, period_days, period_label = _analytics_period_window(period, 90, now)
    with db.session_scope() as session:
        inventory_count = session.execute(
            select(func.count(models.InventoryItem.id)).where(
                models.InventoryItem.workspace_id == context.workspace.id,
                models.InventoryItem.status == ItemStatus.ACTIVE,
            )
        ).scalar_one()
        listings_count = session.execute(
            select(func.count(models.ChannelListing.id)).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.status == ListingStatus.ACTIVE,
            )
        ).scalar_one()
        all_time_sale_rows = session.execute(
            select(models.Sale).where(
                models.Sale.workspace_id == context.workspace.id,
                models.Sale.direction == "sell",
            )
        ).scalars().all()
        sold_all_time = [row for row in all_time_sale_rows if sale_counts_as_sold(row)]
        sold_period = [
            row for row in sold_all_time
            if row.occurred_at is not None
            and period_since <= row.occurred_at <= now
        ]
        sale_rows = session.execute(
            select(models.Sale).where(
                models.Sale.workspace_id == context.workspace.id,
                models.Sale.direction == "sell",
                models.Sale.occurred_at >= year_start,
            )
        ).scalars().all()
        sold_rows = [row for row in sale_rows if sale_counts_as_sold(row)]
        followers = session.execute(
            select(models.ProfileObservation)
            .join(models.ChannelAccount, models.ChannelAccount.id == models.ProfileObservation.channel_account_id)
            .where(models.ChannelAccount.workspace_id == context.workspace.id)
            .order_by(models.ProfileObservation.captured_at.desc())
            .limit(1)
        ).scalar_one_or_none()
        active_items = session.execute(
            select(models.InventoryItem).where(
                models.InventoryItem.workspace_id == context.workspace.id,
                models.InventoryItem.status == ItemStatus.ACTIVE,
            )
        ).scalars().all()
        active_item_ids = [item.id for item in active_items]
        active_item_listings = (
            session.execute(
                select(models.ChannelListing).where(
                    models.ChannelListing.workspace_id == context.workspace.id,
                    models.ChannelListing.inventory_item_id.in_(active_item_ids),
                    models.ChannelListing.status == ListingStatus.ACTIVE,
                )
            ).scalars().all()
            if active_item_ids
            else []
        )
        sold_item_ids = {
            row.inventory_item_id
            for row in (sold_rows + sold_period)
            if row.inventory_item_id is not None
        }
        sold_items = (
            {
                row.id: row
                for row in session.execute(
                    select(models.InventoryItem).where(
                        models.InventoryItem.workspace_id == context.workspace.id,
                        models.InventoryItem.id.in_(sold_item_ids),
                    )
                ).scalars().all()
            }
            if sold_item_ids
            else {}
        )
    listings_by_item: dict[uuid.UUID, list[models.ChannelListing]] = {}
    for listing in active_item_listings:
        if listing.inventory_item_id is not None:
            listings_by_item.setdefault(listing.inventory_item_id, []).append(listing)

    ask_rows: list[tuple[models.InventoryItem, int, str]] = []
    costed_items: list[models.InventoryItem] = []
    margin_rows: list[tuple[models.InventoryItem, int]] = []
    for item in active_items:
        effective_ask, source = _effective_item_ask(
            item,
            listings_by_item.get(item.id, []),
        )
        if effective_ask is not None and source is not None:
            ask_rows.append((item, effective_ask, source))
        cost, _ = effective_item_cost(item, item.workspace.settings)
        if cost is not None:
            costed_items.append(item)
        if effective_ask is not None and cost is not None:
            margin_rows.append((item, effective_ask))

    inventory_cost_cents = sum(
        int(effective_item_cost(item, item.workspace.settings)[0] or 0)
        * max(0, int(item.quantity or 0))
        for item in costed_items
    )
    inventory_ask_cents = sum(
        int(ask) * max(0, int(item.quantity or 0))
        for item, ask, _source in ask_rows
    )
    inventory_potential_margin_cents = sum(
        (int(ask) - int(effective_item_cost(item, item.workspace.settings)[0] or 0))
        * max(0, int(item.quantity or 0))
        for item, ask in margin_rows
    )
    all_time_revenue_known_sales = [
        row for row in sold_all_time if row.total_cents is not None
    ]
    all_time_currency_totals: dict[str, int] = {}
    for row in all_time_revenue_known_sales:
        currency = str(row.currency or "EUR").upper()
        all_time_currency_totals[currency] = (
            all_time_currency_totals.get(currency, 0) + int(row.total_cents)
        )
    period_revenue_sales = [
        row for row in sold_period if row.total_cents is not None
    ]
    period_totals: dict[str, int] = {}
    for row in period_revenue_sales:
        currency = str(row.currency or "EUR").upper()
        period_totals[currency] = period_totals.get(currency, 0) + int(row.total_cents)
    period_costed = [
        row for row in period_revenue_sales
        if sale_acquisition_cost(row, sold_items.get(row.inventory_item_id))[0] is not None
    ]
    period_cost_cents = sum(
        sale_acquisition_cost(row, sold_items.get(row.inventory_item_id))[0]
        for row in period_costed
    )
    period_costed_revenue_cents = sum(int(row.total_cents) for row in period_costed)
    period_profit_cents = period_costed_revenue_cents - period_cost_cents
    revenue_known_sales = [
        row for row in sold_rows
        if row.total_cents is not None
    ]
    complete_sales = [
        row for row in revenue_known_sales
        if sale_acquisition_cost(row, sold_items.get(row.inventory_item_id))[0] is not None
    ]
    sales_ytd_cost_cents = sum(
        sale_acquisition_cost(row, sold_items.get(row.inventory_item_id))[0]
        for row in complete_sales
    )
    sales_ytd_costed_revenue_cents = sum(
        int(row.total_cents)
        for row in complete_sales
    )
    sales_ytd_gross_profit_cents = (
        sales_ytd_costed_revenue_cents - sales_ytd_cost_cents
    )
    sales_ytd_gross_margin_pct = (
        round(sales_ytd_gross_profit_cents * 100 / sales_ytd_costed_revenue_cents, 1)
        if sales_ytd_costed_revenue_cents > 0
        else None
    )
    sales_ytd_roi_pct = (
        round(sales_ytd_gross_profit_cents * 100 / sales_ytd_cost_cents, 1)
        if sales_ytd_cost_cents > 0
        else None
    )
    return {
        "active_inventory": int(inventory_count or 0),
        "active_listings": int(listings_count or 0),
        "priced_inventory_count": len(ask_rows),
        "manual_priced_inventory_count": sum(1 for _item, _ask, source in ask_rows if source == "default"),
        "market_priced_inventory_count": sum(1 for _item, _ask, source in ask_rows if source == "marketplace"),
        "costed_inventory_count": len(costed_items),
        "margin_inventory_count": len(margin_rows),
        "inventory_cost_cents": inventory_cost_cents,
        "inventory_ask_cents": inventory_ask_cents,
        "inventory_potential_margin_cents": inventory_potential_margin_cents,
        "period": period if period is not None else "90",
        "period_label": period_label,
        "period_start": period_since.isoformat(),
        "period_end": now.isoformat(),
        "period_days": period_days,
        "sales_period_count": len(sold_period),
        "sales_period_revenue_known_count": len(period_revenue_sales),
        "sales_period_totals": [
            {"currency": currency, "cents": cents}
            for currency, cents in sorted(period_totals.items())
        ],
        "sales_period_unknown_quantity_count": sum(
            sale_book_quantity(row)[0] is None for row in sold_period
        ),
        "sales_period_costed_count": len(period_costed),
        "sales_period_uncosted_count": len(period_revenue_sales) - len(period_costed),
        "sales_period_economics_complete": (len(period_costed) == len(sold_period)),
        "sales_period_estimated_count": sum(
            sale_acquisition_cost(row, sold_items.get(row.inventory_item_id))[1]
            in {"default_listing", "default_listing_assumed_quantity", "default_book", "default_book_assumed_quantity", "estimated_bulk"}
            or (
                (row.extra or {}).get("acquisition_cost_cents") is None
                and (sold_items.get(row.inventory_item_id) is not None)
                and (sold_items[row.inventory_item_id].attributes or {}).get("cost_source") == "average_bulk"
            )
            for row in period_costed
        ),
        "sales_period_cost_cents": period_cost_cents,
        "sales_period_costed_revenue_cents": period_costed_revenue_cents,
        "sales_period_gross_profit_cents": period_profit_cents,
        "sales_period_gross_margin_pct": (
            round(period_profit_cents * 100 / period_costed_revenue_cents, 1)
            if period_costed_revenue_cents > 0 else None
        ),
        "sales_period_roi_pct": (
            round(period_profit_cents * 100 / period_cost_cents, 1)
            if period_cost_cents > 0 else None
        ),
        "sales_all_time_count": len(sold_all_time),
        "sales_all_time_revenue_known_count": len(all_time_revenue_known_sales),
        "sales_all_time_totals": [
            {"currency": currency, "cents": cents}
            for currency, cents in sorted(all_time_currency_totals.items())
        ],
        "sales_ytd_count": len(sold_rows),
        "sales_ytd_revenue_known_count": len(revenue_known_sales),
        "sales_ytd_cents": sum(int(row.total_cents) for row in revenue_known_sales),
        "sales_ytd_costed_count": len(complete_sales),
        "sales_ytd_cost_coverage_pct": (
            round(len(complete_sales) * 100 / len(revenue_known_sales), 1)
            if revenue_known_sales
            else None
        ),
        "sales_ytd_cost_cents": sales_ytd_cost_cents,
        "sales_ytd_costed_revenue_cents": sales_ytd_costed_revenue_cents,
        "sales_ytd_gross_profit_cents": sales_ytd_gross_profit_cents,
        "sales_ytd_gross_margin_pct": sales_ytd_gross_margin_pct,
        "sales_ytd_roi_pct": sales_ytd_roi_pct,
        "currency": next(
            (item.currency for item in active_items if item.currency),
            next((row.currency for row in sold_rows if row.currency), "EUR"),
        ),
        "followers": followers.followers if followers else None,
        "following": followers.following if followers else None,
    }


@router.get("/api/app/analytics/history")
def analytics_history(
    days: int = 90,
    period: str | None = None,
    context: RequestContext = Depends(require_context),
):
    now = datetime.now(timezone.utc)
    since, days, period_label = _analytics_period_window(period, days, now)
    with db.session_scope() as session:
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id,
                models.ChannelListing.channel == Channel.VINTED,
            )
        ).scalars().all()
        listing_ids = [row.id for row in listings]
        downsampled = daily_snapshot_series(session, listing_ids, since)
        snapshots = [
            point
            for series in downsampled.values()
            for point in series
        ]
        accounts = session.execute(
            select(models.ChannelAccount.id).where(
                models.ChannelAccount.workspace_id == context.workspace.id,
                models.ChannelAccount.channel == Channel.VINTED,
            )
        ).scalars().all()
        profiles = (
            session.execute(
                select(models.ProfileObservation)
                .where(
                    models.ProfileObservation.channel_account_id.in_(accounts),
                    models.ProfileObservation.captured_at >= since,
                )
                .order_by(models.ProfileObservation.captured_at)
            ).scalars().all()
            if accounts else []
        )
        sales_rows = session.execute(
            select(models.Sale).where(
                models.Sale.workspace_id == context.workspace.id,
                models.Sale.direction == "sell",
                models.Sale.occurred_at >= since,
            )
        ).scalars().all()

    by_listing: dict[Any, list[Any]] = {}
    daily: dict[str, dict[str, int]] = {}
    for snap in snapshots:
        by_listing.setdefault(snap.listing_id, []).append(snap)

    for series in by_listing.values():
        previous = None
        for snap in series:
            if previous is not None and snap.captured_at >= since:
                key = snap.captured_at.date().isoformat()
                row = daily.setdefault(
                    key,
                    {"views_gained": 0, "favourites_gained": 0, "sales": 0, "revenue_cents": 0},
                )
                if (
                    snap.views is not None
                    and previous.views is not None
                    and snap.views >= previous.views
                ):
                    row["views_gained"] += snap.views - previous.views
                if (
                    snap.favourites is not None
                    and previous.favourites is not None
                    and snap.favourites >= previous.favourites
                ):
                    row["favourites_gained"] += snap.favourites - previous.favourites
            previous = snap

    for sale in sales_rows:
        if (not sale.occurred_at or sale.occurred_at > now
                or not sale_counts_as_sold(sale)):
            continue
        key = sale.occurred_at.date().isoformat()
        row = daily.setdefault(
            key,
            {"views_gained": 0, "favourites_gained": 0, "sales": 0, "revenue_cents": 0},
        )
        row["sales"] += 1
        row["revenue_cents"] += int(sale.total_cents or 0)

    profile_by_day: dict[str, dict[str, Any]] = {}
    for row in profiles:
        profile_by_day[row.captured_at.date().isoformat()] = {
            "date": row.captured_at.date().isoformat(),
            "followers": row.followers,
            "following": row.following,
        }

    listing_by_id = {row.id: row for row in listings}
    top = []
    week_cutoff = now - timedelta(days=7)
    for listing_id, series in by_listing.items():
        if not series:
            continue
        latest = series[-1]
        baseline = next((row for row in reversed(series) if row.captured_at <= week_cutoff), series[0])
        period_baseline = next((row for row in reversed(series) if row.captured_at <= since), series[0])
        views_gain_period = (
            latest.views - period_baseline.views
            if latest.views is not None and period_baseline.views is not None
            and latest.views >= period_baseline.views else 0
        )
        favourites_gain_period = (
            latest.favourites - period_baseline.favourites
            if latest.favourites is not None and period_baseline.favourites is not None
            and latest.favourites >= period_baseline.favourites else 0
        )
        views_gain = (
            latest.views - baseline.views
            if latest.views is not None and baseline.views is not None and latest.views >= baseline.views
            else 0
        )
        fav_gain = (
            latest.favourites - baseline.favourites
            if latest.favourites is not None
            and baseline.favourites is not None
            and latest.favourites >= baseline.favourites
            else 0
        )
        listing = listing_by_id.get(listing_id)
        if listing is None:
            continue
        top.append(
            {
                "listing_id": str(listing.id),
                "item_id": str(listing.inventory_item_id) if listing.inventory_item_id else None,
                "title": listing.title,
                "url": listing.url,
                "status": listing.status,
                "views": latest.views,
                "favourites": latest.favourites,
                "views_gain_7d": views_gain,
                "favourites_gain_7d": fav_gain,
                "views_gain_period": views_gain_period,
                "favourites_gain_period": favourites_gain_period,
            }
        )
    top.sort(
        key=lambda row: (
            int(row["views_gain_period"] or 0),
            int(row["favourites_gain_period"] or 0),
            int(row["views"] or 0),
        ),
        reverse=True,
    )

    return {
        "days": days,
        "period_start": since.isoformat(),
        "period_end": now.isoformat(),
        "period_label": period_label,
        "daily": [{"date": key, **daily[key]} for key in sorted(daily)],
        "followers": [profile_by_day[key] for key in sorted(profile_by_day)],
        "top_listings": top[:25],
    }


@router.get("/api/app/analytics/vinted")
def vinted_behavior_analytics(
    days: int = 90,
    period: str | None = None,
    context: RequestContext = Depends(require_context),
):
    now = datetime.now(timezone.utc)
    since, days, _ = _analytics_period_window(period, days, now)
    with db.session_scope() as session:
        return build_vinted_analytics(
            session,
            context.workspace.id,
            days=days,
            strategy=strategy_settings(context.workspace.settings),
            now=now,
            window_start_override=since,
        )


def _learning_window(days: int, horizon: int, as_of: datetime | None):
    now = datetime.now(timezone.utc)
    if not 30 <= days <= 730 or horizon not in learning_data.HORIZONS:
        raise HTTPException(422, "Choose 30–730 history days and a 7, 30 or 90 day horizon")
    end = as_of or now
    if end.tzinfo is None or end > now:
        raise HTTPException(422, "Use a timezone-aware cutoff no later than now")
    return end - timedelta(days=days), end


@router.get("/api/app/learning/report")
def learning_report(days: int = 365, horizon: int = 30, as_of: datetime | None = None,
                    context: RequestContext = Depends(require_context)):
    since, end = _learning_window(days, horizon, as_of)
    try:
        with db.session_scope() as session:
            events = learning_data.read_events(session, context.workspace.id, since, end)
        return learning_data.build_dataset(events, since, end, horizon)["manifest"]
    except learning_data.LearningDataLimit as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/api/app/learning/export")
def learning_export(days: int = 365, horizon: int = 30, as_of: datetime | None = None,
                    digest: str | None = None,
                    context: RequestContext = Depends(require_context)):
    since, end = _learning_window(days, horizon, as_of)
    try:
        with db.session_scope() as session:
            events = learning_data.read_events(session, context.workspace.id, since, end)
        data = learning_data.build_dataset(events, since, end, horizon)
        if digest is not None and digest != data["manifest"]["event_digest"]:
            raise HTTPException(409, "Source evidence changed. Refresh the learning report before exporting.")
        data["events"] = events
        return Response(content=json.dumps(data, ensure_ascii=False, sort_keys=True),
                        media_type="application/json",
                        headers={"Content-Disposition": 'attachment; filename="learning-dataset-v1.json"',
                                 "Cache-Control": "no-store"})
    except learning_data.LearningDataLimit as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/api/app/listings/{listing_id}/history")
def listing_history(
    listing_id: uuid.UUID,
    days: int = 180,
    context: RequestContext = Depends(require_context),
):
    days = max(7, min(int(days or 180), 730))
    since = datetime.now(timezone.utc) - timedelta(days=days)
    with db.session_scope() as session:
        listing = session.get(models.ChannelListing, listing_id)
        if listing is None or listing.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Listing not found")
        rows = session.execute(
            select(models.ListingSnapshot)
            .where(
                models.ListingSnapshot.channel_listing_id == listing.id,
                models.ListingSnapshot.captured_at >= since,
            )
            .order_by(models.ListingSnapshot.captured_at)
        ).scalars().all()
        prior = session.execute(select(models.ListingSnapshot).where(
            models.ListingSnapshot.channel_listing_id == listing.id,
            models.ListingSnapshot.captured_at < since,
        ).order_by(models.ListingSnapshot.captured_at.desc()).limit(1)).scalar_one_or_none()
        manual = session.execute(select(ListingIntervention).where(
            ListingIntervention.workspace_id == context.workspace.id,
            ListingIntervention.listing_id == listing.id,
            ListingIntervention.happened_at >= since,
        )).scalars().all()
        changes = change_history(([prior] if prior else []) + rows, manual, since)
    return {
        "listing": {
            "id": str(listing.id),
            "title": listing.title,
            "channel": listing.channel,
            "url": listing.url,
            "status": listing.status,
            "currency": listing.currency,
        },
        "changes": changes,
        "history": [
            {
                "captured_at": row.captured_at.isoformat(),
                "views": row.views,
                "favourites": row.favourites,
                "price_cents": row.price_cents,
                "status": row.status,
            }
            for row in rows
        ],
    }


class ListingInterventionInput(BaseModel):
    kind: str
    happened_at: datetime | None = None
    note: str | None = Field(default=None, max_length=1000)
    price_cents: StrictInt | None = Field(default=None, ge=0, le=100000000)


@router.post("/api/app/listings/{listing_id}/interventions")
def record_listing_intervention(listing_id: uuid.UUID, payload: ListingInterventionInput,
                                context: RequestContext = Depends(require_write_context)):
    if payload.kind not in {"price", "title", "description", "photos", "offer", "relist"}:
        raise HTTPException(422, "Unknown intervention kind")
    now = datetime.now(timezone.utc)
    at = payload.happened_at or now
    if at.tzinfo is None or at > now or at < now - timedelta(days=730):
        raise HTTPException(422, "Use a timezone-aware past date within two years")
    with db.session_scope() as session:
        listing = session.get(models.ChannelListing, listing_id)
        if listing is None or listing.workspace_id != context.workspace.id:
            raise HTTPException(404, "Listing not found")
        event = ListingIntervention(workspace_id=context.workspace.id, listing_id=listing_id,
                                    kind=payload.kind, happened_at=at, note=payload.note,
                                    price_cents=payload.price_cents)
        session.add(event)
        session.flush()
        return {"id": str(event.id)}


@router.post("/api/app/import/preview")
async def import_preview(
    file: UploadFile = File(...),
    mapping_json: str = Form("{}"),
    full_snapshot: bool = Form(False),
    default_category: str = Form(ItemCategory.GENERAL),
    context: RequestContext = Depends(require_write_context),
):
    content = await file.read()
    try:
        table = parse_table(file.filename or "inventory.csv", content)
        supplied = json.loads(mapping_json or "{}")
        if not isinstance(supplied, dict):
            raise ValueError("Mapping must be an object")
        mapping = supplied if supplied else suggest_mapping(table.headers)
        mapped_fields = set(mapping.values())
        mapping_ready = "sku" in mapped_fields and "title" in mapped_fields
        with db.session_scope() as session:
            preview = (
                preview_inventory_import(
                    session,
                    context.workspace.id,
                    table.rows,
                    {str(k): str(v) for k, v in mapping.items()},
                    full_snapshot=full_snapshot,
                    default_category=default_category,
                )
                if table.headers and mapping_ready
                else {
                    "rows": len(table.rows),
                    "counts": {"new": 0, "update": 0, "unchanged": 0, "conflict": 0},
                    "preview": [],
                    "missing_existing": [],
                    "missing_existing_count": 0,
                    "can_apply": False,
                    "full_snapshot": full_snapshot,
                    "mapping_required": True,
                }
            )
            job = ImportJob(
                workspace_id=context.workspace.id,
                user_id=context.user.id,
                filename=file.filename or "inventory",
                file_type=table.file_type,
                status="previewed",
                mapping=mapping,
                options={
                    "full_snapshot": full_snapshot,
                    "default_category": default_category,
                },
                summary=preview,
            )
            session.add(job)
            session.flush()
            job_id = str(job.id)
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "job_id": job_id,
        "file_type": table.file_type,
        "headers": table.headers,
        "suggested_mapping": mapping,
        **preview,
    }


@router.post("/api/app/import/apply")
async def import_apply(
    file: UploadFile = File(...),
    mapping_json: str = Form(...),
    full_snapshot: bool = Form(False),
    default_category: str = Form(ItemCategory.GENERAL),
    preset_name: str = Form(""),
    context: RequestContext = Depends(require_write_context),
):
    content = await file.read()
    try:
        mapping = json.loads(mapping_json)
        if not isinstance(mapping, dict):
            raise ValueError("Mapping must be an object")
        table = parse_table(file.filename or "inventory.csv", content)
        with db.session_scope() as session:
            result = apply_inventory_import(
                session,
                context.workspace.id,
                table.rows,
                {str(k): str(v) for k, v in mapping.items()},
                full_snapshot=full_snapshot,
                default_category=default_category,
            )
            job = ImportJob(
                workspace_id=context.workspace.id,
                user_id=context.user.id,
                filename=file.filename or "inventory",
                file_type=table.file_type,
                status="applied",
                mapping=mapping,
                options={
                    "full_snapshot": full_snapshot,
                    "default_category": default_category,
                },
                summary=result,
                applied_at=utcnow(),
            )
            session.add(job)
            if preset_name.strip():
                existing = session.execute(
                    select(MappingPreset).where(
                        MappingPreset.workspace_id == context.workspace.id,
                        MappingPreset.direction == "import",
                        MappingPreset.name == preset_name.strip(),
                    )
                ).scalar_one_or_none()
                if existing is None:
                    existing = MappingPreset(
                        workspace_id=context.workspace.id,
                        name=preset_name.strip(),
                        direction="import",
                        file_type=table.file_type,
                    )
                    session.add(existing)
                existing.mapping = mapping
                existing.options = {
                    "full_snapshot": full_snapshot,
                    "default_category": default_category,
                }
                existing.file_type = table.file_type
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, **result}


@router.get("/api/app/mappings")
def mappings(direction: str = "", context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        query = select(MappingPreset).where(MappingPreset.workspace_id == context.workspace.id)
        if direction:
            query = query.where(MappingPreset.direction == direction)
        rows = session.execute(query.order_by(MappingPreset.name)).scalars().all()
    return {
        "presets": [
            {
                "id": str(row.id),
                "name": row.name,
                "direction": row.direction,
                "file_type": row.file_type,
                "mapping": row.mapping,
                "options": row.options,
            }
            for row in rows
        ]
    }


@router.post("/api/app/mappings")
def save_mapping(
    payload: MappingPresetRequest,
    context: RequestContext = Depends(require_write_context),
):
    if payload.direction not in {"import", "export"}:
        raise HTTPException(status_code=400, detail="Mapping direction must be import or export")
    with db.session_scope() as session:
        row = session.execute(
            select(MappingPreset).where(
                MappingPreset.workspace_id == context.workspace.id,
                MappingPreset.direction == payload.direction,
                MappingPreset.name == payload.name.strip(),
            )
        ).scalar_one_or_none()
        if row is None:
            row = MappingPreset(
                workspace_id=context.workspace.id,
                name=payload.name.strip(),
                direction=payload.direction,
                file_type=payload.file_type,
            )
            session.add(row)
        row.mapping = payload.mapping
        row.options = payload.options
        row.file_type = payload.file_type
        session.flush()
        ident = str(row.id)
    return {"ok": True, "id": ident}


@router.get("/api/app/export")
def export_inventory(
    format: str = "csv",
    status: str = "",
    channel: str = "",
    context: RequestContext = Depends(require_context),
):
    kind = format.lower()
    if kind not in {"csv", "xlsx"}:
        raise HTTPException(status_code=400, detail="Export format must be csv or xlsx")
    channel = channel.strip().lower()
    known_channels = {row["channel"] for row in connector_catalog()}
    if channel and channel not in known_channels:
        raise HTTPException(status_code=400, detail="Unknown export channel")

    with db.session_scope() as session:
        query = select(models.InventoryItem).where(
            models.InventoryItem.workspace_id == context.workspace.id
        )
        if status:
            query = query.where(models.InventoryItem.status == status)
        items = session.execute(query.order_by(models.InventoryItem.sku)).scalars().all()

        headers = None
        if not channel:
            rows = inventory_export_rows(items)
        else:
            item_by_id = {item.id: item for item in items}
            listings = session.execute(
                select(models.ChannelListing).where(
                    models.ChannelListing.workspace_id == context.workspace.id,
                    models.ChannelListing.channel == channel,
                    models.ChannelListing.inventory_item_id.in_(list(item_by_id)) if item_by_id else False,
                )
                .order_by(models.ChannelListing.title)
            ).scalars().all() if item_by_id else []
            rows = []
            for listing in listings:
                item = item_by_id.get(listing.inventory_item_id)
                if item is None:
                    continue
                row = inventory_export_rows([item])[0]
                row.update(
                    {
                        "Channel": listing.channel,
                        "Listing ID": listing.external_id,
                        "External SKU": listing.external_sku or "",
                        "Listing Title": listing.title,
                        "Listing Price": (
                            f"{int(listing.price_cents) / 100:.2f}"
                            if listing.price_cents is not None else ""
                        ),
                        "Listing Currency": listing.currency or item.currency or "",
                        "Listing Status": listing.status,
                        "Listing URL": listing.url or "",
                    }
                )
                rows.append(row)
            headers = list(EXPORT_HEADERS) + [
                "Channel",
                "Listing ID",
                "External SKU",
                "Listing Title",
                "Listing Price",
                "Listing Currency",
                "Listing Status",
                "Listing URL",
            ]

        job = ExportJob(
            workspace_id=context.workspace.id,
            user_id=context.user.id,
            file_type=kind,
            status="completed",
            mapping={},
            options={"status": status or "all", "channel": channel or "master"},
            row_count=len(rows),
            completed_at=utcnow(),
        )
        session.add(job)

    body = render_xlsx(rows, headers=headers) if kind == "xlsx" else render_csv(rows, headers=headers)
    media = (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        if kind == "xlsx" else "text/csv; charset=utf-8"
    )
    suffix = f"-{channel}" if channel else ""
    return Response(
        content=body,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="inventory{suffix}.{kind}"'},
    )


@router.get("/api/app/marketplace-operations")
def marketplace_operations_list(
    channel: str = "",
    limit: int = 100,
    context: RequestContext = Depends(require_context),
):
    """Current and historical marketplace attempts for this workspace only."""
    limit = max(1, min(int(limit), 200))
    with db.session_scope() as session:
        query = select(MarketplaceOperation).where(
            MarketplaceOperation.workspace_id == context.workspace.id
        )
        if channel:
            query = query.where(MarketplaceOperation.channel == channel.strip().lower())
        rows = session.execute(
            query.order_by(MarketplaceOperation.created_at.desc(), MarketplaceOperation.id.desc()).limit(limit)
        ).scalars().all()
        return {"operations": [serialize_marketplace_operation(row) for row in rows]}


@router.get("/api/app/marketplace-operations/{operation_id}")
def marketplace_operation_detail(
    operation_id: uuid.UUID,
    context: RequestContext = Depends(require_context),
):
    with db.session_scope() as session:
        row = session.get(MarketplaceOperation, operation_id)
        if row is None or row.workspace_id != context.workspace.id:
            raise HTTPException(status_code=404, detail="Marketplace operation not found")
        return serialize_marketplace_operation(row)


@router.post("/api/app/marketplace-operations/{operation_id}/inspect-remote")
def inspect_marketplace_operation_remote(
    operation_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    """Read one exact linked remote target; never replay a marketplace write."""
    from app.remote_reconciliation import InspectionUnavailable, inspect
    rate_limiter.check(
        f"remote-inspection:{context.workspace.id}:{operation_id}",
        limit=12, window_seconds=900,
    )
    try:
        return inspect(context.workspace.id, operation_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="Marketplace operation not found") from exc
    except InspectionUnavailable as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        # Adapter identity/SKU/currency checks may refuse an unsafe record.
        # No remote response body or credentials are returned.
        raise HTTPException(
            status_code=409,
            detail="The marketplace identity or variant could not be verified. "
                   "Check its link and review the listing manually.",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="Could not inspect the live marketplace result. "
                   "No changes were sent; the earlier outcome remains uncertain.",
        ) from exc


@router.post("/api/app/marketplace-operations/{operation_id}/retry")
def retry_marketplace_operation(
    operation_id: uuid.UUID,
    context: RequestContext = Depends(require_write_context),
):
    try:
        with db.session_scope() as session:
            row = retry_operation(session, context.workspace.id, operation_id)
            return {"ok": True, "operation": serialize_marketplace_operation(row)}
    except ValueError as exc:
        detail = str(exc)
        raise HTTPException(
            status_code=404 if detail == "Marketplace operation not found" else 409,
            detail=detail,
        ) from exc


@router.get("/api/app/connectors/development")
def connector_development_status(context: RequestContext = Depends(require_context)):
    """Reviewable code capabilities alongside live, workspace-scoped evidence.

    Authentication/configuration, test coverage, FTP transport completion,
    and remotely verified marketplace state are deliberately distinct.
    """
    definition = marketplace_contract()
    connections = {row["channel"]: row for row in connectors(context)["connectors"]}
    with db.session_scope() as session:
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id
            )
        ).scalars().all()
        items = {
            row.id: row
            for row in session.execute(
                select(models.InventoryItem).where(
                    models.InventoryItem.workspace_id == context.workspace.id
                )
            ).scalars().all()
        }
        sales = session.execute(
            select(models.Sale).where(
                models.Sale.workspace_id == context.workspace.id,
                models.Sale.direction == "sell",
            )
        ).scalars().all()
        runs = session.execute(
            select(models.ConnectorSyncRun).where(
                models.ConnectorSyncRun.workspace_id == context.workspace.id
            ).order_by(models.ConnectorSyncRun.started_at.desc())
        ).scalars().all()

    recent_runs = {}
    for run in runs:
        recent_runs.setdefault(run.channel, run)
    for row in definition["channels"]:
        channel = row["channel"]
        connection = connections.get(channel, {})
        channel_listings = [listing for listing in listings if listing.channel == channel]
        channel_sales = [sale for sale in sales if sale.channel == channel]
        recent = recent_runs.get(channel)
        row["runtime"] = {
            "configured": bool(connection.get("configured")),
            "credential_ready": bool(connection.get("operational")),
            "connection_status": connection.get("status", "unknown"),
            "last_successful_sync_at": connection.get("last_synced_at"),
            "last_run": (
                {
                    "type": recent.run_type,
                    "status": recent.status,
                    "started_at": recent.started_at.isoformat() if recent.started_at else None,
                    "completed_at": recent.completed_at.isoformat() if recent.completed_at else None,
                } if recent else None
            ),
            "listing_count": len(channel_listings),
            "master_references": sum(listing.inventory_item_id in items for listing in channel_listings),
            "unlinked_listings": sum(listing.inventory_item_id not in items for listing in channel_listings),
            "import_placeholders": sum(
                bool(dict(items[listing.inventory_item_id].attributes or {}).get("connector_import_placeholder"))
                for listing in channel_listings
                if listing.inventory_item_id in items
            ),
            "seller_sales": len(channel_sales),
            "sales_unlinked_to_master": sum(sale.inventory_item_id not in items for sale in channel_sales),
            "remote_verified": False,
        }
    return definition


@router.get("/api/app/connectors")
def connectors(context: RequestContext = Depends(require_context)):
    bootstrap_slug = os.getenv("BOOTSTRAP_WORKSPACE_SLUG", "personal")
    is_bootstrap = context.workspace.slug == bootstrap_slug
    with db.session_scope() as session:
        accounts = session.execute(
            select(models.ChannelAccount).where(
                models.ChannelAccount.workspace_id == context.workspace.id
            )
        ).scalars().all()
        stored_credentials = {
            row.channel: row
            for row in session.execute(
                select(ConnectorCredential).where(
                    ConnectorCredential.workspace_id == context.workspace.id
                )
            ).scalars()
        }
        extension_count = session.execute(
            select(func.count(ExtensionCredential.id)).where(
                ExtensionCredential.workspace_id == context.workspace.id,
                ExtensionCredential.revoked_at.is_(None),
            )
        ).scalar_one()

    account_by_channel = {row.channel: row for row in accounts}
    # Surface the last attempted import independently from an older successful
    # import. A saved password is never proof that remote access works.
    with db.session_scope() as session:
        last_run_by_channel = {}
        for channel_name in (row["channel"] for row in connector_catalog()):
            latest = session.execute(
                select(models.ConnectorSyncRun).where(
                    models.ConnectorSyncRun.workspace_id == context.workspace.id,
                    models.ConnectorSyncRun.channel == channel_name,
                ).order_by(models.ConnectorSyncRun.started_at.desc()).limit(1)
            ).scalars().first()
            if latest is not None:
                last_run_by_channel[channel_name] = latest
    result = []
    for info in connector_catalog():
        channel = info["channel"]
        account = account_by_channel.get(channel)
        configured = False
        operational = False
        note = None

        if channel == Channel.VINTED:
            configured = operational = bool(extension_count)
        elif channel in {Channel.CSV, Channel.EXCEL}:
            configured = operational = True
        elif channel == Channel.EBAY:
            env_ready = bool(
                os.getenv("EBAY_OAUTH_TOKEN", "").strip()
                or (
                    os.getenv("EBAY_CLIENT_ID", "").strip()
                    and os.getenv("EBAY_CLIENT_SECRET", "").strip()
                    and os.getenv("EBAY_REFRESH_TOKEN", "").strip()
                )
            )
            configured = channel in stored_credentials or (is_bootstrap and env_ready)
            operational = configured
        elif channel == Channel.ETSY:
            configured = channel in stored_credentials
            values: dict[str, Any] = {}
            if configured:
                try:
                    values = decrypt_json(stored_credentials[channel].encrypted_payload)
                except ValueError:
                    values = {}
            operational = configured and _etsy_oauth_authorized(values)
            if configured and not operational:
                note = "App details saved; Etsy authorization is still required."
        elif channel == Channel.VESTIAIRE:
            configured = True
            operational = False
            note = "Manual preparation and tracking; no remote connection or API credentials."
        elif channel == Channel.DEPOP:
            configured = channel in stored_credentials
            operational = configured
            note = "Private Selling API - Depop partner approval is required for an API key."
        elif channel in {
            Channel.WOOCOMMERCE,
            Channel.SHOPIFY,
            Channel.BIGCOMMERCE,
            Channel.SQUARESPACE,
            Channel.WIX,
        }:
            configured = channel in stored_credentials
            operational = configured

        saved_values: dict[str, str] = {}
        credential = stored_credentials.get(channel)
        if credential is not None:
            try:
                raw_values = decrypt_json(credential.encrypted_payload)
            except ValueError:
                raw_values = {}
            for key in CONNECTOR_PREFILL_KEYS.get(channel, ()):
                value = raw_values.get(key)
                if value not in (None, ""):
                    saved_values[key] = str(value)
        result.append(
            {
                **info,
                "configured": configured,
                "saved_values": saved_values,
                "operational": operational,
                # 'operational' currently means credentials/authorization present,
                # not that the credentials were tested or a sync succeeded.
                "connection_check": {
                    "status": (
                        (account.config or {}).get("connection_check_status", "not_checked")
                        if account and configured else "not_checked"
                    ),
                    "checked_at": (
                        (account.config or {}).get("connection_checked_at")
                        if account and configured else None
                    ),
                    "scope": (
                        (account.config or {}).get("connection_check_scope", "read_only")
                        if account and configured else None
                    ),
                },
                "last_run": (
                    {
                        "status": last_run_by_channel[channel].status,
                        "type": last_run_by_channel[channel].run_type,
                        "started_at": (
                            last_run_by_channel[channel].started_at.isoformat()
                            if last_run_by_channel[channel].started_at else None
                        ),
                    } if channel in last_run_by_channel else None
                ),
                "sync_available": operational and channel in {
                    Channel.EBAY,
                    Channel.ETSY,
                    Channel.WOOCOMMERCE,
                    Channel.SHOPIFY,
                    Channel.BIGCOMMERCE,
                    Channel.SQUARESPACE,
                    Channel.WIX,
                    Channel.DEPOP,
                },
                "status": (
                    account.status
                    if account and operational
                    else ("connected" if operational else "disconnected")
                ),
                "last_synced_at": (
                    account.last_synced_at.isoformat()
                    if account and account.last_synced_at
                    else None
                ),
                "note": note,
                "authorization_required": (
                    channel == Channel.ETSY and configured and not operational
                ),
                "oauth_redirect_uri": (
                    _etsy_oauth_redirect_uri() if channel == Channel.ETSY else None
                ),
            }
        )
    return {"connectors": result}


@router.put("/api/app/connectors/{channel}/credentials")
def save_connector_credentials(
    channel: str,
    payload: ConnectorCredentialsRequest,
    context: RequestContext = Depends(require_write_context),
):
    known = {row["channel"] for row in connector_catalog()}
    if channel not in known or channel in {Channel.VINTED, Channel.CSV, Channel.EXCEL}:
        raise HTTPException(status_code=400, detail="This connector does not accept stored credentials")
    cleaned = {str(k): str(v) for k, v in payload.values.items() if str(v).strip()}
    operational = True
    with db.session_scope() as session:
        row = session.execute(
            select(ConnectorCredential).where(
                ConnectorCredential.workspace_id == context.workspace.id,
                ConnectorCredential.channel == channel,
            )
        ).scalar_one_or_none()
        existing: dict[str, Any] = {}
        if row is not None:
            try:
                existing = decrypt_json(row.encrypted_payload)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        merged = {**existing, **cleaned}
        if channel == Channel.EBAY:
            direct = bool(str(merged.get("oauth_token") or "").strip())
            refreshable = all(
                str(merged.get(key) or "").strip()
                for key in ("client_id", "client_secret", "refresh_token")
            )
            if not direct and not refreshable:
                raise HTTPException(
                    status_code=400,
                    detail="eBay needs oauth_token, or client_id + client_secret + refresh_token",
                )
        elif channel == Channel.ETSY:
            required = ("keystring", "shared_secret", "shop_id")
            if not all(str(merged.get(key) or "").strip() for key in required):
                raise HTTPException(
                    status_code=400,
                    detail="Etsy needs keystring, shared_secret and shop_id",
                )
            operational = _etsy_oauth_authorized(merged)
        elif channel == Channel.WOOCOMMERCE:
            required = ("store_url", "consumer_key", "consumer_secret")
            if not all(str(merged.get(key) or "").strip() for key in required):
                raise HTTPException(
                    status_code=400,
                    detail="WooCommerce needs store_url, consumer_key and consumer_secret",
                )
            store_url = str(merged.get("store_url") or "").strip()
            if not store_url.startswith("https://"):
                raise HTTPException(
                    status_code=400,
                    detail="WooCommerce store_url must use HTTPS",
                )
        elif channel == Channel.SHOPIFY:
            store_domain = str(merged.get("store_domain") or "").strip().lower()
            if store_domain.startswith("https://"):
                store_domain = store_domain[8:].rstrip("/")
            if not re.fullmatch(r"[a-z0-9][a-z0-9-]*\.myshopify\.com", store_domain):
                raise HTTPException(
                    status_code=400,
                    detail="Shopify store_domain must be a myshopify.com hostname",
                )
            if not str(merged.get("access_token") or "").strip():
                raise HTTPException(status_code=400, detail="Shopify needs access_token")
            version = str(merged.get("api_version") or "2026-10").strip()
            if not re.fullmatch(r"\d{4}-\d{2}", version):
                raise HTTPException(
                    status_code=400,
                    detail="Shopify api_version must look like 2026-10",
                )
        elif channel == Channel.BIGCOMMERCE:
            store_hash = str(merged.get("store_hash") or "").strip().lower()
            if not re.fullmatch(r"[a-z0-9]+", store_hash):
                raise HTTPException(
                    status_code=400,
                    detail="BigCommerce store_hash must contain only letters and numbers",
                )
            if not str(merged.get("access_token") or "").strip():
                raise HTTPException(status_code=400, detail="BigCommerce needs access_token")
        elif channel == Channel.SQUARESPACE:
            if not str(merged.get("access_token") or "").strip():
                raise HTTPException(
                    status_code=400,
                    detail="Squarespace needs an API key or OAuth access token",
                )
        elif channel == Channel.WIX:
            if not str(merged.get("api_key") or "").strip():
                raise HTTPException(status_code=400, detail="Wix needs api_key and site_id")
            site_id = str(merged.get("site_id") or "").strip()
            try:
                uuid.UUID(site_id)
            except ValueError as exc:
                raise HTTPException(
                    status_code=400,
                    detail="Wix site_id must be a valid site UUID",
                ) from exc
        elif channel == Channel.DEPOP:
            if not str(merged.get("api_key") or "").strip():
                raise HTTPException(status_code=400, detail="Depop needs a partner API key")
            environment = str(merged.get("environment") or "production").strip().lower()
            if environment not in {"production", "staging"}:
                raise HTTPException(
                    status_code=400,
                    detail="Depop environment must be production or staging",
                )
        if not merged:
            raise HTTPException(status_code=400, detail="No credentials supplied")
        if row is None:
            row = ConnectorCredential(
                workspace_id=context.workspace.id,
                channel=channel,
                encrypted_payload=encrypt_json(merged),
            )
            session.add(row)
        else:
            row.encrypted_payload = encrypt_json(merged)
        account, _ = get_or_create_channel_account(session, context.workspace, channel, {})
        account.status = ChannelAccountStatus.DISCONNECTED
        account.config = {
            **dict(account.config or {}),
            "credentials_stored": True,
            "integration_state": "configured" if operational else "authorization_required",
            "connection_check_status": "not_checked",
            "connection_check_scope": None,
            "connection_checked_at": None,
        }
    return {
        "ok": True,
        "stored_keys": sorted(merged),
        "encrypted": True,
        "operational": operational,
    }


@router.post("/api/app/connectors/etsy/oauth/start")
def start_etsy_oauth(
    context: RequestContext = Depends(require_write_context),
):
    redirect_uri = _etsy_oauth_redirect_uri()
    if redirect_uri is None:
        raise HTTPException(
            status_code=400,
            detail="Set PUBLIC_APP_URL to the public HTTPS origin before authorizing Etsy",
        )

    state = f"{context.workspace.id}.{secrets.token_urlsafe(32)}"
    verifier = secrets.token_urlsafe(64)
    challenge = _etsy_pkce_challenge(verifier)
    with db.session_scope() as session:
        row = session.execute(
            select(ConnectorCredential).where(
                ConnectorCredential.workspace_id == context.workspace.id,
                ConnectorCredential.channel == Channel.ETSY,
            )
        ).scalar_one_or_none()
        if row is None:
            raise HTTPException(status_code=400, detail="Save the Etsy app details first")
        try:
            values = decrypt_json(row.encrypted_payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        required = ("keystring", "shared_secret", "shop_id")
        if not all(str(values.get(key) or "").strip() for key in required):
            raise HTTPException(status_code=400, detail="Save the Etsy app details first")
        values.update(
            {
                "_oauth_state": state,
                "_oauth_code_verifier": verifier,
                "_oauth_redirect_uri": redirect_uri,
                "_oauth_started_at": utcnow().isoformat(),
                "_oauth_user_id": str(context.user.id),
            }
        )
        row.encrypted_payload = encrypt_json(values)
        account, _ = get_or_create_channel_account(
            session, context.workspace, Channel.ETSY, {}
        )
        account.status = ChannelAccountStatus.DISCONNECTED
        account.config = {
            **dict(account.config or {}),
            "credentials_stored": True,
            "integration_state": "authorization_pending",
        }

    authorization_url = "https://www.etsy.com/oauth/connect?" + urlencode(
        {
            "response_type": "code",
            "redirect_uri": redirect_uri,
            "scope": " ".join(ETSY_OAUTH_SCOPES),
            "client_id": values["keystring"],
            "state": state,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
        }
    )
    return {
        "authorization_url": authorization_url,
        "redirect_uri": redirect_uri,
        "scopes": list(ETSY_OAUTH_SCOPES),
    }


@router.get(ETSY_OAUTH_CALLBACK_PATH)
def complete_etsy_oauth(
    state: str | None = None,
    code: str | None = None,
    error: str | None = None,
    context: RequestContext = Depends(require_context),
):
    if not state:
        raise HTTPException(status_code=400, detail="Missing Etsy OAuth state")
    try:
        workspace_id = uuid.UUID(state.split(".", 1)[0])
    except (ValueError, AttributeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid Etsy OAuth state") from exc

    with db.session_scope() as session:
        membership = session.execute(
            select(models.Membership).where(
                models.Membership.user_id == context.user.id,
                models.Membership.workspace_id == workspace_id,
            )
        ).scalar_one_or_none()
        if membership is None:
            raise HTTPException(status_code=403, detail="Etsy OAuth workspace access denied")
        row = session.execute(
            select(ConnectorCredential).where(
                ConnectorCredential.workspace_id == workspace_id,
                ConnectorCredential.channel == Channel.ETSY,
            )
        ).scalar_one_or_none()
        if row is None:
            raise HTTPException(status_code=400, detail="Etsy credentials are not configured")
        try:
            values = decrypt_json(row.encrypted_payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not secrets.compare_digest(str(values.get("_oauth_state") or ""), state):
            raise HTTPException(status_code=400, detail="Invalid or expired Etsy OAuth state")
        if str(values.get("_oauth_user_id") or "") != str(context.user.id):
            raise HTTPException(status_code=403, detail="Etsy OAuth user mismatch")
        try:
            started_at = datetime.fromisoformat(str(values.get("_oauth_started_at") or ""))
            if started_at.tzinfo is None:
                started_at = started_at.replace(tzinfo=timezone.utc)
            started_at = started_at.astimezone(timezone.utc)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid Etsy OAuth state") from exc
        now = utcnow()
        if started_at > now + timedelta(minutes=1) or now - started_at > ETSY_OAUTH_TTL:
            raise HTTPException(status_code=400, detail="Etsy OAuth state expired")
        verifier = str(values.get("_oauth_code_verifier") or "")
        redirect_uri = str(values.get("_oauth_redirect_uri") or "")

    if error:
        with db.session_scope() as session:
            row = session.execute(
                select(ConnectorCredential).where(
                    ConnectorCredential.workspace_id == workspace_id,
                    ConnectorCredential.channel == Channel.ETSY,
                )
            ).scalar_one()
            pending = decrypt_json(row.encrypted_payload)
            if secrets.compare_digest(str(pending.get("_oauth_state") or ""), state):
                for key in (
                    "_oauth_state", "_oauth_code_verifier", "_oauth_redirect_uri",
                    "_oauth_started_at", "_oauth_user_id",
                ):
                    pending.pop(key, None)
                row.encrypted_payload = encrypt_json(pending)
        return RedirectResponse(url="/?connector=etsy&oauth=denied", status_code=303)
    if not code:
        raise HTTPException(status_code=400, detail="Missing Etsy authorization code")

    try:
        token_values = exchange_etsy_authorization_code(
            values,
            code=code,
            code_verifier=verifier,
            redirect_uri=redirect_uri,
        )
    except RuntimeError as exc:
        with db.session_scope() as session:
            row = session.execute(
                select(ConnectorCredential).where(
                    ConnectorCredential.workspace_id == workspace_id,
                    ConnectorCredential.channel == Channel.ETSY,
                )
            ).scalar_one()
            pending = decrypt_json(row.encrypted_payload)
            if secrets.compare_digest(str(pending.get("_oauth_state") or ""), state):
                for key in (
                    "_oauth_state", "_oauth_code_verifier", "_oauth_redirect_uri",
                    "_oauth_started_at", "_oauth_user_id",
                ):
                    pending.pop(key, None)
                row.encrypted_payload = encrypt_json(pending)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with db.session_scope() as session:
        row = session.execute(
            select(ConnectorCredential).where(
                ConnectorCredential.workspace_id == workspace_id,
                ConnectorCredential.channel == Channel.ETSY,
            )
        ).scalar_one()
        current = decrypt_json(row.encrypted_payload)
        if not secrets.compare_digest(str(current.get("_oauth_state") or ""), state):
            raise HTTPException(status_code=400, detail="Etsy OAuth state was already consumed")
        current.update(token_values)
        for key in (
            "_oauth_state", "_oauth_code_verifier", "_oauth_redirect_uri",
            "_oauth_started_at", "_oauth_user_id",
        ):
            current.pop(key, None)
        row.encrypted_payload = encrypt_json(current)
        workspace = session.get(models.Workspace, workspace_id)
        if workspace is None:
            raise HTTPException(status_code=404, detail="Workspace not found")
        account, _ = get_or_create_channel_account(session, workspace, Channel.ETSY, {})
        account.status = ChannelAccountStatus.DISCONNECTED
        account.config = {
            **dict(account.config or {}),
            "credentials_stored": True,
            "integration_state": "configured",
            "connection_check_status": "not_checked",
            "connection_check_scope": None,
            "connection_checked_at": None,
        }

    return RedirectResponse(url="/?connector=etsy&oauth=connected", status_code=303)


@router.delete("/api/app/connectors/{channel}/credentials")
def delete_connector_credentials(
    channel: str,
    context: RequestContext = Depends(require_write_context),
):
    with db.session_scope() as session:
        row = session.execute(
            select(ConnectorCredential).where(
                ConnectorCredential.workspace_id == context.workspace.id,
                ConnectorCredential.channel == channel,
            )
        ).scalar_one_or_none()
        if row is not None:
            session.delete(row)
        account = session.execute(
            select(models.ChannelAccount).where(
                models.ChannelAccount.workspace_id == context.workspace.id,
                models.ChannelAccount.channel == channel,
            )
        ).scalar_one_or_none()
        if account is not None:
            account.status = ChannelAccountStatus.DISCONNECTED
            account.config = {
                **dict(account.config or {}),
                "connection_check_status": "not_checked",
                "connection_check_scope": None,
                "connection_checked_at": None,
                "credentials_stored": False,
            }
    return {"ok": True}


@router.post("/api/app/connectors/{channel}/test-connection")
def check_connector_read_access(
    channel: str,
    context: RequestContext = Depends(require_write_context),
):
    """Explicit remote read-only health check; never publish or change stock.

    Supported adapters inspect catalog/order access. Unknown and legacy
    channels are never dispatched through a generic protocol fallback.
    """
    tests = {
        Channel.EBAY: test_ebay_workspace,
        Channel.ETSY: test_etsy_workspace,
        Channel.WOOCOMMERCE: test_woocommerce_workspace,
        Channel.SHOPIFY: test_shopify_workspace,
        Channel.BIGCOMMERCE: test_bigcommerce_workspace,
        Channel.SQUARESPACE: test_squarespace_workspace,
        Channel.WIX: test_wix_workspace,
        Channel.DEPOP: test_depop_workspace,
    }
    if channel not in tests:
        raise HTTPException(status_code=400, detail="No safe connection test for this marketplace")
    # Do not attempt a network request for an unconfigured or unauthorized
    # account; never treat another workspace's credential as sufficient.
    available = next(
        (row for row in connectors(context)["connectors"] if row["channel"] == channel),
        None,
    )
    if not available or not available["operational"]:
        raise HTTPException(status_code=409, detail="Save and authorize this connection before testing")
    rate_limiter.check(
        f"connector-check:{context.workspace.id}:{channel}",
        limit=12, window_seconds=900,
    )
    with db.session_scope() as session:
        current_credential = session.execute(
            select(ConnectorCredential).where(
                ConnectorCredential.workspace_id == context.workspace.id,
                ConnectorCredential.channel == channel,
            )
        ).scalar_one_or_none()
        checked_credential = (
            current_credential.encrypted_payload if current_credential else None
        )

    def record_check(status: str, scope: str | None = None) -> bool:
        # A credential edit during remote I/O invalidates the result. Never
        # attach positive or negative evidence to a replacement API token.
        with db.session_scope() as session:
            fresh = session.execute(
                select(ConnectorCredential).where(
                    ConnectorCredential.workspace_id == context.workspace.id,
                    ConnectorCredential.channel == channel,
                )
            ).scalar_one_or_none()
            if (fresh.encrypted_payload if fresh else None) != checked_credential:
                return False
            account, _ = get_or_create_channel_account(session, context.workspace, channel, {})
            account.config = {
                **dict(account.config or {}),
                "connection_check_status": status,
                "connection_check_scope": scope,
                "connection_checked_at": utcnow().isoformat(),
            }
        return True

    try:
        outcome = tests[channel](context.workspace.id)
        if not isinstance(outcome, dict) or outcome.get("ok") is not True:
            raise RuntimeError("Read access was not confirmed")
    except Exception as exc:
        record_check("failed")
        # Connector exceptions can contain URLs, tokens or remote bodies.
        # Never pass them to users as raw public API error messages.
        raise HTTPException(
            status_code=502,
            detail="Could not verify marketplace read access. Check credentials and permissions, then test again.",
        ) from exc
    scope = "read_only"
    if not record_check("passed", scope):
        raise HTTPException(
            status_code=409,
            detail="Connection credentials changed during the test. Test the new credentials again.",
        )
    return {
        "ok": True, "status": "passed", "scope": scope,
        "detail": (
            "eBay active listing read access confirmed. Order imports and listing edits were not tested."
            if channel == Channel.EBAY else
            "Marketplace catalog and order read access confirmed. "
            "Publishing, stock edits and remote listing state were not tested."
        ),
    }


@router.post("/api/app/connectors/{channel}/sync")
def enqueue_connector_sync(
    channel: str,
    context: RequestContext = Depends(require_write_context),
):
    if channel not in {
        Channel.EBAY,
        Channel.ETSY,
        Channel.WOOCOMMERCE,
        Channel.SHOPIFY,
        Channel.BIGCOMMERCE,
        Channel.SQUARESPACE,
        Channel.WIX,
        Channel.DEPOP,
    }:
        raise HTTPException(status_code=400, detail="This connector has no server-side sync job")
    bootstrap = context.workspace.slug == os.getenv("BOOTSTRAP_WORKSPACE_SLUG", "personal")
    stored = has_workspace_connector_credentials(context.workspace.id, channel)
    if channel == Channel.EBAY:
        env_ready = bool(
            os.getenv("EBAY_OAUTH_TOKEN", "").strip()
            or (
                os.getenv("EBAY_CLIENT_ID", "").strip()
                and os.getenv("EBAY_CLIENT_SECRET", "").strip()
                and os.getenv("EBAY_REFRESH_TOKEN", "").strip()
            )
        )
        if not stored and not (bootstrap and env_ready):
            raise HTTPException(status_code=400, detail="eBay OAuth is not configured")
    if channel == Channel.ETSY:
        if not stored:
            raise HTTPException(status_code=400, detail="etsy credentials are not configured")
        with db.session_scope() as session:
            credential = session.execute(
                select(ConnectorCredential).where(
                    ConnectorCredential.workspace_id == context.workspace.id,
                    ConnectorCredential.channel == Channel.ETSY,
                )
            ).scalar_one()
            try:
                values = decrypt_json(credential.encrypted_payload)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not _etsy_oauth_authorized(values):
            raise HTTPException(status_code=400, detail="Etsy authorization is not complete")
    elif channel in {
        Channel.WOOCOMMERCE,
        Channel.SHOPIFY,
        Channel.BIGCOMMERCE,
        Channel.SQUARESPACE,
        Channel.WIX,
        Channel.DEPOP,
    } and not stored:
        raise HTTPException(
            status_code=400,
            detail=f"{channel} credentials are not configured",
        )
    try:
        with db.session_scope() as session:
            operation, created = queue_operation(
                session, context.workspace.id, channel, "sync", "all",
                job_type=f"{channel}_sync",
            )
            job_id = operation.job_id
            operation_id = operation.id
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {
        "ok": True, "job_id": str(job_id), "operation_id": str(operation_id),
        "queued": True, "already_queued": not created,
    }


def _diagnostics_snapshot(workspace_id: uuid.UUID) -> dict[str, Any]:
    with db.session_scope() as session:
        job_rows = session.execute(
            select(BackgroundJob).where(
                BackgroundJob.workspace_id == workspace_id
            ).order_by(BackgroundJob.created_at.desc()).limit(50)
        ).scalars().all()
        run_rows = session.execute(
            select(models.ConnectorSyncRun).where(
                models.ConnectorSyncRun.workspace_id == workspace_id
            ).order_by(models.ConnectorSyncRun.started_at.desc()).limit(50)
        ).scalars().all()
    try:
        from app.service_status import status as service_status
        worker = service_status(
            "worker",
            max_age_seconds=max(
                30,
                int(os.getenv("WORKER_HEARTBEAT_MAX_AGE_SECONDS", "90")),
            ),
        )
    except Exception:
        worker = {"service": "worker", "healthy": False, "last_seen_at": None}
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "runtime": safe_runtime_summary(),
        "worker": worker,
        "jobs": [
            {
                "id": str(row.id),
                "type": row.job_type,
                "status": row.status,
                "attempts": row.attempts,
                "created_at": row.created_at.isoformat() if row.created_at else None,
                "available_at": row.available_at.isoformat() if row.available_at else None,
                "completed_at": row.completed_at.isoformat() if row.completed_at else None,
                "error": redact_text(row.last_error) if row.last_error else None,
            }
            for row in job_rows
        ],
        "connector_runs": [
            {
                "id": str(row.id),
                "channel": row.channel,
                "type": row.run_type,
                "status": row.status,
                "started_at": row.started_at.isoformat() if row.started_at else None,
                "completed_at": row.completed_at.isoformat() if row.completed_at else None,
                "items": row.item_count,
                "active": row.active_count,
                "deletes": row.delete_count,
                "error": redact_text(row.error) if row.error else None,
            }
            for row in run_rows
        ],
    }


@router.get("/api/app/diagnostics/status")
def diagnostics_status(context: RequestContext = Depends(require_context)):
    snapshot = _diagnostics_snapshot(context.workspace.id)
    return {
        "ok": True,
        "dev_console": not is_production(),
        **snapshot,
    }


@router.get("/api/app/diagnostics/logs")
def diagnostics_logs(
    limit: int = 300,
    context: RequestContext = Depends(require_context),
):
    if is_production():
        raise HTTPException(status_code=404, detail="Live logs are disabled in production")
    return {
        "ok": True,
        "logs": recent_logs(limit=max(20, min(int(limit), 1000))),
        **_diagnostics_snapshot(context.workspace.id),
    }


@router.post("/api/app/diagnostics/download")
def diagnostics_download(
    payload: DiagnosticsDownloadRequest,
    context: RequestContext = Depends(require_context),
):
    snapshot = _diagnostics_snapshot(context.workspace.id)
    content = build_bundle(
        browser_logs=payload.browser_logs,
        snapshot=snapshot,
        include_server_logs=not is_production(),
    )
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%SZ")
    return Response(
        content=content,
        media_type="application/zip",
        headers={
            "Content-Disposition": (
                f'attachment; filename="reseller-dashboard-diagnostics-{stamp}.zip"'
            ),
            "Cache-Control": "no-store",
        },
    )


@router.get("/api/app/settings")
def get_settings(context: RequestContext = Depends(require_context)):
    info = billing.summary(context.workspace)
    return {
        "workspace": _serialize_workspace(context.workspace),
        "app_name": APP_NAME,
        "billing": {
            "enabled": info.enabled,
            "provider": info.provider,
            "status": info.status,
            "customer_configured": bool(info.customer_id),
            **billing.write_access(context.workspace),
        },
        "security": {
            "derived_encryption_key": using_derived_key(),
            "cookie_secure": os.getenv("COOKIE_SECURE", "false").lower() in {"1", "true", "yes", "on"},
        },
    }


@router.patch("/api/app/settings")
def update_settings(
    payload: SettingsRequest,
    context: RequestContext = Depends(require_write_context),
):
    with db.session_scope() as session:
        workspace = session.get(models.Workspace, context.workspace.id)
        if workspace is None:
            raise HTTPException(status_code=404, detail="Workspace not found")
        if payload.name is not None and payload.name.strip():
            workspace.name = payload.name.strip()[:200]
        if payload.settings is not None:
            workspace.settings = payload.settings
        if "bundle_discount_bps" in payload.model_fields_set:
            workspace.settings={**(workspace.settings or {}),"bundle_discount_bps":payload.bundle_discount_bps or 0}
        if {"default_listing_cost_cents", "default_book_cost_cents"} & payload.model_fields_set:
            prefs = dict(workspace.settings or {})
            # Migrate existing stored book-setting values whenever the user saves.
            cents = (payload.default_listing_cost_cents
                     if "default_listing_cost_cents" in payload.model_fields_set
                     else payload.default_book_cost_cents)
            prefs.pop(LEGACY_BOOK_COST_SETTING, None)
            if cents is None:
                prefs.pop(LISTING_COST_SETTING, None)
            else:
                prefs[LISTING_COST_SETTING] = cents
            workspace.settings = prefs
        session.flush()
        result = _serialize_workspace(workspace)
    return {"ok": True, "workspace": result}


@router.post("/api/app/billing/checkout")
def billing_checkout(context: RequestContext = Depends(require_write_context)):
    try:
        url = billing.create_checkout(context.workspace, context.user.email)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"url": url}


@router.post("/api/app/billing/portal")
def billing_portal(context: RequestContext = Depends(require_write_context)):
    try:
        url = billing.create_portal(context.workspace)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"url": url}


@router.post("/api/billing/webhook")
async def billing_webhook(request: Request):
    payload = await request.body()
    try:
        event = billing.verify_stripe_webhook(
            payload, request.headers.get("stripe-signature") or ""
        )
        billing.apply_stripe_event(event)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"received": True}


@router.get("/api/app/account/export")
def account_export(context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        items = session.execute(
            select(models.InventoryItem).where(
                models.InventoryItem.workspace_id == context.workspace.id
            )
        ).scalars().all()
        listings = session.execute(
            select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == context.workspace.id
            )
        ).scalars().all()
        sales_rows = session.execute(
            select(models.Sale).where(models.Sale.workspace_id == context.workspace.id)
        ).scalars().all()
    body = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "workspace": _serialize_workspace(context.workspace),
        "inventory": [_serialize_item(row, []) for row in items],
        "listings": [
            {
                "id": str(row.id),
                "inventory_item_id": str(row.inventory_item_id) if row.inventory_item_id else None,
                "channel": row.channel,
                "external_id": row.external_id,
                "title": row.title,
                "status": row.status,
                "price_cents": row.price_cents,
                "currency": row.currency,
                "url": row.url,
            }
            for row in listings
        ],
        "sales": [
            {
                "id": str(row.id),
                "channel": row.channel,
                "direction": row.direction,
                "external_order_id": row.external_order_id,
                "title": row.title,
                "total_cents": row.total_cents,
                "currency": row.currency,
                "status": row.status,
            }
            for row in sales_rows
        ],
    }
    return Response(
        content=json.dumps(body, ensure_ascii=False, indent=2, default=str),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="account-data.json"'},
    )


@router.delete("/api/app/account")
def delete_workspace(
    payload: DeleteWorkspaceRequest,
    response: Response,
    context: RequestContext = Depends(require_write_context),
):
    if payload.confirm != context.workspace.slug:
        raise HTTPException(
            status_code=400,
            detail=f"Type the workspace slug '{context.workspace.slug}' to confirm deletion",
        )
    with db.session_scope() as session:
        workspace = session.get(models.Workspace, context.workspace.id)
        if workspace is None:
            raise HTTPException(status_code=404, detail="Workspace not found")
        membership_count = session.execute(
            select(func.count(models.Membership.id)).where(
                models.Membership.user_id == context.user.id
            )
        ).scalar_one()
        session.delete(workspace)
        if int(membership_count or 0) <= 1:
            user = session.get(models.User, context.user.id)
            if user is not None:
                user.is_active = False
    clear_session_cookies(response)
    return {"ok": True}
