"""Single-stem deletion safety and persistence."""

import asyncio
import sqlite3
from pathlib import Path

import pytest

from app.errors import JobBusyError, SourceAudioUnavailableError, StemNotFoundError, TracksError
from app.models import JobStatus, OutputFormat, SeparationMode, StemMetadata
from app.routes.jobs import _StemExportResponse
from app.services.store import JobStore


@pytest.fixture
def store(tmp_path: Path) -> JobStore:
    store = JobStore(tmp_path / "jobs.sqlite3", tmp_path / "storage")
    store.create_job("demo", "song.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, True)
    (store.job_dir("demo") / "normalized.wav").write_bytes(b"source")
    stems = []
    for stem_id in ("guitar", "lead_guitar", "rhythm_guitar"):
        path = store.stems_dir("demo") / f"{stem_id}.wav"
        path.write_bytes(b"stem")
        stems.append(
            StemMetadata(
                id=stem_id,
                label=stem_id,
                group="guitar",
                filename=path.name,
                format=OutputFormat.WAV,
                size_bytes=path.stat().st_size,
                is_sub_stem=stem_id != "guitar",
                parent_stem="guitar" if stem_id != "guitar" else None,
            )
        )
    store.update_job("demo", status=JobStatus.COMPLETED, stems=tuple(stems))
    return store


def test_deleting_full_guitar_keeps_split_files_and_reseparation_settings(store: JobStore) -> None:
    job = store.delete_stem("demo", "guitar")
    assert job.split_guitar
    assert [s.id for s in job.stems] == ["lead_guitar", "rhythm_guitar"]
    for stem in job.stems:
        assert not stem.is_sub_stem and stem.parent_stem is None
        assert (store.stems_dir("demo") / stem.filename).read_bytes() == b"stem"


def test_cannot_delete_last_playable_stem_even_if_another_is_listed(store: JobStore) -> None:
    job = store.delete_stem("demo", "lead_guitar")
    (store.stems_dir("demo") / "rhythm_guitar.wav").unlink()
    with pytest.raises(TracksError, match="at least one") as exc:
        store.delete_stem("demo", "guitar")
    assert exc.value.status_code == 409
    assert store.get_job("demo") == job
    assert store.resolve_stem_path("demo", "guitar")[1].is_file()


def test_cannot_delete_stems_if_source_is_unavailable(store: JobStore) -> None:
    (store.job_dir("demo") / "normalized.wav").unlink()
    with pytest.raises(SourceAudioUnavailableError):
        store.delete_stem("demo", "guitar")
    assert store.resolve_stem_path("demo", "guitar")[1].is_file()


def test_stem_metadata_cannot_redirect_deletion_to_source(store: JobStore) -> None:
    guitar, *others = store.get_job("demo").stems
    unsafe = guitar.model_copy(update={"filename": "../normalized.wav"})
    store.update_job("demo", stems=(unsafe, *others))
    with pytest.raises(StemNotFoundError):
        store.delete_stem("demo", "guitar")
    assert (store.job_dir("demo") / "normalized.wav").read_bytes() == b"source"


def test_refuses_redirected_stems_directory(store: JobStore, tmp_path: Path) -> None:
    directory = store.stems_dir("demo")
    moved = directory.rename(tmp_path / "external")
    try:
        directory.symlink_to(moved, target_is_directory=True)
    except OSError:
        pytest.skip("Cannot create directory symlinks on this system")
    with pytest.raises(StemNotFoundError):
        store.delete_stem("demo", "guitar")
    assert (moved / "guitar.wav").read_bytes() == b"stem"


def test_failed_unlink_restores_record(store: JobStore, monkeypatch: pytest.MonkeyPatch) -> None:
    job = store.get_job("demo")

    def fail_unlink(path: Path) -> None:
        raise PermissionError()

    monkeypatch.setattr(Path, "unlink", fail_unlink)
    with pytest.raises(TracksError, match="Could not delete"):
        store.delete_stem("demo", "guitar")
    assert store.get_job("demo") == job
    assert store.resolve_stem_path("demo", "guitar")[1].is_file()


def test_failed_write_keeps_file(store: JobStore, monkeypatch: pytest.MonkeyPatch) -> None:
    def fail_save(record: object) -> None:
        raise sqlite3.OperationalError("disk full")

    monkeypatch.setattr(store, "_save_record", fail_save)
    with pytest.raises(TracksError, match="The stem file was kept"):
        store.delete_stem("demo", "guitar")
    assert store.resolve_stem_path("demo", "guitar")[1].is_file()


@pytest.mark.parametrize("failure", ["compression", "transfer"])
def test_zip_export_blocks_removal_until_abort(
    store: JobStore, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    build_zip = store.build_stems_zip

    def check_guard() -> None:
        with pytest.raises(JobBusyError) as exc:
            store.delete_stem("demo", "guitar")
        assert exc.value.status_code == 409

    def compress(job_id: str) -> Path:
        check_guard()
        if failure == "compression":
            raise OSError("compression")
        return build_zip(job_id)

    async def send(message: dict) -> None:
        check_guard()
        if message["type"] == "http.response.body":
            raise OSError("transfer")

    monkeypatch.setattr(store, "build_stems_zip", compress)
    response = _StemExportResponse(store, "demo")
    scope = {"type": "http", "method": "GET", "headers": [], "asgi": {"spec_version": "2.4"}}
    with pytest.raises(OSError, match=failure):
        asyncio.run(response(scope, asyncio.Queue().get, send))
    assert store.delete_stem("demo", "guitar").stems
