from typing import BinaryIO
from uuid import UUID

from sqlmodel import Session, select

from app.api.schemas.imports_drafts import (
    ImportFormat,
    ImportPreviewRequest,
    ImportPreviewResponse,
    ImportUploadResponse,
)
from app.core.config import settings
from app.models import ImportDraft
from app.services.import_commit import ImportAlreadyCommitted, existing_log
from app.services.import_preview import parse_import
from app.services.import_xlsx import XlsxReadError, xlsx_sheet_names


class ImportUploadFailed(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def get_owned_draft(
    session: Session, import_id: UUID, owner_id: UUID
) -> ImportDraft | None:
    return session.exec(
        select(ImportDraft).where(
            ImportDraft.id == import_id,
            ImportDraft.owner_id == owner_id,
        )
    ).first()


def preview_import_draft(
    session: Session, draft: ImportDraft, request: ImportPreviewRequest
) -> ImportPreviewResponse:
    if existing_log(session, draft.id) is not None:
        raise ImportAlreadyCommitted
    return parse_import(draft.content, draft.format, request, preview=True)


def detect_import_format(file_name: str) -> ImportFormat:
    normalized_name = file_name.lower()
    if normalized_name.endswith(".csv"):
        return "csv"
    if normalized_name.endswith(".xlsx"):
        return "xlsx"
    raise ImportUploadFailed("unsupported_file_format", "Загрузи файл CSV или XLSX.")


def create_import_draft(
    session: Session, owner_id: UUID, file_name: str, stream: BinaryIO
) -> ImportUploadResponse:
    file_format = detect_import_format(file_name)
    content = stream.read(settings.MAX_FILE_SIZE + 1)
    if len(content) > settings.MAX_FILE_SIZE:
        raise ImportUploadFailed("file_too_large", "Размер файла превышает 10 МБ.")
    if not content.strip():
        raise ImportUploadFailed("invalid_file", "Файл пуст.")

    try:
        sheet_names = xlsx_sheet_names(content) if file_format == "xlsx" else []
    except XlsxReadError as error:
        raise ImportUploadFailed("invalid_file", str(error)) from error

    draft = ImportDraft(
        owner_id=owner_id, file_name=file_name, format=file_format, content=content
    )
    import_id = draft.id
    session.add(draft)
    session.commit()
    return ImportUploadResponse(
        import_id=import_id,
        file_name=file_name,
        format=file_format,
        sheet_names=sheet_names,
    )
