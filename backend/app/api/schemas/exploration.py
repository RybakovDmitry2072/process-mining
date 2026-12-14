from math import isclose
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from app.api.schemas.imports_drafts import CellValue
from app.api.schemas.logs import FilteredLogRequest, NonBlankString

ExploreSource = Literal["cases", "events", "transitions", "segments"]
ExploreDisplay = Literal[
    "number", "line", "bar", "horizontal_bar", "histogram", "table"
]
ExploreOperator = Literal["eq", "neq", "contains", "in", "gte", "lte", "missing"]
ExploreOperation = Literal[
    "count",
    "distinct_cases",
    "distinct_routes",
    "sum",
    "mean",
    "median",
    "p90",
    "case_rate",
]
IntervalUnit = Literal["second", "minute", "hour", "day", "week", "month"]
DurationUnit = Literal["auto", "second", "minute", "hour", "day"]
MAX_EXPLORE_BINS = 50
MAX_INTERVAL_SECONDS = 3_153_600_000
SECONDS_PER_UNIT = {
    "second": 1,
    "minute": 60,
    "hour": 3600,
    "day": 86400,
    "week": 604800,
}
DEFAULT_TIME_FIELDS = {
    "cases": "case.start",
    "events": "event.time",
    "transitions": "transition.time",
    "segments": "segment.start",
}
ExploreStep = Literal[
    1,
    5,
    10,
    15,
    30,
    60,
    120,
    300,
    600,
    900,
    1800,
    3600,
    10800,
    21600,
    43200,
    "day",
    "week",
    "month",
]
ExploreKind = Literal["text", "number", "boolean", "datetime", "activity_list"]
Name = Annotated[str, Field(min_length=1, max_length=500)]


class ExploreModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ExploreField(ExploreModel):
    id: Name
    label: str
    kind: ExploreKind
    sources: list[ExploreSource]
    operators: list[ExploreOperator]
    duration: bool = False


class ExploreCatalog(ExploreModel):
    fields: list[ExploreField]
    displays: list[ExploreDisplay]
    intervals: list[ExploreStep]


class ExploreFilter(ExploreModel):
    field: Name
    operator: ExploreOperator
    value: CellValue | Annotated[list[str], Field(min_length=1, max_length=50)] = None


class ExploreInterval(ExploreModel):
    amount: float = Field(strict=True, gt=0, le=MAX_INTERVAL_SECONDS)
    unit: IntervalUnit

    def fixed_seconds(self) -> int:
        seconds = self.amount * SECONDS_PER_UNIT[self.unit]
        rounded = round(seconds)
        if not (
            1 <= rounded <= MAX_INTERVAL_SECONDS
            and isclose(seconds, rounded, rel_tol=0, abs_tol=1e-8)
        ):
            raise ValueError("Ширина интервала должна составлять целое число секунд.")
        return rounded


class ExploreGroup(ExploreModel):
    kind: Literal["category", "time", "bins"]
    field: Name
    step: ExploreStep | None = None
    interval: ExploreInterval | None = None
    bins: int = Field(default=10, ge=1, le=MAX_EXPLORE_BINS)
    bin_width_seconds: int | None = Field(
        default=None, strict=True, ge=1, le=MAX_INTERVAL_SECONDS
    )

    @model_validator(mode="after")
    def check_step(self) -> "ExploreGroup":
        if self.step is not None and (self.kind != "time" or self.interval):
            raise ValueError("Задай шаг времени одним способом.")
        if self.kind == "time" and self.step is None and self.interval is None:
            raise ValueError("Задай интервал для группировки по времени.")
        if self.bin_width_seconds is not None and self.kind != "bins":
            raise ValueError("Ширина интервала доступна только для гистограммы.")
        if self.interval is not None:
            self.validate_interval(self.interval)
        return self

    def validate_interval(self, interval: ExploreInterval) -> None:
        if self.kind == "category":
            raise ValueError("Разбиение на интервалы недоступно для категорий.")
        if self.kind == "bins":
            if self.bin_width_seconds is not None:
                raise ValueError("Задай ширину гистограммы одним способом.")
            if interval.unit in {"week", "month"}:
                raise ValueError(
                    "Для длительности выбери секунды, минуты, часы или дни."
                )
            interval.fixed_seconds()
        elif interval.unit in {"day", "week", "month"}:
            maximum = {"day": 36500, "week": 5200, "month": 1200}[interval.unit]
            if not interval.amount.is_integer() or interval.amount > maximum:
                raise ValueError(
                    "Укажи целое число календарных интервалов в пределах 100 лет."
                )
        else:
            interval.fixed_seconds()

    def time_interval(self) -> ExploreInterval | None:
        if self.kind != "time":
            return None
        if self.interval:
            return self.interval
        if self.step is None:
            return None
        if isinstance(self.step, int):
            return ExploreInterval(amount=self.step, unit="second")
        return ExploreInterval(amount=1, unit=self.step)

    def histogram_width_seconds(self) -> int | None:
        return (
            self.interval.fixed_seconds() if self.interval else self.bin_width_seconds
        )


class RouteSegment(ExploreModel):
    from_activity: NonBlankString
    to_activity: NonBlankString


class ExploreParams(ExploreModel):
    source: ExploreSource = "cases"
    route_segment: RouteSegment | None = None
    operation: ExploreOperation = "count"
    field: Name | None = None
    group: ExploreGroup | None = None
    filters: list[ExploreFilter] = Field(default_factory=list, max_length=16)
    numerator: list[ExploreFilter] = Field(default_factory=list, max_length=16)
    period_field: Name | None = None
    from_at: AwareDatetime | None = None
    to_at: AwareDatetime | None = None
    limit: int = Field(default=20, ge=1, le=100)
    sort: Literal["desc", "asc", "label"] = "desc"

    def effective_period_field(self) -> str:
        if self.period_field:
            return self.period_field
        if self.group and self.group.kind == "time":
            return self.group.field
        return DEFAULT_TIME_FIELDS[self.source]

    @model_validator(mode="after")
    def check_calculation(self) -> "ExploreParams":
        if (self.source == "segments") != (self.route_segment is not None):
            raise ValueError(
                "Для участка маршрута выбери начальную и конечную операции."
            )
        numeric = self.operation in {"sum", "mean", "median", "p90"}
        if numeric != (self.field is not None):
            raise ValueError("Числовое поле обязательно для выбранного расчёта.")
        if (self.operation == "case_rate") != bool(self.numerator):
            raise ValueError("Для доли экземпляров укажи условие числителя.")
        if (
            self.from_at is not None
            and self.to_at is not None
            and self.from_at >= self.to_at
        ):
            raise ValueError("Конец периода должен быть позже начала.")
        if self.group and self.group.kind == "bins" and self.operation != "count":
            raise ValueError("Гистограмма считает наблюдения в интервалах.")
        return self


class ExploreWidget(ExploreModel):
    id: UUID
    type: Literal["explore"]
    params: ExploreParams


class ExploreRow(ExploreModel):
    key: str
    label: str
    value: float | None
    observation_count: int
    case_count: int
    numerator_count: int | None = None
    period_start: AwareDatetime | None = None
    period_end: AwareDatetime | None = None
    lower_bound: float | None = None
    upper_bound: float | None = None


class ExploreData(ExploreModel):
    unit: Literal["count", "number", "seconds", "share"]
    rows: list[ExploreRow]


class ExploreResult(ExploreModel):
    id: UUID
    type: Literal["explore"] = "explore"
    data: ExploreData


class ExploreDrillRequest(FilteredLogRequest):
    chart: ExploreParams
    key: str = Field(min_length=1, max_length=80)
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=100)


class ExploreDrillResponse(ExploreModel):
    items: list[str]
    total: int
    page: int
    page_size: int
