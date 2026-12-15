from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.api.schemas.data_models import Name

SourceKind = Literal["postgresql", "mysql", "mariadb", "mssql", "oracle"]
NonEmpty = Annotated[str, Field(min_length=1, max_length=255)]


class ConnectionSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: Name
    kind: SourceKind
    host: NonEmpty
    port: Annotated[int, Field(ge=1, le=65535)]
    database: NonEmpty
    username: NonEmpty
    tls: bool = True
    oracle_mode: Literal["service", "sid"] = "service"


class ConnectionInput(ConnectionSettings):
    # None preserves the stored password on update. An empty string clears it.
    password: SecretStr | None = None


class ConnectionDetails(ConnectionSettings):
    id: UUID
    has_password: bool


class ConnectionCheck(BaseModel):
    message: str


class SourceTable(BaseModel):
    name: str
    kind: Literal["table", "view"]


class TableSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_name: str | None = None
    table_name: Annotated[str, Field(min_length=1, max_length=255)]


class PreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["table", "query"]
    schema_name: str | None = None
    table_name: str = ""
    query: Annotated[str, Field(max_length=50000)] = ""


class SourceColumn(BaseModel):
    name: str
    data_type: str
    nullable: bool | None = None


class SourcePreview(BaseModel):
    columns: list[SourceColumn]
    rows: list[list[str | int | float | bool | None]]
    truncated: bool
