from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class LogListItem(BaseModel):
    log_id: UUID
    file_name: str
    sheet_name: str | None = None
    timezone: str
    created_at: datetime
    first_event_at: datetime | None
    last_event_at: datetime | None
    event_count: int
    case_count: int


class LogListResponse(BaseModel):
    items: list[LogListItem]
    page: int
    page_size: int
    total: int


class AnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    filters: dict[str, object] = Field(default_factory=dict)
