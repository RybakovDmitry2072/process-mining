from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import Engine
from sqlmodel import Session, SQLModel, create_engine

from app.api.deps import get_db
from app.core.config import settings
from app.core.db import init_db
from app.main import app
from app.tests.utils.user import authentication_token_from_email
from app.tests.utils.utils import get_superuser_token_headers


@pytest.fixture(scope="session")
def test_engine(
    tmp_path_factory: pytest.TempPathFactory,
) -> Generator[Engine, None, None]:
    path = tmp_path_factory.mktemp("db") / "tests.sqlite3"
    engine = create_engine(
        f"sqlite:///{path}", connect_args={"check_same_thread": False}
    )
    try:
        SQLModel.metadata.create_all(engine)
        with Session(engine) as session:
            init_db(session)
        yield engine
    finally:
        engine.dispose()


@pytest.fixture(scope="session")
def db(test_engine: Engine) -> Generator[Session, None, None]:
    with Session(test_engine) as session:
        yield session


@pytest.fixture(scope="module")
def client(test_engine: Engine) -> Generator[TestClient, None, None]:
    def test_db() -> Generator[Session, None, None]:
        with Session(test_engine) as session:
            yield session

    with pytest.MonkeyPatch.context() as monkeypatch:
        monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
        with TestClient(app) as client:
            yield client


@pytest.fixture(scope="module")
def superuser_token_headers(client: TestClient) -> dict[str, str]:
    return get_superuser_token_headers(client)


@pytest.fixture(scope="module")
def normal_user_token_headers(client: TestClient, db: Session) -> dict[str, str]:
    return authentication_token_from_email(
        client=client, email=settings.mail.email_test_user, db=db
    )
