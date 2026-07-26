from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(data_dir):
    from app.main import create_app

    app = create_app()
    return TestClient(app)


def _minimal_payload(**overrides):
    base = {
        "fiscal_year": 2026,
        "major_category": "総務",
        "minor_category": "例規",
        "category_order": 100,
        "title": "API 経由の案件",
        "location": "",
        "start_date": None,
        "deadline": None,
        "status": "未着手",
        "progress_pct": 0,
        "issues": "",
        "memo": "",
        "assignees": ["alice"],
        "tags": [],
        "template_of": None,
        "is_template": False,
        "manual_notes": "",
    }
    base.update(overrides)
    return base


def test_create_sets_etag_and_returns_case(client):
    resp = client.post("/api/cases", json=_minimal_payload())
    assert resp.status_code == 201
    assert "ETag" in resp.headers
    body = resp.json()
    assert body["id"]
    assert body["title"] == "API 経由の案件"


def test_get_returns_etag(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()
    resp = client.get(f"/api/cases/{created['id']}")
    assert resp.status_code == 200
    assert resp.headers["ETag"] == created["updated_at"]


def test_put_without_if_match_rejected(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()
    resp = client.put(f"/api/cases/{created['id']}", json=_minimal_payload(title="x"))
    assert resp.status_code == 428


def test_put_with_matching_if_match_succeeds(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()
    etag = created["updated_at"]
    resp = client.put(
        f"/api/cases/{created['id']}",
        json=_minimal_payload(title="更新後"),
        headers={"If-Match": etag},
    )
    assert resp.status_code == 200
    assert resp.json()["title"] == "更新後"
    # updated_at が進んでいる
    assert resp.json()["updated_at"] > etag


def test_put_with_stale_if_match_returns_409_with_current(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()

    # 1 回目の更新で updated_at を進める
    first = client.put(
        f"/api/cases/{created['id']}",
        json=_minimal_payload(title="v2"),
        headers={"If-Match": created["updated_at"]},
    )
    assert first.status_code == 200

    # 古い ETag で再度更新 → 409、本文に current が入る
    conflict = client.put(
        f"/api/cases/{created['id']}",
        json=_minimal_payload(title="v3"),
        headers={"If-Match": created["updated_at"]},
    )
    assert conflict.status_code == 409
    detail = conflict.json()["detail"]
    assert detail["message"] == "conflict"
    assert detail["current"]["title"] == "v2"


def test_put_invalid_if_match_returns_400(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()
    resp = client.put(
        f"/api/cases/{created['id']}",
        json=_minimal_payload(title="x"),
        headers={"If-Match": "not-a-datetime"},
    )
    assert resp.status_code == 400


def test_delete_returns_204_and_removes_case(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()
    assert client.delete(f"/api/cases/{created['id']}").status_code == 204
    assert client.get(f"/api/cases/{created['id']}").status_code == 404


def test_status_transition_sets_completed_at(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()
    resp = client.put(
        f"/api/cases/{created['id']}",
        json=_minimal_payload(title=created["title"], status="完了", progress_pct=100),
        headers={"If-Match": created["updated_at"]},
    )
    assert resp.status_code == 200
    assert resp.json()["completed_at"] is not None

    # 完了を解除したら completed_at が None に戻る
    step2 = resp.json()
    resp2 = client.put(
        f"/api/cases/{created['id']}",
        json=_minimal_payload(title=created["title"], status="進行中", progress_pct=80),
        headers={"If-Match": step2["updated_at"]},
    )
    assert resp2.status_code == 200
    assert resp2.json()["completed_at"] is None


def test_add_instruction(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()
    resp = client.post(
        f"/api/cases/{created['id']}/instructions",
        json={"kind": "指示", "text": "作業を開始してください"},
    )
    assert resp.status_code == 200
    instructions = resp.json()["instructions"]
    assert len(instructions) == 1
    assert instructions[0]["text"] == "作業を開始してください"
    assert instructions[0]["kind"] == "指示"


def test_update_instruction_by_owner(client, monkeypatch):
    monkeypatch.setenv("USERNAME", "alice")
    created = client.post("/api/cases", json=_minimal_payload()).json()
    client.post(
        f"/api/cases/{created['id']}/instructions",
        json={"kind": "指示", "text": "原文"},
    )
    resp = client.put(
        f"/api/cases/{created['id']}/instructions/0",
        json={"kind": "報告", "text": "編集後"},
    )
    assert resp.status_code == 200
    inst = resp.json()["instructions"][0]
    assert inst["text"] == "編集後"
    assert inst["kind"] == "報告"
    assert inst["edited_at"] is not None


def test_update_instruction_by_other_user_forbidden(client, monkeypatch):
    monkeypatch.setenv("USERNAME", "alice")
    created = client.post("/api/cases", json=_minimal_payload()).json()
    client.post(
        f"/api/cases/{created['id']}/instructions",
        json={"kind": "指示", "text": "alice の投稿"},
    )
    monkeypatch.setenv("USERNAME", "bob")
    resp = client.put(
        f"/api/cases/{created['id']}/instructions/0",
        json={"kind": "指示", "text": "勝手に編集"},
    )
    assert resp.status_code == 403


def test_delete_instruction_by_owner(client, monkeypatch):
    monkeypatch.setenv("USERNAME", "alice")
    created = client.post("/api/cases", json=_minimal_payload()).json()
    client.post(
        f"/api/cases/{created['id']}/instructions",
        json={"kind": "指示", "text": "削除予定"},
    )
    resp = client.delete(f"/api/cases/{created['id']}/instructions/0")
    assert resp.status_code == 200
    assert resp.json()["instructions"] == []


def test_delete_instruction_by_other_user_forbidden(client, monkeypatch):
    monkeypatch.setenv("USERNAME", "alice")
    created = client.post("/api/cases", json=_minimal_payload()).json()
    client.post(
        f"/api/cases/{created['id']}/instructions",
        json={"kind": "指示", "text": "alice"},
    )
    monkeypatch.setenv("USERNAME", "bob")
    resp = client.delete(f"/api/cases/{created['id']}/instructions/0")
    assert resp.status_code == 403


def test_delete_instruction_out_of_range(client):
    created = client.post("/api/cases", json=_minimal_payload()).json()
    resp = client.delete(f"/api/cases/{created['id']}/instructions/5")
    assert resp.status_code == 404


def test_window_returns_active_and_archived(client):
    a = client.post(
        "/api/cases",
        json=_minimal_payload(title="アクティブ", fiscal_year=2025, deadline="2025-04-15", status="未着手"),
    ).json()
    b = client.post(
        "/api/cases",
        json=_minimal_payload(title="アーカイブ予定", fiscal_year=2025, deadline="2025-04-20", status="完了"),
    ).json()
    # b をアーカイブ
    archive_resp = client.post(f"/api/archive/2025/cases/{b['id']}")
    assert archive_resp.status_code == 200

    resp = client.get("/api/cases/window", params={"from": "2025-04-01", "to": "2025-04-30"})
    assert resp.status_code == 200
    titles = {(r["title"], r["archived_year"]) for r in resp.json()}
    assert ("アクティブ", None) in titles
    assert ("アーカイブ予定", 2025) in titles
    _ = a  # keep reference

    resp2 = client.get(
        "/api/cases/window",
        params={"from": "2025-04-01", "to": "2025-04-30", "include_archived": "false"},
    )
    titles2 = {r["title"] for r in resp2.json()}
    assert "アクティブ" in titles2
    assert "アーカイブ予定" not in titles2


def test_get_archived_case_returns_x_archived_year_header(client):
    created = client.post(
        "/api/cases",
        json=_minimal_payload(title="archived", fiscal_year=2025, status="完了", deadline="2025-04-15"),
    ).json()
    client.post(f"/api/archive/2025/cases/{created['id']}")
    resp = client.get(f"/api/cases/{created['id']}")
    assert resp.status_code == 200
    assert resp.headers.get("X-Archived-Year") == "2025"
    assert resp.json()["title"] == "archived"
