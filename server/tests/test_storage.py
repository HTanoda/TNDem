from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone

import pytest


def test_save_new_and_load(data_dir, make_case):
    from app.core import storage

    c = make_case(title="最初の案件")
    storage.save_case_new(c)

    loaded = storage.load_case(c.id)
    assert loaded.id == c.id
    assert loaded.title == "最初の案件"


def test_save_new_rejects_duplicate(data_dir, make_case):
    from app.core import storage

    c = make_case()
    storage.save_case_new(c)
    with pytest.raises(ValueError):
        storage.save_case_new(c)


def test_load_missing_raises(data_dir):
    from app.core import storage

    with pytest.raises(storage.NotFoundError):
        storage.load_case("nonexistent-id")


def test_update_with_matching_if_match(data_dir, make_case):
    from app.core import storage

    c = make_case(title="before")
    storage.save_case_new(c)

    original_ts = c.updated_at
    c.title = "after"
    saved = storage.save_case_update(c, if_match=original_ts)

    assert saved.title == "after"
    assert saved.updated_at > original_ts
    # 再読込で永続化を確認
    assert storage.load_case(c.id).title == "after"


def test_consecutive_updates_strictly_increase_updated_at(data_dir, make_case):
    """連続更新でも updated_at が厳密に単調増加する（高速マシンでの同時刻を回避）。"""
    from app.core import storage

    c = make_case(title="v1")
    storage.save_case_new(c)

    t0 = c.updated_at
    c.title = "v2"
    saved1 = storage.save_case_update(c, if_match=t0)
    assert saved1.updated_at > t0

    def _mut(case):
        case.title = "v3"

    saved2 = storage.mutate_case(c.id, _mut)
    assert saved2.updated_at > saved1.updated_at
    assert storage.load_case(c.id).title == "v3"


def test_mutate_case_missing_raises(data_dir, make_case):
    from app.core import storage

    with pytest.raises(storage.NotFoundError):
        storage.mutate_case("nonexistent-id", lambda c: None)


def test_save_case_overwrite_no_if_match(data_dir, make_case):
    """save_case_overwrite は if_match チェックなしで既存ファイルを上書きする。"""
    from app.core import storage

    c = make_case(title="orig")
    storage.save_case_new(c)

    c.title = "overwritten"
    storage.save_case_overwrite(c)
    assert storage.load_case(c.id).title == "overwritten"


def test_update_conflict_on_stale_if_match(data_dir, make_case):
    from app.core import storage

    c = make_case()
    storage.save_case_new(c)

    # 先に 1 回更新して updated_at を進める
    c.title = "v2"
    storage.save_case_update(c, if_match=c.updated_at)

    # 古い if_match で更新しようとすると 409 相当
    stale = datetime(2000, 1, 1)
    c.title = "v3"
    with pytest.raises(storage.ConflictError):
        storage.save_case_update(c, if_match=stale)


def test_update_missing_case_raises(data_dir, make_case):
    from app.core import storage

    c = make_case()
    # 未保存の case を更新しようとすると NotFound
    with pytest.raises(storage.NotFoundError):
        storage.save_case_update(c, if_match=c.updated_at)


def test_delete_case(data_dir, make_case):
    from app.core import storage

    c = make_case()
    storage.save_case_new(c)
    storage.delete_case(c.id)

    with pytest.raises(storage.NotFoundError):
        storage.load_case(c.id)
    # 冪等: 削除済みを再度消してもエラーにならない
    storage.delete_case(c.id)


def test_list_summaries_ordering_and_fields(data_dir, make_case):
    from app.core import storage

    c1 = make_case(title="A", start_date=date(2026, 4, 1), deadline=date(2026, 4, 10))
    c2 = make_case(title="B", start_date=date(2026, 5, 1), deadline=date(2026, 5, 10))
    storage.save_case_new(c1)
    storage.save_case_new(c2)

    items = storage.list_summaries()
    assert len(items) == 2
    titles = {s.title for s in items}
    assert titles == {"A", "B"}
    # CaseSummary 固有フィールドが埋まっている
    for s in items:
        assert s.fiscal_year == 2026
        assert isinstance(s.assignees, list)


def test_replace_assignee_everywhere(data_dir, make_case):
    from app.core import storage

    c1 = make_case(assignees=["alice", "bob"])
    c2 = make_case(assignees=["bob"])
    c3 = make_case(assignees=["carol"])
    for c in (c1, c2, c3):
        storage.save_case_new(c)

    # alice を bob に統合
    replaced = storage.replace_assignee_everywhere("alice", "bob")
    assert replaced == 1

    updated1 = storage.load_case(c1.id)
    assert updated1.assignees == ["bob"]  # 重複除去
    assert storage.load_case(c2.id).assignees == ["bob"]
    assert storage.load_case(c3.id).assignees == ["carol"]


def test_replace_assignee_noop_when_same(data_dir, make_case):
    from app.core import storage

    c = make_case(assignees=["alice"])
    storage.save_case_new(c)
    assert storage.replace_assignee_everywhere("alice", "alice") == 0


def test_ensure_user_registered(data_dir):
    from app.core import storage

    doc = storage.ensure_user_registered("newbie")
    assert any(u.login == "newbie" for u in doc.users)

    # 二度呼んでも重複しない
    doc = storage.ensure_user_registered("newbie")
    logins = [u.login for u in doc.users]
    assert logins.count("newbie") == 1


def test_atomic_write_does_not_leave_tempfile(data_dir, make_case):
    from app.core import storage

    c = make_case()
    storage.save_case_new(c)

    cases_dir = data_dir / "cases"
    stray = [p for p in cases_dir.iterdir() if p.name.startswith(".tmp-")]
    assert stray == []


def test_list_summaries_cache_reuses_unchanged(data_dir, make_case, monkeypatch):
    """mtime/size が変わらなければ JSON 再パースをスキップする。"""
    from app.core import storage

    c1 = make_case(title="A")
    c2 = make_case(title="B")
    storage.save_case_new(c1)
    storage.save_case_new(c2)

    # 一度呼んでキャッシュを温める
    first = storage.list_summaries()
    assert {s.title for s in first} == {"A", "B"}

    # 以降 _read_json が呼ばれたら失敗させる
    def _boom(*args, **kwargs):
        raise AssertionError("cache miss: _read_json was called")

    monkeypatch.setattr(storage, "_read_json", _boom)

    second = storage.list_summaries()
    assert {s.title for s in second} == {"A", "B"}


def test_list_summaries_detects_external_mtime_change(data_dir, make_case):
    """別プロセスが書き換えた想定でファイルを直接上書きしても検知する。"""
    import json
    import os
    import time

    from app.core import storage

    c = make_case(title="old")
    storage.save_case_new(c)
    assert storage.list_summaries()[0].title == "old"

    # プロセス内キャッシュは mtime 変化を拾う必要があるので、
    # cases.json をキャッシュ経由せず直接書き換える
    path = data_dir / "cases" / f"{c.id}.json"
    raw = json.loads(path.read_text(encoding="utf-8"))
    raw["title"] = "new"
    # mtime が確実に変わるよう少し待つ
    time.sleep(0.02)
    path.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    # 明示的に mtime を進めて、粒度の粗い FS でも差が出るようにする
    now = time.time()
    os.utime(path, (now + 1, now + 1))

    refreshed = storage.list_summaries()
    assert refreshed[0].title == "new"


def test_list_summaries_drops_deleted_file_from_cache(data_dir, make_case):
    from app.core import storage

    c1 = make_case(title="keep")
    c2 = make_case(title="remove")
    storage.save_case_new(c1)
    storage.save_case_new(c2)
    assert len(storage.list_summaries()) == 2

    # 直接ファイル削除（別プロセスが消した想定）
    (data_dir / "cases" / f"{c2.id}.json").unlink()

    after = storage.list_summaries()
    assert {s.title for s in after} == {"keep"}


def test_written_json_is_utf8_without_bom(data_dir, make_case):
    from app.core import storage

    c = make_case(title="日本語タイトル")
    storage.save_case_new(c)

    raw = (data_dir / "cases" / f"{c.id}.json").read_bytes()
    assert not raw.startswith(b"\xef\xbb\xbf")
    data = json.loads(raw.decode("utf-8"))
    assert data["title"] == "日本語タイトル"
