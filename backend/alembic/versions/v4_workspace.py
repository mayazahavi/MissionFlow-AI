"""Add v4 lifecycle, unscheduled activities, and versioned AI proposals."""

import sqlalchemy as sa
from alembic import op

revision = "v4_workspace"
down_revision = "a5dd28950c9b"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_bind().dialect.name == "postgresql":
        with op.get_context().autocommit_block():
            for value in ("READY", "COMPLETED"):
                op.execute(f"ALTER TYPE eventstatus ADD VALUE IF NOT EXISTS '{value}'")
            for value in ("INTERPRETING", "REVIEW_REQUIRED", "CONFIRMED", "GENERATING"):
                op.execute(f"ALTER TYPE incidentstatus ADD VALUE IF NOT EXISTS '{value}'")
    op.create_table(
        "creation_receipts",
        sa.Column("owner_id", sa.String(36), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("scope", sa.String(48), primary_key=True),
        sa.Column("key", sa.String(80), primary_key=True),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("object_id", sa.String(36), nullable=False),
    )
    op.create_table(
        "ai_executions",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("request_id", sa.String(64), nullable=False),
        sa.Column("workflow", sa.String(30), nullable=False),
        sa.Column("event_id", sa.String(36)),
        sa.Column("incident_id", sa.String(36)),
        sa.Column("event_version", sa.Integer()),
        sa.Column("role", sa.String(32), nullable=False),
        sa.Column("provider", sa.String(20), nullable=False),
        sa.Column("model", sa.String(100), nullable=False),
        sa.Column("status", sa.String(48), nullable=False),
        sa.Column("duration_ms", sa.Integer(), nullable=False),
        sa.Column("input_tokens", sa.Integer()),
        sa.Column("output_tokens", sa.Integer()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_ai_executions_request_id", "ai_executions", ["request_id"])
    op.create_table(
        "event_drafts",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("owner_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_event_drafts_owner_id", "event_drafts", ["owner_id"])
    if op.get_bind().dialect.name == "sqlite":
        with op.batch_alter_table("events") as batch:
            batch.alter_column(
                "status", existing_type=sa.String(8), type_=sa.String(9), existing_nullable=False
            )
    op.add_column("events", sa.Column("expected_attendance", sa.Integer()))
    op.add_column("events", sa.Column("validated_version", sa.Integer()))
    op.create_index("ix_events_created_by_id", "events", ["created_by_id"])
    with op.batch_alter_table("activities") as batch:
        batch.alter_column("starts_at", existing_type=sa.DateTime(timezone=True), nullable=True)
        batch.alter_column("ends_at", existing_type=sa.DateTime(timezone=True), nullable=True)
        batch.add_column(sa.Column("duration_minutes", sa.Integer()))
    op.add_column(
        "assignments",
        sa.Column("required_capability", sa.String(120), nullable=False, server_default=""),
    )
    op.add_column(
        "incidents", sa.Column("revision", sa.Integer(), nullable=False, server_default="1")
    )
    op.add_column("incidents", sa.Column("interpretation_version", sa.Integer()))
    op.add_column("incidents", sa.Column("confirmed_facts", sa.JSON()))
    op.execute("UPDATE incidents SET status = 'OPEN' WHERE status = 'ANALYZING'")
    op.execute("UPDATE incidents SET status = 'REVIEW_REQUIRED' WHERE status = 'OPTIONS_READY'")
    op.execute("UPDATE proposals SET status = 'STALE' WHERE status = 'VALIDATED'")
    with op.batch_alter_table("proposals") as batch:
        batch.alter_column("incident_id", existing_type=sa.String(36), nullable=True)
        batch.add_column(
            sa.Column("kind", sa.String(20), nullable=False, server_default="recovery")
        )


def downgrade():
    raise RuntimeError("Restore the pre-upgrade backup to downgrade v4 data.")
