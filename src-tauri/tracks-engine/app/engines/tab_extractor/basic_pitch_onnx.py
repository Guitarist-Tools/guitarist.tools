"""Pure ONNXRuntime runner for Spotify's Basic Pitch (ICASSP 2022) neural model."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
import onnxruntime as ort
import soundfile as sf

from app.engines.download_verify import compute_file_sha256, download_file_verified
from app.engines.tab_extractor.types import DetectedNote

logger = logging.getLogger(__name__)

BASIC_PITCH_SR = 22050
FFT_HOP = 256
AUDIO_N_SAMPLES = 43844
ANNOTATIONS_FPS = BASIC_PITCH_SR / FFT_HOP  # 86.1328125 Hz
OVERLAP_FRAMES = 30
OVERLAP_SAMPLES = OVERLAP_FRAMES * FFT_HOP
HALF_OVERLAP_FRAMES = OVERLAP_FRAMES // 2
MIDI_OFFSET = 21  # Bin 0 = A0 (MIDI 21), Bin 87 = C8 (MIDI 108)
CONTOUR_BINS_PER_SEMITONE = 3

NMP_ONNX_COMMIT = "dfb20ef559dff1792e11e022f3f0c7008c1dee6d"
NMP_ONNX_URL = (
    f"https://raw.githubusercontent.com/spotify/basic-pitch/{NMP_ONNX_COMMIT}/"
    "basic_pitch/saved_models/icassp_2022/nmp.onnx"
)
NMP_ONNX_SHA256 = "2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec"
NMP_ONNX_DOWNLOAD_TIMEOUT_SEC = 30.0


@dataclass(frozen=True)
class BasicPitchPosteriorgram:
    """Frame-aligned neural predictions over the full audio clip."""

    notes: np.ndarray      # shape (T, 88), float32 in [0, 1]
    onsets: np.ndarray     # shape (T, 88), float32 in [0, 1]
    contours: np.ndarray   # shape (T, 264), float32 in [0, 1]
    fps: float
    duration_sec: float


def ensure_basic_pitch_model(models_cache_dir: Path) -> Path:
    """Return cached nmp.onnx path, downloading and SHA-256 verifying it once if absent."""
    target = models_cache_dir / "basic_pitch" / "nmp.onnx"
    if target.is_file() and target.stat().st_size > 100_000:
        actual_sha = compute_file_sha256(target)
        if actual_sha == NMP_ONNX_SHA256:
            return target
        logger.warning(
            "Cached Basic Pitch model %s failed SHA-256 check (got %s); re-downloading.",
            target.name,
            actual_sha,
        )
        target.unlink(missing_ok=True)
    return download_file_verified(
        NMP_ONNX_URL,
        target,
        NMP_ONNX_SHA256,
        timeout_sec=NMP_ONNX_DOWNLOAD_TIMEOUT_SEC,
        label="Basic Pitch nmp.onnx",
    )


class BasicPitchOnnxEngine:
    """Thread-safe lightweight ONNX wrapper for Basic Pitch posteriorgram inference."""

    def __init__(self, model_path: Path) -> None:
        self._model_path = model_path
        self._session = ort.InferenceSession(
            str(model_path), providers=["CPUExecutionProvider"]
        )
        self._input_name = self._session.get_inputs()[0].name
        self._output_names = self._resolve_output_order()

    def _resolve_output_order(self) -> tuple[str, str, str]:
        """Identify (note, onset, contour) output names by tensor shape & known ICASSP mapping."""
        outputs = self._session.get_outputs()
        by_name = {o.name: o for o in outputs}
        if (
            "StatefulPartitionedCall:1" in by_name
            and "StatefulPartitionedCall:2" in by_name
            and "StatefulPartitionedCall:0" in by_name
        ):
            return (
                "StatefulPartitionedCall:1",  # note (B, 172, 88)
                "StatefulPartitionedCall:2",  # onset (B, 172, 88)
                "StatefulPartitionedCall:0",  # contour (B, 172, 264)
            )
        # Fallback by dimension if exported with different names
        mat_88 = [o.name for o in outputs if o.shape[-1] == 88]
        mat_264 = [o.name for o in outputs if o.shape[-1] == 264]
        if len(mat_88) != 2 or len(mat_264) != 1:
            raise RuntimeError(f"Unexpected Basic Pitch ONNX outputs: {[o.shape for o in outputs]}")
        return (mat_88[0], mat_88[1], mat_264[0])

    def predict_file(
        self,
        audio_path: Path,
        start_sec: float | None = None,
        end_sec: float | None = None,
    ) -> BasicPitchPosteriorgram:
        """Load audio file (optionally sliced) and compute full Basic Pitch posteriorgrams."""
        mono_22k, duration_sec = load_mono_22k(audio_path, start_sec=start_sec, end_sec=end_sec)
        return self.predict_array(mono_22k, duration_sec=duration_sec)

    def predict_array(
        self,
        mono_22k: np.ndarray,
        duration_sec: float | None = None,
    ) -> BasicPitchPosteriorgram:
        """Run windowed Basic Pitch inference on a 22,050 Hz mono float32 waveform."""
        n_samples = len(mono_22k)
        dur = duration_sec if duration_sec is not None else n_samples / BASIC_PITCH_SR
        if n_samples == 0:
            empty_88 = np.zeros((0, 88), dtype=np.float32)
            empty_264 = np.zeros((0, 264), dtype=np.float32)
            return BasicPitchPosteriorgram(empty_88, empty_88, empty_264, ANNOTATIONS_FPS, 0.0)

        padded = np.concatenate(
            [np.zeros(OVERLAP_SAMPLES // 2, dtype=np.float32), mono_22k.astype(np.float32)]
        )
        windows = _slice_overlapping_windows(padded)
        notes_raw, onsets_raw, contours_raw = self._run_batched(windows)

        target_frames = int(np.ceil(dur * ANNOTATIONS_FPS))
        return BasicPitchPosteriorgram(
            notes=_unwrap_windows(notes_raw, target_frames),
            onsets=_unwrap_windows(onsets_raw, target_frames),
            contours=_unwrap_windows(contours_raw, target_frames),
            fps=ANNOTATIONS_FPS,
            duration_sec=dur,
        )

    def _run_batched(
        self, windows: np.ndarray, batch_size: int = 32
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        notes_chunks: list[np.ndarray] = []
        onsets_chunks: list[np.ndarray] = []
        contours_chunks: list[np.ndarray] = []
        for start in range(0, len(windows), batch_size):
            batch = windows[start : start + batch_size, :, np.newaxis]
            note_out, onset_out, contour_out = self._session.run(
                list(self._output_names), {self._input_name: batch}
            )
            notes_chunks.append(note_out)
            onsets_chunks.append(onset_out)
            contours_chunks.append(contour_out)
        return (
            np.concatenate(notes_chunks, axis=0),
            np.concatenate(onsets_chunks, axis=0),
            np.concatenate(contours_chunks, axis=0),
        )


def load_mono_22k(
    audio_path: Path,
    start_sec: float | None = None,
    end_sec: float | None = None,
) -> tuple[np.ndarray, float]:
    """Load audio segment as peak-normalized 22,050 Hz mono float32."""
    info = sf.info(str(audio_path))
    sr = info.samplerate
    start_frame = int(max(0.0, start_sec or 0.0) * sr)
    stop_frame = int(min(info.duration, end_sec) * sr) if end_sec is not None else info.frames
    frames_to_read = max(0, stop_frame - start_frame)
    audio, _ = sf.read(
        str(audio_path), start=start_frame, frames=frames_to_read, dtype="float32"
    )
    mono = audio.mean(axis=1) if audio.ndim == 2 else audio
    duration_sec = len(mono) / sr
    if sr != BASIC_PITCH_SR and len(mono) > 0:
        mono = librosa.resample(mono, orig_sr=sr, target_sr=BASIC_PITCH_SR)
    return mono.astype(np.float32), duration_sec


def _slice_overlapping_windows(padded_audio: np.ndarray) -> np.ndarray:
    # Each model window emits 172 frames for 43,844 samples. Advance by exactly
    # the 142 retained frame hops or attacks drift ~0.3 s per minute against TAB.
    window_frames = (AUDIO_N_SAMPLES + FFT_HOP - 1) // FFT_HOP
    hop_samples = (window_frames - OVERLAP_FRAMES) * FFT_HOP
    windows: list[np.ndarray] = []
    for start in range(0, len(padded_audio), hop_samples):
        chunk = padded_audio[start : start + AUDIO_N_SAMPLES]
        if len(chunk) < AUDIO_N_SAMPLES:
            chunk = np.pad(chunk, (0, AUDIO_N_SAMPLES - len(chunk)))
        windows.append(chunk)
    return np.stack(windows, axis=0).astype(np.float32)


def _unwrap_windows(output: np.ndarray, target_frames: int) -> np.ndarray:
    """Trim half-overlap borders from each chunk and stitch into a continuous timeline."""
    trimmed = output[:, HALF_OVERLAP_FRAMES:-HALF_OVERLAP_FRAMES, :]
    flat = trimmed.reshape(-1, output.shape[-1])
    return flat[:target_frames].astype(np.float32)


def decode_standard_basic_pitch_notes(
    post: BasicPitchPosteriorgram,
    onset_threshold: float = 0.50,
    frame_threshold: float = 0.30,
    min_midi: int = 40,
    max_midi: int = 88,
    min_duration_sec: float = 0.058,
) -> tuple[DetectedNote, ...]:
    """Baseline H1 decoder: Spotify Basic Pitch onset-peak + frame-trace decoding."""
    n_frames = post.notes.shape[0]
    if n_frames < 3:
        return ()

    min_bin = max(0, min_midi - MIDI_OFFSET)
    max_bin = min(87, max_midi - MIDI_OFFSET)
    min_frames = max(2, int(round(min_duration_sec * post.fps)))
    remaining_energy = post.notes.copy()
    peaks = _find_onset_peaks(post.onsets, onset_threshold, min_bin, max_bin)

    events: list[DetectedNote] = []
    for frame_idx, pitch_bin in sorted(peaks, key=lambda p: p[0], reverse=True):
        if remaining_energy[frame_idx, pitch_bin] < frame_threshold:
            continue
        end_idx = _trace_note_end(remaining_energy[:, pitch_bin], frame_idx, frame_threshold)
        if end_idx - frame_idx < min_frames:
            continue
        conf = float(np.mean(remaining_energy[frame_idx:end_idx, pitch_bin]))
        remaining_energy[frame_idx:end_idx, pitch_bin] = 0.0
        events.append(
            DetectedNote(
                midi_note=pitch_bin + MIDI_OFFSET,
                start_sec=frame_idx / post.fps,
                end_sec=end_idx / post.fps,
                confidence=conf,
                bend_semitones=_estimate_note_bend(post.contours, frame_idx, end_idx, pitch_bin),
            )
        )

    events.sort(key=lambda e: (e.start_sec, e.midi_note))
    return tuple(events)


def _find_onset_peaks(
    onsets: np.ndarray, threshold: float, min_bin: int, max_bin: int
) -> list[tuple[int, int]]:
    sub = onsets[:, min_bin : max_bin + 1]
    is_peak = (
        (sub[1:-1] >= threshold)
        & (sub[1:-1] >= sub[:-2])
        & (sub[1:-1] >= sub[2:])
    )
    frames, rel_bins = np.where(is_peak)
    return [(int(f + 1), int(b + min_bin)) for f, b in zip(frames, rel_bins)]


def _trace_note_end(energy_col: np.ndarray, start_idx: int, frame_threshold: float) -> int:
    tol_frames = 4
    below = 0
    idx = start_idx + 1
    while idx < len(energy_col):
        if energy_col[idx] < frame_threshold:
            below += 1
            if below > tol_frames:
                return idx - below + 1
        else:
            below = 0
        idx += 1
    return idx


def _estimate_note_bend(
    contours: np.ndarray, start_idx: int, end_idx: int, pitch_bin: int
) -> float:
    """Estimate upward pitch bend excursion in semitones from the 3-bin/semitone contour."""
    center = pitch_bin * CONTOUR_BINS_PER_SEMITONE + 1
    lo = max(0, center - 1)
    hi = min(contours.shape[1], center + 8)  # up to +2.3 semitones
    patch = contours[start_idx:end_idx, lo:hi]
    if patch.size == 0 or patch.shape[0] < 4:
        return 0.0
    frame_peaks = np.argmax(patch, axis=1) + lo
    frame_max = np.max(patch, axis=1)
    valid = frame_peaks[frame_max > 0.25]
    if len(valid) < 3:
        return 0.0
    excursion = float(np.max(valid) - center) / CONTOUR_BINS_PER_SEMITONE
    return round(max(0.0, excursion), 2)
