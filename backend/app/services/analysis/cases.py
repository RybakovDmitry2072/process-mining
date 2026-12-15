from collections.abc import Sequence
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.logs import (
    CaseSearchItem,
    CaseSearchRequest,
    CaseSearchResponse,
    CaseTimelineEvent,
    CaseTimelineResponse,
)
from app.core.workers import run_heavy_work
from app.models import Case, Event, EventLog
from app.services.analysis.event_logs import (
    load_filter_attributes,
    release_log_read_transaction,
)
from app.services.analysis.process import (
    CaseTrace,
    event_order_key,
    iter_filtered_cases,
    stable_id,
)


def summarize_case(
    case_id: str, trace: CaseTrace, events: Sequence[Event]
) -> CaseSearchItem:
    return CaseSearchItem(
        case_id=case_id,
        variant_id=stable_id("v", trace.activities),
        first_event_at=trace.first_event_at,
        last_event_at=trace.last_event_at,
        event_count=len(events),
        observed_duration_seconds=trace.observed_duration_seconds,
    )


async def search_log_cases(
    session: AsyncSession, log: EventLog, request: CaseSearchRequest
) -> CaseSearchResponse:
    rows = (
        await session.exec(
            select(Event, Case.case_id).join(Case).where(Case.log_id == log.id)
        )
    ).all()
    journal_timezone = ZoneInfo(log.settings["timezone"])
    case_attributes = await load_filter_attributes(session, log.id, request.filters)
    await release_log_read_transaction(session)

    def find_cases() -> CaseSearchResponse:
        events_in_log = [event for event, _ in rows]
        case_ids = {event.case_ref: case_id for event, case_id in rows}
        cases = iter_filtered_cases(
            events_in_log,
            filters=request.filters,
            journal_timezone=journal_timezone,
            case_attributes=case_attributes,
        )

        items = [
            summarize_case(case_ids[events[0].case_ref], trace, events)
            for trace, events in cases
        ]
        items.sort(key=lambda item: (item.first_event_at, item.case_id))
        offset = (request.page - 1) * request.page_size
        return CaseSearchResponse(
            items=items[offset : offset + request.page_size],
            page=request.page,
            page_size=request.page_size,
            total=len(items),
        )

    return await run_heavy_work(find_cases)


async def load_case_timeline(
    session: AsyncSession, log_id: UUID, case_id: str
) -> CaseTimelineResponse | None:
    case = (
        await session.exec(
            select(Case).where(Case.log_id == log_id, Case.case_id == case_id)
        )
    ).first()
    if case is None:
        return None

    events = (await session.exec(select(Event).where(Event.case_ref == case.id))).all()
    await release_log_read_transaction(session)

    def build_timeline() -> CaseTimelineResponse:
        ordered_events = sorted(events, key=event_order_key)
        activities = tuple(event.activity for event in ordered_events)
        return CaseTimelineResponse(
            case_id=case.case_id,
            variant_id=stable_id("v", activities),
            case_attributes=case.attributes or None,
            events=[
                CaseTimelineEvent.model_validate(event) for event in ordered_events
            ],
        )

    return await run_heavy_work(build_timeline)
