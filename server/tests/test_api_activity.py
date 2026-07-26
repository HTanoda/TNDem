from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(data_dir):
    from app.main import create_app

    app = create_app()
    return TestClient(app)


def _payload(**overrides):
    base = {
        "fiscal_year": 2026,
        "major_category": "総務",
        "minor_category": "例規",
        "category_order": 100,
        "title": "案件A",
        "location": "",
        "start_date": "2026-04-01",
        "deadline": "2026-04-30",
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


def test_activity_records_create_and_filter(client: TestClient):
    r = client.post("/api/cases", json=_payload(title="新規A"))
    assert r.status_code == 201
    cid = r.json()["id"]

    r2 = client.get("/api/activity")
    assert r2.status_code == 200
    body = r2.json()
    assert body["total"] >= 1
    kinds = [e["kind"] for e in body["entries"]]
    assert "create" in kinds

    r3 = client.get(f"/api/activity?caseId={cid}")
    body3 = r3.json()
    assert all(e["case_id"] == cid for e in body3["entries"])

    r4 = client.get("/api/activity?kind=create")
    body4 = r4.json()
    assert all(e["kind"] == "create" for e in body4["entries"])
    assert body4["total"] >= 1


def test_activity_search_q(client: TestClient):
    r = client.post("/api/cases", json=_payload(title="検索可能タイトル"))
    assert r.status_code == 201

    r2 = client.get("/api/activity?q=検索可能")
    body = r2.json()
    assert body["total"] >= 1
    assert any(e["title"] == "検索可能タイトル" for e in body["entries"])


def test_csv_export(client: TestClient):
    r = client.post("/api/cases", json=_payload(title="CSVテスト案件"))
    assert r.status_code == 201

    r2 = client.get("/api/cases/export.csv")
    assert r2.status_code == 200
    assert r2.headers["content-type"].startswith("text/csv")
    body = r2.content.decode("utf-8-sig")
    # ヘッダ行
    assert "案件名" in body
    assert "CSVテスト案件" in body


def test_csv_export_filter(client: TestClient):
    client.post("/api/cases", json=_payload(title="件A", status="完了", progress_pct=100))
    client.post("/api/cases", json=_payload(title="件B", status="未着手"))

    r = client.get("/api/cases/export.csv?status=完了")
    body = r.content.decode("utf-8-sig")
    assert "件A" in body
    assert "件B" not in body
