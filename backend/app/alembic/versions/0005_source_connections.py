"""Store encrypted external database connections."""

import sqlalchemy as sa
from alembic import op

revision = "0005_source_connections"
down_revision = "0004_data_models"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "source_connections",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "owner_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("host", sa.String(255), nullable=False),
        sa.Column("port", sa.Integer(), nullable=False),
        sa.Column("database", sa.String(255), nullable=False),
        sa.Column("username", sa.String(255), nullable=False),
        sa.Column("encrypted_password", sa.String(), nullable=False),
        sa.Column("tls", sa.Boolean(), nullable=False),
        sa.Column("oracle_mode", sa.String(), nullable=False),
    )
    op.create_index(
        "ix_source_connections_owner_id", "source_connections", ["owner_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_source_connections_owner_id", table_name="source_connections")
    op.drop_table("source_connections")
