from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(data_dir):
    from app.main import create_app

    return TestClient(create_app())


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


def test_update_records_field_changes(client: TestClient):
    r = client.post("/api/cases", json=_payload(title="旧タイトル"))
    assert r.status_code == 201
    created = r.json()
    cid = created["id"]

    upd = _payload(title="新タイトル", deadline="2026-05-31")
    r2 = client.put(
        f"/api/cases/{cid}",
        json=upd,
        headers={"If-Match": created["updated_at"]},
    )
    assert r2.status_code == 200

    r3 = client.get(f"/api/activity?caseId={cid}")
    assert r3.status_code == 200
    entries = r3.json()["entries"]
    update_entry = next(e for e in entries if e["kind"] == "update")
    changes = update_entry["changes"]
    assert changes is not None

    by_field = {c["field"]: c for c in changes}
    assert by_field["title"]["old"] == "旧タイトル"
    assert by_field["title"]["new"] == "新タイトル"
    assert by_field["deadline"]["old"] == "2026-04-30"
    assert by_field["deadline"]["new"] == "2026-05-31"
