"""Persist experimental protocols and fitted local models.

Revision ID: 3c21a7b49e60
Revises: f91b8e63c210
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "3c21a7b49e60"
down_revision = "f91b8e63c210"
branch_labels = None
depends_on = None

def upgrade():
    json_type=sa.JSON().with_variant(JSONB(),"postgresql")
    for table,index in (("learning_model_versions","ix_learning_model_workspace_created"),
                        ("selling_experiments","ix_selling_experiment_workspace_created")):
        fields=[sa.Column("artifact",json_type,nullable=False),sa.Column("report",json_type,nullable=False),
                sa.Column("digest",sa.String(64),nullable=False)] if table=="learning_model_versions" else [
                sa.Column("data",json_type,nullable=False)]
        op.create_table(table,sa.Column("id",sa.Uuid(),primary_key=True),
            sa.Column("workspace_id",sa.Uuid(),sa.ForeignKey("workspaces.id",ondelete="CASCADE"),nullable=False),
            sa.Column("created_at",sa.DateTime(timezone=True),nullable=False),*fields)
        op.create_index(index,table,["workspace_id","created_at"])

def downgrade():
    op.drop_table("selling_experiments")
    op.drop_table("learning_model_versions")
