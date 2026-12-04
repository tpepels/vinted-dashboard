"""Preserve subsequent revisions of mutable learning evidence.

Revision ID: e72a63c9b410
Revises: d1a7c43e892b
"""
from datetime import timezone
import uuid
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB
from alembic import op

revision = "e72a63c9b410"
down_revision = "d1a7c43e892b"
branch_labels = None
depends_on = None


def identity(value):
    return str(uuid.UUID(str(value))) if value is not None else None


def iso(value):
    if value is None:
        return None
    if hasattr(value, "tzinfo") and value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def seed(bind, journal):
    metadata = sa.MetaData()
    sources = (
        ("sales", "order_observation"),
        ("reseller_expenses", "expense_observation"),
        ("reseller_sale_reviews", "financial_review_observation"),
    )
    for table_name, kind in sources:
        table = sa.Table(table_name, metadata, autoload_with=bind)
        batch = []
        for row in bind.execute(sa.select(table)).mappings():
            observed = row["updated_at"] or row["created_at"]
            if table_name == "sales":
                observed = max(observed, row["last_seen_at"])
                status = f"{row['status'] or ''} {row['lifecycle_status'] or ''}".strip().casefold()
                payload = {
                    "group_id": identity(row["inventory_item_id"]), "channel": row["channel"],
                    "direction": row["direction"], "status": row["status"],
                    "lifecycle_status": row["lifecycle_status"], "closed": bool(row["is_closed"]),
                    "counts_as_sold": row["direction"] == "sell" and bool(status)
                    and not any(token in status for token in ("cancel", "refund", "fail")),
                    "total_cents": row["total_cents"], "currency": row["currency"],
                    "first_observed_at": iso(row["first_seen_at"]), "reported_order_at": iso(row["occurred_at"]),
                }
            elif table_name == "reseller_expenses":
                payload = {"group_id": identity(row["item_id"]), "sale_id": identity(row["sale_id"]),
                           "scope": row["scope"], "category": row["category"],
                           "amount_cents": row["amount_cents"], "currency": row["currency"],
                           "units": row["units"], "minutes": row["minutes"], "incurred_on": iso(row["incurred_on"])}
            else:
                payload = {"sale_id": identity(row["sale_id"]), "complete": bool(row["complete"]),
                           "revenue_cents": row["revenue_cents"], "settlement_date": iso(row["settlement_date"])}
            # Only the existing latest revision can be recovered. The origin
            # flag distinguishes it from later transactionally captured changes.
            batch.append({"id": uuid.uuid4(), "workspace_id": uuid.UUID(str(row["workspace_id"])),
                          "source_kind": kind, "source_id": uuid.UUID(str(row["id"])),
                          "observed_at": observed, "payload": {**payload, "origin": "legacy_latest"}})
            if len(batch) >= 500:
                bind.execute(journal.insert(), batch)
                batch.clear()
        if batch:
            bind.execute(journal.insert(), batch)


def upgrade():
    journal = op.create_table(
        "learning_observations",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
        sa.Column("source_kind", sa.String(32), nullable=False),
        sa.Column("source_id", sa.Uuid(), nullable=False),
        sa.Column("observed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("payload", sa.JSON().with_variant(JSONB(), "postgresql"), nullable=False),
    )
    op.create_index("ix_learning_observations_workspace_time", "learning_observations", ["workspace_id", "observed_at"])
    op.create_index("ix_learning_observations_source", "learning_observations", ["workspace_id", "source_kind", "source_id"])
    if op.get_context().as_sql:
        return
    seed(op.get_bind(), journal)


def downgrade():
    op.drop_table("learning_observations")
