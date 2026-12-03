"""Workspace-scoped learning data derived from existing durable observations.

No new marketplace traffic or second copy of the source-of-truth data. Exports
are versioned, deterministic for a fixed source state, and explicitly describe
their observation and outcome semantics. A sold listing observation is not a
confirmed paid or completed transaction.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import math

from sqlalchemy import select
from app import models
from app.product_models import ListingIntervention
from app.reseller_models import ExpenseRecord, SaleFinancialReview
from app.stock_policy import sale_counts_as_sold

SCHEMA_VERSION = 1
MAX_EVENTS = 200_000
MAX_FOLLOWUP_GAP = timedelta(days=14)
HORIZONS = (7, 30, 90)


class LearningDataLimit(ValueError):
    """Refuse an incomplete export rather than silently sample history."""


def iso(value):
    return value.astimezone(timezone.utc).isoformat(timespec="microseconds") if value is not None else None


def number(value):
    return value if type(value) is int and value >= 0 else None


def stable_digest(value):
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def read_events(session, workspace_id, since, as_of):
    """Canonical event projection, scoped by owning listing/workspace.

    Current item linkage is included solely as a split grouping key, not as a
    historical predictor. Order lifecycle values are mutable; the order event
    represents the latest known observation, not historical lifecycle transitions.
    """
    snapshot = models.ListingSnapshot
    listing = models.ChannelListing
    events = []
    def append(event):
        if len(events) >= MAX_EVENTS:
            raise LearningDataLimit("Too many events for one export; select a shorter period.")
        events.append(event)

    # Read a bounded number of rows before constructing the export. Never scan
    # historical JSON from a different workspace or issue per-listing queries.
    stmt = (select(snapshot, listing.id, listing.inventory_item_id, listing.channel)
            .join(listing, listing.id == snapshot.channel_listing_id)
            .where(listing.workspace_id == workspace_id, snapshot.captured_at >= since,
                   snapshot.captured_at <= as_of, snapshot.created_at <= as_of)
            .order_by(snapshot.captured_at, snapshot.id).limit(MAX_EVENTS + 1))
    previous = defaultdict(dict)
    for row, listing_id, item_id, channel in session.execute(stmt):
        raw = row.raw if isinstance(row.raw, dict) else {}
        metadata = raw.get("metadata")
        metadata = metadata if isinstance(metadata, dict) else {}
        fingerprints = raw.get("content_fingerprints")
        fingerprints = fingerprints if isinstance(fingerprints, dict) else {}
        values = {k: v for k, v in fingerprints.items()
                  if k in {"title", "description", "photos", "cover_photo"}
                  and isinstance(v, str) and len(v) == 64}
        # Only point-in-time observations; never substitute current listing
        # price, category, stock cost, title, currency or engagement.
        attrs = {k: metadata[k][:150] for k in ("brand", "category", "condition", "size", "model")
                 if isinstance(metadata.get(k), str)}
        currency = raw.get("currency")
        currency = currency.upper() if isinstance(currency, str) and len(currency) == 3 and currency.isalpha() else None
        append({
            "event_id": f"snapshot:{row.id}", "type": "listing_observation",
            "at": iso(row.captured_at), "recorded_at": iso(row.created_at),
            "listing_id": str(listing_id), "group_id": str(item_id or listing_id),
            "channel": channel, "status": row.status,
            "price_cents": number(row.price_cents), "currency": currency,
            "views": number(row.views), "favourites": number(row.favourites),
            "attributes": attrs, "content_fingerprints": values,
        })
        observed = {"price": number(row.price_cents), "status": row.status, **values}
        known = previous[listing_id]
        for kind, value in observed.items():
            if value is None:
                continue
            if kind in known and known[kind] != value:
                append({"event_id": f"change:{row.id}:{kind}", "type": "listing_change",
                        "at": iso(row.captured_at), "recorded_at": iso(row.created_at),
                        "listing_id": str(listing_id), "group_id": str(item_id or listing_id),
                        "channel": channel, "kind": kind, "before": known[kind], "after": value})
            known[kind] = value

    stmt = (select(ListingIntervention, listing.channel, listing.inventory_item_id)
            .join(listing, listing.id == ListingIntervention.listing_id)
            .where(ListingIntervention.workspace_id == workspace_id, listing.workspace_id == workspace_id,
                   ListingIntervention.happened_at >= since, ListingIntervention.happened_at <= as_of)
            .order_by(ListingIntervention.happened_at, ListingIntervention.id).limit(MAX_EVENTS + 1))
    for row, channel, item_id in session.execute(stmt):
        append({"event_id": f"intervention:{row.id}", "type": "seller_intervention",
                "at": iso(row.happened_at), "recorded_at": None,
                "listing_id": str(row.listing_id), "group_id": str(item_id or row.listing_id),
                "channel": channel, "kind": row.kind, "price_cents": number(row.price_cents)})

    # Order state is the latest observation. A prior as-of export must not
    # incorporate a lifecycle update recorded after that cutoff.
    sale = models.Sale
    stmt = (select(sale).where(sale.workspace_id == workspace_id,
                              sale.last_seen_at >= since, sale.last_seen_at <= as_of)
            .order_by(sale.last_seen_at, sale.id).limit(MAX_EVENTS + 1))
    for row in session.scalars(stmt):
        append({"event_id": f"order:{row.id}", "type": "order_observation",
                "at": iso(row.last_seen_at), "recorded_at": iso(row.last_seen_at),
                "first_observed_at": iso(row.first_seen_at), "reported_order_at": iso(row.occurred_at),
                "group_id": str(row.inventory_item_id) if row.inventory_item_id else None,
                "channel": row.channel, "direction": row.direction, "status": row.status,
                "lifecycle_status": row.lifecycle_status, "closed": bool(row.is_closed),
                "counts_as_sold": sale_counts_as_sold(row), "total_cents": number(row.total_cents),
                "currency": row.currency})
    # Expense and review rows are mutable; use the last saved revision, never
    # backdate it to the incurred or settlement date. Do not double-count cash
    # movements: these are observations of different source records.
    for model, event_type in ((ExpenseRecord, "expense_observation"),
                              (SaleFinancialReview, "financial_review_observation")):
        stmt = (select(model).where(model.workspace_id == workspace_id,
                                    model.updated_at >= since, model.updated_at <= as_of)
                .order_by(model.updated_at, model.id).limit(MAX_EVENTS + 1))
        for row in session.scalars(stmt):
            event = {"event_id": f"{event_type}:{row.id}", "type": event_type,
                     "at": iso(row.updated_at), "recorded_at": iso(row.updated_at)}
            if model is ExpenseRecord:
                event.update({"group_id": str(row.item_id) if row.item_id else None,
                              "sale_id": str(row.sale_id) if row.sale_id else None,
                              "scope": row.scope, "category": row.category,
                              "amount_cents": row.amount_cents, "currency": row.currency,
                              "units": row.units, "minutes": row.minutes,
                              "incurred_on": row.incurred_on.isoformat()})
            else:
                event.update({"sale_id": str(row.sale_id), "complete": row.complete,
                              "revenue_cents": row.revenue_cents,
                              "settlement_date": row.settlement_date.isoformat() if row.settlement_date else None})
            append(event)
    return sorted(events, key=lambda e: (e["at"], e["event_id"]))


def _at(event):
    return datetime.fromisoformat(event["at"])


def training_examples(events, horizon_days):
    """One anchor per listing; target = observed sold status within horizon.

    Unobserved, removed and ambiguous outcomes stay censored. Do not equate
    first observation with posting date. Only a dense active follow-up past
    the horizon establishes a negative; a sale detected after a long gap does
    not establish an exact sale date. Model prediction is of detection, not
    of completed payment.
    """
    if horizon_days not in HORIZONS:
        raise ValueError("Unsupported horizon")
    grouped = defaultdict(list)
    for event in events:
        if event["type"] == "listing_observation":
            grouped[event["listing_id"]].append(event)
    rows = []
    for listing_id, points in sorted(grouped.items()):
        points.sort(key=lambda e: (e["at"], e["event_id"]))
        anchor_index = next((i for i, p in enumerate(points) if p["status"] == "active"), None)
        if anchor_index is None:
            continue
        anchor = points[anchor_index]
        deadline = _at(anchor) + timedelta(days=horizon_days)
        previous = anchor
        outcome, outcome_at, available_at, reason = None, None, None, "insufficient_followup"
        feature_available = max(anchor["at"], anchor.get("recorded_at") or anchor["at"])
        seen_available = feature_available
        for point in points[anchor_index + 1:]:
            observed = _at(point)
            seen_available = max(seen_available, point["at"], point.get("recorded_at") or point["at"])
            if point["status"] is None:
                continue
            if observed - _at(previous) > MAX_FOLLOWUP_GAP:
                reason = "observation_gap"
                break
            if point["status"] == "sold":
                if observed <= deadline:
                    outcome, outcome_at, available_at, reason = 1, point["at"], seen_available, "sold_observed"
                else:
                    reason = "sale_interval_crosses_horizon"
                break
            if point["status"] != "active":
                reason = "non_active_status"
                break
            if observed >= deadline:
                outcome, outcome_at, available_at, reason = 0, point["at"], seen_available, "active_at_horizon"
                break
            previous = point
        rows.append({
            "listing_id": listing_id, "group_id": anchor["group_id"],
            "anchor_event_id": anchor["event_id"], "anchor_at": anchor["at"],
            "feature_available_at": feature_available,
            "horizon_end": iso(deadline), "outcome": outcome, "outcome_at": outcome_at,
            "label_available_at": available_at,
            "outcome_reason": reason, "features": {
                "channel": anchor["channel"], "price_cents": anchor["price_cents"],
                "currency": anchor["currency"], "views": anchor["views"],
                "favourites": anchor["favourites"], "attributes": anchor["attributes"],
            },
        })
    return sorted(rows, key=lambda row: (row["anchor_at"], row["listing_id"]))


def chronological_split(rows, split_at):
    """Embargo until labels are known; no physical item in both partitions."""
    boundary = iso(split_at)
    # Imported historical anchors that were only stored later are ineligible
    # for real-time validation, even if they are valid retrospective evidence.
    validation = [r for r in rows if r["outcome"] is not None and r["anchor_at"] >= boundary
                  and datetime.fromisoformat(r["feature_available_at"]) <= datetime.fromisoformat(r["anchor_at"]) + timedelta(days=1)
                  and r["feature_available_at"] < r["outcome_at"]]
    groups = {r["group_id"] for r in validation}
    train = [r for r in rows if r["outcome"] is not None and r["anchor_at"] < boundary
             and r["label_available_at"] < boundary and r["group_id"] not in groups]
    return train, validation


def evaluate(rows, split_at):
    train, validation = chronological_split(rows, split_at)
    counts = {"train": len(train), "validation": len(validation),
              "train_positive": sum(r["outcome"] for r in train),
              "validation_positive": sum(r["outcome"] for r in validation)}
    result = {"split_at": iso(split_at), **counts, "models": [],
              "excluded_labelled": sum(r["outcome"] is not None for r in rows) - len(train) - len(validation)}
    # A finite score on a tiny or single-class sample is misleading. Keep the
    # coverage visible while requiring minimum evidence before evaluation.
    if min(len(train), len(validation)) < 20 or not (0 < counts["train_positive"] < len(train)):
        return {**result, "status": "insufficient_data"}
    base = (counts["train_positive"] + 1) / (len(train) + 2)
    channels = defaultdict(list)
    for row in train:
        channels[row["features"]["channel"]].append(row["outcome"])
    def by_channel(row):
        labels = channels[row["features"]["channel"]]
        return (sum(labels) + 10 * base) / (len(labels) + 10)
    for name, predictor in (("global_rate_v1", lambda r: base), ("channel_smoothed_rate_v1", by_channel)):
        preds = [predictor(r) for r in validation]
        labels = [r["outcome"] for r in validation]
        result["models"].append({
            "name": name, "brier": round(sum((p-y)**2 for p,y in zip(preds,labels))/len(labels), 6),
            "log_loss": round(-sum(y*math.log(p)+(1-y)*math.log(1-p)
                                   for p,y in zip(preds,labels))/len(labels), 6),
            "mean_prediction": round(sum(preds)/len(preds), 6),
            "observed_rate": round(sum(labels)/len(labels), 6),
        })
    return {**result, "status": "evaluated"}


def build_dataset(events, since, as_of, horizon_days):
    rows = training_examples(events, horizon_days)
    # Fixed chronological boundary in the requested time range; no
    # optimization on held-out outcomes. Training labels must predate it.
    split_at = since + (as_of - since) * 0.7
    train, validation = chronological_split(rows, split_at)
    train_ids = {row["listing_id"] for row in train}
    validation_ids = {row["listing_id"] for row in validation}
    for row in rows:
        row["partition"] = ("train" if row["listing_id"] in train_ids else
                            "validation" if row["listing_id"] in validation_ids else
                            "excluded" if row["outcome"] is not None else "censored")
    manifest = {
        "schema_version": SCHEMA_VERSION, "since": iso(since), "as_of": iso(as_of),
        "target": "observed_sold_status_within_horizon", "horizon_days": horizon_days,
        "max_followup_gap_days": MAX_FOLLOWUP_GAP.days, "validation_feature_lag_days": 1, "event_counts": dict(Counter(e["type"] for e in events)),
        "examples": len(rows), "labelled": sum(r["outcome"] is not None for r in rows),
        "censored": sum(r["outcome"] is None for r in rows),
        "outcome_counts": dict(Counter(r["outcome_reason"] for r in rows)),
        "missing_features": {key: sum(r["features"][key] is None for r in rows)
                             for key in ("price_cents", "currency", "views", "favourites")},
        "event_digest": stable_digest(events), "dataset_digest": stable_digest(rows),
        "evaluation": evaluate(rows, split_at),
    }
    return {"manifest": manifest, "examples": rows}
