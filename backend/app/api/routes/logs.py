from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy import func
from sqlmodel import select

from app.api.deps import CurrentUser, SessionDep
from app.api.schemas.logs import (
    AnalysisFilters,
    AnalysisRequest,
    LogListItem,
    LogListResponse,
)
from app.models import Case, Event, EventLog, ImportDraft
from app.services.process_analysis import build_analysis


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
    log = session.exec(
        select(EventLog)
        .join(ImportDraft)
        .where(
            EventLog.id == log_id,
            ImportDraft.owner_id == current_user.id,
        )
    ).first()

    if log is None:
        return JSONResponse(
            status_code=404,
            content={"code": "not_found", "message": "Журнал не найден."},
        )

    events = session.exec(select(Event).join(Case).where(Case.log_id == log_id)).all()

    filters = body.filters if body is not None else AnalysisFilters()

    return build_analysis(
        events,
        filters=filters,
        journal_timezone=ZoneInfo(log.settings["timezone"]),
    )
