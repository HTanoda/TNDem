from __future__ import annotations

from datetime import datetime, timezone
from email.utils import format_datetime, parsedate_to_datetime

from fastapi import APIRouter, Header, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from ulid import ULID

from ..core.auth import current_user
from ..core.models import (
    Case,
    CaseCreate,
    CaseSummary,
    CaseUpdate,
    Instruction,
    InstructionCreate,
    InstructionUpdate,
)
from ..core.storage import (
    ConflictError,
    NotFoundError,
    append_activity,
    delete_case,
    find_archived_case,
    list_archive_years,
    list_archived_cases,
    list_summaries,
    load_case,
    mutate_case,
    save_case_new,
    save_case_update,
)

router = APIRouter(prefix="/api/cases", tags=["cases"])


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _etag(dt: datetime) -> str:
    # HTTP-date 形式は秒粒度しかないので iso8601 を直接ヘッダに入れる
    return dt.isoformat()


# 差分ログの対象フィールド（表示順）
_DIFF_FIELDS = [
    "fiscal_year", "major_category", "minor_category", "category_order",
    "title", "location", "start_date", "deadline", "status", "progress_pct",
    "issues", "memo", "assignees", "tags", "importance", "is_template",
    "manual_notes", "template_of",
]


def _fmt_field(v) -> str:
    from datetime import date as _date
    if v is None:
        return ""
    if isinstance(v, bool):
        return "はい" if v else "いいえ"
    if isinstance(v, _date):
        return v.isoformat()
    if isinstance(v, list):
        return "、".join(str(x) for x in v)
    if isinstance(v, int):
        return str(v)
    s = str(v)
    if len(s) > 60:
        return s[:60] + "…"
    return s


def _diff_changes(base, payload) -> list[dict]:
    changes: list[dict] = []
    for name in _DIFF_FIELDS:
        old = getattr(base, name)
        new = getattr(payload, name)
        if old != new:
            changes.append({
                "field": name,
                "old": _fmt_field(old),
                "new": _fmt_field(new),
            })
    return changes


@router.get("", response_model=list[CaseSummary])
def list_cases() -> list[CaseSummary]:
    return list_summaries()


class CaseSummaryWithArchive(CaseSummary):
    archived_year: int | None = None


@router.get("/window", response_model=list[CaseSummaryWithArchive])
def list_cases_window(
    from_: str = Query(..., alias="from"),
    to: str = Query(...),
    include_archived: bool = Query(True),
) -> list[CaseSummaryWithArchive]:
    """deadline が [from, to] に入る案件を返す。include_archived=True ならアーカイブも対象。"""
    from datetime import date as _date

    try:
        d_from = _date.fromisoformat(from_)
        d_to = _date.fromisoformat(to)
    except ValueError:
        raise HTTPException(400, "invalid date format (YYYY-MM-DD)")

    items: list[CaseSummaryWithArchive] = []
    for s in list_summaries():
        if s.deadline and d_from <= s.deadline <= d_to:
            items.append(CaseSummaryWithArchive(**s.model_dump(), archived_year=None))
    if include_archived:
        for fy, _ in list_archive_years():
            for s in list_archived_cases(fy):
                if s.deadline and d_from <= s.deadline <= d_to:
                    items.append(CaseSummaryWithArchive(**s.model_dump(), archived_year=fy))
    items.sort(key=lambda x: (x.deadline or _date.max, x.title))
    return items


@router.get("/export.csv")
def export_cases_csv(
    fiscal_year: int | None = Query(None, alias="fiscalYear"),
    major: str | None = None,
    status: str | None = None,
    assignee: str | None = None,
) -> StreamingResponse:
    import csv
    import io
    from datetime import date as _date

    from ..core.dates import business_days_until
    from ..core.storage import load_config_doc

    items = list_summaries()
    if fiscal_year is not None:
        items = [i for i in items if i.fiscal_year == fiscal_year]
    if major:
        items = [i for i in items if i.major_category == major]
    if status:
        items = [i for i in items if i.status == status]
    if assignee:
        items = [i for i in items if assignee in i.assignees]

    items.sort(key=lambda i: (i.fiscal_year, i.category_order, i.major_category, i.minor_category, i.title))

    today = _date.today()
    holidays = set(load_config_doc().holidays)
    buf = io.StringIO()
    writer = csv.writer(buf, quoting=csv.QUOTE_MINIMAL, lineterminator="\r\n")
    writer.writerow([
        "ID", "年度", "大区分", "小区分", "案件名", "ステータス", "進捗(%)",
        "開始日", "期限", "残日数(営業日)", "担当", "更新日時",
    ])
    for s in items:
        remaining = ""
        if s.deadline is not None:
            remaining = str(business_days_until(s.deadline, today, holidays))
        writer.writerow([
            s.id,
            s.fiscal_year,
            s.major_category,
            s.minor_category,
            s.title,
            s.status,
            s.progress_pct,
            s.start_date.isoformat() if s.start_date else "",
            s.deadline.isoformat() if s.deadline else "",
            remaining,
            ", ".join(s.assignees),
            # 保存は naive UTC。表示はローカルタイムに変換（tz オフセット表記は落とす）
            s.updated_at.replace(tzinfo=timezone.utc)
            .astimezone()
            .replace(tzinfo=None)
            .isoformat(timespec="seconds"),
        ])

    body = buf.getvalue()
    # Excel が文字化けしないように UTF-8 BOM を付ける
    payload = "\ufeff" + body
    fname = f"cases_{datetime.now():%Y%m%d_%H%M%S}.csv"
    return StreamingResponse(
        iter([payload.encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.post("", response_model=Case, status_code=201)
def create_case(payload: CaseCreate, response: Response) -> Case:
    now = _now()
    user = current_user()
    case = Case(
        id=str(ULID()),
        **payload.model_dump(),
        instructions=[],
        created_at=now,
        created_by=user,
        updated_at=now,
        updated_by=user,
        completed_at=None,
    )
    save_case_new(case)
    append_activity({
        "at": now, "by": user, "kind": "create",
        "case_id": case.id, "title": case.title,
    })
    response.headers["ETag"] = _etag(case.updated_at)
    return case


@router.get("/{case_id}", response_model=Case)
def get_case(case_id: str, response: Response) -> Case:
    try:
        c = load_case(case_id)
    except NotFoundError:
        found = find_archived_case(case_id)
        if found is None:
            raise HTTPException(404, "case not found")
        c, fy = found
        response.headers["X-Archived-Year"] = str(fy)
    response.headers["ETag"] = _etag(c.updated_at)
    return c


@router.put("/{case_id}", response_model=Case)
def update_case(
    case_id: str,
    payload: CaseUpdate,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> Case:
    if not if_match:
        raise HTTPException(428, "If-Match header required")
    try:
        base = load_case(case_id)
    except NotFoundError:
        raise HTTPException(404, "case not found")

    try:
        if_match_dt = datetime.fromisoformat(if_match.strip('"'))
    except ValueError:
        raise HTTPException(400, "invalid If-Match header")

    user = current_user()
    now = _now()
    changes = _diff_changes(base, payload)
    new_completed = base.completed_at
    if payload.status == "完了" and base.status != "完了":
        new_completed = now
    elif payload.status != "完了":
        new_completed = None

    updated = Case(
        id=base.id,
        **payload.model_dump(),
        instructions=base.instructions,
        attachments=base.attachments,
        created_at=base.created_at,
        created_by=base.created_by,
        updated_at=now,
        updated_by=user,
        completed_at=new_completed,
    )
    try:
        saved = save_case_update(updated, if_match=if_match_dt)
    except ConflictError:
        try:
            current = load_case(case_id)
        except NotFoundError:
            # 競合の隙に他プロセスが削除した場合
            raise HTTPException(404, "case not found")
        raise HTTPException(
            status_code=409,
            detail={"message": "conflict", "current": current.model_dump(mode="json")},
        )
    entry = {
        "at": now, "by": user, "kind": "update",
        "case_id": saved.id, "title": saved.title, "status": saved.status,
        "progress_pct": saved.progress_pct,
    }
    if changes:
        entry["changes"] = changes
    append_activity(entry)
    response.headers["ETag"] = _etag(saved.updated_at)
    return saved


@router.delete("/{case_id}", status_code=204)
def remove_case(case_id: str) -> Response:
    try:
        base = load_case(case_id)
    except NotFoundError:
        raise HTTPException(404, "case not found")
    delete_case(case_id)
    append_activity({
        "at": _now(), "by": current_user(), "kind": "delete",
        "case_id": case_id, "title": base.title,
    })
    return Response(status_code=204)


@router.post("/{case_id}/instructions", response_model=Case)
def add_instruction(
    case_id: str,
    payload: InstructionCreate,
    response: Response,
) -> Case:
    now = _now()
    user = current_user()
    entry = Instruction(at=now, by=user, kind=payload.kind, text=payload.text)

    def _mutate(c: Case) -> None:
        c.instructions.append(entry)

    # 指示追記はバージョンに関係なく追記だけなので filelock 下で直接更新
    try:
        saved = mutate_case(case_id, _mutate)
    except NotFoundError:
        raise HTTPException(404, "case not found")
    except ConflictError:
        raise HTTPException(409, "他のユーザが先に保存していました。再度お試しください")
    append_activity({
        "at": now, "by": user, "kind": payload.kind,
        "case_id": case_id, "title": saved.title, "text": payload.text,
    })
    response.headers["ETag"] = _etag(saved.updated_at)
    return saved


@router.put("/{case_id}/instructions/{idx}", response_model=Case)
def update_instruction(
    case_id: str,
    idx: int,
    payload: InstructionUpdate,
    response: Response,
) -> Case:
    user = current_user()
    text = payload.text.strip()
    if not text:
        raise HTTPException(400, "text is required")
    now = _now()

    def _mutate(c: Case) -> None:
        if idx < 0 or idx >= len(c.instructions):
            raise HTTPException(404, "instruction not found")
        target = c.instructions[idx]
        if target.by != user:
            raise HTTPException(403, "you can only edit your own posts")
        c.instructions[idx] = Instruction(
            at=target.at,
            by=target.by,
            kind=payload.kind or target.kind,
            text=text,
            edited_at=now,
        )

    try:
        saved = mutate_case(case_id, _mutate)
    except NotFoundError:
        raise HTTPException(404, "case not found")
    except ConflictError:
        raise HTTPException(409, "他のユーザが先に保存していました。再度お試しください")
    append_activity({
        "at": now, "by": user, "kind": "instr_edit",
        "case_id": case_id, "title": saved.title, "text": text,
    })
    response.headers["ETag"] = _etag(saved.updated_at)
    return saved


@router.delete("/{case_id}/instructions/{idx}", response_model=Case)
def delete_instruction(
    case_id: str,
    idx: int,
    response: Response,
) -> Case:
    user = current_user()
    now = _now()
    removed: dict[str, str] = {}

    def _mutate(c: Case) -> None:
        if idx < 0 or idx >= len(c.instructions):
            raise HTTPException(404, "instruction not found")
        target = c.instructions[idx]
        if target.by != user:
            raise HTTPException(403, "you can only delete your own posts")
        removed["text"] = target.text
        removed["kind"] = target.kind
        del c.instructions[idx]

    try:
        saved = mutate_case(case_id, _mutate)
    except NotFoundError:
        raise HTTPException(404, "case not found")
    except ConflictError:
        raise HTTPException(409, "他のユーザが先に保存していました。再度お試しください")
    append_activity({
        "at": now, "by": user, "kind": "instr_delete",
        "case_id": case_id, "title": saved.title,
        "text": f"[{removed['kind']}] {removed['text']}",
    })
    response.headers["ETag"] = _etag(saved.updated_at)
    return saved


@router.post("/{case_id}/clone_to_next_year", response_model=Case, status_code=201)
def clone_to_next_year(case_id: str) -> Case:
    try:
        src = load_case(case_id)
    except NotFoundError:
        raise HTTPException(404, "case not found")

    def _shift(d):
        return d.replace(year=d.year + 1) if d else None

    now = _now()
    user = current_user()
    new_case = Case(
        id=str(ULID()),
        fiscal_year=src.fiscal_year + 1,
        major_category=src.major_category,
        minor_category=src.minor_category,
        category_order=src.category_order,
        title=src.title,
        location=src.location,
        start_date=_shift(src.start_date),
        deadline=_shift(src.deadline),
        status="未着手",
        progress_pct=0,
        issues="",
        memo=src.memo,
        assignees=src.assignees,
        tags=src.tags,
        template_of=src.id,
        is_template=False,
        manual_notes=src.manual_notes,
        instructions=[],
        created_at=now,
        created_by=user,
        updated_at=now,
        updated_by=user,
        completed_at=None,
    )
    save_case_new(new_case)
    append_activity({
        "at": now, "by": user, "kind": "clone",
        "case_id": new_case.id, "source_id": src.id, "title": new_case.title,
    })
    return new_case
