"""FastAPI application factory wiring routes, storage, worker, and ML engines."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.config import AppSettings, load_settings
from app.engines.base import StemSeparator
from app.engines.beat_tracker import BeatTracker, create_beat_tracker
from app.engines.ensemble import OpenSourceEnsembleSeparator
from app.errors import TracksError
from app.routes.jobs import build_jobs_router
from app.routes.transcription import build_transcription_router
from app.services.store import JobStore
from app.services.worker import EventBroker, JobWorker

LOGGER = logging.getLogger("tracks.api")
ALLOWED_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1", "testserver"})


class _LoopbackOriginMiddleware:
    """Pure ASGI guard rejecting non-loopback Host headers and untrusted Origin headers."""

    def __init__(self, app: ASGIApp, allowed_origins: frozenset[str]) -> None:
        self._app = app
        self._allowed_origins = allowed_origins

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            raw_headers = scope.get("headers", ())
            host_headers: list[str] = []
            origin: str | None = None
            for k, v in raw_headers:
                key = k.decode("latin-1").lower()
                if key == "host":
                    host_headers.append(v.decode("latin-1").strip())
                elif key == "origin":
                    origin = v.decode("latin-1")
            if len(host_headers) != 1 or not host_headers[0]:
                response = JSONResponse(
                    status_code=403,
                    content={"detail": "A single loopback Host header is required."},
                )
                await response(scope, receive, send)
                return
            host_header = host_headers[0]
            if host_header.startswith("["):
                hostname = host_header[1:].split("]", 1)[0].lower()
            else:
                hostname = host_header.rsplit(":", 1)[0].lower()
            if hostname not in ALLOWED_LOOPBACK_HOSTS:
                response = JSONResponse(
                    status_code=403,
                    content={"detail": "Non-loopback Host header is not permitted."},
                )
                await response(scope, receive, send)
                return
            if origin and origin not in self._allowed_origins:
                response = JSONResponse(
                    status_code=403,
                    content={"detail": "Cross-origin request from untrusted Origin is not permitted."},
                )
                await response(scope, receive, send)
                return
        await self._app(scope, receive, send)


def create_app(
    settings: AppSettings | None = None,
    separator: StemSeparator | None = None,
    beat_tracker: BeatTracker | None = None,
) -> FastAPI:
    """Create and configure the Tracks FastAPI application."""
    resolved_settings = settings or load_settings()
    resolved_settings.ensure_directories()

    store = JobStore(resolved_settings.database_path, resolved_settings.storage_dir)
    broker = EventBroker()
    resolved_separator = separator or OpenSourceEnsembleSeparator(
        models_cache_dir=resolved_settings.models_cache_dir,
        mdx_vocal_model_name=resolved_settings.mdx_vocal_model_name,
        roformer_model_name=resolved_settings.roformer_model_name,
        demucs_model_name=resolved_settings.demucs_model_name,
        roformer_six_stem_model_name=resolved_settings.roformer_six_stem_model_name,
    )
    resolved_beat_tracker = beat_tracker or create_beat_tracker(
        models_cache_dir=resolved_settings.models_cache_dir,
        model_name=resolved_settings.beat_model_name,
    )
    worker = JobWorker(
        resolved_settings, store, resolved_separator, resolved_beat_tracker, broker
    )

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        store.backfill_existing_artwork()
        worker.start()
        try:
            yield
        finally:
            worker.stop()

    app = FastAPI(title="Tracks Stem Separator API", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(resolved_settings.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    allowed_origins = set(resolved_settings.cors_origins)
    app.add_middleware(
        _LoopbackOriginMiddleware,
        allowed_origins=frozenset(allowed_origins),
    )

    async def _handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        LOGGER.exception("Unhandled error in Tracks API")
        detail = f"{exc.__class__.__name__}: {exc}" if str(exc) else exc.__class__.__name__
        headers: dict[str, str] = {}
        origin = request.headers.get("origin")
        if origin and origin in allowed_origins:
            headers["Access-Control-Allow-Origin"] = origin
            headers["Access-Control-Allow-Credentials"] = "true"
            headers["Vary"] = "Origin"
        return JSONResponse(
            status_code=500,
            content={"detail": f"Tracks engine error: {detail}"},
            headers=headers,
        )

    app.add_exception_handler(TracksError, _handle_tracks_error)
    app.add_exception_handler(Exception, _handle_unexpected_error)
    app.include_router(
        build_jobs_router(resolved_settings, store, worker, broker, resolved_beat_tracker)
    )
    app.include_router(build_transcription_router(resolved_settings))
    return app


async def _handle_tracks_error(_: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, TracksError)
    return JSONResponse(status_code=exc.status_code, content={"detail": str(exc)})


app = create_app()
