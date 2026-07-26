from __future__ import annotations

import io
from datetime import date

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(data_dir):
    from app.main import create_app

    app = create_app()
    return TestClient(app)


def _seed(client, **overrides):
    payload = {
        "fiscal_year": 2026,
        "major_category": "総務",
        "minor_category": "例規",
        "category_order": 100,
        "title": "計画策定",
        "location": "",
        "start_date": "2026-04-01",
        "deadline": "2026-06-30",
        "status": "進行中",
        "progress_pct": 40,
        "issues": "",
        "memo": "",
        "assignees": ["alice"],
        "tags": [],
        "template_of": None,
        "is_template": False,
        "manual_notes": "",
    }
    payload.update(overrides)
    return client.post("/api/cases", json=payload).json()


def test_gantt_groups_by_major(client):
    _seed(client, title="A", major_category="総務")
    _seed(client, title="B", major_category="財政")

    resp = client.get("/api/gantt?groupBy=major")
    assert resp.status_code == 200
    body = resp.json()
    keys = {g["key"] for g in body["groups"]}
    assert {"総務", "財政"}.issubset(keys)


def test_export_xlsx_returns_valid_workbook(client):
    _seed(client, title="案件1", start_date="2026-04-01", deadline="2026-05-01")
    _seed(client, title="案件2", start_date="2026-07-01", deadline="2026-08-01",
          major_category="財政", minor_category="予算")

    resp = client.get("/api/gantt/export.xlsx?fiscalYear=2026")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert "attachment" in resp.headers["content-disposition"]

    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(resp.content))
    assert wb.sheetnames == ["案件一覧", "月次ビュー", "週次ビュー", "日次ビュー", "担当別サマリ"]

    ws = wb["案件一覧"]
    # ヘッダ + 2 行
    assert ws.max_row == 3
    # 案件名列（4 列目）に入っている
    titles = {ws.cell(row=r, column=4).value for r in range(2, ws.max_row + 1)}
    assert titles == {"案件1", "案件2"}
    # オートフィルタと固定ウィンドウ
    assert ws.auto_filter.ref is not None
    assert ws.freeze_panes == "E2"

    # 月次ビューで該当月に色塗りされている（fill が None でない）
    ws2 = wb["月次ビュー"]
    # 1 行目タイトル、2 行目ヘッダ、3 行目以降データ
    # 固定 6 列（大区分/小区分/案件名/重要度/担当/進捗%）の後に月列が続く
    # 案件1 は 4 月〜5 月 → 列 7（4月）と列 8（5月）に塗り
    c4 = ws2.cell(row=3, column=7)
    c5 = ws2.cell(row=3, column=8)
    assert c4.fill.fgColor.rgb not in (None, "00000000")
    assert c5.fill.fgColor.rgb not in (None, "00000000")
    # 重要度列（4 列目）に「中」が既定で入っている
    assert ws2.cell(row=3, column=4).value in ("高", "中", "低")

    # サマリの担当者数
    ws3 = wb["担当別サマリ"]
    names = [ws3.cell(row=r, column=1).value for r in range(2, ws3.max_row + 1)]
    assert "alice" in names


def test_export_xlsx_empty_is_still_valid(client):
    resp = client.get("/api/gantt/export.xlsx")
    assert resp.status_code == 200
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(resp.content))
    assert "案件一覧" in wb.sheetnames


def test_export_xlsx_with_from_to_narrow_range(client):
    """短い期間指定では日次ビューが実体、月次/週次は 1 ヶ月分だけ。"""
    _seed(client, title="今月", start_date="2026-04-10", deadline="2026-04-20")
    _seed(client, title="来月", start_date="2026-05-10", deadline="2026-05-20")

    resp = client.get("/api/gantt/export.xlsx?from=2026-04-01&to=2026-04-30")
    assert resp.status_code == 200

    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(resp.content))

    # 月次ビューのヘッダ行に 4 月だけが出ている（固定 6 列の後に月列）
    m_ws = wb["月次ビュー"]
    month_headers = [
        m_ws.cell(row=2, column=c).value
        for c in range(7, m_ws.max_column + 1)
        if m_ws.cell(row=2, column=c).value
    ]
    assert month_headers == ["2026/04"]

    # 日次ビュー: 30 日分のデータ行と、案件は「今月」だけ
    d_ws = wb["日次ビュー"]
    titles = {d_ws.cell(row=r, column=3).value for r in range(4, d_ws.max_row + 1)}
    assert titles == {"今月"}


def test_export_xlsx_long_range_skips_daily_view(client):
    """期間が 90 日を超えると日次ビューは省略（案内シートのみ）。"""
    _seed(client, title="A", start_date="2026-04-01", deadline="2026-04-10")

    resp = client.get("/api/gantt/export.xlsx?from=2026-04-01&to=2027-03-31")
    assert resp.status_code == 200

    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(resp.content))
    d_ws = wb["日次ビュー"]
    # 省略案内はセル A3 に入っている
    assert "省略" in str(d_ws.cell(row=3, column=1).value)


def test_export_xlsx_rejects_inverted_range(client):
    resp = client.get("/api/gantt/export.xlsx?from=2026-05-01&to=2026-04-01")
    assert resp.status_code == 400


def test_export_xlsx_rejects_too_long_range(client):
    resp = client.get("/api/gantt/export.xlsx?from=2020-01-01&to=2026-12-31")
    assert resp.status_code == 400


def test_gantt_importance_filter(client):
    """importance=high / high_mid フィルタが list / export 両方で効く。"""
    _seed(client, title="高優先", importance="高")
    _seed(client, title="中普通", importance="中")
    _seed(client, title="低余裕", importance="低")

    def _titles(resp_json):
        return {b["title"] for g in resp_json["groups"] for b in g["bars"]}

    all_resp = client.get("/api/gantt").json()
    assert _titles(all_resp) == {"高優先", "中普通", "低余裕"}

    high_resp = client.get("/api/gantt?importance=high").json()
    assert _titles(high_resp) == {"高優先"}

    hm_resp = client.get("/api/gantt?importance=high_mid").json()
    assert _titles(hm_resp) == {"高優先", "中普通"}

    # export でも importance が効く（案件一覧シートの件数で確認）
    from openpyxl import load_workbook
    resp = client.get("/api/gantt/export.xlsx?importance=high")
    wb = load_workbook(io.BytesIO(resp.content))
    ws = wb["案件一覧"]
    # ヘッダ1行 + データ1行
    assert ws.max_row == 2
    assert ws.cell(row=2, column=4).value == "高優先"
