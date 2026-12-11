from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy import func
from sqlmodel import Session, select

from app.api.deps import CurrentUser, SessionDep
from app.api.schemas.logs import (
    AnalysisFilters,
    AnalysisRequest,
    CaseSearchRequest,
    CaseSearchResponse,
    CaseTimelineResponse,
    LogListItem,
    LogListResponse,
)
from app.models import Case, Event, EventLog, ImportDraft
from app.services.process_analysis import build_analysis
from app.services.process_cases import load_case_timeline, search_log_cases


class LogsRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                return await handler(request)
            except RequestValidationError as error:
                if request.method != "POST":
                    raise

                return JSONResponse(
                    status_code=422,
                    content={
                        "code": "invalid_request",
                        "message": error.errors()[0]["msg"],
                    },
                )

        return handle


router = APIRouter(prefix="/logs", tags=["logs"], route_class=LogsRoute)


def get_owned_log(session: Session, log_id: UUID, owner_id: UUID) -> EventLog | None:
    return session.exec(
        select(EventLog)
        .join(ImportDraft)
        .where(EventLog.id == log_id, ImportDraft.owner_id == owner_id)
    ).first()


def not_found(message: str) -> JSONResponse:
    return JSONResponse(
        status_code=404,
        content={"code": "not_found", "message": message},
    )


@router.get("", response_model=LogListResponse)
def list_logs(
    session: SessionDep,
    current_user: CurrentUser,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> LogListResponse:
    owner_filter = ImportDraft.owner_id == current_user.id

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


@router.post("/{log_id}/analysis", response_model=None)
def analyze_log(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: AnalysisRequest | None = None,
) -> dict | JSONResponse:
    log = get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    events = session.exec(select(Event).join(Case).where(Case.log_id == log_id)).all()

    filters = body.filters if body is not None else AnalysisFilters()

    return build_analysis(
        events,
        filters=filters,
        journal_timezone=ZoneInfo(log.settings["timezone"]),
    )


@router.post("/{log_id}/cases/search", response_model=CaseSearchResponse)
def search_cases(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: CaseSearchRequest | None = None,
) -> CaseSearchResponse | JSONResponse:
    log = get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    return search_log_cases(session, log, body or CaseSearchRequest())


@router.get(
    "/{log_id}/case",
    response_model=CaseTimelineResponse,
    response_model_exclude_none=True,
)
def get_case_timeline(
    log_id: UUID,
    case_id: Annotated[str, Query(pattern=r"\S")],
    session: SessionDep,
    current_user: CurrentUser,
) -> CaseTimelineResponse | JSONResponse:
    log = get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    timeline = load_case_timeline(session, log.id, case_id)
    if timeline is None:
        return not_found("Экземпляр процесса не найден.")

    return timeline
