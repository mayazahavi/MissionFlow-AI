"""Persist short-lived operational reservations and the global AI switch."""

import sqlalchemy as sa

from alembic import op

revision = "v4_operational_admission"
down_revision = "v4_resource_requirements"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "operational_attempts",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("scope", sa.String(16), nullable=False),
        sa.Column("actor", sa.String(64), nullable=False),
        sa.Column("client", sa.String(64)),
        sa.Column("units", sa.Integer(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_operational_attempts_scope_time", "operational_attempts", ["scope", "occurred_at"]
    )
    op.create_table(
        "operational_leases",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("scope", sa.String(16), nullable=False),
        sa.Column("actor", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_operational_leases_scope_expiry", "operational_leases", ["scope", "expires_at"]
    )
    control = op.create_table(
        "ai_control",
        sa.Column("id", sa.String(16), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
    )
    op.bulk_insert(control, [{"id": "global", "enabled": False}])


def downgrade() -> None:
    # Removing the ledger would reset the cost-control history. Restore a tested
    # isolated backup or roll forward instead of downgrading a live database.
    raise RuntimeError(
        "The durable admission migration requires a forward recovery or backup restore."
    )
