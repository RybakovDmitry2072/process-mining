from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, File, UploadFile
from fastapi.responses import JSONResponse
from sqlmodel import select

from app.api.deps import CurrentUser, SessionDep
from app.api.schemas.imports_drafts import (
    ImportPreviewRequest,
    ImportPreviewResponse,
    ImportUploadError,
    ImportUploadResponse,
)
from app.core.config import settings
from app.models import ImportDraft
from app.services.import_preview import InvalidPreview, build_csv_preview

router = APIRouter(prefix="/imports", tags=["imports"])


@router.post(
    "/{import_id}/preview",
    response_model=ImportPreviewResponse,
    response_model_exclude_unset=True,
    responses={
        404: {"model": ImportUploadError},
        422: {"model": ImportUploadError},
    },
)
def preview_import(
    import_id: UUID,
    body: ImportPreviewRequest,
    session: SessionDep,
    current_user: CurrentUser,
) -> ImportPreviewResponse | JSONResponse:
    draft = session.exec(
        select(ImportDraft).where(
            ImportDraft.id == import_id,
            ImportDraft.owner_id == current_user.id,
        )
    ).first()

    if draft is None:
        return JSONResponse(
            status_code=404,
            content={"code": "not_found", "message": "Черновик импорта не найден."},
        )

    try:
        return build_csv_preview(draft.content, body)
    except InvalidPreview as error:
        return JSONResponse(
            status_code=422,
            content={"code": error.code, "message": str(error)},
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
