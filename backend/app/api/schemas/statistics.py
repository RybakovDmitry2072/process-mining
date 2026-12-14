from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.api.schemas.exploration import (
    DurationUnit,
    ExploreCatalog,
    ExploreDisplay,
    ExploreResult,
    ExploreWidget,
)
from app.api.schemas.imports_drafts import CellValue
from app.api.schemas.logs import FilteredLogRequest, NonBlankString

MAX_WIDGETS = 24
MAX_TOP = 100
MAX_BINS = 50
Period = Literal["day", "week", "month"]
Metric = Literal["case_count", "event_count", "variant_count", "median_duration"]
ActivityMeasure = Literal["event_count", "case_count"]
Display = Literal["number", "line", "bar", "histogram", "horizontal_bar"]
WidgetType = Literal[
    "kpi",
    "case_starts",
    "case_duration_histogram",
    "activity_frequency",
    "top_variants",
    "case_attribute",
]


class StatisticsModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class KPIParams(StatisticsModel):
    metric: Metric = "case_count"


class StartsParams(StatisticsModel):
    interval: Period = "week"


class HistogramParams(StatisticsModel):
    bins: int = Field(default=10, strict=True, ge=1, le=MAX_BINS)


class TopParams(StatisticsModel):
    limit: int = Field(default=10, strict=True, ge=1, le=MAX_TOP)


class ActivityParams(TopParams):
    measure: ActivityMeasure = "event_count"


class AttributeParams(StatisticsModel):
    attribute: NonBlankString


class WidgetRequest(StatisticsModel):
    id: UUID


class KPIWidget(WidgetRequest):
    type: Literal["kpi"]
    params: KPIParams = Field(default_factory=KPIParams)


class StartsWidget(WidgetRequest):
    type: Literal["case_starts"]
    params: StartsParams = Field(default_factory=StartsParams)


class HistogramWidget(WidgetRequest):
    type: Literal["case_duration_histogram"]
    params: HistogramParams = Field(default_factory=HistogramParams)


class ActivityWidget(WidgetRequest):
    type: Literal["activity_frequency"]
    params: ActivityParams = Field(default_factory=ActivityParams)


class VariantsWidget(WidgetRequest):
    type: Literal["top_variants"]
    params: TopParams = Field(default_factory=TopParams)


class AttributeWidget(WidgetRequest):
    type: Literal["case_attribute"]
    params: AttributeParams


QueryWidget = Annotated[
    KPIWidget
    | StartsWidget
    | HistogramWidget
    | ActivityWidget
    | VariantsWidget
    | AttributeWidget
    | ExploreWidget,
    Field(discriminator="type"),
]


class Viewport(StatisticsModel):
    x: float = Field(default=0, strict=True)
    y: float = Field(default=0, strict=True)
    zoom: float = Field(default=1, strict=True, gt=0)


class Layout(StatisticsModel):
    x: float = Field(strict=True)
    y: float = Field(strict=True)
    width: float = Field(strict=True, gt=0)
    height: float = Field(strict=True, gt=0)


class WidgetPlacement(StatisticsModel):
    layout: Layout


class BoardKPIWidget(KPIWidget, WidgetPlacement):
    display: Literal["number"] = "number"


class BoardStartsWidget(StartsWidget, WidgetPlacement):
    display: Literal["line", "bar"] = "line"


class BoardHistogramWidget(HistogramWidget, WidgetPlacement):
    display: Literal["histogram"] = "histogram"


class BoardActivityWidget(ActivityWidget, WidgetPlacement):
    display: Literal["horizontal_bar"] = "horizontal_bar"


class BoardVariantsWidget(VariantsWidget, WidgetPlacement):
    display: Literal["horizontal_bar"] = "horizontal_bar"


class BoardAttributeWidget(AttributeWidget, WidgetPlacement):
    display: Literal["horizontal_bar"] = "horizontal_bar"


class BoardExploreWidget(ExploreWidget, WidgetPlacement):
    display: ExploreDisplay
    title: str = Field(default="Мой график", min_length=1, max_length=120)
    duration_unit: DurationUnit = "auto"
    count_tick_step: int | None = Field(
        default=None, strict=True, ge=1, le=1_000_000_000
    )

    @model_validator(mode="after")
    def validate_display(self) -> "BoardExploreWidget":
        group = self.params.group
        if self.display == "number" and group is not None:
            raise ValueError("Для числа группировка не нужна.")
        if self.display == "line" and (group is None or group.kind != "time"):
            raise ValueError("Для линии нужна группировка по времени.")
        if self.display == "histogram" and (group is None or group.kind != "bins"):
            raise ValueError("Для гистограммы нужна группировка по интервалам.")
        if (
            group
            and group.kind == "bins"
            and self.display not in {"histogram", "table"}
        ):
            raise ValueError("Интервалы значений доступны для гистограммы и таблицы.")
        if self.display in {"bar", "horizontal_bar"} and group is None:
            raise ValueError("Для столбцов выбери группировку.")
        return self


BoardWidget = Annotated[
    BoardKPIWidget
    | BoardStartsWidget
    | BoardHistogramWidget
    | BoardActivityWidget
    | BoardVariantsWidget
    | BoardAttributeWidget
    | BoardExploreWidget,
    Field(discriminator="type"),
]


class StatisticsQuery(FilteredLogRequest):
    widgets: list[QueryWidget] = Field(max_length=MAX_WIDGETS)

    @model_validator(mode="after")
    def validate_widget_ids(self) -> "StatisticsQuery":
        if len({widget.id for widget in self.widgets}) != len(self.widgets):
            raise ValueError("Идентификаторы карточек должны быть уникальными.")
        return self


class StatisticsBoard(FilteredLogRequest):
    revision: int = Field(strict=True, ge=0)
    viewport: Viewport = Field(default_factory=Viewport)
    widgets: list[BoardWidget] = Field(default_factory=list, max_length=MAX_WIDGETS)

    @model_validator(mode="after")
    def validate_widget_ids(self) -> "StatisticsBoard":
        if len({widget.id for widget in self.widgets}) != len(self.widgets):
            raise ValueError("Идентификаторы карточек должны быть уникальными.")
        return self


class CatalogOption(StatisticsModel):
    values: list[str] | None = None
    minimum: int | None = None
    maximum: int | None = None
    default: str | int | None = None


class CatalogWidget(StatisticsModel):
    type: WidgetType
    displays: list[Display]
    params: dict[str, CatalogOption] = Field(default_factory=dict)


class StatisticsCatalog(StatisticsModel):
    widgets: list[CatalogWidget]
    case_attributes: list[str]
    max_widgets: int
    explore: ExploreCatalog | None = None


class KPIData(StatisticsModel):
    metric: Metric
    value: int | float | None
    unit: Literal["count", "seconds"]


class StartsPoint(StatisticsModel):
    period_start: date
    case_count: int


class StartsData(StatisticsModel):
    interval: Period
    points: list[StartsPoint]


class HistogramBin(StatisticsModel):
    from_seconds: float
    to_seconds: float
    case_count: int


class HistogramData(StatisticsModel):
    bins: list[HistogramBin]


class ActivityItem(StatisticsModel):
    activity: str
    event_count: int
    case_count: int


class ActivityData(StatisticsModel):
    measure: ActivityMeasure
    items: list[ActivityItem]


class VariantStatisticsItem(StatisticsModel):
    variant_id: str
    activities: list[str]
    case_count: int
    case_share: float


class VariantsData(StatisticsModel):
    items: list[VariantStatisticsItem]


class AttributeItem(StatisticsModel):
    value: CellValue
    case_count: int


class AttributeData(StatisticsModel):
    attribute: str
    items: list[AttributeItem]


class KPIResult(WidgetRequest):
    type: Literal["kpi"] = "kpi"
    data: KPIData


class StartsResult(WidgetRequest):
    type: Literal["case_starts"] = "case_starts"
    data: StartsData


class HistogramResult(WidgetRequest):
    type: Literal["case_duration_histogram"] = "case_duration_histogram"
    data: HistogramData


class ActivityResult(WidgetRequest):
    type: Literal["activity_frequency"] = "activity_frequency"
    data: ActivityData


class VariantsResult(WidgetRequest):
    type: Literal["top_variants"] = "top_variants"
    data: VariantsData


class AttributeResult(WidgetRequest):
    type: Literal["case_attribute"] = "case_attribute"
    data: AttributeData


WidgetResult = Annotated[
    KPIResult
    | StartsResult
    | HistogramResult
    | ActivityResult
    | VariantsResult
    | AttributeResult
    | ExploreResult,
    Field(discriminator="type"),
]


class StatisticsResponse(StatisticsModel):
    timezone: str
    widgets: list[WidgetResult]
