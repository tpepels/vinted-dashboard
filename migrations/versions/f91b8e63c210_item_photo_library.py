"""Extend the existing stock photo library without moving existing photos.

Revision ID: f91b8e63c210
Revises: e72a63c9b410
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "f91b8e63c210"
down_revision = "e72a63c9b410"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("reseller_restoration_photos") as batch:
        batch.drop_constraint("ck_restoration_photo_phase", type_="check")
        batch.add_column(sa.Column("position", sa.Integer(), nullable=False, server_default="0"))
        batch.add_column(sa.Column("analysis", sa.JSON().with_variant(JSONB(), "postgresql"),
                                   nullable=False, server_default="{}"))
        batch.add_column(sa.Column("original_image", sa.LargeBinary(), nullable=True))
        batch.create_check_constraint("ck_restoration_photo_phase", "phase in ('before','during','after','listing')")


def downgrade():
    # Earlier versions cannot represent listing photos or reversible edits.
    # Refuse destructive downgrade if any new listing photos exist.
    table = sa.table("reseller_restoration_photos", sa.column("phase"))
    if not op.get_context().as_sql:
        count = op.get_bind().execute(sa.select(sa.func.count()).select_from(table)
                                      .where(table.c.phase == "listing")).scalar_one()
        if count:
            raise RuntimeError("Export and remove listing photos before downgrading.")
    with op.batch_alter_table("reseller_restoration_photos") as batch:
        batch.drop_constraint("ck_restoration_photo_phase", type_="check")
        batch.drop_column("original_image")
        batch.drop_column("analysis")
        batch.drop_column("position")
        batch.create_check_constraint("ck_restoration_photo_phase", "phase in ('before','during','after')")
