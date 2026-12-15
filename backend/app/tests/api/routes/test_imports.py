import json
import os
import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime
from io import BytesIO
from pathlib import Path
from threading import Barrier
from threading import Event as ThreadEvent
from uuid import UUID, uuid4

import anyio
import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook
from sqlmodel import Session, SQLModel, create_engine, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.api.deps import get_db
from app.core.config import settings
from app.core.db import create_database_engine
from app.main import app
from app.models import Case, Event, EventLog, ImportDraft
from app.services.analysis import event_logs
from app.services.imports import commit as import_commit
from app.services.imports import jobs as import_jobs
from app.tests.conftest import isolated_database_url

API = settings.API_V1_STR
CSV = ("case_id,activity,occurred_at\n001,Создана,2026-12-11T10:00:00Z\n").encode()
EMAIL = "import-test@example.com"
PASSWORD = "local-test-password"
RICH_CSV = (
    b"Order,Event,Action,Start,End,Step,Region,Channel,Bank,Result\n"
    b"001,E001,Created,11.12.2026 10:00:00,,1,Moscow,Web,,\n"
    b"001,E003,Payment,11.12.2026 10:04:00,11.12.2026 10:04:20,3,Moscow,Web,Bank B,OK\n"
    b"001,E002,Payment,11.12.2026 10:04:00,11.12.2026 10:04:08,2,Moscow,Web,Bank A,Declined\n"
    b"001,E004,Confirmed,11.12.2026 10:05:00,,4,Moscow,Web,,\n"
    b"002,E005,Created,11.12.2026 11:00:00,,1,Kazan,App,,\n"
    b"002,E006,Cancelled,11.12.2026 11:02:00,,2,,App,,\n"
)
RICH_MAPPING = {
    "case_id": 0,
    "source_event_id": 1,
    "activity": 2,
    "started_at": 3,
    "ended_at": 4,
    "sort_order": 5,
    "case_attributes": [6, 7],
    "event_attributes": [8, 9],
}
BASIC_REQUEST = {
    "source": {},
    "mapping": {"case_id": 0, "activity": 1, "occurred_at": 2},
    "timezone": "UTC",
}


@pytest.fixture
def api(tmp_path, monkeypatch):
    with isolated_database_url(f"sqlite:///{tmp_path / 'api.sqlite3'}") as url:
        engine = create_engine(url)
        async_engine = create_database_engine(url)

        async def test_db():
            async with AsyncSession(async_engine, expire_on_commit=False) as session:
                yield session

        monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
        try:
            SQLModel.metadata.create_all(engine)
            with TestClient(app) as client:
                try:
                    yield client, engine
                finally:
                    client.portal.call(async_engine.dispose)
        finally:
            engine.dispose()


@pytest.fixture
def auth(api):
    client, _ = api
    user = client.post(
        f"{API}/users/signup",
        json={"email": EMAIL, "password": PASSWORD},
    )
    assert user.status_code in {200, 201}, user.text

    login = client.post(
        f"{API}/login/access-token",
        data={"username": EMAIL, "password": PASSWORD},
    )
    assert login.status_code == 200, login.text
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    return headers, user.json()["id"]


def test_login_and_profile(api, auth):
    client, _ = api
    headers, user_id = auth

    response = client.get(f"{API}/users/me", headers=headers)

    assert response.status_code == 200, response.text
    assert response.json()["id"] == user_id
    assert response.json()["email"] == EMAIL


def test_upload_stores_original_csv_and_owner(api, auth):
    client, engine = api
    headers, user_id = auth

    response = client.post(
        f"{API}/imports",
        headers=headers,
        files={"file": ("sample.csv", CSV, "text/csv")},
    )

    assert response.status_code == 201, response.text
    data = response.json()
    assert data == {
        "import_id": data["import_id"],
        "file_name": "sample.csv",
        "format": "csv",
        "sheet_names": [],
    }

    with Session(engine) as db:
        draft = db.get(ImportDraft, UUID(data["import_id"]))
        assert draft is not None
        assert draft.owner_id == UUID(user_id)
        assert draft.file_name == "sample.csv"
        assert draft.format == "csv"
        assert draft.content == CSV


def test_upload_requires_authentication(api):
    client, engine = api

    response = client.post(f"{API}/imports", files={"file": ("sample.csv", CSV)})

    assert response.status_code == 401
    with Session(engine) as db:
        assert db.exec(select(ImportDraft)).first() is None


@pytest.mark.parametrize(
    ("name", "content", "limit", "status", "code"),
    [
        ("sample.xls", CSV, 1000, 415, "unsupported_file_format"),
        ("broken.xlsx", CSV, 1000, 422, "invalid_file"),
        ("empty.csv", b"", 1000, 422, "invalid_file"),
        ("blank.csv", b" \n\t", 1000, 422, "invalid_file"),
        ("large.csv", b"x" * 65, 64, 413, "file_too_large"),
    ],
    ids=[
        "unsupported-extension",
        "broken-xlsx",
        "empty-file",
        "blank-file",
        "oversize-file",
    ],
)
def test_invalid_upload_creates_no_draft(
    api, auth, monkeypatch, name, content, limit, status, code
):
    client, engine = api
    headers, _ = auth
    monkeypatch.setattr(settings, "MAX_FILE_SIZE", limit)

    response = client.post(
        f"{API}/imports", headers=headers, files={"file": (name, content)}
    )

    assert response.status_code == status, response.text
    assert response.json()["code"] == code
    with Session(engine) as db:
        assert db.exec(select(ImportDraft)).first() is None


def test_migration_creates_schema_on_empty_database(tmp_path):
    file = tmp_path / "migration.sqlite3"
    backend = Path(__file__).resolve().parents[4]
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=backend,
        env={**os.environ, "DATABASE__URL": f"sqlite:///{file}"},
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stderr

    with closing(sqlite3.connect(file)) as db:
        tables = {
            row[0]
            for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        assert {
            "users",
            "import_drafts",
            "event_logs",
            "cases",
            "events",
            "log_statistics_boards",
            "alembic_version",
        } <= tables
        keys = db.execute("PRAGMA foreign_key_list(import_drafts)").fetchall()
        assert any(row[2:5] == ("users", "owner_id", "id") for row in keys)
        keys = db.execute("PRAGMA foreign_key_list(events)").fetchall()
        assert any(row[2:5] == ("cases", "case_ref", "id") for row in keys)
        keys = db.execute("PRAGMA foreign_key_list(log_statistics_boards)").fetchall()
        assert any(
            row[2:5] == ("event_logs", "log_id", "id") and row[6] == "CASCADE"
            for row in keys
        )


def upload_csv(client, headers, content):
    response = client.post(
        f"{API}/imports", headers=headers, files={"file": ("sample.csv", content)}
    )
    assert response.status_code == 201, response.text
    return f"{API}/imports/{response.json()['import_id']}"


def workbook_bytes(sheets):
    workbook = Workbook()
    workbook.remove(workbook.active)
    for name, rows in sheets.items():
        sheet = workbook.create_sheet(name)
        for row in rows:
            sheet.append(row)
    with BytesIO() as stream:
        workbook.save(stream)
        return stream.getvalue()


def test_xlsx_selected_sheet_matches_csv_analysis(api, auth):
    client, _ = api
    headers, _ = auth
    columns = ("Case", "Activity", "Time", "Step", "VIP")
    content = workbook_bytes(
        {
            "Архив": [columns, ("999", "Archived", datetime(2026, 12, 9), 1, False)],
            "Заявки": [
                columns,
                ("001", "Created", datetime(2026, 12, 11, 10), 1, True),
                (None,) * len(columns),
                ("001", "Checked", "11.12.2026 10:30", 2, True),
            ],
        }
    )
    upload = client.post(
        f"{API}/imports", headers=headers, files={"file": ("requests.XLSX", content)}
    )
    assert upload.status_code == 201, upload.text
    assert upload.json()["format"] == "xlsx"
    assert upload.json()["sheet_names"] == ["Архив", "Заявки"]
    path = f"{API}/imports/{upload.json()['import_id']}"
    body = {
        "source": {"sheet_name": "Заявки"},
        "timezone": "Europe/Moscow",
        "mapping": {
            **BASIC_REQUEST["mapping"],
            "sort_order": 3,
            "case_attributes": [4],
        },
        "column_types": {
            "2": {"data_type": "datetime", "datetime_format": "%d.%m.%Y %H:%M"},
            "4": {"data_type": "boolean"},
        },
    }
    preview = client.post(f"{path}/preview", headers=headers, json=body)
    assert preview.status_code == 200, preview.text
    rows = preview.json()["rows"]
    assert [row["row"] for row in rows] == [2, 4]
    assert [row["event"]["occurred_at"] for row in rows] == [
        "2026-12-11T07:00:00Z",
        "2026-12-11T07:30:00Z",
    ]
    assert rows[0]["event"]["case_id"] == "001"
    assert rows[1]["event"]["sort_order"] == 2
    assert rows[0]["case_attributes"] == {"VIP": True}

    archived = client.post(
        f"{path}/preview",
        headers=headers,
        json={**body, "source": {"sheet_name": "Архив"}},
    )
    assert archived.status_code == 200, archived.text
    assert archived.json()["rows"][0]["event"]["case_id"] == "999"

    committed = client.post(f"{path}/commit", headers=headers, json=body)
    assert committed.status_code == 201, committed.text
    assert committed.json()["event_count"] == 2
    assert committed.json()["case_count"] == 1
    repeated = client.post(f"{path}/commit", headers=headers, json=body)
    assert repeated.status_code == 200, repeated.text
    assert repeated.json() == committed.json()
    changed = client.post(
        f"{path}/commit",
        headers=headers,
        json={**body, "source": {"sheet_name": "Архив"}},
    )
    assert changed.status_code == 409, changed.text

    csv_path = upload_csv(
        client,
        headers,
        b"Case,Activity,Time,Step,VIP\n"
        b"001,Created,11.12.2026 10:00,1,true\n"
        b"001,Checked,11.12.2026 10:30,2,true\n",
    )
    csv_log = client.post(
        f"{csv_path}/commit", headers=headers, json={**body, "source": {}}
    )
    assert csv_log.status_code == 201, csv_log.text
    xlsx_id = committed.json()["log_id"]
    csv_id = csv_log.json()["log_id"]
    xlsx_graph = client.post(f"{API}/logs/{xlsx_id}/analysis", headers=headers)
    csv_graph = client.post(f"{API}/logs/{csv_id}/analysis", headers=headers)
    assert xlsx_graph.status_code == csv_graph.status_code == 200
    assert xlsx_graph.json() == csv_graph.json()

    listing = client.get(f"{API}/logs", headers=headers)
    assert listing.status_code == 200, listing.text
    assert {item["log_id"]: item["sheet_name"] for item in listing.json()["items"]} == {
        xlsx_id: "Заявки",
        csv_id: None,
    }


def test_xlsx_validation_keeps_row_numbers_and_rejects_partial_import(api, auth):
    client, engine = api
    headers, _ = auth
    columns = ("Case", "Activity", "Time")
    content = workbook_bytes(
        {
            "Данные": [
                columns,
                *[(str(i), "Created", datetime(2026, 12, 11)) for i in range(20)],
                (None, None, None),
                ("broken", "Created", "invalid date"),
            ],
            "Пустой": [columns],
        }
    )
    upload = client.post(
        f"{API}/imports", headers=headers, files={"file": ("requests.xlsx", content)}
    )
    assert upload.status_code == 201, upload.text
    path = f"{API}/imports/{upload.json()['import_id']}"

    for source in ({}, {"sheet_name": "Отсутствует"}, {"delimiter": ";"}):
        for action in ("preview", "commit"):
            response = client.post(
                f"{path}/{action}",
                headers=headers,
                json={**BASIC_REQUEST, "source": source},
            )
            assert response.status_code == 422, response.text
            assert response.json()["code"] == "invalid_source"

    empty = client.post(
        f"{path}/commit",
        headers=headers,
        json={**BASIC_REQUEST, "source": {"sheet_name": "Пустой"}},
    )
    assert empty.status_code == 422, empty.text
    assert empty.json()["code"] == "empty_log"

    body = {**BASIC_REQUEST, "source": {"sheet_name": "Данные"}}
    preview = client.post(f"{path}/preview", headers=headers, json=body)
    assert preview.status_code == 200, preview.text
    assert len(preview.json()["rows"]) == 20
    assert all(not row["errors"] for row in preview.json()["rows"])

    rejected = client.post(f"{path}/commit", headers=headers, json=body)
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()["code"] == "invalid_event_rows"
    assert rejected.json()["errors"][0]["row"] == 23
    assert rejected.json()["errors"][0]["column_index"] == 2
    with Session(engine) as session:
        assert session.exec(select(EventLog)).first() is None
        assert session.exec(select(Case)).first() is None
        assert session.exec(select(Event)).first() is None


@pytest.fixture
def log_url(api, auth):
    client, _ = api
    headers, _ = auth
    content = (
        b"case_id,activity,occurred_at,step\n"
        b"001,Created,2026-12-10T22:00:00Z,1\n"
        b"001,Paid,2026-12-10T22:10:00Z,3\n"
        b"001,Checked,2026-12-10T22:10:00Z,2\n"
        b"002,Created,2026-12-10T20:00:00Z,1\n"
        b"002,Cancelled,2026-12-10T20:30:00Z,2\n"
    )
    draft_url = upload_csv(client, headers, content)
    committed = client.post(
        f"{draft_url}/commit",
        headers=headers,
        json={
            "source": {},
            "mapping": {**BASIC_REQUEST["mapping"], "sort_order": 3},
            "timezone": "Europe/Moscow",
        },
    )
    assert committed.status_code == 201, committed.text
    return f"{API}/logs/{committed.json()['log_id']}"


@pytest.fixture
def analysis_url(log_url):
    return f"{log_url}/analysis"


def test_variant_search_filters_and_paginates_with_fixed_share_denominator(api, auth):
    client, _ = api
    headers, _ = auth
    records = ["case_id,activity,occurred_at"]
    for action, durations in {
        "B": [10, 20, 30, 40],
        "C": [10, 30],
        "D": [60],
        "E": [60],
    }.items():
        for index, minutes in enumerate(durations):
            case_id = f"{action}-{index}"
            records.extend(
                (
                    f"{case_id},A,2026-12-11T08:00:00Z",
                    f"{case_id},{action},2026-12-11T{8 + minutes // 60:02}:{minutes % 60:02}:00Z",
                )
            )
    records.extend(("old,A,2026-12-10T08:00:00Z", "old,Z,2026-12-10T09:00:00Z"))
    draft = upload_csv(client, headers, "\n".join(records).encode())
    committed = client.post(f"{draft}/commit", headers=headers, json=BASIC_REQUEST)
    assert committed.status_code == 201, committed.text
    url = f"{API}/logs/{committed.json()['log_id']}"
    filters = {"date_from": "2026-12-11"}

    full = client.post(f"{url}/analysis", headers=headers, json={"filters": filters})
    assert full.status_code == 200, full.text
    all_variants = full.json()["variants"]
    default = client.post(
        f"{url}/variants/search", headers=headers, json={"filters": filters}
    )
    assert default.status_code == 200, default.text
    assert default.json()["items"] == all_variants
    assert default.json()["summary"] == {"case_count": 8, "variant_count": 4}

    criteria = {
        "filters": filters,
        "variant_filters": {"max_case_share": 0.25, "max_case_count": 2},
        "sort_by": "median_observed_duration_seconds",
        "sort_order": "asc",
        "page_size": 1,
    }
    expected = [item for item in all_variants if item["activities"][-1] == "C"]
    expected += sorted(
        (item for item in all_variants if item["activities"][-1] in {"D", "E"}),
        key=lambda item: item["variant_id"],
    )
    for page in range(1, 5):
        response = client.post(
            f"{url}/variants/search", headers=headers, json={**criteria, "page": page}
        )
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["summary"] == {"case_count": 8, "variant_count": 4}
        assert (data["total"], data["page"], data["page_size"]) == (3, page, 1)
        assert data["items"] == expected[page - 1 : page]
    assert [item["case_share"] for item in expected] == [0.25, 0.125, 0.125]

    exact = client.post(
        f"{url}/variants/search",
        headers=headers,
        json={
            "filters": filters,
            "variant_filters": {
                "min_case_count": 1,
                "min_case_share": 0.125,
                "min_median_duration_seconds": 3600,
                "max_median_duration_seconds": 3600,
            },
        },
    )
    assert exact.status_code == 200, exact.text
    assert exact.json()["items"] == expected[1:]

    empty = client.post(
        f"{url}/variants/search",
        headers=headers,
        json={"filters": {"activity": "absent"}},
    )
    assert empty.status_code == 200, empty.text
    assert empty.json() == {
        "summary": {"case_count": 0, "variant_count": 0},
        "items": [],
        "page": 1,
        "page_size": 20,
        "total": 0,
    }


def test_variant_search_rejects_invalid_requests(api, auth, log_url):
    client, _ = api
    headers, _ = auth
    for body in (
        {"variant_filters": {"min_case_count": 2, "max_case_count": 1}},
        {"variant_filters": {"max_case_share": 1.01}},
        {"variant_filters": {"min_case_share": 0.5, "max_case_share": 0.2}},
        {
            "variant_filters": {
                "min_median_duration_seconds": 10,
                "max_median_duration_seconds": 5,
            }
        },
        {"variant_filters": {"min_case_count": True}},
        {"variant_filters": {"typo": 5}},
        {"sort_by": "case_share"},
        {"sort_order": "newest"},
        {"page": 0},
        {"page_size": 101},
    ):
        response = client.post(f"{log_url}/variants/search", headers=headers, json=body)
        assert response.status_code == 422, (body, response.text)
        assert response.json()["code"] == "invalid_request"


def test_analysis_can_omit_variants_without_changing_selected_graph(api, auth, log_url):
    client, _ = api
    headers, _ = auth
    listed = client.post(f"{log_url}/variants/search", headers=headers)
    assert listed.status_code == 200, listed.text
    variant_id = listed.json()["items"][0]["variant_id"]
    selection = {"filters": {"variant_ids": [variant_id]}}

    full = client.post(f"{log_url}/analysis", headers=headers, json=selection)
    compact = client.post(
        f"{log_url}/analysis",
        headers=headers,
        json={**selection, "include_variants": False},
    )
    assert compact.status_code == full.status_code == 200
    data = full.json()
    assert [variant["variant_id"] for variant in data.pop("variants")] == [variant_id]
    assert compact.json() == data
    assert compact.json()["summary"]["variant_count"] == 1

    for endpoint, body in (
        ("analysis", {"include_variants": "false"}),
        ("cases/search", {"include_variants": False}),
    ):
        invalid = client.post(f"{log_url}/{endpoint}", headers=headers, json=body)
        assert invalid.status_code == 422


def test_selected_variants_share_a_graph_and_case_selection(api, auth):
    client, _ = api
    headers, _ = auth
    routes = {
        "case-a": ("A", "B", "A", "B", "C"),
        "case-b": ("A", "B", "D"),
        "case-c": ("A", "E"),
    }
    records = ["case_id,activity,occurred_at"]
    for day, (case_id, activities) in enumerate(routes.items(), start=10):
        records.extend(
            f"{case_id},{activity},2026-12-{day}T08:{step:02}:00Z"
            for step, activity in enumerate(activities)
        )
    draft = upload_csv(client, headers, "\n".join(records).encode())
    committed = client.post(f"{draft}/commit", headers=headers, json=BASIC_REQUEST)
    assert committed.status_code == 201, committed.text
    log_url = f"{API}/logs/{committed.json()['log_id']}"

    full = client.post(f"{log_url}/analysis", headers=headers, json={})
    assert full.status_code == 200, full.text
    variants = {
        tuple(variant["activities"]): variant["variant_id"]
        for variant in full.json()["variants"]
    }
    first_id = variants[routes["case-a"]]
    second_id = variants[routes["case-b"]]
    choice = {"variant_ids": [first_id, second_id, first_id, "unknown"]}
    filtered = client.post(
        f"{log_url}/analysis", headers=headers, json={"filters": choice}
    )
    assert filtered.status_code == 200, filtered.text
    data = filtered.json()
    assert data["summary"] == {"case_count": 2, "event_count": 8, "variant_count": 2}
    graph = data["graph"]
    nodes = {node["label"]: node for node in graph["nodes"]}
    labels = {node["id"]: node["label"] for node in graph["nodes"]}
    edges = {
        (labels[edge["source"]], labels[edge["target"]]): edge
        for edge in graph["edges"]
    }
    assert set(nodes) == {"A", "B", "C", "D"}
    assert set(edges) == {("A", "B"), ("B", "A"), ("B", "C"), ("B", "D")}
    assert (
        nodes["A"]["variant_ids"]
        == nodes["B"]["variant_ids"]
        == sorted([first_id, second_id])
    )
    assert nodes["C"]["variant_ids"] == edges[("B", "C")]["variant_ids"] == [first_id]
    assert nodes["D"]["variant_ids"] == edges[("B", "D")]["variant_ids"] == [second_id]
    assert edges[("B", "A")]["variant_ids"] == [first_id]
    assert edges[("A", "B")]["variant_ids"] == sorted([first_id, second_id])
    assert edges[("A", "B")]["occurrence_count"] == 3
    assert edges[("A", "B")]["case_count"] == 2

    search = client.post(
        f"{log_url}/cases/search", headers=headers, json={"filters": choice}
    )
    assert search.status_code == 200, search.text
    assert [
        (item["case_id"], item["variant_id"]) for item in search.json()["items"]
    ] == [("case-a", first_id), ("case-b", second_id)]
    narrowed = {**choice, "date_from": "2026-12-11"}
    period = client.post(
        f"{log_url}/analysis", headers=headers, json={"filters": narrowed}
    )
    cases = client.post(
        f"{log_url}/cases/search", headers=headers, json={"filters": narrowed}
    )
    assert period.status_code == cases.status_code == 200
    assert period.json()["summary"] == {
        "case_count": 1,
        "event_count": 3,
        "variant_count": 1,
    }
    assert [item["case_id"] for item in cases.json()["items"]] == ["case-b"]
    for element in period.json()["graph"]["nodes"] + period.json()["graph"]["edges"]:
        assert element["variant_ids"] == [second_id]


def test_variant_selection_contract(api, auth, log_url):
    client, _ = api
    headers, _ = auth
    full = client.post(f"{log_url}/analysis", headers=headers, json={})
    assert full.status_code == 200, full.text
    data = full.json()
    variant_id = data["variants"][0]["variant_id"]
    assert all(
        "variant_ids" not in item
        for item in data["graph"]["nodes"] + data["graph"]["edges"]
    )

    for endpoint in ("analysis", "cases/search"):
        url = f"{log_url}/{endpoint}"
        for filters in (
            {"variant_id": variant_id, "variant_ids": []},
            {"variant_ids": [" "]},
            {"variant_ids": variant_id},
        ):
            error = client.post(url, headers=headers, json={"filters": filters})
            assert error.status_code == 422, error.text
            assert error.json()["code"] == "invalid_request"

        legacy = client.post(
            url, headers=headers, json={"filters": {"variant_id": variant_id}}
        )
        assert legacy.status_code == 200, legacy.text
        empty = client.post(url, headers=headers, json={"filters": {"variant_ids": []}})
        unknown = client.post(
            url, headers=headers, json={"filters": {"variant_ids": ["unknown"]}}
        )
        assert empty.status_code == unknown.status_code == 200
        assert empty.json() == unknown.json()

        if endpoint == "analysis":
            assert [variant["variant_id"] for variant in legacy.json()["variants"]] == [
                variant_id
            ]
            assert empty.json() == {
                "summary": {"case_count": 0, "event_count": 0, "variant_count": 0},
                "graph": {
                    "total_node_count": 0,
                    "total_edge_count": 0,
                    "nodes": [],
                    "edges": [],
                },
                "variants": [],
            }
        else:
            assert [item["variant_id"] for item in legacy.json()["items"]] == [
                variant_id
            ]
            assert empty.json() == {"items": [], "page": 1, "page_size": 20, "total": 0}


def test_analysis_returns_every_node_and_transition(api, auth):
    client, _ = api
    headers, _ = auth
    forward = [f"Step-{index:02}" for index in range(42)]
    backward = forward[::-1]
    records = ["case_id,activity,occurred_at"]
    for case_id, activities in (("forward", forward), ("backward", backward)):
        records.extend(
            f"{case_id},{activity},2026-12-10T08:{minute:02}:00Z"
            for minute, activity in enumerate(activities)
        )
    draft = upload_csv(client, headers, "\n".join(records).encode())
    committed = client.post(f"{draft}/commit", headers=headers, json=BASIC_REQUEST)
    assert committed.status_code == 201, committed.text
    url = f"{API}/logs/{committed.json()['log_id']}/analysis"

    response = client.post(url, headers=headers, json={})
    assert response.status_code == 200, response.text
    full = response.json()
    routes = {
        tuple(variant["activities"]): variant["variant_id"]
        for variant in full["variants"]
    }
    chosen = client.post(
        url, headers=headers, json={"filters": {"variant_ids": list(routes.values())}}
    )
    assert chosen.status_code == 200, chosen.text

    expected_edges = set(zip(forward, forward[1:], strict=False)) | set(
        zip(backward, backward[1:], strict=False)
    )
    for graph in (full["graph"], chosen.json()["graph"]):
        assert graph["total_node_count"] == len(graph["nodes"]) == 42
        assert graph["total_edge_count"] == len(graph["edges"]) == 82
        labels = {node["id"]: node["label"] for node in graph["nodes"]}
        assert set(labels.values()) == set(forward)
        assert {
            (labels[edge["source"]], labels[edge["target"]]) for edge in graph["edges"]
        } == expected_edges


def test_extended_case_filters_agree_between_graph_and_search(api, auth):
    client, _ = api
    headers, _ = auth
    content = (
        "case_id,activity,occurred_at,channel,vip\n"
        "ORD-101,Создан,2026-12-10T09:00:00Z,Сайт,false\n"
        "ORD-101,Проверен,2026-12-10T09:30:00Z,Сайт,false\n"
        "ORD-101,На доработке,2026-12-10T09:40:00Z,Сайт,false\n"
        "ORD-101,Проверен,2026-12-10T10:00:00Z,Сайт,false\n"
        "ORD-101,Оплачен,2026-12-10T10:10:00Z,Сайт,false\n"
        "ORD-102,Создан,2026-12-10T10:00:00Z,Приложение,true\n"
        "ORD-102,Проверен,2026-12-10T10:10:00Z,Приложение,true\n"
        "ORD-102,Проверен,2026-12-10T10:19:00Z,Приложение,true\n"
        "ORD-102,Оплачен,2026-12-10T10:20:00Z,Приложение,true\n"
        "ORD-103,Создан,2026-12-10T11:00:00Z,Сайт,\n"
        "ORD-103,Отменён,2026-12-10T11:30:00Z,Сайт,\n"
    ).encode()
    draft = upload_csv(client, headers, content)
    committed = client.post(
        f"{draft}/commit",
        headers=headers,
        json={
            **BASIC_REQUEST,
            "mapping": {**BASIC_REQUEST["mapping"], "case_attributes": [3, 4]},
            "column_types": {"4": {"data_type": "boolean"}},
        },
    )
    assert committed.status_code == 201, committed.text
    log_url = f"{API}/logs/{committed.json()['log_id']}"

    channel = {"case_attribute": {"name": "channel", "value": "Приложение"}}
    repetition = {"activity_repetition": {"activity": "Проверен", "min_count": 2}}
    for filters, expected in (
        (channel, [("ORD-102", 4, 1200)]),
        (repetition, [("ORD-101", 5, 4200), ("ORD-102", 4, 1200)]),
        ({"min_duration_seconds": 3600}, [("ORD-101", 5, 4200)]),
        ({"max_duration_seconds": 1200}, [("ORD-102", 4, 1200)]),
        (
            {"min_duration_seconds": 1200, "max_duration_seconds": 1200},
            [("ORD-102", 4, 1200)],
        ),
        (
            {
                **channel,
                **repetition,
                "activity": "Создан",
                "max_duration_seconds": 1200,
            },
            [("ORD-102", 4, 1200)],
        ),
        ({**channel, **repetition, "min_duration_seconds": 3600}, []),
        ({"case_attribute": {"name": "vip", "value": True}}, [("ORD-102", 4, 1200)]),
        ({"case_attribute": {"name": "vip", "value": 1}}, []),
        ({"case_attribute": {"name": "missing", "value": "Сайт"}}, []),
    ):
        search = client.post(
            f"{log_url}/cases/search", headers=headers, json={"filters": filters}
        )
        graph = client.post(
            f"{log_url}/analysis", headers=headers, json={"filters": filters}
        )
        assert search.status_code == 200, search.text
        assert graph.status_code == 200, graph.text
        items = search.json()["items"]
        assert [
            (item["case_id"], item["event_count"], item["observed_duration_seconds"])
            for item in items
        ] == expected, filters
        data = graph.json()
        assert search.json()["total"] == data["summary"]["case_count"] == len(expected)
        assert data["summary"]["event_count"] == sum(item[1] for item in expected)
        assert {variant["variant_id"] for variant in data["variants"]} == {
            item["variant_id"] for item in items
        }


def test_extended_case_filters_reject_invalid_values(api, auth, log_url):
    client, _ = api
    headers, _ = auth
    invalid_filters = (
        {"case_attribute": {"name": " ", "value": "Сайт"}},
        {"case_attribute": {"name": "channel", "value": []}},
        {"activity_repetition": {"activity": "Проверен", "min_count": 0}},
        {"activity_repetition": {"activity": "Проверен", "min_count": 1.5}},
        {"min_duration_seconds": -1},
        {"max_duration_seconds": True},
        {"min_duration_seconds": "1200"},
        {"min_duration_seconds": 1201, "max_duration_seconds": 1200},
    )
    for endpoint in ("analysis", "cases/search"):
        for filters in invalid_filters:
            response = client.post(
                f"{log_url}/{endpoint}", headers=headers, json={"filters": filters}
            )
            assert response.status_code == 422, (filters, response.text)
            assert response.json()["code"] == "invalid_request"


def test_case_search_filters_and_paginates_whole_cases(api, auth, log_url):
    client, _ = api
    headers, _ = auth
    url = f"{log_url}/cases/search"

    for page, expected_ids in ((1, ["002"]), (2, ["001"]), (3, [])):
        response = client.post(
            url, headers=headers, json={"page": page, "page_size": 1}
        )
        assert response.status_code == 200, response.text
        data = response.json()
        assert (data["page"], data["page_size"], data["total"]) == (page, 1, 2)
        assert [item["case_id"] for item in data["items"]] == expected_ids

    filters = {"transition": {"from_activity": "Checked", "to_activity": "Paid"}}
    analysis = client.post(
        f"{log_url}/analysis", headers=headers, json={"filters": filters}
    )
    assert analysis.status_code == 200, analysis.text
    matched = client.post(url, headers=headers, json={"filters": filters})
    assert matched.status_code == 200, matched.text
    assert matched.json() == {
        "items": [
            {
                "case_id": "001",
                "variant_id": analysis.json()["variants"][0]["variant_id"],
                "first_event_at": "2026-12-10T22:00:00Z",
                "last_event_at": "2026-12-10T22:10:00Z",
                "event_count": 3,
                "observed_duration_seconds": 600,
            }
        ],
        "page": 1,
        "page_size": 20,
        "total": 1,
    }

    empty = client.post(url, headers=headers, json={"filters": {"activity": "Unknown"}})
    assert empty.status_code == 200, empty.text
    assert empty.json() == {"items": [], "page": 1, "page_size": 20, "total": 0}

    invalid = client.post(url, headers=headers, json={"page_size": 0})
    assert invalid.status_code == 422
    assert invalid.json()["code"] == "invalid_request"


def test_case_timeline_returns_ordered_events_and_attributes(api, auth):
    client, _ = api
    headers, _ = auth
    case_id = "001 / A+B"
    content = RICH_CSV.replace(b"\n001,", f"\n{case_id},".encode())
    draft = upload_csv(client, headers, content)
    committed = client.post(
        f"{draft}/commit",
        headers=headers,
        json={"source": {}, "mapping": RICH_MAPPING, "timezone": "Europe/Moscow"},
    )
    assert committed.status_code == 201, committed.text
    log_url = f"{API}/logs/{committed.json()['log_id']}"

    timeline = client.get(
        f"{log_url}/case", headers=headers, params={"case_id": case_id}
    )
    assert timeline.status_code == 200, timeline.text
    data = timeline.json()
    assert data["case_id"] == case_id
    assert data["case_attributes"] == {"Region": "Moscow", "Channel": "Web"}
    events = data["events"]
    assert [event["source_event_id"] for event in events] == [
        "E001",
        "E002",
        "E003",
        "E004",
    ]
    assert [event["source_row"] for event in events] == [2, 4, 3, 5]
    assert events[1]["occurred_at"] == events[2]["occurred_at"]
    assert events[1]["sort_order"] == 2
    assert events[1]["started_at"] == "2026-12-11T07:04:00Z"
    assert events[1]["ended_at"] == "2026-12-11T07:04:08Z"
    assert events[1]["attributes"] == {"Bank": "Bank A", "Result": "Declined"}

    cases = client.post(f"{log_url}/cases/search", headers=headers)
    assert cases.status_code == 200, cases.text
    assert cases.json()["items"][0]["variant_id"] == data["variant_id"]

    unknown_case = client.get(
        f"{log_url}/case", headers=headers, params={"case_id": "009"}
    )
    assert unknown_case.status_code == 404
    assert unknown_case.json()["code"] == "not_found"
    blank_case = client.get(
        f"{log_url}/case", headers=headers, params={"case_id": "   "}
    )
    assert blank_case.status_code == 422


def test_analysis_filters_graph_and_variants_by_whole_cases(api, auth, analysis_url):
    client, _ = api
    headers, _ = auth
    url = analysis_url

    full = client.post(url, headers=headers, json={})
    assert full.status_code == 200, full.text
    assert full.json()["summary"] == {
        "case_count": 2,
        "event_count": 5,
        "variant_count": 2,
    }
    expected_route = ["Created", "Checked", "Paid"]
    variant_id = next(
        variant["variant_id"]
        for variant in full.json()["variants"]
        if variant["activities"] == expected_route
    )
    transition = {"from_activity": "Checked", "to_activity": "Paid"}
    for filters in (
        {"activity": "Checked"},
        {"date_from": "2026-12-11", "date_to": "2026-12-11"},
        {"variant_id": variant_id},
        {"transition": transition},
        {"activity": "Checked", "transition": transition},
    ):
        response = client.post(url, headers=headers, json={"filters": filters})
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["summary"] == {
            "case_count": 1,
            "event_count": 3,
            "variant_count": 1,
        }
        assert data["graph"]["total_edge_count"] == 2
        assert {
            node["label"]: node["event_count"] for node in data["graph"]["nodes"]
        } == {
            "Created": 1,
            "Checked": 1,
            "Paid": 1,
        }
        assert data["variants"][0]["activities"] == expected_route
        assert data["variants"][0]["variant_id"] == variant_id
        assert data["variants"][0]["case_share"] == 1.0

    empty = client.post(
        url,
        headers=headers,
        json={"filters": {"activity": "Cancelled", "transition": transition}},
    )
    assert empty.status_code == 200, empty.text
    assert empty.json() == {
        "summary": {"case_count": 0, "event_count": 0, "variant_count": 0},
        "graph": {
            "total_node_count": 0,
            "total_edge_count": 0,
            "nodes": [],
            "edges": [],
        },
        "variants": [],
    }


def test_analysis_without_body_matches_empty_filters(api, auth, analysis_url):
    client, _ = api
    headers, _ = auth
    empty_filters = client.post(analysis_url, headers=headers, json={"filters": {}})
    no_body = client.post(analysis_url, headers=headers)

    assert empty_filters.status_code == no_body.status_code == 200
    assert no_body.json() == empty_filters.json()
    assert no_body.json()["summary"]["case_count"] == 2


@pytest.mark.parametrize(
    ("filters", "expected_routes"),
    [
        ({"date_from": "2026-12-11"}, [["Created", "Checked", "Paid"]]),
        ({"date_to": "2026-12-10"}, [["Created", "Cancelled"]]),
        ({"transition": {"from_activity": "Paid", "to_activity": "Checked"}}, []),
        ({"transition": {"from_activity": "Created", "to_activity": "Paid"}}, []),
        ({"variant_id": "unknown-variant"}, []),
    ],
    ids=[
        "date-from",
        "date-to",
        "reverse-transition",
        "non-adjacent",
        "unknown-variant",
    ],
)
def test_analysis_filter_boundaries(api, auth, analysis_url, filters, expected_routes):
    client, _ = api
    headers, _ = auth
    response = client.post(analysis_url, headers=headers, json={"filters": filters})

    assert response.status_code == 200, response.text
    data = response.json()
    assert [variant["activities"] for variant in data["variants"]] == expected_routes
    assert data["summary"]["event_count"] == sum(map(len, expected_routes))
    assert data["graph"]["total_edge_count"] == sum(
        len(route) - 1 for route in expected_routes
    )


@pytest.mark.parametrize(
    "filters",
    [
        {"date_from": "2026-12-11", "date_to": "2026-12-10"},
        {"date_from": "2026-02-30"},
        {"activity": "   "},
        {"variant_id": ""},
        {"transition": {"from_activity": "Created"}},
        {"transition": {"from_activity": "Created", "to_activity": " "}},
        {"unexpected": True},
    ],
    ids=[
        "reversed-dates",
        "impossible-date",
        "blank-activity",
        "blank-variant",
        "missing-transition-target",
        "blank-transition-target",
        "unknown-filter",
    ],
)
def test_analysis_rejects_invalid_filters(api, auth, analysis_url, filters):
    client, _ = api
    headers, _ = auth
    response = client.post(analysis_url, headers=headers, json={"filters": filters})

    assert response.status_code == 422, response.text
    assert response.json()["code"] == "invalid_request"
    assert response.json()["message"]


def test_log_endpoints_require_access_to_journal(api, auth, log_url):
    client, _ = api
    headers, _ = auth

    email = "another-analysis-user@example.com"
    registered = client.post(
        f"{API}/users/signup", json={"email": email, "password": PASSWORD}
    )
    assert registered.is_success, registered.text
    login = client.post(
        f"{API}/login/access-token", data={"username": email, "password": PASSWORD}
    )
    assert login.is_success, login.text
    other_user = {"Authorization": f"Bearer {login.json()['access_token']}"}

    missing_log_url = f"{API}/logs/{uuid4()}"
    for method, suffix in (
        ("POST", "/analysis"),
        ("POST", "/variants/search"),
        ("POST", "/cases/search"),
        ("GET", "/case?case_id=001"),
    ):
        assert client.request(method, f"{log_url}{suffix}").status_code == 401
        foreign_log = client.request(method, f"{log_url}{suffix}", headers=other_user)
        missing_log = client.request(
            method, f"{missing_log_url}{suffix}", headers=headers
        )
        assert foreign_log.status_code == missing_log.status_code == 404
        assert foreign_log.json() == missing_log.json()
        assert foreign_log.json()["code"] == "not_found"

    for method, suffix, body in (
        ("GET", "board", None),
        ("GET", "catalog", None),
        ("PUT", "board", {"revision": 0}),
        ("POST", "query", {"widgets": []}),
    ):
        url = f"{log_url}/statistics/{suffix}"
        assert client.request(method, url, json=body).status_code == 401
        response = client.request(method, url, headers=other_user, json=body)
        assert response.status_code == 404, response.text


def test_preview_and_commit_store_rich_journal(api, auth):
    client, engine = api
    headers, _ = auth
    path = upload_csv(client, headers, RICH_CSV)
    body = {"source": {}, "mapping": RICH_MAPPING, "timezone": "Europe/Moscow"}

    raw = client.post(f"{path}/preview", headers=headers, json={"source": {}})
    assert raw.status_code == 200, raw.text
    assert raw.json()["rows"][0]["values"][0] == "001"
    assert "event" not in raw.json()["rows"][0]

    preview = client.post(f"{path}/preview", headers=headers, json=body)
    assert preview.status_code == 200, preview.text
    row = preview.json()["rows"][1]
    assert row["case_attributes"] == {"Region": "Moscow", "Channel": "Web"}
    assert row["event"]["occurred_at"] == "2026-12-11T07:04:00Z"
    assert row["event"]["sort_order"] == 3
    assert row["event"]["attributes"] == {"Bank": "Bank B", "Result": "OK"}

    committed = client.post(f"{path}/commit", headers=headers, json=body)
    assert committed.status_code == 201, committed.text
    result = committed.json()
    assert (result["event_count"], result["case_count"]) == (6, 2)
    assert result["warnings"][0]["code"] == "timestamp_ties"
    assert result["warnings"][0]["case_count"] == 1

    equivalent = {
        **body,
        "source": {"encoding": "utf-8", "delimiter": ","},
        "mapping": {**RICH_MAPPING, "case_attributes": [7, 6]},
        "column_types": {"3": {"data_type": "datetime"}, "5": {"data_type": "integer"}},
    }
    replay = client.post(f"{path}/commit", headers=headers, json=equivalent)
    assert replay.status_code == 200 and replay.json() == result
    invalid = client.post(
        f"{path}/commit",
        headers=headers,
        json={**body, "column_types": {"99": {"data_type": "string"}}},
    )
    assert invalid.status_code == 422
    assert invalid.json()["code"] == "invalid_column_types"
    changed = client.post(
        f"{path}/commit", headers=headers, json={**body, "timezone": "UTC"}
    )
    assert changed.status_code == 409
    assert changed.json()["code"] == "import_already_committed"
    assert client.post(f"{path}/preview", headers=headers, json=body).status_code == 409

    with Session(engine) as session:
        logs = session.exec(select(EventLog)).all()
        assert [log.id for log in logs] == [UUID(result["log_id"])]
        cases = {case.case_id: case for case in session.exec(select(Case))}
        assert cases["002"].attributes == {"Region": "Kazan", "Channel": "App"}
        events = session.exec(
            select(Event)
            .where(Event.case_ref == cases["001"].id)
            .order_by(
                Event.occurred_at, Event.sort_order.nulls_last(), Event.source_row
            )
        ).all()
        assert [event.source_event_id for event in events] == [
            "E001",
            "E002",
            "E003",
            "E004",
        ]
        assert events[1].attributes == {"Bank": "Bank A", "Result": "Declined"}
        assert events[1].ended_at > events[1].started_at
        assert len(session.exec(select(Event)).all()) == 6


def test_preview_and_commit_reject_another_owners_draft(api, auth):
    client, _ = api
    headers, _ = auth
    path = upload_csv(client, headers, CSV)

    second_email = "another-import-test@example.com"
    registered = client.post(
        f"{API}/users/signup", json={"email": second_email, "password": PASSWORD}
    )
    assert registered.is_success, registered.text
    login = client.post(
        f"{API}/login/access-token",
        data={"username": second_email, "password": PASSWORD},
    )
    assert login.is_success, login.text
    other_user = {"Authorization": f"Bearer {login.json()['access_token']}"}

    for action in ("preview", "commit"):
        response = client.post(
            f"{path}/{action}", headers=other_user, json=BASIC_REQUEST
        )
        assert response.status_code == 404
        assert response.json()["code"] == "not_found"


def test_commit_rejects_error_beyond_preview(api, auth):
    client, engine = api
    headers, _ = auth
    content = CSV.splitlines(keepends=True)[0] + CSV.splitlines(keepends=True)[1] * 20
    path = upload_csv(client, headers, content + b"001,Broken,invalid\n")

    preview = client.post(f"{path}/preview", headers=headers, json=BASIC_REQUEST)
    assert preview.status_code == 200
    assert len(preview.json()["rows"]) == 20
    assert all(not row["errors"] for row in preview.json()["rows"])

    result = client.post(f"{path}/commit", headers=headers, json=BASIC_REQUEST)
    assert result.status_code == 422, result.text
    assert result.json()["error_count"] == 1
    assert result.json()["errors"][0]["row"] == 22
    assert result.json()["errors"][0]["column_index"] == 2
    with Session(engine) as session:
        assert session.exec(select(EventLog)).first() is None
        assert session.exec(select(Case)).first() is None
        assert session.exec(select(Event)).first() is None


def test_commit_rejects_conflicting_case_attributes(api, auth):
    client, engine = api
    headers, _ = auth
    csv = RICH_CSV.replace(b",3,Moscow,Web", b",3,Kazan,Web")
    path = upload_csv(client, headers, csv)

    response = client.post(
        f"{path}/commit",
        headers=headers,
        json={"source": {}, "mapping": RICH_MAPPING, "timezone": "Europe/Moscow"},
    )

    assert response.status_code == 422, response.text
    assert response.json()["code"] == "invalid_event_rows"
    assert response.json()["errors"][0]["row"] == 3
    assert response.json()["errors"][0]["field"] == "case_attributes"
    with Session(engine) as session:
        assert session.exec(select(EventLog)).first() is None


def test_concurrent_confirmations_create_one_log(api, auth, monkeypatch):
    client, engine = api
    headers, _ = auth
    path = upload_csv(client, headers, CSV)
    barrier = Barrier(2)
    original_parse = import_commit.parse_import

    def synchronized_parse(*args, **kwargs):
        parsed = original_parse(*args, **kwargs)
        barrier.wait(timeout=10)
        return parsed

    def confirm():
        return client.post(f"{path}/commit", headers=headers, json=BASIC_REQUEST)

    monkeypatch.setattr(import_commit, "parse_import", synchronized_parse)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(confirm)
        second = pool.submit(confirm)
        responses = [first.result(timeout=15), second.result(timeout=15)]

    assert sorted(response.status_code for response in responses) == [200, 201]
    assert responses[0].json() == responses[1].json()
    with Session(engine) as session:
        assert len(session.exec(select(EventLog)).all()) == 1
        assert len(session.exec(select(Event)).all()) == 1


@pytest.mark.parametrize("operation", ["commit", "analysis"])
def test_list_logs_responds_while_heavy_work_is_running(
    api, auth, monkeypatch, operation
):
    client, _ = api
    headers, _ = auth
    path = upload_csv(client, headers, CSV)
    if operation == "commit":
        endpoint = f"{path}/commit"
        body = BASIC_REQUEST
        module, function = import_commit, "parse_import"
        expected_status = 201
    else:
        committed = client.post(f"{path}/commit", headers=headers, json=BASIC_REQUEST)
        assert committed.status_code == 201
        endpoint = f"{API}/logs/{committed.json()['log_id']}/analysis"
        body = {}
        module, function = event_logs, "build_analysis"
        expected_status = 200

    started = ThreadEvent()
    release = ThreadEvent()
    original = getattr(module, function)

    def paused_work(*args, **kwargs):
        started.set()
        if not release.wait(timeout=10):
            raise TimeoutError("Heavy work was not released")
        return original(*args, **kwargs)

    monkeypatch.setattr(module, function, paused_work)
    with ThreadPoolExecutor(max_workers=2) as pool:
        heavy = pool.submit(client.post, endpoint, headers=headers, json=body)
        try:
            assert started.wait(timeout=5)
            listing = pool.submit(client.get, f"{API}/logs", headers=headers)
            assert listing.result(timeout=3).status_code == 200
            assert not heavy.done()
        finally:
            release.set()
        assert heavy.result(timeout=5).status_code == expected_status


class ImportJobRedis:
    def __init__(self):
        self.snapshots = []
        self.values = {}
        self.messages = []
        self.acknowledged = None

    async def xgroup_create(self, *_args, **_kwargs):
        pass

    async def xautoclaim(self, *_args, **_kwargs):
        return "0-0", [], []

    async def xreadgroup(self, *_args, **_kwargs):
        if not self.messages:
            await anyio.sleep_forever()
        stream, payload = self.messages.pop(0)
        return [(stream, [("1-0", payload)])]

    async def set(self, key, value, **_):
        self.values[key] = value
        self.snapshots.append(json.loads(value))

    async def get(self, key):
        return self.values.get(key)

    def pipeline(self):
        redis = self

        class Pipeline:
            initial_state = None

            async def __aenter__(self):
                return self

            async def __aexit__(self, *_):
                pass

            def set(self, key, value):
                self.initial_state = (key, value)

            def xadd(self, stream, payload):
                self.entry = (stream, payload)

            def xack(self, *_):
                pass

            def xdel(self, *_):
                pass

            async def execute(self):
                if self.initial_state is not None:
                    await redis.set(*self.initial_state)
                    redis.messages.append(self.entry)
                else:
                    redis.acknowledged.set()

        return Pipeline()


@pytest.mark.parametrize("outcome", ["csv", "xlsx", "validation_error", "write_error"])
def test_import_job_progress_and_atomic_result(api, auth, monkeypatch, outcome):
    client, engine = api
    headers, _ = auth
    redis = ImportJobRedis()
    monkeypatch.setattr(app.state, "import_redis", redis)

    request = BASIC_REQUEST
    if outcome == "xlsx":
        content = workbook_bytes(
            {
                "Events": [
                    ["Case", "Activity", "Date"],
                    ["1", "Created", "2026-12-11T10:00:00Z"],
                ]
            }
        )
        upload = client.post(
            f"{API}/imports", headers=headers, files={"file": ("sample.xlsx", content)}
        )
        assert upload.status_code == 201
        path = f"{API}/imports/{upload.json()['import_id']}"
        request = {**request, "source": {"sheet_name": "Events"}}
    else:
        content = (
            CSV + b"002,Checked,invalid\n" if outcome == "validation_error" else CSV
        )
        path = upload_csv(client, headers, content)

    receipt = client.post(
        f"{path}/commit?background=true", headers=headers, json=request
    )
    assert receipt.status_code == 202, receipt.text
    job_id = UUID(receipt.json()["job_id"])
    status_path = f"{API}/import-jobs/{job_id}"
    assert client.get(status_path, headers=headers).json()["status"] == "queued"
    assert redis.messages == [(import_jobs.STREAM, {"job_id": str(job_id)})]
    with Session(engine) as session:
        assert session.exec(select(EventLog)).first() is None

    if outcome == "write_error":
        write = import_jobs.write_import_batches

        async def fail_after_first_batch(*args):
            async for count in write(*args):
                yield count
                raise RuntimeError("Simulated failure after the first insert")

        monkeypatch.setattr(import_jobs, "write_import_batches", fail_after_first_batch)

    original_run_job = import_jobs.run_import_job

    async def run_from_queue():
        async_engine = create_database_engine(
            engine.url.render_as_string(hide_password=False)
        )
        redis.acknowledged = anyio.Event()

        async def run_with_test_database(redis, job):
            await original_run_job(
                redis, job, lambda: AsyncSession(async_engine, expire_on_commit=False)
            )

        monkeypatch.setattr(import_jobs, "run_import_job", run_with_test_database)
        try:
            with anyio.fail_after(10):
                async with anyio.create_task_group() as tasks:
                    tasks.start_soon(import_jobs.import_worker, redis)
                    await redis.acknowledged.wait()
                    tasks.cancel_scope.cancel()
        finally:
            await async_engine.dispose()

    client.portal.call(run_from_queue)
    response = client.get(status_path, headers=headers)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert {"owner_id", "import_id", "request"}.isdisjoint(body)

    if outcome in {"csv", "xlsx"}:
        assert body["status"] == "completed"
        assert body["progress"] == {
            "reading": {"done": 1, "total": 1},
            "validating": {"done": 2, "total": 2},
            "saving": {"done": 3, "total": 3},
        }
        assert any(
            stage["status"] == "running"
            and stage["progress"]["saving"] == {"done": 1, "total": 3}
            for stage in redis.snapshots
        )
        with Session(engine) as session:
            assert session.get(EventLog, UUID(body["result"]["log_id"])) is not None
    else:
        assert body["status"] == "failed"
        assert body["stage"] == (
            "validating" if outcome == "validation_error" else "saving"
        )
        if outcome == "validation_error":
            assert body["error"]["errors"][0]["row"] == 3
        with Session(engine) as session:
            for model in (EventLog, Case, Event):
                assert session.exec(select(model)).first() is None

    credentials = {"email": "other-job-owner@example.com", "password": PASSWORD}
    assert client.post(f"{API}/users/signup", json=credentials).status_code == 200
    login = client.post(
        f"{API}/login/access-token",
        data={"username": credentials["email"], "password": PASSWORD},
    )
    other_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
    assert client.get(status_path, headers=other_headers).status_code == 404
    assert (
        client.post(
            f"{path}/commit?background=true", headers=other_headers, json=request
        ).status_code
        == 404
    )


def test_statistics_board_round_trip_preserves_layout(api, auth, log_url):
    client, _ = api
    headers, _ = auth
    board_url = f"{log_url}/statistics/board"
    initial = client.get(board_url, headers=headers)
    assert initial.status_code == 200
    assert initial.json()["revision"] == 0
    assert initial.json()["widgets"] == []

    widgets = [
        {
            "id": str(uuid4()),
            "type": "case_starts",
            "params": {"interval": interval},
            "display": display,
            "layout": {"x": x, "y": -10, "width": 480, "height": 280},
        }
        for interval, display, x in (("day", "line", 40), ("week", "bar", 560))
    ]
    board = {
        "revision": 0,
        "widgets": widgets,
        "filters": {"date_from": "2026-12-11"},
        "viewport": {"x": 80, "y": 25, "zoom": 1.25},
    }
    created = client.put(board_url, headers=headers, json=board)
    assert created.status_code == 200, created.text
    assert created.json()["revision"] == 1
    assert created.json()["widgets"] == widgets
    assert created.json()["viewport"] == board["viewport"]
    assert created.json()["filters"]["date_from"] == "2026-12-11"

    moved = created.json()
    moved["widgets"][0]["layout"]["x"] = 120
    saved = client.put(board_url, headers=headers, json=moved)
    assert saved.status_code == 200, saved.text
    assert saved.json() == {**moved, "revision": 2}

    stale = client.put(board_url, headers=headers, json=moved)
    assert stale.status_code == 409
    assert client.get(board_url, headers=headers).json() == saved.json()

    invalid = {**saved.json(), "widgets": [{**widgets[0], "display": "number"}]}
    assert client.put(board_url, headers=headers, json=invalid).status_code == 422


@pytest.mark.parametrize("revision", [0, 1])
def test_statistics_board_concurrent_saves(api, auth, log_url, revision):
    client, _ = api
    headers, _ = auth
    board_url = f"{log_url}/statistics/board"
    if revision:
        initial = client.put(board_url, headers=headers, json={"revision": 0})
        assert initial.status_code == 200, initial.text

    barrier = Barrier(2)

    def save(x):
        barrier.wait(timeout=5)
        return client.put(
            board_url,
            headers=headers,
            json={"revision": revision, "viewport": {"x": x}},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(save, [100, 200]))
    assert sorted(result.status_code for result in results) == [200, 409]
    saved = next(result.json() for result in results if result.is_success)
    assert saved["revision"] == revision + 1
    assert client.get(board_url, headers=headers).json() == saved


def test_statistics_calculates_cards_on_the_journal_slice(api, auth):
    client, _ = api
    headers, _ = auth
    csv = (
        b"Case,Activity,Time,Department,Empty\n"
        b"001,Created,2026-12-10T20:00:00Z,Sales,\n"
        b"001,Created,2026-12-10T20:30:00Z,Sales,\n"
        b"002,Created,2026-12-12T22:00:00Z,,\n"
        b"002,Paid,2026-12-12T23:00:00Z,,\n"
        b"003,Created,2026-12-12T23:00:00Z,Support,\n"
    )
    draft_url = upload_csv(client, headers, csv)
    committed = client.post(
        f"{draft_url}/commit",
        headers=headers,
        json={
            **BASIC_REQUEST,
            "mapping": {**BASIC_REQUEST["mapping"], "case_attributes": [3, 4]},
            "timezone": "Europe/Moscow",
        },
    )
    assert committed.status_code == 201, committed.text
    log_url = f"{API}/logs/{committed.json()['log_id']}"
    endpoint = f"{log_url}/statistics"

    catalog = client.get(f"{endpoint}/catalog", headers=headers)
    assert catalog.json()["case_attributes"] == ["Department", "Empty"]
    charts = [
        ("kpi", {"metric": "case_count"}),
        ("kpi", {"metric": "event_count"}),
        ("kpi", {"metric": "variant_count"}),
        ("kpi", {"metric": "median_duration"}),
        ("case_starts", {"interval": "day"}),
        ("case_starts", {"interval": "week"}),
        ("case_duration_histogram", {"bins": 2}),
        ("activity_frequency", {"measure": "case_count", "limit": 1}),
        ("top_variants", {"limit": 1}),
        ("case_attribute", {"attribute": "Department"}),
        ("case_attribute", {"attribute": "Empty"}),
    ]
    widgets = [
        {"id": str(uuid4()), "type": kind, "params": params} for kind, params in charts
    ]
    response = client.post(
        f"{endpoint}/query", headers=headers, json={"widgets": widgets}
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["timezone"] == "Europe/Moscow"
    assert [item["id"] for item in result["widgets"]] == [
        widget["id"] for widget in widgets
    ]
    data = [item["data"] for item in result["widgets"]]
    summary = client.post(f"{log_url}/analysis", headers=headers).json()["summary"]
    assert [item["value"] for item in data[:3]] == [
        summary["case_count"],
        summary["event_count"],
        summary["variant_count"],
    ]
    assert data[3] == {"metric": "median_duration", "value": 1800, "unit": "seconds"}
    assert data[4]["points"] == [
        {"period_start": "2026-12-10", "case_count": 1},
        {"period_start": "2026-12-11", "case_count": 0},
        {"period_start": "2026-12-12", "case_count": 0},
        {"period_start": "2026-12-13", "case_count": 2},
    ]
    assert data[5]["points"] == [{"period_start": "2026-12-07", "case_count": 3}]
    assert data[6]["bins"] == [
        {"from_seconds": 0, "to_seconds": 1800, "case_count": 1},
        {"from_seconds": 1800, "to_seconds": 3600, "case_count": 2},
    ]
    assert data[7]["items"] == [
        {"activity": "Created", "event_count": 4, "case_count": 3}
    ]
    assert data[8]["items"][0]["case_share"] == pytest.approx(1 / 3)
    assert data[9]["items"] == [
        {"value": "Sales", "case_count": 1},
        {"value": "Support", "case_count": 1},
        {"value": None, "case_count": 1},
    ]
    assert data[10]["items"] == [{"value": None, "case_count": 3}]

    for filters, expected in (
        ({"date_from": "2026-12-13"}, [2, 3, 2]),
        ({"activity": "Unknown"}, [0, 0, 0]),
    ):
        query = {"filters": filters, "widgets": widgets}
        filtered = client.post(f"{endpoint}/query", headers=headers, json=query)
        analysis = client.post(
            f"{log_url}/analysis", headers=headers, json={"filters": filters}
        )
        actual = [widget["data"]["value"] for widget in filtered.json()["widgets"][:3]]
        assert actual == expected
        assert actual == [
            analysis.json()["summary"][key]
            for key in ("case_count", "event_count", "variant_count")
        ]
        if expected[0] == 0:
            assert filtered.json()["widgets"][3]["data"]["value"] is None
            assert filtered.json()["widgets"][4]["data"]["points"] == []
            assert filtered.json()["widgets"][6]["data"]["bins"] == []

    unknown_attribute = {**widgets[-1], "params": {"attribute": "Unknown"}}
    invalid = client.post(
        f"{endpoint}/query", headers=headers, json={"widgets": [unknown_attribute]}
    )
    assert invalid.status_code == 422
    duplicate = client.post(
        f"{endpoint}/query", headers=headers, json={"widgets": [widgets[0]] * 2}
    )
    assert duplicate.status_code == 422


def test_exploration_builds_second_buckets_and_opens_the_same_cases(api, auth):
    client, _ = api
    headers, _ = auth
    draft = upload_csv(
        client,
        headers,
        b"Case,Activity,Time,Channel,Cost\n"
        b"001,Paid,2026-12-11T11:20:00Z,Web,15\n"
        b"001,Paid,2026-12-11T11:20:09Z,Web,20\n"
        b"002,Created,2026-12-11T11:20:10Z,Offline,30\n"
        b"002,Paid,2026-12-11T11:20:20Z,Offline,40\n"
        b"003,Created,2026-12-11T11:20:05Z,Offline,1\n",
    )
    response = client.post(
        f"{draft}/commit",
        headers=headers,
        json={
            **BASIC_REQUEST,
            "timezone": "Europe/Moscow",
            "mapping": {
                **BASIC_REQUEST["mapping"],
                "case_attributes": [3],
                "event_attributes": [4],
            },
            "column_types": {"4": {"data_type": "number"}},
        },
    )
    assert response.status_code == 201, response.text
    url = f"{API}/logs/{response.json()['log_id']}/statistics"
    metadata = client.get(f"{url}/catalog", headers=headers).json()["explore"]
    assert 10 in metadata["intervals"]
    fields = {item["id"]: item for item in metadata["fields"]}
    assert fields["event.attr.Cost"]["kind"] == "number"
    assert fields["case.attr.Channel"]["sources"] == [
        "cases",
        "events",
        "transitions",
        "segments",
    ]
    common = {
        "source": "events",
        "operation": "count",
        "from_at": "2026-12-11T14:20:00+03:00",
        "to_at": "2026-12-11T14:20:30+03:00",
        "group": {"kind": "time", "field": "event.time", "step": 10},
        "filters": [{"field": "event.activity", "operator": "eq", "value": "Paid"}],
    }
    distinct = {**common, "operation": "distinct_cases"}
    case_rate = {
        "source": "cases",
        "operation": "case_rate",
        "group": {"kind": "category", "field": "case.attr.Channel"},
        "numerator": [
            {"field": "case.activity", "operator": "contains", "value": "Paid"}
        ],
    }
    widgets = [
        {"id": str(uuid4()), "type": "explore", "params": chart}
        for chart in (common, distinct, case_rate)
    ]
    result = client.post(f"{url}/query", headers=headers, json={"widgets": widgets})
    assert result.status_code == 200, result.text
    counts, unique, rate = [item["data"]["rows"] for item in result.json()["widgets"]]
    assert [row["value"] for row in counts] == [2, 0, 1]
    assert [row["value"] for row in unique] == [1, 0, 1]
    assert counts[0]["period_start"] == "2026-12-11T14:20:00+03:00"
    assert counts[1]["period_end"] == "2026-12-11T14:20:20+03:00"
    assert [
        (row["label"], row["numerator_count"], row["case_count"], row["value"])
        for row in rate
    ] == [("Web", 1, 1, 1), ("Offline", 1, 2, 0.5)]

    drilled = client.post(
        f"{url}/drill", headers=headers, json={"chart": common, "key": counts[0]["key"]}
    )
    assert drilled.status_code == 200, drilled.text
    assert drilled.json()["items"] == ["001"]
    assert drilled.json()["total"] == 1

    scoped = client.post(
        f"{url}/query",
        headers=headers,
        json={
            "filters": {"case_attribute": {"name": "Channel", "value": "Web"}},
            "widgets": widgets[:1],
        },
    )
    assert [row["value"] for row in scoped.json()["widgets"][0]["data"]["rows"]] == [
        2,
        0,
        0,
    ]

    histogram = {
        "source": "cases",
        "group": {"kind": "bins", "field": "case.duration", "bin_width_seconds": 5},
        "filters": [{"field": "case.steps", "operator": "gte", "value": 2}],
    }
    selected_operations = {
        **common,
        "to_at": "2026-12-11T14:20:20+03:00",
        "filters": [
            {"field": "event.activity", "operator": "in", "value": ["Paid", "Created"]},
        ],
    }
    custom_widgets = [
        {"id": str(uuid4()), "type": "explore", "params": params}
        for params in (histogram, selected_operations)
    ]
    custom_result = client.post(
        f"{url}/query", headers=headers, json={"widgets": custom_widgets}
    )
    assert custom_result.status_code == 200, custom_result.text
    bins, all_operations = [
        item["data"]["rows"] for item in custom_result.json()["widgets"]
    ]
    assert [(row["lower_bound"], row["upper_bound"], row["value"]) for row in bins] == [
        (5, 10, 1),
        (10, 15, 1),
    ]
    assert [row["value"] for row in all_operations] == [3, 1]

    bin_cases = client.post(
        f"{url}/drill",
        headers=headers,
        json={"chart": histogram, "key": bins[1]["key"]},
    )
    assert bin_cases.status_code == 200, bin_cases.text
    assert bin_cases.json()["items"] == ["002"]

    interval = {"amount": 7, "unit": "second"}
    period = {
        "source": "cases",
        "period_field": "case.start",
        "from_at": "2026-12-11T11:20:00Z",
        "to_at": "2026-12-11T11:20:05Z",
    }
    interval_widgets = [
        {
            "id": str(uuid4()),
            "type": "explore",
            "params": {
                **period,
                "group": {"kind": kind, "field": field, "interval": interval},
            },
        }
        for kind, field in (("time", "case.end"), ("bins", "case.duration"))
    ]
    grouped = client.post(
        f"{url}/query", headers=headers, json={"widgets": interval_widgets}
    )
    assert grouped.status_code == 200, grouped.text
    by_end, by_duration = [item["data"]["rows"] for item in grouped.json()["widgets"]]
    assert [row["value"] for row in by_end] == [1]
    assert by_end[0]["period_end"] > "2026-12-11T14:20:05+03:00"
    assert [
        (row["lower_bound"], row["upper_bound"], row["value"]) for row in by_duration
    ] == [
        (7, 14, 1),
    ]

    for invalid in (
        {**common, "from_at": "2026-12-11T00:00:00Z"},
        {**common, "group": {"kind": "time", "field": "event.activity", "step": 10}},
        {**common, "period_field": "event.activity"},
        {
            **common,
            "group": {
                "kind": "time",
                "field": "event.time",
                "interval": {"amount": 0.5, "unit": "day"},
            },
        },
        {
            **common,
            "group": {
                "kind": "time",
                "field": "event.time",
                "interval": {"amount": 0.5, "unit": "second"},
            },
        },
    ):
        result = client.post(
            f"{url}/query",
            headers=headers,
            json={
                "widgets": [{**widgets[0], "params": invalid}],
            },
        )
        assert result.status_code == 422, result.text

    board = client.put(
        f"{url}/board",
        headers=headers,
        json={
            "revision": 0,
            "widgets": [
                {
                    **custom_widgets[0],
                    "title": "Длительность экземпляров",
                    "display": "histogram",
                    "duration_unit": "minute",
                    "count_tick_step": 2,
                    "layout": {"x": 0, "y": 0, "width": 450, "height": 300},
                }
            ],
        },
    )
    assert board.status_code == 200, board.text
    assert client.get(f"{url}/board", headers=headers).json() == board.json()


def test_route_segment_uses_first_start_and_nearest_following_end(api, auth):
    client, _ = api
    headers, _ = auth
    draft = upload_csv(
        client,
        headers,
        b"Case,Activity,Time\n"
        b"001,B,2026-12-11T09:00:00Z\n"
        b"001,A,2026-12-11T09:10:00Z\n"
        b"001,X,2026-12-11T09:11:00Z\n"
        b"001,A,2026-12-11T09:12:00Z\n"
        b"001,B,2026-12-11T09:15:00Z\n"
        b"001,B,2026-12-11T09:20:00Z\n"
        b"002,A,2026-12-11T10:00:00Z\n"
        b"002,B,2026-12-11T10:01:00Z\n"
        b"003,A,2026-12-11T11:00:00Z\n"
        b"003,X,2026-12-11T11:05:00Z\n"
        b"004,B,2026-12-11T11:10:00Z\n"
        b"004,A,2026-12-11T11:15:00Z\n",
    )
    committed = client.post(f"{draft}/commit", headers=headers, json=BASIC_REQUEST)
    assert committed.status_code == 201, committed.text
    url = f"{API}/logs/{committed.json()['log_id']}/statistics"
    segment = {"from_activity": "A", "to_activity": "B"}
    histogram = {
        "source": "segments",
        "route_segment": segment,
        "group": {"kind": "bins", "field": "segment.duration", "bin_width_seconds": 60},
    }
    repeated = {
        "source": "segments",
        "route_segment": {"from_activity": "A", "to_activity": "A"},
        "operation": "median",
        "field": "segment.duration",
    }
    widgets = [
        {"id": str(uuid4()), "type": "explore", "params": params}
        for params in (histogram, repeated)
    ]
    response = client.post(f"{url}/query", headers=headers, json={"widgets": widgets})
    assert response.status_code == 200, response.text
    distribution, repeat = [widget["data"] for widget in response.json()["widgets"]]
    bins = distribution["rows"]
    assert [(row["lower_bound"], row["value"]) for row in bins if row["value"]] == [
        (60, 1),
        (300, 1),
    ]
    assert repeat["unit"] == "seconds"
    assert repeat["rows"][0]["value"] == 120
    assert repeat["rows"][0]["case_count"] == 1

    details = client.post(
        f"{url}/drill",
        headers=headers,
        json={"chart": histogram, "key": bins[-1]["key"]},
    )
    assert details.status_code == 200, details.text
    assert details.json()["items"] == ["001"]

    board = client.put(
        f"{url}/board",
        headers=headers,
        json={
            "revision": 0,
            "widgets": [
                {
                    **widgets[0],
                    "display": "histogram",
                    "layout": {"x": 0, "y": 0, "width": 450, "height": 300},
                }
            ],
        },
    )
    assert board.status_code == 200, board.text
    saved = client.get(f"{url}/board", headers=headers)
    assert saved.json()["widgets"][0]["params"]["route_segment"] == segment

    invalid = {**widgets[0], "params": {**histogram, "route_segment": None}}
    assert (
        client.post(
            f"{url}/query", headers=headers, json={"widgets": [invalid]}
        ).status_code
        == 422
    )


def test_exploration_distinguishes_the_repeated_hour_in_the_journal_timezone(api, auth):
    client, _ = api
    headers, _ = auth
    draft = upload_csv(
        client,
        headers,
        b"Case,Activity,Time\n"
        b"001,Checked,2026-10-25T00:15:00Z\n"
        b"002,Checked,2026-10-25T01:15:00Z\n",
    )
    committed = client.post(
        f"{draft}/commit",
        headers=headers,
        json={**BASIC_REQUEST, "timezone": "Europe/Amsterdam"},
    )
    assert committed.status_code == 201, committed.text
    result = client.post(
        f"{API}/logs/{committed.json()['log_id']}/statistics/query",
        headers=headers,
        json={
            "widgets": [
                {
                    "id": str(uuid4()),
                    "type": "explore",
                    "params": {
                        "source": "events",
                        "group": {"kind": "time", "field": "event.time", "step": 3600},
                    },
                },
                {
                    "id": str(uuid4()),
                    "type": "explore",
                    "params": {
                        "source": "events",
                        "group": {
                            "kind": "time",
                            "field": "event.time",
                            "interval": {"amount": 1, "unit": "day"},
                        },
                    },
                },
            ]
        },
    )
    assert result.status_code == 200, result.text
    rows = result.json()["widgets"][0]["data"]["rows"]
    assert [(row["period_start"], row["value"]) for row in rows] == [
        ("2026-10-25T02:00:00+02:00", 1),
        ("2026-10-25T02:00:00+01:00", 1),
    ]
    assert rows[0]["key"] != rows[1]["key"]
    [day] = result.json()["widgets"][1]["data"]["rows"]
    assert (day["period_start"], day["period_end"], day["value"]) == (
        "2026-10-25T00:00:00+02:00",
        "2026-10-26T00:00:00+01:00",
        2,
    )


@pytest.fixture
def rule_log_url(api, auth):
    client, _ = api
    headers, _ = auth
    content = (
        b"case_id,activity,occurred_at\n"
        b"001,A,2026-12-10T09:00:00Z\n"
        b"001,B,2026-12-10T09:10:00Z\n"
        b"002,B,2026-12-10T10:00:00Z\n"
        b"002,B,2026-12-10T10:01:00Z\n"
        b"002,A,2026-12-10T10:02:00Z\n"
        b"002,B,2026-12-10T10:22:00Z\n"
        b"002,A,2026-12-10T10:23:00Z\n"
        b"002,B,2026-12-10T10:53:00Z\n"
        b"003,B,2026-12-10T11:00:00Z\n"
        b"004,C,2026-12-10T12:00:00Z\n"
        b"004,A,2026-12-10T12:10:00Z\n"
    )
    draft = upload_csv(client, headers, content)
    saved = client.post(f"{draft}/commit", headers=headers, json=BASIC_REQUEST)
    assert saved.status_code == 201, saved.text
    return f"{API}/logs/{saved.json()['log_id']}"


def test_transition_sla_counts_occurrences_and_unique_cases(api, auth, rule_log_url):
    client, _ = api
    headers, _ = auth
    edge = {"from_activity": "A", "to_activity": "B"}
    report = client.post(
        f"{rule_log_url}/transition-sla",
        headers=headers,
        json={"rules": [{**edge, "threshold_seconds": 600}]},
    )
    assert report.status_code == 200, report.text
    assert report.json() == [
        {
            **edge,
            "threshold_seconds": 600,
            "occurrence_count": 3,
            "breach_count": 2,
            "breached_case_count": 1,
        }
    ]
    cases = client.post(
        f"{rule_log_url}/cases/search",
        headers=headers,
        json={"filters": {"transition": {**edge, "exceeds_seconds": 600}}},
    )
    assert cases.status_code == 200, cases.text
    assert [case["case_id"] for case in cases.json()["items"]] == ["002"]


def test_precedence_reports_and_searches_violations_in_same_slice(
    api, auth, rule_log_url
):
    client, _ = api
    headers, _ = auth
    rule = {"required_activity": "A", "dependent_activity": "B"}
    report = client.post(
        f"{rule_log_url}/precedence", headers=headers, json={"rule": rule}
    )
    assert report.status_code == 200, report.text
    assert report.json() == {"evaluated_case_count": 3, "violated_case_count": 2}
    cases = client.post(
        f"{rule_log_url}/cases/search",
        headers=headers,
        json={"filters": {"precedence_violation": rule}},
    )
    assert cases.status_code == 200, cases.text
    assert [case["case_id"] for case in cases.json()["items"]] == ["002", "003"]

    empty_scope = client.post(
        f"{rule_log_url}/precedence",
        headers=headers,
        json={"rule": rule, "filters": {"activity": "C"}},
    )
    assert empty_scope.status_code == 200, empty_scope.text
    assert empty_scope.json() == {"evaluated_case_count": 0, "violated_case_count": 0}


def test_log_activities_lists_distinct_activities_independently_of_the_map(
    api, auth, rule_log_url
):
    client, _ = api
    headers, _ = auth
    response = client.get(f"{rule_log_url}/activities", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json() == ["A", "B", "C"]
