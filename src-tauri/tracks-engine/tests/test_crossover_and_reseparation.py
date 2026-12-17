"""Tests for 6-stem BS-RoFormer pipelines, crossover diagnostics, and in-place re-separation."""

from __future__ import annotations

import io
import shutil
import subprocess
import time
import zipfile
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient

from app.config import AppSettings, BS_ROFORMER_MODEL, BS_ROFORMER_SIX_STEM_MODEL
from app.engines.base import ProgressCallback
from app.engines.beat_tracker import DspFallbackTracker
from app.engines.crossover_detector import detect_bass_guitar_crossover
from app.engines.ensemble import OpenSourceEnsembleSeparator
from app.main import create_app
from app.models import JobStatus, OutputFormat, SeparationMode, SeparationRequest
from app.services.store import JobStore


def _sine_wave(freq_hz: float, duration_s: float, sample_rate: int, amp: float = 0.4) -> np.ndarray:
    t = np.arange(int(duration_s * sample_rate), dtype=np.float32) / sample_rate
    return (amp * np.sin(2.0 * np.pi * freq_hz * t)).astype(np.float32)


def test_detects_sub_guitar_fundamental_bleed_in_guitar_stem() -> None:
    sr = 44100
    bass = np.zeros(sr * 3, dtype=np.float32)
    # 55 Hz (A1, well below guitar E2 = 82.4 Hz) sustained in guitar stem for 2 seconds
    guitar = np.concatenate([np.zeros(sr // 2, dtype=np.float32), _sine_wave(55.0, 2.0, sr, 0.35), np.zeros(sr // 2, dtype=np.float32)])

    diagnostics = detect_bass_guitar_crossover(bass, guitar, sr)

    assert diagnostics.bass_guitar_crossover_suspected is True
    assert len(diagnostics.crossover_segments) == 1
    seg = diagnostics.crossover_segments[0]
    assert seg.start_seconds <= 0.7
    assert seg.end_seconds >= 2.2


def test_detects_high_register_bass_handoff_to_guitar_stem() -> None:
    sr = 44100
    # 0-2s: active low bass (65 Hz); 2-4s: bass drops silent while high bass line (220 Hz) lands in guitar; 4-6s: bass returns
    bass = np.concatenate([
        _sine_wave(65.0, 2.0, sr, 0.45),
        np.zeros(sr * 2, dtype=np.float32),
        _sine_wave(65.0, 2.0, sr, 0.45),
    ])
    guitar = np.concatenate([
        np.zeros(sr * 2, dtype=np.float32),
        _sine_wave(220.0, 2.0, sr, 0.35),
        np.zeros(sr * 2, dtype=np.float32),
    ])

    diagnostics = detect_bass_guitar_crossover(bass, guitar, sr)

    assert diagnostics.bass_guitar_crossover_suspected is True
    assert len(diagnostics.crossover_segments) == 1
    seg = diagnostics.crossover_segments[0]
    assert 1.8 <= seg.start_seconds <= 2.2
    assert 3.8 <= seg.end_seconds <= 4.2


def test_does_not_flag_clean_bass_and_broadband_guitar_mix() -> None:
    sr = 44100
    rng = np.random.default_rng(42)
    bass = _sine_wave(65.0, 4.0, sr, 0.4) + _sine_wave(130.0, 4.0, sr, 0.15)
    # Broadband rock guitar chord above 160 Hz (multi-note + harmonics)
    guitar = sum(
        _sine_wave(freq, 4.0, sr, 0.08)
        for freq in (196.0, 247.0, 294.0, 392.0, 494.0, 588.0, 784.0, 988.0, 1480.0, 2200.0)
    ) + (0.02 * rng.standard_normal(sr * 4)).astype(np.float32)

    diagnostics = detect_bass_guitar_crossover(bass, guitar, sr)

    assert diagnostics.bass_guitar_crossover_suspected is False
    assert diagnostics.crossover_segments == ()


def test_returns_empty_diagnostics_for_short_low_sample_rate_audio() -> None:
    sr = 2000
    # 1.8s at 2000 Hz = 3600 samples: exceeds MIN_TRACK_SECONDS but is shorter than STFT_NPERSEG (4096)
    bass = _sine_wave(55.0, 1.8, sr, 0.4)
    guitar = _sine_wave(220.0, 1.8, sr, 0.4)

    diagnostics = detect_bass_guitar_crossover(bass, guitar, sr)

    assert diagnostics.bass_guitar_crossover_suspected is False
    assert diagnostics.crossover_segments == ()


def test_ensemble_dispatches_single_pass_and_two_stage_six_stem_roformer(
    tmp_path: Path, monkeypatch
) -> None:
    calls: list[tuple[str, bool]] = []

    def fake_run_audio_separator(
        self,
        *,
        input_path: Path,
        output_dir: Path,
        model_filename: str,
        use_autocast: bool,
        **_: object,
    ) -> dict[str, Path]:
        calls.append((model_filename, use_autocast))
        output_dir.mkdir(parents=True, exist_ok=True)
        if model_filename == BS_ROFORMER_MODEL:
            stems = ("vocals", "instrumental")
        else:
            stems = ("vocals", "drums", "bass", "guitar", "piano", "other")
        result: dict[str, Path] = {}
        for stem_id in stems:
            out = output_dir / f"{stem_id}.wav"
            shutil.copyfile(input_path, out)
            result[stem_id] = out
        return result

    monkeypatch.setattr(
        OpenSourceEnsembleSeparator, "_run_audio_separator", fake_run_audio_separator
    )

    wav_path = tmp_path / "source.wav"
    sf.write(wav_path, np.zeros((4410, 2), dtype=np.float32), 44100)
    separator = OpenSourceEnsembleSeparator(
        models_cache_dir=tmp_path / "models",
        mdx_vocal_model_name="mdx.onnx",
        roformer_model_name=BS_ROFORMER_MODEL,
        demucs_model_name="htdemucs_6s.yaml",
        roformer_six_stem_model_name=BS_ROFORMER_SIX_STEM_MODEL,
    )
    progress = lambda *args, **kwargs: None

    stems_single = separator.separate(
        SeparationRequest(
            job_id="j1",
            normalized_wav_path=str(wav_path),
            output_dir=str(tmp_path / "out1"),
            mode=SeparationMode.ULTRA_ROFORMER_SIX_STEM,
            split_guitar=False,
        ),
        on_progress=progress,
    )
    assert calls == [(BS_ROFORMER_SIX_STEM_MODEL, True)]
    assert set(stems_single.keys()) == {"vocals", "drums", "bass", "guitar", "piano", "other"}

    calls.clear()
    stems_max = separator.separate(
        SeparationRequest(
            job_id="j2",
            normalized_wav_path=str(wav_path),
            output_dir=str(tmp_path / "out2"),
            mode=SeparationMode.MAX_ROFORMER_ENSEMBLE,
            split_guitar=False,
        ),
        on_progress=progress,
    )
    assert calls == [
        (BS_ROFORMER_MODEL, True),
        (BS_ROFORMER_SIX_STEM_MODEL, True),
    ]
    assert set(stems_max.keys()) == {"vocals", "drums", "bass", "guitar", "piano", "other"}


class _ModeAwareFakeSeparator:
    """Produces crossover-triggering stems on Demucs modes and clean stems on BS-RoFormer 6s."""

    def separate(
        self, request: SeparationRequest, on_progress: ProgressCallback
    ) -> dict[str, Path]:
        sr = 44100
        raw_dir = Path(request.output_dir) / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)
        on_progress(JobStatus.SEPARATING_INSTRUMENTS, 50, f"Running {request.mode.value}...")

        silence = np.zeros((sr * 3, 2), dtype=np.float32)
        stems: dict[str, Path] = {}
        for stem_id in ("vocals", "drums", "piano", "other"):
            p = raw_dir / f"{stem_id}.wav"
            sf.write(p, silence, sr)
            stems[stem_id] = p

        bass_mono = np.zeros(sr * 3, dtype=np.float32)
        if request.mode.uses_demucs_instruments:
            guitar_mono = _sine_wave(55.0, 3.0, sr, 0.35)
        else:
            bass_mono = _sine_wave(55.0, 3.0, sr, 0.35)
            guitar_mono = np.zeros(sr * 3, dtype=np.float32)

        bass_path = raw_dir / "bass.wav"
        guitar_path = raw_dir / "guitar.wav"
        sf.write(bass_path, np.stack([bass_mono, bass_mono], axis=1), sr)
        sf.write(guitar_path, np.stack([guitar_mono, guitar_mono], axis=1), sr)
        stems["bass"] = bass_path
        stems["guitar"] = guitar_path
        return stems


def _make_wav(path: Path) -> Path:
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=110:duration=2.0",
            str(path),
        ],
        check=True,
        capture_output=True,
    )
    return path


def _wait_terminal(client: TestClient, job_id: str, timeout_s: float = 10.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        payload = client.get(f"/api/jobs/{job_id}").json()
        if payload["status"] in (JobStatus.COMPLETED.value, JobStatus.FAILED.value):
            return payload
        time.sleep(0.05)
    raise AssertionError(f"Job {job_id} did not finish within {timeout_s}s")


def test_reseparate_upgrades_job_in_place_and_preserves_metadata_and_beat_map(
    tmp_path: Path,
) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    sample_wav = _make_wav(tmp_path / "high_bass.wav")
    app = create_app(
        settings=settings,
        separator=_ModeAwareFakeSeparator(),
        beat_tracker=DspFallbackTracker(),
    )

    with TestClient(app) as client:
        with sample_wav.open("rb") as handle:
            created = client.post(
                "/api/jobs",
                files={"file": ("high_bass.wav", handle, "audio/wav")},
                data={"mode": "fast_6stem", "output_format": "wav", "split_guitar": "false"},
            )
        assert created.status_code == 202
        job_id = created.json()["id"]

        done_initial = _wait_terminal(client, job_id)
        assert done_initial["status"] == "completed"
        assert done_initial["diagnostics"]["bass_guitar_crossover_suspected"] is True
        assert len(done_initial["diagnostics"]["crossover_segments"]) >= 1

        patched = client.patch(
            f"/api/jobs/{job_id}",
            json={"song_title": "Schism Intro", "artist": "Test Band"},
        )
        assert patched.status_code == 200

        # Persist custom beat-map override and trigger stems ZIP cache prior to re-separation
        bm_patch = client.patch(
            f"/api/jobs/{job_id}/beat-map",
            json={"tempo_multiplier": 2.0, "downbeat_shift": 1, "offset_ms": 12.5},
        )
        assert bm_patch.status_code == 200
        zip_res = client.get(f"/api/jobs/{job_id}/download")
        assert zip_res.status_code == 200
        cached_zips = list((settings.storage_dir / job_id).glob("*_stems.zip"))
        assert len(cached_zips) == 1

        stem_res = client.get(f"/api/jobs/{job_id}/stems/bass")
        assert stem_res.status_code == 200
        assert stem_res.headers.get("cache-control") == "no-store"

        piano_url = f"/api/jobs/{job_id}/stems/piano"
        deleted = client.delete(piano_url)
        assert deleted.status_code == 200
        assert deleted.json()["stems"] == [
            stem for stem in done_initial["stems"] if stem["id"] != "piano"
        ]
        assert client.get(f"/api/jobs/{job_id}").json() == deleted.json()
        assert client.get(piano_url).status_code == 404
        assert client.delete(piano_url).status_code == 404
        assert not (settings.storage_dir / job_id / "stems" / "piano.wav").exists()
        assert (settings.storage_dir / job_id / "source.wav").read_bytes() == sample_wav.read_bytes()
        assert not cached_zips[0].exists()
        rebuilt = client.get(f"/api/jobs/{job_id}/download")
        with zipfile.ZipFile(io.BytesIO(rebuilt.content)) as archive:
            assert set(archive.namelist()) == {s["filename"] for s in deleted.json()["stems"]}

        health_res = client.get("/api/health")
        assert health_res.status_code == 200
        assert isinstance(health_res.json()["roformer_six_stem_supported"], bool)

        resep = client.post(
            f"/api/jobs/{job_id}/reseparate",
            json={"mode": "ultra_roformer_6s", "output_format": "mp3"},
        )
        assert resep.status_code == 202
        assert resep.json()["mode"] == "ultra_roformer_6s"
        assert resep.json()["separation_started_at"] is not None

        done_upgraded = _wait_terminal(client, job_id)
        assert done_upgraded["status"] == "completed"
        assert done_upgraded["mode"] == "ultra_roformer_6s"
        assert done_upgraded["output_format"] == "mp3"
        assert done_upgraded["song_title"] == "Schism Intro"
        assert done_upgraded["artist"] == "Test Band"
        assert done_upgraded["diagnostics"]["bass_guitar_crossover_suspected"] is False

        # Beat-map overrides must survive in-place re-separation
        bm_after = client.get(f"/api/jobs/{job_id}/beat-map")
        assert bm_after.status_code == 200
        assert bm_after.json()["overrides"] == {
            "tempo_multiplier": 2.0,
            "downbeat_shift": 1,
            "offset_ms": 12.5,
        }

        # Old WAV stems and stale stems ZIP cache must be cleaned up after format change
        stems_files = {p.name for p in (settings.storage_dir / job_id / "stems").iterdir()}
        assert "piano.mp3" in stems_files
        assert client.get(piano_url).status_code == 200
        assert all(name.endswith(".mp3") for name in stems_files)
        assert list((settings.storage_dir / job_id).glob("*_stems.zip")) == []


def test_reseparate_rejects_busy_job_with_409(tmp_path: Path) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    store = JobStore(settings.database_path, settings.storage_dir)
    store.create_job("busy-job", "track.wav", SeparationMode.FAST_SIX_STEM, OutputFormat.WAV, False)
    store.update_job("busy-job", status=JobStatus.SEPARATING_INSTRUMENTS)
    (store.job_dir("busy-job") / "normalized.wav").write_bytes(b"RIFF0000WAVE")

    app = create_app(
        settings=settings,
        separator=_ModeAwareFakeSeparator(),
        beat_tracker=DspFallbackTracker(),
    )
    with TestClient(app) as client:
        res = client.post(
            "/api/jobs/busy-job/reseparate",
            json={"mode": "ultra_roformer_6s"},
        )
        assert res.status_code == 409
        assert client.delete("/api/jobs/busy-job/stems/piano").status_code == 409


def test_reseparate_rejects_missing_source_audio_with_422(tmp_path: Path) -> None:
    settings = AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "models",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    store = JobStore(settings.database_path, settings.storage_dir)
    store.create_job("legacy-job", "old.wav", SeparationMode.FAST_SIX_STEM, OutputFormat.WAV, False)
    store.update_job("legacy-job", status=JobStatus.COMPLETED)

    app = create_app(
        settings=settings,
        separator=_ModeAwareFakeSeparator(),
        beat_tracker=DspFallbackTracker(),
    )
    with TestClient(app) as client:
        res = client.post(
            "/api/jobs/legacy-job/reseparate",
            json={"mode": "ultra_roformer_6s"},
        )
        assert res.status_code == 422
