from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictInt

ImportFormat = Literal["csv", "xlsx"]


class ImportUploadResponse(BaseModel):
    import_id: UUID
    file_name: str
    format: ImportFormat
    sheet_names: list[str]


class ImportUploadError(BaseModel):
    code: str
    message: str


class CsvSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    delimiter: Literal[",", ";", "\t"] = ","
    encoding: Literal["utf-8", "windows-1251"] = "utf-8"


class XlsxSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sheet_name: str = Field(min_length=1)


ColumnDataType = Literal["string", "integer", "number", "boolean", "datetime"]


class ColumnType(BaseModel):
    data_type: ColumnDataType
    datetime_format: str | None = None


CellValue = str | int | float | bool | None


class EventMapping(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_id: StrictInt
    activity: StrictInt
    occurred_at: StrictInt | None = None
    started_at: StrictInt | None = None
    ended_at: StrictInt | None = None
    source_event_id: StrictInt | None = None
    sort_order: StrictInt | None = None
    case_attributes: list[StrictInt] = Field(default_factory=list)
    event_attributes: list[StrictInt] = Field(default_factory=list)

    def column_roles(self) -> list[tuple[int, str]]:
        scalars = self.model_dump(
            exclude={"case_attributes", "event_attributes"}, exclude_none=True
        )
        return [
            *((index, role) for role, index in scalars.items()),
            *((index, "case_attributes") for index in self.case_attributes),
            *((index, "event_attributes") for index in self.event_attributes),
        ]


class ImportPreviewRequest(BaseModel):
    source: CsvSource | XlsxSource
    mapping: EventMapping | None = None
    column_types: dict[int, ColumnType] | None = None
    timezone: str | None = None


class ImportCommitRequest(ImportPreviewRequest):
    mapping: EventMapping
    timezone: str


class ImportWarning(BaseModel):
    code: str
    message: str
    case_count: int


class ImportCommitResponse(BaseModel):
    log_id: UUID
    event_count: int
    case_count: int
    warnings: list[ImportWarning]


class PreviewColumn(ColumnType):
    index: int
    name: str


class PreviewError(BaseModel):
    row: int
    column_index: int
    message: str
    field: str | None = None


class InvalidEventRowsResponse(ImportUploadError):
    error_count: int
    errors: list[PreviewError]


class PreviewEvent(BaseModel):
    case_id: str
    activity: str
    occurred_at: datetime
    source_event_id: str | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None
    sort_order: int | None = None
    attributes: dict[str, CellValue] | None = None


class PreviewRow(BaseModel):
    row: int
    values: list[str | None]
    typed_values: list[CellValue] | None = None
    event: PreviewEvent | None = None
    case_attributes: dict[str, CellValue] | None = None
    errors: list[PreviewError] | None = None


class ImportPreviewResponse(BaseModel):
    columns: list[PreviewColumn]
    rows: list[PreviewRow]


ImportStage = Literal["reading", "validating", "saving"]


class ImportCounter(BaseModel):
    done: int = 0
    total: int | None = None


class ImportProgress(BaseModel):
    reading: ImportCounter = Field(default_factory=ImportCounter)
    validating: ImportCounter = Field(default_factory=ImportCounter)
    saving: ImportCounter = Field(default_factory=ImportCounter)


class ImportJobReceipt(BaseModel):
    job_id: UUID


class ImportJobResponse(ImportJobReceipt):
    status: Literal["queued", "running", "completed", "failed"] = "queued"
    stage: ImportStage = "reading"
    progress: ImportProgress = Field(default_factory=ImportProgress)
    result: ImportCommitResponse | None = None
    error: InvalidEventRowsResponse | ImportUploadError | None = None
