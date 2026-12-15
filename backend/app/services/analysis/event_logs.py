from collections.abc import Sequence
from functools import partial
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.logs import (
    AnalysisFilters,
    LogListItem,
    LogListResponse,
    VariantSearchRequest,
    VariantSearchResponse,
)
from app.core.workers import run_heavy_work
from app.models import Case, Event, EventLog, ImportDraft
from app.services.analysis.process import (
    CaseAttributes,
    build_analysis,
    iter_filtered_cases,
)
from app.services.analysis.variants import search_variants


async def get_owned_log(
    session: AsyncSession, log_id: UUID, owner_id: UUID
) -> EventLog | None:
    return (
        await session.exec(
            select(EventLog)
            .join(ImportDraft)
            .where(EventLog.id == log_id, ImportDraft.owner_id == owner_id)
        )
    ).first()


async def list_owned_logs(
    session: AsyncSession, owner_id: UUID, page: int, page_size: int
) -> LogListResponse:
    owner_filter = ImportDraft.owner_id == owner_id

    total = (
        await session.exec(
            select(func.count())
            .select_from(EventLog)
            .join(ImportDraft)
            .where(owner_filter)
        )
    ).one()

    page_rows = (
        await session.exec(
            select(EventLog, ImportDraft.file_name)
            .join(ImportDraft)
            .where(owner_filter)
            .order_by(EventLog.created_at.desc(), EventLog.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).all()

    log_ids = [log.id for log, _ in page_rows]
    bounds_by_log = {}

    if log_ids:
        bounds = (
            await session.exec(
                select(
                    Case.log_id,
                    func.min(Event.occurred_at),
                    func.max(Event.occurred_at),
                )
                .select_from(Case)
                .join(Event)
                .where(Case.log_id.in_(log_ids))
                .group_by(Case.log_id)
            )
        ).all()

        bounds_by_log = {
            log_id: (first_at, last_at) for log_id, first_at, last_at in bounds
        }

    items = []
    for log, file_name in page_rows:
        first_at, last_at = bounds_by_log.get(log.id, (None, None))
        items.append(
            LogListItem(
                log_id=log.id,
                file_name=file_name,
                sheet_name=log.settings["source"].get("sheet_name"),
                timezone=log.settings["timezone"],
                created_at=log.created_at,
                first_event_at=first_at,
                last_event_at=last_at,
                event_count=log.event_count,
                case_count=log.case_count,
            )
        )

    return LogListResponse(
        items=items,
        page=page,
        page_size=page_size,
        total=total,
    )


async def load_filter_attributes(
    session: AsyncSession, log_id: UUID, filters: AnalysisFilters
) -> CaseAttributes:
    if filters.case_attribute is None:
        return {}
    return await load_case_attributes(session, log_id)


async def load_case_attributes(session: AsyncSession, log_id: UUID) -> CaseAttributes:
    rows = await session.exec(
        select(Case.id, Case.attributes).where(Case.log_id == log_id)
    )
    return dict(rows.all())


async def list_log_activities(session: AsyncSession, log_id: UUID) -> list[str]:
    rows = await session.exec(
        select(Event.activity)
        .join(Case)
        .where(Case.log_id == log_id)
        .distinct()
        .order_by(Event.activity)
    )
    return list(rows.all())


async def load_log_events(session: AsyncSession, log_id: UUID) -> Sequence[Event]:
    return (
        await session.exec(select(Event).join(Case).where(Case.log_id == log_id))
    ).all()


async def release_log_read_transaction(session: AsyncSession) -> None:
    # Keep loaded values available to the worker after rollback ends the transaction.
    session.expunge_all()
    await session.rollback()


async def load_analysis_inputs(
    session: AsyncSession, log: EventLog, filters: AnalysisFilters
) -> tuple[ZoneInfo, Sequence[Event], CaseAttributes]:
    journal_timezone = ZoneInfo(log.settings["timezone"])
    events = await load_log_events(session, log.id)
    case_attributes = await load_filter_attributes(session, log.id, filters)
    await release_log_read_transaction(session)
    return journal_timezone, events, case_attributes


async def analyze_event_log(
    session: AsyncSession,
    log: EventLog,
    filters: AnalysisFilters,
    *,
    include_variants: bool = True,
) -> dict:
    journal_timezone, events, case_attributes = await load_analysis_inputs(
        session, log, filters
    )
    return await run_heavy_work(
        partial(
            build_analysis,
            events,
            filters=filters,
            journal_timezone=journal_timezone,
            case_attributes=case_attributes,
            include_variants=include_variants,
        )
    )


async def search_event_log_variants(
    session: AsyncSession, log: EventLog, request: VariantSearchRequest
) -> VariantSearchResponse:
    journal_timezone, events, case_attributes = await load_analysis_inputs(
        session, log, request.filters
    )

    def find_variants() -> VariantSearchResponse:
        cases = iter_filtered_cases(
            events,
            filters=request.filters,
            journal_timezone=journal_timezone,
            case_attributes=case_attributes,
        )
        return search_variants((trace for trace, _ in cases), request)

    return await run_heavy_work(find_variants)
