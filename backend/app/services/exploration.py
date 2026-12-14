import json
from bisect import bisect_right
from collections import defaultdict
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from functools import partial
from itertools import pairwise
from math import floor
from statistics import median
from typing import cast
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlmodel import col, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.exploration import (
    MAX_EXPLORE_BINS,
    ExploreData,
    ExploreDrillRequest,
    ExploreDrillResponse,
    ExploreField,
    ExploreFilter,
    ExploreGroup,
    ExploreParams,
    ExploreRow,
    ExploreSource,
    ExploreStep,
    RouteSegment,
)
from app.api.schemas.imports_drafts import CellValue
from app.core.workers import run_heavy_work
from app.models import Case, Event, EventLog
from app.services.event_logs import (
    load_case_attributes,
    load_log_events,
    release_log_read_transaction,
)
from app.services.exploration_fields import InvalidExploration, parse_timestamp
from app.services.process_analysis import (
    CaseAttributes,
    CaseTrace,
    iter_filtered_cases,
    stable_id,
)

MAX_POINTS = 2000
UTC = timezone.utc
RowValue = CellValue | datetime | tuple[str, ...]
FilterValue = RowValue | frozenset[str]
PreparedFilter = tuple[ExploreField, ExploreFilter, FilterValue]


def utc(timestamp: datetime) -> datetime:
    if timestamp.tzinfo is None:
        return timestamp.replace(tzinfo=UTC)
    return timestamp.astimezone(UTC)


def records(
    trace: CaseTrace,
    events: list[Event],
    source: ExploreSource,
    route_segment: RouteSegment | None = None,
) -> Iterator[dict[str, RowValue]]:
    case = {
        "case.start": utc(trace.first_event_at),
        "case.end": utc(trace.last_event_at),
        "case.duration": trace.observed_duration_seconds,
        "case.activity": trace.activities,
        "case.route": " → ".join(trace.activities),
        "case.steps": len(trace.activities),
        **{f"case.attr.{name}": value for name, value in trace.attributes.items()},
    }
    if source == "cases":
        yield case
    elif source == "events":
        for event in events:
            duration = (
                (utc(event.ended_at) - utc(event.started_at)).total_seconds()
                if event.ended_at and event.started_at
                else None
            )
            yield {
                **case,
                "event.time": utc(event.occurred_at),
                "event.activity": event.activity,
                "event.duration": duration
                if duration is not None and duration >= 0
                else None,
                **{
                    f"event.attr.{name}": value
                    for name, value in event.attributes.items()
                },
            }
    elif source == "transitions":
        for previous, current in pairwise(events):
            timestamp = utc(current.occurred_at)
            yield {
                **case,
                "transition.time": timestamp,
                "transition.from": previous.activity,
                "transition.to": current.activity,
                "transition.name": f"{previous.activity} → {current.activity}",
                "transition.interval": (
                    timestamp - utc(previous.occurred_at)
                ).total_seconds(),
            }
    elif route_segment is not None:
        start = None
        for event in events:
            if start is None:
                if event.activity == route_segment.from_activity:
                    start = utc(event.occurred_at)
            elif event.activity == route_segment.to_activity:
                end = utc(event.occurred_at)
                yield {
                    **case,
                    "segment.start": start,
                    "segment.end": end,
                    "segment.duration": (end - start).total_seconds(),
                }
                return


def measure_value(record: dict[str, RowValue], spec: ExploreField) -> RowValue:
    value = record.get(spec.id)
    if spec.kind == "datetime" and isinstance(value, str):
        return utc(parse_timestamp(value))
    return value


def matches(actual: RowValue, condition: ExploreFilter, expected: FilterValue) -> bool:
    match condition.operator:
        case "missing":
            return actual is None
        case _ if actual is None:
            return False
        case "contains":
            return isinstance(expected, str) and (
                (isinstance(actual, tuple) and expected in actual)
                or (
                    isinstance(actual, str) and expected.casefold() in actual.casefold()
                )
            )
        case "in":
            return (
                isinstance(actual, str)
                and isinstance(expected, frozenset)
                and actual in expected
            )
        case "eq" | "neq":
            equal = actual == expected and isinstance(actual, bool) == isinstance(
                expected, bool
            )
            return equal if condition.operator == "eq" else not equal
        case _:
            if isinstance(actual, datetime) and isinstance(expected, datetime):
                return (
                    actual >= expected
                    if condition.operator == "gte"
                    else actual <= expected
                )
            if type(actual) in {int, float} and type(expected) in {int, float}:
                a, b = cast(float, actual), cast(float, expected)
                return a >= b if condition.operator == "gte" else a <= b
            return False


def _matches_filters(
    record: dict[str, RowValue], conditions: Sequence[PreparedFilter]
) -> bool:
    return all(
        matches(measure_value(record, field), rule, expected)
        for field, rule, expected in conditions
    )


def bucket_start(at: datetime, step: ExploreStep, zone: ZoneInfo) -> datetime:
    if isinstance(step, int):
        return datetime.fromtimestamp(floor(at.timestamp() / step) * step, UTC)
    local = at.astimezone(zone).replace(
        hour=0, minute=0, second=0, microsecond=0, fold=0
    )
    if step == "month":
        local = local.replace(day=1)
    if step == "week":
        local -= timedelta(days=local.weekday())
    return utc(local)


def next_bucket(start: datetime, step: ExploreStep, zone: ZoneInfo) -> datetime:
    if isinstance(step, int):
        return start + timedelta(seconds=step)
    local = start.astimezone(zone).replace(
        hour=0, minute=0, second=0, microsecond=0, fold=0
    )
    if step == "month":
        local = (local.replace(day=28) + timedelta(days=4)).replace(day=1)
    else:
        local += timedelta(days=7 if step == "week" else 1)
    return utc(local)


@dataclass
class Sample:
    count: int = 0
    cases: set[UUID] = field(default_factory=set)
    hits: set[UUID] = field(default_factory=set)
    values: list[float] = field(default_factory=list)
    routes: set[tuple[str, ...]] = field(default_factory=set)

    def add(
        self, case_ref: UUID, value: float | None = None, hit: bool = False
    ) -> None:
        self.count += 1
        self.cases.add(case_ref)
        if value is not None:
            self.values.append(value)
        if hit:
            self.hits.add(case_ref)


class ChartCalculation:
    def __init__(
        self,
        params: ExploreParams,
        fields: dict[str, ExploreField],
        zone: ZoneInfo,
    ) -> None:
        self.params = params
        self.fields = fields
        self.zone = zone
        self.samples: defaultdict[str | datetime, Sample] = defaultdict(Sample)
        self.original_values: dict[str, RowValue] = {}
        self.binned: list[tuple[float, UUID]] = []
        self.calculated: list[tuple[ExploreRow, Sample]] = []
        self.filters = self.prepare(params.filters)
        self.numerator = self.prepare(params.numerator)
        self.time_field = (
            params.group.field
            if params.group and params.group.kind == "time"
            else {
                "cases": "case.start",
                "events": "event.time",
                "transitions": "transition.time",
                "segments": "segment.start",
            }[params.source]
        )

    def prepare(self, conditions: list[ExploreFilter]) -> list[PreparedFilter]:
        result: list[PreparedFilter] = []
        for condition in conditions:
            spec = self.fields[condition.field]
            value = condition.value
            expected: FilterValue
            if isinstance(value, list):
                expected = frozenset(value)
            elif spec.kind == "datetime" and isinstance(value, str):
                expected = utc(parse_timestamp(value))
            else:
                expected = value
            result.append((spec, condition, expected))
        return result

    def add(self, case_ref: UUID, record: dict[str, RowValue]) -> None:
        spec = self.params
        value = measure_value(record, self.fields[self.time_field])
        if spec.from_at is not None and (
            not isinstance(value, datetime) or value < spec.from_at
        ):
            return
        if spec.to_at is not None and (
            not isinstance(value, datetime) or value >= spec.to_at
        ):
            return
        if not _matches_filters(record, self.filters):
            return

        numeric = None
        if spec.field:
            measure = record.get(spec.field)
            if type(measure) not in {float, int}:
                return
            numeric = float(cast(float, measure))

        key: str | datetime = "all"
        if group := spec.group:
            group_value = measure_value(record, self.fields[group.field])
            if group.kind == "bins":
                if type(group_value) in {float, int}:
                    self.binned.append((float(cast(float, group_value)), case_ref))
                return
            group_key = self._group_key(group, group_value, record)
            if group_key is None:
                return
            key = group_key

        hit = bool(self.numerator) and _matches_filters(record, self.numerator)
        sample = self.samples[key]
        sample.add(case_ref, numeric, hit)
        if spec.operation == "distinct_routes":
            route = record["case.activity"]
            if isinstance(route, tuple):
                sample.routes.add(route)

    def _group_key(
        self, group: ExploreGroup, value: RowValue, record: dict[str, RowValue]
    ) -> str | datetime | None:
        if group.step is not None:
            if isinstance(value, datetime):
                return bucket_start(value, group.step, self.zone)
            return None

        # Labels can coincide when an activity name contains the route separator.
        identity: object = value
        if group.field == "case.route":
            identity = record["case.activity"]
        elif group.field == "transition.name":
            identity = (record["transition.from"], record["transition.to"])

        key = stable_id("g", (json.dumps(identity, ensure_ascii=False),))
        self.original_values[key] = value
        return key

    def row(self, key: str, label: str, sample: Sample) -> ExploreRow:
        operation = self.params.operation
        value: float | None
        if operation == "count":
            value = sample.count
        elif operation == "distinct_cases":
            value = len(sample.cases)
        elif operation == "distinct_routes":
            value = len(sample.routes)
        elif operation == "case_rate":
            value = len(sample.hits) / len(sample.cases) if sample.cases else None
        elif not sample.values:
            value = None
        elif operation == "sum":
            value = sum(sample.values)
        elif operation == "mean":
            value = sum(sample.values) / sample.count
        elif operation == "median":
            value = median(sample.values)
        else:
            values = sorted(sample.values)
            index = (len(values) - 1) * 0.9
            lower = floor(index)
            value = values[lower] + (
                values[min(lower + 1, len(values) - 1)] - values[lower]
            ) * (index - lower)
        return ExploreRow(
            key=key,
            label=label,
            value=value,
            observation_count=sample.count,
            case_count=len(sample.cases),
            numerator_count=len(sample.hits) if operation == "case_rate" else None,
        )

    def time_rows(self, step: ExploreStep) -> Iterator[tuple[ExploreRow, Sample]]:
        points = [key for key in self.samples if isinstance(key, datetime)]
        if not points and (self.params.from_at is None or self.params.to_at is None):
            return
        first = (
            bucket_start(self.params.from_at, step, self.zone)
            if self.params.from_at
            else min(points)
        )
        until = self.params.to_at or next_bucket(max(points), step, self.zone)
        for _ in range(MAX_POINTS):
            if first >= until:
                return
            end = next_bucket(first, step, self.zone)
            if end <= first:
                raise InvalidExploration(
                    "Этот период невозможно разбить на выбранные интервалы."
                )
            sample = self.samples.get(first, Sample())
            local = first.astimezone(self.zone)
            row = self.row(
                stable_id("t", (first.isoformat(),)), local.isoformat(), sample
            )
            row.period_start = local
            row.period_end = end.astimezone(self.zone)
            yield row, sample
            first = end
        if first < until:
            raise InvalidExploration(
                "Слишком много интервалов. Сузь период или увеличь шаг."
            )

    def histogram_rows(
        self, group: ExploreGroup
    ) -> Iterator[tuple[ExploreRow, Sample]]:
        if not self.binned:
            return
        low = min(value for value, _ in self.binned)
        high = max(value for value, _ in self.binned)
        bounds: list[float]
        if fixed_width := group.bin_width_seconds:
            first = floor(low / fixed_width)
            last = floor(high / fixed_width)
            if last - first + 1 > MAX_EXPLORE_BINS:
                raise InvalidExploration(
                    "В гистограмме больше 50 интервалов. Увеличь ширину интервала или сузь выборку."
                )
            bounds = [index * fixed_width for index in range(first, last + 2)]
        else:
            width = (high - low) / group.bins
            bounds = sorted(
                {
                    low + width * index
                    for index in range(group.bins)
                    if low + width * index < high
                }
                | {high}
            )
            if len(bounds) == 1:
                bounds.append(high)
        samples = [Sample() for _ in bounds[1:]]
        for value, case_ref in self.binned:
            index = min(bisect_right(bounds, value) - 1, len(samples) - 1)
            samples[index].add(case_ref)
        for index, (lower, upper) in enumerate(zip(bounds, bounds[1:], strict=False)):
            sample = samples[index]
            row = self.row(f"bin_{index}", f"{lower:g} – {upper:g}", sample)
            row.lower_bound, row.upper_bound = lower, upper
            yield row, sample

    def result(self) -> ExploreData:
        group = self.params.group
        if group is None:
            sample = self.samples.get("all", Sample())
            self.calculated = [(self.row("all", "Всего", sample), sample)]
        elif group.step is not None:
            self.calculated = list(self.time_rows(group.step))
        elif group.kind == "bins":
            self.calculated = list(self.histogram_rows(group))
        else:
            self.calculated = self._category_rows()
        unit = "count"
        if self.params.operation == "case_rate":
            unit = "share"
        elif self.params.field:
            unit = "seconds" if self.fields[self.params.field].duration else "number"
        return ExploreData.model_validate(
            {"unit": unit, "rows": [row for row, _ in self.calculated]}
        )

    def _category_rows(self) -> list[tuple[ExploreRow, Sample]]:
        rows: list[tuple[ExploreRow, Sample]] = []
        for key, sample in self.samples.items():
            assert isinstance(key, str)
            value = self.original_values[key]
            label = "Не указано" if value is None else str(value)
            if isinstance(value, bool):
                label = "Да" if value else "Нет"
            rows.append((self.row(key, label, sample), sample))
        rows.sort(key=lambda item: (item[0].label, item[0].key))
        if self.params.sort != "label":
            descending = self.params.sort == "desc"
            rows.sort(
                key=lambda item: (
                    item[0].value is None,
                    (-1 if descending else 1) * (item[0].value or 0),
                )
            )
        return rows[: self.params.limit]


def drill_case_ids(
    events: Sequence[Event],
    attributes: CaseAttributes,
    zone: ZoneInfo,
    request: ExploreDrillRequest,
    fields: dict[str, ExploreField],
) -> list[UUID]:
    calculation = ChartCalculation(request.chart, fields, zone)
    for trace, case_events in iter_filtered_cases(
        events,
        filters=request.filters,
        journal_timezone=zone,
        case_attributes=attributes,
    ):
        for record in records(
            trace, case_events, request.chart.source, request.chart.route_segment
        ):
            calculation.add(case_events[0].case_ref, record)
    calculation.result()
    return next(
        (
            sorted(sample.cases)
            for row, sample in calculation.calculated
            if row.key == request.key
        ),
        [],
    )


async def query_drill(
    session: AsyncSession,
    log: EventLog,
    request: ExploreDrillRequest,
    fields: dict[str, ExploreField],
) -> ExploreDrillResponse:
    log_id = log.id
    zone = ZoneInfo(log.settings["timezone"])
    events = await load_log_events(session, log_id)
    attributes = await load_case_attributes(session, log_id)
    await release_log_read_transaction(session)
    ids = await run_heavy_work(
        partial(drill_case_ids, events, attributes, zone, request, fields)
    )
    offset = (request.page - 1) * request.page_size
    requested = ids[offset : offset + request.page_size]
    cases = {}
    if requested:
        rows = await session.exec(
            select(Case.id, Case.case_id).where(
                Case.log_id == log_id, col(Case.id).in_(requested)
            )
        )
        cases = dict(rows.all())
    return ExploreDrillResponse(
        items=[cases[case_ref] for case_ref in requested if case_ref in cases],
        total=len(ids),
        page=request.page,
        page_size=request.page_size,
    )
