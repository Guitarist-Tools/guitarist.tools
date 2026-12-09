"""Pure DSP refinement helpers for distorted-guitar neural posteriorgrams."""

from __future__ import annotations

import librosa
import numpy as np
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, sosfilt

from app.engines.tab_extractor.basic_pitch_onnx import (
    BASIC_PITCH_SR,
    FFT_HOP,
    MIDI_OFFSET,
)


def suppress_distortion_harmonics(
    notes: np.ndarray,
    onsets: np.ndarray,
    octave_strength: float = 0.65,
    twelfth_strength: float = 0.55,
) -> np.ndarray:
    """Attenuate phantom +12st (2nd), +19st (3rd), and +24st (4th) amp-distortion harmonics.

    High-gain amp clipping creates simultaneous onset spikes on upper harmonics at the
    exact attack frame of a fundamental. We therefore suppress harmonic bins whenever
    a stronger fundamental is active, while sparing genuine upper voices whose sustained
    salience exceeds or stands independently of the lower note.
    """
    cleaned = notes.copy()
    n_bins = cleaned.shape[1]
    harmonic_rules = (
        (12, octave_strength, 0.80),   # 2nd harmonic (+1 octave)
        (19, twelfth_strength, 0.90),  # 3rd harmonic (+1 octave + 5th)
        (24, octave_strength, 0.95),   # 4th harmonic (+2 octaves)
    )
    for pitch_bin in range(n_bins):
        fund = cleaned[:, pitch_bin]
        for offset, strength, max_ratio in harmonic_rules:
            h_bin = pitch_bin + offset
            if h_bin >= n_bins:
                continue
            harm = cleaned[:, h_bin]
            independent_attack = np.clip(onsets[:, h_bin] - onsets[:, pitch_bin], 0.0, 1.0)
            is_dominated = (harm < fund * max_ratio).astype(np.float32)
            effective_strength = (
                strength * np.maximum(0.45, is_dominated) * (1.0 - 0.65 * independent_attack)
            )
            cleaned[:, h_bin] = np.maximum(0.0, harm - fund * effective_strength)
    return cleaned


def apply_bass_root_fusion(
    guitar_notes: np.ndarray,
    bass_notes: np.ndarray,
    bass_active_mask: np.ndarray | None = None,
    boost: float = 0.45,
    min_midi: int = 40,
) -> np.ndarray:
    """Use isolated bass stem (E1..G2 & 2nd-harmonic E2..G3) to recover low guitar roots.

    Optionally gated by `bass_active_mask` so solo guitar intros (where bass has not
    entered yet and bass.wav contains only faint separation bleed) remain untouched.
    """
    n_frames = min(guitar_notes.shape[0], bass_notes.shape[0])
    fused = guitar_notes.copy()
    if n_frames == 0 or boost <= 0.0:
        return fused

    gate = (
        bass_active_mask[:n_frames].astype(np.float32)
        if bass_active_mask is not None
        else np.ones(n_frames, dtype=np.float32)
    )
    lo_bin = max(12, min_midi - MIDI_OFFSET)
    hi_bin = min(87 - 12, 55 - MIDI_OFFSET)  # E2 (40) .. G3 (55)
    for g_bin in range(lo_bin, hi_bin + 1):
        b_bin = g_bin - 12
        bass_act = np.maximum(bass_notes[:n_frames, b_bin], 0.75 * bass_notes[:n_frames, g_bin]) * gate
        guitar_oct = fused[:n_frames, g_bin + 12]
        guitar_self = fused[:n_frames, g_bin]
        guitar_present = np.clip(np.maximum(guitar_self * 1.6, guitar_oct * 1.15), 0.0, 1.0)
        fused[:n_frames, g_bin] = np.clip(
            guitar_self + boost * bass_act * guitar_present, 0.0, 1.0
        )
        oct_damp = (boost * 0.85) * bass_act * (guitar_oct > 0.12).astype(np.float32)
        fused[:n_frames, g_bin + 12] = np.maximum(0.0, guitar_oct - oct_damp)
    return fused


def compute_pick_onset_envelope(
    mono_22k: np.ndarray,
    target_frames: int,
    highpass_hz: float = 1400.0,
) -> np.ndarray:
    """Sharp local-excess attack transient curve (1400 Hz HPF for guitar, ~220 Hz for bass)."""
    if len(mono_22k) < FFT_HOP * 2 or target_frames == 0:
        return np.zeros(target_frames, dtype=np.float32)

    cutoff = max(40.0, min(float(highpass_hz), BASIC_PITCH_SR * 0.45))
    sos = butter(2, cutoff, btype="highpass", fs=BASIC_PITCH_SR, output="sos")
    hp = sosfilt(sos, mono_22k).astype(np.float32)
    raw_flux = librosa.onset.onset_strength(
        y=hp, sr=BASIC_PITCH_SR, hop_length=FFT_HOP, aggregate=np.median
    ).astype(np.float32)
    if len(raw_flux) < target_frames:
        raw_flux = np.pad(raw_flux, (0, target_frames - len(raw_flux)))
    raw_flux = raw_flux[:target_frames]
    local_base = uniform_filter1d(raw_flux, size=11)
    excess = np.maximum(0.0, raw_flux - local_base * 1.15)
    p95 = float(np.percentile(excess, 95)) + 1e-6
    return np.clip(excess / p95, 0.0, 1.5).astype(np.float32)


def compute_rms_curve(mono_22k: np.ndarray, target_frames: int) -> np.ndarray:
    """Frame-aligned RMS envelope for silence gating and pick-valley detection."""
    if len(mono_22k) < FFT_HOP or target_frames == 0:
        return np.zeros(target_frames, dtype=np.float32)
    rms = librosa.feature.rms(y=mono_22k, frame_length=1024, hop_length=FFT_HOP)[0].astype(np.float32)
    if len(rms) < target_frames:
        rms = np.pad(rms, (0, target_frames - len(rms)))
    return rms[:target_frames]


def compute_activity_mask(
    mono_22k: np.ndarray, target_frames: int, min_floor: float = 0.014, rel_ratio: float = 0.09
) -> np.ndarray:
    """Boolean frame mask identifying genuine stem activity above separation bleed."""
    rms = compute_rms_curve(mono_22k, target_frames)
    if rms.size == 0:
        return np.zeros(target_frames, dtype=bool)
    adaptive_floor = max(min_floor, float(np.percentile(rms, 90)) * rel_ratio)
    return (rms >= adaptive_floor).astype(bool)


def compute_palm_mute_curve(
    mono_22k: np.ndarray,
    target_frames: int,
    *,
    enabled: bool = True,
) -> np.ndarray:
    """Estimate frame-level guitar palm-mute likelihood from low-to-high spectral tilt.

    Skipped (`enabled=False`) for bass extraction because bass fundamentals naturally sit in
    the 75–320 Hz band and would otherwise produce false palm-mute classifications.
    """
    if not enabled or len(mono_22k) < FFT_HOP * 4 or target_frames == 0:
        return np.zeros(target_frames, dtype=np.float32)

    stft_mag = np.abs(librosa.stft(mono_22k, n_fft=1024, hop_length=FFT_HOP))
    freqs = librosa.fft_frequencies(sr=BASIC_PITCH_SR, n_fft=1024)
    low_band = np.mean(stft_mag[(freqs >= 75) & (freqs <= 320)], axis=0)
    high_band = np.mean(stft_mag[(freqs >= 900) & (freqs <= 3600)], axis=0)
    ratio = low_band / (low_band + high_band + 1e-6)
    smoothed = uniform_filter1d(ratio, size=3)
    if len(smoothed) < target_frames:
        smoothed = np.pad(smoothed, (0, target_frames - len(smoothed)))
    return smoothed[:target_frames].astype(np.float32)
