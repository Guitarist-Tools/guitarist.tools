"""HTTP and SSE endpoints for uploading songs, tracking jobs, and streaming stems."""

from __future__ import annotations

import asyncio
import json
import uuid
from functools import lru_cache
from pathlib import Path
from typing import AsyncIterator, Literal

from fastapi import APIRouter, File, Form, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool
from starlette.types import Receive, Scope, Send

from app.config import AppSettings, supports_roformer_six_stem, supports_stem_fission
from app.engines.beat_grid import preview_beat_grid
from app.engines.beat_tracker import BeatTracker
from app.engines.tab_extractor.types import ExtractionStrategy, InstrumentKind
from app.engines.torch_runtime import detect_accelerator_label
from app.errors import FileTooLargeError, JobBusyError, JobNotFoundError, StemNotFoundError, TracksError
from app.models import (
    BeatGridPreview,
    BeatGridRequest,
    BeatMap,
    BeatMapOverridesPatch,
    JobMetadataPatch,
    JobRecord,
    JobStatus,
    OutputFormat,
    ReseparateJobRequest,
    SeparationMode,
)
from app.services.artwork import (
    MAX_UPLOADED_ARTWORK_BYTES,
    detect_artwork_media_type,
    save_uploaded_artwork,
)
from app.services.media import validate_filename
from app.services.store import JobStore, sanitize_download_stem, utc_now_iso
from app.services.worker import EventBroker, JobWorker

UPLOAD_CHUNK_BYTES = 1024 * 1024  # 1 MiB
STEM_STREAM_CHUNK_BYTES = 1024 * 1024  # 1 MiB (16x Starlette's 64 KiB default)
SSE_HEARTBEAT_SECONDS = 5.0
TERMINAL_STATUSES = frozenset({JobStatus.COMPLETED, JobStatus.FAILED})
MEDIA_TYPE_BY_FORMAT = {
    OutputFormat.WAV: "audio/wav",
    OutputFormat.MP3: "audio/mpeg",
}


class _LargeChunkFileResponse(FileResponse):
    """FileResponse with 1 MiB chunks to minimize threadpool hops for large WAV stems."""

    chunk_size = STEM_STREAM_CHUNK_BYTES


class _StemExportResponse(Response):
    """Reserve the archive through compression and the final response byte or disconnect."""

    def __init__(self, store: JobStore, job_id: str) -> None:
        super().__init__()
        self._store = store
        self._job_id = job_id

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        with self._store.exporting_stems(self._job_id):
            job = self._store.get_job(self._job_id)
            path = await run_in_threadpool(self._store.build_stems_zip, self._job_id)
            download_name = f"{sanitize_download_stem(job.original_filename)}_stems.zip"
            response = FileResponse(
                path,
                media_type="application/zip",
                filename=download_name,
                headers={"Cache-Control": "no-store"},
            )
            await response(scope, receive, send)


def build_jobs_router(
    settings: AppSettings,
    store: JobStore,
    worker: JobWorker,
    broker: EventBroker,
    beat_tracker: BeatTracker,
) -> APIRouter:
    """Create the /api/jobs router with injected dependencies."""
    router = APIRouter(prefix="/api", tags=["jobs"])

    @router.get("/health")
    def health_check() -> dict[str, object]:
        """Verify the backend service is running and report runtime accelerator info."""
        return {
            "status": "ok",
            "accelerator": _detect_accelerator_label(),
            "beat_tracker": beat_tracker.engine_name,
            "beat_model": beat_tracker.model_name,
            "storage_dir": str(settings.storage_dir),
            "models_cache_dir": str(settings.models_cache_dir),
            "roformer_six_stem_supported": supports_roformer_six_stem(),
            "stem_fission_supported": supports_stem_fission(),
        }

    @router.get("/jobs", response_model=list[JobRecord])
    def list_jobs(
        limit: int = Query(default=25, ge=1, le=100),
        offset: int = Query(default=0, ge=0, le=1_000_000),
        job_status: JobStatus | None = None,
    ) -> list[JobRecord]:
        """List a page of stem separation jobs, optionally filtered by status."""
        return store.list_jobs(limit=limit, offset=offset, job_status=job_status)

    @router.post("/jobs", response_model=JobRecord, status_code=status.HTTP_202_ACCEPTED)
    async def create_job(
        file: UploadFile,
        mode: SeparationMode = Form(SeparationMode.ENSEMBLE),
        output_format: OutputFormat = Form(OutputFormat.WAV),
        split_guitar: bool = Form(True),
        artwork: UploadFile | None = File(default=None),
        original_filename: str | None = Form(default=None),
    ) -> JobRecord:
        """Accept an audio/video upload (MP3, WAV, FLAC, OGG/Vorbis, Opus, M4A, MP4) and queue it for stem separation."""
        uploaded_name = Path(file.filename or "").name
        extension = validate_filename(uploaded_name, settings.allowed_extensions)
        display_filename = Path(original_filename).name if original_filename and original_filename.strip() else uploaded_name
        job_id = uuid.uuid4().hex[:12]

        record = store.create_job(
            job_id=job_id,
            original_filename=display_filename,
            mode=mode,
            output_format=output_format,
            split_guitar=split_guitar,
        )
        uploaded_path = store.job_dir(job_id) / f"source{extension}"
        try:
            await _save_upload_with_limit(file, uploaded_path, settings.max_upload_bytes)
            if artwork is not None:
                art_bytes = await artwork.read(MAX_UPLOADED_ARTWORK_BYTES + 1)
                saved_art = save_uploaded_artwork(art_bytes, store.artwork_path(job_id))
                if saved_art is not None:
                    record = store.update_job(job_id, has_artwork=True)
        except Exception:
            store.delete_job(job_id)
            raise

        worker.enqueue(job_id, uploaded_path)
        return record

    @router.get("/jobs/{job_id}", response_model=JobRecord)
    def get_job(job_id: str) -> JobRecord:
        """Return the current state and stems of a single job."""
        return store.get_job(job_id)

    @router.patch("/jobs/{job_id}", response_model=JobRecord)
    def update_job_metadata(job_id: str, patch: JobMetadataPatch) -> JobRecord:
        """Update user-editable song title, artist, and album metadata for a track."""
        return store.update_job_metadata(job_id, patch)

    @router.post(
        "/jobs/{job_id}/reseparate",
        response_model=JobRecord,
        status_code=status.HTTP_202_ACCEPTED,
    )
    def reseparate_job(job_id: str, body: ReseparateJobRequest) -> JobRecord:
        """Re-run stem separation in place for an existing song while preserving metadata & beat map."""
        return worker.reseparate_job(
            job_id,
            mode=body.mode,
            output_format=body.output_format,
            split_guitar=body.split_guitar,
        )

    @router.delete("/jobs/{job_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_job(job_id: str) -> None:
        """Stop active or queued processing for a job, then delete its record and audio files."""
        if store.is_exporting(job_id):
            raise JobBusyError("Wait for the ZIP export to finish before deleting this song.")
        worker.cancel_job(job_id)
        store.delete_job(job_id)

    @router.get("/jobs/{job_id}/events")
    async def stream_job_events(job_id: str, request: Request) -> StreamingResponse:
        """Stream real-time Server-Sent Events for job progress updates."""
        store.get_job(job_id)
        return StreamingResponse(
            _job_event_stream(job_id, store, broker, request),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @router.delete("/jobs/{job_id}/stems/{stem_id}", response_model=JobRecord)
    def delete_stem(job_id: str, stem_id: str) -> JobRecord:
        """Remove one generated stem while retaining the song for re-separation."""
        return worker.delete_stem(job_id, stem_id)

    @router.get("/jobs/{job_id}/stems/{stem_id}")
    def download_stem(
        job_id: str,
        stem_id: str,
        download: bool = False,
        v: str | None = None,
    ) -> FileResponse:
        """Stream or download an individual extracted audio stem with Range support."""
        stem, stem_path = store.resolve_stem_path(job_id, stem_id)
        job = store.get_job(job_id)
        download_name = f"{sanitize_download_stem(job.original_filename)}_{stem.filename}"
        version_token = v.strip() if v else ""
        cache_control = (
            "private, max-age=86400, immutable"
            if version_token and not download
            else "no-store"
        )
        return _LargeChunkFileResponse(
            path=stem_path,
            media_type=MEDIA_TYPE_BY_FORMAT[stem.format],
            filename=download_name if download else None,
            headers={"Cache-Control": cache_control},
        )

    @router.get("/jobs/{job_id}/download")
    def download_all_stems(job_id: str) -> Response:
        """Download a ZIP archive containing all extracted stems for a job."""
        return _StemExportResponse(store, job_id)

    @router.get("/jobs/{job_id}/artwork")
    def get_job_artwork(job_id: str) -> FileResponse:
        """Serve the extracted or user-uploaded album cover image."""
        artwork_path = store.resolve_artwork_path(job_id)
        return FileResponse(
            path=artwork_path,
            media_type=detect_artwork_media_type(artwork_path),
            headers={
                "Cache-Control": "private, max-age=86400",
                "X-Content-Type-Options": "nosniff",
            },
        )

    @router.put("/jobs/{job_id}/artwork", response_model=JobRecord)
    async def upload_job_artwork(
        job_id: str, artwork: UploadFile = File(...)
    ) -> JobRecord:
        """Upload or replace cover artwork (JPEG, PNG, or WebP, up to 10 MB) for a song."""
        raw_bytes = await artwork.read(MAX_UPLOADED_ARTWORK_BYTES + 1)
        return await asyncio.to_thread(store.set_job_artwork, job_id, raw_bytes)

    @router.delete("/jobs/{job_id}/artwork", response_model=JobRecord)
    def delete_job_artwork(job_id: str) -> JobRecord:
        """Remove custom or extracted cover artwork from a song."""
        return store.delete_job_artwork(job_id)

    @router.get("/jobs/{job_id}/beat-map", response_model=BeatMap)
    def get_beat_map(job_id: str) -> BeatMap:
        """Return the persisted variable-tempo beat map for a track."""
        return store.load_beat_map(job_id)

    @router.post("/jobs/{job_id}/beat-map", response_model=BeatMap)
    def analyze_beat_map(
        job_id: str, force: bool = False, replace_revision: int | None = None
    ) -> BeatMap:
        """Run AI beat & downbeat analysis on demand for an existing extracted track."""
        return worker.analyze_existing_job(job_id, force=force, replace_revision=replace_revision)

    @router.post("/jobs/{job_id}/beat-map/preview", response_model=BeatGridPreview)
    def preview_grid(job_id: str, body: BeatGridRequest) -> BeatGridPreview:
        """Render the draft or suggest new barlines without modifying the song."""
        return preview_beat_grid(store.load_beat_map(job_id), body)

    @router.put("/jobs/{job_id}/beat-map", response_model=BeatMap)
    def save_grid(job_id: str, body: BeatGridRequest) -> BeatMap:
        """Commit an explicit grid only. Inference is always previewed first."""
        if body.reanalyze:
            raise TracksError("Preview re-analysis before saving.", 422)
        preview = preview_grid(job_id, body)
        if preview.conflicts:
            raise TracksError(preview.conflicts[0], 422)
        updated = preview.map.model_copy(update={"revision": body.revision + 1})
        broker.publish(store.save_beat_map(job_id, updated, expected_revision=body.revision))
        return updated

    @router.patch("/jobs/{job_id}/beat-map", response_model=BeatMap)
    def update_beat_map_overrides(
        job_id: str, patch: BeatMapOverridesPatch
    ) -> BeatMap:
        """Persist user feel, downbeat phase, and timing offset overrides for a track."""
        return store.update_beat_map_overrides(job_id, patch)

    @router.post("/jobs/{job_id}/extract-tab")
    def extract_job_tab(
        job_id: str, body: TabExtractionRequest | None = None
    ) -> dict[str, object]:
        """Experimental: extract playable guitar or bass tablature from an extracted track's stem."""
        from app.engines.tab_extractor import (
            build_extraction_config_for_instrument,
            extract_tab_from_track_dir,
        )

        req = body or TabExtractionRequest()
        store.get_job(job_id)  # Ensure job exists
        track_dir = store.job_dir(job_id)
        cfg = build_extraction_config_for_instrument(
            instrument=req.instrument,
            strategy=req.strategy,
            stem_name=req.stem_name,
            string_count=req.string_count,
            start_sec=req.start_sec,
            end_sec=req.end_sec,
        )
        try:
            result = extract_tab_from_track_dir(
                track_dir, settings.models_cache_dir, config=cfg
            )
        except FileNotFoundError as exc:
            raise StemNotFoundError(
                f"Stem '{cfg.stem_name}' is not available for job {job_id}."
            ) from exc
        return result.to_frontend_dict()

    @router.post("/jobs/{job_id}/sync-tab")
    def sync_job_tab(job_id: str, body: TabSyncRequest) -> dict[str, object]:
        """Synchronize an existing guitar or bass tab's bars against this track's real audio timeline."""
        from app.engines.tab_extractor.tab_sync import sync_tab_to_track_dir

        store.get_job(job_id)  # Ensure job exists
        track_dir = store.job_dir(job_id)
        result = sync_tab_to_track_dir(
            track_dir=track_dir,
            bars=body.bars,
            default_bpm=body.bpm,
            preferred_role=body.role,
            force=body.force,
            instrument=body.instrument,
        )
        return result.to_dict()

    return router


class TabSyncRequest(BaseModel):
    """Existing tab bars payload to synchronize to an extracted song's real audio."""

    model_config = ConfigDict(frozen=True)

    bpm: float = Field(default=120.0, ge=20.0, le=400.0, allow_inf_nan=False)
    role: str = "rhythm"
    instrument: Literal["guitar", "bass"] = "guitar"
    force: bool = False
    bars: list[dict[str, object]] = Field(max_length=1024)


class TabExtractionRequest(BaseModel):
    """Optional parameters for experimental audio-to-tab extraction."""

    model_config = ConfigDict(frozen=True)

    instrument: InstrumentKind = "guitar"
    strategy: ExtractionStrategy = "h4_hybrid_cleaned_onset"
    stem_name: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]+$")
    string_count: int = Field(default=4, ge=4, le=8)
    start_sec: float | None = None
    end_sec: float | None = None


async def _save_upload_with_limit(
    upload: UploadFile, destination: Path, max_bytes: int
) -> None:
    total_bytes = 0
    with destination.open("wb") as handle:
        while True:
            chunk = await upload.read(UPLOAD_CHUNK_BYTES)
            if not chunk:
                break
            total_bytes += len(chunk)
            if total_bytes > max_bytes:
                raise FileTooLargeError(
                    f"File exceeds the maximum allowed upload size of {max_bytes // (1024 * 1024)} MB."
                )
            handle.write(chunk)


async def _job_event_stream(
    job_id: str, store: JobStore, broker: EventBroker, request: Request
) -> AsyncIterator[str]:
    # Subscribe before reading the snapshot so a terminal transition right after
    # stream setup is either captured in `initial` or queued in `subscriber_queue`.
    subscriber_queue = broker.subscribe(job_id)
    try:
        try:
            initial = store.get_job(job_id)
        except JobNotFoundError:
            return
        yield _format_sse(initial)
        if initial.status in TERMINAL_STATUSES:
            return

        last_snapshot = initial
        while not await request.is_disconnected():
            try:
                update = await asyncio.wait_for(
                    subscriber_queue.get(), timeout=SSE_HEARTBEAT_SECONDS
                )
            except asyncio.TimeoutError:
                yield f"event: heartbeat\ndata: {json.dumps({'ts': utc_now_iso()})}\n\n"
                continue
            if update is None:
                return
            if update == last_snapshot:
                continue
            last_snapshot = update
            yield _format_sse(update)
            if update.status in TERMINAL_STATUSES:
                return
    finally:
        broker.unsubscribe(job_id, subscriber_queue)


def _format_sse(record: JobRecord) -> str:
    return f"event: progress\ndata: {record.model_dump_json()}\n\n"


@lru_cache(maxsize=1)
def _detect_accelerator_label() -> str:
    return detect_accelerator_label()
