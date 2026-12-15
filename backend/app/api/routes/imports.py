from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, File, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from redis.exceptions import RedisError
from sqlmodel import select

from app.api.deps import CurrentUser, SessionDep
from app.api.route_support import ImportRoute, not_found
from app.api.schemas.imports_drafts import (
    ImportCommitRequest,
    ImportCommitResponse,
    ImportJobReceipt,
    ImportJobResponse,
    ImportPreviewRequest,
    ImportPreviewResponse,
    ImportUploadError,
    ImportUploadResponse,
    InvalidEventRowsResponse,
)
from app.core.config import settings
from app.models import ImportDraft
from app.services.imports.commit import (
    ImportAlreadyCommitted,
    InvalidEventRows,
    commit_import_draft,
)
from app.services.imports.drafts import (
    ImportUploadFailed,
    create_import_draft,
    detect_import_format,
    get_owned_draft,
    preview_import_draft,
)
from app.services.imports.jobs import enqueue_import, load_import_job
from app.services.imports.preview import InvalidPreview

router = APIRouter(tags=["imports"], route_class=ImportRoute)


def redis_unavailable() -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={
            "code": "import_unavailable",
            "message": "Сервис импорта временно недоступен.",
        },
    )


@router.get(
    "/import-jobs/{job_id}",
    response_model=ImportJobResponse,
    responses={404: {"model": ImportUploadError}, 503: {"model": ImportUploadError}},
)
async def get_import_job(
    job_id: UUID, current_user: CurrentUser, request: Request, response: Response
) -> ImportJobResponse | JSONResponse:
    try:
        job = await load_import_job(request.app.state.import_redis, job_id)
    except RedisError:
        return redis_unavailable()
    if job is None or job.owner_id != current_user.id:
        return not_found("Задача импорта не найдена.")
    response.headers["Cache-Control"] = "no-store"
    return job


@router.post(
    "/imports/{import_id}/preview",
    response_model=ImportPreviewResponse,
    response_model_exclude_unset=True,
    responses={
        404: {"model": ImportUploadError},
        409: {"model": ImportUploadError},
        422: {"model": ImportUploadError},
    },
)
async def preview_import(
    import_id: UUID,
    body: ImportPreviewRequest,
    session: SessionDep,
    current_user: CurrentUser,
) -> ImportPreviewResponse | JSONResponse:
    draft = await get_owned_draft(session, import_id, current_user.id)
    if draft is None:
        return not_found("Черновик импорта не найден.")

    try:
        return await preview_import_draft(session, draft, body)
    except InvalidPreview as error:
        return JSONResponse(
            status_code=409 if isinstance(error, ImportAlreadyCommitted) else 422,
            content={"code": error.code, "message": str(error)},
        )


@router.post(
    "/imports/{import_id}/commit",
    status_code=201,
    response_model=ImportCommitResponse,
    responses={
        200: {"model": ImportCommitResponse},
        202: {"model": ImportJobReceipt},
        404: {"model": ImportUploadError},
        409: {"model": ImportUploadError},
        422: {"model": InvalidEventRowsResponse | ImportUploadError},
        503: {"model": ImportUploadError},
    },
)
async def commit_import(
    import_id: UUID,
    body: ImportCommitRequest,
    session: SessionDep,
    current_user: CurrentUser,
    request: Request,
    response: Response,
    background: bool = False,
) -> ImportCommitResponse | JSONResponse:
    if background:
        draft_id = (
            await session.exec(
                select(ImportDraft.id).where(
                    ImportDraft.id == import_id, ImportDraft.owner_id == current_user.id
                )
            )
        ).first()
        if draft_id is None:
            return not_found("Черновик импорта не найден.")
        owner_id = current_user.id
        await session.rollback()

        try:
            job = await enqueue_import(
                request.app.state.import_redis, draft_id, owner_id, body
            )
        except RedisError:
            return redis_unavailable()
        return JSONResponse(
            status_code=202,
            content=ImportJobReceipt(job_id=job.job_id).model_dump(mode="json"),
        )

    draft = await get_owned_draft(session, import_id, current_user.id)
    if draft is None:
        return not_found("Черновик импорта не найден.")

    try:
        log, created = await commit_import_draft(session, draft, body)
    except InvalidEventRows as error:
        detail = InvalidEventRowsResponse(
            code=error.code,
            message=str(error),
            error_count=error.error_count,
            errors=error.errors,
        )
        return JSONResponse(
            status_code=422, content=detail.model_dump(exclude_none=True)
        )
    except InvalidPreview as error:
        return JSONResponse(
            status_code=409 if isinstance(error, ImportAlreadyCommitted) else 422,
            content={"code": error.code, "message": str(error)},
        )
    if not created:
        response.status_code = 200
    return ImportCommitResponse(
        log_id=log.id,
        event_count=log.event_count,
        case_count=log.case_count,
        warnings=log.warnings,
    )


@router.post(
    "/imports",
    status_code=201,
    response_model=ImportUploadResponse,
    responses={
        413: {"model": ImportUploadError},
        415: {"model": ImportUploadError},
        422: {"model": ImportUploadError},
    },
)
async def upload_import(
    session: SessionDep,
    current_user: CurrentUser,
    file: Annotated[UploadFile, File()],
) -> ImportUploadResponse | JSONResponse:
    try:
        file_name = file.filename or ""
        file_format = detect_import_format(file_name)
        content = await file.read(settings.MAX_FILE_SIZE + 1)
        return await create_import_draft(
            session, current_user.id, file_name, file_format, content
        )
    except ImportUploadFailed as error:
        status_code = {"file_too_large": 413, "unsupported_file_format": 415}.get(
            error.code, 422
        )
        return JSONResponse(
            status_code=status_code,
            content={"code": error.code, "message": str(error)},
        )
