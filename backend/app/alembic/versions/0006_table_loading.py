"""Store table loading settings, durable jobs and versioned rows."""

import sqlalchemy as sa
from alembic import op

revision = "0006_table_loading"
down_revision = "0005_source_connections"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("data_models", sa.Column("active_load_id", sa.Uuid(), nullable=True))
    op.add_column("data_model_tables", sa.Column("load_settings", sa.JSON(), nullable=True))
    op.create_table(
        "table_load_jobs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("model_id", sa.Uuid(), sa.ForeignKey("data_models.id", ondelete="CASCADE"), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("processed_rows", sa.Integer(), nullable=False),
        sa.Column("current_table", sa.String(), nullable=True),
        sa.Column("error", sa.JSON(), nullable=True),
        sa.Column("tables", sa.JSON(), nullable=False),
        sa.Column("claim_id", sa.Uuid(), nullable=True),
    )
    op.create_index("ix_table_load_jobs_model_id", "table_load_jobs", ["model_id"])
    op.create_table(
        "table_data_versions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("table_id", sa.Uuid(), sa.ForeignKey("data_model_tables.id", ondelete="CASCADE"), nullable=False),
        sa.Column("job_id", sa.Uuid(), sa.ForeignKey("table_load_jobs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("columns", sa.JSON(), nullable=False),
        sa.Column("row_count", sa.Integer(), nullable=False),
        sa.Column("is_current", sa.Boolean(), nullable=False),
    )
    op.create_index("ix_table_data_versions_table_id", "table_data_versions", ["table_id"])
    op.create_index("ix_table_data_versions_job_id", "table_data_versions", ["job_id"])
    op.create_table(
        "table_data_rows",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("version_id", sa.Uuid(), sa.ForeignKey("table_data_versions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("row_number", sa.Integer(), nullable=False),
        sa.Column("values", sa.JSON(), nullable=False),
        sa.Column("key_hash", sa.String(64), nullable=True),
        sa.UniqueConstraint("version_id", "row_number", name="uq_table_data_rows_number"),
        sa.UniqueConstraint("version_id", "key_hash", name="uq_table_data_rows_key"),
    )
    op.create_index("ix_table_data_rows_version_id", "table_data_rows", ["version_id"])


def downgrade() -> None:
    op.drop_table("table_data_rows")
    op.drop_table("table_data_versions")
    op.drop_table("table_load_jobs")
    op.drop_column("data_model_tables", "load_settings")
    op.drop_column("data_models", "active_load_id")
