"""Store activity staffing and equipment requirements separately from room features."""

from alembic import op
import sqlalchemy as sa


revision = "v4_resource_requirements"
down_revision = "v4_availability"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("activities", sa.Column("resource_requirements", sa.JSON(), server_default="[]", nullable=False))


def downgrade() -> None:
    op.drop_column("activities", "resource_requirements")
