# =============================================================
# pythonw.exe 配下での stdout/stderr 対策
#   pythonw.exe は GUI 用のため sys.stdout / sys.stderr が None
#   になっており、print() や logging.StreamHandler、uvicorn の
#   起動ログなどが即死する。ここでファイルに逃がしておく。
#   ※ 他の import より前に実行する必要があるため、最上段に置く。
# =============================================================
import sys as _sys
import os as _os
import time as _time

if _sys.stdout is None or _sys.stderr is None:
    # launcher.py は app\server\ 配下にある想定。
    # 配布ルート (..\..) 直下に logs\ を作る。
    _base = _os.path.dirname(_os.path.abspath(__file__))
    _log_dir = _os.path.abspath(_os.path.join(_base, "..", "..", "logs"))
    try:
        _os.makedirs(_log_dir, exist_ok=True)
        _log_name = _time.strftime("app-%Y%m%d.log")
        _log_path = _os.path.join(_log_dir, _log_name)
        _f = open(_log_path, "a", encoding="utf-8", buffering=1)
        _sys.stdout = _f
        _sys.stderr = _f
        # 30日より古いログファイルを削除 (失敗しても起動は継続する)
        try:
            import glob as _glob
            _cutoff = _time.time() - 30 * 86400
            for _old in _glob.glob(_os.path.join(_log_dir, "app-*.log")):
                try:
                    if _os.path.getmtime(_old) < _cutoff:
                        _os.remove(_old)
                except Exception:
                    pass
        except Exception:
            pass
    except Exception:
        # ログファイルが作れない環境でも死なないよう、
        # 最低限ダミーの書き込み先に差し替える。
        class _Devnull:
            def write(self, *a, **k): pass
            def flush(self): pass
        _sys.stdout = _Devnull()
        _sys.stderr = _Devnull()
# =============================================================

import os
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path


def _find_free_port(preferred: int | None = None) -> int:
    if preferred:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", preferred))
                return preferred
            except OSError:
                pass
    for p in range(30000, 40000):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    raise RuntimeError("no free port")


def _write_session(port: int) -> None:
    from app.core.auth import current_user
    from app.core.config import get_settings
    s = get_settings()
    s.session_dir.mkdir(parents=True, exist_ok=True)
    path = s.session_dir / f"{current_user()}.json"
    path.write_text(
        f'{{"port": {port}, "pid": {os.getpid()}, "started_at": "{time.strftime("%Y-%m-%dT%H:%M:%S")}"}}',
        encoding="utf-8",
    )


def _open_browser_later(url: str, delay: float = 1.2) -> None:
    def _go() -> None:
        time.sleep(delay)
        try:
            webbrowser.open(url)
        except Exception:
            pass
    threading.Thread(target=_go, daemon=True).start()


def _try_reuse_existing_server() -> str | None:
    """既に起動中の自分のサーバがあれば、その URL を返す。無ければ None。

    セッションファイルのポートに対して /api/me を叩き、200 かつ
    username を含む JSON が返れば「起動中」と判定する。
    失敗時 (ファイル無し / JSON 不正 / 接続不可 / タイムアウト) は
    すべて None を返し、通常起動へフォールバックする。
    """
    import json
    import urllib.request

    try:
        from app.core.auth import current_user
        from app.core.config import get_settings

        s = get_settings()
        path = s.session_dir / f"{current_user()}.json"
        if not path.exists():
            return None
        info = json.loads(path.read_text(encoding="utf-8"))
        port = int(info["port"])

        url = f"http://127.0.0.1:{port}"
        with urllib.request.urlopen(f"{url}/api/me", timeout=1.5) as resp:
            if resp.status != 200:
                return None
            body = json.loads(resp.read().decode("utf-8"))
            if "username" in body:
                return url
    except Exception:
        return None
    return None


def main() -> int:
    server_dir = Path(__file__).resolve().parent
    sys.path.insert(0, str(server_dir))

    if os.environ.get("TNDEM_FORCE_NEW") != "1":
        existing_url = _try_reuse_existing_server()
        if existing_url:
            print(f"[TNDem] 既に起動中のサーバを再利用します: {existing_url}")
            if os.environ.get("TNDEM_OPEN_BROWSER", "1") != "0":
                try:
                    webbrowser.open(existing_url)
                except Exception:
                    pass
            return 0

    import uvicorn

    preferred = None
    if os.environ.get("TNDEM_PORT"):
        try:
            preferred = int(os.environ["TNDEM_PORT"])
        except ValueError:
            preferred = None
    port = _find_free_port(preferred)

    _write_session(port)

    from app.core.config import get_settings
    get_settings()

    url = f"http://127.0.0.1:{port}"
    print(f"[TNDem] starting at {url}")

    if os.environ.get("TNDEM_OPEN_BROWSER", "1") != "0":
        _open_browser_later(url)

    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=port,
        log_level="info",
        reload=False,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
