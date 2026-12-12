from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, File, Response, UploadFile
from fastapi.responses import JSONResponse

from app.api.deps import CurrentUser, SessionDep
from app.api.route_support import ImportRoute, not_found
from app.api.schemas.imports_drafts import (
    ImportCommitRequest,
    ImportCommitResponse,
    ImportPreviewRequest,
    ImportPreviewResponse,
    ImportUploadError,
    ImportUploadResponse,
    InvalidEventRowsResponse,
)
from app.services.import_commit import (
    ImportAlreadyCommitted,
    InvalidEventRows,
    commit_import_draft,
)
from app.services.import_drafts import (
    ImportUploadFailed,
    create_import_draft,
    get_owned_draft,
    preview_import_draft,
)
from app.services.import_preview import InvalidPreview

router = APIRouter(prefix="/imports", tags=["imports"], route_class=ImportRoute)


@router.post(
    "/{import_id}/preview",
    response_model=ImportPreviewResponse,
    response_model_exclude_unset=True,
    responses={
        404: {"model": ImportUploadError},
        409: {"model": ImportUploadError},
        422: {"model": ImportUploadError},
    },
)
def preview_import(
    import_id: UUID,
    body: ImportPreviewRequest,
    session: SessionDep,
    current_user: CurrentUser,
) -> ImportPreviewResponse | JSONResponse:
    draft = get_owned_draft(session, import_id, current_user.id)
    if draft is None:
        return not_found("Черновик импорта не найден.")

    try:
        return preview_import_draft(session, draft, body)
    except InvalidPreview as error:
        return JSONResponse(
            status_code=409 if isinstance(error, ImportAlreadyCommitted) else 422,
            content={"code": error.code, "message": str(error)},
        )


@router.post(
    "/{import_id}/commit",
    status_code=201,
    response_model=ImportCommitResponse,
    responses={
        200: {"model": ImportCommitResponse},
        404: {"model": ImportUploadError},
        409: {"model": ImportUploadError},
        422: {"model": InvalidEventRowsResponse | ImportUploadError},
    },
)
def commit_import(
    import_id: UUID,
    body: ImportCommitRequest,
    session: SessionDep,
    current_user: CurrentUser,
    response: Response,
) -> ImportCommitResponse | JSONResponse:
    draft = get_owned_draft(session, import_id, current_user.id)
    if draft is None:
        return not_found("Черновик импорта не найден.")

    try:
        log, created = commit_import_draft(session, draft, body)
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
    "",
    status_code=201,
    response_model=ImportUploadResponse,
    responses={
        413: {"model": ImportUploadError},
        415: {"model": ImportUploadError},
        422: {"model": ImportUploadError},
    },
)
def upload_import(
    session: SessionDep,
    current_user: CurrentUser,
    file: Annotated[UploadFile, File()],
) -> ImportUploadResponse | JSONResponse:
    try:
        return create_import_draft(
            session, current_user.id, file.filename or "", file.file
        )
    except ImportUploadFailed as error:
        status_code = {"file_too_large": 413, "unsupported_file_format": 415}.get(
            error.code, 422
        )
        return JSONResponse(
            status_code=status_code,
            content={"code": error.code, "message": str(error)},
        )
