"""FastAPI application factory wiring routes, storage, worker, and ML engines."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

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
