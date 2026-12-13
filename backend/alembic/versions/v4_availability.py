"""Record recovery of a resource independently from incident resolution."""

import sqlalchemy as sa

from alembic import op

revision = "v4_availability"
down_revision = "v4_workspace"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("incidents", sa.Column("resource_restored_at", sa.DateTime(timezone=True)))
    op.add_column(
        "events", sa.Column("planning_rules", sa.JSON(), nullable=False, server_default="{}")
    )
    op.execute("UPDATE proposals SET status = 'STALE' WHERE status = 'VALIDATED'")
    op.execute("UPDATE incidents SET status = 'CONFIRMED' WHERE status = 'OPTIONS_READY'")


def downgrade():
    op.drop_column("events", "planning_rules")
    op.drop_column("incidents", "resource_restored_at")
