from datetime import date, datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

NonBlankString = Annotated[str, Field(pattern=r"\S")]


class TransitionFilter(BaseModel):
    model_config = ConfigDict(extra="forbid")

    from_activity: NonBlankString
    to_activity: NonBlankString


class AnalysisFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date_from: date | None = None
    date_to: date | None = None
    activity: NonBlankString | None = None
    variant_id: NonBlankString | None = None
    transition: TransitionFilter | None = None

    @model_validator(mode="after")
    def validate_date_range(self) -> "AnalysisFilters":
        if (
            self.date_from is not None
            and self.date_to is not None
            and self.date_from > self.date_to
        ):
            raise ValueError("date_from должна быть не позже date_to.")
        return self


class AnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    filters: AnalysisFilters = Field(default_factory=AnalysisFilters)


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
