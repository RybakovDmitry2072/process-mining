from datetime import date, datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.api.schemas.imports_drafts import CellValue

NonBlankString = Annotated[str, Field(pattern=r"\S")]
DurationSeconds = Annotated[float, Field(strict=True, ge=0, allow_inf_nan=False)]


class TransitionFilter(BaseModel):
    model_config = ConfigDict(extra="forbid")

    from_activity: NonBlankString
    to_activity: NonBlankString


class CaseAttributeFilter(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)

    name: NonBlankString
    value: str | int | float | bool


class ActivityRepetitionFilter(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    activity: NonBlankString
    min_count: int = Field(ge=1)


class AnalysisFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date_from: date | None = None
    date_to: date | None = None
    activity: NonBlankString | None = None
    variant_id: NonBlankString | None = None
    variant_ids: list[NonBlankString] | None = None
    transition: TransitionFilter | None = None
    case_attribute: CaseAttributeFilter | None = None
    activity_repetition: ActivityRepetitionFilter | None = None
    min_duration_seconds: DurationSeconds | None = None
    max_duration_seconds: DurationSeconds | None = None

    @model_validator(mode="after")
    def validate_filter_combinations(self) -> "AnalysisFilters":
        if self.variant_id is not None and self.variant_ids is not None:
            raise ValueError("Укажи либо variant_id, либо variant_ids.")
        if (
            self.date_from is not None
            and self.date_to is not None
            and self.date_from > self.date_to
        ):
            raise ValueError("date_from должна быть не позже date_to.")
        if (
            self.min_duration_seconds is not None
            and self.max_duration_seconds is not None
            and self.min_duration_seconds > self.max_duration_seconds
        ):
            raise ValueError(
                "min_duration_seconds не может превышать max_duration_seconds."
            )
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


class CaseSearchRequest(AnalysisRequest):
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=100)


class CaseSearchItem(BaseModel):
    case_id: str
    variant_id: str
    first_event_at: datetime
    last_event_at: datetime
    event_count: int
    observed_duration_seconds: float


class CaseSearchResponse(BaseModel):
    items: list[CaseSearchItem]
    page: int
    page_size: int
    total: int


class CaseTimelineEvent(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    activity: str
    occurred_at: datetime
    source_row: int
    source_event_id: str | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None
    sort_order: int | None = None
    attributes: dict[str, CellValue] | None = None


class CaseTimelineResponse(BaseModel):
    case_id: str
    variant_id: str
    case_attributes: dict[str, CellValue] | None = None
    events: list[CaseTimelineEvent]
