from collections.abc import Awaitable, Callable
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, File, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlmodel import Session, select

from app.api.deps import CurrentUser, SessionDep
from app.api.schemas.imports_drafts import (
    ImportCommitRequest,
    ImportCommitResponse,
    ImportPreviewRequest,
    ImportPreviewResponse,
    ImportUploadError,
    ImportUploadResponse,
    InvalidEventRowsResponse,
)
from app.core.config import settings
from app.models import ImportDraft
from app.services.import_commit import (
    ImportAlreadyCommitted,
    InvalidEventRows,
    commit_csv_import,
    existing_log,
)
from app.services.import_preview import InvalidPreview, build_csv_preview


class ImportRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as error:
                item = error.errors()[0]
                code = {
                    ("body", "mapping"): "invalid_mapping",
                    ("body", "column_types"): "invalid_column_types",
                    ("body", "source"): "invalid_source",
                }.get(tuple(item["loc"][:2]), "invalid_request")
                return JSONResponse(
                    status_code=422, content={"code": code, "message": item["msg"]}
                )

        return handle


router = APIRouter(prefix="/imports", tags=["imports"], route_class=ImportRoute)


def owned_draft(
    session: Session, import_id: UUID, owner_id: UUID
) -> ImportDraft | None:
    return session.exec(
        select(ImportDraft).where(
            ImportDraft.id == import_id,
            ImportDraft.owner_id == owner_id,
        )
    ).first()


def draft_not_found() -> JSONResponse:
    return JSONResponse(
        status_code=404,
        content={"code": "not_found", "message": "Черновик импорта не найден."},
    )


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
    draft = owned_draft(session, import_id, current_user.id)
    if draft is None:
        return draft_not_found()

    try:
        if existing_log(session, import_id) is not None:
            raise ImportAlreadyCommitted
        return build_csv_preview(draft.content, body)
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
    draft = owned_draft(session, import_id, current_user.id)
    if draft is None:
        return draft_not_found()

    try:
        log, created = commit_csv_import(session, draft, body)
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
    file_name = file.filename or ""

    if not file_name.lower().endswith(".csv"):
        return JSONResponse(
            status_code=415,
            content={
                "code": "unsupported_file_format",
                "message": "На этом этапе загрузи файл CSV.",
            },
        )

    content = file.file.read(settings.MAX_FILE_SIZE + 1)

    if len(content) > settings.MAX_FILE_SIZE:
        return JSONResponse(
            status_code=413,
            content={
                "code": "file_too_large",
                "message": "Размер файла превышает 10 МБ.",
            },
        )

    if not content.strip():
        return JSONResponse(
            status_code=422,
            content={"code": "invalid_file", "message": "Файл пуст."},
        )

    draft = ImportDraft(
        owner_id=current_user.id,
        file_name=file_name,
        format="csv",
        content=content,
    )
    import_id = draft.id
    session.add(draft)
    session.commit()

    return ImportUploadResponse(
        import_id=import_id,
        file_name=file_name,
        format="csv",
        sheet_names=[],
    )
