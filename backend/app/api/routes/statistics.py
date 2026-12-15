from collections.abc import Sequence
from uuid import UUID

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse

from app.api.deps import CurrentUser, SessionDep
from app.api.route_support import LogsRoute, not_found
from app.api.schemas.exploration import (
    ExploreDrillRequest,
    ExploreDrillResponse,
    ExploreField,
    ExploreWidget,
)
from app.api.schemas.statistics import (
    AttributeWidget,
    QueryWidget,
    StatisticsBoard,
    StatisticsCatalog,
    StatisticsQuery,
    StatisticsResponse,
)
from app.models import EventLog
from app.services.analysis.event_logs import get_owned_log
from app.services.statistics.boards import (
    build_catalog,
    case_attribute_names,
    load_statistics_board,
    save_statistics_board,
)
from app.services.statistics.exploration.charts import query_drill
from app.services.statistics.exploration.fields import (
    InvalidExploration,
    explore_catalog,
    explore_fields,
)
from app.services.statistics.query import StatisticsRangeTooLarge, query_statistics

router = APIRouter(
    prefix="/logs/{log_id}/statistics",
    tags=["logs"],
    route_class=LogsRoute,
)


async def validate_attributes(
    session: SessionDep, log: EventLog, widgets: Sequence[QueryWidget]
) -> dict[UUID, dict[str, ExploreField]]:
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

    charts = [widget for widget in widgets if isinstance(widget, ExploreWidget)]
    if not charts:
        return {}
    catalog = await explore_catalog(session, log)
    try:
        return {widget.id: explore_fields(widget.params, catalog) for widget in charts}
    except InvalidExploration as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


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
    explore = await explore_catalog(session, log)
    case_attributes = sorted(
        item.id.removeprefix("case.attr.")
        for item in explore.fields
        if item.id.startswith("case.attr.")
    )
    catalog = build_catalog(case_attributes)
    return catalog.model_copy(update={"explore": explore})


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

    fields = await validate_attributes(session, log, body.widgets)
    try:
        return await query_statistics(session, log, body, fields)
    except (StatisticsRangeTooLarge, InvalidExploration) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.post("/drill", response_model=ExploreDrillResponse)
async def drill_statistics(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: ExploreDrillRequest,
) -> ExploreDrillResponse | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")
    catalog = await explore_catalog(session, log)
    try:
        fields = explore_fields(body.chart, catalog)
        return await query_drill(session, log, body, fields)
    except InvalidExploration as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
