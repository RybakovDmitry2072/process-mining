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
from app.api.schemas.logs import AnalysisFilters, PrecedenceRule, VariantItem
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


def violates_precedence(activities: Sequence[str], rule: PrecedenceRule) -> bool:
    for activity in activities:
        if activity == rule.required_activity:
            return False
        if activity == rule.dependent_activity:
            return True
    return False


def build_case_checks(
    filters: AnalysisFilters,
    journal_timezone: ZoneInfo,
) -> list[CaseCheck]:
    checks: list[CaseCheck] = []

    activity = filters.activity
    if activity is not None:
        checks.append(lambda trace: activity in trace.activities)

    if filters.variant_ids is not None:
        selected_ids = set(filters.variant_ids)
    elif filters.variant_id is not None:
        selected_ids = {filters.variant_id}
    else:
        selected_ids = None

    if selected_ids is not None:
        checks.append(lambda trace: stable_id("v", trace.activities) in selected_ids)

    transition = filters.transition
    if transition is not None:
        expected = (transition.from_activity, transition.to_activity)

        def has_transition(trace: CaseTrace) -> bool:
            pairs = zip(trace.activities, trace.activities[1:], strict=False)
            return any(pair == expected for pair in pairs)

        checks.append(has_transition)

    precedence = filters.precedence_violation
    if precedence is not None:
        checks.append(lambda trace: violates_precedence(trace.activities, precedence))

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


def iter_transition_intervals(
    events: Sequence[Event],
) -> Iterator[tuple[Transition, float]]:
    for previous, current in zip(events, events[1:], strict=False):
        yield (
            (previous.activity, current.activity),
            (current.occurred_at - previous.occurred_at).total_seconds(),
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
    transition = filters.transition
    threshold = transition.exceeds_seconds if transition else None
    target = (transition.from_activity, transition.to_activity) if transition else None
    for case_ref, case_events in events_by_case.items():
        case_events.sort(key=event_order_key)
        activities = tuple(event.activity for event in case_events)
        trace = CaseTrace(
            activities=activities,
            first_event_at=case_events[0].occurred_at,
            last_event_at=case_events[-1].occurred_at,
            attributes=attributes_by_id.get(case_ref, {}),
        )
        if not all(check(trace) for check in checks):
            continue
        if threshold is not None and not any(
            edge == target and interval > threshold
            for edge, interval in iter_transition_intervals(case_events)
        ):
            continue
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
        for edge, interval in iter_transition_intervals(case_events):
            stats.edge_intervals.setdefault(edge, []).append(interval)
            case_edges.add(edge)

        stats.edge_cases.update(case_edges)

    return stats


def collect_variant_membership(
    routes: Iterable[tuple[str, ...]],
) -> tuple[dict[str, set[str]], dict[Transition, set[str]]]:
    node_variants: defaultdict[str, set[str]] = defaultdict(set)
    edge_variants: defaultdict[Transition, set[str]] = defaultdict(set)

    for activities in routes:
        variant_id = stable_id("v", activities)
        for activity in activities:
            node_variants[activity].add(variant_id)
        for edge in zip(activities, activities[1:], strict=False):
            edge_variants[edge].add(variant_id)

    return node_variants, edge_variants


def build_graph(stats: AnalysisStats, *, include_variant_ids: bool = False) -> dict:
    node_variants, edge_variants = (
        collect_variant_membership(stats.variant_durations)
        if include_variant_ids
        else ({}, {})
    )
    activities = sorted(
        stats.node_events,
        key=lambda activity: (-stats.node_events[activity], activity),
    )
    node_ids = {activity: stable_id("a", (activity,)) for activity in activities}

    nodes = []
    for activity in activities:
        node = {
            "id": node_ids[activity],
            "label": activity,
            "event_count": stats.node_events[activity],
            "case_count": stats.node_cases[activity],
        }
        if include_variant_ids:
            node["variant_ids"] = sorted(node_variants[activity])
        nodes.append(node)

    transitions = sorted(
        stats.edge_intervals,
        key=lambda edge: (-len(stats.edge_intervals[edge]), edge),
    )

    edges = []
    for source, target in transitions:
        transition = (source, target)
        intervals = stats.edge_intervals[transition]
        edge = {
            "source": node_ids[source],
            "target": node_ids[target],
            "occurrence_count": len(intervals),
            "case_count": stats.edge_cases[transition],
            "median_interval_seconds": median(intervals),
        }
        if include_variant_ids:
            edge["variant_ids"] = sorted(edge_variants[transition])
        edges.append(edge)

    return {
        "total_node_count": len(nodes),
        "total_edge_count": len(edges),
        "nodes": nodes,
        "edges": edges,
    }


def iter_variant_items(
    variant_durations: Mapping[tuple[str, ...], list[float]], case_count: int
) -> Iterator[VariantItem]:
    for activities, durations in variant_durations.items():
        yield VariantItem(
            variant_id=stable_id("v", activities),
            activities=list(activities),
            case_count=len(durations),
            case_share=len(durations) / case_count,
            median_observed_duration_seconds=median(durations),
        )


def build_analysis(
    events: Sequence[Event],
    *,
    filters: AnalysisFilters,
    journal_timezone: ZoneInfo,
    case_attributes: CaseAttributes | None = None,
    include_variants: bool = True,
) -> dict:
    cases = iter_filtered_cases(
        events,
        filters=filters,
        journal_timezone=journal_timezone,
        case_attributes=case_attributes,
    )
    stats = collect_analysis_stats(cases)
    result = {
        "summary": {
            "event_count": stats.event_count,
            "case_count": stats.case_count,
            "variant_count": len(stats.variant_durations),
        },
        "graph": build_graph(
            stats, include_variant_ids=filters.variant_ids is not None
        ),
    }
    if include_variants:
        variants = sorted(
            iter_variant_items(stats.variant_durations, stats.case_count),
            key=lambda variant: (-variant.case_count, variant.variant_id),
        )
        result["variants"] = [variant.model_dump() for variant in variants]
    return result
