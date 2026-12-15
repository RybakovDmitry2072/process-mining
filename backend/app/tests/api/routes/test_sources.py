from contextlib import contextmanager
from uuid import UUID

import httpx
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import create_engine
from sqlmodel import select

from app.api.schemas.sources import PreviewRequest
from app.core.config import settings
from app.models import SourceConnection
from app.services.sources.credentials import decrypt_password
from app.services.sources.drivers import DRIVERS, DatabaseDriver, preview_sql
from app.services.sources.errors import InvalidSource

pytestmark = pytest.mark.anyio
API = f"{settings.API_V1_STR}/sources"


@pytest.fixture
def encryption_key(monkeypatch):
    monkeypatch.setattr(
        settings, "SOURCE_ENCRYPTION_KEY", Fernet.generate_key().decode()
    )


@pytest.mark.usefixtures("encryption_key")
async def test_connection_credentials_and_access(
    client: httpx.AsyncClient,
    db,
    normal_user_token_headers,
    superuser_token_headers,
):
    body = {
        "name": "Заказы",
        "kind": "postgresql",
        "host": "localhost",
        "port": 5432,
        "database": "orders",
        "username": "reader",
        "password": "top-secret",
    }
    created = await client.post(API, headers=normal_user_token_headers, json=body)
    assert created.status_code == 201
    details = created.json()
    assert details["has_password"]
    assert "password" not in details and "encrypted_password" not in details
    record = (
        await db.exec(
            select(SourceConnection).where(SourceConnection.id == UUID(details["id"]))
        )
    ).one()
    assert record.encrypted_password != body["password"]
    assert decrypt_password(record.encrypted_password) == body["password"]
    url = f"{API}/{details['id']}"

    other = await client.get(API, headers=superuser_token_headers)
    assert details["id"] not in [item["id"] for item in other.json()]
    for endpoint in ("/check", "/preview"):
        response = await client.post(
            url + endpoint,
            headers=superuser_token_headers,
            json={"mode": "query", "query": "SELECT 1"},
        )
        assert response.status_code == 404

    password = record.encrypted_password
    body.pop("password")
    body["name"] = "Новые заказы"
    updated = await client.put(url, headers=normal_user_token_headers, json=body)
    assert updated.status_code == 200
    await db.refresh(record)
    assert record.encrypted_password == password
    body["password"] = "replacement"
    assert (
        await client.put(url, headers=normal_user_token_headers, json=body)
    ).status_code == 200
    await db.refresh(record)
    assert decrypt_password(record.encrypted_password) == "replacement"
    assert (
        await client.delete(url, headers=superuser_token_headers)
    ).status_code == 404
    assert (
        await client.delete(url, headers=normal_user_token_headers)
    ).status_code == 204


@pytest.mark.usefixtures("encryption_key")
async def test_preview_reads_bounded_results_and_schema(
    client,
    normal_user_token_headers,
    monkeypatch,
    tmp_path,
):
    engine = create_engine(f"sqlite:///{tmp_path / 'source.db'}")
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE orders (id INTEGER PRIMARY KEY, title TEXT)"
        )
        connection.exec_driver_sql(
            "INSERT INTO orders VALUES (?, ?)", [(i, f"Заказ {i}") for i in range(60)]
        )
        connection.exec_driver_sql("CREATE VIEW orders_view AS SELECT * FROM orders")

    @contextmanager
    def connect(_self, _source):
        with engine.connect() as connection:
            yield connection

    monkeypatch.setattr(DatabaseDriver, "connect", connect)
    monkeypatch.setitem(DRIVERS, "postgresql", DatabaseDriver("sqlite", "sqlite"))
    headers = normal_user_token_headers
    created = await client.post(
        API,
        headers=headers,
        json={
            "name": "Тест",
            "kind": "postgresql",
            "host": "local",
            "port": 5432,
            "database": "test",
            "username": "reader",
            "password": "secret",
        },
    )
    url = f"{API}/{created.json()['id']}"
    try:
        assert (await client.post(url + "/check", headers=headers)).status_code == 200
        tables = await client.get(url + "/tables", headers=headers)
        assert tables.json() == [
            {"name": "orders", "kind": "table"},
            {"name": "orders_view", "kind": "view"},
        ]
        for body in [
            {"mode": "table", "table_name": "orders"},
            {"mode": "query", "query": "SELECT * FROM orders"},
        ]:
            response = await client.post(url + "/preview", headers=headers, json=body)
            assert response.status_code == 200, response.text
            result = response.json()
            assert len(result["rows"]) == 50 and result["truncated"]
            assert [column["name"] for column in result["columns"]] == ["id", "title"]
        response = await client.post(
            url + "/preview",
            headers=headers,
            json={
                "mode": "query",
                "query": "SELECT * FROM orders LIMIT 2",
            },
        )
        assert len(response.json()["rows"]) == 2 and not response.json()["truncated"]
    finally:
        engine.dispose()


@pytest.mark.parametrize("kind", list(DRIVERS))
def test_preview_rejects_writes_and_multiple_statements(kind):
    driver = DRIVERS[kind]
    for query in (
        "DELETE FROM orders",
        "SELECT 1; SELECT 2",
        "SELECT * INTO copied FROM orders",
    ):
        with pytest.raises(InvalidSource):
            preview_sql(
                PreviewRequest(mode="query", query=query), driver.parser_dialect
            )


def test_preview_rejects_write_in_cte():
    with pytest.raises(InvalidSource):
        preview_sql(
            PreviewRequest(
                mode="query",
                query="WITH deleted AS (DELETE FROM orders RETURNING *) SELECT * FROM deleted",
            ),
            "postgres",
        )


async def test_missing_encryption_key_has_controlled_error(
    client,
    normal_user_token_headers,
    monkeypatch,
):
    monkeypatch.setattr(settings, "SOURCE_ENCRYPTION_KEY", "")
    response = await client.post(
        API,
        headers=normal_user_token_headers,
        json={
            "name": "Проверка ключа",
            "kind": "postgresql",
            "host": "localhost",
            "port": 5432,
            "database": "test",
            "username": "reader",
            "password": "secret",
        },
    )
    assert response.status_code == 503
    assert "secret" not in response.text


@pytest.mark.usefixtures("encryption_key")
@pytest.mark.parametrize("kind", list(DRIVERS))
def test_driver_initializes_with_encoded_credentials(kind):
    from sqlalchemy import create_engine
    from sqlalchemy.pool import NullPool

    from app.services.sources.credentials import encrypt_password

    source = SourceConnection(
        owner_id=UUID(int=1),
        name="Driver test",
        kind=kind,
        host="localhost",
        port=1234,
        database="test",
        username="reader",
        encrypted_password=encrypt_password("p@ss:/word"),
    )
    url, options = DRIVERS[kind].connection_options(source)
    assert url.password == "p@ss:/word"
    engine = create_engine(
        url, connect_args=options, poolclass=NullPool, hide_parameters=True
    )
    engine.dispose()
