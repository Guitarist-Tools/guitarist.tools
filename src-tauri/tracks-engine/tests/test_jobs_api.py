"""End-to-end HTTP API tests using a lightweight fake separator."""

from __future__ import annotations

import shutil
import subprocess
import time
import zipfile
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.base import ProgressCallback
from app.engines.beat_tracker import DspFallbackTracker
from app.engines.guitar_splitter import split_guitar_wav
from app.errors import TracksError
from app.main import _handle_tracks_error, create_app
from app.models import JobStatus, OutputFormat, SeparationMode, SeparationRequest
from app.routes.jobs import build_jobs_router
from app.services.store import JobStore
from app.services.worker import EventBroker, JobWorker


class FakeStemSeparator:
    """Fast deterministic separator producing 6 stems plus real lead/rhythm guitar splitting."""

    def separate(
        self, request: SeparationRequest, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        source = Path(request.normalized_wav_path)
        raw_dir = Path(request.output_dir) / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)

        on_progress(JobStatus.SEPARATING_INSTRUMENTS, 50, "Separating stems...")
        stems: dict[str, Path] = {}
        for stem_id in ("vocals", "drums", "bass", "guitar", "piano", "other"):
            target = raw_dir / f"{stem_id}.wav"
            shutil.copyfile(source, target)
            stems[stem_id] = target

        if request.split_guitar:
            on_progress(JobStatus.SPLITTING_GUITAR, 75, "Splitting guitar...")
            lead_path, rhythm_path = split_guitar_wav(
                stems["guitar"], raw_dir / "lead_guitar.wav", raw_dir / "rhythm_guitar.wav"
            )
            stems["lead_guitar"] = lead_path
            stems["rhythm_guitar"] = rhythm_path

        return stems


def _make_mp3(path: Path) -> Path:
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1.0",
            "-c:a",
            "libmp3lame",
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    return path


def _wait_until_terminal(client: TestClient, job_id: str, timeout_s: float = 10.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        response = client.get(f"/api/jobs/{job_id}")
        payload = response.json()
        if payload["status"] in (JobStatus.COMPLETED.value, JobStatus.FAILED.value):
            return payload
        time.sleep(0.05)
    raise AssertionError(f"Job {job_id} did not finish within {timeout_s}s")


def test_jobs_can_page_completed_records_past_the_recent_list(tmp_path: Path) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    store = JobStore(settings.database_path, settings.storage_dir)
    for index in range(27):
        job_id = f"job-{index:02d}"
        store.create_job(job_id, "Duplicate title.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
        if index != 26:
            store.update_job(job_id, status=JobStatus.COMPLETED)

    app = create_app(settings=settings, separator=FakeStemSeparator())
    with TestClient(app) as client:
        recent = client.get("/api/jobs").json()
        assert len(recent) == 25
        assert recent[0]["id"] == "job-26"

        first = client.get("/api/jobs", params={"limit": 25, "job_status": "completed"})
        last = client.get("/api/jobs", params={"limit": 25, "offset": 25, "job_status": "completed"})
        assert [job["id"] for job in first.json()] == [f"job-{index:02d}" for index in range(25, 0, -1)]
        assert [job["id"] for job in last.json()] == ["job-00"]
        assert client.get("/api/jobs", params={"limit": 101}).status_code == 422


def test_should_process_mp3_upload_and_serve_all_stems_and_zip(tmp_path: Path) -> None:
    from app.engines.beat_tracker import DspFallbackTracker

    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    sample_mp3 = _make_mp3(tmp_path / "demo_rock.mp3")
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        with sample_mp3.open("rb") as handle:
            create_resp = client.post(
                "/api/jobs",
                files={"file": ("demo_rock.mp3", handle, "audio/mpeg")},
                data={"mode": "ensemble", "output_format": "wav", "split_guitar": "true"},
            )
        assert create_resp.status_code == 202
        job_id = create_resp.json()["id"]

        final_job = _wait_until_terminal(client, job_id)
        assert final_job["status"] == "completed"
        stem_ids = [s["id"] for s in final_job["stems"]]
        assert stem_ids == [
            "vocals",
            "drums",
            "bass",
            "guitar",
            "lead_guitar",
            "rhythm_guitar",
            "piano",
            "other",
        ]

        stem_resp = client.get(f"/api/jobs/{job_id}/stems/lead_guitar")
        assert stem_resp.status_code == 200
        assert stem_resp.headers["content-type"].startswith("audio/wav")
        assert stem_resp.headers["cache-control"] == "no-store"
        assert len(stem_resp.content) > 1000

        versioned_stem_resp = client.get(f"/api/jobs/{job_id}/stems/lead_guitar?v=run-1")
        assert versioned_stem_resp.status_code == 200
        assert versioned_stem_resp.headers["cache-control"] == "private, max-age=86400, immutable"
        assert versioned_stem_resp.content == stem_resp.content

        download_stem_resp = client.get(
            f"/api/jobs/{job_id}/stems/lead_guitar?download=true&v=run-1"
        )
        assert download_stem_resp.status_code == 200
        assert download_stem_resp.headers["cache-control"] == "no-store"
        assert "attachment;" in download_stem_resp.headers.get("content-disposition", "")

        from app.routes.jobs import _LargeChunkFileResponse

        assert _LargeChunkFileResponse.chunk_size == 1024 * 1024

        zip_resp = client.get(f"/api/jobs/{job_id}/download")
        assert zip_resp.status_code == 200
        zip_path = tmp_path / "downloaded.zip"
        zip_path.write_bytes(zip_resp.content)
        with zipfile.ZipFile(zip_path) as archive:
            assert set(archive.namelist()) == {f"{sid}.wav" for sid in stem_ids}

        patch_resp = client.patch(
            f"/api/jobs/{job_id}",
            json={"song_title": "  Master of Puppets  ", "artist": "Metallica", "album": "  "},
        )
        assert patch_resp.status_code == 200
        patched = patch_resp.json()
        assert patched["song_title"] == "Master of Puppets"
        assert patched["artist"] == "Metallica"
        assert patched["album"] is None

        fetched = client.get(f"/api/jobs/{job_id}").json()
        assert fetched["song_title"] == "Master of Puppets"
        assert fetched["artist"] == "Metallica"

        # Path traversal in extract-tab stem_name is rejected at validation (422)
        traversal_resp = client.post(
            f"/api/jobs/{job_id}/extract-tab",
            json={"instrument": "bass", "stem_name": "../../etc/passwd"},
        )
        assert traversal_resp.status_code == 422

        # Missing stem returns 404 without leaking host filesystem paths
        missing_stem_resp = client.post(
            f"/api/jobs/{job_id}/extract-tab",
            json={"instrument": "bass", "stem_name": "nonexistent_stem"},
        )
        assert missing_stem_resp.status_code == 404
        assert str(settings.storage_dir) not in missing_stem_resp.json()["detail"]

        # sync-tab accepts instrument="bass" and anchors on the bass stem
        sync_resp = client.post(
            f"/api/jobs/{job_id}/sync-tab",
            json={
                "bpm": 120.0,
                "role": "bass",
                "instrument": "bass",
                "bars": [
                    {
                        "index": 0,
                        "stepsPerBar": 8,
                        "beats": 4,
                        "columns": [{"stepInBar": 0, "notes": [{"midiNote": 28, "durationSteps": 8}]}],
                    }
                ],
            },
        )
        assert sync_resp.status_code == 200
        assert sync_resp.json()["stem_used"] == "bass"

        delete_resp = client.delete(f"/api/jobs/{job_id}")
        assert delete_resp.status_code == 204
        assert client.get(f"/api/jobs/{job_id}").status_code == 404


def test_should_reject_unsupported_file_extension_immediately(tmp_path: Path) -> None:
    from app.engines.beat_tracker import DspFallbackTracker

    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        resp = client.post(
            "/api/jobs",
            files={"file": ("lyrics.txt", b"hello world", "text/plain")},
        )
        assert resp.status_code == 400
        assert "Unsupported file format" in resp.json()["detail"]


def test_health_endpoint_returns_ok_with_tauri_cors_headers(tmp_path: Path) -> None:
    from app.engines.beat_tracker import DspFallbackTracker

    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        for origin in ("http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"):
            resp = client.get("/api/health", headers={"Origin": origin})
            assert resp.status_code == 200
            assert resp.json()["status"] == "ok"
            assert resp.headers.get("access-control-allow-origin") == origin


def test_unexpected_server_error_returns_json_with_cors_headers(tmp_path: Path) -> None:
    from app.engines.beat_tracker import DspFallbackTracker

    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    @app.get("/api/_test_boom")
    async def _boom() -> dict[str, str]:
        raise RuntimeError("simulated decode failure")

    with TestClient(app, raise_server_exceptions=False) as client:
        resp = client.get("/api/_test_boom", headers={"Origin": "http://tauri.localhost"})
        assert resp.status_code == 500
        assert "simulated decode failure" in resp.json()["detail"]
        assert resp.headers.get("access-control-allow-origin") == "http://tauri.localhost"


def test_list_jobs_rejects_out_of_range_pagination_bounds(tmp_path: Path) -> None:
    from app.engines.beat_tracker import DspFallbackTracker

    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        assert client.get("/api/jobs?limit=0").status_code == 422
        assert client.get("/api/jobs?limit=-5").status_code == 422
        assert client.get("/api/jobs?offset=-1").status_code == 422
        assert client.get("/api/jobs?offset=99999999999999999999").status_code == 422
        assert client.get("/api/jobs?job_status=bogus").status_code == 422


def _build_sse_test_app(
    tmp_path: Path,
) -> tuple[FastAPI, JobStore, EventBroker]:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    settings.ensure_directories()
    store = JobStore(settings.database_path, settings.storage_dir)
    broker = EventBroker()
    tracker = DspFallbackTracker()
    worker = JobWorker(settings, store, FakeStemSeparator(), tracker, broker)
    app = FastAPI()
    app.add_exception_handler(TracksError, _handle_tracks_error)
    app.include_router(build_jobs_router(settings, store, worker, broker, tracker))
    return app, store, broker


def test_sse_stream_captures_completion_during_setup_and_cleans_up(
    tmp_path: Path, monkeypatch
) -> None:
    app, store, broker = _build_sse_test_app(tmp_path)
    job_id = "job-sse-race"
    store.create_job(job_id, "race.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
    store.update_job(job_id, status=JobStatus.ANALYZING_BEATS, progress=94)

    original_get_job = store.get_job
    calls = 0

    def racing_get_job(requested_id: str):
        nonlocal calls
        calls += 1
        record = original_get_job(requested_id)
        if calls == 1:
            completed = store.update_job(
                requested_id,
                status=JobStatus.COMPLETED,
                progress=100,
                stage_message="Done",
            )
            broker.publish(completed)
        return record

    monkeypatch.setattr(store, "get_job", racing_get_job)

    with TestClient(app) as client:
        with client.stream("GET", f"/api/jobs/{job_id}/events") as response:
            assert response.status_code == 200
            body = "".join(response.iter_text())

    assert '"status":"completed"' in body
    assert "event: heartbeat" not in body
    assert job_id not in broker._subscribers

    # Also cover completion right between broker.subscribe() and the second store.get_job() read
    mid_job_id = "job-sse-post-sub-race"
    store.create_job(mid_job_id, "mid.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
    store.update_job(mid_job_id, status=JobStatus.ANALYZING_BEATS, progress=94)
    mid_calls = 0

    def post_subscribe_racing_get(requested_id: str):
        nonlocal mid_calls
        mid_calls += 1
        record = original_get_job(requested_id)
        if mid_calls == 2:
            completed = store.update_job(
                requested_id,
                status=JobStatus.COMPLETED,
                progress=100,
                stage_message="Done",
            )
            broker.publish(completed)
        return record

    monkeypatch.setattr(store, "get_job", post_subscribe_racing_get)
    with TestClient(app) as client:
        with client.stream("GET", f"/api/jobs/{mid_job_id}/events") as response:
            assert response.status_code == 200
            mid_body = "".join(response.iter_text())

    assert '"status":"completed"' in mid_body
    assert "event: heartbeat" not in mid_body
    assert mid_job_id not in broker._subscribers


def test_sse_stream_unsubscribes_when_already_terminal_or_store_raises(
    tmp_path: Path, monkeypatch
) -> None:
    import pytest

    app, store, broker = _build_sse_test_app(tmp_path)
    done_id = "job-done"
    store.create_job(done_id, "done.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
    store.update_job(done_id, status=JobStatus.FAILED, error_message="boom")

    with TestClient(app) as client:
        # Nonexistent job must return HTTP 404 rather than 200 SSE
        missing_response = client.get("/api/jobs/nonexistent/events")
        assert missing_response.status_code == 404
        assert "nonexistent" not in broker._subscribers

        with client.stream("GET", f"/api/jobs/{done_id}/events") as response:
            assert response.status_code == 200
            body = "".join(response.iter_text())

        assert '"status":"failed"' in body
        assert done_id not in broker._subscribers

        # Job deleted between route validation and stream start ends cleanly and unsubscribes
        deleted_id = "job-deleted-mid-setup"
        store.create_job(deleted_id, "del.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
        original_get_job = store.get_job
        delete_calls = 0

        def delete_before_second_get(requested_id: str):
            nonlocal delete_calls
            delete_calls += 1
            if delete_calls == 2:
                store.delete_job(requested_id)
            return original_get_job(requested_id)

        monkeypatch.setattr(store, "get_job", delete_before_second_get)
        with client.stream("GET", f"/api/jobs/{deleted_id}/events") as response:
            assert response.status_code == 200
            deleted_body = "".join(response.iter_text())
        assert deleted_body == ""
        assert deleted_id not in broker._subscribers

        active_id = "job-err"
        store.create_job(active_id, "err.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
        calls = 0

        def failing_second_get(requested_id: str):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("transient read error")
            return original_get_job(requested_id)

        monkeypatch.setattr(store, "get_job", failing_second_get)
        with pytest.raises(RuntimeError, match="transient read error"):
            with client.stream("GET", f"/api/jobs/{active_id}/events") as response:
                list(response.iter_text())
        assert active_id not in broker._subscribers


def test_middleware_rejects_non_loopback_host_and_untrusted_origin(tmp_path: Path) -> None:
    from app.engines.beat_tracker import DspFallbackTracker

    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        bad_host = client.get("/api/jobs", headers={"Host": "evil.example:8123"})
        assert bad_host.status_code == 403

        bad_origin = client.post(
            "/api/jobs",
            headers={"Origin": "https://evil.example"},
            files={"file": ("song.wav", b"RIFF0000WAVE", "audio/wav")},
        )
        assert bad_origin.status_code == 403

        ok_origin = client.get("/api/jobs", headers={"Origin": "tauri://localhost"})
        assert ok_origin.status_code == 200
        assert ok_origin.headers.get("access-control-allow-origin") == "tauri://localhost"


def test_sanitize_download_stem_and_fixed_stems_zip_cache(tmp_path: Path) -> None:
    from app.models import StemMetadata
    from app.services.store import JobStore, sanitize_download_stem

    assert sanitize_download_stem("Track:ADS*Name?.mp3") == "Track_ADS_Name_"
    assert sanitize_download_stem("CON.mp3") == "track"
    assert sanitize_download_stem("  ...  .wav") == "track"

    store = JobStore(tmp_path / "jobs.sqlite3", tmp_path / "storage")
    store.create_job("job-win", "Song:1*?.wav", SeparationMode.ENSEMBLE, OutputFormat.WAV, False)
    stem_dir = store.stems_dir("job-win")
    stem_dir.mkdir(parents=True, exist_ok=True)
    (stem_dir / "guitar.wav").write_bytes(b"RIFF0000WAVE")
    store.update_job(
        "job-win",
        status=JobStatus.COMPLETED,
        stems=[
            StemMetadata(
                id="guitar",
                label="Guitar",
                group="guitar",
                filename="guitar.wav",
                format=OutputFormat.WAV,
                size_bytes=12,
            )
        ],
    )
    zip_path = store.build_stems_zip("job-win")
    assert zip_path.name == "Song_1___stems.zip"
    assert ":" not in zip_path.name
    assert zip_path.is_file()
