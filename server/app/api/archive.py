from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..core.auth import current_user
from ..core.models import Case, CaseSummary
from ..core.storage import (
    ConflictError,
    NotFoundError,
    append_activity,
    archive_case,
    archive_year,
    duplicate_cases_to_year,
    list_archive_years,
    list_archived_cases,
    list_summaries,
    restore_case,
)

router = APIRouter(prefix="/api", tags=["archive"])


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class ArchiveYearInfo(BaseModel):
    fiscal_year: int
    count: int


class ArchiveYearRequest(BaseModel):
    status_filter: str | None = "完了"


class ArchiveYearResponse(BaseModel):
    fiscal_year: int
    moved: list[str]


class DuplicateRequest(BaseModel):
    source_fiscal_year: int
    target_fiscal_year: int
    case_ids: list[str] | None = None
    only_templates: bool = False
    shift_dates: bool = True


class DuplicateResponse(BaseModel):
    created: list[Case] = Field(default_factory=list)


class BulkCaseIdsRequest(BaseModel):
    case_ids: list[str]


class BulkResultResponse(BaseModel):
    fiscal_year: int
    moved: list[str]
    failed: list[str] = Field(default_factory=list)


@router.get("/archive", response_model=list[ArchiveYearInfo])
def list_archive() -> list[ArchiveYearInfo]:
    return [ArchiveYearInfo(fiscal_year=fy, count=n) for fy, n in list_archive_years()]


@router.get("/archive/{fiscal_year}/cases", response_model=list[CaseSummary])
def list_archive_cases(fiscal_year: int) -> list[CaseSummary]:
    return list_archived_cases(fiscal_year)


@router.post("/archive/{fiscal_year}", response_model=ArchiveYearResponse)
def archive_fiscal_year(fiscal_year: int, payload: ArchiveYearRequest | None = None) -> ArchiveYearResponse:
    status_filter = payload.status_filter if payload else "完了"
    moved = archive_year(fiscal_year, status_filter=status_filter)
    append_activity({
        "at": _now(), "by": current_user(), "kind": "archive_year",
        "fiscal_year": fiscal_year, "count": len(moved),
        "status_filter": status_filter,
    })
    return ArchiveYearResponse(fiscal_year=fiscal_year, moved=moved)


@router.post("/archive/{fiscal_year}/cases/{case_id}", response_model=ArchiveYearResponse)
def archive_single(fiscal_year: int, case_id: str) -> ArchiveYearResponse:
    """単一案件をアーカイブ（fiscal_year はパス用で実際の fy はファイルから読む）。"""
    try:
        fy = archive_case(case_id)
    except NotFoundError:
        raise HTTPException(404, "case not found")
    except ConflictError as e:
        raise HTTPException(409, str(e))
    append_activity({
        "at": _now(), "by": current_user(), "kind": "archive_case",
        "fiscal_year": fy, "case_id": case_id,
    })
    return ArchiveYearResponse(fiscal_year=fy, moved=[case_id])


@router.post("/archive/{fiscal_year}/cases/{case_id}/restore", response_model=ArchiveYearResponse)
def restore_single(fiscal_year: int, case_id: str) -> ArchiveYearResponse:
    try:
        restore_case(case_id, fiscal_year)
    except NotFoundError:
        raise HTTPException(404, "archived case not found")
    except ValueError as e:
        raise HTTPException(409, str(e))
    except ConflictError as e:
        raise HTTPException(409, str(e))
    append_activity({
        "at": _now(), "by": current_user(), "kind": "restore_case",
        "fiscal_year": fiscal_year, "case_id": case_id,
    })
    return ArchiveYearResponse(fiscal_year=fiscal_year, moved=[case_id])


@router.post("/archive/{fiscal_year}/bulk_archive", response_model=BulkResultResponse)
def bulk_archive(fiscal_year: int, payload: BulkCaseIdsRequest) -> BulkResultResponse:
    """選択した case_ids を一括でアーカイブ。fiscal_year はパス用ラベル（実 fy はファイルから読む）。"""
    moved: list[str] = []
    failed: list[str] = []
    for cid in payload.case_ids:
        try:
            archive_case(cid)
            moved.append(cid)
        except (NotFoundError, ConflictError):
            failed.append(cid)
    if moved:
        append_activity({
            "at": _now(), "by": current_user(), "kind": "archive_bulk",
            "fiscal_year": fiscal_year, "count": len(moved),
        })
    return BulkResultResponse(fiscal_year=fiscal_year, moved=moved, failed=failed)


@router.post("/archive/{fiscal_year}/bulk_restore", response_model=BulkResultResponse)
def bulk_restore(fiscal_year: int, payload: BulkCaseIdsRequest) -> BulkResultResponse:
    moved: list[str] = []
    failed: list[str] = []
    for cid in payload.case_ids:
        try:
            restore_case(cid, fiscal_year)
            moved.append(cid)
        except (NotFoundError, ValueError, ConflictError):
            failed.append(cid)
    if moved:
        append_activity({
            "at": _now(), "by": current_user(), "kind": "restore_bulk",
            "fiscal_year": fiscal_year, "count": len(moved),
        })
    return BulkResultResponse(fiscal_year=fiscal_year, moved=moved, failed=failed)


@router.post("/year/duplicate", response_model=DuplicateResponse)
def duplicate_year(payload: DuplicateRequest) -> DuplicateResponse:
    if payload.source_fiscal_year == payload.target_fiscal_year:
        raise HTTPException(400, "source and target fiscal year must differ")

    ids: list[str]
    if payload.case_ids:
        ids = list(payload.case_ids)
    else:
        summaries = [s for s in list_summaries() if s.fiscal_year == payload.source_fiscal_year]
        if payload.only_templates:
            # list_summaries は is_template を持たないので full load が必要
            from ..core.storage import load_case
            filtered: list[str] = []
            for s in summaries:
                try:
                    c = load_case(s.id)
                    if c.is_template:
                        filtered.append(s.id)
                except NotFoundError:
                    continue
            ids = filtered
        else:
            ids = [s.id for s in summaries]

    if not ids:
        return DuplicateResponse(created=[])

    created = duplicate_cases_to_year(
        ids, target_fy=payload.target_fiscal_year, shift_dates=payload.shift_dates
    )
    append_activity({
        "at": _now(), "by": current_user(), "kind": "duplicate_year",
        "source_fiscal_year": payload.source_fiscal_year,
        "target_fiscal_year": payload.target_fiscal_year,
        "count": len(created),
    })
    return DuplicateResponse(created=created)
