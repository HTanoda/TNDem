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
        "status": "完了",
        "progress_pct": 100,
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


def test_archive_then_list_then_restore(client: TestClient):
    # 2025 完了案件と 2025 進行中案件を作成
    r1 = client.post("/api/cases", json=_payload(fiscal_year=2025, title="完了済", status="完了"))
    assert r1.status_code == 201
    case1_id = r1.json()["id"]

    r2 = client.post("/api/cases", json=_payload(fiscal_year=2025, title="進行中", status="進行中", progress_pct=30))
    assert r2.status_code == 201
    case2_id = r2.json()["id"]

    # 2025 年度をアーカイブ（完了のみ）
    r = client.post("/api/archive/2025")
    assert r.status_code == 200
    body = r.json()
    assert body["fiscal_year"] == 2025
    assert case1_id in body["moved"]
    assert case2_id not in body["moved"]

    # list_cases からは消えている
    r = client.get("/api/cases")
    ids = [c["id"] for c in r.json()]
    assert case1_id not in ids
    assert case2_id in ids

    # archive 一覧に 2025 が出る
    r = client.get("/api/archive")
    assert r.status_code == 200
    years = {y["fiscal_year"]: y["count"] for y in r.json()}
    assert years.get(2025) == 1

    # アーカイブされたケースの一覧
    r = client.get("/api/archive/2025/cases")
    assert r.status_code == 200
    assert len(r.json()) == 1
    assert r.json()[0]["id"] == case1_id

    # 復元
    r = client.post(f"/api/archive/2025/cases/{case1_id}/restore")
    assert r.status_code == 200

    r = client.get("/api/cases")
    ids = [c["id"] for c in r.json()]
    assert case1_id in ids


def test_duplicate_year_shifts_dates_and_resets_status(client: TestClient):
    r = client.post("/api/cases", json=_payload(
        fiscal_year=2025, title="定期案件", status="完了", progress_pct=100,
        start_date="2025-04-01", deadline="2025-05-15",
    ))
    src_id = r.json()["id"]

    r = client.post("/api/year/duplicate", json={
        "source_fiscal_year": 2025,
        "target_fiscal_year": 2026,
        "shift_dates": True,
    })
    assert r.status_code == 200
    created = r.json()["created"]
    assert len(created) == 1
    new = created[0]
    assert new["fiscal_year"] == 2026
    assert new["status"] == "未着手"
    assert new["progress_pct"] == 0
    assert new["start_date"] == "2026-04-01"
    assert new["deadline"] == "2026-05-15"
    assert new["template_of"] == src_id
    assert new["id"] != src_id


def test_duplicate_year_only_templates(client: TestClient):
    r1 = client.post("/api/cases", json=_payload(fiscal_year=2025, title="通常", is_template=False))
    r2 = client.post("/api/cases", json=_payload(fiscal_year=2025, title="定期テンプレ", is_template=True))

    r = client.post("/api/year/duplicate", json={
        "source_fiscal_year": 2025,
        "target_fiscal_year": 2026,
        "only_templates": True,
        "shift_dates": False,
    })
    assert r.status_code == 200
    created = r.json()["created"]
    assert len(created) == 1
    assert created[0]["title"] == "定期テンプレ"


def test_duplicate_year_rejects_same_year(client: TestClient):
    r = client.post("/api/year/duplicate", json={
        "source_fiscal_year": 2025,
        "target_fiscal_year": 2025,
    })
    assert r.status_code == 400


def test_archive_single_case(client: TestClient):
    r = client.post("/api/cases", json=_payload(fiscal_year=2024, title="古い案件", status="完了"))
    case_id = r.json()["id"]

    r = client.post(f"/api/archive/2024/cases/{case_id}")
    assert r.status_code == 200
    assert r.json()["fiscal_year"] == 2024
    assert case_id in r.json()["moved"]

    # アクティブ一覧から消える
    r = client.get("/api/cases")
    assert case_id not in [c["id"] for c in r.json()]


def test_bulk_archive_and_restore(client: TestClient):
    # 3 件作成し、2 件を一括アーカイブ
    ids = []
    for i in range(3):
        r = client.post("/api/cases", json=_payload(
            fiscal_year=2027, title=f"案件{i}", status="完了",
        ))
        ids.append(r.json()["id"])

    # 2 件 + 存在しない 1 件
    target_ids = [ids[0], ids[1], "01ZZZZZZZZZZZZZZZZZZZZZZZZ"]
    r = client.post("/api/archive/2027/bulk_archive", json={"case_ids": target_ids})
    assert r.status_code == 200
    body = r.json()
    assert set(body["moved"]) == {ids[0], ids[1]}
    assert body["failed"] == ["01ZZZZZZZZZZZZZZZZZZZZZZZZ"]

    # アクティブ一覧から消える、archive 一覧に出る
    r = client.get("/api/cases")
    active = [c["id"] for c in r.json()]
    assert ids[0] not in active and ids[1] not in active and ids[2] in active

    r = client.get("/api/archive/2027/cases")
    arc = [c["id"] for c in r.json()]
    assert set(arc) == {ids[0], ids[1]}

    # 一括復元
    r = client.post("/api/archive/2027/bulk_restore", json={"case_ids": [ids[0], ids[1]]})
    assert r.status_code == 200
    body = r.json()
    assert set(body["moved"]) == {ids[0], ids[1]}
    assert body["failed"] == []

    r = client.get("/api/cases")
    active = [c["id"] for c in r.json()]
    assert ids[0] in active and ids[1] in active


def test_duplicate_with_case_ids(client: TestClient):
    """case_ids 指定の複製 (UI のチェックボックス選択フロー)"""
    ids = []
    for i in range(3):
        r = client.post("/api/cases", json=_payload(
            fiscal_year=2025, title=f"選択候補{i}", status="進行中",
        ))
        ids.append(r.json()["id"])

    # 1 件目と 3 件目だけ複製
    r = client.post("/api/year/duplicate", json={
        "source_fiscal_year": 2025,
        "target_fiscal_year": 2026,
        "case_ids": [ids[0], ids[2]],
        "shift_dates": True,
    })
    assert r.status_code == 200
    created = r.json()["created"]
    assert len(created) == 2
    titles = sorted(c["title"] for c in created)
    assert titles == ["選択候補0", "選択候補2"]
    for c in created:
        assert c["fiscal_year"] == 2026
        assert c["status"] == "未着手"
        assert c["progress_pct"] == 0
