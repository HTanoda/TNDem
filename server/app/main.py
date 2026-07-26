from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .api import activity, archive, attachments, cases, gantt, imports, meta
from .core.backup import run_daily_backup_async
from .core.config import get_settings
from .version import APP_VERSION


def create_app() -> FastAPI:
    settings = get_settings()
    run_daily_backup_async()
    app = FastAPI(title="TNDem", version=APP_VERSION)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["ETag"],
    )

    app.include_router(meta.router)
    app.include_router(imports.router)
    app.include_router(cases.router)
    app.include_router(gantt.router)
    app.include_router(archive.router)
    app.include_router(activity.router)
    app.include_router(attachments.router)

    dist = settings.web_dist
    if dist.exists():
        app.mount(
            "/assets",
            StaticFiles(directory=str(dist / "assets")),
            name="assets",
        )

        @app.get("/", include_in_schema=False)
        def _root() -> FileResponse:
            return FileResponse(str(dist / "index.html"))

        @app.get("/{full_path:path}", include_in_schema=False)
        def _spa_fallback(full_path: str) -> FileResponse:
            candidate = dist / full_path
            if candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(dist / "index.html"))

    return app


app = create_app()
