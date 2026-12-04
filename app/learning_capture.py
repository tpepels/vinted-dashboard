"""Capture meaningful mutable-source revisions in the same ORM transaction.

Listing snapshots and interventions already have durable identities, so they
are not copied. The journal stores only learning-relevant numeric/status
facts, never titles, counterparties, notes, credentials or photos.
"""
from __future__ import annotations

from datetime import datetime, timezone
from sqlalchemy import delete, event, inspect, insert, select
from app.db import WorkspaceSession

from app.models import Sale, Workspace, InventoryItem
from app.reseller_models import ExpenseRecord, SaleFinancialReview
from app.learning_models import LearningObservation, LearningModelVersion, SellingExperiment
from app.stock_policy import sale_counts_as_sold
from app.sale_costs import sale_book_quantity

SOURCES = {
    Sale: ("order_observation", ("inventory_item_id", "channel", "direction", "status",
                                 "lifecycle_status", "is_closed", "total_cents", "currency", "occurred_at")),
    ExpenseRecord: ("expense_observation", ("item_id", "sale_id", "scope", "category",
                                            "amount_cents", "currency", "units", "minutes", "incurred_on")),
    SaleFinancialReview: ("financial_review_observation", ("sale_id", "complete", "revenue_cents",
                                                           "settlement_date", "fingerprint")),
}


def iso(value):
    return value.isoformat() if value is not None else None


def identity(value):
    return str(value) if value is not None else None


def payload_for(row):
    if isinstance(row, Sale):
        return {"group_id": identity(row.inventory_item_id), "channel": row.channel,
                "direction": row.direction, "status": row.status,
                "lifecycle_status": row.lifecycle_status, "closed": bool(row.is_closed),
                "counts_as_sold": sale_counts_as_sold(row), "total_cents": row.total_cents,
                "currency": row.currency, "first_observed_at": iso(row.first_seen_at),
                "reported_order_at": iso(row.occurred_at)}
    if isinstance(row, ExpenseRecord):
        return {"group_id": identity(row.item_id), "sale_id": identity(row.sale_id),
                "scope": row.scope, "category": row.category, "amount_cents": row.amount_cents,
                "currency": row.currency, "units": row.units, "minutes": row.minutes,
                "incurred_on": iso(row.incurred_on)}
    return {"sale_id": identity(row.sale_id), "complete": bool(row.complete),
            "revenue_cents": row.revenue_cents, "settlement_date": iso(row.settlement_date)}


@event.listens_for(WorkspaceSession, "after_flush")
def capture_learning_observations(session, _flush_context):
    """Atomically append changes; rollback also rolls back learning evidence.

    An unchanged order re-observed by a sync must not create another training
    event. Core inserts avoid re-entrant ORM flushes. Explicit source/workspace
    deletion removes derived history, including on SQLite without FK cascades.
    """
    table = LearningObservation.__table__
    deleted_workspaces = {row.id for row in session.deleted if isinstance(row, Workspace)}
    if deleted_workspaces:
        session.execute(delete(table).where(table.c.workspace_id.in_(deleted_workspaces)))
        for model in (LearningModelVersion,SellingExperiment):
            session.execute(delete(model).where(model.workspace_id.in_(deleted_workspaces)))
    deleted = {}
    for row in session.deleted:
        source = SOURCES.get(type(row))
        if source and row.workspace_id not in deleted_workspaces:
            deleted.setdefault((row.workspace_id, source[0]), []).append(row.id)
    for (workspace, kind), ids in deleted.items():
        session.execute(delete(table).where(table.c.workspace_id == workspace,
                                           table.c.source_kind == kind, table.c.source_id.in_(ids)))
    rows = []
    observed_at = datetime.now(timezone.utc)
    for row in list(session.new) + list(session.dirty):
        source = SOURCES.get(type(row))
        if not source or row in session.deleted or row.workspace_id in deleted_workspaces:
            continue
        kind, fields = source
        if row not in session.new:
            state=inspect(row)
            changed=any(state.attrs[field].history.has_changes() for field in fields)
            if isinstance(row, Sale) and not changed:
                history=state.attrs.extra.history
                if history.has_changes():
                    before=history.deleted[0] if history.deleted else {}
                    after=row.extra or {}
                    changed=any((before or {}).get(k)!=after.get(k) for k in ("quantity","book_quantity_override"))
            if not changed:continue
        payload=payload_for(row)
        if isinstance(row, Sale):
            quantity,quantity_source=sale_book_quantity(row)
            payload["valuation_quantity"]=quantity if quantity_source in {"manual","marketplace"} else None
            payload["valuation_quantity_source"]=quantity_source
        if isinstance(row, Sale) and row.inventory_item_id:
            # Capture only the item identity actually recorded at this order revision.
            item=session.execute(select(InventoryItem.category,InventoryItem.condition,InventoryItem.attributes).where(
                InventoryItem.id==row.inventory_item_id,InventoryItem.workspace_id==row.workspace_id)).first()
            if item and payload["valuation_quantity"]==1:
                attrs=item.attributes or {}
                payload["valuation_identity"]={"category":item.category,"condition":item.condition or attrs.get("condition"),
                    **{k:attrs[k][:200] for k in ("brand","model","isbn") if isinstance(attrs.get(k),str)}}
        rows.append({"workspace_id": row.workspace_id, "source_kind": kind,
                     "source_id": row.id, "observed_at": observed_at,
                     "payload": {**payload, "origin": "captured"}})
    if rows:
        session.execute(insert(table), rows)
