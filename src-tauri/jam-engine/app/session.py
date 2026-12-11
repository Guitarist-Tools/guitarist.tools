"""Streaming MRT3 accompaniment session logic with injectable MLX backend."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import dataclasses
import logging
import threading
import time
from typing import Any, Callable, Protocol

import numpy as np

LOGGER = logging.getLogger("jam.session")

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
ROLE_TO_INDEX: dict[str, int] = {name: idx for idx, name in enumerate(VALID_ROLES)}

DEFAULT_PROMPT = "warm jazz trio, upright bass, brushed drums"
DEFAULT_ROLE = "bass+drums"
DEFAULT_MLXFN_NAME = "mrt3_base"
VALID_MLXFN_NAMES: tuple[str, ...] = (
    "mrt3_base",
    "mrt3_q8_cb8",
    "mrt3_q6_g64",
    "mrt3_mixed_d8_b5",
    "mrt3_base_q4_g64",
)
STYLE_RVQ_LEVELS = 6
AUDIO_RVQ_LEVELS = 8
STYLE_NUM_TOKENS = 12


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


@dataclasses.dataclass
class _FastStreamState:
    model_state: list[Any]
    encoder_state: list[Any]


class RealMrt3Backend:
    """Compiled, GPU-chained MLX backend for Google Magenta RealTime 3 (`mrt3_base`)."""

    def __init__(
        self,
        on_status: Callable[[str, str], None] | None = None,
        mlxfn_name: str = DEFAULT_MLXFN_NAME,
    ) -> None:
        if mlxfn_name not in VALID_MLXFN_NAMES:
            raise ValueError(
                f"Unsupported Magenta MRT3 model '{mlxfn_name}'. Expected one of {VALID_MLXFN_NAMES}."
            )
        self._mlxfn_name = mlxfn_name
        if on_status:
            on_status(
                "loading_model",
                f"Loading Magenta RealTime 3 ({mlxfn_name}) into Apple Silicon memory…",
            )
        import mlx.core as mx  # type: ignore[import-not-found]
        from magenta_rt import MagentaRTA2AMlxfn, audio  # type: ignore[import-not-found]
        from magenta_rt.mlx.spectrostream import encode as ss_encode  # type: ignore[import-not-found]

        self._mx = mx
        self._audio_mod = audio

        # Keep MLX weights pinned in Metal wired memory so macOS never pages them mid-jam.
        try:
            wired_limit = mx.device_info().get("max_recommended_working_set_size")
            if wired_limit:
                mx.set_wired_limit(int(wired_limit))
        except Exception as exc:  # noqa: BLE001
            LOGGER.debug("Skipping MLX wired limit tuning: %s", exc)

        if on_status:
            on_status("warming_up", "Compiling and warming up MLX Metal kernels…")
        self._mrt = MagentaRTA2AMlxfn(
            size="mrt3_base",
            mlxfn_name=mlxfn_name,
            temperature=1.0,
            top_k=30,
            cfg_scales={"musiccoca": 1.4, "audio": 0.6, "role": 3.6},
        )
        enc_fn, enc_initial_state = ss_encode.load_step_encoder()
        self._enc_initial_state = enc_initial_state

        # Materialize encoder weights once uncompiled before wrapping in mx.compile so
        # compiled traces reuse weights instead of cloning them (mirrors HelloA2aProcessor).
        silence = np.zeros((1, FRAME_SAMPLES, CHANNELS), dtype=np.float32)
        warm_enc = enc_fn([mx.array(silence, dtype=mx.float32)] + list(enc_initial_state))
        mx.eval(warm_enc)

        self._compiled_enc = mx.compile(enc_fn)
        self._compiled_fn = mx.compile(self._mrt._fn)
        self._use_fast_gpu_path = self._can_use_fast_gpu_path()
        self._token_offset = mx.array(self._mrt._TOKEN_OFFSET, dtype=mx.int32)
        self._dad_alpha = mx.array([self._mrt.dad_alpha], dtype=mx.float32)
        self._forced_tokens = mx.full((1, self._mrt._rvq_depth), -1, dtype=mx.int32)
        self._masked_style = mx.full((STYLE_NUM_TOKENS,), -1, dtype=mx.int32)
        self._has_dad_alpha = (
            self._mrt.metadata.get("signature_has_dad_alpha", "false").lower() == "true"
        )

        if self._use_fast_gpu_path:
            self._warmup_fast_path()

    def _can_use_fast_gpu_path(self) -> bool:
        meta = getattr(self._mrt, "metadata", {}) or {}
        try:
            num_scales = int(meta.get("signature_num_float_scales", "0"))
            num_neg = int(meta.get("signature_num_negative_inputs", "0"))
        except ValueError:
            return False
        return num_scales == 3 and num_neg == 0

    def _warmup_fast_path(self) -> None:
        """Warm both compiled encoder and Depthformer on live shapes before audio starts."""
        mx = self._mx
        dummy = np.zeros((FRAME_SAMPLES, CHANNELS), dtype=np.float32)
        state: Any = None
        cfg = JamConfig()
        for _ in range(4):
            _, state = self._generate_fast_gpu(dummy, cfg, self._masked_style, state)
        if isinstance(state, _FastStreamState):
            mx.eval(state.model_state, state.encoder_state)

    def embed_style(self, prompt: str) -> Any:
        embedding = self._mrt.embed_style(prompt, use_mapper=True)
        if not self._use_fast_gpu_path:
            return embedding
        tokens = self._mrt._style_tokens(embedding, STYLE_RVQ_LEVELS)
        return self._mx.array(tokens, dtype=self._mx.int32)

    def generate_frame(
        self,
        samples: np.ndarray,
        config: JamConfig,
        style: Any,
        state: Any,
    ) -> tuple[np.ndarray, Any]:
        if self._use_fast_gpu_path:
            return self._generate_fast_gpu(samples, config, style, state)
        return self._generate_fallback(samples, config, style, state)

    def _generate_fast_gpu(
        self,
        samples: np.ndarray,
        config: JamConfig,
        style: Any,
        state: Any,
    ) -> tuple[np.ndarray, _FastStreamState]:
        """Single-sync GPU-chained step: encode -> Depthformer -> float32 stereo PCM."""
        mx = self._mx
        if not isinstance(state, _FastStreamState):
            state = _FastStreamState(
                model_state=list(self._mrt._initial_state),
                encoder_state=list(self._enc_initial_state),
            )

        enc_in = mx.array(samples[np.newaxis], dtype=mx.float32)
        enc_out = self._compiled_enc([enc_in] + state.encoder_state)
        next_enc_state = list(enc_out[1:])
        audio_tokens = enc_out[0][0, 0, :AUDIO_RVQ_LEVELS].astype(mx.int32)

        style_tokens = style if style is not None else self._masked_style
        role_idx = ROLE_TO_INDEX[config.role] if config.role is not None else -1
        role_token = mx.array([role_idx], dtype=mx.int32)
        cond = (
            mx.concatenate([style_tokens, audio_tokens, role_token]) + self._token_offset
        ).reshape(1, 1, -1)

        args: list[Any] = [
            cond,
            mx.array([config.temperature], dtype=mx.float32),
            mx.array([config.top_k], dtype=mx.int32),
        ]
        if self._has_dad_alpha:
            args.append(self._dad_alpha)
        args.extend(
            [
                mx.array([config.cfg_musiccoca], dtype=mx.float32),
                mx.array([config.cfg_audio], dtype=mx.float32),
                mx.array([config.cfg_role], dtype=mx.float32),
                self._forced_tokens,
            ]
        )

        outputs = self._compiled_fn(args + state.model_state)
        audio_f32 = mx.clip(outputs[0][0].T.astype(mx.float32) * (1.0 / 32768.0), -1.0, 1.0)
        next_model_state = list(outputs[self._mrt._num_extra_outputs :])

        mx.eval(audio_f32)
        mx.async_eval(next_model_state, next_enc_state)
        pcm = np.asarray(audio_f32, dtype="<f4")
        return pcm, _FastStreamState(model_state=next_model_state, encoder_state=next_enc_state)

    def _generate_fallback(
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

    def __init__(self, backend: Mrt3Backend, async_style_embed: bool = True) -> None:
        self._backend = backend
        self._async_style_embed = async_style_embed
        self._config = JamConfig()
        self._style_lock = threading.Lock()
        self._embed_call_lock = threading.Lock()
        self._style_cache: dict[str, Any] = {}
        self._active_style: Any = None
        self._style_generation = 0
        self._embed_executor = (
            ThreadPoolExecutor(max_workers=1, thread_name_prefix="jam-style")
            if async_style_embed
            else None
        )
        self._state: Any = None
        self._frames_generated = 0
        # Embed initial default prompt synchronously before audio streaming begins.
        self._embed_sync(self._config.prompt)

    @property
    def config(self) -> JamConfig:
        return self._config

    @property
    def frames_generated(self) -> int:
        return self._frames_generated

    def close(self) -> None:
        """Release background style-embedding worker cleanly."""
        if self._embed_executor is not None:
            self._embed_executor.shutdown(wait=False, cancel_futures=True)

    def apply_config(self, patch: dict[str, Any]) -> JamConfig:
        """Apply a live config update, embedding uncached prompts off the audio loop."""
        prev_prompt = self._config.prompt
        self._config = JamConfig.from_patch(self._config, patch)
        reset_requested = bool(patch.get("resetState"))
        if reset_requested:
            self.reset()
        if self._config.prompt != prev_prompt or self._current_style() is None:
            if reset_requested:
                # Session-start handshake runs before live audio starts: ensure frame 0
                # conditions on the requested prompt rather than DEFAULT_PROMPT.
                self._embed_sync(self._config.prompt)
            else:
                self._schedule_style_embed(self._config.prompt)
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
        style = self._current_style()

        started = time.perf_counter()
        out_samples, self._state = self._backend.generate_frame(
            samples, self._config, style, self._state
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

    def _current_style(self) -> Any:
        with self._style_lock:
            return self._active_style

    def _embed_sync(self, prompt: str) -> None:
        if not prompt:
            with self._style_lock:
                self._style_generation += 1
                self._active_style = None
            return
        with self._style_lock:
            self._style_generation += 1
            generation = self._style_generation
            if prompt in self._style_cache:
                self._active_style = self._style_cache[prompt]
                return
        with self._embed_call_lock:
            embedded = self._backend.embed_style(prompt)
        with self._style_lock:
            if len(self._style_cache) >= 32:
                self._style_cache.clear()
            self._style_cache[prompt] = embedded
            if generation == self._style_generation:
                self._active_style = embedded

    def _schedule_style_embed(self, prompt: str) -> None:
        if not prompt:
            with self._style_lock:
                self._style_generation += 1
                self._active_style = None
            return

        with self._style_lock:
            self._style_generation += 1
            generation = self._style_generation
            if prompt in self._style_cache:
                self._active_style = self._style_cache[prompt]
                return

        if self._embed_executor is None:
            self._embed_and_commit(prompt, generation)
            return
        self._embed_executor.submit(self._embed_and_commit, prompt, generation)

    def _embed_and_commit(self, prompt: str, generation: int) -> None:
        try:
            with self._embed_call_lock:
                embedded = self._backend.embed_style(prompt)
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Background style embedding failed for %r: %s", prompt, exc)
            return
        with self._style_lock:
            if len(self._style_cache) >= 32:
                self._style_cache.clear()
            self._style_cache[prompt] = embedded
            if generation == self._style_generation:
                self._active_style = embedded
