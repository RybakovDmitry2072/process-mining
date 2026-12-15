import httpx
import pytest

from app.core.config import settings

API = f"{settings.API_V1_STR}/data-models"

pytestmark = pytest.mark.anyio


async def test_table_changes_are_atomic_and_keep_column_ids(
    client: httpx.AsyncClient, normal_user_token_headers: dict[str, str]
) -> None:
    headers = normal_user_token_headers
    created = await client.post(API, headers=headers, json={"name": "Заявки"})
    assert created.status_code == 201
    model_url = f"{API}/{created.json()['id']}"

    column = {
        "name": "request_id",
        "data_type": "string",
        "nullable": False,
        "is_key": True,
    }
    value = {
        "name": "channel",
        "data_type": "string",
        "nullable": True,
        "is_key": False,
    }
    table_response = await client.post(
        f"{model_url}/tables",
        headers=headers,
        json={"name": "Заявки", "columns": [column, value]},
    )
    assert table_response.status_code == 201
    table = table_response.json()
    table_url = f"{model_url}/tables/{table['id']}"
    first, second = table["columns"]

    invalid = await client.put(
        table_url,
        headers=headers,
        json={
            "name": "Изменённая таблица",
            "revision": table["revision"],
            "columns": [first, {**second, "name": "REQUEST_ID"}],
        },
    )
    assert invalid.status_code == 422
    original = await client.get(model_url, headers=headers)
    assert original.json()["tables"] == [table]

    update = {
        "name": "Заявки",
        "revision": table["revision"],
        "columns": [{**second, "name": "source"}, first],
    }
    saved = await client.put(table_url, headers=headers, json=update)
    assert saved.status_code == 200
    assert saved.json()["columns"] == update["columns"]
    assert saved.json()["revision"] == table["revision"] + 1
    stale = await client.put(table_url, headers=headers, json=update)
    assert stale.status_code == 409


async def test_models_and_their_tables_are_private(
    client: httpx.AsyncClient,
    superuser_token_headers: dict[str, str],
    normal_user_token_headers: dict[str, str],
) -> None:
    created = await client.post(
        API, headers=superuser_token_headers, json={"name": "Закрытая модель"}
    )
    assert created.status_code == 201
    model = created.json()
    headers = normal_user_token_headers
    listing = await client.get(API, headers=headers)
    assert model not in listing.json()

    model_url = f"{API}/{model['id']}"
    assert (await client.get(model_url, headers=headers)).status_code == 404
    assert (await client.delete(model_url, headers=headers)).status_code == 404
    add_table = await client.post(
        f"{model_url}/tables",
        headers=headers,
        json={
            "name": "Чужая таблица",
            "columns": [
                {"name": "id", "data_type": "string", "nullable": False, "is_key": True}
            ],
        },
    )
    assert add_table.status_code == 404
