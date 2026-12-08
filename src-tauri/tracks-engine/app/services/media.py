"""Self-contained audio probing, normalization, and mixing (native soundfile/scipy first, optional FFmpeg fallback)."""

from __future__ import annotations

import json
import math
import shutil
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

from app.errors import MediaProcessingError, UnsupportedMediaError
from app.models import MediaProbeResult, OutputFormat

FFPROBE_TIMEOUT_SECONDS = 30
FFMPEG_TIMEOUT_SECONDS = 600
CANONICAL_CHANNELS = "2"
MP3_BITRATE = "320k"


def validate_filename(filename: str, allowed_extensions: frozenset[str]) -> str:
    """Validate an uploaded filename and return its normalized lowercase extension."""
    if not filename or not filename.strip():
        raise UnsupportedMediaError("Uploaded file must have a valid filename.")

    extension = Path(filename).suffix.lower()
    if extension not in allowed_extensions:
        supported = ", ".join(sorted(allowed_extensions))
        raise UnsupportedMediaError(
            f"Unsupported file format '{extension or 'none'}'. Supported formats: {supported}."
        )
    return extension


def probe_media(input_path: Path) -> MediaProbeResult:
    """Inspect a media file via native libsndfile first, falling back to ffprobe for video/MP4 containers."""
    native_error: str | None = None
    try:
        info = sf.info(str(input_path))
        if info.frames > 0 and info.samplerate > 0 and info.channels > 0:
            return MediaProbeResult(
                duration_seconds=float(info.frames) / float(info.samplerate),
                sample_rate=int(info.samplerate),
                channels=int(info.channels),
                has_audio=True,
            )
        native_error = (
            f"empty audio stream (frames={info.frames}, samplerate={info.samplerate}, "
            f"channels={info.channels})"
        )
    except Exception as exc:
        native_error = str(exc) or exc.__class__.__name__

    command = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,sample_rate,channels:format=duration",
        "-of",
        "json",
        str(input_path),
    ]
    try:
        result = _run_subprocess(command, FFPROBE_TIMEOUT_SECONDS, "ffprobe failed to read file")
    except MediaProcessingError as exc:
        if native_error:
            raise MediaProcessingError(
                f"{exc} (native soundfile probe also failed: {native_error})"
            ) from exc
        raise
    payload = _parse_probe_json(result.stdout)
    audio_stream = _find_audio_stream(payload)

    if audio_stream is None:
        raise UnsupportedMediaError(
            "No audio track found in the uploaded file. Please upload a file containing audio."
        )

    duration = _parse_float(payload.get("format", {}).get("duration"), default=0.0)
    sample_rate = _parse_int(audio_stream.get("sample_rate"), default=0)
    channels = _parse_int(audio_stream.get("channels"), default=0)
    if sample_rate <= 0 or channels <= 0:
        suffix = f" (native soundfile probe also failed: {native_error})" if native_error else ""
        raise MediaProcessingError(
            f"ffprobe found an unreadable audio stream (sample_rate={sample_rate}, channels={channels}){suffix}"
        )
    return MediaProbeResult(
        duration_seconds=duration,
        sample_rate=sample_rate,
        channels=channels,
        has_audio=True,
    )


def _to_stereo_float32(audio: np.ndarray) -> np.ndarray:
    arr = np.asarray(audio, dtype=np.float32)
    if arr.ndim == 1:
        return np.stack([arr, arr], axis=1)
    if arr.shape[1] == 1:
        return np.repeat(arr, 2, axis=1)
    if arr.shape[1] > 2:
        return arr[:, :2]
    return arr


def _resample_stereo(audio: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    if src_sr == dst_sr or len(audio) == 0:
        return audio
    g = math.gcd(src_sr, dst_sr)
    return resample_poly(audio, dst_sr // g, src_sr // g, axis=0).astype(np.float32)


def extract_normalized_wav(
    input_path: Path, output_wav_path: Path, sample_rate: int = 44100
) -> Path:
    """Convert audio into canonical stereo 16-bit PCM WAV using native soundfile first, FFmpeg fallback."""
    output_wav_path.parent.mkdir(parents=True, exist_ok=True)
    native_error: str | None = None
    try:
        data, sr = sf.read(str(input_path), dtype="float32", always_2d=True)
        stereo = _resample_stereo(_to_stereo_float32(data), int(sr), sample_rate)
        sf.write(str(output_wav_path), np.clip(stereo, -1.0, 1.0), sample_rate, subtype="PCM_16")
        return output_wav_path
    except Exception as exc:
        native_error = str(exc) or exc.__class__.__name__

    command = [
        "ffmpeg",
        "-y",
        "-i",
        str(input_path),
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        str(sample_rate),
        "-ac",
        CANONICAL_CHANNELS,
        str(output_wav_path),
    ]
    try:
        _run_subprocess(command, FFMPEG_TIMEOUT_SECONDS, "FFmpeg failed to extract audio")
    except MediaProcessingError as exc:
        if native_error:
            raise MediaProcessingError(
                f"{exc} (native soundfile decode also failed: {native_error})"
            ) from exc
        raise
    return output_wav_path


def encode_stem_output(
    source_wav_path: Path, destination_path: Path, output_format: OutputFormat
) -> Path:
    """Convert or copy a separated WAV stem into the requested output format (WAV works with zero FFmpeg)."""
    destination_path.parent.mkdir(parents=True, exist_ok=True)
    if output_format is OutputFormat.WAV:
        try:
            info = sf.info(str(source_wav_path))
            if info.format == "WAV" and info.subtype == "PCM_16":
                shutil.copy2(source_wav_path, destination_path)
            else:
                data, sr = sf.read(str(source_wav_path), dtype="float32", always_2d=True)
                sf.write(str(destination_path), np.clip(data, -1.0, 1.0), sr, subtype="PCM_16")
            return destination_path
        except Exception:
            command = [
                "ffmpeg",
                "-y",
                "-i",
                str(source_wav_path),
                "-acodec",
                "pcm_s16le",
                str(destination_path),
            ]
            _run_subprocess(command, FFMPEG_TIMEOUT_SECONDS, "FFmpeg failed to encode WAV stem")
            return destination_path

    command = [
        "ffmpeg",
        "-y",
        "-i",
        str(source_wav_path),
        "-codec:a",
        "libmp3lame",
        "-b:a",
        MP3_BITRATE,
        str(destination_path),
    ]
    _run_subprocess(command, FFMPEG_TIMEOUT_SECONDS, "FFmpeg failed to encode MP3 stem")
    return destination_path


def mix_stems_to_wav(
    stem_paths: list[Path], output_wav_path: Path, sample_rate: int = 44100
) -> Path:
    """Sum multiple stem audio files into a single canonical WAV natively via soundfile/numpy (zero FFmpeg)."""
    if not stem_paths:
        raise MediaProcessingError("No stem audio files available to reconstruct a mix.")
    output_wav_path.parent.mkdir(parents=True, exist_ok=True)
    if len(stem_paths) == 1:
        return extract_normalized_wav(stem_paths[0], output_wav_path, sample_rate)

    try:
        arrays: list[np.ndarray] = []
        max_len = 0
        for path in stem_paths:
            data, sr = sf.read(str(path), dtype="float32", always_2d=True)
            stereo = _resample_stereo(_to_stereo_float32(data), int(sr), sample_rate)
            arrays.append(stereo)
            max_len = max(max_len, len(stereo))
        mix = np.zeros((max_len, 2), dtype=np.float32)
        for arr in arrays:
            mix[: len(arr)] += arr
        peak = float(np.max(np.abs(mix))) if max_len > 0 else 0.0
        if peak > 1.0:
            mix /= peak
        sf.write(str(output_wav_path), mix, sample_rate, subtype="PCM_16")
        return output_wav_path
    except Exception:
        pass

    command: list[str] = ["ffmpeg", "-y"]
    for path in stem_paths:
        command.extend(["-i", str(path)])
    command.extend(
        [
            "-filter_complex",
            f"amix=inputs={len(stem_paths)}:duration=longest:normalize=0",
            "-acodec",
            "pcm_s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            CANONICAL_CHANNELS,
            str(output_wav_path),
        ]
    )
    _run_subprocess(command, FFMPEG_TIMEOUT_SECONDS, "FFmpeg failed to mix stems")
    return output_wav_path


def _run_subprocess(
    command: list[str], timeout_seconds: int, error_prefix: str
) -> subprocess.CompletedProcess[str]:
    import sys

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
    try:
        completed = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=timeout_seconds,
            check=False,
            creationflags=creationflags,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaProcessingError(f"{error_prefix}: operation timed out.") from exc
    except OSError as exc:
        raise MediaProcessingError(f"{error_prefix}: {exc}") from exc

    if completed.returncode != 0:
        detail = completed.stderr.strip().splitlines()[-1] if completed.stderr.strip() else "unknown error"
        raise MediaProcessingError(f"{error_prefix}: {detail}")
    return completed


def _parse_probe_json(raw_stdout: str) -> dict:
    try:
        return json.loads(raw_stdout)
    except json.JSONDecodeError as exc:
        raise UnsupportedMediaError("Uploaded file is corrupted or unreadable.") from exc


def _find_audio_stream(payload: dict) -> dict | None:
    streams = payload.get("streams", [])
    return next((stream for stream in streams if stream.get("codec_type") == "audio"), None)


def _parse_float(value: object, default: float) -> float:
    try:
        return float(value) if value is not None else default
    except (TypeError, ValueError):
        return default


def _parse_int(value: object, default: int) -> int:
    try:
        return int(value) if value is not None else default
    except (TypeError, ValueError):
        return default
