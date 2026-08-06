from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from .config import Config, load_config
from .db import Database
from .projects import ProjectRegistry
from .routers import (
    annotations,
    classes,
    export,
    images,
    predict,
    progress,
    projects,
    segment,
)
from .storage import Storage


def create_app(config: Config | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        cfg = config or load_config()
        db = Database(cfg.data_dir / "app.db")
        registry = ProjectRegistry(cfg, db)
        registry.bootstrap()
        app.state.cfg = cfg
        app.state.db = db
        app.state.registry = registry
        yield

    app = FastAPI(title="Image Annotator", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(projects.router)
    app.include_router(images.router)
    app.include_router(annotations.router)
    app.include_router(classes.router)
    app.include_router(progress.router)
    app.include_router(export.router)
    app.include_router(predict.router)
    app.include_router(segment.router)

    @app.get("/api/health")
    def health():
        return {"ok": True}

    # SPA: serve built assets from dist/ and fall back to index.html so the
    # History-API routes (/p/<slug>, /p/<slug>/annotate) work on deep links.
    dist = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if not dist.exists():
            return {"ok": True}
        candidate = (dist / path).resolve()
        if path and str(candidate).startswith(str(dist.resolve())) and candidate.is_file():
            # sw.js must never be served from the browser HTTP cache, or a
            # shipped SW update check gets stale bytes and the old SW (with
            # its stale tile cache) survives forever.
            if path == "sw.js":
                return FileResponse(candidate, headers={"Cache-Control": "no-cache"})
            return FileResponse(candidate)
        return FileResponse(dist / "index.html")

    return app


app = create_app()
