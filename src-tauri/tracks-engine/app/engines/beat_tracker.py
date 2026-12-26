"""Neural (Beat This!) and lightweight DSP fallback beat & downbeat tracking engines."""

from __future__ import annotations

import importlib.util
import logging
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Protocol

import numpy as np
import soundfile as sf
from scipy import signal as sp_signal

from app.engines.beat_postprocess import build_beat_map
from app.engines.download_verify import compute_file_sha256, verify_file_sha256
from app.engines.torch_runtime import load_torch
from app.errors import BeatAnalysisError
from app.models import BeatMap

logger = logging.getLogger(__name__)

BEAT_THIS_CHECKPOINT_BASE_URL = "https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp"
BEAT_THIS_CHECKPOINT_SHA256: dict[str, str] = {
    "final0": "8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331",
}
DSP_HOP_LENGTH = 512
DSP_N_FFT = 2048


class BeatTracker(Protocol):
    """Interface for engines that detect beats, downbeats, and tempo maps from audio."""

    @property
    def engine_name(self) -> str: ...

    @property
    def model_name(self) -> str: ...

    def analyze(self, audio_path: Path) -> BeatMap:
        """Analyze an audio file and return a structured variable-tempo BeatMap."""
        ...


class BeatThisTracker:
    """State-of-the-art neural beat/downbeat tracker powered by CPJKU Beat This! (final0)."""

    def __init__(self, models_cache_dir: Path, model_name: str = "final0") -> None:
        self._models_cache_dir = models_cache_dir
        self._model_name = model_name
        self._lock = threading.Lock()
        self._runner: object | None = None
        self._active_device: str | None = None

    @property
    def engine_name(self) -> str:
        return "beat_this"

    @property
    def model_name(self) -> str:
        return self._model_name

    def analyze(self, audio_path: Path) -> BeatMap:
        """Run Beat This! neural inference on a WAV file and return its BeatMap."""
        waveform, sample_rate = _read_mono_audio(audio_path)
        duration_seconds = len(waveform) / float(sample_rate)
        if duration_seconds < 0.5:
            return build_beat_map((), (), duration_seconds, self.engine_name, self._model_name, _utc_now())

        beats, downbeats = self._run_inference(waveform, sample_rate)
        return build_beat_map(
            beat_times=beats.tolist(),
            downbeat_times=downbeats.tolist(),
            duration_seconds=duration_seconds,
            engine=self.engine_name,
            model=self._model_name,
            analyzed_at=_utc_now(),
        )

    def _run_inference(self, waveform: np.ndarray, sample_rate: int) -> tuple[np.ndarray, np.ndarray]:
        with self._lock:
            try:
                runner = self._ensure_runner(prefer_accelerator=True)
                return runner(waveform, sample_rate)  # type: ignore[operator]
            except Exception as exc:
                if self._active_device and self._active_device != "cpu":
                    logger.warning(
                        "Beat This! inference on %s failed (%s); retrying on CPU.",
                        self._active_device,
                        exc,
                    )
                    self._runner = None
                    runner = self._ensure_runner(prefer_accelerator=False)
                    return runner(waveform, sample_rate)  # type: ignore[operator]
                raise BeatAnalysisError(f"Beat This! analysis failed: {exc}") from exc

    def _ensure_runner(self, *, prefer_accelerator: bool) -> object:
        if self._runner is not None:
            return self._runner

        torch = load_torch()
        from beat_this.inference import Audio2Beats  # type: ignore[import-not-found]

        device = _select_torch_device(torch) if prefer_accelerator else "cpu"
        checkpoint_path = self._resolve_checkpoint_file(torch)
        logger.info("Loading Beat This! checkpoint '%s' on device=%s", checkpoint_path.name, device)
        self._runner = Audio2Beats(
            checkpoint_path=str(checkpoint_path),
            device=device,
            dbn=False,
        )
        self._active_device = device
        return self._runner

    def _resolve_checkpoint_file(self, torch_module: object) -> Path:
        expected_sha256 = BEAT_THIS_CHECKPOINT_SHA256.get(self._model_name)
        if expected_sha256 is None:
            raise BeatAnalysisError(
                f"Unsupported Beat This! checkpoint without pinned SHA-256: {self._model_name}"
            )

        cache_dir = self._models_cache_dir / "beat_this"
        cache_dir.mkdir(parents=True, exist_ok=True)
        local_ckpt = cache_dir / f"beat_this-{self._model_name}.ckpt"
        if local_ckpt.is_file() and local_ckpt.stat().st_size > 1_000_000:
            actual_sha = compute_file_sha256(local_ckpt)
            if actual_sha == expected_sha256:
                return local_ckpt
            logger.warning(
                "Cached Beat This! checkpoint %s failed SHA-256 check (got %s); re-downloading.",
                local_ckpt.name,
                actual_sha,
            )
            local_ckpt.unlink(missing_ok=True)

        url = f"{BEAT_THIS_CHECKPOINT_BASE_URL}/{self._model_name}.ckpt"
        tmp_path = cache_dir / f".beat_this-{self._model_name}.{os.getpid()}.ckpt.tmp"
        logger.info("Downloading Beat This! weights (%s) to %s", self._model_name, local_ckpt)
        try:
            torch_module.hub.download_url_to_file(url, str(tmp_path), progress=False)  # type: ignore[attr-defined]
            verify_file_sha256(
                tmp_path,
                expected_sha256,
                label=f"Beat This! checkpoint ({self._model_name})",
            )
            tmp_path.replace(local_ckpt)
            return local_ckpt
        except ValueError as exc:
            tmp_path.unlink(missing_ok=True)
            raise BeatAnalysisError(str(exc)) from exc
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise


class DspFallbackTracker:
    """Zero-extra-dependency scipy spectral-flux beat tracker used when beat_this is unavailable."""

    @property
    def engine_name(self) -> str:
        return "dsp_fallback"

    @property
    def model_name(self) -> str:
        return "spectral_flux_dp"

    def analyze(self, audio_path: Path) -> BeatMap:
        """Estimate beats from spectral flux onset strength using dynamic programming."""
        waveform, sample_rate = _read_mono_audio(audio_path)
        duration_seconds = len(waveform) / float(sample_rate)
        if duration_seconds < 1.0:
            return build_beat_map((), (), duration_seconds, self.engine_name, self.model_name, _utc_now())

        onset_env, fps = _compute_onset_envelope(waveform, sample_rate)
        period_frames = _estimate_beat_period_frames(onset_env, fps)
        beat_frames = _track_beats_dp(onset_env, period_frames)
        beat_times = [frame / fps for frame in beat_frames]
        downbeat_times = beat_times[::4]

        return build_beat_map(
            beat_times=beat_times,
            downbeat_times=downbeat_times,
            duration_seconds=duration_seconds,
            engine=self.engine_name,
            model=self.model_name,
            analyzed_at=_utc_now(),
        )


def is_beat_this_installed() -> bool:
    """Return True when beat_this and its PyTorch dependencies are importable."""
    return importlib.util.find_spec("beat_this") is not None


def create_beat_tracker(models_cache_dir: Path, model_name: str = "final0") -> BeatTracker:
    """Instantiate BeatThisTracker when installed, otherwise return DspFallbackTracker."""
    if is_beat_this_installed():
        return BeatThisTracker(models_cache_dir=models_cache_dir, model_name=model_name)
    logger.warning("beat_this is not installed; falling back to scipy DSP beat tracker.")
    return DspFallbackTracker()


def _select_torch_device(torch_module: object) -> str:
    backends = getattr(torch_module, "backends", None)
    mps = getattr(backends, "mps", None)
    if mps is not None and mps.is_available():
        return "mps"
    cuda = getattr(torch_module, "cuda", None)
    if cuda is not None and cuda.is_available():
        return "cuda"
    return "cpu"


def _read_mono_audio(audio_path: Path) -> tuple[np.ndarray, int]:
    if not audio_path.is_file():
        raise BeatAnalysisError(f"Audio file for beat analysis was not found: {audio_path}")
    data, sample_rate = sf.read(str(audio_path), dtype="float32", always_2d=False)
    mono = data.mean(axis=1) if data.ndim == 2 else data
    return np.asarray(mono, dtype=np.float32), int(sample_rate)


def _compute_onset_envelope(waveform: np.ndarray, sample_rate: int) -> tuple[np.ndarray, float]:
    _, _, stft = sp_signal.stft(
        waveform,
        fs=sample_rate,
        nperseg=DSP_N_FFT,
        noverlap=DSP_N_FFT - DSP_HOP_LENGTH,
    )
    mag = np.log1p(10.0 * np.abs(stft))
    flux = np.maximum(0.0, np.diff(mag, axis=1)).mean(axis=0)
    peak = float(np.max(flux)) if len(flux) > 0 else 0.0
    normalized = flux / peak if peak > 1e-8 else flux
    fps = sample_rate / float(DSP_HOP_LENGTH)
    return normalized.astype(np.float64), fps


def _estimate_beat_period_frames(onset_env: np.ndarray, fps: float) -> float:
    centered = onset_env - float(np.mean(onset_env))
    autocorr = sp_signal.correlate(centered, centered, mode="full")[len(centered) - 1 :]
    min_lag = max(1, int(round(fps * 60.0 / 180.0)))
    max_lag = min(len(autocorr) - 1, int(round(fps * 60.0 / 60.0)))
    if max_lag <= min_lag:
        return fps * 0.5
    lags = np.arange(min_lag, max_lag + 1)
    prior = np.exp(-0.5 * ((np.log2((60.0 * fps / lags) / 120.0)) / 0.8) ** 2)
    best_idx = int(np.argmax(autocorr[min_lag : max_lag + 1] * prior))
    return float(lags[best_idx])


def _track_beats_dp(onset_env: np.ndarray, period: float) -> list[int]:
    n_frames = len(onset_env)
    if n_frames < 4:
        return []
    scores = np.zeros(n_frames, dtype=np.float64)
    backlinks = np.full(n_frames, -1, dtype=np.int32)
    min_step = max(1, int(round(period * 0.5)))
    max_step = max(min_step + 1, int(round(period * 1.8)))
    tightness = 4.0

    for t in range(n_frames):
        best_score = onset_env[t]
        best_prev = -1
        start = max(0, t - max_step)
        end = max(0, t - min_step + 1)
        if end > start:
            lags = np.arange(t - start, t - end, -1, dtype=np.float64)
            penalties = -tightness * (np.log(lags / period) ** 2)
            candidates = scores[start:end] + penalties
            rel = int(np.argmax(candidates))
            if onset_env[t] + candidates[rel] > best_score:
                best_score = float(onset_env[t] + candidates[rel])
                best_prev = start + rel
        scores[t] = best_score
        backlinks[t] = best_prev

    tail_start = max(0, n_frames - int(round(period * 2)))
    idx = tail_start + int(np.argmax(scores[tail_start:]))
    frames: list[int] = []
    while idx >= 0:
        frames.append(idx)
        idx = int(backlinks[idx])
    frames.reverse()
    return frames


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()
