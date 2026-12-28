"""Save private assistant conversations independently of event versions."""

import sqlalchemy as sa

from alembic import op

revision = "v4_assistant_conversations"
down_revision = "v4_operational_admission"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "assistant_conversations",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "owner_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("event_id", sa.String(36), sa.ForeignKey("events.id", ondelete="CASCADE")),
        sa.Column("title", sa.String(100), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
    )
    op.create_index(
        "ix_assistant_scope", "assistant_conversations", ["owner_id", "event_id", "updated_at"]
    )
    op.create_table(
        "assistant_exchanges",
        sa.Column(
            "conversation_id",
            sa.String(36),
            sa.ForeignKey("assistant_conversations.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("sequence", sa.Integer(), primary_key=True),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("destination", sa.String(20), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("assistant_exchanges")
    op.drop_index("ix_assistant_scope", table_name="assistant_conversations")
    op.drop_table("assistant_conversations")
