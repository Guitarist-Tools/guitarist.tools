"""SQLite persistence and local filesystem storage for separation jobs."""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import sqlite3
import threading
import uuid
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from pydantic import ValidationError

from app.errors import (
    ArtworkNotFoundError,
    BeatMapNotFoundError,
    FileTooLargeError,
    JobBusyError,
    JobNotFoundError,
    SourceAudioUnavailableError,
    StemNotFoundError,
    TracksError,
    UnsupportedMediaError,
)
from app.models import (
    BeatMap,
    BeatMapOverridesPatch,
    BeatMapStatus,
    JobMetadataPatch,
    JobRecord,
    JobStatus,
    OutputFormat,
    SeparationDiagnostics,
    SeparationMode,
    StemMetadata,
)
from app.services.artwork import (
    MAX_UPLOADED_ARTWORK_BYTES,
    extract_artwork_to_temp,
    prepare_uploaded_artwork_temp,
)

logger = logging.getLogger(__name__)

CREATE_JOBS_TABLE_SQL = """
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    original_filename TEXT NOT NULL,
    song_title TEXT,
    artist TEXT,
    album TEXT,
    mode TEXT NOT NULL,
    output_format TEXT NOT NULL,
    split_guitar INTEGER NOT NULL,
    status TEXT NOT NULL,
    progress INTEGER NOT NULL,
    stage_message TEXT NOT NULL,
    stage_progress INTEGER,
    stage_detail TEXT,
    stage_started_at TEXT,
    stage_eta_seconds REAL,
    stage_items_completed INTEGER,
    stage_items_total INTEGER,
    stage_unit TEXT,
    separation_started_at TEXT,
    duration_seconds REAL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    error_message TEXT,
    stems_json TEXT NOT NULL,
    beat_map_status TEXT NOT NULL DEFAULT 'none',
    median_bpm REAL,
    dominant_beats_per_bar INTEGER,
    dominant_beat_unit INTEGER NOT NULL DEFAULT 4,
    is_variable_tempo INTEGER NOT NULL DEFAULT 0,
    has_artwork INTEGER NOT NULL DEFAULT 0,
    diagnostics_json TEXT
)
"""

SCHEMA_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("song_title", "TEXT"),
    ("artist", "TEXT"),
    ("album", "TEXT"),
    ("stage_progress", "INTEGER"),
    ("stage_detail", "TEXT"),
    ("stage_started_at", "TEXT"),
    ("stage_eta_seconds", "REAL"),
    ("stage_items_completed", "INTEGER"),
    ("stage_items_total", "INTEGER"),
    ("stage_unit", "TEXT"),
    ("separation_started_at", "TEXT"),
    ("beat_map_status", "TEXT NOT NULL DEFAULT 'none'"),
    ("median_bpm", "REAL"),
    ("dominant_beats_per_bar", "INTEGER"),
    ("dominant_beat_unit", "INTEGER NOT NULL DEFAULT 4"),
    ("is_variable_tempo", "INTEGER NOT NULL DEFAULT 0"),
    ("has_artwork", "INTEGER NOT NULL DEFAULT 0"),
    ("diagnostics_json", "TEXT"),
)

SUB_STAGE_FIELDS: tuple[str, ...] = (
    "stage_progress",
    "stage_detail",
    "stage_eta_seconds",
    "stage_items_completed",
    "stage_items_total",
    "stage_unit",
)


def utc_now_iso() -> str:
    """Return the current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


def _is_generated_stem(directory: Path, stem: StemMetadata) -> bool:
    """Only accept the flat output filenames written by the encoder."""
    path = directory / stem.filename
    return (
        re.fullmatch(r"[a-z0-9_-]+", stem.id) is not None
        and stem.filename == f"{stem.id}.{stem.format.value}"
        and not path.is_symlink()
        and path.is_file()
    )


_INVALID_FILENAME_CHARS = str.maketrans({ch: "_" for ch in '<>:"/\\|?*'})
_WINDOWS_RESERVED_STEMS = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)


def sanitize_download_stem(filename: str) -> str:
    """Return a cross-platform safe stem for Content-Disposition download filenames."""
    raw_stem = Path(filename).stem
    cleaned = "".join(ch for ch in raw_stem if ord(ch) >= 0x20).translate(_INVALID_FILENAME_CHARS)
    cleaned = cleaned.strip(" .")
    if not cleaned or cleaned.upper() in _WINDOWS_RESERVED_STEMS:
        return "track"
    return cleaned[:120]


class JobStore:
    """Thread-safe SQLite store and per-job artifact directory manager."""

    def __init__(self, database_path: Path, storage_dir: Path) -> None:
        self._database_path = database_path
        self._storage_dir = storage_dir
        self._lock = threading.RLock()
        self._active_exports: dict[str, int] = {}
        self._zip_locks: dict[str, threading.Lock] = {}
        self._storage_dir.mkdir(parents=True, exist_ok=True)
        self._database_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def create_job(
        self,
        job_id: str,
        original_filename: str,
        mode: SeparationMode,
        output_format: OutputFormat,
        split_guitar: bool,
    ) -> JobRecord:
        """Insert a newly queued job and initialize its storage directories."""
        now = utc_now_iso()
        record = JobRecord(
            id=job_id,
            original_filename=original_filename,
            mode=mode,
            output_format=output_format,
            split_guitar=split_guitar,
            status=JobStatus.QUEUED,
            progress=0,
            stage_message="Queued for processing",
            stage_started_at=now,
            separation_started_at=now,
            created_at=now,
            updated_at=now,
        )
        self.job_dir(job_id).mkdir(parents=True, exist_ok=True)
        self.stems_dir(job_id).mkdir(parents=True, exist_ok=True)
        self._save_record(record)
        return record

    def job_exists(self, job_id: str) -> bool:
        """Return True if a job record with the given ID exists in SQLite."""
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT 1 FROM jobs WHERE id = ?", (job_id,)).fetchone()
        return row is not None

    def get_job(self, job_id: str) -> JobRecord:
        """Retrieve a job by ID or raise JobNotFoundError."""
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            raise JobNotFoundError(f"Job '{job_id}' was not found.")
        return self._row_to_record(row)

    def list_jobs(
        self,
        limit: int = 25,
        offset: int = 0,
        job_status: JobStatus | None = None,
    ) -> list[JobRecord]:
        """Return the most recent jobs ordered newest first."""
        if limit < 1:
            raise ValueError("limit must be at least 1")
        if offset < 0:
            raise ValueError("offset must be non-negative")
        query = "SELECT * FROM jobs"
        params: tuple[int, int] | tuple[str, int, int] = (limit, offset)
        if job_status is not None:
            query += " WHERE status = ?"
            params = (job_status.value, limit, offset)
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                query + " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?", params
            ).fetchall()
        return [self._row_to_record(row) for row in rows]

    def update_job(self, job_id: str, **updates: object) -> JobRecord:
        """Apply immutable field updates atomically to an existing job record."""
        with self._lock:
            current = self.get_job(job_id)
            now = utc_now_iso()
            merged: dict[str, object] = dict(updates)
            next_status = merged.get("status")
            if next_status is not None and next_status != current.status:
                merged.setdefault("stage_started_at", now)
                for field in SUB_STAGE_FIELDS:
                    merged.setdefault(field, None)
            merged["updated_at"] = now
            updated = current.model_copy(update=merged)
            self._save_record(updated)
            return updated

    def update_job_metadata(self, job_id: str, patch: JobMetadataPatch) -> JobRecord:
        """Persist user-edited song title, artist, and album metadata for a track."""
        raw_fields = patch.model_dump(exclude_unset=True)
        normalized: dict[str, str | None] = {}
        for key in ("song_title", "artist", "album"):
            if key in raw_fields:
                value = raw_fields[key]
                cleaned = value.strip() if isinstance(value, str) else None
                normalized[key] = cleaned or None
        if not normalized:
            return self.get_job(job_id)
        return self.update_job(job_id, **normalized)

    def delete_job(self, job_id: str) -> None:
        """Delete a job record and its stored media files from disk atomically."""
        with self._lock:
            self.get_job(job_id)
            if self.is_exporting(job_id):
                raise JobBusyError("Wait for the ZIP export to finish before deleting this song.")
            with self._connect() as conn:
                conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
                conn.commit()
            self._zip_locks.pop(job_id, None)
            shutil.rmtree(self.job_dir(job_id), ignore_errors=True)

    def job_dir(self, job_id: str) -> Path:
        """Return the root storage directory for a given job."""
        return self._storage_dir / job_id

    def stems_dir(self, job_id: str) -> Path:
        """Return the final encoded stems directory for a given job."""
        return self.job_dir(job_id) / "stems"

    def beat_map_path(self, job_id: str) -> Path:
        """Return the JSON artifact path storing the BeatMap for a given job."""
        return self.job_dir(job_id) / "beat_map.json"

    def artwork_path(self, job_id: str) -> Path:
        """Return the cached JPEG artwork path for a given job."""
        return self.job_dir(job_id) / "artwork.jpg"

    def _artwork_removed_marker(self, job_id: str) -> Path:
        """Marker file indicating the user explicitly removed cover artwork."""
        return self.job_dir(job_id) / ".artwork_removed"

    def is_artwork_removed(self, job_id: str) -> bool:
        """Return True if the user explicitly removed cover artwork for this job."""
        return self._artwork_removed_marker(job_id).exists()

    def set_job_artwork(self, job_id: str, raw_bytes: bytes) -> JobRecord:
        """Validate and persist user-uploaded JPEG/PNG/WebP cover artwork for a job."""
        self.get_job(job_id)
        if not raw_bytes:
            raise UnsupportedMediaError("Artwork image file is empty.")
        if len(raw_bytes) > MAX_UPLOADED_ARTWORK_BYTES:
            max_mb = MAX_UPLOADED_ARTWORK_BYTES // (1024 * 1024)
            raise FileTooLargeError(f"Artwork exceeds the maximum allowed size of {max_mb} MB.")

        prepared = prepare_uploaded_artwork_temp(raw_bytes, self._storage_dir)
        if prepared is None:
            raise UnsupportedMediaError(
                "Artwork must be a valid JPEG, PNG, or WebP image (up to 10 MB)."
            )
        try:
            with self._lock:
                self.get_job(job_id)
                dest = self.artwork_path(job_id)
                dest.parent.mkdir(parents=True, exist_ok=True)
                prepared.replace(dest)
                self._artwork_removed_marker(job_id).unlink(missing_ok=True)
                return self.update_job(job_id, has_artwork=True)
        finally:
            prepared.unlink(missing_ok=True)

    def delete_job_artwork(self, job_id: str) -> JobRecord:
        """Remove cover artwork for a job and suppress automatic re-extraction from source.*."""
        with self._lock:
            self.get_job(job_id)
            self.artwork_path(job_id).unlink(missing_ok=True)
            marker = self._artwork_removed_marker(job_id)
            marker.parent.mkdir(parents=True, exist_ok=True)
            marker.write_text("1", encoding="utf-8")
            return self.update_job(job_id, has_artwork=False)

    def commit_extracted_artwork(self, job_id: str, temp_art_path: Path) -> bool:
        """Commit worker-extracted artwork only if the job exists and user didn't set or remove art."""
        try:
            with self._lock:
                if not self.job_exists(job_id):
                    return False
                dest = self.artwork_path(job_id)
                if dest.is_file() and dest.stat().st_size > 0:
                    return True
                if self.is_artwork_removed(job_id):
                    return False
                dest.parent.mkdir(parents=True, exist_ok=True)
                temp_art_path.replace(dest)
                self.update_job(job_id, has_artwork=True)
                return True
        finally:
            temp_art_path.unlink(missing_ok=True)

    def resolve_artwork_path(self, job_id: str) -> Path:
        """Return the artwork JPEG path, lazily extracting from source.* for legacy jobs."""
        job = self.get_job(job_id)
        art_path = self.artwork_path(job_id)
        with self._lock:
            if art_path.is_file():
                if not job.has_artwork:
                    self.update_job(job_id, has_artwork=True)
                return art_path
            if self.is_artwork_removed(job_id):
                raise ArtworkNotFoundError(f"Artwork was removed for job '{job_id}'.")

        for candidate in sorted(self.job_dir(job_id).glob("source.*")):
            if candidate.is_file():
                extracted_tmp = extract_artwork_to_temp(
                    candidate, self._storage_dir, job.duration_seconds
                )
                if extracted_tmp is not None:
                    committed = self.commit_extracted_artwork(job_id, extracted_tmp)
                    if committed and art_path.is_file():
                        return art_path
        raise ArtworkNotFoundError(f"No embedded artwork available for job '{job_id}'.")

    def backfill_existing_artwork(self) -> None:
        """Extract cached artwork.jpg for already-completed legacy jobs that still have source.*."""
        for job in self.list_jobs(limit=100):
            if job.has_artwork and self.artwork_path(job.id).is_file():
                continue
            try:
                self.resolve_artwork_path(job.id)
            except ArtworkNotFoundError:
                continue

    def save_beat_map(
        self, job_id: str, beat_map: BeatMap, *, expected_revision: int | None = None
    ) -> JobRecord:
        """Commit the map and library summary together. Reject stale editor and tracker writes."""
        with self._lock:
            self.get_job(job_id)
            path = self.beat_map_path(job_id)
            previous = path.read_bytes() if path.is_file() else None
            # An initial detection expects no saved map. A slower concurrent
            # tracker must never replace a map the user has already edited.
            current = BeatMap.model_validate_json(previous).revision if previous else None
            if current != expected_revision:
                raise JobBusyError("The beat grid changed. Reopen it before saving.")

            path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = path.with_suffix(".json.tmp")
            tmp_path.write_text(beat_map.model_dump_json(indent=2), encoding="utf-8")
            tmp_path.replace(path)
            try:
                return self.update_job(
                    job_id,
                    beat_map_status=BeatMapStatus.READY,
                    median_bpm=beat_map.median_bpm if beat_map.beats else None,
                    dominant_beats_per_bar=beat_map.dominant_beats_per_bar if beat_map.beats else None,
                    dominant_beat_unit=beat_map.dominant_beat_unit,
                    is_variable_tempo=beat_map.is_variable_tempo,
                )
            except Exception:
                if previous is None:
                    path.unlink(missing_ok=True)
                else:
                    tmp_path.write_bytes(previous)
                    tmp_path.replace(path)
                raise

    def load_beat_map(self, job_id: str) -> BeatMap:
        """Load the persisted BeatMap for a job or raise BeatMapNotFoundError."""
        beat_map = self.find_beat_map(job_id)
        if beat_map is None:
            raise BeatMapNotFoundError(f"Beat map has not been generated for job '{job_id}'.")
        return beat_map

    def find_beat_map(self, job_id: str, *, recover_invalid: bool = False) -> BeatMap | None:
        """Only detection may set aside an unreadable map. Keep its bytes for recovery."""
        with self._lock:
            self.get_job(job_id)
            path = self.beat_map_path(job_id)
            if not path.is_file():
                return None
            try:
                return BeatMap.model_validate_json(path.read_bytes())
            except ValidationError as exc:
                if not recover_invalid:
                    raise TracksError(
                        "Saved beat map is unreadable. Detect beats to rebuild it.", 422
                    ) from exc
                path.rename(path.with_name(f"beat_map.invalid-{uuid.uuid4().hex}.json"))
                return None

    def update_beat_map_overrides(
        self, job_id: str, patch: BeatMapOverridesPatch
    ) -> BeatMap:
        """Apply partial user override updates to a persisted BeatMap."""
        current = self.load_beat_map(job_id)
        updates = patch.model_dump(exclude_none=True)
        next_overrides = current.overrides.model_copy(update=updates)
        if next_overrides == current.overrides:
            return current
        if current.grid is not None:
            raise JobBusyError("Use Edit beat grid to change a saved grid.")
        updated = current.model_copy(update={
            "overrides": next_overrides, "revision": current.revision + 1,
        })
        self.save_beat_map(job_id, updated, expected_revision=current.revision)
        return updated

    def resolve_stem_path(self, job_id: str, stem_id: str) -> tuple[StemMetadata, Path]:
        """Resolve a stem ID to its metadata and verified path on disk."""
        job = self.get_job(job_id)
        stem = next((item for item in job.stems if item.id == stem_id), None)
        if stem is None:
            raise StemNotFoundError(f"Stem '{stem_id}' not found for job '{job_id}'.")

        stem_path = self.stems_dir(job_id) / stem.filename
        if not stem_path.is_file():
            raise StemNotFoundError(f"Stem file '{stem.filename}' is missing on disk.")
        return stem, stem_path

    def delete_stem(self, job_id: str, stem_id: str) -> JobRecord:
        """Remove one encoded stem, retaining the source and re-separation settings."""
        with self._lock:
            job = self.get_job(job_id)
            if job.status != JobStatus.COMPLETED or job.beat_map_status == BeatMapStatus.ANALYZING:
                raise JobBusyError("Stems can only be deleted from a completed song.")

            if self.is_exporting(job_id):
                raise JobBusyError("Wait for the ZIP export to finish before deleting a stem.")

            directory = self.stems_dir(job_id)
            target = next((stem for stem in job.stems if stem.id == stem_id), None)
            if (
                target is None
                or not re.fullmatch(r"[A-Za-z0-9_-]+", job_id)
                or directory.resolve() != self._storage_dir.resolve() / job_id / "stems"
                or not _is_generated_stem(directory, target)
            ):
                raise StemNotFoundError("No matching generated stem file was found.")

            remaining = tuple(
                stem.model_copy(update={"is_sub_stem": False, "parent_stem": None})
                if stem.parent_stem == stem_id
                else stem
                for stem in job.stems
                if stem.id != stem_id
            )
            if not any(
                _is_generated_stem(directory, stem)
                and (directory / stem.filename).stat().st_size > 0
                for stem in remaining
            ):
                raise TracksError("Keep at least one playable stem in the song.", status_code=409)

            path = directory / target.filename
            if self.resolve_reseparation_source(job_id).resolve() == path.resolve():
                raise SourceAudioUnavailableError("Cannot delete the song’s source audio.")

            # Commit first so a failed SQLite write never costs the user audio.
            try:
                self.invalidate_stems_zip(job_id)
                updated = self.update_job(job_id, stems=remaining)
            except (OSError, sqlite3.Error) as exc:
                raise TracksError("Could not update the song. The stem file was kept.") from exc
            try:
                path.unlink()
            except OSError as exc:
                try:
                    self._save_record(job)
                except Exception:
                    logger.exception("Failed to roll back job %s after stem unlink failure", job_id)
                raise TracksError(
                    "Could not delete the stem file. Close it and try again.",
                    status_code=409,
                ) from exc
            return updated

    def resolve_reseparation_source(self, job_id: str) -> Path:
        """Return reusable source.* or normalized.wav audio path for in-place re-separation."""
        self.get_job(job_id)
        job_dir = self.job_dir(job_id)
        for candidate in sorted(job_dir.glob("source.*")):
            if candidate.is_file() and candidate.stat().st_size > 0:
                return candidate
        normalized_wav = job_dir / "normalized.wav"
        if normalized_wav.is_file() and normalized_wav.stat().st_size > 0:
            return normalized_wav
        raise SourceAudioUnavailableError(
            f"Original audio is no longer stored for job '{job_id}', so it cannot be re-separated."
        )

    def invalidate_stems_zip(self, job_id: str) -> None:
        """Delete cached stem ZIP archives and partial temp files so future exports reflect current stems."""
        job_dir = self.job_dir(job_id)
        for pattern in ("*_stems.zip", ".*_stems.zip.*.tmp"):
            for archive in job_dir.glob(pattern):
                archive.unlink(missing_ok=True)

    def is_exporting(self, job_id: str) -> bool:
        """Return True while one or more stems ZIP exports are active for this job."""
        with self._lock:
            return self._active_exports.get(job_id, 0) > 0

    def _zip_lock(self, job_id: str) -> threading.Lock:
        with self._lock:
            lock = self._zip_locks.get(job_id)
            if lock is None:
                lock = threading.Lock()
                self._zip_locks[job_id] = lock
            return lock

    @contextmanager
    def exporting_stems(self, job_id: str) -> Iterator[None]:
        """Ref-count active stems ZIP exports so concurrent downloads succeed while mutations wait."""
        with self._lock:
            self._active_exports[job_id] = self._active_exports.get(job_id, 0) + 1
        try:
            yield
        finally:
            with self._lock:
                remaining = self._active_exports.get(job_id, 0) - 1
                if remaining > 0:
                    self._active_exports[job_id] = remaining
                else:
                    self._active_exports.pop(job_id, None)

    def build_stems_zip(self, job_id: str) -> Path:
        """Package all completed stems for a job into a cached ZIP archive atomically."""
        job = self.get_job(job_id)
        if not job.stems:
            raise StemNotFoundError(f"Job '{job_id}' has no stems available to download.")

        zip_path = self.job_dir(job_id) / f"{sanitize_download_stem(job.original_filename)}_stems.zip"
        with self._zip_lock(job_id):
            if zip_path.is_file() and zip_path.stat().st_size > 0:
                return zip_path
            tmp_path = zip_path.with_name(f".{zip_path.name}.{uuid.uuid4().hex}.tmp")
            try:
                with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                    for stem in job.stems:
                        stem_path = self.stems_dir(job_id) / stem.filename
                        if stem_path.is_file():
                            archive.write(stem_path, arcname=stem.filename)
                os.replace(tmp_path, zip_path)
            except Exception:
                tmp_path.unlink(missing_ok=True)
                raise
        return zip_path

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(CREATE_JOBS_TABLE_SQL)
            existing = {
                row["name"] for row in conn.execute("PRAGMA table_info(jobs)").fetchall()
            }
            for col_name, col_def in SCHEMA_MIGRATIONS:
                if col_name not in existing:
                    conn.execute(f"ALTER TABLE jobs ADD COLUMN {col_name} {col_def}")
            conn.commit()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._database_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _save_record(self, record: JobRecord) -> None:
        stems_json = json.dumps([stem.model_dump(mode="json") for stem in record.stems])
        diagnostics_json = (
            record.diagnostics.model_dump_json() if record.diagnostics is not None else None
        )
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO jobs (
                    id, original_filename, song_title, artist, album,
                    mode, output_format, split_guitar,
                    status, progress, stage_message,
                    stage_progress, stage_detail, stage_started_at,
                    stage_eta_seconds, stage_items_completed, stage_items_total, stage_unit,
                    separation_started_at, duration_seconds,
                    created_at, updated_at, error_message, stems_json,
                    beat_map_status, median_bpm, dominant_beats_per_bar, dominant_beat_unit,
                    is_variable_tempo, has_artwork, diagnostics_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.id,
                    record.original_filename,
                    record.song_title,
                    record.artist,
                    record.album,
                    record.mode.value,
                    record.output_format.value,
                    int(record.split_guitar),
                    record.status.value,
                    record.progress,
                    record.stage_message,
                    record.stage_progress,
                    record.stage_detail,
                    record.stage_started_at,
                    record.stage_eta_seconds,
                    record.stage_items_completed,
                    record.stage_items_total,
                    record.stage_unit,
                    record.separation_started_at,
                    record.duration_seconds,
                    record.created_at,
                    record.updated_at,
                    record.error_message,
                    stems_json,
                    record.beat_map_status.value,
                    record.median_bpm,
                    record.dominant_beats_per_bar,
                    record.dominant_beat_unit,
                    int(record.is_variable_tempo),
                    int(record.has_artwork),
                    diagnostics_json,
                ),
            )
            conn.commit()

    def _row_to_record(self, row: sqlite3.Row) -> JobRecord:
        raw_stems = json.loads(row["stems_json"])
        stems = tuple(StemMetadata(**item) for item in raw_stems)
        keys = row.keys()
        raw_beat_status = row["beat_map_status"] if "beat_map_status" in keys else "none"
        raw_diagnostics = row["diagnostics_json"] if "diagnostics_json" in keys else None
        diagnostics = (
            SeparationDiagnostics.model_validate_json(raw_diagnostics)
            if raw_diagnostics
            else None
        )
        return JobRecord(
            id=row["id"],
            original_filename=row["original_filename"],
            song_title=row["song_title"] if "song_title" in keys else None,
            artist=row["artist"] if "artist" in keys else None,
            album=row["album"] if "album" in keys else None,
            mode=SeparationMode(row["mode"]),
            output_format=OutputFormat(row["output_format"]),
            split_guitar=bool(row["split_guitar"]),
            status=JobStatus(row["status"]),
            progress=int(row["progress"]),
            stage_message=row["stage_message"],
            stage_progress=int(row["stage_progress"]) if "stage_progress" in keys and row["stage_progress"] is not None else None,
            stage_detail=row["stage_detail"] if "stage_detail" in keys else None,
            stage_started_at=row["stage_started_at"] if "stage_started_at" in keys else None,
            stage_eta_seconds=float(row["stage_eta_seconds"]) if "stage_eta_seconds" in keys and row["stage_eta_seconds"] is not None else None,
            stage_items_completed=int(row["stage_items_completed"]) if "stage_items_completed" in keys and row["stage_items_completed"] is not None else None,
            stage_items_total=int(row["stage_items_total"]) if "stage_items_total" in keys and row["stage_items_total"] is not None else None,
            stage_unit=row["stage_unit"] if "stage_unit" in keys else None,
            separation_started_at=(
                row["separation_started_at"] if "separation_started_at" in keys else None
            ),
            duration_seconds=row["duration_seconds"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            error_message=row["error_message"],
            stems=stems,
            beat_map_status=BeatMapStatus(raw_beat_status or BeatMapStatus.NONE.value),
            median_bpm=row["median_bpm"],
            dominant_beats_per_bar=row["dominant_beats_per_bar"],
            dominant_beat_unit=row["dominant_beat_unit"],
            is_variable_tempo=bool(row["is_variable_tempo"]),
            has_artwork=bool(row["has_artwork"]) if "has_artwork" in keys else False,
            diagnostics=diagnostics,
        )
