from __future__ import annotations

from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.core.dates import business_days_until, is_business_day


# 2026-01-01(木) 02(金) 03(土) 04(日) 05(月) 06(火) 07(水)


def test_is_business_day():
    assert is_business_day(date(2026, 1, 5), set()) is True   # 月
    assert is_business_day(date(2026, 1, 3), set()) is False  # 土
    assert is_business_day(date(2026, 1, 4), set()) is False  # 日
    assert is_business_day(date(2026, 1, 6), {"2026-01-06"}) is False  # 祝日


def test_business_days_same_day():
    assert business_days_until(date(2026, 1, 5), date(2026, 1, 5), set()) == 0


def test_business_days_weekend_skip():
    # 金 → 月: (土,日,月] のうち営業日は月のみ → 1
    assert business_days_until(date(2026, 1, 5), date(2026, 1, 2), set()) == 1


def test_business_days_holiday_skip():
    # 月 → 水、火が祝日: (火,水] のうち営業日は水のみ → 1
    assert business_days_until(
        date(2026, 1, 7), date(2026, 1, 5), {"2026-01-06"}
    ) == 1


def test_business_days_overdue_weekend_only():
    # 土(deadline) → 日(today): (土,日] は日のみで非営業 → n=0 → -1
    assert business_days_until(date(2026, 1, 3), date(2026, 1, 4), set()) == -1


def test_business_days_overdue_counting():
    # 月(deadline) → 水(today): (月,水] = 火,水 → 2 → -2
    assert business_days_until(date(2026, 1, 5), date(2026, 1, 7), set()) == -2


@pytest.fixture
def client(data_dir):
    from app.main import create_app

    return TestClient(create_app())


def test_csv_export_business_day_header(client: TestClient):
    payload = {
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
    r = client.post("/api/cases", json=payload)
    assert r.status_code == 201

    r2 = client.get("/api/cases/export.csv")
    assert r2.status_code == 200
    body = r2.content.decode("utf-8-sig")
    assert "残日数(営業日)" in body
