"""Store data models and their table definitions."""

import sqlalchemy as sa
from alembic import op

revision = "0004_data_models"
down_revision = "0003_log_statistics_boards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "data_models",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "owner_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(120), nullable=False),
    )
    op.create_index("ix_data_models_owner_id", "data_models", ["owner_id"])
    op.create_table(
        "data_model_tables",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "model_id",
            sa.Uuid(),
            sa.ForeignKey("data_models.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.UniqueConstraint("model_id", "name", name="uq_data_model_tables_name"),
    )
    op.create_table(
        "data_model_columns",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "table_id",
            sa.Uuid(),
            sa.ForeignKey("data_model_tables.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("data_type", sa.String(16), nullable=False),
        sa.Column("nullable", sa.Boolean(), nullable=False),
        sa.Column("is_key", sa.Boolean(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
    )
    op.create_index(
        "ix_data_model_columns_table_id", "data_model_columns", ["table_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_data_model_columns_table_id", table_name="data_model_columns")
    op.drop_table("data_model_columns")
    op.drop_table("data_model_tables")
    op.drop_index("ix_data_models_owner_id", table_name="data_models")
    op.drop_table("data_models")
