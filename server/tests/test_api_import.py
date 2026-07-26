from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(data_dir):
    from app.main import create_app

    return TestClient(create_app())


HEADER = "ID,年度,大区分,小区分,区分順序,案件名,場所,開始日,期限,ステータス,進捗(%),重要度,課題,メモ,担当,タグ,マニュアルメモ,テンプレート,テンプレート元ID"


def _csv(rows: list[str]) -> bytes:
    return ("﻿" + "\r\n".join([HEADER] + rows) + "\r\n").encode("utf-8")


def _post_import(client: TestClient, body: bytes, mode: str = "replace", dry_run: bool = False):
    return client.post(
        "/api/cases/import",
        files={"file": ("import.csv", body, "text/csv")},
        data={"mode": mode, "dry_run": "true" if dry_run else "false"},
    )


def test_template_returns_header_only(client):
    r = client.get("/api/cases/import_template.csv")
    assert r.status_code == 200
    body = r.content.decode("utf-8-sig")
    assert body.strip().startswith("ID,年度,大区分")


def test_export_for_import_roundtrip(client):
    # 1件作成 → export → import (replace) で同件を再構築できる
    payload = {
        "fiscal_year": 2026,
        "major_category": "総務",
        "minor_category": "例規",
        "category_order": 100,
        "title": "往復テスト",
        "location": "本庁",
        "start_date": None,
        "deadline": "2026-12-31",
        "status": "進行中",
        "progress_pct": 30,
        "issues": "",
        "memo": "メモ\n複数行",
        "assignees": ["alice", "bob"],
        "tags": ["重要"],
        "template_of": None,
        "is_template": False,
        "manual_notes": "",
        "importance": "高",
    }
    created = client.post("/api/cases", json=payload).json()
    assert created["id"]

    r = client.get("/api/cases/export_for_import.csv")
    assert r.status_code == 200
    csv_bytes = r.content
    assert "往復テスト".encode("utf-8") in csv_bytes

    # replace モードで再インポート → 同 ID で 1 件のみ
    res = _post_import(client, csv_bytes, mode="replace")
    assert res.status_code == 200, res.text
    summary = res.json()
    assert summary["valid_rows"] == 1
    assert summary["created"] == 0
    assert summary["updated"] == 1  # 同 ID なので削除・新規ではなく更新
    assert summary["deleted"] == 0
    assert summary["errors"] == []

    after = client.get("/api/cases").json()
    assert len(after) == 1
    assert after[0]["id"] == created["id"]
    assert after[0]["title"] == "往復テスト"


def test_dry_run_does_not_modify(client):
    body = _csv([",2026,総務,,100,新規案件,,,,未着手,0,中,,,alice,,,,"])
    res = _post_import(client, body, mode="append", dry_run=True)
    assert res.status_code == 200
    assert res.json()["valid_rows"] == 1
    assert client.get("/api/cases").json() == []


def test_validation_errors_are_collected(client):
    rows = [
        ",2026,総務,,100,正しい行,,2026-01-01,2026-12-31,未着手,0,中,,,alice,,,,",
        ",2026,総務,,100,日付逆転,,2026-12-31,2026-01-01,未着手,0,中,,,alice,,,,",  # start > deadline
        ",abc,総務,,100,年度不正,,,,未着手,0,中,,,alice,,,,",  # int parse error
        ",2026,総務,,100,進捗不正,,,,未着手,200,中,,,alice,,,,",  # progress > 100
    ]
    body = _csv(rows)
    res = _post_import(client, body, mode="append")
    assert res.status_code == 200
    summary = res.json()
    assert summary["valid_rows"] == 1
    assert summary["created"] == 1
    assert len(summary["errors"]) == 3
    error_rows = sorted(e["row"] for e in summary["errors"])
    assert error_rows == [3, 4, 5]


def test_replace_mode_deletes_unmentioned(client, make_case):
    from app.core.storage import save_case_new

    a = make_case(title="残るやつ")
    b = make_case(title="消えるやつ")
    save_case_new(a)
    save_case_new(b)

    # a の id だけ含む CSV
    body = _csv([
        f"{a.id},2026,総務,例規,100,残るやつ更新版,,,,未着手,10,中,,,alice,,,,",
    ])
    res = _post_import(client, body, mode="replace")
    assert res.status_code == 200
    summary = res.json()
    assert summary["deleted"] == 1
    assert summary["created"] == 0
    assert summary["updated"] == 1  # 既存 ID は更新扱い

    after = client.get("/api/cases").json()
    assert len(after) == 1
    assert after[0]["id"] == a.id
    assert after[0]["title"] == "残るやつ更新版"


def test_upsert_updates_and_inserts(client, make_case):
    from app.core.storage import save_case_new

    a = make_case(title="更新前")
    save_case_new(a)

    rows = [
        f"{a.id},2026,総務,例規,100,更新後,,,,進行中,50,中,,,alice,,,,",
        ",2026,総務,例規,100,新規追加,,,,未着手,0,中,,,bob,,,,",
    ]
    body = _csv(rows)
    res = _post_import(client, body, mode="upsert")
    assert res.status_code == 200
    summary = res.json()
    assert summary["updated"] == 1
    assert summary["created"] == 1
    assert summary["deleted"] == 0

    after = sorted(client.get("/api/cases").json(), key=lambda x: x["title"])
    assert [c["title"] for c in after] == ["新規追加", "更新後"]


def test_append_ignores_id_column(client, make_case):
    from app.core.storage import save_case_new

    a = make_case(title="既存")
    save_case_new(a)

    body = _csv([
        f"{a.id},2026,総務,例規,100,追加されたやつ,,,,未着手,0,中,,,alice,,,,",
    ])
    res = _post_import(client, body, mode="append")
    assert res.status_code == 200
    summary = res.json()
    assert summary["created"] == 1
    assert summary["updated"] == 0

    titles = sorted(c["title"] for c in client.get("/api/cases").json())
    assert titles == ["既存", "追加されたやつ"]


def test_missing_header_rejected(client):
    body = ("﻿年度,案件名\r\n2026,x\r\n").encode("utf-8")
    res = _post_import(client, body, mode="append")
    assert res.status_code == 400
    assert "必須列" in res.json()["detail"]


def test_unpadded_dates_accepted(client):
    """Excel が書き戻す YYYY/M/D 形式を取り込めること。"""
    body = _csv([
        ",2026,総務,例規,100,スラッシュ区切り,,2026/4/1,2026/12/31,進行中,10,中,,,alice,,,,",
        ",2026,総務,例規,100,ハイフン区切り,,2026-4-1,2026-12-31,進行中,10,中,,,alice,,,,",
    ])
    res = _post_import(client, body, mode="append")
    assert res.status_code == 200
    summary = res.json()
    assert summary["valid_rows"] == 2
    assert summary["created"] == 2
    assert summary["errors"] == []
    titles = sorted(c["title"] for c in client.get("/api/cases").json())
    assert titles == ["スラッシュ区切り", "ハイフン区切り"]


def test_upsert_preserves_attachments_blob(client, make_case, data_dir):
    """upsert で既存案件を更新しても添付実体とメタが維持されること。"""
    from app.core.storage import save_case_new

    a = make_case(title="添付あり")
    save_case_new(a)

    # 添付をアップロード
    up = client.post(
        f"/api/cases/{a.id}/attachments",
        files={"file": ("doc.txt", io.BytesIO(b"content"), "text/plain")},
    )
    assert up.status_code == 201
    aid = up.json()["id"]

    adir = data_dir / "attachments" / a.id
    blob = list(adir.iterdir())[0]
    assert blob.exists()

    # 同 ID を upsert で更新
    body = _csv([
        f"{a.id},2026,総務,例規,100,添付あり更新,,,,進行中,40,中,,,alice,,,,",
    ])
    res = _post_import(client, body, mode="upsert")
    assert res.status_code == 200
    assert res.json()["updated"] == 1

    # 更新後も blob が残り、メタも保持
    assert blob.exists()
    got = client.get(f"/api/cases/{a.id}").json()
    assert got["title"] == "添付あり更新"
    assert len(got["attachments"]) == 1
    assert got["attachments"][0]["id"] == aid
    dl = client.get(f"/api/cases/{a.id}/attachments/{aid}")
    assert dl.status_code == 200
    assert dl.content == b"content"


def test_replace_preserves_existing_and_deletes_unmentioned(client, make_case, data_dir):
    """replace で CSV に載る既存 ID は指示・添付を維持、載らない案件は削除。"""
    from app.core.storage import save_case_new

    keep = make_case(title="維持案件")
    drop = make_case(title="削除案件")
    save_case_new(keep)
    save_case_new(drop)

    # keep に指示と添付を付与
    client.post(
        f"/api/cases/{keep.id}/instructions",
        json={"kind": "指示", "text": "残るべき指示"},
    )
    up = client.post(
        f"/api/cases/{keep.id}/attachments",
        files={"file": ("k.txt", io.BytesIO(b"keepdata"), "text/plain")},
    )
    assert up.status_code == 201
    keep_blob = list((data_dir / "attachments" / keep.id).iterdir())[0]

    # keep の ID のみ含む CSV で replace
    body = _csv([
        f"{keep.id},2026,総務,例規,100,維持案件更新版,,,,進行中,20,中,,,alice,,,,",
    ])
    res = _post_import(client, body, mode="replace")
    assert res.status_code == 200
    summary = res.json()
    assert summary["updated"] == 1
    assert summary["created"] == 0
    assert summary["deleted"] == 1

    # keep は残り、指示・添付が維持されている
    got = client.get(f"/api/cases/{keep.id}").json()
    assert got["title"] == "維持案件更新版"
    assert len(got["instructions"]) == 1
    assert got["instructions"][0]["text"] == "残るべき指示"
    assert len(got["attachments"]) == 1
    assert keep_blob.exists()

    # drop は削除された
    assert client.get(f"/api/cases/{drop.id}").status_code == 404
    assert not (data_dir / "attachments" / drop.id).exists()

    after = client.get("/api/cases").json()
    assert len(after) == 1
    assert after[0]["id"] == keep.id


def test_replace_creates_snapshot(client, make_case, data_dir):
    from app.core.storage import save_case_new

    save_case_new(make_case(title="バックアップ対象"))
    body = _csv([",2026,総務,例規,100,後継,,,,未着手,0,中,,,alice,,,,"])
    res = _post_import(client, body, mode="replace")
    assert res.status_code == 200
    snap = res.json()["snapshot_path"]
    assert snap is not None
    assert "snapshots" in snap.replace("\\", "/")
    assert (data_dir / "snapshots").exists()
    assert any(p.suffix == ".zip" for p in (data_dir / "snapshots").iterdir())
