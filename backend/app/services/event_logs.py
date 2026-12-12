from collections.abc import Sequence
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func
from sqlmodel import Session, select

from app.api.schemas.logs import (
    AnalysisFilters,
    LogListItem,
    LogListResponse,
    VariantSearchRequest,
    VariantSearchResponse,
)
from app.models import Case, Event, EventLog, ImportDraft
from app.services.process_analysis import (
    CaseAttributes,
    build_analysis,
    iter_filtered_cases,
)
from app.services.process_variants import search_variants


def get_owned_log(session: Session, log_id: UUID, owner_id: UUID) -> EventLog | None:
    return session.exec(
        select(EventLog)
        .join(ImportDraft)
        .where(EventLog.id == log_id, ImportDraft.owner_id == owner_id)
    ).first()


def list_owned_logs(
    session: Session, owner_id: UUID, page: int, page_size: int
) -> LogListResponse:
    owner_filter = ImportDraft.owner_id == owner_id

    total = session.exec(
        select(func.count()).select_from(EventLog).join(ImportDraft).where(owner_filter)
    ).one()

    page_rows = session.exec(
        select(EventLog, ImportDraft.file_name)
        .join(ImportDraft)
        .where(owner_filter)
        .order_by(EventLog.created_at.desc(), EventLog.id.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    log_ids = [log.id for log, _ in page_rows]
    bounds_by_log = {}

    if log_ids:
        bounds = session.exec(
            select(
                Case.log_id,
                func.min(Event.occurred_at),
                func.max(Event.occurred_at),
            )
            .select_from(Case)
            .join(Event)
            .where(Case.log_id.in_(log_ids))
            .group_by(Case.log_id)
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


def load_filter_attributes(
    session: Session, log_id: UUID, filters: AnalysisFilters
) -> CaseAttributes:
    if filters.case_attribute is None:
        return {}

    rows = session.exec(select(Case.id, Case.attributes).where(Case.log_id == log_id))
    return dict(rows.all())


def load_log_events(session: Session, log_id: UUID) -> Sequence[Event]:
    return session.exec(select(Event).join(Case).where(Case.log_id == log_id)).all()


def analyze_event_log(
    session: Session,
    log: EventLog,
    filters: AnalysisFilters,
    *,
    include_variants: bool = True,
) -> dict:
    return build_analysis(
        load_log_events(session, log.id),
        filters=filters,
        journal_timezone=ZoneInfo(log.settings["timezone"]),
        case_attributes=load_filter_attributes(session, log.id, filters),
        include_variants=include_variants,
    )


def search_event_log_variants(
    session: Session, log: EventLog, request: VariantSearchRequest
) -> VariantSearchResponse:
    cases = iter_filtered_cases(
        load_log_events(session, log.id),
        filters=request.filters,
        journal_timezone=ZoneInfo(log.settings["timezone"]),
        case_attributes=load_filter_attributes(session, log.id, request.filters),
    )
    return search_variants((trace for trace, _ in cases), request)
