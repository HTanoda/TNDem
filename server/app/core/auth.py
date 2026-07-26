from __future__ import annotations

import getpass
import os


def current_user() -> str:
    """Windows ログオン名を取得。フォールバックは getpass、最後は 'unknown'。"""
    name = os.environ.get("USERNAME") or os.environ.get("USER")
    if name:
        return name
    try:
        return getpass.getuser()
    except Exception:
        return "unknown"


def windows_display_name() -> str:
    """Windows の「表示名（Display Name / Full Name）」を取得する。
    官公庁で Active Directory に参加している PC だと職員氏名（例: 田野田 太郎）が返る。
    取得できない環境（未参加 PC / Linux / Mac）では空文字を返す。

    1st try: Secur32!GetUserNameExW(NameDisplay) — AD ドメインユーザ
    2nd try: `net user <login>` 出力の「フル ネーム」「Full Name」行をパース
    """
    name = _get_user_name_ex_display()
    if name:
        return name
    login = os.environ.get("USERNAME") or os.environ.get("USER")
    if login:
        return _net_user_fullname(login)
    return ""


def _get_user_name_ex_display() -> str:
    try:
        import ctypes
        from ctypes import wintypes

        # EXTENDED_NAME_FORMAT.NameDisplay = 3
        secur32 = ctypes.windll.secur32  # type: ignore[attr-defined]
        GetUserNameEx = secur32.GetUserNameExW
        GetUserNameEx.argtypes = [wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.ULONG)]
        GetUserNameEx.restype = wintypes.BOOL

        size = wintypes.ULONG(512)
        buf = ctypes.create_unicode_buffer(size.value)
        if GetUserNameEx(3, buf, ctypes.byref(size)):
            return (buf.value or "").strip()
    except Exception:
        pass
    return ""


def _net_user_fullname(username: str) -> str:
    try:
        import subprocess

        creation_flags = 0x08000000  # CREATE_NO_WINDOW
        # cmd.exe の日本語出力は CP932。codepage 指定で安全にデコード
        out = subprocess.run(
            ["net", "user", username],
            capture_output=True, timeout=3,
            creationflags=creation_flags,
        )
        text = out.stdout.decode("cp932", errors="replace")
        for line in text.splitlines():
            stripped = line.strip()
            # 英語環境: "Full Name                 Tanoda Taro"
            # 日本語環境: "フル ネーム              田野田 太郎"
            low = stripped.lower()
            if low.startswith("full name") or stripped.startswith("フル"):
                # 最初の 2 語（ラベル部）を落として残りを採用
                if low.startswith("full name"):
                    rest = stripped[len("Full Name"):].strip()
                else:
                    rest = stripped[len("フル ネーム"):].strip()
                return rest
    except Exception:
        pass
    return ""
