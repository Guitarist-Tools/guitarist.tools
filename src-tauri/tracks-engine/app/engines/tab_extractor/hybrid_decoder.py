"""H4 hybrid cleaned-onset decoder and event-to-grid quantizer."""

from __future__ import annotations

import numpy as np

from app.engines.tab_extractor.basic_pitch_onnx import (
    MIDI_OFFSET,
    BasicPitchPosteriorgram,
    decode_standard_basic_pitch_notes,
)
from app.engines.tab_extractor.guitar_dsp import (
    apply_bass_root_fusion,
    compute_activity_mask,
    compute_palm_mute_curve,
    suppress_distortion_harmonics,
)
from app.engines.tab_extractor.types import (
    BarGrid,
    DetectedNote,
    ExtractionConfig,
    QuantizedPitchSlice,
    TechniqueTag,
)


def quantize_detected_notes_to_grid(
    notes: tuple[DetectedNote, ...],
    bar_grids: tuple[BarGrid, ...],
    config: ExtractionConfig,
) -> tuple[QuantizedPitchSlice, ...]:
    """Snap continuous DetectedNotes onto sanitized beat-map subdivision slots."""
    slot_lookup = flatten_bar_slots(bar_grids)
    if not slot_lookup or not notes:
        return ()

    slot_times = np.array([s[2] for s in slot_lookup], dtype=np.float64)
    buckets: dict[int, list[tuple[int, int, float, TechniqueTag | None, bool]]] = {}

    for note in notes:
        if note.midi_note < config.tuning.min_midi or note.midi_note > config.tuning.max_midi:
            continue
        idx = int(np.argmin(np.abs(slot_times - note.start_sec)))
        if abs(slot_times[idx] - note.start_sec) > 0.14:
            continue
        end_idx = int(np.argmin(np.abs(slot_times - note.end_sec)))
        dur_steps = max(1, min(16, end_idx - idx if end_idx > idx else 1))
        tech: TechniqueTag | None = (
            "b" if note.bend_semitones >= 0.75 else ("pm" if note.is_palm_muted else None)
        )
        buckets.setdefault(idx, []).append(
            (note.midi_note, dur_steps, note.confidence, tech, note.is_palm_muted)
        )

    return _buckets_to_slices(buckets, slot_lookup, config.max_polyphony)


def decode_hybrid_cleaned_notes(
    post: BasicPitchPosteriorgram,
    mono_22k: np.ndarray,
    bar_grids: tuple[BarGrid, ...],
    config: ExtractionConfig,
    bass_post: BasicPitchPosteriorgram | None = None,
    bass_mono_22k: np.ndarray | None = None,
) -> tuple[tuple[QuantizedPitchSlice, ...], tuple[DetectedNote, ...]]:
    """H4 decoder: clean note posteriorgram (harmonics, gated bass root, silence), then event-decode."""
    if post.notes.shape[0] < 3:
        return (), ()

    n_frames = post.notes.shape[0]
    notes_mat = build_cleaned_note_matrix(post, bass_post, bass_mono_22k, n_frames, config)
    active_mask = compute_activity_mask(mono_22k, n_frames)[:, np.newaxis]
    notes_mat = np.where(active_mask, notes_mat, 0.0)
    # Preserve raw upper-register onsets (e.g. A3 over ringing A2 pedal) while gating silence
    onsets_mat = np.where(active_mask, post.onsets, 0.0)
    if (
        config.instrument != "bass"
        and bass_post is not None
        and bass_mono_22k is not None
    ):
        bass_mask = compute_activity_mask(bass_mono_22k, n_frames, min_floor=0.025, rel_ratio=0.14)
        onsets_mat = apply_bass_root_fusion(
            onsets_mat,
            bass_post.notes,
            bass_mask,
            boost=config.bass_octave_boost * 0.5,
            min_midi=config.tuning.min_midi,
        )

    min_bin = max(0, config.tuning.min_midi - MIDI_OFFSET)
    max_bin = min(87, config.tuning.max_midi - MIDI_OFFSET)
    frame_max = np.max(notes_mat[:, min_bin : max_bin + 1], axis=1, keepdims=True)
    notes_mat = np.where(notes_mat >= (frame_max * 0.44), notes_mat, 0.0)

    cleaned_post = BasicPitchPosteriorgram(
        notes=notes_mat.astype(np.float32),
        onsets=onsets_mat.astype(np.float32),
        contours=post.contours,
        fps=post.fps,
        duration_sec=post.duration_sec,
    )
    raw_notes = decode_standard_basic_pitch_notes(
        cleaned_post,
        onset_threshold=max(0.42, config.onset_threshold),
        frame_threshold=config.frame_threshold,
        min_midi=config.tuning.min_midi,
        max_midi=config.tuning.max_midi,
        min_duration_sec=config.min_note_duration_sec,
    )
    palm_curve = compute_palm_mute_curve(
        mono_22k, n_frames, enabled=config.instrument != "bass"
    )
    filtered = _dedupe_and_tag_notes(raw_notes, palm_curve, post.fps)
    slices = quantize_detected_notes_to_grid(filtered, bar_grids, config)
    return slices, filtered


def build_cleaned_note_matrix(
    post: BasicPitchPosteriorgram,
    bass_post: BasicPitchPosteriorgram | None,
    bass_mono_22k: np.ndarray | None,
    n_frames: int,
    config: ExtractionConfig,
) -> np.ndarray:
    """Apply distortion harmonic suppression and bass-gated root recovery to note posteriorgram."""
    notes_mat = suppress_distortion_harmonics(
        post.notes,
        post.onsets,
        octave_strength=config.harmonic_octave_suppression,
        twelfth_strength=config.harmonic_twelfth_suppression,
    )
    if config.instrument == "bass" or bass_post is None:
        return notes_mat
    bass_mask = (
        compute_activity_mask(bass_mono_22k, n_frames, min_floor=0.025, rel_ratio=0.14)
        if bass_mono_22k is not None
        else None
    )
    return apply_bass_root_fusion(
        notes_mat,
        bass_post.notes,
        bass_active_mask=bass_mask,
        boost=config.bass_octave_boost,
        min_midi=config.tuning.min_midi,
    )


def flatten_bar_slots(bar_grids: tuple[BarGrid, ...]) -> list[tuple[int, int, float, float]]:
    """Flatten BarGrids into (bar_index, step_in_bar, t_start, t_end) tuples."""
    flat: list[tuple[int, int, float, float]] = []
    for bar in bar_grids:
        n = len(bar.slot_times)
        for step, t_start in enumerate(bar.slot_times):
            t_end = bar.slot_times[step + 1] if step + 1 < n else bar.end_sec
            flat.append((bar.bar_index, step, t_start, max(t_start + 1e-4, t_end)))
    return flat


def _dedupe_and_tag_notes(
    notes: tuple[DetectedNote, ...],
    palm_curve: np.ndarray,
    fps: float,
    min_same_pitch_gap_sec: float = 0.075,
) -> tuple[DetectedNote, ...]:
    kept: list[DetectedNote] = []
    last_by_pitch: dict[int, float] = {}
    n_frames = len(palm_curve)
    for note in notes:
        if note.start_sec - last_by_pitch.get(note.midi_note, -10.0) < min_same_pitch_gap_sec:
            continue
        last_by_pitch[note.midi_note] = note.start_sec
        f0 = max(0, min(n_frames - 1, int(round(note.start_sec * fps))))
        f1 = max(f0 + 1, min(n_frames, int(round(note.end_sec * fps))))
        is_pm = (
            float(np.mean(palm_curve[f0:f1])) >= 0.68
            and note.midi_note <= 52
            and note.bend_semitones < 0.5
        )
        kept.append(
            DetectedNote(
                note.midi_note, note.start_sec, note.end_sec, note.confidence, note.bend_semitones, is_pm
            )
        )
    return tuple(kept)


def _buckets_to_slices(
    buckets: dict[int, list[tuple[int, int, float, TechniqueTag | None, bool]]],
    slot_lookup: list[tuple[int, int, float, float]],
    max_polyphony: int,
) -> tuple[QuantizedPitchSlice, ...]:
    slices: list[QuantizedPitchSlice] = []
    for idx in sorted(buckets.keys()):
        bar_idx, step_in_bar, t_start, _ = slot_lookup[idx]
        best_by_pitch: dict[int, tuple[int, int, float, TechniqueTag | None, bool]] = {}
        for item in buckets[idx]:
            prev = best_by_pitch.get(item[0])
            if prev is None or item[2] > prev[2]:
                best_by_pitch[item[0]] = item
        chosen = sorted(best_by_pitch.values(), key=lambda x: x[2], reverse=True)[:max_polyphony]
        chosen.sort(key=lambda x: x[0])
        slices.append(
            QuantizedPitchSlice(
                bar_idx, step_in_bar, t_start,
                tuple(c[0] for c in chosen), tuple(c[1] for c in chosen),
                tuple(c[2] for c in chosen), tuple(False for _ in chosen),
                tuple(c[3] for c in chosen), any(c[4] for c in chosen),
            )
        )
    return tuple(slices)
