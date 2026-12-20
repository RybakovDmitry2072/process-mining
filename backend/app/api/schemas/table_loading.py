from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.api.schemas.data_models import ColumnDetails
from app.api.schemas.sources import PreviewRequest

CellValue = str | int | float | bool | None


class ColumnMapping(BaseModel):
    model_config = ConfigDict(extra="forbid")

    column_id: UUID
    source_column: str | None = None
    datetime_format: str | None = None


class TableLoadSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    connection_id: UUID
    source: PreviewRequest
    mapping: list[ColumnMapping]
    timezone: str = "UTC"


class LoadIssue(BaseModel):
    row: int
    column: str
    message: str


class ConvertedPreview(BaseModel):
    columns: list[ColumnDetails]
    source_columns: list[str]
    raw_rows: list[list[CellValue]]
    rows: list[list[CellValue]]
    errors: list[LoadIssue]


class TableLoadJobDetails(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    status: Literal["queued", "running", "completed", "failed"]
    created_at: datetime
    updated_at: datetime
    processed_rows: int
    current_table: str | None
    error: dict | None
    tables: list[dict]


class LoadJobPage(BaseModel):
    items: list[TableLoadJobDetails]
    total: int


class LoadedTable(BaseModel):
    table_id: UUID
    name: str
    settings: TableLoadSettings | None
    version_id: UUID | None
    row_count: int
    loaded_at: datetime | None


class TableDataPage(BaseModel):
    version_id: UUID | None
    columns: list[ColumnDetails]
    rows: list[list[CellValue]]
    total: int
    page: int


class StartTableLoad(BaseModel):
    model_config = ConfigDict(extra="forbid")

    table_ids: Annotated[list[UUID], Field(min_length=1)] | None = None
