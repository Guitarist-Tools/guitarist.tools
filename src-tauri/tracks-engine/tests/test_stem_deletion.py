"""Single-stem deletion safety and persistence."""

import asyncio
import io
import sqlite3
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import AppSettings
from app.errors import JobBusyError, SourceAudioUnavailableError, StemNotFoundError, TracksError
from app.main import create_app
from app.models import BeatMapStatus, JobStatus, OutputFormat, SeparationMode, StemMetadata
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
    with pytest.raises(TracksError, match="Could not delete") as exc:
        store.delete_stem("demo", "guitar")
    assert exc.value.status_code == 409
    assert store.get_job("demo") == job
    assert store.resolve_stem_path("demo", "guitar")[1].is_file()


def test_failed_unlink_rollback_error_does_not_mask_409(
    store: JobStore, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    original_save = store._save_record
    calls = 0

    def fail_on_rollback(record: object) -> None:
        nonlocal calls
        calls += 1
        if calls == 1:
            original_save(record)
            return
        raise sqlite3.OperationalError("rollback disk full")

    def fail_unlink(path: Path) -> None:
        raise PermissionError("file locked")

    monkeypatch.setattr(store, "_save_record", fail_on_rollback)
    monkeypatch.setattr(Path, "unlink", fail_unlink)
    with caplog.at_level("ERROR"), pytest.raises(TracksError, match="Could not delete") as exc:
        store.delete_stem("demo", "guitar")
    assert exc.value.status_code == 409
    assert "Failed to roll back job demo" in caplog.text


def test_interrupted_zip_build_leaves_no_truncated_archive(
    store: JobStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail_write(*args: object, **kwargs: object) -> None:
        raise OSError("disk full during zip")

    monkeypatch.setattr(zipfile.ZipFile, "write", fail_write)
    with pytest.raises(OSError, match="disk full during zip"):
        store.build_stems_zip("demo")
    job_dir = store.job_dir("demo")
    assert list(job_dir.glob("*_stems.zip")) == []
    assert list(job_dir.glob("*.tmp")) == []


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


def _seed_http_job(tmp_path: Path) -> tuple[AppSettings, JobStore]:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    store = JobStore(settings.database_path, settings.storage_dir)
    store.create_job("demo", "song.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, True)
    (store.job_dir("demo") / "normalized.wav").write_bytes(b"source-audio")
    stems = []
    for stem_id in ("guitar", "lead_guitar", "rhythm_guitar", "bass"):
        path = store.stems_dir("demo") / f"{stem_id}.wav"
        path.write_bytes(f"stem-{stem_id}".encode())
        stems.append(
            StemMetadata(
                id=stem_id,
                label=stem_id,
                group="guitar" if "guitar" in stem_id else "rhythm",
                filename=path.name,
                format=OutputFormat.WAV,
                size_bytes=path.stat().st_size,
                is_sub_stem=stem_id in ("lead_guitar", "rhythm_guitar"),
                parent_stem="guitar" if stem_id in ("lead_guitar", "rhythm_guitar") else None,
            )
        )
    store.update_job("demo", status=JobStatus.COMPLETED, stems=tuple(stems))
    return settings, store


def test_http_delete_guitar_promotes_substems_and_enforces_guards(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings, store = _seed_http_job(tmp_path)
    app = create_app(settings=settings)
    with TestClient(app) as client:
        # Sub-stem promotion when deleting parent guitar stem
        promoted = client.delete("/api/jobs/demo/stems/guitar")
        assert promoted.status_code == 200
        payload = promoted.json()
        assert payload["split_guitar"] is True
        by_id = {stem["id"]: stem for stem in payload["stems"]}
        assert set(by_id) == {"lead_guitar", "rhythm_guitar", "bass"}
        for sub_id in ("lead_guitar", "rhythm_guitar"):
            assert by_id[sub_id]["is_sub_stem"] is False
            assert by_id[sub_id]["parent_stem"] is None

        # 409 while beat_map_status == ANALYZING
        store.update_job("demo", beat_map_status=BeatMapStatus.ANALYZING)
        analyzing_res = client.delete("/api/jobs/demo/stems/bass")
        assert analyzing_res.status_code == 409
        store.update_job("demo", beat_map_status=BeatMapStatus.READY)

        # 409 on locked-file PermissionError during unlink
        original_unlink = Path.unlink

        def fail_stem_unlink(self: Path, missing_ok: bool = False) -> None:
            if self.name == "bass.wav":
                raise PermissionError("locked by another process")
            original_unlink(self, missing_ok=missing_ok)

        monkeypatch.setattr(Path, "unlink", fail_stem_unlink)
        locked_res = client.delete("/api/jobs/demo/stems/bass")
        assert locked_res.status_code == 409
        assert "Could not delete" in locked_res.json()["detail"]
        monkeypatch.setattr(Path, "unlink", original_unlink)

        # Delete until only one playable stem remains -> 409 last-stem protection
        assert client.delete("/api/jobs/demo/stems/lead_guitar").status_code == 200
        assert client.delete("/api/jobs/demo/stems/rhythm_guitar").status_code == 200
        last_res = client.delete("/api/jobs/demo/stems/bass")
        assert last_res.status_code == 409
        assert "at least one" in last_res.json()["detail"]


def test_http_delete_stem_returns_422_when_source_missing(tmp_path: Path) -> None:
    settings, store = _seed_http_job(tmp_path)
    (store.job_dir("demo") / "normalized.wav").unlink()
    app = create_app(settings=settings)
    with TestClient(app) as client:
        res = client.delete("/api/jobs/demo/stems/bass")
        assert res.status_code == 422


def test_http_concurrent_zip_exports_succeed_with_no_store_and_block_mutations(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings, _ = _seed_http_job(tmp_path)
    app = create_app(settings=settings)
    first_entered = threading.Event()
    release_first = threading.Event()
    original_build = JobStore.build_stems_zip

    def gated_build(self: JobStore, job_id: str) -> Path:
        if not first_entered.is_set():
            first_entered.set()
            release_first.wait(timeout=5.0)
        return original_build(self, job_id)

    monkeypatch.setattr(JobStore, "build_stems_zip", gated_build)
    with TestClient(app) as client:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first_future = pool.submit(client.get, "/api/jobs/demo/download")
            assert first_entered.wait(timeout=5.0)

            # While export #1 is in flight, mutations return 409 JobBusyError
            assert client.delete("/api/jobs/demo/stems/bass").status_code == 409
            assert (
                client.post("/api/jobs/demo/reseparate", json={"mode": "ensemble"}).status_code
                == 409
            )
            assert client.delete("/api/jobs/demo").status_code == 409

            # A second concurrent ZIP download queues cleanly instead of failing with 409
            second_future = pool.submit(client.get, "/api/jobs/demo/download")
            release_first.set()

            first_res = first_future.result(timeout=5.0)
            second_res = second_future.result(timeout=5.0)

        for res in (first_res, second_res):
            assert res.status_code == 200
            assert res.headers.get("cache-control") == "no-store"
            with zipfile.ZipFile(io.BytesIO(res.content)) as archive:
                assert set(archive.namelist()) == {
                    "guitar.wav",
                    "lead_guitar.wav",
                    "rhythm_guitar.wav",
                    "bass.wav",
                }

        # After both exports complete, mutations succeed again
        assert client.delete("/api/jobs/demo/stems/bass").status_code == 200
