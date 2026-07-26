from __future__ import annotations

import re
from datetime import datetime, timezone
from urllib.parse import quote

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from ulid import ULID

from ..core.auth import current_user
from ..core.config import get_settings
from ..core.models import Attachment, Case
from ..core.storage import (
    ConflictError,
    NotFoundError,
    append_activity,
    attachment_path,
    case_attachments_total_size,
    delete_attachment_blob,
    load_case,
    mutate_case,
    save_attachment_blob,
)

router = APIRouter(prefix="/api/cases/{case_id}/attachments", tags=["attachments"])


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _safe_filename(name: str) -> str:
    """パストラバーサル対策。ファイル名から / \\ : * ? " < > | を除去し、空なら _ にする。"""
    base = name.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    cleaned = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", base).strip(" .")
    return cleaned or "untitled"


@router.post("", response_model=Attachment, status_code=201)
async def upload_attachment(case_id: str, file: UploadFile = File(...)) -> Attachment:
    try:
        base = load_case(case_id)
    except NotFoundError:
        raise HTTPException(404, "case not found")

    settings = get_settings()
    data = await file.read()
    size = len(data)

    if settings.attach_max_file_mb > 0 and size > settings.attach_max_file_mb * 1024 * 1024:
        raise HTTPException(
            413,
            f"ファイルサイズが上限（{settings.attach_max_file_mb} MB）を超えています",
        )
    if settings.attach_max_case_mb > 0:
        existing = case_attachments_total_size(case_id)
        if existing + size > settings.attach_max_case_mb * 1024 * 1024:
            raise HTTPException(
                413,
                f"案件あたりの合計サイズが上限（{settings.attach_max_case_mb} MB）を超えます",
            )

    aid = str(ULID())
    name = _safe_filename(file.filename or "untitled")
    save_attachment_blob(case_id, aid, name, data)

    user = current_user()
    now = _now()
    att = Attachment(
        id=aid,
        name=name,
        size=size,
        content_type=file.content_type or "application/octet-stream",
        uploaded_at=now,
        uploaded_by=user,
    )

    def _mutate(c: Case) -> None:
        c.attachments.append(att)

    try:
        saved = mutate_case(case_id, _mutate)
    except NotFoundError:
        # 保存後に案件が消えていた → blob を巻き戻す
        delete_attachment_blob(case_id, aid, name)
        raise HTTPException(404, "case not found")
    except ConflictError:
        # 競合時はファイルを巻き戻して再試行を促す
        delete_attachment_blob(case_id, aid, name)
        raise HTTPException(409, "他のユーザが先に保存していました。再度お試しください")

    append_activity({
        "at": now, "by": user, "kind": "attach",
        "case_id": case_id, "title": saved.title, "text": name,
    })
    return att


@router.get("/{attachment_id}")
def download_attachment(case_id: str, attachment_id: str) -> FileResponse:
    try:
        base = load_case(case_id)
    except NotFoundError:
        raise HTTPException(404, "case not found")
    att = next((a for a in base.attachments if a.id == attachment_id), None)
    if not att:
        raise HTTPException(404, "attachment not found")
    p = attachment_path(case_id, att.id, att.name)
    if not p.exists():
        raise HTTPException(404, "attachment file missing")
    encoded = quote(att.name)
    return FileResponse(
        str(p),
        media_type=att.content_type or "application/octet-stream",
        filename=att.name,
        headers={
            # RFC 5987: 日本語ファイル名を安全に
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded}",
        },
    )


@router.delete("/{attachment_id}", status_code=204)
def delete_attachment(case_id: str, attachment_id: str):
    removed_name: dict[str, str] = {}

    def _mutate(c: Case) -> None:
        att = next((a for a in c.attachments if a.id == attachment_id), None)
        if not att:
            raise HTTPException(404, "attachment not found")
        delete_attachment_blob(case_id, att.id, att.name)
        removed_name["name"] = att.name
        c.attachments = [a for a in c.attachments if a.id != attachment_id]

    try:
        saved = mutate_case(case_id, _mutate)
    except NotFoundError:
        raise HTTPException(404, "case not found")
    except ConflictError:
        raise HTTPException(409, "他のユーザが先に保存していました。再読み込みして再度お試しください")
    append_activity({
        "at": _now(), "by": current_user(), "kind": "attach_delete",
        "case_id": case_id, "title": saved.title, "text": removed_name["name"],
    })
    from fastapi import Response
    return Response(status_code=204)
