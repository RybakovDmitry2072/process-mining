from functools import partial
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from app.api.deps import CurrentUser, SessionDep
from app.api.route_support import LogsRoute, not_found
from app.api.schemas.logs import (
    AnalysisRequest,
    CaseSearchRequest,
    CaseSearchResponse,
    CaseTimelineResponse,
    LogListResponse,
    PrecedenceRequest,
    PrecedenceResult,
    TransitionSlaRequest,
    TransitionSlaResult,
    VariantSearchRequest,
    VariantSearchResponse,
)
from app.services.analysis.cases import load_case_timeline, search_log_cases
from app.services.analysis.event_logs import (
    analyze_event_log,
    get_owned_log,
    list_log_activities,
    list_owned_logs,
    search_event_log_variants,
)
from app.services.analysis.rules import (
    analyze_log_rules,
    summarize_precedence,
    summarize_transition_sla,
)

router = APIRouter(prefix="/logs", tags=["logs"], route_class=LogsRoute)


@router.get("", response_model=LogListResponse)
async def list_logs(
    session: SessionDep,
    current_user: CurrentUser,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> LogListResponse:
    return await list_owned_logs(session, current_user.id, page, page_size)


@router.get("/{log_id}/activities", response_model=list[str])
async def list_activities(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
) -> list[str] | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    return await list_log_activities(session, log.id)


@router.post("/{log_id}/analysis", response_model=None)
async def analyze_log(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: AnalysisRequest | None = None,
) -> dict | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    request = body or AnalysisRequest()
    return await analyze_event_log(
        session, log, request.filters, include_variants=request.include_variants
    )


@router.post("/{log_id}/transition-sla", response_model=list[TransitionSlaResult])
async def evaluate_transition_sla(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: TransitionSlaRequest,
) -> list[TransitionSlaResult] | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    return await analyze_log_rules(
        session, log, body.filters, partial(summarize_transition_sla, body.rules)
    )


@router.post("/{log_id}/precedence", response_model=PrecedenceResult)
async def evaluate_precedence(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: PrecedenceRequest,
) -> PrecedenceResult | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    return await analyze_log_rules(
        session, log, body.filters, partial(summarize_precedence, body.rule)
    )


@router.post("/{log_id}/variants/search", response_model=VariantSearchResponse)
async def search_variants(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: VariantSearchRequest | None = None,
) -> VariantSearchResponse | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    return await search_event_log_variants(session, log, body or VariantSearchRequest())


@router.post("/{log_id}/cases/search", response_model=CaseSearchResponse)
async def search_cases(
    log_id: UUID,
    session: SessionDep,
    current_user: CurrentUser,
    body: CaseSearchRequest | None = None,
) -> CaseSearchResponse | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    return await search_log_cases(session, log, body or CaseSearchRequest())


@router.get(
    "/{log_id}/case",
    response_model=CaseTimelineResponse,
    response_model_exclude_none=True,
)
async def get_case_timeline(
    log_id: UUID,
    case_id: Annotated[str, Query(pattern=r"\S")],
    session: SessionDep,
    current_user: CurrentUser,
) -> CaseTimelineResponse | JSONResponse:
    log = await get_owned_log(session, log_id, current_user.id)
    if log is None:
        return not_found("Журнал не найден.")

    timeline = await load_case_timeline(session, log.id, case_id)
    if timeline is None:
        return not_found("Экземпляр процесса не найден.")

    return timeline
