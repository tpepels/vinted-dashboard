"""Track seller-confirmed listing edits.

Revision ID: 8b7c1d9e203a
Revises: f94b2c7d1a31
"""
from alembic import op
import sqlalchemy as sa
from app.db import UTCDateTime

revision = "8b7c1d9e203a"
down_revision = "f94b2c7d1a31"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "listing_interventions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("workspace_id", sa.Uuid(), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
        sa.Column("listing_id", sa.Uuid(), sa.ForeignKey("channel_listings.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("happened_at", UTCDateTime(), nullable=False),
        sa.Column("note", sa.Text()),
        sa.Column("price_cents", sa.Integer()),
    )
    op.create_index("ix_listing_interventions_lookup", "listing_interventions", ["workspace_id", "listing_id", "happened_at"])


def downgrade():
    op.drop_table("listing_interventions")
