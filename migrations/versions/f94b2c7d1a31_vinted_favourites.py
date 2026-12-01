"""Store Vinted items favourited by the connected account.

Revision ID: f94b2c7d1a31
Revises: e6b17a04d2f5
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import app.db


revision: str = "f94b2c7d1a31"
down_revision: Union[str, Sequence[str], None] = "e6b17a04d2f5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "vinted_favourites",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("channel_account_id", sa.Uuid(), nullable=False),
        sa.Column("external_id", sa.String(length=200), nullable=False),
        sa.Column("title", sa.String(length=500), nullable=False),
        sa.Column("seller", sa.String(length=200), nullable=True),
        sa.Column("price_cents", sa.Integer(), nullable=True),
        sa.Column("currency", sa.String(length=3), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=True),
        sa.Column("url", sa.String(length=1000), nullable=True),
        sa.Column("image_url", sa.String(length=1000), nullable=True),
        sa.Column("favourites", sa.Integer(), nullable=True),
        sa.Column("metadata", app.db.JSONVariant, nullable=False),
        sa.Column("first_seen_at", app.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", app.db.UTCDateTime(timezone=True), nullable=False),
        sa.Column("removed_at", app.db.UTCDateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["workspace_id"], ["workspaces.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["channel_account_id"], ["channel_accounts.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "channel_account_id",
            "external_id",
            name="uq_vinted_favourite_account_item",
        ),
    )
    op.create_index(
        "ix_vinted_favourites_workspace_id",
        "vinted_favourites",
        ["workspace_id"],
    )
    op.create_index(
        "ix_vinted_favourites_channel_account_id",
        "vinted_favourites",
        ["channel_account_id"],
    )
    op.create_index(
        "ix_vinted_favourites_workspace_active",
        "vinted_favourites",
        ["workspace_id", "removed_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_vinted_favourites_workspace_active",
        table_name="vinted_favourites",
    )
    op.drop_index(
        "ix_vinted_favourites_channel_account_id",
        table_name="vinted_favourites",
    )
    op.drop_index(
        "ix_vinted_favourites_workspace_id",
        table_name="vinted_favourites",
    )
    op.drop_table("vinted_favourites")
