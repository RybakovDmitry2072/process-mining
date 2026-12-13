from bisect import bisect_right
from collections import Counter
from collections.abc import Sequence
from datetime import date, timedelta, timezone
from functools import partial
from statistics import median
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.exploration import (
    ExploreField,
    ExploreResult,
    ExploreSource,
    ExploreWidget,
)
from app.api.schemas.imports_drafts import CellValue
from app.api.schemas.statistics import (
    MAX_TOP,
    ActivityData,
    ActivityItem,
    ActivityResult,
    ActivityWidget,
    AttributeData,
    AttributeItem,
    AttributeResult,
    AttributeWidget,
    HistogramBin,
    HistogramData,
    HistogramResult,
    HistogramWidget,
    KPIData,
    KPIResult,
    KPIWidget,
    Period,
    StartsData,
    StartsPoint,
    StartsResult,
    StartsWidget,
    StatisticsQuery,
    StatisticsResponse,
    VariantsData,
    VariantsResult,
    VariantStatisticsItem,
    VariantsWidget,
    WidgetResult,
)
from app.core.workers import run_heavy_work
from app.models import Event, EventLog
from app.services.event_logs import load_case_attributes, load_log_events
from app.services.exploration import ChartCalculation, records
from app.services.process_analysis import CaseAttributes, iter_filtered_cases, stable_id

MAX_PERIODS = 5000


class StatisticsRangeTooLarge(ValueError):
    pass


def period_start(day: date, interval: Period) -> date:
    if interval == "month":
        return day.replace(day=1)
    if interval == "week":
        return day - timedelta(days=day.weekday())
    return day


def period_points(counts: Counter[date], interval: Period) -> list[StartsPoint]:
    if not counts:
        return []

    current, last = min(counts), max(counts)
    points: list[StartsPoint] = []
    while len(points) < MAX_PERIODS:
        points.append(StartsPoint(period_start=current, case_count=counts[current]))
        if current == last:
            return points
        if interval == "month":
            current = (current.replace(day=28) + timedelta(days=4)).replace(day=1)
        else:
            current += timedelta(days=7 if interval == "week" else 1)

    raise StatisticsRangeTooLarge(
        "Слишком много периодов на графике. Сократи диапазон дат или выбери более крупную группировку."
    )


def histogram(durations: list[float], bin_count: int) -> list[HistogramBin]:
    if not durations:
        return []

    lower, upper = min(durations), max(durations)
    if lower == upper:
        return [
            HistogramBin(
                from_seconds=lower, to_seconds=upper, case_count=len(durations)
            )
        ]

    width = (upper - lower) / bin_count
    boundaries = sorted({lower + width * index for index in range(bin_count)} | {upper})
    counts = [0] * (len(boundaries) - 1)
    for duration in durations:
        index = min(bisect_right(boundaries, duration) - 1, len(counts) - 1)
        counts[index] += 1
    return [
        HistogramBin(from_seconds=start, to_seconds=end, case_count=count)
        for start, end, count in zip(
            boundaries[:-1], boundaries[1:], counts, strict=True
        )
    ]


def build_statistics(
    events: Sequence[Event],
    request: StatisticsQuery,
    *,
    journal_timezone: ZoneInfo,
    case_attributes: CaseAttributes,
    chart_fields: dict[UUID, dict[str, ExploreField]] | None = None,
) -> StatisticsResponse:
    starts: dict[Period, Counter[date]] = {
        widget.params.interval: Counter()
        for widget in request.widgets
        if isinstance(widget, StartsWidget)
    }
    attributes: dict[str, Counter[tuple[bool, CellValue]]] = {
        widget.params.attribute: Counter()
        for widget in request.widgets
        if isinstance(widget, AttributeWidget)
    }
    kpis = {
        widget.params.metric
        for widget in request.widgets
        if isinstance(widget, KPIWidget)
    }
    count_routes = "variant_count" in kpis or any(
        isinstance(widget, VariantsWidget) for widget in request.widgets
    )
    count_activities = any(
        isinstance(widget, ActivityWidget) for widget in request.widgets
    )
    collect_durations = "median_duration" in kpis or any(
        isinstance(widget, HistogramWidget) for widget in request.widgets
    )

    charts = {
        widget.id: ChartCalculation(
            widget.params, (chart_fields or {})[widget.id], journal_timezone
        )
        for widget in request.widgets
        if isinstance(widget, ExploreWidget)
    }
    by_source: dict[ExploreSource, list[ChartCalculation]] = {}
    for chart in charts.values():
        by_source.setdefault(chart.params.source, []).append(chart)

    case_count = 0
    event_count = 0
    durations: list[float] = []
    routes: Counter[tuple[str, ...]] = Counter()
    activity_events: Counter[str] = Counter()
    activity_cases: Counter[str] = Counter()
    cases = iter_filtered_cases(
        events,
        filters=request.filters,
        journal_timezone=journal_timezone,
        case_attributes=case_attributes,
    )
    for trace, case_events in cases:
        for source, calculations in by_source.items():
            for record in records(trace, case_events, source):
                for calculation in calculations:
                    calculation.add(case_events[0].case_ref, record)
        case_count += 1
        event_count += len(case_events)
        if count_routes:
            routes[trace.activities] += 1
        if count_activities:
            activity_events.update(trace.activities)
            activity_cases.update(set(trace.activities))
        if collect_durations:
            durations.append(trace.observed_duration_seconds)
        if starts:
            first = trace.first_event_at
            if first.tzinfo is None:
                first = first.replace(tzinfo=timezone.utc)
            day = first.astimezone(journal_timezone).date()
            for interval, counts in starts.items():
                counts[period_start(day, interval)] += 1
        for attribute, attribute_counts in attributes.items():
            value = trace.attributes.get(attribute)
            # JSON booleans are distinct from the numbers 0 and 1.
            attribute_counts[isinstance(value, bool), value] += 1

    results: list[WidgetResult] = []
    kpi_values = {
        "case_count": case_count,
        "event_count": event_count,
        "variant_count": len(routes),
        "median_duration": median(durations)
        if durations and "median_duration" in kpis
        else None,
    }
    start_series = {
        interval: period_points(counts, interval) for interval, counts in starts.items()
    }
    histograms = {
        bin_count: histogram(durations, bin_count)
        for bin_count in {
            widget.params.bins
            for widget in request.widgets
            if isinstance(widget, HistogramWidget)
        }
    }
    variant_items = []
    if any(isinstance(widget, VariantsWidget) for widget in request.widgets):
        ranked_routes = sorted(
            ((stable_id("v", steps), steps, count) for steps, count in routes.items()),
            key=lambda row: (-row[2], row[0]),
        )
        variant_items = [
            VariantStatisticsItem(
                variant_id=variant_id,
                activities=list(steps),
                case_count=count,
                case_share=count / case_count,
            )
            for variant_id, steps, count in ranked_routes[:MAX_TOP]
        ]
    ranked_activities = {
        measure: sorted(counts, key=lambda activity: (-counts[activity], activity))
        for measure, counts in (
            ("event_count", activity_events),
            ("case_count", activity_cases),
        )
    }

    for widget in request.widgets:
        if isinstance(widget, KPIWidget):
            metric = widget.params.metric
            results.append(
                KPIResult(
                    id=widget.id,
                    data=KPIData(
                        metric=metric,
                        value=kpi_values[metric],
                        unit="seconds" if metric == "median_duration" else "count",
                    ),
                )
            )
        elif isinstance(widget, StartsWidget):
            interval = widget.params.interval
            results.append(
                StartsResult(
                    id=widget.id,
                    data=StartsData(
                        interval=interval,
                        points=start_series[interval],
                    ),
                )
            )
        elif isinstance(widget, HistogramWidget):
            results.append(
                HistogramResult(
                    id=widget.id,
                    data=HistogramData(
                        bins=histograms[widget.params.bins],
                    ),
                )
            )
        elif isinstance(widget, ActivityWidget):
            measure = widget.params.measure
            results.append(
                ActivityResult(
                    id=widget.id,
                    data=ActivityData(
                        measure=measure,
                        items=[
                            ActivityItem(
                                activity=activity,
                                event_count=activity_events[activity],
                                case_count=activity_cases[activity],
                            )
                            for activity in ranked_activities[measure][
                                : widget.params.limit
                            ]
                        ],
                    ),
                )
            )
        elif isinstance(widget, VariantsWidget):
            results.append(
                VariantsResult(
                    id=widget.id,
                    data=VariantsData(
                        items=variant_items[: widget.params.limit],
                    ),
                )
            )
        elif isinstance(widget, ExploreWidget):
            results.append(ExploreResult(id=widget.id, data=charts[widget.id].result()))
        else:
            attribute = widget.params.attribute
            ranked_values = sorted(
                attributes[attribute].items(),
                key=lambda item: (-item[1], item[0][1] is None, str(item[0][1])),
            )
            results.append(
                AttributeResult(
                    id=widget.id,
                    data=AttributeData(
                        attribute=attribute,
                        items=[
                            AttributeItem(value=key[1], case_count=count)
                            for key, count in ranked_values
                        ],
                    ),
                )
            )
    return StatisticsResponse(timezone=journal_timezone.key, widgets=results)


async def query_statistics(
    session: AsyncSession,
    log: EventLog,
    request: StatisticsQuery,
    chart_fields: dict[UUID, dict[str, ExploreField]] | None = None,
) -> StatisticsResponse:
    journal_timezone = ZoneInfo(log.settings["timezone"])
    if not request.widgets:
        return StatisticsResponse(timezone=journal_timezone.key, widgets=[])

    events = await load_log_events(session, log.id)
    case_attributes: CaseAttributes = {}
    if request.filters.case_attribute is not None or any(
        isinstance(widget, AttributeWidget | ExploreWidget)
        for widget in request.widgets
    ):
        case_attributes = await load_case_attributes(session, log.id)

    session.expunge_all()
    await session.rollback()
    return await run_heavy_work(
        partial(
            build_statistics,
            events,
            request,
            journal_timezone=journal_timezone,
            case_attributes=case_attributes,
            chart_fields=chart_fields,
        )
    )
