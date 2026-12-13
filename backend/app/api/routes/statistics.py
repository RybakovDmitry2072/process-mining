from collections.abc import Sequence
from uuid import UUID

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse

from app.api.deps import CurrentUser, SessionDep
from app.api.route_support import LogsRoute, not_found
from app.api.schemas.statistics import (
    AttributeWidget,
    StatisticsBoard,
    StatisticsCatalog,
    StatisticsQuery,
    StatisticsResponse,
    WidgetRequest,
)
from app.models import EventLog
from app.services.event_logs import get_owned_log
from app.services.process_statistics import StatisticsRangeTooLarge, query_statistics
from app.services.statistics_boards import (
    build_catalog,
    case_attribute_names,
    load_statistics_board,
    save_statistics_board,
)

router = APIRouter(
    prefix="/logs/{log_id}/statistics",
    tags=["logs"],
    route_class=LogsRoute,
)


async def validate_attributes(
    session: SessionDep, log: EventLog, widgets: Sequence[WidgetRequest]
) -> None:
    requested = {
        widget.params.attribute
        for widget in widgets
        if isinstance(widget, AttributeWidget)
    }
    if requested:
        unknown = requested.difference(await case_attribute_names(session, log))
        if unknown:
            raise HTTPException(
                status_code=422,
                detail=f"Атрибуты не найдены в журнале: {', '.join(sorted(unknown))}.",
            )


@router.get("/board", response_model=StatisticsBoard)
async def get_board(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
) -> StatisticsBoard | JSONResponse:
    if await get_owned_log(session, log_id, current_user.id) is None:
        return not_found("Журнал не найден.")
    return await load_statistics_board(session, log_id, current_user.id)


@router.put("/board", response_model=StatisticsBoard)
async def put_board(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: StatisticsBoard,
) -> StatisticsBoard | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    await validate_attributes(session, log, body.widgets)
    saved = await save_statistics_board(session, log_id, current_user.id, body)
    if saved is None:
        return JSONResponse(
            status_code=409,
            content={
                "code": "revision_conflict",
                "message": "Версия холста изменилась.",
            },
        )
    return saved


@router.get(
    "/catalog", response_model=StatisticsCatalog, response_model_exclude_none=True
)
async def get_catalog(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
) -> StatisticsCatalog | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")
    return build_catalog(await case_attribute_names(session, log))


@router.post("/query", response_model=StatisticsResponse)
async def calculate_statistics(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: StatisticsQuery,
) -> StatisticsResponse | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    await validate_attributes(session, log, body.widgets)
    try:
        return await query_statistics(session, log, body)
    except StatisticsRangeTooLarge as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
