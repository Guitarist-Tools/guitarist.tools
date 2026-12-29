"""Stem Fission v1-Small + masked HT-Demucs 6-stem hybrid separation stage helpers."""

from __future__ import annotations

import gc
import logging
import time
from pathlib import Path
from types import ModuleType
from typing import Callable

import numpy as np
import soundfile as sf
from scipy.signal import istft, stft

from app.engines.base import ProgressCallback, ProgressDetail
from app.engines.download_verify import compute_file_sha256, download_file_verified
from app.engines.progress_capture import (
    check_job_cancelled,
    format_eta_short,
    interpolate_progress,
    torch_cancellation_guard,
)
from app.engines.torch_runtime import load_torch
from app.errors import JobCancelledError, SeparationError
from app.models import JobStatus

logger = logging.getLogger(__name__)

STEM_FISSION_MODEL_NAME = "v1-Small"
STEM_FISSION_MODEL_LABEL = "Stem Fission v1-Small"
STEM_FISSION_HF_REVISION = "ae009a93ae9a4eeecc05568b55ce9f13056ca335"
STEM_FISSION_WEIGHTS_BASE_URL = (
    f"https://huggingface.co/facebook/stem-fission/resolve/{STEM_FISSION_HF_REVISION}"
)
STEM_FISSION_WEIGHT_SHA256: dict[str, str] = {
    "stem-fission-v1-Small-encoder-da2aaa09.pt": (
        "da2aaa09c546e89a4cb7329797e0dc8c7430befb42652e62fe184f6b71b3ceee"
    ),
    "stem-fission-v1-Small-separator-967e9642.pt": (
        "967e9642af28005e741453542be00846cccb0dbd58bff67c0164514f60ebcef3"
    ),
}
STEM_FISSION_DOWNLOAD_TIMEOUT_SEC = 120.0
STEM_FISSION_OVERLAP = 2
STEM_FISSION_PASSES = 1
MASK_STFT_NPERSEG = 2048
MASK_STFT_NOVERLAP = 1536
MASK_EPSILON = 1e-12


def resolve_stem_fission_device_and_dtype(torch_module: ModuleType) -> tuple[object, object]:
    """Select the fastest numerically validated accelerator device and dtype."""
    cuda = getattr(torch_module, "cuda", None)
    if cuda is not None and bool(cuda.is_available()):
        bf16_check = getattr(cuda, "is_bf16_supported", None)
        use_bf16 = callable(bf16_check) and bool(bf16_check())
        return (
            torch_module.device("cuda"),
            torch_module.bfloat16 if use_bf16 else torch_module.float16,
        )

    backends = getattr(torch_module, "backends", None)
    mps = getattr(backends, "mps", None) if backends is not None else None
    if mps is not None and bool(mps.is_available()):
        # Apple Silicon M1/M2/M3/M4: float16 is ~39% faster and ~19 dB closer to fp32 than bf16.
        return torch_module.device("mps"), torch_module.float16

    return torch_module.device("cpu"), torch_module.float32


def ensure_verified_stem_fission_checkpoint(
    weights_filename: str,
    models_cache_dir: Path,
    *,
    on_download_bytes: Callable[[int, int | None], None] | None = None,
) -> Path:
    """Return verified local checkpoint path, re-downloading atomically if missing or corrupt."""
    expected_sha256 = STEM_FISSION_WEIGHT_SHA256.get(weights_filename)
    if expected_sha256 is None:
        raise SeparationError(f"No pinned SHA-256 digest configured for '{weights_filename}'.")

    target = models_cache_dir / "stem_fission" / weights_filename
    if target.is_file():
        actual_sha = compute_file_sha256(target)
        if actual_sha == expected_sha256:
            return target
        logger.warning(
            "Cached Stem Fission checkpoint %s failed SHA-256 verification (got %s); re-downloading.",
            target.name,
            actual_sha,
        )
        target.unlink(missing_ok=True)

    url = f"{STEM_FISSION_WEIGHTS_BASE_URL}/{weights_filename}"
    return download_file_verified(
        url,
        target,
        expected_sha256,
        timeout_sec=STEM_FISSION_DOWNLOAD_TIMEOUT_SEC,
        label=f"{STEM_FISSION_MODEL_LABEL} ({weights_filename})",
        on_progress=on_download_bytes,
    )


def run_stem_fission_stage(
    source_wav: Path,
    output_dir: Path,
    models_cache_dir: Path,
    *,
    stage_status: JobStatus,
    stage_message: str,
    progress_start: int,
    progress_end: int,
    on_progress: ProgressCallback,
) -> dict[str, Path]:
    """Run Stem Fission v1-Small 4-stem separation with verified weights and live progress."""
    output_dir.mkdir(parents=True, exist_ok=True)
    check_job_cancelled()

    encoder = None
    separators = None
    waveform = None
    stems = None
    try:
        torch_module = load_torch()
        device, dtype = resolve_stem_fission_device_and_dtype(torch_module)
        encoder, separators, spec = _load_stem_fission_models(
            torch_module=torch_module,
            models_cache_dir=models_cache_dir,
            device=device,
            dtype=dtype,
            stage_status=stage_status,
            stage_message=stage_message,
            progress_start=progress_start,
            on_progress=on_progress,
        )
        waveform_np, sample_rate = sf.read(source_wav, dtype="float32", always_2d=True)
        waveform = torch_module.from_numpy(np.ascontiguousarray(waveform_np.T))

        on_progress(
            stage_status,
            progress_start + 1,
            stage_message,
            ProgressDetail(
                stage_progress=2,
                stage_detail=f"{STEM_FISSION_MODEL_LABEL} loaded - starting chunked inference...",
            ),
        )
        with torch_cancellation_guard():
            stems = _separate_waveform_with_progress(
                torch_module=torch_module,
                encoder=encoder,
                separators=separators,
                extend_edges=spec.extend_edges,
                waveform=waveform,
                sample_rate=sample_rate,
                device=device,
                on_chunk=lambda done, total, eta: _emit_chunk_progress(
                    completed=done,
                    total=total,
                    eta_seconds=eta,
                    stage_status=stage_status,
                    stage_message=stage_message,
                    progress_start=progress_start,
                    progress_end=progress_end,
                    on_progress=on_progress,
                ),
            )
        written = _write_stem_wavs(stems, sample_rate, output_dir)
    except JobCancelledError:
        raise
    except Exception as exc:
        logger.exception("Stem Fission separation failed")
        raise SeparationError(f"{STEM_FISSION_MODEL_LABEL} failed: {exc}") from exc
    finally:
        encoder = None
        separators = None
        waveform = None
        stems = None
        gc.collect()
        _release_accelerator_cache()

    on_progress(
        stage_status,
        progress_end,
        stage_message,
        ProgressDetail(stage_progress=100, stage_detail=f"{STEM_FISSION_MODEL_LABEL} complete"),
    )
    return written


def apply_ratio_mask_split(
    source_other_wav: Path,
    demucs_guitar_wav: Path,
    demucs_piano_wav: Path,
    demucs_other_wav: Path,
    output_dir: Path,
) -> dict[str, Path]:
    """Partition Stem Fission's `other` stem into guitar/piano/other via energy-preserving masks."""
    output_dir.mkdir(parents=True, exist_ok=True)
    src, sr = sf.read(source_other_wav, dtype="float32", always_2d=True)
    d_guitar, _ = sf.read(demucs_guitar_wav, dtype="float32", always_2d=True)
    d_piano, _ = sf.read(demucs_piano_wav, dtype="float32", always_2d=True)
    d_other, _ = sf.read(demucs_other_wav, dtype="float32", always_2d=True)

    guitar, piano, other = compute_ratio_masked_stems(src, d_guitar, d_piano, d_other, sr)
    outputs = {
        "guitar": output_dir / "guitar.wav",
        "piano": output_dir / "piano.wav",
        "other": output_dir / "other.wav",
    }
    sf.write(outputs["guitar"], guitar, sr, subtype="FLOAT")
    sf.write(outputs["piano"], piano, sr, subtype="FLOAT")
    sf.write(outputs["other"], other, sr, subtype="FLOAT")
    return outputs


def compute_ratio_masked_stems(
    source_other: np.ndarray,
    demucs_guitar: np.ndarray,
    demucs_piano: np.ndarray,
    demucs_other: np.ndarray,
    sample_rate: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Pure STFT power-ratio masking returning `(guitar, piano, other)` summing to `source_other`."""
    num_samples = min(
        source_other.shape[0],
        demucs_guitar.shape[0],
        demucs_piano.shape[0],
        demucs_other.shape[0],
    )
    channels = source_other.shape[1]
    if num_samples == 0:
        empty = np.zeros((0, channels), dtype=np.float32)
        return empty, empty.copy(), empty.copy()

    pad_len = max(0, MASK_STFT_NPERSEG - num_samples)
    src = _pad_audio(source_other[:num_samples], pad_len)
    dg = _pad_audio(demucs_guitar[:num_samples], pad_len)
    dp = _pad_audio(demucs_piano[:num_samples], pad_len)
    do = _pad_audio(demucs_other[:num_samples], pad_len)

    guitar = np.zeros((num_samples, channels), dtype=np.float32)
    piano = np.zeros((num_samples, channels), dtype=np.float32)
    other = np.zeros((num_samples, channels), dtype=np.float32)

    for ch in range(channels):
        _, _, z_src = stft(src[:, ch], fs=sample_rate, nperseg=MASK_STFT_NPERSEG, noverlap=MASK_STFT_NOVERLAP)
        p_g = _stft_power(dg[:, ch], sample_rate)
        p_p = _stft_power(dp[:, ch], sample_rate)
        p_o = _stft_power(do[:, ch], sample_rate)
        denom = p_g + p_p + p_o + MASK_EPSILON

        # Assign any unallocated residual (bins where p_g=p_p=p_o=0) to `other` so M_g + M_p + M_o == 1.
        m_g = p_g / denom
        m_p = p_p / denom
        m_o = np.clip(1.0 - m_g - m_p, 0.0, 1.0)

        guitar[:, ch] = _istft_channel(z_src * m_g, sample_rate, num_samples)
        piano[:, ch] = _istft_channel(z_src * m_p, sample_rate, num_samples)
        other[:, ch] = _istft_channel(z_src * m_o, sample_rate, num_samples)

    return guitar, piano, other


def _pad_audio(audio: np.ndarray, pad_len: int) -> np.ndarray:
    if pad_len <= 0:
        return audio
    return np.pad(audio, ((0, pad_len), (0, 0)), mode="constant")


def _stft_power(channel: np.ndarray, sample_rate: int) -> np.ndarray:
    _, _, spec = stft(channel, fs=sample_rate, nperseg=MASK_STFT_NPERSEG, noverlap=MASK_STFT_NOVERLAP)
    return (np.abs(spec) ** 2).astype(np.float32)


def _istft_channel(spec: np.ndarray, sample_rate: int, num_samples: int) -> np.ndarray:
    _, reconstructed = istft(spec, fs=sample_rate, nperseg=MASK_STFT_NPERSEG, noverlap=MASK_STFT_NOVERLAP)
    return reconstructed[:num_samples].astype(np.float32)


def _load_verified_module(
    torch_module: ModuleType,
    module_cls,
    config,
    checkpoint_path: Path,
    *,
    device: object,
    dtype: object,
):
    state = torch_module.load(checkpoint_path, map_location="cpu", weights_only=True)
    with torch_module.device("meta"):
        model = module_cls(config)
    model.load_state_dict(
        {name: tensor.to(device, dtype) for name, tensor in state.items()},
        assign=True,
    )
    return model.eval().requires_grad_(False)


def _load_stem_fission_models(
    *,
    torch_module: ModuleType,
    models_cache_dir: Path,
    device: object,
    dtype: object,
    stage_status: JobStatus,
    stage_message: str,
    progress_start: int,
    on_progress: ProgressCallback,
):
    from app.engines.stem_fission import AudioEncoder, MODELS, Separator

    spec = MODELS[STEM_FISSION_MODEL_NAME]
    on_progress(
        stage_status,
        progress_start,
        stage_message,
        ProgressDetail(
            stage_progress=0,
            stage_detail=f"Verifying {STEM_FISSION_MODEL_LABEL} weights...",
        ),
    )

    def _make_download_reporter() -> Callable[[int, int | None], None]:
        started = time.monotonic()
        last_emitted_mb = -1

        def _report(downloaded: int, total: int | None) -> None:
            nonlocal last_emitted_mb
            check_job_cancelled()
            done_mb = downloaded // (1024 * 1024)
            if done_mb == last_emitted_mb and (total is None or downloaded < total):
                return
            last_emitted_mb = done_mb
            total_mb = max(1, (total or downloaded) // (1024 * 1024))
            pct = min(100, int(round((downloaded / total) * 100))) if total else 0
            elapsed = max(0.05, time.monotonic() - started)
            rate = downloaded / elapsed
            eta = (total - downloaded) / rate if total and rate > 0 else None
            eta_text = format_eta_short(eta)
            eta_suffix = f" · ~{eta_text} left" if eta_text else ""
            on_progress(
                stage_status,
                progress_start,
                stage_message,
                ProgressDetail(
                    stage_progress=pct,
                    stage_detail=f"Downloading {STEM_FISSION_MODEL_LABEL} ({done_mb} / {total_mb} MB){eta_suffix}",
                    stage_eta_seconds=eta,
                    stage_items_completed=done_mb,
                    stage_items_total=total_mb,
                    stage_unit="MB",
                ),
            )

        return _report

    enc_path = ensure_verified_stem_fission_checkpoint(
        spec.encoder_weights,
        models_cache_dir,
        on_download_bytes=_make_download_reporter(),
    )
    check_job_cancelled()
    encoder = _load_verified_module(
        torch_module, AudioEncoder, spec.encoder, enc_path, device=device, dtype=dtype
    )

    separators = {}
    for names, weights in spec.separator_weights.items():
        sep_path = ensure_verified_stem_fission_checkpoint(
            weights,
            models_cache_dir,
            on_download_bytes=_make_download_reporter(),
        )
        check_job_cancelled()
        separators[names] = _load_verified_module(
            torch_module, Separator, spec.separator, sep_path, device=device, dtype=dtype
        )
    return encoder, separators, spec


def _separate_waveform_with_progress(
    *,
    torch_module: ModuleType,
    encoder,
    separators: dict[tuple[str, ...], object],
    extend_edges: bool,
    waveform,
    sample_rate: int,
    device: object,
    on_chunk: Callable[[int, int, float | None], None],
) -> dict[str, object]:
    import torch.nn.functional as F
    from app.engines.stem_fission.separator import CHANNELS, SAMPLE_RATE

    chunk_length = 8 * SAMPLE_RATE
    waveform = waveform.to("cpu", torch_module.float32).expand(CHANNELS, -1)
    mixture = _resample_if_needed(waveform, sample_rate, SAMPLE_RATE, device, torch_module)

    samples = mixture.shape[-1]
    hop = chunk_length // STEM_FISSION_OVERLAP
    margin = chunk_length - hop
    padding = margin if extend_edges and samples > 2 * margin else 0
    starts = list(range(0, padding + samples, hop))
    padded = F.pad(mixture, (padding, padding), mode="reflect")

    names = [stem for stems in separators for stem in stems]
    total_acc = torch_module.zeros(len(names), *padded.shape)
    weight_acc = torch_module.zeros(padded.shape[-1])
    total_chunks = max(1, len(starts))
    started_at = time.monotonic()

    on_chunk(0, total_chunks, None)
    with torch_module.inference_mode():
        for idx, start in enumerate(starts, start=1):
            check_job_cancelled()
            end = min(start + chunk_length, padded.shape[-1])
            window = _chunk_window(torch_module, end - start, chunk_length, device, start == 0, end == padded.shape[-1])
            chunk = padded[:, start:end].to(device)
            est = _separate_single_chunk(encoder, separators, chunk, chunk_length, extend_edges, F, torch_module)
            total_acc[..., start:end] += (window * est).cpu()
            weight_acc[start:end] += window.cpu()

            elapsed = max(0.001, time.monotonic() - started_at)
            remaining = total_chunks - idx
            eta = (elapsed / idx) * remaining if remaining > 0 else 0.0
            on_chunk(idx, total_chunks, eta)

    separated = (total_acc / weight_acc)[..., padding : padding + samples]
    result: dict[str, object] = {}
    for name, est in zip(names, separated):
        resampled = _resample_if_needed(est, SAMPLE_RATE, sample_rate, device, torch_module)
        result[name] = F.pad(resampled, (0, waveform.shape[1] - resampled.shape[1]))
    return result


def _separate_single_chunk(encoder, separators, chunk, chunk_length: int, extend_edges: bool, F, torch_module):
    samples = chunk.shape[-1]
    batch_chunk = chunk.unsqueeze(0)
    features = encoder(batch_chunk)
    pad_mode = "reflect" if extend_edges and samples > chunk_length // 2 else "constant"
    padded = F.pad(batch_chunk, (0, chunk_length - samples), mode=pad_mode)
    estimates = [sep(padded, features, STEM_FISSION_PASSES) for sep in separators.values()]
    return torch_module.cat(estimates, dim=1)[0, ..., :samples]


def _chunk_window(torch_module, length: int, chunk_length: int, device, is_first: bool, is_last: bool):
    fade = chunk_length // 10
    window = torch_module.ones(length, device=device)
    if not is_first:
        window[:fade] = torch_module.linspace(0, 1, fade, device=device)[:length]
    if not is_last:
        window[length - fade :] = torch_module.linspace(1, 0, fade, device=device)
    return window


def _resample_if_needed(waveform, source_rate: int, target_rate: int, device, torch_module):
    if source_rate == target_rate:
        return waveform
    try:
        import torchaudio
    except ImportError:
        import librosa

        resampled = librosa.resample(
            waveform.detach().float().cpu().numpy(),
            orig_sr=source_rate,
            target_sr=target_rate,
            axis=-1,
        )
        return torch_module.from_numpy(np.ascontiguousarray(resampled, dtype=np.float32))
    return torchaudio.functional.resample(
        waveform.to(device),
        source_rate,
        target_rate,
        lowpass_filter_width=64,
        rolloff=0.95,
        resampling_method="sinc_interp_kaiser",
        beta=14.77,
    ).cpu()


def _write_stem_wavs(stems: dict[str, object], sample_rate: int, output_dir: Path) -> dict[str, Path]:
    written: dict[str, Path] = {}
    for stem_id, tensor in stems.items():
        path = output_dir / f"{stem_id}.wav"
        data = tensor.detach().float().cpu().numpy().T
        sf.write(path, data, sample_rate, subtype="FLOAT")
        written[stem_id] = path
    return written


def _emit_chunk_progress(
    *,
    completed: int,
    total: int,
    eta_seconds: float | None,
    stage_status: JobStatus,
    stage_message: str,
    progress_start: int,
    progress_end: int,
    on_progress: ProgressCallback,
) -> None:
    percent = int(round((completed / max(1, total)) * 100))
    overall = interpolate_progress(progress_start, progress_end, percent)
    eta_text = format_eta_short(eta_seconds)
    eta_suffix = f" · ~{eta_text} left" if eta_text else ""
    if completed == 0:
        detail = f"Running {STEM_FISSION_MODEL_LABEL} - chunk 1 of {total} in progress..."
    elif completed >= total:
        detail = f"Finished {total} / {total} chunks - assembling stems..."
    else:
        detail = f"Processed {completed} / {total} chunks ({percent}%){eta_suffix}"

    on_progress(
        stage_status,
        overall,
        stage_message,
        ProgressDetail(
            stage_progress=percent,
            stage_detail=detail,
            stage_eta_seconds=eta_seconds,
            stage_items_completed=completed,
            stage_items_total=total,
            stage_unit="chunks",
        ),
    )


def _release_accelerator_cache() -> None:
    from app.engines.torch_runtime import get_loaded_torch

    loaded = get_loaded_torch()
    if loaded is None:
        return
    try:
        mps = getattr(loaded, "mps", None)
        if mps is not None and hasattr(mps, "empty_cache"):
            mps.empty_cache()
        cuda = getattr(loaded, "cuda", None)
        if cuda is not None and bool(cuda.is_available()):
            cuda.empty_cache()
        xpu = getattr(loaded, "xpu", None)
        if xpu is not None and bool(xpu.is_available()) and hasattr(xpu, "empty_cache"):
            xpu.empty_cache()
    except Exception:
        logger.debug("Ignoring accelerator cache release error", exc_info=True)
