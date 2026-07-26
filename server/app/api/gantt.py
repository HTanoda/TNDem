from __future__ import annotations

import io
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from ..core.dates import business_days_until
from ..core.models import CaseSummary
from ..core.storage import list_summaries, load_config_doc

router = APIRouter(prefix="/api/gantt", tags=["gantt"])

GroupBy = Literal["major", "minor", "assignee", "none"]
ImportanceFilter = Literal["high", "high_mid"]


def _filter_by_importance(items, importance: str | None):
    if importance == "high":
        return [i for i in items if i.importance == "高"]
    if importance == "high_mid":
        return [i for i in items if i.importance in ("高", "中")]
    return items


class GanttBar(BaseModel):
    case_id: str
    title: str
    start: date | None
    end: date | None
    progress_pct: int
    status: str
    assignees: list[str] = []
    importance: str = "中"


class GanttGroup(BaseModel):
    key: str
    label: str
    bars: list[GanttBar]


class GanttResponse(BaseModel):
    group_by: GroupBy
    groups: list[GanttGroup]


@router.get("", response_model=GanttResponse)
def get_gantt(
    group_by: GroupBy = Query("major", alias="groupBy"),
    fiscal_year: int | None = None,
    major: str | None = None,
    importance: ImportanceFilter | None = None,
) -> GanttResponse:
    items = list_summaries()
    if fiscal_year is not None:
        items = [i for i in items if i.fiscal_year == fiscal_year]
    if major:
        items = [i for i in items if i.major_category == major]
    items = _filter_by_importance(items, importance)

    buckets: dict[str, list[GanttBar]] = {}
    labels: dict[str, str] = {}

    def _add(key: str, label: str, bar: GanttBar) -> None:
        buckets.setdefault(key, []).append(bar)
        labels[key] = label

    for s in items:
        bar = GanttBar(
            case_id=s.id,
            title=s.title,
            start=s.start_date,
            end=s.deadline,
            progress_pct=s.progress_pct,
            status=s.status,
            assignees=list(s.assignees),
            importance=s.importance,
        )
        if group_by == "major":
            k = s.major_category or "(未分類)"
            _add(k, k, bar)
        elif group_by == "minor":
            k = f"{s.major_category}/{s.minor_category}" or "(未分類)"
            _add(k, k, bar)
        elif group_by == "assignee":
            if not s.assignees:
                _add("(未割当)", "(未割当)", bar)
            for a in s.assignees:
                _add(a, a, bar)
        else:
            _add("all", "全体", bar)

    groups = [
        GanttGroup(key=k, label=labels[k], bars=sorted(v, key=lambda b: (b.start or date.max, b.end or date.max)))
        for k, v in sorted(buckets.items())
    ]
    return GanttResponse(group_by=group_by, groups=groups)


# 日次ビューは列数が多くなり実用性を損なうので、この日数を超えたら生成を省略する
DAILY_VIEW_MAX_DAYS = 90
# 誤操作防止のため出力全体の最大日数（約 2 年）
RANGE_HARD_LIMIT_DAYS = 800


@router.get("/export.xlsx")
def export_xlsx(
    fiscal_year: int | None = Query(None, alias="fiscalYear"),
    from_: date | None = Query(None, alias="from"),
    to: date | None = Query(None, alias="to"),
    major: str | None = None,
    importance: ImportanceFilter | None = None,
) -> StreamingResponse:
    """ガントを Excel 向けに整形した xlsx を返す。

    期間指定:
      - `from`/`to` が両方指定されていればそれが描画範囲
      - 片方だけ指定 → もう片方を `fiscalYear` または 90 日幅で補完
      - どちらも未指定 → `fiscalYear`（または最新年度）の会計年度全体

    シート構成:
      1. 案件一覧 — フラットなテーブル（オートフィルタ + 進捗データバー + 条件付き書式）
      2. 月次ビュー — 期間内の各月
      3. 週次ビュー — 期間内の各週（月曜始まり）
      4. 日次ビュー — 期間内の各日（期間が DAILY_VIEW_MAX_DAYS 日を超えたら省略）
      5. 担当別サマリ — 担当者ごとの件数・進行中・期限超過
    """
    try:
        from openpyxl import Workbook
        from openpyxl.formatting.rule import CellIsRule, DataBarRule
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
        from openpyxl.utils import get_column_letter
    except ImportError as e:
        raise HTTPException(500, f"openpyxl not installed: {e}") from e

    # ---------- 期間の解決 ----------
    all_items = list_summaries()
    if major:
        all_items = [i for i in all_items if i.major_category == major]
    all_items = _filter_by_importance(all_items, importance)

    if fiscal_year is not None:
        resolved_fy = fiscal_year
    elif all_items:
        resolved_fy = max(i.fiscal_year for i in all_items)
    else:
        resolved_fy = date.today().year

    fy_start_default = date(resolved_fy, 4, 1)
    fy_end_default = date(resolved_fy + 1, 3, 31)

    if from_ and to:
        range_start, range_end = from_, to
    elif from_ and not to:
        range_start = from_
        range_end = min(from_ + timedelta(days=89), fy_end_default)
    elif to and not from_:
        range_end = to
        range_start = max(to - timedelta(days=89), fy_start_default)
    else:
        range_start, range_end = fy_start_default, fy_end_default

    if range_end < range_start:
        raise HTTPException(400, "to は from 以降の日付を指定してください")
    if (range_end - range_start).days > RANGE_HARD_LIMIT_DAYS:
        raise HTTPException(
            400,
            f"期間が長すぎます（{RANGE_HARD_LIMIT_DAYS} 日まで）。"
            "fiscalYear か from/to を絞って再実行してください。",
        )

    # fiscalYear 指定があればその年度だけに絞る。無ければ期間と交差する全てを出す
    if fiscal_year is not None:
        items = [i for i in all_items if i.fiscal_year == fiscal_year]
    else:
        items = list(all_items)

    # 期間内に重なる案件を時間軸シート用に抽出（日付なしは含めない）
    def _overlaps(s) -> bool:
        st = s.start_date or s.deadline
        en = s.deadline or s.start_date
        if st is None and en is None:
            return False
        return not (en < range_start or st > range_end)

    items = sorted(
        items,
        key=lambda s: (
            s.fiscal_year,
            s.category_order,
            s.major_category,
            s.minor_category,
            s.start_date or date.max,
            s.deadline or date.max,
        ),
    )
    axis_items = [s for s in items if _overlaps(s)]

    today = date.today()
    cfg = load_config_doc()
    holidays = set(cfg.holidays)
    user_display = {u.login: (u.display or u.login) for u in cfg.users}

    def _names(assignees: list[str]) -> str:
        return "、".join(user_display.get(a, a) for a in assignees)

    wb = Workbook()

    # ---------- 共通スタイル（Microsoft 公式テンプレ風の落ち着いたパレット） ----------
    header_fill = PatternFill("solid", fgColor="305496")
    header_font = Font(name="メイリオ", bold=True, color="FFFFFF", size=11)
    title_font = Font(name="メイリオ", bold=True, color="1F3864", size=16)
    title_fill = PatternFill("solid", fgColor="D9E1F2")
    body_font = Font(name="メイリオ", size=10)
    thin = Side(style="thin", color="BFBFBF")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    center = Alignment(horizontal="center", vertical="center")
    left = Alignment(horizontal="left", vertical="center", wrap_text=True)

    status_fills = {
        "未着手": PatternFill("solid", fgColor="EDEDED"),
        "進行中": PatternFill("solid", fgColor="D9E1F2"),
        "保留":   PatternFill("solid", fgColor="FFF2CC"),
        "完了":   PatternFill("solid", fgColor="E2EFDA"),
    }

    # ========== Sheet 1: 案件一覧 ==========
    ws = wb.active
    ws.title = "案件一覧"

    headers = [
        "年度", "大区分", "小区分", "案件名", "ステータス",
        "進捗%", "開始日", "期限", "所要日数", "残日数(営業日)",
        "担当", "更新日時", "重要度",
    ]
    ws.append(headers)
    for col_idx, _ in enumerate(headers, start=1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center
        cell.border = border

    for s in items:
        duration = None
        if s.start_date and s.deadline:
            duration = (s.deadline - s.start_date).days + 1
        remaining = business_days_until(s.deadline, today, holidays) if s.deadline else None

        row = [
            s.fiscal_year,
            s.major_category,
            s.minor_category,
            s.title,
            s.status,
            s.progress_pct,
            s.start_date,
            s.deadline,
            duration,
            remaining,
            _names(s.assignees),
            # 保存は naive UTC。Excel 表示用にローカルタイムへ変換
            (
                s.updated_at.replace(tzinfo=timezone.utc).astimezone().replace(tzinfo=None, microsecond=0)
                if isinstance(s.updated_at, datetime)
                else s.updated_at
            ),
            s.importance,
        ]
        ws.append(row)

    last_row = ws.max_row
    last_col = len(headers)

    # 列幅
    widths = [6, 14, 14, 40, 10, 9, 12, 12, 10, 10, 24, 18, 7]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w

    # ゼブラストライプ用の薄い色
    zebra_fill = PatternFill("solid", fgColor="F7F9FC")

    # 各行の書式（ステータス色塗り、数値/日付書式、罫線）
    for r in range(2, last_row + 1):
        is_even = (r % 2 == 0)
        for c in range(1, last_col + 1):
            cell = ws.cell(row=r, column=c)
            cell.border = border
            cell.font = body_font
            if c in (1, 5, 6, 9, 10, 13):
                cell.alignment = center
            else:
                cell.alignment = left
            # ゼブラ（ステータス列以外）
            if is_even and c != 5:
                cell.fill = zebra_fill
        ws.cell(row=r, column=6).number_format = "0\"%\""
        ws.cell(row=r, column=7).number_format = "yyyy/mm/dd"
        ws.cell(row=r, column=8).number_format = "yyyy/mm/dd"
        ws.cell(row=r, column=12).number_format = "yyyy/mm/dd hh:mm"
        status_cell = ws.cell(row=r, column=5)
        fill = status_fills.get(str(status_cell.value))
        if fill is not None:
            status_cell.fill = fill
        imp_cell = ws.cell(row=r, column=13)
        if str(imp_cell.value) == "高":
            imp_cell.font = Font(name="メイリオ", bold=True, color="C00000", size=10)
        ws.row_dimensions[r].height = 20

    # オートフィルタ + ウィンドウ枠固定
    ws.auto_filter.ref = f"A1:{get_column_letter(last_col)}{last_row}"
    ws.freeze_panes = "E2"

    if last_row >= 2:
        # 進捗データバー（F 列）— Microsoft テンプレに合わせた青系
        progress_rule = DataBarRule(
            start_type="num", start_value=0,
            end_type="num", end_value=100,
            color="4F81BD", showValue=True,
        )
        ws.conditional_formatting.add(f"F2:F{last_row}", progress_rule)

        # 期限超過（残日数 < 0 かつ ステータスが完了でない）→ 行を薄赤
        overdue_fill = PatternFill("solid", fgColor="FCE4E4")
        overdue_font = Font(name="メイリオ", color="9C2B2B", size=10)
        for r in range(2, last_row + 1):
            remaining_cell = ws.cell(row=r, column=10).value
            status_val = ws.cell(row=r, column=5).value
            if isinstance(remaining_cell, int) and remaining_cell < 0 and status_val != "完了":
                for c in range(1, last_col + 1):
                    cell = ws.cell(row=r, column=c)
                    # ステータス列だけは自分の色を維持
                    if c != 5:
                        cell.fill = overdue_fill
                    cell.font = overdue_font

        # 残日数が 7 日以内の警告（黄）
        ws.conditional_formatting.add(
            f"J2:J{last_row}",
            CellIsRule(operator="between", formula=["0", "7"],
                       fill=PatternFill("solid", fgColor="FFE699")),
        )

    ws.row_dimensions[1].height = 26

    # ========== 時間軸ビュー共通の色（落ち着いたパステル） ==========
    fill_base = PatternFill("solid", fgColor="9DC3E6")   # 進行中 — ソフトブルー
    fill_done = PatternFill("solid", fgColor="A9D18E")   # 完了   — ソフトグリーン
    fill_late = PatternFill("solid", fgColor="E8A5A5")   # 超過   — テラコッタ
    weekend_fill = PatternFill("solid", fgColor="F2F2F2")
    today_fill = PatternFill("solid", fgColor="F5B041")
    month_band_fill = PatternFill("solid", fgColor="D9E1F2")

    def _pick_fill(status: str, deadline: date | None) -> PatternFill:
        if status == "完了":
            return fill_done
        if deadline and deadline < today and status != "完了":
            return fill_late
        return fill_base

    period_label = f"{range_start:%Y/%m/%d} 〜 {range_end:%Y/%m/%d}"

    # ========== Sheet 2: 月次ビュー ==========
    ws2 = wb.create_sheet("月次ビュー")

    # range_start を含む月の 1 日から range_end を含む月まで
    cur_m = date(range_start.year, range_start.month, 1)
    month_starts: list[date] = []
    while cur_m <= range_end:
        month_starts.append(cur_m)
        if cur_m.month == 12:
            cur_m = date(cur_m.year + 1, 1, 1)
        else:
            cur_m = date(cur_m.year, cur_m.month + 1, 1)

    def _month_idx(d: date) -> int | None:
        for k, ms in enumerate(month_starts):
            next_start = (
                date(ms.year + 1, 1, 1) if ms.month == 12 else date(ms.year, ms.month + 1, 1)
            )
            if ms <= d < next_start:
                return k
        return None

    m_fixed = ["大区分", "小区分", "案件名", "重要度", "担当", "進捗%"]
    m_headers = m_fixed + [f"{ms.year}/{ms.month:02d}" for ms in month_starts]

    ws2.append([f"月次ビュー   {period_label}"] + [""] * (len(m_headers) - 1))
    ws2.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(m_headers))
    tc_m = ws2.cell(row=1, column=1)
    tc_m.font = title_font
    tc_m.fill = title_fill
    tc_m.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws2.row_dimensions[1].height = 28

    ws2.append(m_headers)
    for col_idx in range(1, len(m_headers) + 1):
        cell = ws2.cell(row=2, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center
        cell.border = border
    ws2.row_dimensions[2].height = 22

    row_idx = 3
    for s in axis_items:
        st = s.start_date or s.deadline
        en = s.deadline or s.start_date
        values = [s.major_category, s.minor_category, s.title, s.importance,
                  _names(s.assignees), s.progress_pct] + [""] * len(month_starts)

        lo_idx = hi_idx = None
        if st and en:
            clamped_s = max(st, month_starts[0])
            month_end_last = (
                date(month_starts[-1].year + 1, 1, 1)
                if month_starts[-1].month == 12
                else date(month_starts[-1].year, month_starts[-1].month + 1, 1)
            ) - timedelta(days=1)
            clamped_e = min(en, month_end_last)
            if clamped_s <= clamped_e:
                lo_idx = _month_idx(clamped_s)
                hi_idx = _month_idx(clamped_e)
                if lo_idx is not None and hi_idx is not None:
                    for k in range(lo_idx, hi_idx + 1):
                        values[len(m_fixed) + k] = ""

        ws2.append(values)
        ws2.cell(row=row_idx, column=6).number_format = "0\"%\""
        imp_cell_m = ws2.cell(row=row_idx, column=4)
        imp_cell_m.alignment = center
        if str(imp_cell_m.value) == "高":
            imp_cell_m.font = Font(name="メイリオ", bold=True, color="C00000", size=10)
        fill = _pick_fill(s.status, s.deadline)
        if lo_idx is not None and hi_idx is not None:
            for k in range(lo_idx, hi_idx + 1):
                ws2.cell(row=row_idx, column=len(m_fixed) + 1 + k).fill = fill
                ws2.cell(row=row_idx, column=len(m_fixed) + 1 + k).alignment = center
        for c in range(1, len(m_headers) + 1):
            cell = ws2.cell(row=row_idx, column=c)
            cell.border = border
            if c != 4 or str(imp_cell_m.value) != "高":
                cell.font = body_font
            if c > len(m_fixed):
                cell.alignment = center
        ws2.row_dimensions[row_idx].height = 22
        row_idx += 1

    ws2.column_dimensions["A"].width = 14
    ws2.column_dimensions["B"].width = 14
    ws2.column_dimensions["C"].width = 36
    ws2.column_dimensions["D"].width = 7
    ws2.column_dimensions["E"].width = 22
    ws2.column_dimensions["F"].width = 9
    for k in range(len(month_starts)):
        ws2.column_dimensions[get_column_letter(len(m_fixed) + 1 + k)].width = 9

    ws2.freeze_panes = f"{get_column_letter(len(m_fixed) + 1)}3"
    if row_idx > 3:
        # オートフィルタは固定列のみに限定（日付ヘッダに▼が重ならないように）
        ws2.auto_filter.ref = f"A2:{get_column_letter(len(m_fixed))}{row_idx - 1}"

    # ========== Sheet 3: 週次ビュー ==========
    ws_w = wb.create_sheet("週次ビュー")

    # range_start を含む週の月曜日から range_end を含む週の日曜日まで
    first_monday = range_start - timedelta(days=range_start.weekday())
    last_sunday = range_end + timedelta(days=(6 - range_end.weekday()))
    week_starts: list[date] = []
    cur = first_monday
    while cur <= last_sunday:
        week_starts.append(cur)
        cur += timedelta(days=7)

    w_fixed = ["大区分", "小区分", "案件名", "重要度", "担当", "進捗%"]
    w_headers_main = w_fixed + [f"{ws_d.month}/{ws_d.day}" for ws_d in week_starts]

    ws_w.append([f"週次ビュー   {period_label}   （月曜はじまり）"] + [""] * (len(w_headers_main) - 1))
    ws_w.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(w_headers_main))
    tc = ws_w.cell(row=1, column=1)
    tc.font = title_font
    tc.fill = title_fill
    tc.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws_w.row_dimensions[1].height = 28

    # 月行（週の開始日の「月」でグルーピング）
    month_row = [""] * len(w_fixed)
    cur_month = None
    month_groups: list[tuple[int, int, int]] = []  # (col_start, col_end, month)
    for i, ws_d in enumerate(week_starts):
        col = len(w_fixed) + 1 + i
        if cur_month != ws_d.month:
            if cur_month is not None:
                month_groups[-1] = (month_groups[-1][0], col - 1, month_groups[-1][2])
            month_groups.append((col, col, ws_d.month))
            cur_month = ws_d.month
        month_row.append("")
    if month_groups:
        month_groups[-1] = (month_groups[-1][0], len(w_fixed) + len(week_starts), month_groups[-1][2])

    ws_w.append(month_row)
    for start_col, end_col, m in month_groups:
        c = ws_w.cell(row=2, column=start_col, value=f"{m}月")
        c.alignment = center
        c.font = Font(name="メイリオ", bold=True, color="1F3864", size=11)
        c.fill = month_band_fill
        c.border = border
        if end_col > start_col:
            ws_w.merge_cells(start_row=2, start_column=start_col, end_row=2, end_column=end_col)
    ws_w.row_dimensions[2].height = 20

    ws_w.append(w_headers_main)
    for col_idx in range(1, len(w_headers_main) + 1):
        cell = ws_w.cell(row=3, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center
        cell.border = border
    ws_w.row_dimensions[3].height = 22

    # 今日を含む週の列インデックス（0 起点）
    today_week_idx: int | None = None
    for idx, ws_d in enumerate(week_starts):
        if ws_d <= today <= ws_d + timedelta(days=6):
            today_week_idx = idx
            break

    row_w = 4
    for s in axis_items:
        start_date = s.start_date or s.deadline
        end_date = s.deadline or s.start_date
        values = [s.major_category, s.minor_category, s.title, s.importance,
                  _names(s.assignees), s.progress_pct]
        values += [""] * len(week_starts)

        lo_idx = hi_idx = None
        if start_date and end_date:
            clamped_s = max(start_date, first_monday)
            clamped_e = min(end_date, last_sunday)
            if clamped_s <= clamped_e:
                for idx, ws_d in enumerate(week_starts):
                    we = ws_d + timedelta(days=6)
                    # 案件の期間とこの週が重なるか
                    if clamped_e < ws_d or clamped_s > we:
                        continue
                    values[len(w_fixed) + idx] = ""
                    if lo_idx is None:
                        lo_idx = idx
                    hi_idx = idx

        ws_w.append(values)
        ws_w.cell(row=row_w, column=6).number_format = "0\"%\""
        imp_cell_w = ws_w.cell(row=row_w, column=4)
        imp_cell_w.alignment = center
        if str(imp_cell_w.value) == "高":
            imp_cell_w.font = Font(name="メイリオ", bold=True, color="C00000", size=10)

        fill = _pick_fill(s.status, s.deadline)
        if lo_idx is not None and hi_idx is not None:
            for k in range(lo_idx, hi_idx + 1):
                c = ws_w.cell(row=row_w, column=len(w_fixed) + 1 + k)
                c.fill = fill
                c.alignment = center

        for c_idx in range(1, len(w_headers_main) + 1):
            c = ws_w.cell(row=row_w, column=c_idx)
            c.border = border
            if c_idx != 4 or str(imp_cell_w.value) != "高":
                c.font = body_font
            if c_idx > len(w_fixed):
                c.alignment = center
        ws_w.row_dimensions[row_w].height = 22
        row_w += 1

    # 今日を含む週の列を背景色で強調（データが無い行は薄く上から被せ）
    if today_week_idx is not None:
        col_letter = get_column_letter(len(w_fixed) + 1 + today_week_idx)
        # ヘッダのみ色を変える（データ行は案件色を優先）
        ws_w.cell(row=3, column=len(w_fixed) + 1 + today_week_idx).fill = today_fill

    # 列幅
    ws_w.column_dimensions["A"].width = 14
    ws_w.column_dimensions["B"].width = 14
    ws_w.column_dimensions["C"].width = 36
    ws_w.column_dimensions["D"].width = 7
    ws_w.column_dimensions["E"].width = 22
    ws_w.column_dimensions["F"].width = 9
    for k in range(len(week_starts)):
        ws_w.column_dimensions[get_column_letter(len(w_fixed) + 1 + k)].width = 7

    ws_w.freeze_panes = f"{get_column_letter(len(w_fixed) + 1)}4"
    if row_w > 4:
        ws_w.auto_filter.ref = f"A3:{get_column_letter(len(w_fixed))}{row_w - 1}"

    # ========== Sheet 4: 日次ビュー ==========
    # 期間が長いと列数が膨大になり実用性を損なうので、上限を超えたら案内だけ出す
    range_days = (range_end - range_start).days + 1
    ws_d2 = wb.create_sheet("日次ビュー")

    if range_days > DAILY_VIEW_MAX_DAYS:
        ws_d2.column_dimensions["A"].width = 80
        tc = ws_d2.cell(row=1, column=1, value=f"日次ビュー   {period_label}")
        tc.font = title_font
        tc.fill = title_fill
        tc.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        ws_d2.row_dimensions[1].height = 28
        skip_cell = ws_d2.cell(
            row=3, column=1,
            value=(
                f"期間が {range_days} 日と長いため、日次ビューは省略しています。"
                f"（上限: {DAILY_VIEW_MAX_DAYS} 日）"
            ),
        )
        skip_cell.alignment = Alignment(wrap_text=True, vertical="center")
        skip_cell.font = Font(name="メイリオ", color="7F7F7F", size=10)
        ws_d2.cell(
            row=4, column=1,
            value="日次が必要な場合は from/to を狭めて再出力してください。",
        ).font = Font(name="メイリオ", color="7F7F7F", size=10)
    else:
        day_list: list[date] = []
        cur = range_start
        while cur <= range_end:
            day_list.append(cur)
            cur += timedelta(days=1)

        d_fixed = ["大区分", "小区分", "案件名", "重要度", "担当", "進捗%"]
        d_headers_main = d_fixed + [str(d.day) for d in day_list]

        ws_d2.append([f"日次ビュー   {period_label}"] + [""] * (len(d_headers_main) - 1))
        ws_d2.merge_cells(start_row=1, start_column=1, end_row=1, end_column=len(d_headers_main))
        tc2 = ws_d2.cell(row=1, column=1)
        tc2.font = title_font
        tc2.fill = title_fill
        tc2.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        ws_d2.row_dimensions[1].height = 28

        # 2 行目: 月ヘッダ（同じ月は結合）
        ws_d2.append([""] * len(d_headers_main))
        month_ranges: list[tuple[int, int, date]] = []
        if day_list:
            start_col = len(d_fixed) + 1
            cur_month_val = day_list[0].month
            cur_start = start_col
            for i, d in enumerate(day_list):
                col = len(d_fixed) + 1 + i
                if d.month != cur_month_val:
                    month_ranges.append((cur_start, col - 1, day_list[i - 1]))
                    cur_start = col
                    cur_month_val = d.month
            month_ranges.append((cur_start, len(d_fixed) + len(day_list), day_list[-1]))

        for start_col, end_col, sample_day in month_ranges:
            c = ws_d2.cell(row=2, column=start_col, value=f"{sample_day.year}/{sample_day.month:02d}")
            c.alignment = center
            c.font = Font(name="メイリオ", bold=True, color="1F3864", size=11)
            c.fill = month_band_fill
            c.border = border
            if end_col > start_col:
                ws_d2.merge_cells(start_row=2, start_column=start_col, end_row=2, end_column=end_col)
        ws_d2.row_dimensions[2].height = 20

        # 3 行目: 日ヘッダ
        ws_d2.append(d_headers_main)
        for col_idx in range(1, len(d_headers_main) + 1):
            cell = ws_d2.cell(row=3, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = center
            cell.border = border
        # 週末列のヘッダは薄く
        weekday_label = ["月", "火", "水", "木", "金", "土", "日"]
        for i, d in enumerate(day_list):
            hc = ws_d2.cell(row=3, column=len(d_fixed) + 1 + i)
            # 日番号の後ろに曜日をコンパクトに併記: 例 "1\n月"
            hc.value = f"{d.day}\n{weekday_label[d.weekday()]}"
            hc.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            if d.weekday() == 5:  # 土
                hc.fill = PatternFill("solid", fgColor="DDEBF7")
                hc.font = Font(name="メイリオ", bold=True, color="2E75B6", size=10)
            elif d.weekday() == 6:  # 日
                hc.fill = PatternFill("solid", fgColor="FCE4E4")
                hc.font = Font(name="メイリオ", bold=True, color="C00000", size=10)
        ws_d2.row_dimensions[3].height = 30

        today_day_idx: int | None = None
        if range_start <= today <= range_end:
            today_day_idx = (today - range_start).days

        row_d = 4
        for s in axis_items:
            start_date = s.start_date or s.deadline
            end_date = s.deadline or s.start_date
            values = [s.major_category, s.minor_category, s.title, s.importance,
                      _names(s.assignees), s.progress_pct]
            values += [""] * len(day_list)

            lo_idx = hi_idx = None
            if start_date and end_date:
                clamped_s = max(start_date, range_start)
                clamped_e = min(end_date, range_end)
                if clamped_s <= clamped_e:
                    lo_idx = (clamped_s - range_start).days
                    hi_idx = (clamped_e - range_start).days
                    for k in range(lo_idx, hi_idx + 1):
                        values[len(d_fixed) + k] = ""

            ws_d2.append(values)
            ws_d2.cell(row=row_d, column=6).number_format = "0\"%\""
            imp_cell_d = ws_d2.cell(row=row_d, column=4)
            imp_cell_d.alignment = center
            if str(imp_cell_d.value) == "高":
                imp_cell_d.font = Font(name="メイリオ", bold=True, color="C00000", size=10)

            fill = _pick_fill(s.status, s.deadline)
            if lo_idx is not None and hi_idx is not None:
                for k in range(lo_idx, hi_idx + 1):
                    c = ws_d2.cell(row=row_d, column=len(d_fixed) + 1 + k)
                    c.fill = fill
                    c.alignment = center

            # 週末セルを薄くオーバーレイ（データ無しの日のみ）
            for i, d in enumerate(day_list):
                if d.weekday() >= 5 and (lo_idx is None or not (lo_idx <= i <= hi_idx)):
                    cell = ws_d2.cell(row=row_d, column=len(d_fixed) + 1 + i)
                    if cell.fill is None or cell.fill.fgColor is None or cell.fill.fgColor.rgb in (None, "00000000"):
                        cell.fill = weekend_fill

            for c_idx in range(1, len(d_headers_main) + 1):
                c = ws_d2.cell(row=row_d, column=c_idx)
                if c_idx != 4 or str(imp_cell_d.value) != "高":
                    c.font = body_font
                if c_idx <= len(d_fixed):
                    c.border = border
                if c_idx > len(d_fixed):
                    c.alignment = center
            ws_d2.row_dimensions[row_d].height = 22
            row_d += 1

        # 今日列のヘッダを強調
        if today_day_idx is not None:
            ws_d2.cell(row=3, column=len(d_fixed) + 1 + today_day_idx).fill = today_fill

        ws_d2.column_dimensions["A"].width = 14
        ws_d2.column_dimensions["B"].width = 14
        ws_d2.column_dimensions["C"].width = 36
        ws_d2.column_dimensions["D"].width = 7
        ws_d2.column_dimensions["E"].width = 22
        ws_d2.column_dimensions["F"].width = 9
        for k in range(len(day_list)):
            ws_d2.column_dimensions[get_column_letter(len(d_fixed) + 1 + k)].width = 4.8

        ws_d2.freeze_panes = f"{get_column_letter(len(d_fixed) + 1)}4"
        if row_d > 4:
            ws_d2.auto_filter.ref = f"A3:{get_column_letter(len(d_fixed))}{row_d - 1}"

    # ========== Sheet 5: 担当別サマリ ==========
    ws3 = wb.create_sheet("担当別サマリ")

    per_assignee: dict[str, dict[str, int]] = {}
    for s in items:
        names = s.assignees or ["(未割当)"]
        for a in names:
            key = user_display.get(a, a) if a != "(未割当)" else a
            d = per_assignee.setdefault(key, {
                "total": 0, "in_progress": 0, "done": 0, "overdue": 0,
            })
            d["total"] += 1
            if s.status == "進行中":
                d["in_progress"] += 1
            if s.status == "完了":
                d["done"] += 1
            if (
                s.deadline
                and s.status != "完了"
                and business_days_until(s.deadline, today, holidays) < 0
            ):
                d["overdue"] += 1

    ws3.append(["担当", "総件数", "進行中", "完了", "期限超過"])
    for col_idx in range(1, 6):
        cell = ws3.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center
        cell.border = border
    ws3.row_dimensions[1].height = 22

    for name in sorted(per_assignee.keys()):
        d = per_assignee[name]
        ws3.append([name, d["total"], d["in_progress"], d["done"], d["overdue"]])

    ws3.column_dimensions["A"].width = 24
    for c in "BCDE":
        ws3.column_dimensions[c].width = 12
    last3 = ws3.max_row
    for r in range(2, last3 + 1):
        is_even = (r % 2 == 0)
        for c in range(1, 6):
            cell = ws3.cell(row=r, column=c)
            cell.border = border
            cell.font = body_font
            cell.alignment = center if c > 1 else left
            if is_even:
                cell.fill = zebra_fill
        ws3.row_dimensions[r].height = 20

    # 期限超過セルを赤で強調
    if last3 >= 2:
        ws3.conditional_formatting.add(
            f"E2:E{last3}",
            CellIsRule(operator="greaterThan", formula=["0"],
                       fill=PatternFill("solid", fgColor="FCE4E4"),
                       font=Font(name="メイリオ", color="9C2B2B", bold=True, size=10)),
        )

    ws3.freeze_panes = "A2"

    # ---------- 出力 ----------
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    stamp = today.strftime("%Y%m%d")
    fname = f"TNDem_gantt_{stamp}.xlsx"
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )
