from functools import partial
from uuid import UUID

from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.schemas.imports_drafts import (
    ImportFormat,
    ImportPreviewRequest,
    ImportPreviewResponse,
    ImportUploadResponse,
)
from app.core.config import settings
from app.core.workers import run_heavy_work
from app.models import ImportDraft
from app.services.imports.commit import ImportAlreadyCommitted, existing_log
from app.services.imports.preview import parse_import
from app.services.imports.xlsx import XlsxReadError, xlsx_sheet_names


class ImportUploadFailed(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


async def get_owned_draft(
    session: AsyncSession, import_id: UUID, owner_id: UUID
) -> ImportDraft | None:
    return (
        await session.exec(
            select(ImportDraft).where(
                ImportDraft.id == import_id,
                ImportDraft.owner_id == owner_id,
            )
        )
    ).first()


async def preview_import_draft(
    session: AsyncSession, draft: ImportDraft, request: ImportPreviewRequest
) -> ImportPreviewResponse:
    if await existing_log(session, draft.id) is not None:
        raise ImportAlreadyCommitted
    content, file_format = draft.content, draft.format
    await session.rollback()
    return await run_heavy_work(
        partial(parse_import, content, file_format, request, preview=True)
    )


def detect_import_format(file_name: str) -> ImportFormat:
    normalized_name = file_name.lower()
    if normalized_name.endswith(".csv"):
        return "csv"
    if normalized_name.endswith(".xlsx"):
        return "xlsx"
    raise ImportUploadFailed("unsupported_file_format", "Загрузи файл CSV или XLSX.")


async def create_import_draft(
    session: AsyncSession,
    owner_id: UUID,
    file_name: str,
    file_format: ImportFormat,
    content: bytes,
) -> ImportUploadResponse:
    if len(content) > settings.MAX_FILE_SIZE:
        raise ImportUploadFailed("file_too_large", "Размер файла превышает 10 МБ.")
    if not content.strip():
        raise ImportUploadFailed("invalid_file", "Файл пуст.")

    await session.rollback()
    try:
        sheet_names = (
            await run_heavy_work(partial(xlsx_sheet_names, content))
            if file_format == "xlsx"
            else []
        )
    except XlsxReadError as error:
        raise ImportUploadFailed("invalid_file", str(error)) from error

    draft = ImportDraft(
        owner_id=owner_id, file_name=file_name, format=file_format, content=content
    )
    import_id = draft.id
    session.add(draft)
    await session.commit()
    return ImportUploadResponse(
        import_id=import_id,
        file_name=file_name,
        format=file_format,
        sheet_names=sheet_names,
    )
