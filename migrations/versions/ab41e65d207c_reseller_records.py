"""Reseller finance, sourcing, catalog and restoration records.

Revision ID: ab41e65d207c
Revises: 9c4a2d0b751e
"""
from alembic import op
import sqlalchemy as sa
from app.db import UTCDateTime, JSONVariant

revision = "ab41e65d207c"
down_revision = "9c4a2d0b751e"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table("reseller_records",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("subject_id", sa.Uuid()),
        sa.Column("record_key", sa.String(200)),
        sa.Column("data", JSONVariant, nullable=False),
        sa.Column("created_at", UTCDateTime(), nullable=False),
        sa.Column("updated_at", UTCDateTime(), nullable=False),
        sa.UniqueConstraint("workspace_id", "kind", "record_key", name="uq_reseller_record_key"))
    op.create_index("ix_reseller_records_workspace_kind_subject", "reseller_records", ["workspace_id", "kind", "subject_id"])

def downgrade():
    op.drop_table("reseller_records")
