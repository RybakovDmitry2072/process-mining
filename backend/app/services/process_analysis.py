import hashlib
import json
from collections import Counter, defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from statistics import median
from zoneinfo import ZoneInfo

from app.api.schemas.logs import AnalysisFilters
from app.models import Event


def stable_id(prefix: str, activities: tuple[str, ...]) -> str:
    payload = json.dumps(activities, ensure_ascii=False).encode("utf-8")
    return f"{prefix}_{hashlib.sha256(payload).hexdigest()}"


@dataclass(frozen=True)
class CaseTrace:
    activities: tuple[str, ...]
    first_event_at: datetime


CaseCheck = Callable[[CaseTrace], bool]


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

    return checks


def build_analysis(
    events: Sequence[Event],
    *,
    filters: AnalysisFilters,
    journal_timezone: ZoneInfo,
) -> dict:
    events_by_case = defaultdict(list)
    for event in events:
        events_by_case[event.case_ref].append(event)

    node_events = Counter()
    node_cases = Counter()
    edge_intervals = defaultdict(list)
    edge_cases = Counter()
    variant_durations = defaultdict(list)

    case_count = 0
    event_count = 0
    checks = build_case_checks(filters, journal_timezone)

    for case_events in events_by_case.values():
        case_events.sort(
            key=lambda event: (
                event.occurred_at,
                event.sort_order is None,
                event.sort_order if event.sort_order is not None else 0,
                event.source_row,
            )
        )

        activities = tuple(event.activity for event in case_events)
        trace = CaseTrace(activities, case_events[0].occurred_at)
        if not all(check(trace) for check in checks):
            continue

        case_count += 1
        event_count += len(case_events)

        node_events.update(activities)
        node_cases.update(set(activities))

        last_time = case_events[-1].occurred_at
        variant_durations[activities].append(
            (last_time - trace.first_event_at).total_seconds()
        )

        case_edges = set()
        for previous, current in zip(case_events, case_events[1:], strict=False):
            edge = (previous.activity, current.activity)
            interval = (current.occurred_at - previous.occurred_at).total_seconds()
            edge_intervals[edge].append(interval)
            case_edges.add(edge)

        edge_cases.update(case_edges)

    visible_activities = sorted(
        node_events,
        key=lambda activity: (-node_events[activity], activity),
    )[:40]
    visible_ids = {
        activity: stable_id("a", (activity,)) for activity in visible_activities
    }

    nodes = [
        {
            "id": visible_ids[activity],
            "label": activity,
            "event_count": node_events[activity],
            "case_count": node_cases[activity],
        }
        for activity in visible_activities
    ]

    visible_edges = sorted(
        (
            (source, target)
            for source, target in edge_intervals
            if source in visible_ids and target in visible_ids
        ),
        key=lambda edge: (-len(edge_intervals[edge]), edge),
    )[:80]

    edges = [
        {
            "source": visible_ids[source],
            "target": visible_ids[target],
            "occurrence_count": len(edge_intervals[(source, target)]),
            "case_count": edge_cases[(source, target)],
            "median_interval_seconds": median(edge_intervals[(source, target)]),
        }
        for source, target in visible_edges
    ]

    variants = [
        {
            "variant_id": stable_id("v", activities),
            "activities": list(activities),
            "case_count": len(durations),
            "case_share": len(durations) / case_count,
            "median_observed_duration_seconds": median(durations),
        }
        for activities, durations in variant_durations.items()
    ]
    variants.sort(key=lambda variant: (-variant["case_count"], variant["variant_id"]))

    return {
        "summary": {
            "event_count": event_count,
            "case_count": case_count,
            "variant_count": len(variants),
        },
        "graph": {
            "total_node_count": len(node_events),
            "total_edge_count": len(edge_intervals),
            "nodes": nodes,
            "edges": edges,
        },
        "variants": variants,
    }
