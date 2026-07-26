"""案件 CSV インポート / ラウンドトリップ用エクスポート。

仕様:
- 列構成は `IMPORT_HEADERS` を参照。エクスポート / テンプレート / インポートで共通。
- 複数値（担当・タグ）はセミコロン `;` 区切り。
- ID 列が空 = 新規、有り = 既存案件の更新（モードに依存）。
- モード:
    - replace: CSV に載っていない既存案件のみ削除し、載っている ID は更新、空 ID は新規
               （指示・添付は維持。バックアップを先に作成）
    - upsert : ID 一致は更新、空 ID は新規
    - append : 全行を新規（ID 列は無視）
- バリデーションエラー行はスキップして集計を返す。dry_run なら一切書き込まない。
"""
from __future__ import annotations

import csv
import io
from datetime import date, datetime, timezone
from typing import Any

from fastapi import APIRouter, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import ValidationError
from ulid import ULID

from ..core.auth import current_user
from ..core.models import Case, CaseBase
from ..core.storage import (
    ConflictError,
    NotFoundError,
    append_activity,
    delete_case,
    iter_cases,
    list_summaries,
    load_case,
    save_case_new,
    save_case_overwrite,
    snapshot_cases_dir,
)

router = APIRouter(prefix="/api/cases", tags=["cases"])


IMPORT_HEADERS: list[str] = [
    "ID",
    "年度",
    "大区分",
    "小区分",
    "区分順序",
    "案件名",
    "場所",
    "開始日",
    "期限",
    "ステータス",
    "進捗(%)",
    "重要度",
    "課題",
    "メモ",
    "担当",
    "タグ",
    "マニュアルメモ",
    "テンプレート",
    "テンプレート元ID",
]

MULTI_SEP = ";"


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _bool_to_cell(b: bool) -> str:
    return "1" if b else "0"


def _parse_bool(s: str) -> bool:
    v = s.strip().lower()
    if v in ("", "0", "false", "no", "いいえ", "f", "n"):
        return False
    if v in ("1", "true", "yes", "はい", "t", "y"):
        return True
    raise ValueError(f"真偽値として解釈できません: {s!r}")


def _parse_date(s: str) -> date | None:
    s = s.strip()
    if not s:
        return None
    # YYYY-MM-DD / YYYY/MM/DD / YYYY-M-D / YYYY/M/D を許容（Excel が書き戻すゼロ落ち含む）
    parts = s.replace("/", "-").split("-")
    if len(parts) != 3:
        raise ValueError(f"日付形式が不正 (YYYY-MM-DD): {s!r}")
    try:
        y, m, d = (int(p) for p in parts)
        return date(y, m, d)
    except (ValueError, TypeError) as e:
        raise ValueError(f"日付形式が不正 (YYYY-MM-DD): {s!r}") from e


def _parse_int(s: str, *, field: str) -> int:
    s = s.strip()
    if not s:
        raise ValueError(f"{field} は必須です")
    try:
        return int(s)
    except ValueError as e:
        raise ValueError(f"{field} は整数で指定してください: {s!r}") from e


def _split_multi(s: str) -> list[str]:
    if not s.strip():
        return []
    return [v.strip() for v in s.split(MULTI_SEP) if v.strip()]


def _case_to_row(c: Case) -> list[str]:
    return [
        c.id,
        str(c.fiscal_year),
        c.major_category,
        c.minor_category,
        str(c.category_order),
        c.title,
        c.location,
        c.start_date.isoformat() if c.start_date else "",
        c.deadline.isoformat() if c.deadline else "",
        c.status,
        str(c.progress_pct),
        c.importance,
        c.issues,
        c.memo,
        MULTI_SEP.join(c.assignees),
        MULTI_SEP.join(c.tags),
        c.manual_notes,
        _bool_to_cell(c.is_template),
        c.template_of or "",
    ]


def _build_csv(rows: list[list[str]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, quoting=csv.QUOTE_MINIMAL, lineterminator="\r\n")
    writer.writerow(IMPORT_HEADERS)
    for r in rows:
        writer.writerow(r)
    return ("﻿" + buf.getvalue()).encode("utf-8")


@router.get("/export_for_import.csv")
def export_for_import(
    fiscal_year: int | None = Query(None, alias="fiscalYear"),
) -> StreamingResponse:
    """インポートに再利用できる全列 CSV を返す。"""
    rows: list[list[str]] = []
    cases = list(iter_cases())
    if fiscal_year is not None:
        cases = [c for c in cases if c.fiscal_year == fiscal_year]
    cases.sort(
        key=lambda c: (c.fiscal_year, c.category_order, c.major_category, c.minor_category, c.title)
    )
    for c in cases:
        rows.append(_case_to_row(c))
    payload = _build_csv(rows)
    fname = f"cases_for_import_{datetime.now():%Y%m%d_%H%M%S}.csv"
    return StreamingResponse(
        iter([payload]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/import_template.csv")
def import_template() -> StreamingResponse:
    """ヘッダー行のみのテンプレート CSV。"""
    payload = _build_csv([])
    return StreamingResponse(
        iter([payload]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="cases_import_template.csv"'},
    )


def _row_to_case_dict(row: dict[str, str]) -> dict[str, Any]:
    """1 行を CaseBase に渡せる dict に変換。例外は呼び出し側で捕捉。"""
    return {
        "fiscal_year": _parse_int(row.get("年度", ""), field="年度"),
        "major_category": (row.get("大区分") or "").strip(),
        "minor_category": (row.get("小区分") or "").strip(),
        "category_order": _parse_int(row.get("区分順序", "100") or "100", field="区分順序"),
        "title": (row.get("案件名") or "").strip(),
        "location": (row.get("場所") or "").strip(),
        "start_date": _parse_date(row.get("開始日", "")),
        "deadline": _parse_date(row.get("期限", "")),
        "status": (row.get("ステータス") or "未着手").strip() or "未着手",
        "progress_pct": _parse_int(row.get("進捗(%)", "0") or "0", field="進捗(%)"),
        "importance": (row.get("重要度") or "中").strip() or "中",
        "issues": (row.get("課題") or "").strip(),
        "memo": (row.get("メモ") or "").strip(),
        "assignees": _split_multi(row.get("担当", "")),
        "tags": _split_multi(row.get("タグ", "")),
        "manual_notes": (row.get("マニュアルメモ") or "").strip(),
        "is_template": _parse_bool(row.get("テンプレート", "0") or "0"),
        "template_of": ((row.get("テンプレート元ID") or "").strip() or None),
    }


def _format_validation_error(e: ValidationError) -> tuple[str, str]:
    """Pydantic ValidationError から (フィールド, メッセージ) を1件抽出。"""
    err = e.errors()[0]
    loc = ".".join(str(x) for x in err.get("loc", []))
    msg = err.get("msg", "validation error")
    return loc, msg


@router.post("/import")
async def import_cases(
    file: UploadFile,
    mode: str = Form("replace"),
    dry_run: bool = Form(False),
) -> dict[str, Any]:
    if mode not in ("replace", "upsert", "append"):
        raise HTTPException(400, f"unknown mode: {mode}")

    raw = await file.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = raw.decode("cp932")
        except UnicodeDecodeError:
            raise HTTPException(400, "CSV の文字コードを判別できません (UTF-8 / CP932 のみ対応)")

    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames is None:
        raise HTTPException(400, "CSV にヘッダー行がありません")

    headers = [h.strip().lstrip("﻿") for h in reader.fieldnames]
    missing = [h for h in IMPORT_HEADERS if h not in headers]
    if missing:
        raise HTTPException(400, f"必須列が不足しています: {', '.join(missing)}")

    valid_rows: list[tuple[int, dict[str, str], dict[str, Any]]] = []
    errors: list[dict[str, Any]] = []

    for idx, raw_row in enumerate(reader, start=2):  # 2 = 1行目はヘッダー
        normalized = {k.strip().lstrip("﻿"): (v or "") for k, v in raw_row.items() if k}
        # 全列空（空行）はスキップ
        if not any((v or "").strip() for v in normalized.values()):
            continue
        try:
            data = _row_to_case_dict(normalized)
            CaseBase.model_validate(data)  # 型・範囲・日付整合性チェック
        except ValidationError as e:
            field, msg = _format_validation_error(e)
            errors.append({"row": idx, "field": field, "message": msg, "id": (normalized.get("ID") or "").strip()})
            continue
        except (ValueError, TypeError) as e:
            errors.append({"row": idx, "field": "", "message": str(e), "id": (normalized.get("ID") or "").strip()})
            continue
        valid_rows.append((idx, normalized, data))

    # 既存 ID 集合（updated_at 取得用）
    existing_ids = {s.id for s in list_summaries()}

    plan_created: list[str] = []  # 新規 case_id
    plan_updated: list[str] = []  # 更新 case_id
    plan_deleted: list[str] = []  # 置換時に削除される ID

    for idx, normalized, _ in valid_rows:
        provided_id = (normalized.get("ID") or "").strip()
        if mode == "append":
            plan_created.append(str(ULID()))
        else:  # upsert / replace: 既存 ID は更新、それ以外は新規
            if provided_id and provided_id in existing_ids:
                plan_updated.append(provided_id)
            else:
                plan_created.append(provided_id or str(ULID()))

    if mode == "replace":
        # CSV 側で言及されていない既存案件のみ削除対象（既存 ID は更新扱いで維持）
        plan_deleted = sorted(existing_ids - set(plan_updated))

    summary: dict[str, Any] = {
        "mode": mode,
        "dry_run": dry_run,
        "total_rows": len(valid_rows) + len(errors),
        "valid_rows": len(valid_rows),
        "errors": errors,
        "created": len(plan_created),
        "updated": len(plan_updated),
        "deleted": len(plan_deleted) if mode == "replace" else 0,
        "snapshot_path": None,
    }

    if dry_run:
        return summary

    user = current_user()
    now = _now()

    if mode == "replace":
        snap = snapshot_cases_dir(label="import_replace")
        summary["snapshot_path"] = str(snap)
        # CSV に載っていない既存案件だけ削除（載っている ID は更新で維持）
        for del_id in plan_deleted:
            try:
                delete_case(del_id)
            except (NotFoundError, ConflictError):
                continue

    created_count = 0
    updated_count = 0

    for idx, normalized, data in valid_rows:
        provided_id = (normalized.get("ID") or "").strip()
        if mode == "append":
            new_id = str(ULID())
            case = Case(
                id=new_id,
                **data,
                instructions=[],
                attachments=[],
                created_at=now,
                created_by=user,
                updated_at=now,
                updated_by=user,
                completed_at=now if data["status"] == "完了" else None,
            )
            save_case_new(case)
            created_count += 1
        elif mode in ("upsert", "replace") and provided_id and provided_id in existing_ids:
            try:
                base = load_case(provided_id)
            except NotFoundError:
                # レアケース: 直前に削除された
                base = None
            if base is None:
                case = Case(
                    id=provided_id,
                    **data,
                    instructions=[],
                    attachments=[],
                    created_at=now,
                    created_by=user,
                    updated_at=now,
                    updated_by=user,
                    completed_at=now if data["status"] == "完了" else None,
                )
                save_case_new(case)
                created_count += 1
            else:
                new_completed = base.completed_at
                if data["status"] == "完了" and base.status != "完了":
                    new_completed = now
                elif data["status"] != "完了":
                    new_completed = None
                # 指示・添付メタ・作成情報を保ったまま上書き（添付実体には触れない）
                case = Case(
                    id=provided_id,
                    **data,
                    instructions=base.instructions,
                    attachments=base.attachments,
                    created_at=base.created_at,
                    created_by=base.created_by,
                    updated_at=now,
                    updated_by=user,
                    completed_at=new_completed,
                )
                save_case_overwrite(case)
                updated_count += 1
        else:
            # upsert で新規 / replace で新規
            new_id = provided_id or str(ULID())
            case = Case(
                id=new_id,
                **data,
                instructions=[],
                attachments=[],
                created_at=now,
                created_by=user,
                updated_at=now,
                updated_by=user,
                completed_at=now if data["status"] == "完了" else None,
            )
            try:
                save_case_new(case)
                created_count += 1
            except ValueError:
                # 同 ID が既に存在（replace モード後でも極稀に発生しうる）
                errors.append({"row": idx, "field": "ID", "message": f"重複する ID: {new_id}", "id": new_id})

    summary["created"] = created_count
    summary["updated"] = updated_count
    summary["errors"] = errors

    append_activity({
        "at": now,
        "by": user,
        "kind": "import",
        "case_id": None,
        "title": f"CSV インポート ({mode}): 新規 {created_count} / 更新 {updated_count} / 削除 {summary['deleted']} / エラー {len(errors)}",
    })
    return summary
