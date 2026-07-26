from __future__ import annotations

import io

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


def _create_case(client, **kw):
    r = client.post("/api/cases", json=_payload(**kw))
    assert r.status_code == 201
    return r.json()


def test_upload_list_download_delete(client: TestClient, data_dir):
    case = _create_case(client)
    cid = case["id"]

    # アップロード
    payload = b"hello world\n" * 100
    r = client.post(
        f"/api/cases/{cid}/attachments",
        files={"file": ("memo.txt", io.BytesIO(payload), "text/plain")},
    )
    assert r.status_code == 201
    att = r.json()
    assert att["name"] == "memo.txt"
    assert att["size"] == len(payload)
    aid = att["id"]

    # case 経由で attachments が見える
    r2 = client.get(f"/api/cases/{cid}")
    assert r2.status_code == 200
    assert len(r2.json()["attachments"]) == 1

    # 実体ファイルが attachments_dir に存在
    adir = data_dir / "attachments" / cid
    files = list(adir.iterdir())
    assert len(files) == 1
    assert payload in files[0].read_bytes()

    # ダウンロード
    r3 = client.get(f"/api/cases/{cid}/attachments/{aid}")
    assert r3.status_code == 200
    assert r3.content == payload

    # 削除
    r4 = client.delete(f"/api/cases/{cid}/attachments/{aid}")
    assert r4.status_code == 204
    r5 = client.get(f"/api/cases/{cid}")
    assert r5.json()["attachments"] == []
    assert not files[0].exists()


def test_filename_sanitization(client: TestClient, data_dir):
    cid = _create_case(client)["id"]
    # パストラバーサル攻撃を試みる
    r = client.post(
        f"/api/cases/{cid}/attachments",
        files={"file": ("../../etc/passwd", io.BytesIO(b"x"), "text/plain")},
    )
    assert r.status_code == 201
    att = r.json()
    assert "/" not in att["name"]
    assert ".." not in att["name"] or att["name"].startswith("_")
    # 実ファイルは attachments/<cid>/ 配下に居る
    adir = data_dir / "attachments" / cid
    assert any(adir.iterdir())


def test_size_limit(client: TestClient, monkeypatch):
    monkeypatch.setenv("TNDEM_ATTACH_MAX_FILE_MB", "0")  # 念のため
    # 上限を強制する別の方法: settings を直接書き換え
    from app.core.config import get_settings

    settings = get_settings()
    settings.attach_max_file_mb = 1  # 1 MB

    cid = _create_case(client)["id"]
    big = b"x" * (2 * 1024 * 1024)
    r = client.post(
        f"/api/cases/{cid}/attachments",
        files={"file": ("big.bin", io.BytesIO(big), "application/octet-stream")},
    )
    assert r.status_code == 413


def test_archive_moves_attachments(client: TestClient, data_dir):
    cid = _create_case(client, fiscal_year=2025, status="完了", progress_pct=100)["id"]

    r = client.post(
        f"/api/cases/{cid}/attachments",
        files={"file": ("a.txt", io.BytesIO(b"hello"), "text/plain")},
    )
    assert r.status_code == 201

    # アーカイブ実行
    r2 = client.post(f"/api/archive/2025/cases/{cid}")
    assert r2.status_code == 200

    # active 側からは消えている
    assert not (data_dir / "attachments" / cid).exists()
    # archive 側に移動
    arch = data_dir / "archive" / "2025" / "attachments" / cid
    assert arch.exists()
    assert any(arch.iterdir())

    # 復元すると active 側に戻る
    r3 = client.post(f"/api/archive/2025/cases/{cid}/restore")
    assert r3.status_code == 200
    assert (data_dir / "attachments" / cid).exists()
    assert not arch.exists()


def test_delete_case_removes_attachments(client: TestClient, data_dir):
    cid = _create_case(client)["id"]
    client.post(
        f"/api/cases/{cid}/attachments",
        files={"file": ("a.txt", io.BytesIO(b"hi"), "text/plain")},
    )
    assert (data_dir / "attachments" / cid).exists()

    r = client.delete(f"/api/cases/{cid}")
    assert r.status_code == 204
    assert not (data_dir / "attachments" / cid).exists()
