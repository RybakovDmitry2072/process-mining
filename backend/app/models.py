import uuid

from pydantic import EmailStr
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
class ImportDraft(Base, table=True):
    owner_id: uuid.UUID = Field(
        foreign_key="users.id",
        ondelete="CASCADE",
        index=True,
    )
    file_name: str
    format: str
    content: bytes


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
