import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine, select

from app.api.deps import get_db
from app.core.config import settings
from app.main import app
from app.models import ImportDraft

API = settings.API_V1_STR
CSV = ("case_id,activity,occurred_at\n001,Создана,2026-12-11T10:00:00Z\n").encode()
EMAIL = "import-test@example.com"
PASSWORD = "local-test-password"


@pytest.fixture
def api(tmp_path, monkeypatch):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'api.sqlite3'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)

    def test_db():
        with Session(engine) as session:
            yield session

    monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
    try:
        with TestClient(app) as client:
            yield client, engine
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
        ("sample.xlsx", CSV, 1000, 415, "unsupported_file_format"),
        ("empty.csv", b"", 1000, 422, "invalid_file"),
        ("blank.csv", b" \n\t", 1000, 422, "invalid_file"),
        ("large.csv", b"x" * 65, 64, 413, "file_too_large"),
    ],
    ids=["unsupported-extension", "empty-file", "blank-file", "oversize-file"],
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
        assert {"users", "import_drafts", "alembic_version"} <= tables
        keys = db.execute("PRAGMA foreign_key_list(import_drafts)").fetchall()
        assert any(row[2:5] == ("users", "owner_id", "id") for row in keys)
