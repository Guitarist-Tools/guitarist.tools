"""Tests for embedded song artwork extraction, letterbox cropping, and /artwork API."""

from __future__ import annotations

import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import AppSettings
from app.engines.beat_tracker import DspFallbackTracker
from app.main import create_app
from app.services.artwork import MAX_UPLOADED_ARTWORK_BYTES, extract_artwork
from app.services.store import JobStore
from tests.test_jobs_api import FakeStemSeparator, _make_mp3, _wait_until_terminal


def _make_letterboxed_mp4(path: Path) -> Path:
    """Create a 640x360 MP4 with a centered 360x360 colored artwork square and black pillarboxes."""
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=crimson:s=360x360:d=1.5",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1.5",
            "-vf",
            "pad=640:360:140:0:black",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    return path


def test_should_crop_pillarboxes_when_extracting_widescreen_mp4_artwork(tmp_path: Path) -> None:
    mp4_path = _make_letterboxed_mp4(tmp_path / "album_art.mp4")
    out_jpg = tmp_path / "artwork.jpg"

    extracted = extract_artwork(mp4_path, out_jpg, duration_seconds=1.5)
    assert extracted == out_jpg
    assert out_jpg.is_file() and out_jpg.stat().st_size > 1000

    probe = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0",
            str(out_jpg),
        ],
        check=True,
        capture_output=True,
        text=True,
    )
    width, height = (int(v) for v in probe.stdout.strip().split(","))
    assert abs(width - height) <= 4
    assert width <= 364


def test_should_serve_artwork_for_mp4_and_404_for_plain_mp3(tmp_path: Path) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    mp4_path = _make_letterboxed_mp4(tmp_path / "song_with_art.mp4")
    mp3_path = _make_mp3(tmp_path / "plain_audio.mp3")
    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        with mp4_path.open("rb") as handle:
            resp = client.post(
                "/api/jobs",
                files={"file": ("song_with_art.mp4", handle, "video/mp4")},
                data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
            )
        job_id = resp.json()["id"]
        final_job = _wait_until_terminal(client, job_id)
        assert final_job["has_artwork"] is True

        art_resp = client.get(f"/api/jobs/{job_id}/artwork")
        assert art_resp.status_code == 200
        assert art_resp.headers["content-type"] == "image/jpeg"
        assert len(art_resp.content) > 1000

        with mp3_path.open("rb") as handle:
            plain_resp = client.post(
                "/api/jobs",
                files={"file": ("plain_audio.mp3", handle, "audio/mpeg")},
                data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
            )
        plain_id = plain_resp.json()["id"]
        plain_job = _wait_until_terminal(client, plain_id)
        assert plain_job["has_artwork"] is False
        assert client.get(f"/api/jobs/{plain_id}/artwork").status_code == 404


def _make_solid_png(path: Path, color: str = "royalblue") -> bytes:
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c={color}:s=160x160:d=0.1",
            "-frames:v",
            "1",
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    return path.read_bytes()


def test_should_upload_replace_and_delete_custom_artwork_without_backfill_resurrection(
    tmp_path: Path,
) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    mp4_path = _make_letterboxed_mp4(tmp_path / "video_song.mp4")
    mp3_path = _make_mp3(tmp_path / "plain_song.mp3")
    blue_png = _make_solid_png(tmp_path / "blue.png", "royalblue")
    gold_png = _make_solid_png(tmp_path / "gold.png", "gold")

    app = create_app(
        settings=settings,
        separator=FakeStemSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        # 1. Plain MP3 initially has no artwork -> upload custom PNG cover
        with mp3_path.open("rb") as handle:
            plain_id = client.post(
                "/api/jobs",
                files={"file": ("plain_song.mp3", handle, "audio/mpeg")},
                data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
            ).json()["id"]
        plain_job = _wait_until_terminal(client, plain_id)
        assert plain_job["has_artwork"] is False

        put_resp = client.put(
            f"/api/jobs/{plain_id}/artwork",
            files={"artwork": ("cover.png", blue_png, "image/png")},
        )
        assert put_resp.status_code == 200
        updated = put_resp.json()
        assert updated["has_artwork"] is True
        assert updated["updated_at"] != plain_job["updated_at"]

        first_art = client.get(f"/api/jobs/{plain_id}/artwork")
        assert first_art.status_code == 200
        assert first_art.headers["content-type"] == "image/jpeg"
        assert first_art.headers["x-content-type-options"] == "nosniff"
        assert len(first_art.content) > 500

        # 2. Replace artwork with a different cover image and test empty upload rejection (400)
        replace_resp = client.put(
            f"/api/jobs/{plain_id}/artwork",
            files={"artwork": ("cover2.png", gold_png, "image/png")},
        )
        assert replace_resp.status_code == 200
        second_art = client.get(f"/api/jobs/{plain_id}/artwork")
        assert second_art.status_code == 200
        assert second_art.content != first_art.content

        empty_resp = client.put(
            f"/api/jobs/{plain_id}/artwork",
            files={"artwork": ("empty.png", b"", "image/png")},
        )
        assert empty_resp.status_code == 400

        # 3. Reject invalid/SVG payloads (400), oversized payloads (413), and unknown jobs (404)
        svg_resp = client.put(
            f"/api/jobs/{plain_id}/artwork",
            files={"artwork": ("xss.svg", b"<svg onload='alert(1)'></svg>", "image/svg+xml")},
        )
        assert svg_resp.status_code == 400

        oversized = b"\xff\xd8\xff" + (b"\x00" * MAX_UPLOADED_ARTWORK_BYTES)
        big_resp = client.put(
            f"/api/jobs/{plain_id}/artwork",
            files={"artwork": ("huge.jpg", oversized, "image/jpeg")},
        )
        assert big_resp.status_code == 413

        assert (
            client.put(
                "/api/jobs/nonexistent/artwork",
                files={"artwork": ("cover.png", blue_png, "image/png")},
            ).status_code
            == 404
        )
        assert client.delete("/api/jobs/nonexistent/artwork").status_code == 404

        # 4. Deleting artwork on an MP4 song suppresses backfill resurrection on restart
        with mp4_path.open("rb") as handle:
            mp4_id = client.post(
                "/api/jobs",
                files={"file": ("video_song.mp4", handle, "video/mp4")},
                data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
            ).json()["id"]
        mp4_job = _wait_until_terminal(client, mp4_id)
        assert mp4_job["has_artwork"] is True

        del_resp = client.delete(f"/api/jobs/{mp4_id}/artwork")
        assert del_resp.status_code == 200
        assert del_resp.json()["has_artwork"] is False
        assert client.get(f"/api/jobs/{mp4_id}/artwork").status_code == 404

    # Simulate engine restart calling backfill_existing_artwork()
    restarted_store = JobStore(settings.database_path, settings.storage_dir)
    restarted_store.backfill_existing_artwork()
    assert restarted_store.get_job(mp4_id).has_artwork is False
    assert not restarted_store.artwork_path(mp4_id).exists()

    # Re-uploading custom artwork after deletion clears the .artwork_removed marker
    reuploaded = restarted_store.set_job_artwork(mp4_id, blue_png)
    assert reuploaded.has_artwork is True
    assert restarted_store.is_artwork_removed(mp4_id) is False
    assert restarted_store.artwork_path(mp4_id).is_file()


def test_detect_artwork_media_type_sniffs_png_webp_and_jpeg(tmp_path: Path) -> None:
    from app.services.artwork import detect_artwork_media_type

    png_file = tmp_path / "p.jpg"
    png_file.write_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * 16)
    webp_file = tmp_path / "w.jpg"
    webp_file.write_bytes(b"RIFF\x20\x00\x00\x00WEBPVP8 ")
    jpg_file = tmp_path / "j.jpg"
    jpg_file.write_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 16)

    assert detect_artwork_media_type(png_file) == "image/png"
    assert detect_artwork_media_type(webp_file) == "image/webp"
    assert detect_artwork_media_type(jpg_file) == "image/jpeg"
