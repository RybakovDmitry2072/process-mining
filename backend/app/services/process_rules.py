from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from functools import partial
from typing import TypeVar
from zoneinfo import ZoneInfo

from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.logs import (
    AnalysisFilters,
    PrecedenceResult,
    PrecedenceRule,
    TransitionSlaResult,
    TransitionSlaRule,
)
from app.core.workers import run_heavy_work
from app.models import Event, EventLog
from app.services.event_logs import load_filter_attributes, load_log_events
from app.services.process_analysis import (
    CaseAttributes,
    CaseTrace,
    Transition,
    iter_filtered_cases,
    iter_transition_intervals,
    violates_precedence,
)

Report = TypeVar("Report")
LogCases = Iterable[tuple[CaseTrace, list[Event]]]


async def analyze_log_rules(
    session: AsyncSession,
    log: EventLog,
    filters: AnalysisFilters,
    report: Callable[[LogCases], Report],
) -> Report:
    journal_timezone = ZoneInfo(log.settings["timezone"])
    events = await load_log_events(session, log.id)
    attributes = await load_filter_attributes(session, log.id, filters)
    session.expunge_all()
    await session.rollback()
    return await run_heavy_work(
        partial(_build_report, events, filters, journal_timezone, attributes, report)
    )


def _build_report(
    events: Sequence[Event],
    filters: AnalysisFilters,
    journal_timezone: ZoneInfo,
    attributes: CaseAttributes,
    report: Callable[[LogCases], Report],
) -> Report:
    return report(
        iter_filtered_cases(
            events,
            filters=filters,
            journal_timezone=journal_timezone,
            case_attributes=attributes,
        )
    )


def summarize_transition_sla(
    rules: Sequence[TransitionSlaRule], cases: LogCases
) -> list[TransitionSlaResult]:
    thresholds = {
        (rule.from_activity, rule.to_activity): rule.threshold_seconds for rule in rules
    }
    occurrences: Counter[Transition] = Counter()
    breaches: Counter[Transition] = Counter()
    breached_cases: Counter[Transition] = Counter()
    for _, events in cases:
        breached_edges: set[Transition] = set()
        for edge, interval in iter_transition_intervals(events):
            threshold = thresholds.get(edge)
            if threshold is None:
                continue
            occurrences[edge] += 1
            if interval > threshold:
                breaches[edge] += 1
                breached_edges.add(edge)
        breached_cases.update(breached_edges)

    return [
        TransitionSlaResult(
            from_activity=source,
            to_activity=target,
            threshold_seconds=threshold,
            occurrence_count=occurrences[source, target],
            breach_count=breaches[source, target],
            breached_case_count=breached_cases[source, target],
        )
        for (source, target), threshold in thresholds.items()
    ]


def summarize_precedence(rule: PrecedenceRule, cases: LogCases) -> PrecedenceResult:
    evaluated = violated = 0
    for trace, _ in cases:
        if rule.dependent_activity not in trace.activities:
            continue
        evaluated += 1
        violated += int(violates_precedence(trace.activities, rule))
    return PrecedenceResult(
        evaluated_case_count=evaluated, violated_case_count=violated
    )
