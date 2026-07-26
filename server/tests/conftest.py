from __future__ import annotations

import os
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

# server/ をパスに入れて `app.*` を import 可能にする
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    """テストごとに独立したデータディレクトリを用意し、設定キャッシュを破棄する。"""
    monkeypatch.setenv("TNDEM_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TNDEM_DISABLE_BACKUP", "1")

    from app.core import config as config_mod
    from app.core import storage as storage_mod

    config_mod.get_settings.cache_clear()
    # storage 側のインデックスキャッシュもリセット
    if hasattr(storage_mod, "_reset_index_cache"):
        storage_mod._reset_index_cache()

    yield tmp_path

    config_mod.get_settings.cache_clear()
    if hasattr(storage_mod, "_reset_index_cache"):
        storage_mod._reset_index_cache()


def _now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


@pytest.fixture
def make_case():
    """最小限のフィールドを埋めた Case を生成するファクトリ。"""
    from app.core.models import Case
    from ulid import ULID

    def _factory(**overrides):
        now = _now_naive()
        base = dict(
            id=str(ULID()),
            fiscal_year=2026,
            major_category="総務",
            minor_category="例規",
            category_order=100,
            title="テスト案件",
            location="",
            start_date=None,
            deadline=None,
            status="未着手",
            progress_pct=0,
            issues="",
            memo="",
            assignees=["alice"],
            tags=[],
            template_of=None,
            is_template=False,
            manual_notes="",
            instructions=[],
            created_at=now,
            created_by="alice",
            updated_at=now,
            updated_by="alice",
            completed_at=None,
        )
        base.update(overrides)
        return Case(**base)

    return _factory
