"""Streaming MRT3 accompaniment session logic with injectable MLX backend."""

from __future__ import annotations

import dataclasses
import time
from typing import Any, Callable, Protocol

import numpy as np

SAMPLE_RATE = 48_000
FRAME_SAMPLES = 1920  # 40 ms @ 48 kHz (25 Hz SpectroStream frame rate)
CHANNELS = 2
FRAME_BYTES = FRAME_SAMPLES * CHANNELS * 4  # float32 stereo interleaved

VALID_ROLES: tuple[str, ...] = (
    "bass",
    "drums",
    "other",
    "bass+drums",
    "bass+other",
    "drums+other",
    "bass+drums+other",
)

DEFAULT_PROMPT = "warm jazz trio, upright bass, brushed drums"
DEFAULT_ROLE = "bass+drums"


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, float(value)))


@dataclasses.dataclass(frozen=True)
class JamConfig:
    """Validated MRT3 inference conditioning and sampling configuration."""

    prompt: str = DEFAULT_PROMPT
    role: str | None = DEFAULT_ROLE
    temperature: float = 1.0
    top_k: int = 30
    cfg_musiccoca: float = 1.4
    cfg_audio: float = 0.6
    cfg_role: float = 3.6

    @classmethod
    def from_patch(cls, current: JamConfig, patch: dict[str, Any]) -> JamConfig:
        """Return a new validated config by merging `patch` into `current`."""
        prompt = current.prompt
        if "prompt" in patch and isinstance(patch["prompt"], str):
            trimmed = patch["prompt"].strip()
            prompt = trimmed[:240]

        role = current.role
        if "role" in patch:
            raw_role = patch["role"]
            if raw_role is None or raw_role == "":
                role = None
            elif isinstance(raw_role, str) and raw_role in VALID_ROLES:
                role = raw_role
            else:
                raise ValueError(f"Unsupported MRT3 accompaniment role: {raw_role!r}")

        return cls(
            prompt=prompt,
            role=role,
            temperature=_clamp(patch.get("temperature", current.temperature), 0.1, 2.0),
            top_k=int(_clamp(patch.get("topK", current.top_k), 1, 256)),
            cfg_musiccoca=_clamp(patch.get("cfgMusiccoca", current.cfg_musiccoca), -1.0, 4.0),
            cfg_audio=_clamp(patch.get("cfgAudio", current.cfg_audio), 0.0, 2.0),
            cfg_role=_clamp(patch.get("cfgRole", current.cfg_role), -1.0, 4.0),
        )


@dataclasses.dataclass(frozen=True)
class FrameResult:
    """Output of a single 40 ms streaming accompaniment inference step."""

    pcm_bytes: bytes
    step_ms: float
    rtf: float
    frames_generated: int


class Mrt3Backend(Protocol):
    """Minimal contract implemented by RealMrt3Backend and unit-test fakes."""

    def embed_style(self, prompt: str) -> Any:
        """Embed a text prompt into a MusicCoCa style vector or token array."""

    def generate_frame(
        self,
        samples: np.ndarray,
        config: JamConfig,
        style: Any,
        state: Any,
    ) -> tuple[np.ndarray, Any]:
        """Generate one 40 ms stereo float32 frame `(1920, 2)` and next state."""


class RealMrt3Backend:
    """Production MLX backend backed by Google Magenta RealTime 3 (`mrt3_base`)."""

    def __init__(
        self,
        on_status: Callable[[str, str], None] | None = None,
    ) -> None:
        if on_status:
            on_status("loading_model", "Loading Magenta RealTime 3 (mrt3_base) into Apple Silicon memory…")
        from magenta_rt import MagentaRTA2AMlxfn, audio  # type: ignore[import-not-found]

        self._audio_mod = audio
        if on_status:
            on_status("warming_up", "Compiling and warming up MLX Metal kernels…")
        self._mrt = MagentaRTA2AMlxfn(
            size="mrt3_base",
            temperature=1.0,
            top_k=30,
            cfg_scales={"musiccoca": 1.4, "audio": 0.6, "role": 3.6},
        )

    def embed_style(self, prompt: str) -> Any:
        return self._mrt.embed_style(prompt, use_mapper=True)

    def generate_frame(
        self,
        samples: np.ndarray,
        config: JamConfig,
        style: Any,
        state: Any,
    ) -> tuple[np.ndarray, Any]:
        waveform = self._audio_mod.Waveform(samples, SAMPLE_RATE)
        out_wav, next_state = self._mrt.generate(
            waveform,
            style=style,
            role=config.role,
            cfg_scales={
                "musiccoca": config.cfg_musiccoca,
                "audio": config.cfg_audio,
                "role": config.cfg_role,
            },
            temperature=config.temperature,
            top_k=config.top_k,
            state=state,
        )
        if getattr(out_wav, "num_samples", 0) == 0:
            return np.zeros((FRAME_SAMPLES, CHANNELS), dtype=np.float32), next_state
        arr = np.asarray(out_wav.samples, dtype=np.float32)
        return normalize_stereo_frame(arr), next_state


def normalize_stereo_frame(samples: np.ndarray) -> np.ndarray:
    """Ensure `samples` is contiguous float32 with exact shape `(FRAME_SAMPLES, 2)`."""
    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim == 1:
        arr = np.column_stack((arr, arr))
    elif arr.shape[1] == 1:
        arr = np.concatenate((arr, arr), axis=1)
    elif arr.shape[1] > CHANNELS:
        arr = arr[:, :CHANNELS]

    if arr.shape[0] < FRAME_SAMPLES:
        pad = np.zeros((FRAME_SAMPLES - arr.shape[0], CHANNELS), dtype=np.float32)
        arr = np.concatenate((arr, pad), axis=0)
    elif arr.shape[0] > FRAME_SAMPLES:
        arr = arr[:FRAME_SAMPLES]

    return np.ascontiguousarray(np.clip(arr, -1.0, 1.0), dtype="<f4")


class JamInferenceSession:
    """Stateful streaming jam coordinator holding style cache and MRT3 stream state."""

    def __init__(self, backend: Mrt3Backend) -> None:
        self._backend = backend
        self._config = JamConfig()
        self._style_cache: dict[str, Any] = {}
        self._active_style: Any = None
        self._state: Any = None
        self._frames_generated = 0
        self._ensure_style_embedded()

    @property
    def config(self) -> JamConfig:
        return self._config

    @property
    def frames_generated(self) -> int:
        return self._frames_generated

    def apply_config(self, patch: dict[str, Any]) -> JamConfig:
        """Apply a live configuration update, re-embedding style only when prompt changes."""
        prev_prompt = self._config.prompt
        self._config = JamConfig.from_patch(self._config, patch)
        if patch.get("resetState"):
            self.reset()
        if self._config.prompt != prev_prompt or self._active_style is None:
            self._ensure_style_embedded()
        return self._config

    def reset(self) -> None:
        """Clear MRT3 temporal stream state while keeping the model and style cache warm."""
        self._state = None
        self._frames_generated = 0

    def process_pcm_frame(self, pcm_bytes: bytes) -> FrameResult:
        """Run one 40 ms audio-to-audio inference step on little-endian float32 stereo PCM."""
        if len(pcm_bytes) != FRAME_BYTES:
            raise ValueError(f"Expected {FRAME_BYTES} PCM bytes, got {len(pcm_bytes)}")
        samples = np.frombuffer(pcm_bytes, dtype="<f4").reshape((FRAME_SAMPLES, CHANNELS)).copy()
        np.clip(samples, -1.0, 1.0, out=samples)

        started = time.perf_counter()
        out_samples, self._state = self._backend.generate_frame(
            samples, self._config, self._active_style, self._state
        )
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        self._frames_generated += 1

        normalized = normalize_stereo_frame(out_samples)
        frame_budget_ms = (FRAME_SAMPLES / SAMPLE_RATE) * 1000.0
        return FrameResult(
            pcm_bytes=normalized.tobytes(),
            step_ms=elapsed_ms,
            rtf=elapsed_ms / frame_budget_ms,
            frames_generated=self._frames_generated,
        )

    def _ensure_style_embedded(self) -> None:
        prompt = self._config.prompt
        if not prompt:
            self._active_style = None
            return
        if prompt not in self._style_cache:
            if len(self._style_cache) >= 32:
                self._style_cache.clear()
            self._style_cache[prompt] = self._backend.embed_style(prompt)
        self._active_style = self._style_cache[prompt]
