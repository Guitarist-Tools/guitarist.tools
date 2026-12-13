"""Conservative post-separation detector for suspected bass/guitar register crossover.

Flags two high-confidence acoustic patterns without modifying stem audio:
1. Sustained sub-guitar fundamental energy (38-78 Hz, below standard E2 = 82.4 Hz)
   landing prominently inside the guitar stem.
2. Abrupt bass dropouts inside an active bass passage that coincide with narrow-band
   low-mid melodic energy (110-420 Hz) appearing in the guitar stem.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import stft

from app.models import CrossoverSegment, SeparationDiagnostics

STFT_NPERSEG = 4096
STFT_NOVERLAP = 2048
EPSILON = 1e-10
MIN_TRACK_SECONDS = 1.5

SUB_BASS_LOW_HZ = 38.0
SUB_BASS_HIGH_HZ = 78.0
LOW_MID_LOW_HZ = 110.0
LOW_MID_HIGH_HZ = 420.0
BROAD_LOW_HZ = 38.0
BROAD_HIGH_HZ = 4000.0

MIN_ACTIVE_GUITAR_RMS = 0.015
MIN_ACTIVE_BASS_RMS = 0.02
SUB_ENERGY_RATIO_THRESHOLD = 0.30
SUB_DOMINANCE_VS_BASS_RATIO = 0.65
MIN_SUB_SEGMENT_SECONDS = 1.0

BASS_DROPOUT_RATIO = 0.18
BASS_CONTEXT_WINDOW_SECONDS = 3.0
MIN_BASS_ACTIVE_FRACTION = 0.08
HANDOFF_LOW_MID_RATIO_THRESHOLD = 0.55
HANDOFF_TONAL_CONCENTRATION_THRESHOLD = 0.55
MIN_HANDOFF_SEGMENT_SECONDS = 0.75

MERGE_GAP_SECONDS = 1.5
MAX_REPORTED_SEGMENTS = 3


def analyze_bass_guitar_crossover_wavs(
    bass_wav_path: Path, guitar_wav_path: Path
) -> SeparationDiagnostics:
    """Load raw bass and guitar WAV files and return conservative crossover diagnostics."""
    bass_audio, bass_sr = sf.read(bass_wav_path, dtype="float32", always_2d=True)
    guitar_audio, guitar_sr = sf.read(guitar_wav_path, dtype="float32", always_2d=True)
    if bass_sr != guitar_sr:
        return SeparationDiagnostics()
    return detect_bass_guitar_crossover(bass_audio, guitar_audio, bass_sr)


def detect_bass_guitar_crossover(
    bass_audio: np.ndarray, guitar_audio: np.ndarray, sample_rate: int
) -> SeparationDiagnostics:
    """Detect time spans where bass and guitar stems exhibit likely register crossover."""
    bass_mono = _to_mono(bass_audio)
    guitar_mono = _to_mono(guitar_audio)
    num_samples = min(bass_mono.shape[0], guitar_mono.shape[0])
    if (
        sample_rate <= 0
        or num_samples < STFT_NPERSEG
        or num_samples < int(sample_rate * MIN_TRACK_SECONDS)
    ):
        return SeparationDiagnostics()

    bass_mono = bass_mono[:num_samples]
    guitar_mono = guitar_mono[:num_samples]
    freqs, times, bass_pow = _compute_power_spectrogram(bass_mono, sample_rate)
    _, _, guitar_pow = _compute_power_spectrogram(guitar_mono, sample_rate)
    if times.size < 4:
        return SeparationDiagnostics()

    hop_seconds = float(times[1] - times[0])
    sub_mask = _detect_sub_guitar_frames(freqs, bass_pow, guitar_pow)
    handoff_mask = _detect_bass_handoff_frames(freqs, bass_pow, guitar_pow, hop_seconds)

    sub_spans = _extract_contiguous_spans(sub_mask, times, hop_seconds, MIN_SUB_SEGMENT_SECONDS)
    handoff_spans = _extract_contiguous_spans(
        handoff_mask, times, hop_seconds, MIN_HANDOFF_SEGMENT_SECONDS
    )
    merged = _merge_and_cap_spans([*sub_spans, *handoff_spans], num_samples / sample_rate)
    return SeparationDiagnostics(
        bass_guitar_crossover_suspected=bool(merged),
        crossover_segments=tuple(merged),
    )


def _to_mono(audio: np.ndarray) -> np.ndarray:
    if audio.ndim == 1:
        return audio.astype(np.float32, copy=False)
    return np.mean(audio, axis=1, dtype=np.float32)


def _compute_power_spectrogram(
    mono: np.ndarray, sample_rate: int
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    freqs, times, spec = stft(
        mono,
        fs=sample_rate,
        nperseg=STFT_NPERSEG,
        noverlap=STFT_NOVERLAP,
    )
    power = (np.abs(spec) ** 2).astype(np.float32)
    return freqs, times, power


def _band_energy(freqs: np.ndarray, power: np.ndarray, low_hz: float, high_hz: float) -> np.ndarray:
    band = (freqs >= low_hz) & (freqs <= high_hz)
    if not np.any(band):
        return np.zeros(power.shape[1], dtype=np.float32)
    return np.sum(power[band, :], axis=0, dtype=np.float32)


def _detect_sub_guitar_frames(
    freqs: np.ndarray, bass_pow: np.ndarray, guitar_pow: np.ndarray
) -> np.ndarray:
    guitar_broad = _band_energy(freqs, guitar_pow, BROAD_LOW_HZ, BROAD_HIGH_HZ)
    guitar_sub = _band_energy(freqs, guitar_pow, SUB_BASS_LOW_HZ, SUB_BASS_HIGH_HZ)
    bass_sub = _band_energy(freqs, bass_pow, SUB_BASS_LOW_HZ, SUB_BASS_HIGH_HZ)

    guitar_rms = np.sqrt(guitar_broad)
    sub_ratio = guitar_sub / (guitar_broad + EPSILON)
    sub_dominance = np.sqrt(guitar_sub) / (np.sqrt(bass_sub) + EPSILON)
    return (
        (guitar_rms >= MIN_ACTIVE_GUITAR_RMS)
        & (sub_ratio >= SUB_ENERGY_RATIO_THRESHOLD)
        & (sub_dominance >= SUB_DOMINANCE_VS_BASS_RATIO)
    )


def _detect_bass_handoff_frames(
    freqs: np.ndarray,
    bass_pow: np.ndarray,
    guitar_pow: np.ndarray,
    hop_seconds: float,
) -> np.ndarray:
    num_frames = bass_pow.shape[1]
    bass_rms = np.sqrt(_band_energy(freqs, bass_pow, SUB_BASS_LOW_HZ, 800.0))
    active_bass = bass_rms >= MIN_ACTIVE_BASS_RMS
    if float(np.mean(active_bass)) < MIN_BASS_ACTIVE_FRACTION:
        return np.zeros(num_frames, dtype=bool)

    bass_ref = float(np.percentile(bass_rms[active_bass], 75))
    dropout = bass_rms < (bass_ref * BASS_DROPOUT_RATIO)
    nearby_bass = _has_surrounding_activity(active_bass, hop_seconds)

    guitar_broad = _band_energy(freqs, guitar_pow, BROAD_LOW_HZ, BROAD_HIGH_HZ)
    guitar_rms = np.sqrt(guitar_broad)
    guitar_low_mid = _band_energy(freqs, guitar_pow, LOW_MID_LOW_HZ, LOW_MID_HIGH_HZ)
    low_mid_ratio = guitar_low_mid / (guitar_broad + EPSILON)
    tonal_concentration = _compute_band_concentration(
        freqs, guitar_pow, LOW_MID_LOW_HZ, LOW_MID_HIGH_HZ
    )

    return (
        dropout
        & nearby_bass
        & (guitar_rms >= MIN_ACTIVE_GUITAR_RMS)
        & (low_mid_ratio >= HANDOFF_LOW_MID_RATIO_THRESHOLD)
        & (tonal_concentration >= HANDOFF_TONAL_CONCENTRATION_THRESHOLD)
    )


def _has_surrounding_activity(active_mask: np.ndarray, hop_seconds: float) -> np.ndarray:
    radius = max(1, int(round(BASS_CONTEXT_WINDOW_SECONDS / max(hop_seconds, EPSILON))))
    active_int = active_mask.astype(np.int32)
    prefix = np.concatenate(([0], np.cumsum(active_int)))
    n = active_mask.size
    indices = np.arange(n)

    left_starts = np.maximum(0, indices - radius)
    right_ends = np.minimum(n, indices + radius + 1)
    has_before = (prefix[indices] - prefix[left_starts]) > 0
    has_after = (prefix[right_ends] - prefix[np.minimum(n, indices + 1)]) > 0
    return has_before | has_after


def _compute_band_concentration(
    freqs: np.ndarray, power: np.ndarray, low_hz: float, high_hz: float
) -> np.ndarray:
    band = (freqs >= low_hz) & (freqs <= high_hz)
    band_power = power[band, :]
    if band_power.shape[0] == 0:
        return np.zeros(power.shape[1], dtype=np.float32)

    top_k = max(1, int(np.ceil(band_power.shape[0] * 0.12)))
    sorted_power = np.sort(band_power, axis=0)
    top_energy = np.sum(sorted_power[-top_k:, :], axis=0, dtype=np.float32)
    total_energy = np.sum(band_power, axis=0, dtype=np.float32)
    return top_energy / (total_energy + EPSILON)


def _extract_contiguous_spans(
    mask: np.ndarray, times: np.ndarray, hop_seconds: float, min_seconds: float
) -> list[tuple[float, float]]:
    spans: list[tuple[float, float]] = []
    start_idx: int | None = None
    for idx, flagged in enumerate(mask):
        if flagged and start_idx is None:
            start_idx = idx
        elif not flagged and start_idx is not None:
            _append_if_long_enough(spans, times, start_idx, idx - 1, hop_seconds, min_seconds)
            start_idx = None
    if start_idx is not None:
        _append_if_long_enough(spans, times, start_idx, mask.size - 1, hop_seconds, min_seconds)
    return spans


def _append_if_long_enough(
    spans: list[tuple[float, float]],
    times: np.ndarray,
    start_idx: int,
    end_idx: int,
    hop_seconds: float,
    min_seconds: float,
) -> None:
    start_s = max(0.0, float(times[start_idx]) - 0.5 * hop_seconds)
    end_s = float(times[end_idx]) + 0.5 * hop_seconds
    if (end_s - start_s) >= min_seconds:
        spans.append((start_s, end_s))


def _merge_and_cap_spans(
    spans: list[tuple[float, float]], duration_seconds: float
) -> list[CrossoverSegment]:
    if not spans:
        return []
    ordered = sorted(spans, key=lambda pair: pair[0])
    merged: list[tuple[float, float]] = [ordered[0]]
    for start_s, end_s in ordered[1:]:
        prev_start, prev_end = merged[-1]
        if start_s <= prev_end + MERGE_GAP_SECONDS:
            merged[-1] = (prev_start, max(prev_end, end_s))
        else:
            merged.append((start_s, end_s))

    longest = sorted(merged, key=lambda pair: pair[1] - pair[0], reverse=True)[
        :MAX_REPORTED_SEGMENTS
    ]
    chronological = sorted(longest, key=lambda pair: pair[0])
    return [
        CrossoverSegment(
            start_seconds=round(max(0.0, start_s), 1),
            end_seconds=round(min(duration_seconds, end_s), 1),
        )
        for start_s, end_s in chronological
    ]
