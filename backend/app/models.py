import uuid
from datetime import datetime, timezone
from typing import Any

from pydantic import EmailStr
from sqlalchemy import JSON, Column, DateTime, Index, UniqueConstraint
from sqlalchemy.orm import declared_attr
from sqlmodel import Field, SQLModel

from app.utils import camel_case_to_snake_case


class Base(SQLModel):
    @declared_attr.directive
    def __tablename__(cls) -> str:
        return f"{camel_case_to_snake_case(cls.__name__)}s"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)


class UserBase(Base):
    email: EmailStr = Field(unique=True, index=True, max_length=255)
    is_active: bool = True
    is_superuser: bool = False
    full_name: str | None = Field(default=None, max_length=255)


# Shared properties
class UserCreate(UserBase):
    password: str = Field(min_length=8, max_length=40)


# Properties to receive via API on creation
class UserRegister(Base):
    email: EmailStr = Field(max_length=255)
    password: str = Field(min_length=8, max_length=40)
    full_name: str | None = Field(default=None, max_length=255)


class UserUpdate(UserBase):
    email: EmailStr | None = Field(default=None, max_length=255)  # type: ignore
    password: str | None = Field(default=None, min_length=8, max_length=40)


# Properties to receive via API on update, all are optional
class UserUpdateMe(Base):
    full_name: str | None = Field(default=None, max_length=255)
    email: EmailStr | None = Field(default=None, max_length=255)


class UpdatePassword(Base):
    current_password: str = Field(min_length=8, max_length=40)
    new_password: str = Field(min_length=8, max_length=40)


class User(UserBase, table=True):
    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    hashed_password: str


# Database model, database table inferred from class name
class DataModel(Base, table=True):
    active_load_id: uuid.UUID | None = None
    owner_id: uuid.UUID = Field(foreign_key="users.id", ondelete="CASCADE", index=True)
    name: str = Field(max_length=120)


class DataModelTable(Base, table=True):
    __table_args__ = (
        UniqueConstraint("model_id", "name", name="uq_data_model_tables_name"),
    )

    model_id: uuid.UUID = Field(foreign_key="data_models.id", ondelete="CASCADE")
    name: str = Field(max_length=120)
    revision: int = 1
    load_settings: dict | None = Field(default=None, sa_column=Column(JSON))


class DataModelColumn(Base, table=True):
    table_id: uuid.UUID = Field(
        foreign_key="data_model_tables.id", ondelete="CASCADE", index=True
    )
    name: str = Field(max_length=120)
    data_type: str = Field(max_length=16)
    nullable: bool
    is_key: bool
    position: int


class SourceConnection(Base, table=True):
    owner_id: uuid.UUID = Field(foreign_key="users.id", ondelete="CASCADE", index=True)
    name: str = Field(max_length=120)
    kind: str = Field(max_length=16)
    host: str = Field(max_length=255)
    port: int
    database: str = Field(max_length=255)
    username: str = Field(max_length=255)
    encrypted_password: str
    tls: bool = True
    oracle_mode: str = "service"


class TableLoadJob(Base, table=True):
    model_id: uuid.UUID = Field(foreign_key="data_models.id", ondelete="CASCADE", index=True)
    status: str = "queued"
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), sa_type=DateTime(timezone=True))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), sa_type=DateTime(timezone=True))
    processed_rows: int = 0
    current_table: str | None = None
    error: dict | None = Field(default=None, sa_column=Column(JSON))
    tables: list[dict] = Field(sa_column=Column(JSON, nullable=False))
    claim_id: uuid.UUID | None = None


class TableDataVersion(Base, table=True):
    table_id: uuid.UUID = Field(foreign_key="data_model_tables.id", ondelete="CASCADE", index=True)
    job_id: uuid.UUID = Field(foreign_key="table_load_jobs.id", ondelete="CASCADE", index=True)
    columns: list[dict] = Field(sa_column=Column(JSON, nullable=False))
    row_count: int = 0
    is_current: bool = False


class TableDataRow(Base, table=True):
    __table_args__ = (
        UniqueConstraint("version_id", "row_number", name="uq_table_data_rows_number"),
        UniqueConstraint("version_id", "key_hash", name="uq_table_data_rows_key"),
    )
    version_id: uuid.UUID = Field(foreign_key="table_data_versions.id", ondelete="CASCADE", index=True)
    row_number: int
    values: list = Field(sa_column=Column(JSON, nullable=False))
    key_hash: str | None = Field(default=None, max_length=64)


class ImportDraft(Base, table=True):
    owner_id: uuid.UUID = Field(
        foreign_key="users.id",
        ondelete="CASCADE",
        index=True,
    )
    file_name: str
    format: str
    content: bytes


class EventLog(Base, table=True):
    import_id: uuid.UUID = Field(
        foreign_key="import_drafts.id", ondelete="CASCADE", unique=True
    )
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    settings: dict = Field(sa_column=Column(JSON, nullable=False))
    event_count: int
    case_count: int
    warnings: list[dict] = Field(sa_column=Column(JSON, nullable=False))


class LogStatisticsBoard(Base, table=True):
    __table_args__ = (
        UniqueConstraint("log_id", "user_id", name="uq_statistics_boards_log_user"),
    )

    log_id: uuid.UUID = Field(foreign_key="event_logs.id", ondelete="CASCADE")
    user_id: uuid.UUID = Field(foreign_key="users.id", ondelete="CASCADE", index=True)
    revision: int
    configuration: dict[str, Any] = Field(sa_column=Column(JSON, nullable=False))
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        sa_type=DateTime(timezone=True),
    )
    updated_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc),
        sa_type=DateTime(timezone=True),
    )


class Case(Base, table=True):
    __table_args__ = (
        UniqueConstraint("log_id", "case_id", name="uq_cases_log_case_id"),
    )

    log_id: uuid.UUID = Field(foreign_key="event_logs.id", ondelete="CASCADE")
    case_id: str
    attributes: dict[str, str | int | float | bool | None] = Field(
        default_factory=dict, sa_column=Column(JSON, nullable=False)
    )


class Event(Base, table=True):
    __table_args__ = (
        Index(
            "ix_events_case_ref_order",
            "case_ref",
            "occurred_at",
            "sort_order",
            "source_row",
        ),
    )

    case_ref: uuid.UUID = Field(foreign_key="cases.id", ondelete="CASCADE")
    activity: str
    occurred_at: datetime
    source_row: int
    source_event_id: str | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None
    sort_order: int | None = None
    attributes: dict[str, str | int | float | bool | None] = Field(
        default_factory=dict, sa_column=Column(JSON, nullable=False)
    )


# Properties to return via API, id is always required
class UserPublic(UserBase):
    id: uuid.UUID


class UsersPublic(Base):
    data: list[UserPublic]
    count: int


class Message(Base):
    message: str


# JSON payload containing access token
class Token(Base):
    access_token: str
    token_type: str = "bearer"


# Contents of JWT token
class TokenPayload(SQLModel):
    sub: uuid.UUID


class NewPassword(Base):
    token: str
    new_password: str = Field(min_length=8, max_length=40)
