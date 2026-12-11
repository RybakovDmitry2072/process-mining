from uuid import UUID

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlmodel import select

from app.api.deps import CurrentUser, SessionDep
from app.api.schemas.logs import AnalysisRequest
from app.models import Case, Event, EventLog, ImportDraft
from app.services.process_analysis import build_analysis

router = APIRouter(prefix="/logs", tags=["logs"])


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

    if body is not None and body.filters:
        return JSONResponse(
            status_code=422,
            content={
                "code": "invalid_request",
                "message": "Поддерживается анализ всего журнала. Передайте пустые filters.",
            },
        )

    events = session.exec(select(Event).join(Case).where(Case.log_id == log_id)).all()

    return build_analysis(events)
