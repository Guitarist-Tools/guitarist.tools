"""Sequential background job processor and SSE event broadcaster."""

from __future__ import annotations

import asyncio
import gc
import logging
import queue
import shutil
import threading
from pathlib import Path

from app.config import AppSettings
from app.engines.base import STEM_CATALOG, STEM_ORDER, ProgressDetail, StemSeparator
from app.engines.beat_tracker import BeatTracker
from app.engines.crossover_detector import analyze_bass_guitar_crossover_wavs
from app.engines.progress_capture import (
    check_job_cancelled,
    interpolate_progress,
    job_cancellation_scope,
    torch_cancellation_guard,
)
from app.engines.torch_runtime import get_loaded_torch
from app.errors import (
    BeatAnalysisError,
    JobBusyError,
    JobCancelledError,
    JobNotFoundError,
    TracksError,
)
from app.models import (
    BeatMap,
    BeatMapStatus,
    JobRecord,
    JobStatus,
    OutputFormat,
    SeparationDiagnostics,
    SeparationMode,
    SeparationRequest,
    StemMetadata,
)
from app.services.artwork import extract_artwork_to_temp
from app.services.media import (
    encode_stem_output,
    extract_normalized_wav,
    mix_stems_to_wav,
    probe_media,
)
from app.services.store import JobStore, utc_now_iso

logger = logging.getLogger(__name__)


class EventBroker:
    """In-memory pub/sub broker delivering job updates to async SSE subscribers."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: dict[
            str, list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[JobRecord | None]]]
        ] = {}

    def subscribe(self, job_id: str) -> asyncio.Queue[JobRecord | None]:
        """Register an async queue for a job ID on the current event loop."""
        loop = asyncio.get_running_loop()
        subscriber_queue: asyncio.Queue[JobRecord | None] = asyncio.Queue()
        with self._lock:
            self._subscribers.setdefault(job_id, []).append((loop, subscriber_queue))
        return subscriber_queue

    def unsubscribe(
        self, job_id: str, subscriber_queue: asyncio.Queue[JobRecord | None]
    ) -> None:
        """Remove a previously registered subscriber queue."""
        with self._lock:
            listeners = self._subscribers.get(job_id, [])
            remaining = [(lp, q) for lp, q in listeners if q is not subscriber_queue]
            if remaining:
                self._subscribers[job_id] = remaining
            else:
                self._subscribers.pop(job_id, None)

    def publish(self, record: JobRecord) -> None:
        """Push an updated JobRecord snapshot to all active subscribers for that job."""
        with self._lock:
            listeners = list(self._subscribers.get(record.id, []))
        for loop, subscriber_queue in listeners:
            if not loop.is_closed():
                loop.call_soon_threadsafe(subscriber_queue.put_nowait, record)

    def close_job(self, job_id: str) -> None:
        """Signal all active SSE subscribers for a deleted/cancelled job to close."""
        with self._lock:
            listeners = list(self._subscribers.get(job_id, []))
        for loop, subscriber_queue in listeners:
            if not loop.is_closed():
                loop.call_soon_threadsafe(subscriber_queue.put_nowait, None)


def _release_accelerator_memory() -> None:
    """Best-effort memory cleanup after cancelling a neural separation job."""
    gc.collect()
    torch = get_loaded_torch()
    if torch is None:
        return
    try:
        if hasattr(torch, "mps") and torch.backends.mps.is_available():
            torch.mps.empty_cache()
        elif torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        return


class JobWorker:
    """Single-threaded background worker ensuring predictable GPU/MPS memory usage."""

    def __init__(
        self,
        settings: AppSettings,
        store: JobStore,
        separator: StemSeparator,
        beat_tracker: BeatTracker,
        broker: EventBroker,
    ) -> None:
        self._settings = settings
        self._store = store
        self._separator = separator
        self._beat_tracker = beat_tracker
        self._broker = broker
        self._beat_lock = threading.Lock()
        self._cancel_lock = threading.Lock()
        self._cancelled_jobs: set[str] = set()
        self._active_job_id: str | None = None
        self._active_cancel_event: threading.Event | None = None
        self._queue: queue.Queue[tuple[str, Path] | None] = queue.Queue()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        """Start the background worker daemon thread."""
        if self._thread is not None and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run_loop, name="tracks-worker", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Signal the worker thread to exit cleanly after finishing or aborting the current item."""
        if self._thread is None:
            return
        with self._cancel_lock:
            if self._active_cancel_event is not None:
                self._active_cancel_event.set()
        self._queue.put(None)
        self._thread.join(timeout=5.0)
        self._thread = None

    def enqueue(self, job_id: str, uploaded_path: Path) -> None:
        """Queue an uploaded media file for asynchronous stem separation."""
        self._queue.put((job_id, uploaded_path))

    def delete_stem(self, job_id: str, stem_id: str) -> JobRecord:
        """Serialize stem removal with re-separation and cancellation."""
        with self._cancel_lock:
            if self._active_job_id == job_id or job_id in self._cancelled_jobs:
                raise JobBusyError(f"Job '{job_id}' is currently processing.")
            updated = self._store.delete_stem(job_id, stem_id)
        self._broker.publish(updated)
        return updated

    def reseparate_job(
        self,
        job_id: str,
        *,
        mode: SeparationMode,
        output_format: OutputFormat | None = None,
        split_guitar: bool | None = None,
    ) -> JobRecord:
        """Re-queue an existing completed/failed track for in-place re-separation."""
        with self._cancel_lock:
            job = self._store.get_job(job_id)
            if self._store.is_exporting(job_id):
                raise JobBusyError("Wait for the ZIP export to finish before re-separating this song.")
            is_active = (
                self._active_job_id == job_id
                or job.status not in (JobStatus.COMPLETED, JobStatus.FAILED)
            )
            if is_active:
                raise JobBusyError(f"Job '{job_id}' is currently processing.")
            self._cancelled_jobs.discard(job_id)

            source_path = self._store.resolve_reseparation_source(job_id)
            updated = self._store.update_job(
                job_id,
                mode=mode,
                output_format=output_format or job.output_format,
                split_guitar=job.split_guitar if split_guitar is None else split_guitar,
                status=JobStatus.QUEUED,
                progress=0,
                stage_message="Queued for re-separation",
                separation_started_at=utc_now_iso(),
                error_message=None,
                diagnostics=None,
            )
            self.enqueue(job_id, source_path)
        self._broker.publish(updated)
        return updated

    def cancel_job(self, job_id: str) -> bool:
        """Mark a queued or active job cancelled so processing aborts immediately."""
        was_active = False
        with self._cancel_lock:
            self._cancelled_jobs.add(job_id)
            if self._active_job_id == job_id and self._active_cancel_event is not None:
                self._active_cancel_event.set()
                was_active = True
        self._broker.close_job(job_id)
        return was_active

    def _run_loop(self) -> None:
        while True:
            item = self._queue.get()
            if item is None:
                self._queue.task_done()
                return
            job_id, uploaded_path = item
            cancel_event = threading.Event()
            with self._cancel_lock:
                if job_id in self._cancelled_jobs:
                    self._cancelled_jobs.discard(job_id)
                    self._queue.task_done()
                    continue
                self._active_job_id = job_id
                self._active_cancel_event = cancel_event

            try:
                with job_cancellation_scope(job_id, cancel_event):
                    self._process_job(job_id, uploaded_path)
            except Exception:
                logger.exception("Unexpected worker error for job %s", job_id)
            finally:
                with self._cancel_lock:
                    self._active_job_id = None
                    self._active_cancel_event = None
                    self._cancelled_jobs.discard(job_id)
                self._queue.task_done()

    def _process_job(self, job_id: str, uploaded_path: Path) -> None:
        try:
            check_job_cancelled()
            job = self._store.get_job(job_id)
            normalized_wav = self._prepare_audio(job_id, uploaded_path)
            check_job_cancelled()
            raw_dir = self._store.job_dir(job_id) / "raw"
            shutil.rmtree(raw_dir, ignore_errors=True)
            raw_stems = self._run_separation(job, normalized_wav)
            check_job_cancelled()
            diagnostics = self._analyze_crossover_nonfatal(job, raw_stems)
            check_job_cancelled()
            stems_metadata = self._encode_all_stems(job, raw_stems)
            check_job_cancelled()
            if (
                job.beat_map_status is not BeatMapStatus.READY
                or not self._store.beat_map_path(job_id).is_file()
            ):
                self._analyze_beats_nonfatal(job_id, normalized_wav)
            check_job_cancelled()
            self._emit_update(
                job_id,
                status=JobStatus.COMPLETED,
                progress=100,
                stage_message="All stems extracted and ready to mix",
                stems=stems_metadata,
                diagnostics=diagnostics,
            )
        except (JobCancelledError, JobNotFoundError):
            logger.info("Job %s was cancelled/deleted; stopped processing", job_id)
            self._cleanup_deleted_job_artifacts(job_id)
            _release_accelerator_memory()
        except TracksError as exc:
            logger.warning("Job %s failed: %s", job_id, exc)
            self._emit_failure(job_id, str(exc))
        except Exception as exc:
            logger.exception("Job %s failed with unexpected error", job_id)
            self._emit_failure(job_id, f"Separation failed unexpectedly: {exc}")

    def _cleanup_deleted_job_artifacts(self, job_id: str) -> None:
        if not self._store.job_exists(job_id):
            shutil.rmtree(self._store.job_dir(job_id), ignore_errors=True)

    def analyze_existing_job(
        self, job_id: str, *, force: bool = False, replace_revision: int | None = None
    ) -> BeatMap:
        """Run detection on demand. Discard edits only with explicit revision confirmation."""
        job = self._store.get_job(job_id)
        existing = self._store.find_beat_map(job_id, recover_invalid=replace_revision is None)
        if existing and not force:
            if job.beat_map_status is not BeatMapStatus.READY:
                self._store.save_beat_map(job_id, existing, expected_revision=existing.revision)
            return existing
        if (existing and existing.grid is not None) or replace_revision is not None:
            if not existing or replace_revision != existing.revision:
                raise JobBusyError("Confirm replacement of the current beat grid first.")

        audio_path = self._resolve_analysis_wav(job)
        self._store.update_job(job_id, beat_map_status=BeatMapStatus.ANALYZING)
        try:
            with self._beat_lock:
                beat_map = self._beat_tracker.analyze(audio_path)
            if existing:
                beat_map = beat_map.model_copy(update={"revision": existing.revision + 1})
            updated = self._store.save_beat_map(
                job_id, beat_map, expected_revision=existing.revision if existing else None
            )
            self._broker.publish(updated)
            return beat_map
        except Exception as exc:
            status = (
                BeatMapStatus.READY if self._store.beat_map_path(job_id).is_file()
                else BeatMapStatus.FAILED
            )
            self._store.update_job(job_id, beat_map_status=status)
            if isinstance(exc, TracksError):
                raise
            raise BeatAnalysisError(f"Beat analysis failed for job '{job_id}': {exc}") from exc

    def _analyze_beats_nonfatal(self, job_id: str, normalized_wav: Path) -> None:
        self._emit_update(
            job_id,
            status=JobStatus.ANALYZING_BEATS,
            progress=94,
            beat_map_status=BeatMapStatus.ANALYZING,
            stage_message=f"Detecting beats & tempo changes ({self._beat_tracker.model_name})...",
            stage_progress=10,
            stage_detail="Running neural beat & downbeat inference...",
        )
        try:
            # Re-separation may find a saved grid left by an interrupted analysis.
            existing = self._store.find_beat_map(job_id, recover_invalid=True)
            if existing:
                beat_map = existing
            else:
                with self._beat_lock, torch_cancellation_guard():
                    beat_map = self._beat_tracker.analyze(normalized_wav)
            check_job_cancelled()
            updated = self._store.save_beat_map(
                job_id, beat_map, expected_revision=existing.revision if existing else None
            )
            self._broker.publish(updated)
        except (JobCancelledError, JobNotFoundError):
            raise
        except JobBusyError:
            # Another analysis committed while this worker was running.
            self._emit_update(job_id, beat_map_status=BeatMapStatus.READY)
        except Exception:
            logger.exception("Beat analysis failed for job %s; continuing without beat map", job_id)
            self._emit_update(job_id, beat_map_status=BeatMapStatus.FAILED)

    def _resolve_analysis_wav(self, job: JobRecord) -> Path:
        job_dir = self._store.job_dir(job.id)
        normalized_wav = job_dir / "normalized.wav"
        if normalized_wav.is_file():
            return normalized_wav

        for candidate in sorted(job_dir.glob("source.*")):
            if candidate.is_file():
                return extract_normalized_wav(candidate, normalized_wav, self._settings.sample_rate)

        stems_dir = self._store.stems_dir(job.id)
        primary_stems = [
            stems_dir / stem.filename
            for stem in job.stems
            if not stem.is_sub_stem and (stems_dir / stem.filename).is_file()
        ]
        fallback_stems = primary_stems or [
            stems_dir / stem.filename
            for stem in job.stems
            if (stems_dir / stem.filename).is_file()
        ]
        if not fallback_stems:
            raise BeatAnalysisError(f"No audio files found on disk to analyze job '{job.id}'.")
        return mix_stems_to_wav(fallback_stems, normalized_wav, self._settings.sample_rate)

    def _prepare_audio(self, job_id: str, uploaded_path: Path) -> Path:
        self._emit_update(
            job_id,
            status=JobStatus.EXTRACTING_AUDIO,
            progress=8,
            stage_message="Extracting audio stream and song artwork...",
            stage_progress=15,
            stage_detail="Probing audio stream and checking embedded cover art...",
        )
        probe = probe_media(uploaded_path)
        artwork_dest = self._store.artwork_path(job_id)
        if not (artwork_dest.is_file() and artwork_dest.stat().st_size > 0) and not self._store.is_artwork_removed(job_id):
            extracted_tmp = extract_artwork_to_temp(
                uploaded_path, self._settings.storage_dir, probe.duration_seconds
            )
            if extracted_tmp is not None:
                self._store.commit_extracted_artwork(job_id, extracted_tmp)

        self._emit_update(
            job_id,
            duration_seconds=probe.duration_seconds,
            progress=12,
            stage_progress=55,
            stage_detail="Normalizing to 44.1 kHz stereo 16-bit WAV...",
        )
        normalized_wav = self._store.job_dir(job_id) / "normalized.wav"
        if uploaded_path.resolve() != normalized_wav.resolve():
            extract_normalized_wav(uploaded_path, normalized_wav, self._settings.sample_rate)
        self._emit_update(
            job_id,
            duration_seconds=probe.duration_seconds,
            progress=18,
            stage_progress=100,
            stage_detail="Normalized audio ready for separation",
        )
        return normalized_wav

    def _run_separation(self, job: JobRecord, normalized_wav: Path) -> dict[str, Path]:
        request = SeparationRequest(
            job_id=job.id,
            normalized_wav_path=str(normalized_wav),
            output_dir=str(self._store.job_dir(job.id)),
            mode=job.mode,
            split_guitar=job.split_guitar,
        )

        def handle_progress(
            status: JobStatus,
            progress: int,
            msg: str,
            detail: ProgressDetail | None = None,
        ) -> None:
            updates: dict[str, object] = {
                "status": status,
                "progress": progress,
                "stage_message": msg,
            }
            if detail is not None:
                updates["stage_progress"] = detail.stage_progress
                updates["stage_detail"] = detail.stage_detail
                updates["stage_eta_seconds"] = detail.stage_eta_seconds
                updates["stage_items_completed"] = detail.stage_items_completed
                updates["stage_items_total"] = detail.stage_items_total
                updates["stage_unit"] = detail.stage_unit
            self._emit_update(job.id, **updates)

        return self._separator.separate(request, on_progress=handle_progress)

    def _analyze_crossover_nonfatal(
        self, job: JobRecord, raw_stems: dict[str, Path]
    ) -> SeparationDiagnostics:
        if not job.mode.uses_demucs_instruments:
            return SeparationDiagnostics()
        bass_path = raw_stems.get("bass")
        guitar_path = raw_stems.get("guitar")
        if bass_path is None or guitar_path is None:
            return SeparationDiagnostics()
        try:
            return analyze_bass_guitar_crossover_wavs(bass_path, guitar_path)
        except Exception:
            logger.exception("Bass/guitar crossover check failed for job %s; continuing", job.id)
            return SeparationDiagnostics()

    def _encode_all_stems(
        self, job: JobRecord, raw_stems: dict[str, Path]
    ) -> tuple[StemMetadata, ...]:
        stems_dir = self._store.stems_dir(job.id)
        extension = job.output_format.value
        ordered_ids = [sid for sid in STEM_ORDER if sid in raw_stems]
        extra_ids = [sid for sid in raw_stems if sid not in STEM_ORDER]
        all_ids = (*ordered_ids, *extra_ids)
        total_stems = max(1, len(all_ids))

        self._emit_update(
            job.id,
            status=JobStatus.ENCODING_STEMS,
            progress=86,
            stage_message=f"Encoding stems to {job.output_format.value.upper()}...",
            stage_progress=0,
            stage_detail=f"Encoding 0 / {total_stems} stems...",
            stage_items_completed=0,
            stage_items_total=total_stems,
            stage_unit="stems",
        )

        results: list[StemMetadata] = []
        written_filenames: set[str] = set()
        for idx, stem_id in enumerate(all_ids, start=1):
            check_job_cancelled()
            descriptor = STEM_CATALOG.get(stem_id)
            label = descriptor.label if descriptor else stem_id.replace("_", " ").title()
            filename = f"{stem_id}.{extension}"
            destination = encode_stem_output(
                raw_stems[stem_id], stems_dir / filename, job.output_format
            )
            written_filenames.add(filename)
            results.append(
                StemMetadata(
                    id=stem_id,
                    label=label,
                    group=descriptor.group if descriptor else "other",
                    filename=filename,
                    format=job.output_format,
                    size_bytes=destination.stat().st_size,
                    is_experimental=descriptor.is_experimental if descriptor else False,
                    is_sub_stem=descriptor.is_sub_stem if descriptor else False,
                    parent_stem=descriptor.parent_stem if descriptor else None,
                )
            )
            pct = int(round((idx / total_stems) * 100))
            self._emit_update(
                job.id,
                progress=interpolate_progress(86, 93, pct),
                stage_progress=pct,
                stage_detail=f"Encoded {idx} / {total_stems} stems ({label})",
                stage_items_completed=idx,
                stage_items_total=total_stems,
                stage_unit="stems",
            )
        for existing_file in stems_dir.iterdir():
            if existing_file.is_file() and existing_file.name not in written_filenames:
                existing_file.unlink(missing_ok=True)
        self._store.invalidate_stems_zip(job.id)
        return tuple(results)

    def _emit_update(self, job_id: str, **updates: object) -> None:
        check_job_cancelled()
        try:
            updated = self._store.update_job(job_id, **updates)
        except JobNotFoundError as exc:
            raise JobCancelledError(f"Job '{job_id}' was deleted during processing.") from exc
        self._broker.publish(updated)

    def _emit_failure(self, job_id: str, message: str) -> None:
        if not self._store.job_exists(job_id):
            return
        updated = self._store.update_job(
            job_id,
            status=JobStatus.FAILED,
            stage_message="Processing failed",
            error_message=message,
        )
        self._broker.publish(updated)
