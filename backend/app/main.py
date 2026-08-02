from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import Config, load_config
from .routers import annotations, classes, export, images, progress
from .storage import Storage


def create_app(config: Config | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        cfg = config or load_config()
        storage = Storage(cfg)
        storage.scan()
        app.state.cfg = cfg
        app.state.storage = storage
        yield

    app = FastAPI(title="Image Annotator", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(images.router)
    app.include_router(annotations.router)
    app.include_router(classes.router)
    app.include_router(progress.router)
    app.include_router(export.router)

    @app.get("/api/health")
    def health():
        return {"ok": True}

    dist = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
    if dist.exists():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")

    return app


app = create_app()
