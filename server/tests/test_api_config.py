from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(data_dir):
    from app.main import create_app

    return TestClient(create_app())


def test_put_config_requires_if_match(client: TestClient):
    r = client.put("/api/config", json={"holidays": ["2026-01-01"]})
    assert r.status_code == 428


def test_put_config_stale_revision_conflict(client: TestClient):
    # 現在の revision を取得
    cur = client.get("/api/config").json()
    rev = cur["revision"]

    # 正しい revision で一度更新 → revision が進む
    r1 = client.put(
        "/api/config",
        json={"holidays": ["2026-01-01"]},
        headers={"If-Match": str(rev)},
    )
    assert r1.status_code == 200
    assert r1.json()["revision"] == rev + 1

    # 古い revision で再度 PUT → 409、detail に current が入る
    r2 = client.put(
        "/api/config",
        json={"holidays": ["2026-05-05"]},
        headers={"If-Match": str(rev)},
    )
    assert r2.status_code == 409
    detail = r2.json()["detail"]
    assert detail["message"] == "conflict"
    assert detail["current"]["revision"] == rev + 1


def test_put_config_invalid_if_match(client: TestClient):
    r = client.put(
        "/api/config",
        json={},
        headers={"If-Match": "abc"},
    )
    assert r.status_code == 400


def test_put_config_happy_path_increments(client: TestClient):
    cur = client.get("/api/config").json()
    rev = cur["revision"]
    r = client.put(
        "/api/config",
        json={"locations": ["本庁"]},
        headers={"If-Match": str(rev)},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["revision"] == rev + 1
    assert body["locations"] == ["本庁"]


def test_me_auto_registration_bumps_revision(client: TestClient):
    before = client.get("/api/config").json()["revision"]
    r = client.get("/api/me")
    assert r.status_code == 200
    after = client.get("/api/config").json()["revision"]
    assert after > before


def test_me_returns_app_version(client: TestClient):
    from app.version import APP_VERSION

    r = client.get("/api/me")
    assert r.status_code == 200
    assert r.json()["version"] == APP_VERSION
