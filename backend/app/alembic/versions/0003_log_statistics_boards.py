"""Store personal statistics boards.

Revision ID: 0003_log_statistics_boards
Revises: 0002_event_logs
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_log_statistics_boards"
down_revision = "0002_event_logs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "log_statistics_boards",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("log_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("configuration", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["log_id"], ["event_logs.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("log_id", "user_id", name="uq_statistics_boards_log_user"),
    )
    op.create_index(
        "ix_log_statistics_boards_user_id", "log_statistics_boards", ["user_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_log_statistics_boards_user_id", table_name="log_statistics_boards")
    op.drop_table("log_statistics_boards")
