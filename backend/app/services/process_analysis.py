import hashlib
import json
from collections import Counter, defaultdict
from collections.abc import Sequence
from statistics import median

from app.models import Event


def stable_id(prefix: str, activities: tuple[str, ...]) -> str:
    payload = json.dumps(activities, ensure_ascii=False).encode("utf-8")
    return f"{prefix}_{hashlib.sha256(payload).hexdigest()}"


def build_analysis(events: Sequence[Event]) -> dict:
    events_by_case = defaultdict(list)
    for event in events:
        events_by_case[event.case_ref].append(event)

    node_events = Counter()
    node_cases = Counter()
    edge_intervals = defaultdict(list)
    edge_cases = Counter()
    variant_durations = defaultdict(list)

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
        node_events.update(activities)
        node_cases.update(set(activities))

        first_time = case_events[0].occurred_at
        last_time = case_events[-1].occurred_at
        variant_durations[activities].append((last_time - first_time).total_seconds())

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

    case_count = len(events_by_case)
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
            "event_count": len(events),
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
