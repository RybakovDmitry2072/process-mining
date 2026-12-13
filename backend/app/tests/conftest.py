import os
from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.schema import CreateSchema, DropSchema
from sqlmodel import SQLModel, create_engine
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.deps import get_db
from app.core.config import settings
from app.core.db import create_database_engine, init_db
from app.main import app
from app.tests.utils.user import authentication_token_from_email
from app.tests.utils.utils import get_superuser_token_headers


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


@contextmanager
def isolated_database_url(sqlite_url: str) -> Iterator[str]:
    postgres_url = os.environ.get("PM_TEST_POSTGRES_URL")
    if postgres_url is None:
        yield sqlite_url
        return

    url = make_url(postgres_url).set(drivername="postgresql+psycopg")
    schema = f"pm_test_{uuid4().hex}"
    engine = create_engine(url)
    try:
        with engine.begin() as connection:
            connection.execute(CreateSchema(schema))
        try:
            options = f"{url.query.get('options', '')} -c search_path={schema}".strip()
            yield url.update_query_dict({"options": options}).render_as_string(
                hide_password=False
            )
        finally:
            with engine.begin() as connection:
                connection.execute(DropSchema(schema, cascade=True))
    finally:
        engine.dispose()


@pytest.fixture(scope="session")
async def test_engine(
    tmp_path_factory: pytest.TempPathFactory,
) -> AsyncIterator[AsyncEngine]:
    path = tmp_path_factory.mktemp("db") / "tests.sqlite3"
    with isolated_database_url(f"sqlite:///{path}") as url:
        engine = create_database_engine(url)
        try:
            async with engine.begin() as connection:
                await connection.run_sync(SQLModel.metadata.create_all)
            async with AsyncSession(engine) as session:
                await init_db(session)
            yield engine
        finally:
            await engine.dispose()


@pytest.fixture
async def db(test_engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    async with AsyncSession(test_engine, expire_on_commit=False) as session:
        yield session


@pytest.fixture(scope="module")
async def client(test_engine: AsyncEngine) -> AsyncIterator[AsyncClient]:
    async def test_db() -> AsyncIterator[AsyncSession]:
        async with AsyncSession(test_engine, expire_on_commit=False) as session:
            yield session

    with pytest.MonkeyPatch.context() as monkeypatch:
        monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            yield client


@pytest.fixture(scope="module")
async def superuser_token_headers(client: AsyncClient) -> dict[str, str]:
    return await get_superuser_token_headers(client)


@pytest.fixture(scope="module")
async def normal_user_token_headers(
    client: AsyncClient, test_engine: AsyncEngine
) -> dict[str, str]:
    async with AsyncSession(test_engine, expire_on_commit=False) as session:
        return await authentication_token_from_email(
            client=client, email=settings.mail.email_test_user, db=session
        )
