from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path


class Settings:
    """TNDem の実行時設定。

    パス解決は次の優先順:
      1) 環境変数 (TNDEM_DATA_DIR / TNDEM_WEB_DIST)
      2) 配布レイアウト: {pkg}/app/server/app/core/config.py の隣に {pkg}/app/web/index.html がある
      3) 開発レイアウト: {repo}/web/dist/index.html / {repo}/dev-data
    """

    def __init__(self) -> None:
        here = Path(__file__).resolve()
        # here.parents: [0]=core, [1]=app, [2]=server, [3]=app_root(パッケージ) or repo_root(開発)
        server_parent = here.parents[3]
        # server_parent の親が配布ルート（TNDem.bat が置かれているフォルダ）
        pkg_root = server_parent.parent

        # 配布レイアウト判定: server_parent/web/assets/ が存在すれば Vite の build 成果物
        packaged_web = server_parent / "web"
        is_packaged = (packaged_web / "index.html").exists() and (packaged_web / "assets").exists()

        self.is_packaged = is_packaged
        self.pkg_root = pkg_root
        self.config_bat_path = (pkg_root / "TNDem.config.bat") if is_packaged else None

        self.data_dir = self._resolve_data_dir(server_parent, pkg_root, is_packaged)
        self.web_dist = self._resolve_web_dist(server_parent, is_packaged)

        self.cases_dir = self.data_dir / "cases"
        self.activity_dir = self.data_dir / "activity"
        self.locks_dir = self.data_dir / "locks"
        self.session_dir = self.data_dir / "session"
        self.attachments_dir = self.data_dir / "attachments"
        self.config_path = self.data_dir / "config.json"
        self.index_path = self.data_dir / "index.json"

        self.open_browser = os.environ.get("TNDEM_OPEN_BROWSER", "1") != "0"
        self.port_env = os.environ.get("TNDEM_PORT")
        # 添付ファイルの上限。MB 単位。0 で無制限。
        self.attach_max_file_mb = int(os.environ.get("TNDEM_ATTACH_MAX_FILE_MB", "50"))
        self.attach_max_case_mb = int(os.environ.get("TNDEM_ATTACH_MAX_CASE_MB", "200"))

    @staticmethod
    def _resolve_data_dir(server_parent: Path, pkg_root: Path, is_packaged: bool) -> Path:
        env = os.environ.get("TNDEM_DATA_DIR")
        if env:
            return Path(env).resolve()
        if is_packaged:
            return (pkg_root / "data").resolve()
        return (server_parent / "dev-data").resolve()

    @staticmethod
    def _resolve_web_dist(server_parent: Path, is_packaged: bool) -> Path:
        env = os.environ.get("TNDEM_WEB_DIST")
        if env:
            return Path(env).resolve()
        if is_packaged:
            return (server_parent / "web").resolve()
        return (server_parent / "web" / "dist").resolve()

    def ensure_dirs(self) -> None:
        for d in (self.cases_dir, self.activity_dir, self.locks_dir, self.session_dir, self.attachments_dir):
            d.mkdir(parents=True, exist_ok=True)


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.ensure_dirs()
    return s
