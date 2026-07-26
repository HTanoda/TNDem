from __future__ import annotations

import os
import threading
from pathlib import Path

from fastapi import APIRouter, Header, HTTPException

from ..core.auth import current_user, windows_display_name
from ..core.config import get_settings
from ..core.models import (
    ConfigDoc,
    DataDirInfo,
    DataDirUpdateRequest,
    DataDirUpdateResponse,
    MeResponse,
    MergeUserRequest,
    MergeUserResponse,
)
from ..core.storage import (
    _config_lock,
    ensure_user_registered,
    load_config_doc,
    replace_assignee_everywhere,
    save_config_doc,
)
from ..version import APP_VERSION

router = APIRouter(prefix="/api", tags=["meta"])


@router.get("/me", response_model=MeResponse)
def me() -> MeResponse:
    login = current_user()
    win_display = windows_display_name()
    doc = ensure_user_registered(login, default_display=win_display)
    u = next((x for x in doc.users if x.login == login), None)
    return MeResponse(username=login, display=(u.display if u else login), version=APP_VERSION)


@router.get("/config", response_model=ConfigDoc)
def get_config() -> ConfigDoc:
    return load_config_doc()


@router.put("/config", response_model=ConfigDoc)
def put_config(
    doc: ConfigDoc,
    if_match: str | None = Header(default=None, alias="If-Match"),
) -> ConfigDoc:
    if if_match is None:
        raise HTTPException(428, "If-Match header required")
    try:
        expected = int(if_match.strip('"'))
    except ValueError:
        raise HTTPException(400, "invalid If-Match header")
    with _config_lock():
        current = load_config_doc()
        if expected != current.revision:
            raise HTTPException(
                status_code=409,
                detail={"message": "conflict", "current": current.model_dump(mode="json")},
            )
        # save_config_doc が revision を +1 するので、現在値に合わせてから保存
        doc.revision = current.revision
        save_config_doc(doc)
    return doc


@router.post("/shutdown")
def shutdown() -> dict:
    # レスポンスを返した直後にプロセスを落とす（クライアントが完了画面を受け取れるように 0.5 秒待つ）
    threading.Timer(0.5, lambda: os._exit(0)).start()
    return {"ok": True}


@router.get("/system/data-dir", response_model=DataDirInfo)
def get_data_dir() -> DataDirInfo:
    s = get_settings()
    return DataDirInfo(
        current=str(s.data_dir),
        config_bat_path=str(s.config_bat_path) if s.config_bat_path else None,
        can_change=s.is_packaged and s.config_bat_path is not None,
    )


@router.post("/system/data-dir", response_model=DataDirUpdateResponse)
def update_data_dir(payload: DataDirUpdateRequest) -> DataDirUpdateResponse:
    s = get_settings()
    if not s.is_packaged or s.config_bat_path is None:
        raise HTTPException(400, "保存先の変更は配布版でのみ利用できます（開発モードでは無効）")

    raw = (payload.path or "").strip().strip('"')
    if not raw:
        raise HTTPException(400, "パスが空です")

    try:
        new_path = Path(raw).resolve()
    except OSError as e:
        raise HTTPException(400, f"パスを解釈できません: {e}")

    if new_path == s.data_dir:
        raise HTTPException(400, "現在の保存先と同じパスです")

    # ディレクトリ作成 & 書込みテスト
    try:
        new_path.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        raise HTTPException(400, f"フォルダを作成できません: {e}")
    if not new_path.is_dir():
        raise HTTPException(400, "指定されたパスはフォルダではありません")

    test_file = new_path / ".tndem-write-test"
    try:
        test_file.write_text("ok", encoding="ascii")
        test_file.unlink()
    except OSError as e:
        raise HTTPException(400, f"フォルダに書き込めません: {e}")

    # TNDem.config.bat を CP932 + CRLF で書き出す（setup.ps1 と同じ形式）
    lines = [
        "@echo off",
        "REM TNDem 設定画面で更新されたファイルです",
        "REM 保存先を再変更する場合は、アプリの設定画面から行ってください",
        f'set "TNDEM_DATA_DIR={new_path}"',
    ]
    content = "\r\n".join(lines) + "\r\n"
    try:
        s.config_bat_path.write_bytes(content.encode("cp932"))
    except OSError as e:
        raise HTTPException(500, f"TNDem.config.bat の更新に失敗しました: {e}")

    return DataDirUpdateResponse(
        current=str(s.data_dir),
        new_path=str(new_path),
        config_bat_path=str(s.config_bat_path),
    )


@router.post("/users/merge", response_model=MergeUserResponse)
def merge_user(payload: MergeUserRequest) -> MergeUserResponse:
    if not payload.alias or not payload.login:
        raise HTTPException(400, "alias and login required")
    if payload.alias == payload.login:
        return MergeUserResponse(replaced=0)
    if not any(u.login == payload.login for u in load_config_doc().users):
        raise HTTPException(404, f"login '{payload.login}' not found in users master")
    # 案件側の置換はロック外（case ごとの filelock を使うため）
    n = replace_assignee_everywhere(payload.alias, payload.login)
    # 同定記録として aliases に残す（将来のサジェスト用）
    with _config_lock():
        doc = load_config_doc()
        for u in doc.users:
            if u.login == payload.login and payload.alias not in u.aliases and payload.alias != u.login:
                u.aliases.append(payload.alias)
                save_config_doc(doc)
                break
    return MergeUserResponse(replaced=n)
