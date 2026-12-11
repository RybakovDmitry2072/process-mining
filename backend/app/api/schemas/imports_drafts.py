from typing import Literal
from uuid import UUID

from pydantic import BaseModel


class ImportUploadResponse(BaseModel):
    import_id: UUID
    file_name: str
    format: Literal["csv"]
    sheet_names: list[str]


class ImportUploadError(BaseModel):
    code: str
    message: str
