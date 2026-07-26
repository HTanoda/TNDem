from __future__ import annotations

import time
import zipfile

import pytest


def _snapshots_dir(data_dir):
    return data_dir / "snapshots"


def test_daily_backup_creates_zip_with_expected_members(data_dir, monkeypatch):
    monkeypatch.delenv("TNDEM_DISABLE_BACKUP", raising=False)

    cases_dir = data_dir / "cases"
    attachments_dir = data_dir / "attachments"
    cases_dir.mkdir(parents=True, exist_ok=True)
    attachments_dir.mkdir(parents=True, exist_ok=True)
    (cases_dir / "case1.json").write_text("{}", encoding="utf-8")
    (attachments_dir / "file1.bin").write_bytes(b"abc")
    (data_dir / "config.json").write_text("{}", encoding="utf-8")

    from app.core import backup as backup_mod

    backup_mod._daily_backup()

    snap_dir = _snapshots_dir(data_dir)
    zips = sorted(snap_dir.glob("daily_*.zip"))
    assert len(zips) == 1

    expected_name = time.strftime("daily_%Y%m%d.zip")
    assert zips[0].name == expected_name

    with zipfile.ZipFile(zips[0]) as zf:
        names = set(zf.namelist())
    assert "cases/case1.json" in names
    assert "attachments/file1.bin" in names
    assert "config.json" in names


def test_daily_backup_second_call_same_day_still_one_zip(data_dir, monkeypatch):
    monkeypatch.delenv("TNDEM_DISABLE_BACKUP", raising=False)

    cases_dir = data_dir / "cases"
    cases_dir.mkdir(parents=True, exist_ok=True)
    (cases_dir / "case1.json").write_text("{}", encoding="utf-8")

    from app.core import backup as backup_mod

    backup_mod._daily_backup()
    backup_mod._daily_backup()

    snap_dir = _snapshots_dir(data_dir)
    zips = sorted(snap_dir.glob("daily_*.zip"))
    assert len(zips) == 1


def test_daily_backup_rotation_deletes_oldest_when_keep_exceeded(data_dir, monkeypatch):
    monkeypatch.delenv("TNDEM_DISABLE_BACKUP", raising=False)
    monkeypatch.setenv("TNDEM_BACKUP_KEEP", "3")

    snap_dir = _snapshots_dir(data_dir)
    snap_dir.mkdir(parents=True, exist_ok=True)

    old_names = [
        "daily_20260101.zip",
        "daily_20260102.zip",
        "daily_20260103.zip",
        "daily_20260104.zip",
    ]
    for n in old_names:
        with zipfile.ZipFile(snap_dir / n, "w") as zf:
            zf.writestr("dummy.txt", "x")

    from app.core import backup as backup_mod

    backup_mod._daily_backup()

    zips = sorted(p.name for p in snap_dir.glob("daily_*.zip"))
    # keep=3 のうち、今日作成された分 + 直近の既存ファイルのみ残るはず
    assert len(zips) == 3
    assert "daily_20260101.zip" not in zips
