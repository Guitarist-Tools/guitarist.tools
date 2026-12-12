"""End-to-end HTTP API tests using a lightweight fake separator."""

from __future__ import annotations

import shutil
import subprocess
import time
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.base import ProgressCallback
from app.engines.guitar_splitter import split_guitar_wav
from app.main import create_app
from app.models import JobStatus, OutputFormat, SeparationMode, SeparationRequest
from app.services.store import JobStore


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
        assert len(stem_resp.content) > 1000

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
