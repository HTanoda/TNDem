from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path

from .config import get_settings


def run_daily_backup_async() -> None:
    """日次バックアップをバックグラウンドスレッドで開始する。例外は投げない。"""
    try:
        t = threading.Thread(target=_daily_backup, daemon=True)
        t.start()
    except Exception:
        pass


def _daily_backup() -> None:
    """当日分のバックアップ zip を作成し、古い世代を削除する。

    - TNDEM_DISABLE_BACKUP=1 なら何もしない。
    - TNDEM_BACKUP_KEEP (既定 14) 世代を残す。0 以下なら何もしない。
    - 同一ファイル名の zip が既にあれば作成をスキップし、世代整理だけ行う。
    - 同じ共有ドライブ上の他クライアントと同時実行してもクラッシュしない
      よう、一時ファイルに書き出してから os.replace で置き換える。
    """
    try:
        if os.environ.get("TNDEM_DISABLE_BACKUP") == "1":
            return

        try:
            keep = int(os.environ.get("TNDEM_BACKUP_KEEP", "14"))
        except ValueError:
            keep = 14
        if keep <= 0:
            return

        settings = get_settings()
        data_dir = settings.data_dir
        snapshots_dir = data_dir / "snapshots"
        snapshots_dir.mkdir(parents=True, exist_ok=True)

        name = time.strftime("daily_%Y%m%d.zip")
        final_path = snapshots_dir / name

        if not final_path.exists():
            _build_zip(data_dir, snapshots_dir, final_path)

        _rotate(snapshots_dir, keep)
    except Exception as e:
        print(f"[TNDem] バックアップ失敗: {e}", file=sys.stderr)


def _build_zip(data_dir: Path, snapshots_dir: Path, final_path: Path) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix="daily_", suffix=".zip.tmp", dir=str(snapshots_dir))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            _add_tree(zf, data_dir / "cases", "cases")
            _add_tree(zf, data_dir / "attachments", "attachments")
            config_path = data_dir / "config.json"
            if config_path.exists():
                try:
                    zf.write(config_path, arcname="config.json")
                except Exception:
                    pass
        os.replace(tmp_path, final_path)
    finally:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except Exception:
            pass


def _add_tree(zf: zipfile.ZipFile, src_dir: Path, arc_prefix: str) -> None:
    if not src_dir.exists():
        return
    for path in src_dir.rglob("*"):
        if not path.is_file():
            continue
        try:
            rel = path.relative_to(src_dir).as_posix()
            zf.write(path, arcname=f"{arc_prefix}/{rel}")
        except Exception:
            continue


def _rotate(snapshots_dir: Path, keep: int) -> None:
    files = sorted(snapshots_dir.glob("daily_*.zip"))
    excess = len(files) - keep
    if excess <= 0:
        return
    for old in files[:excess]:
        try:
            old.unlink()
        except Exception:
            pass
