from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StrictInt


class ImportUploadResponse(BaseModel):
    import_id: UUID
    file_name: str
    format: Literal["csv"]
    sheet_names: list[str]


class ImportUploadError(BaseModel):
    code: str
    message: str


class CsvSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    delimiter: Literal[",", ";", "\t"] = ","
    encoding: Literal["utf-8", "windows-1251"] = "utf-8"


class ColumnType(BaseModel):
    data_type: Literal["string", "integer", "number", "boolean", "datetime"]
    datetime_format: str | None = None


class EventMapping(BaseModel):
    case_id: StrictInt
    activity: StrictInt
    occurred_at: StrictInt


class ImportPreviewRequest(BaseModel):
    source: CsvSource
    mapping: EventMapping | None = None
    column_types: dict[int, ColumnType] | None = None
    timezone: str | None = None


class PreviewColumn(ColumnType):
    index: int
    name: str


class PreviewError(BaseModel):
    row: int
    column_index: int
    message: str
    field: str | None = None


class PreviewRow(BaseModel):
    row: int
    values: list[str | None]
    typed_values: list[str | int | float | bool | None] | None = None
    event: dict[str, str] | None = None
    errors: list[PreviewError] | None = None


class ImportPreviewResponse(BaseModel):
    columns: list[PreviewColumn]
    rows: list[PreviewRow]
