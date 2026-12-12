import hashlib
import json
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timezone
from statistics import median
from uuid import UUID
from zoneinfo import ZoneInfo

from app.api.schemas.imports_drafts import CellValue
from app.api.schemas.logs import AnalysisFilters
from app.models import Event


def stable_id(prefix: str, activities: tuple[str, ...]) -> str:
    payload = json.dumps(activities, ensure_ascii=False).encode("utf-8")
    return f"{prefix}_{hashlib.sha256(payload).hexdigest()}"


@dataclass(frozen=True)
class CaseTrace:
    activities: tuple[str, ...]
    first_event_at: datetime
    last_event_at: datetime
    attributes: Mapping[str, CellValue]

    @property
    def observed_duration_seconds(self) -> float:
        return (self.last_event_at - self.first_event_at).total_seconds()


CaseCheck = Callable[[CaseTrace], bool]
CaseAttributes = Mapping[UUID, Mapping[str, CellValue]]
Transition = tuple[str, str]


@dataclass
class AnalysisStats:
    case_count: int = 0
    event_count: int = 0
    node_events: Counter[str] = field(default_factory=Counter)
    node_cases: Counter[str] = field(default_factory=Counter)
    edge_intervals: dict[Transition, list[float]] = field(default_factory=dict)
    edge_cases: Counter[Transition] = field(default_factory=Counter)
    variant_durations: dict[tuple[str, ...], list[float]] = field(default_factory=dict)


def build_case_checks(
    filters: AnalysisFilters,
    journal_timezone: ZoneInfo,
) -> list[CaseCheck]:
    checks: list[CaseCheck] = []

    activity = filters.activity
    if activity is not None:
        checks.append(lambda trace: activity in trace.activities)

    variant_id = filters.variant_id
    if variant_id is not None:
        checks.append(lambda trace: stable_id("v", trace.activities) == variant_id)

    transition = filters.transition
    if transition is not None:
        expected = (transition.from_activity, transition.to_activity)

        def has_transition(trace: CaseTrace) -> bool:
            pairs = zip(trace.activities, trace.activities[1:], strict=False)
            return any(pair == expected for pair in pairs)

        checks.append(has_transition)

    date_from = filters.date_from
    date_to = filters.date_to
    if date_from is not None or date_to is not None:

        def starts_in_period(trace: CaseTrace) -> bool:
            first_event_at = trace.first_event_at
            if first_event_at.tzinfo is None:
                first_event_at = first_event_at.replace(tzinfo=timezone.utc)

            local_date = first_event_at.astimezone(journal_timezone).date()
            return (date_from is None or local_date >= date_from) and (
                date_to is None or local_date <= date_to
            )

        checks.append(starts_in_period)

    case_attribute = filters.case_attribute
    if case_attribute is not None:
        attribute_name = case_attribute.name
        expected_value = case_attribute.value

        def has_attribute(trace: CaseTrace) -> bool:
            actual_value = trace.attributes.get(attribute_name)
            # Python compares True to 1 and False to 0. Keep JSON booleans distinct.
            return actual_value == expected_value and (
                isinstance(actual_value, bool) == isinstance(expected_value, bool)
            )

        checks.append(has_attribute)

    repetition = filters.activity_repetition
    if repetition is not None:
        repeated_activity = repetition.activity
        min_count = repetition.min_count
        checks.append(
            lambda trace: trace.activities.count(repeated_activity) >= min_count
        )

    min_duration = filters.min_duration_seconds
    max_duration = filters.max_duration_seconds
    if min_duration is not None or max_duration is not None:

        def has_duration(trace: CaseTrace) -> bool:
            duration = trace.observed_duration_seconds
            return (min_duration is None or duration >= min_duration) and (
                max_duration is None or duration <= max_duration
            )

        checks.append(has_duration)

    return checks


def event_order_key(event: Event) -> tuple[datetime, bool, int, int]:
    return (
        event.occurred_at,
        event.sort_order is None,
        event.sort_order if event.sort_order is not None else 0,
        event.source_row,
    )


def iter_filtered_cases(
    events: Sequence[Event],
    *,
    filters: AnalysisFilters,
    journal_timezone: ZoneInfo,
    case_attributes: CaseAttributes | None = None,
) -> Iterator[tuple[CaseTrace, list[Event]]]:
    events_by_case: defaultdict[UUID, list[Event]] = defaultdict(list)
    for event in events:
        events_by_case[event.case_ref].append(event)

    checks = build_case_checks(filters, journal_timezone)
    attributes_by_id = case_attributes or {}
    for case_ref, case_events in events_by_case.items():
        case_events.sort(key=event_order_key)
        activities = tuple(event.activity for event in case_events)
        trace = CaseTrace(
            activities=activities,
            first_event_at=case_events[0].occurred_at,
            last_event_at=case_events[-1].occurred_at,
            attributes=attributes_by_id.get(case_ref, {}),
        )
        if all(check(trace) for check in checks):
            yield trace, case_events


def collect_analysis_stats(
    cases: Iterable[tuple[CaseTrace, list[Event]]],
) -> AnalysisStats:
    stats = AnalysisStats()
    for trace, case_events in cases:
        stats.case_count += 1
        stats.event_count += len(case_events)
        stats.node_events.update(trace.activities)
        stats.node_cases.update(set(trace.activities))

        stats.variant_durations.setdefault(trace.activities, []).append(
            trace.observed_duration_seconds
        )

        case_edges = set()
        for previous, current in zip(case_events, case_events[1:], strict=False):
            edge = (previous.activity, current.activity)
            interval = (current.occurred_at - previous.occurred_at).total_seconds()
            stats.edge_intervals.setdefault(edge, []).append(interval)
            case_edges.add(edge)

        stats.edge_cases.update(case_edges)

    return stats


def build_graph(stats: AnalysisStats) -> dict:
    visible_activities = sorted(
        stats.node_events,
        key=lambda activity: (-stats.node_events[activity], activity),
    )[:40]
    visible_ids = {
        activity: stable_id("a", (activity,)) for activity in visible_activities
    }

    nodes = [
        {
            "id": visible_ids[activity],
            "label": activity,
            "event_count": stats.node_events[activity],
            "case_count": stats.node_cases[activity],
        }
        for activity in visible_activities
    ]

    visible_edges = sorted(
        (
            (source, target)
            for source, target in stats.edge_intervals
            if source in visible_ids and target in visible_ids
        ),
        key=lambda edge: (-len(stats.edge_intervals[edge]), edge),
    )[:80]

    edges = [
        {
            "source": visible_ids[source],
            "target": visible_ids[target],
            "occurrence_count": len(stats.edge_intervals[(source, target)]),
            "case_count": stats.edge_cases[(source, target)],
            "median_interval_seconds": median(stats.edge_intervals[(source, target)]),
        }
        for source, target in visible_edges
    ]
    return {
        "total_node_count": len(stats.node_events),
        "total_edge_count": len(stats.edge_intervals),
        "nodes": nodes,
        "edges": edges,
    }


def build_variants(stats: AnalysisStats) -> list[dict]:
    variants = [
        {
            "variant_id": stable_id("v", activities),
            "activities": list(activities),
            "case_count": len(durations),
            "case_share": len(durations) / stats.case_count,
            "median_observed_duration_seconds": median(durations),
        }
        for activities, durations in stats.variant_durations.items()
    ]
    variants.sort(key=lambda variant: (-variant["case_count"], variant["variant_id"]))
    return variants


def build_analysis(
    events: Sequence[Event],
    *,
    filters: AnalysisFilters,
    journal_timezone: ZoneInfo,
    case_attributes: CaseAttributes | None = None,
) -> dict:
    cases = iter_filtered_cases(
        events,
        filters=filters,
        journal_timezone=journal_timezone,
        case_attributes=case_attributes,
    )
    stats = collect_analysis_stats(cases)
    return {
        "summary": {
            "event_count": stats.event_count,
            "case_count": stats.case_count,
            "variant_count": len(stats.variant_durations),
        },
        "graph": build_graph(stats),
        "variants": build_variants(stats),
    }
