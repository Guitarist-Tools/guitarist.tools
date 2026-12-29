"""Unit tests for Stem Fission v1-Small + masked HT-Demucs 6-stem hybrid pipeline."""

from __future__ import annotations

import hashlib
import platform
import sys
import threading
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf
import torch
from fastapi.testclient import TestClient

from app import config as app_config
from app.engines import ensemble as ensemble_mod
from app.engines import stem_fission_hybrid as sf_hybrid
from app.engines.base import ProgressDetail
from app.engines.beat_tracker import DspFallbackTracker
from app.engines.ensemble import OpenSourceEnsembleSeparator
from app.engines.progress_capture import job_cancellation_scope
from app.engines.stem_fission_hybrid import (
    _separate_waveform_with_progress,
    apply_ratio_mask_split,
    compute_ratio_masked_stems,
    ensure_verified_stem_fission_checkpoint,
    resolve_stem_fission_device_and_dtype,
)
from app.errors import JobCancelledError
from app.main import create_app
from app.models import JobStatus, SeparationMode, SeparationRequest


def _write_stereo_sine(path: Path, freq_hz: float, duration_s: float = 0.5, sr: int = 44100) -> Path:
    t = np.arange(int(duration_s * sr), dtype=np.float32) / sr
    left = (0.3 * np.sin(2.0 * np.pi * freq_hz * t)).astype(np.float32)
    right = (0.25 * np.sin(2.0 * np.pi * (freq_hz * 1.01) * t)).astype(np.float32)
    sf.write(path, np.stack([left, right], axis=1), sr, subtype="FLOAT")
    return path


def test_ratio_mask_split_preserves_source_other_energy_and_phase() -> None:
    sr = 44100
    t = np.arange(sr, dtype=np.float32) / sr
    guitar_sig = np.stack([0.4 * np.sin(2 * np.pi * 440 * t), 0.35 * np.sin(2 * np.pi * 440 * t)], axis=1)
    piano_sig = np.stack([0.25 * np.sin(2 * np.pi * 880 * t), 0.25 * np.sin(2 * np.pi * 880 * t)], axis=1)
    other_sig = np.stack([0.15 * np.sin(2 * np.pi * 1760 * t), 0.15 * np.sin(2 * np.pi * 1760 * t)], axis=1)
    source_other = (guitar_sig + piano_sig + other_sig).astype(np.float32)

    att = 0.79
    g, p, o = compute_ratio_masked_stems(
        source_other,
        (guitar_sig * att).astype(np.float32),
        (piano_sig * att).astype(np.float32),
        (other_sig * att).astype(np.float32),
        sr,
    )

    reconstructed = g + p + o
    err = np.mean((source_other - reconstructed) ** 2)
    sig = np.mean(source_other ** 2)
    snr_db = 10.0 * np.log10((sig + 1e-15) / (err + 1e-15))
    assert snr_db > 55.0
    assert not np.isnan(reconstructed).any()
    assert np.mean((g - guitar_sig) ** 2) < 0.01
    assert np.mean((p - piano_sig) ** 2) < 0.01


def test_ratio_mask_handles_empty_short_and_zero_demucs_bins() -> None:
    sr = 44100
    # Empty input
    empty = np.zeros((0, 2), dtype=np.float32)
    eg, ep, eo = compute_ratio_masked_stems(empty, empty, empty, empty, sr)
    assert eg.shape == (0, 2) and ep.shape == (0, 2) and eo.shape == (0, 2)

    # Short inputs both <= 1536 and 1537..2047 samples
    for n in (128, 1536, 1800):
        t = np.arange(n, dtype=np.float32) / sr
        src = np.stack([0.3 * np.sin(2 * np.pi * 440 * t)] * 2, axis=1).astype(np.float32)
        zeros = np.zeros_like(src)
        # All Demucs heads zero -> unallocated residual must stay intact in `other`
        g, p, o = compute_ratio_masked_stems(src, zeros, zeros, zeros, sr)
        assert g.shape == (n, 2) and p.shape == (n, 2) and o.shape == (n, 2)
        assert not np.isnan(o).any()
        assert np.allclose(g, 0.0, atol=1e-5)
        assert np.allclose(p, 0.0, atol=1e-5)
        assert np.allclose(o, src, atol=1e-4)


def test_apply_ratio_mask_split_writes_wav_outputs(tmp_path: Path) -> None:
    src = _write_stereo_sine(tmp_path / "sf_other.wav", 330.0)
    dg = _write_stereo_sine(tmp_path / "d_guitar.wav", 330.0)
    dp = _write_stereo_sine(tmp_path / "d_piano.wav", 660.0)
    do = _write_stereo_sine(tmp_path / "d_other.wav", 990.0)

    out = apply_ratio_mask_split(src, dg, dp, do, tmp_path / "masked")
    assert set(out.keys()) == {"guitar", "piano", "other"}
    for path in out.values():
        assert path.exists()
        audio, sr = sf.read(path, dtype="float32", always_2d=True)
        assert sr == 44100
        assert audio.shape[1] == 2


def test_resolve_device_and_dtype_across_cuda_bf16_fp16_mps_and_cpu() -> None:
    def _fake_torch(*, cuda_avail=False, bf16_ok=False, mps_avail=False):
        return SimpleNamespace(
            device=lambda name: f"dev:{name}",
            bfloat16="bf16",
            float16="fp16",
            float32="fp32",
            cuda=SimpleNamespace(
                is_available=lambda: cuda_avail,
                is_bf16_supported=lambda: bf16_ok,
            ),
            backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: mps_avail)),
        )

    assert resolve_stem_fission_device_and_dtype(_fake_torch(cuda_avail=True, bf16_ok=True)) == (
        "dev:cuda",
        "bf16",
    )
    assert resolve_stem_fission_device_and_dtype(_fake_torch(cuda_avail=True, bf16_ok=False)) == (
        "dev:cuda",
        "fp16",
    )
    assert resolve_stem_fission_device_and_dtype(_fake_torch(mps_avail=True)) == ("dev:mps", "fp16")
    assert resolve_stem_fission_device_and_dtype(_fake_torch()) == ("dev:cpu", "fp32")


def test_supports_stem_fission_gates_by_platform_and_memory(monkeypatch) -> None:
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(platform, "machine", lambda: "x86_64")
    assert app_config.supports_stem_fission() is False

    monkeypatch.setattr(platform, "machine", lambda: "arm64")
    monkeypatch.setattr(app_config, "_total_physical_memory_bytes", lambda: 8 * 1024**3)
    assert app_config.supports_stem_fission() is False

    monkeypatch.setattr(app_config, "_total_physical_memory_bytes", lambda: 16 * 1024**3)
    assert app_config.supports_stem_fission() is True

    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.setattr(platform, "machine", lambda: "x86_64")
    monkeypatch.setattr("app.engines.torch_runtime.detect_accelerator_label", lambda: "CPU")
    assert app_config.supports_stem_fission() is False

    monkeypatch.setattr("app.engines.torch_runtime.detect_accelerator_label", lambda: "XPU GPU")
    assert app_config.supports_stem_fission() is False

    monkeypatch.setattr("app.engines.torch_runtime.detect_accelerator_label", lambda: "CUDA GPU")
    assert app_config.supports_stem_fission() is True

    monkeypatch.setattr("app.engines.torch_runtime.detect_accelerator_label", lambda: "ROCm GPU")
    assert app_config.supports_stem_fission() is True


def test_verified_checkpoint_redownloads_when_cached_file_is_corrupted(
    tmp_path: Path, monkeypatch
) -> None:
    filename = "stem-fission-v1-Small-separator-967e9642.pt"
    valid_bytes = b"valid-stem-fission-weights-payload"
    valid_sha = hashlib.sha256(valid_bytes).hexdigest()
    monkeypatch.setitem(sf_hybrid.STEM_FISSION_WEIGHT_SHA256, filename, valid_sha)

    target = tmp_path / "stem_fission" / filename
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(b"corrupted-tampered-bytes")

    download_calls: list[str] = []

    def fake_download(url: str, dest: Path, expected_sha256: str, **kwargs) -> Path:
        download_calls.append(url)
        assert expected_sha256 == valid_sha
        dest.write_bytes(valid_bytes)
        return dest

    monkeypatch.setattr(sf_hybrid, "download_file_verified", fake_download)

    resolved = ensure_verified_stem_fission_checkpoint(filename, tmp_path)
    assert resolved == target
    assert len(download_calls) == 1
    assert sf_hybrid.STEM_FISSION_HF_REVISION in download_calls[0]

    # Second call should hit verified cache without re-downloading
    resolved_again = ensure_verified_stem_fission_checkpoint(filename, tmp_path)
    assert resolved_again == target
    assert len(download_calls) == 1


def test_separate_waveform_with_progress_overlap_add_and_cancellation(monkeypatch) -> None:
    # Ensure overlap-add and resampling work even in lean environments without torchaudio
    monkeypatch.setitem(sys.modules, "torchaudio", None)
    sr = 44100
    # 10 seconds -> spans multiple 8-second chunks with overlap=2 (hop=4s)
    t = torch.arange(sr * 10, dtype=torch.float32) / sr
    wave = torch.stack([0.4 * torch.sin(2 * np.pi * 440 * t), 0.3 * torch.sin(2 * np.pi * 440 * t)], dim=0)

    def fake_encoder(chunk: torch.Tensor) -> torch.Tensor:
        return torch.zeros(1, 1, 1)

    def fake_separator(padded: torch.Tensor, _features: torch.Tensor, _passes: int) -> torch.Tensor:
        # Split mixture into 4 equal shares -> overlap-add sum must exactly reconstruct `wave`
        quarter = padded / 4.0
        return quarter.unsqueeze(1).expand(-1, 4, -1, -1)

    progress_ticks: list[tuple[int, int]] = []
    out = _separate_waveform_with_progress(
        torch_module=torch,
        encoder=fake_encoder,
        separators={("drums", "bass", "other", "vocals"): fake_separator},
        extend_edges=True,
        waveform=wave,
        sample_rate=sr,
        device=torch.device("cpu"),
        on_chunk=lambda done, total, _eta: progress_ticks.append((done, total)),
    )

    assert set(out.keys()) == {"drums", "bass", "other", "vocals"}
    assert progress_ticks[0][0] == 0
    assert progress_ticks[-1][0] == progress_ticks[-1][1]
    assert progress_ticks[-1][1] >= 3
    reconstructed = sum(out.values())
    assert torch.allclose(reconstructed, wave, atol=1e-4)

    # Also verify non-44.1kHz resampling fallback when torchaudio is absent
    resampled_48k = sf_hybrid._resample_if_needed(
        torch.zeros(2, 4800, dtype=torch.float32),
        48000,
        44100,
        torch.device("cpu"),
        torch,
    )
    assert resampled_48k.shape == (2, 4410)

    # Verify cancellation raises mid-chunk
    cancel_event = threading.Event()
    cancel_event.set()
    with job_cancellation_scope("cancel-job", cancel_event), pytest.raises(JobCancelledError):
        _separate_waveform_with_progress(
            torch_module=torch,
            encoder=fake_encoder,
            separators={("drums", "bass", "other", "vocals"): fake_separator},
            extend_edges=True,
            waveform=wave,
            sample_rate=sr,
            device=torch.device("cpu"),
            on_chunk=lambda _d, _t, _e: None,
        )


def test_ensemble_dispatches_stem_fission_hybrid_and_attaches_lead_rhythm(
    tmp_path: Path, monkeypatch
) -> None:
    source_wav = _write_stereo_sine(tmp_path / "normalized.wav", 440.0)
    monkeypatch.setattr(ensemble_mod, "supports_stem_fission", lambda: True)

    def fake_stem_fission_stage(
        source_wav: Path,
        output_dir: Path,
        models_cache_dir: Path,
        *,
        stage_status: JobStatus,
        stage_message: str,
        progress_start: int,
        progress_end: int,
        on_progress,
    ) -> dict[str, Path]:
        output_dir.mkdir(parents=True, exist_ok=True)
        on_progress(stage_status, progress_end, stage_message, ProgressDetail(stage_progress=100))
        return {
            name: _write_stereo_sine(output_dir / f"{name}.wav", 220.0 + idx * 110.0)
            for idx, name in enumerate(("vocals", "drums", "bass", "other"))
        }

    def fake_audio_separator(self, input_path: Path, output_dir: Path, **kwargs) -> dict[str, Path]:
        assert input_path.name == "other.wav"
        assert kwargs["model_filename"] == "htdemucs_6s.yaml"
        output_dir.mkdir(parents=True, exist_ok=True)
        return {
            name: _write_stereo_sine(output_dir / f"other_({name}).wav", 440.0 + idx * 100.0)
            for idx, name in enumerate(("vocals", "drums", "bass", "guitar", "piano", "other"))
        }

    monkeypatch.setattr(ensemble_mod, "run_stem_fission_stage", fake_stem_fission_stage)
    monkeypatch.setattr(OpenSourceEnsembleSeparator, "_run_audio_separator", fake_audio_separator)

    separator = OpenSourceEnsembleSeparator(
        models_cache_dir=tmp_path / "cache",
        mdx_vocal_model_name="mdx.onnx",
        roformer_model_name="roformer.ckpt",
        demucs_model_name="htdemucs_6s.yaml",
    )
    events: list[tuple[JobStatus, int]] = []
    stems = separator.separate(
        SeparationRequest(
            job_id="sf-job",
            normalized_wav_path=str(source_wav),
            output_dir=str(tmp_path / "out"),
            mode=SeparationMode.STEM_FISSION,
            split_guitar=True,
        ),
        lambda status, pct, _msg, _detail=None: events.append((status, pct)),
    )

    assert set(stems.keys()) == {
        "vocals",
        "drums",
        "bass",
        "guitar",
        "piano",
        "other",
        "lead_guitar",
        "rhythm_guitar",
    }
    assert any(status is JobStatus.SEPARATING_VOCALS for status, _ in events)
    assert any(status is JobStatus.SEPARATING_INSTRUMENTS for status, _ in events)
    assert any(status is JobStatus.SPLITTING_GUITAR for status, _ in events)


def test_ensemble_stem_fission_fallbacks_when_unsupported(tmp_path: Path, monkeypatch) -> None:
    source_wav = _write_stereo_sine(tmp_path / "normalized.wav", 440.0)
    models_called: list[str] = []

    def fake_audio_separator(self, input_path: Path, output_dir: Path, **kwargs) -> dict[str, Path]:
        model = kwargs["model_filename"]
        models_called.append(model)
        output_dir.mkdir(parents=True, exist_ok=True)
        if model == "mdx.onnx":
            return {
                "vocals": _write_stereo_sine(output_dir / "v.wav", 300.0),
                "instrumental": _write_stereo_sine(output_dir / "i.wav", 400.0),
            }
        return {
            name: _write_stereo_sine(output_dir / f"({name}).wav", 440.0)
            for name in ("vocals", "drums", "bass", "guitar", "piano", "other")
        }

    monkeypatch.setattr(OpenSourceEnsembleSeparator, "_run_audio_separator", fake_audio_separator)
    separator = OpenSourceEnsembleSeparator(
        models_cache_dir=tmp_path / "cache",
        mdx_vocal_model_name="mdx.onnx",
        roformer_model_name="roformer.ckpt",
        demucs_model_name="htdemucs_6s.yaml",
    )

    # Fallback 1: unsupported Stem Fission, supported BS-RoFormer 6-stem -> BS-Roformer-SW
    monkeypatch.setattr(ensemble_mod, "supports_stem_fission", lambda: False)
    monkeypatch.setattr(ensemble_mod, "supports_roformer_six_stem", lambda: True)
    stems_sw = separator.separate(
        SeparationRequest(
            job_id="fb-sw",
            normalized_wav_path=str(source_wav),
            output_dir=str(tmp_path / "out_sw"),
            mode=SeparationMode.STEM_FISSION,
            split_guitar=False,
        ),
        lambda *_args, **_kwargs: None,
    )
    assert models_called == [app_config.BS_ROFORMER_SIX_STEM_MODEL]
    assert set(stems_sw.keys()) == {"vocals", "drums", "bass", "guitar", "piano", "other"}

    # Fallback 2: unsupported Stem Fission & unsupported BS-RoFormer 6-stem (Intel Mac) -> MDX + HT-Demucs
    models_called.clear()
    monkeypatch.setattr(ensemble_mod, "supports_roformer_six_stem", lambda: False)
    stems_mdx = separator.separate(
        SeparationRequest(
            job_id="fb-mdx",
            normalized_wav_path=str(source_wav),
            output_dir=str(tmp_path / "out_mdx"),
            mode=SeparationMode.STEM_FISSION,
            split_guitar=False,
        ),
        lambda *_args, **_kwargs: None,
    )
    assert models_called == ["mdx.onnx", "htdemucs_6s.yaml"]
    assert set(stems_mdx.keys()) == {"vocals", "drums", "bass", "guitar", "piano", "other"}


def test_health_and_jobs_api_support_stem_fission(tmp_path: Path) -> None:
    settings = app_config.AppSettings(
        storage_dir=tmp_path / "storage",
        models_cache_dir=tmp_path / "cache",
        database_path=tmp_path / "storage" / "jobs.sqlite3",
    )
    app = create_app(settings=settings, beat_tracker=DspFallbackTracker())
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert isinstance(health.json()["stem_fission_supported"], bool)
        assert SeparationMode.STEM_FISSION.uses_demucs_instruments is False
