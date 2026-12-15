import secrets
import warnings
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import (
    AnyUrl,
    BaseModel,
    BeforeValidator,
    EmailStr,
    Field,
    HttpUrl,
    computed_field,
    model_validator,
)
from pydantic_core import MultiHostUrl
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing_extensions import Self

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_DIR = BACKEND_DIR.parent


class DatabaseConfig(BaseModel):
    url: str | None = None
    postgres_server: str | None = None
    postgres_port: int = 5432
    postgres_user: str | None = None
    postgres_password: str = ""
    postgres_db: str = ""


class MailConfig(BaseModel):
    smtp_tls: bool = True
    smtp_ssl: bool = False
    smtp_port: int = 587
    smtp_host: str | None = None
    smtp_user: str | None = None
    smtp_password: str | None = None
    emails_from_email: EmailStr | None = None
    emails_from_name: str | None = None
    email_reset_token_expire_hours: int = 48
    email_test_user: EmailStr = "test@example.com"

    @property
    def enabled(self) -> bool:
        return bool(self.smtp_host and self.emails_from_email)


def parse_cors(v: Any) -> list[str] | str:
    if isinstance(v, str) and not v.startswith("["):
        return [i.strip() for i in v.split(",")]
    elif isinstance(v, list | str):
        return v
    raise ValueError(v)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_ignore_empty=True,
        env_nested_delimiter="__",
        extra="ignore",
    )
    API_V1_STR: str = "/api/v1"
    SOURCE_ENCRYPTION_KEY: str = ""
    SECRET_KEY: str = secrets.token_urlsafe(32)
    # 60 minutes * 24 hours * 8 days = 8 days
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 8
    FRONTEND_HOST: str = "http://localhost:5173"
    MAX_FILE_SIZE: int = 10_000_000
    REDIS_URL: str = "redis://127.0.0.1:6379/0"

    ENVIRONMENT: Literal["local", "staging", "production"] = "local"

    database: DatabaseConfig = Field(default_factory=DatabaseConfig)
    mail: MailConfig = Field(default_factory=MailConfig)

    BACKEND_CORS_ORIGINS: Annotated[
        list[AnyUrl] | str, BeforeValidator(parse_cors)
    ] = []

    @computed_field  # type: ignore[prop-decorator]
    @property
    def all_cors_origins(self) -> list[str]:
        return [str(origin).rstrip("/") for origin in self.BACKEND_CORS_ORIGINS] + [
            self.FRONTEND_HOST
        ]

    PROJECT_NAME: str
    SENTRY_DSN: HttpUrl | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def SQLALCHEMY_DATABASE_URI(self) -> str:
        db = self.database

        if db.url:
            return db.url

        if self.ENVIRONMENT == "local" and not (db.postgres_server or db.postgres_user):
            return f"sqlite:///{BACKEND_DIR / 'process_mining.sqlite3'}"

        if not db.postgres_server or not db.postgres_user:
            raise ValueError(
                "Set DATABASE__URL or both DATABASE__POSTGRES_SERVER "
                "and DATABASE__POSTGRES_USER."
            )

        return str(
            MultiHostUrl.build(
                scheme="postgresql+psycopg",
                username=db.postgres_user,
                password=db.postgres_password,
                host=db.postgres_server,
                port=db.postgres_port,
                path=db.postgres_db,
            )
        )

    @model_validator(mode="after")
    def _set_default_emails_from(self) -> Self:
        if not self.mail.emails_from_name:
            self.mail.emails_from_name = self.PROJECT_NAME
        return self

    @computed_field  # type: ignore[prop-decorator]
    @property
    def emails_enabled(self) -> bool:
        return self.mail.enabled

    FIRST_SUPERUSER: EmailStr
    FIRST_SUPERUSER_PASSWORD: str

    def _check_default_secret(self, var_name: str, value: str | None) -> None:
        if value == "changethis":
            message = (
                f'The value of {var_name} is "changethis", '
                "for security, please change it, at least for deployments."
            )
            if self.ENVIRONMENT == "local":
                warnings.warn(message, stacklevel=1)
            else:
                raise ValueError(message)

    @model_validator(mode="after")
    def _enforce_non_default_secrets(self) -> Self:
        self._check_default_secret("SECRET_KEY", self.SECRET_KEY)
        self._check_default_secret(
            "DATABASE__POSTGRES_PASSWORD", self.database.postgres_password
        )
        self._check_default_secret(
            "FIRST_SUPERUSER_PASSWORD", self.FIRST_SUPERUSER_PASSWORD
        )

        return self


settings = Settings()  # type: ignore
