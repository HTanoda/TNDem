from __future__ import annotations

import json
from datetime import date, datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from ..core.config import get_settings

router = APIRouter(prefix="/api/activity", tags=["activity"])


class ActivityEntry(BaseModel):
    at: datetime
    by: str | None = None
    kind: str
    case_id: str | None = None
    title: str | None = None
    status: str | None = None
    progress_pct: int | None = None
    text: str | None = None
    source_id: str | None = None
    target_fiscal_year: int | None = None
    source_fiscal_year: int | None = None
    fiscal_year: int | None = None
    count: int | None = None
    changes: list[dict[str, Any]] | None = None


class ActivityResponse(BaseModel):
    total: int
    entries: list[ActivityEntry]


def _iter_files() -> list:
    d = get_settings().activity_dir
    if not d.exists():
        return []
    return sorted(d.glob("*.jsonl"), reverse=True)


def _parse_dt(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s)
    except ValueError:
        try:
            return datetime.combine(date.fromisoformat(s), datetime.min.time())
        except ValueError as e:
            raise HTTPException(400, f"invalid date: {s}") from e


def _read_all() -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for p in _iter_files():
        try:
            with open(p, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        out.append(json.loads(line))
                    except Exception:
                        continue
        except OSError:
            continue
    return out


@router.get("", response_model=ActivityResponse)
def list_activity(
    case_id: str | None = Query(None, alias="caseId"),
    by: str | None = None,
    kind: str | None = None,
    q: str | None = None,
    date_from: str | None = Query(None, alias="from"),
    date_to: str | None = Query(None, alias="to"),
    limit: int = Query(200, ge=1, le=2000),
    offset: int = Query(0, ge=0),
) -> ActivityResponse:
    df = _parse_dt(date_from)
    dt = _parse_dt(date_to)
    if dt is not None and len(date_to or "") == 10:
        dt = dt.replace(hour=23, minute=59, second=59)

    entries = _read_all()
    norm: list[dict[str, Any]] = []
    for e in entries:
        at_raw = e.get("at")
        try:
            at = datetime.fromisoformat(at_raw) if isinstance(at_raw, str) else None
        except ValueError:
            at = None
        if at is None:
            continue
        if df and at < df:
            continue
        if dt and at > dt:
            continue
        if case_id and e.get("case_id") != case_id:
            continue
        if by and e.get("by") != by:
            continue
        if kind and e.get("kind") != kind:
            continue
        if q:
            ql = q.lower()
            hay = " ".join(
                str(e.get(k) or "") for k in ("title", "text", "by", "case_id", "kind")
            ).lower()
            if ql not in hay:
                continue
        e["at"] = at
        norm.append(e)

    norm.sort(key=lambda x: x["at"], reverse=True)
    total = len(norm)
    sliced = norm[offset : offset + limit]
    return ActivityResponse(
        total=total,
        entries=[ActivityEntry(**e) for e in sliced],
    )
