"""Recover only Vinted publication evidence recorded for the same listing ID."""
from __future__ import annotations

from collections import OrderedDict
from datetime import datetime, timezone
from threading import RLock
from time import monotonic
from typing import Any

from sqlalchemy import or_, select

from app import db, models
from app.constants import Channel

# vinted_detail was the explicit timestamp source in earlier Chrome bridges.
EXACT_SOURCES = frozenset({
    "list", "vinted_page", "vinted_detail", "vinted_exact_cache", "vinted_detail_cache",
})


def parse_timestamp(value: Any) -> datetime | None:
    try:
        if isinstance(value, (int, float)):
            dt = datetime.fromtimestamp(value / 1000 if value > 1e11 else value, timezone.utc)
        else:
            dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    except (ValueError, TypeError, OverflowError, OSError):
        return None


def publication_evidence(raw: dict, observed_at: datetime | None = None) -> dict:
    source = str(raw.get("listed_at_source") or "")
    exact = parse_timestamp(raw.get("listed_at"))
    if source in EXACT_SOURCES and exact is not None and exact.year >= 2008:
        if exact <= (observed_at or datetime.now(timezone.utc)):
            return {"listed_at": exact.isoformat(), "listed_at_source": source}
    source = str(raw.get("listed_age_source") or "")
    if not source.startswith("vinted_page"):
        return {}
    try:
        seconds = int(raw.get("listed_age_seconds"))
    except (TypeError, ValueError, OverflowError):
        return {}
    observed = parse_timestamp(raw.get("listed_age_observed_at")) or observed_at
    if not 0 <= seconds <= 100 * 366 * 86400 or observed is None:
        return {}
    return {
        "listed_at": None, "listed_at_source": None,
        "listed_age_seconds": seconds, "listed_age_source": source,
        "listed_age_text": raw.get("listed_age_text"),
        "listed_age_observed_at": observed.isoformat(),
    }


# Negative results matter too: old unknown-age listings otherwise re-scan their
# entire history on every navigation. Key by database, listing and current
# snapshot revision; only the read-only page uses this short-lived cache.
_READ_CACHE_LIMIT = 10000
_READ_CACHE_TTL = 120
_read_cache = OrderedDict()
_read_cache_lock = RLock()


def recover_publication_evidence(session, listings, *, snapshot_ids=None, include_history=True, pending_ids=None) -> dict:
    """Return evidence from stored listing records or historical snapshots.

    Never match by title, SKU, first-seen date or another listing's ID.
    History is read only for the requested Vinted listings without valid evidence.
    A fast feed can use existing evidence and the read cache without scanning history.
    pending_ids receives only cache misses, not known negative results.
    """
    evidence = {}
    missing = []
    keys = {}
    now = monotonic()
    for listing in listings:
        if listing.channel != Channel.VINTED:
            continue
        found = publication_evidence(listing.extra or {})
        if found:
            evidence[listing.id] = found
        else:
            if snapshot_ids is not None:
                key = (db.engine, listing.id, snapshot_ids.get(listing.id))
                with _read_cache_lock:
                    cached = _read_cache.get(key)
                    if cached is not None and now - cached[0] < _READ_CACHE_TTL:
                        _read_cache.move_to_end(key)
                        if cached[1]:
                            evidence[listing.id] = dict(cached[1])
                        continue
                if include_history:
                    keys[listing.id] = key
            if include_history:
                missing.append(listing.id)
            elif pending_ids is not None:
                pending_ids.add(listing.id)
    snapshot = models.ListingSnapshot
    for start in range(0, len(missing), 400):
        ids = missing[start:start + 400]
        # Project only the six relevant JSON values. Historical snapshots can
        # contain full descriptions and image arrays; decoding those in Python
        # for every matching observation is unnecessary.
        fields = ("listed_at", "listed_at_source", "listed_age_seconds",
                  "listed_age_source", "listed_age_text", "listed_age_observed_at")
        rows = session.execute(
            select(snapshot.channel_listing_id, snapshot.captured_at,
                   *(snapshot.raw[field] for field in fields))
            .where(
                snapshot.channel_listing_id.in_(ids),
                or_(
                    snapshot.raw["listed_at_source"].as_string().in_(sorted(EXACT_SOURCES)),
                    snapshot.raw["listed_age_source"].as_string().like("vinted_page%"),
                ),
            )
            .order_by(snapshot.captured_at.desc())
        )
        for listing_id, captured_at, *values in rows:
            raw = dict(zip(fields, values))
            previous = evidence.get(listing_id)
            if previous and previous.get("listed_at"):
                continue
            found = publication_evidence(raw or {}, captured_at)
            if found and (not previous or found.get("listed_at")):
                evidence[listing_id] = found
    if keys:
        with _read_cache_lock:
            for listing_id, key in keys.items():
                _read_cache[key] = (now, dict(evidence.get(listing_id, {})))
                _read_cache.move_to_end(key)
            while len(_read_cache) > _READ_CACHE_LIMIT:
                _read_cache.popitem(last=False)
    return evidence
