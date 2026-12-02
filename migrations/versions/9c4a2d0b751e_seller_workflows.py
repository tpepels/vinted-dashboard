"""Persist local seller task states.

Revision ID: 9c4a2d0b751e
Revises: 8b7c1d9e203a
"""
from alembic import op
import sqlalchemy as sa
from app.db import UTCDateTime, JSONVariant

revision = "9c4a2d0b751e"
down_revision = "8b7c1d9e203a"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table("seller_workflow_states",
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("task_key", sa.String(200), primary_key=True),
        sa.Column("data", JSONVariant, nullable=False),
        sa.Column("updated_at", UTCDateTime(), nullable=False))

def downgrade():
    op.drop_table("seller_workflow_states")
