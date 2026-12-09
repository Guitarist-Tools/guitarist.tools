"""Beat-synchronous slot decoder for H2 and H3 extraction strategies."""

from __future__ import annotations

import numpy as np

from app.engines.tab_extractor.basic_pitch_onnx import (
    CONTOUR_BINS_PER_SEMITONE,
    MIDI_OFFSET,
    BasicPitchPosteriorgram,
)
from app.engines.tab_extractor.guitar_dsp import (
    compute_activity_mask,
    compute_palm_mute_curve,
    compute_pick_onset_envelope,
    compute_rms_curve,
)
from app.engines.tab_extractor.hybrid_decoder import (
    build_cleaned_note_matrix,
    flatten_bar_slots,
)
from app.engines.tab_extractor.types import (
    BarGrid,
    DetectedNote,
    ExtractionConfig,
    QuantizedPitchSlice,
    TechniqueTag,
)


def decode_beat_synchronous_slices(
    post: BasicPitchPosteriorgram,
    mono_22k: np.ndarray,
    bar_grids: tuple[BarGrid, ...],
    config: ExtractionConfig,
    bass_post: BasicPitchPosteriorgram | None = None,
    bass_mono_22k: np.ndarray | None = None,
) -> tuple[tuple[QuantizedPitchSlice, ...], tuple[DetectedNote, ...]]:
    """H2/H3 decoder: peak-localized neural + pick-onset decoding directly on beat-map slots."""
    slot_lookup = flatten_bar_slots(bar_grids)
    if not slot_lookup or post.notes.shape[0] < 3:
        return (), ()

    n_frames = post.notes.shape[0]
    notes_mat = build_cleaned_note_matrix(post, bass_post, bass_mono_22k, n_frames, config)
    onset_hp_hz = 220.0 if config.instrument == "bass" else 1400.0
    pick_peaks = _extract_1d_peaks(
        compute_pick_onset_envelope(mono_22k, n_frames, highpass_hz=onset_hp_hz)
    )
    rms_curve = compute_rms_curve(mono_22k, n_frames)
    palm_curve = compute_palm_mute_curve(
        mono_22k, n_frames, enabled=config.instrument != "bass"
    )
    active_mask = compute_activity_mask(mono_22k, n_frames)
    onset_peaks = _extract_2d_peaks(post.onsets)

    slot_states = _sample_slot_activations(
        slot_lookup,
        notes_mat,
        onset_peaks,
        post.contours,
        pick_peaks,
        rms_curve,
        palm_curve,
        active_mask,
        post.fps,
        config,
    )
    return _assemble_slices_and_notes(slot_lookup, slot_states, config)


def _extract_2d_peaks(mat: np.ndarray) -> np.ndarray:
    peaks = np.zeros_like(mat, dtype=np.float32)
    if mat.shape[0] < 3:
        return peaks
    is_peak = (mat[1:-1] >= mat[:-2]) & (mat[1:-1] >= mat[2:])
    peaks[1:-1] = np.where(is_peak, mat[1:-1], 0.0)
    return peaks


def _extract_1d_peaks(curve: np.ndarray) -> np.ndarray:
    peaks = np.zeros_like(curve, dtype=np.float32)
    if len(curve) < 3:
        return peaks
    is_peak = (curve[1:-1] >= curve[:-2]) & (curve[1:-1] >= curve[2:])
    peaks[1:-1] = np.where(is_peak, curve[1:-1], 0.0)
    return peaks


def _sample_slot_activations(
    slot_lookup: list[tuple[int, int, float, float]],
    notes_mat: np.ndarray,
    onset_peaks: np.ndarray,
    contours: np.ndarray,
    pick_peaks: np.ndarray,
    rms_curve: np.ndarray,
    palm_curve: np.ndarray,
    active_mask: np.ndarray,
    fps: float,
    config: ExtractionConfig,
) -> list[dict[int, tuple[float, bool, float, bool]]]:
    n_frames = notes_mat.shape[0]
    min_bin = max(0, config.tuning.min_midi - MIDI_OFFSET)
    max_bin = min(87, config.tuning.max_midi - MIDI_OFFSET)
    results: list[dict[int, tuple[float, bool, float, bool]]] = []
    prev_pitches: set[int] = set()
    prev2_pitches: set[int] = set()
    last_attack_time: dict[int, float] = {}

    for _, _, t_start, t_end in slot_lookup:
        f0 = max(0, min(n_frames - 1, int(round(t_start * fps))))
        f1 = max(f0 + 1, min(n_frames, int(round(t_end * fps))))
        if not np.any(active_mask[f0:f1]):
            results.append({})
            prev2_pitches, prev_pitches = prev_pitches, set()
            continue

        half_w = max(1, (f1 - f0) // 2)
        ow0, ow1 = max(0, f0 - half_w), min(n_frames, f0 + half_w + 1)
        frame_scores = np.mean(notes_mat[f0:f1, min_bin : max_bin + 1], axis=0)
        onset_scores = np.max(onset_peaks[ow0:ow1, min_bin : max_bin + 1], axis=0)
        pick_peak = float(np.max(pick_peaks[ow0:ow1]))
        has_rms_dip = _detect_rms_valley_before(rms_curve, f0, half_w)
        pm_score = float(np.mean(palm_curve[f0:f1]))

        picked = _select_slot_pitches(
            frame_scores,
            onset_scores,
            pick_peak,
            has_rms_dip,
            prev_pitches | prev2_pitches,
            last_attack_time,
            t_start,
            min_bin,
            config,
        )
        slot_dict: dict[int, tuple[float, bool, float, bool]] = {}
        for midi_note, score, is_attack in picked:
            if is_attack:
                last_attack_time[midi_note] = t_start
            bend = _slot_bend_semitones(contours, f0, f1, midi_note - MIDI_OFFSET)
            slot_dict[midi_note] = (
                score,
                is_attack,
                bend,
                pm_score >= 0.68 and midi_note <= 52 and bend < 0.5,
            )
        results.append(slot_dict)
        prev2_pitches, prev_pitches = prev_pitches, set(slot_dict.keys())
    return results


def _detect_rms_valley_before(rms_curve: np.ndarray, f0: int, half_w: int) -> bool:
    if f0 < 2 or f0 + 2 >= len(rms_curve):
        return False
    pre_lo = max(0, f0 - max(2, half_w))
    pre_min = float(np.min(rms_curve[pre_lo : f0 + 1]))
    post_max = float(np.max(rms_curve[f0 : min(len(rms_curve), f0 + max(2, half_w) + 1)]))
    return post_max > pre_min * 1.18


def _select_slot_pitches(
    frame_scores: np.ndarray,
    onset_scores: np.ndarray,
    pick_peak: float,
    has_rms_dip: bool,
    recent_pitches: set[int],
    last_attack_time: dict[int, float],
    t_start: float,
    min_bin: int,
    config: ExtractionConfig,
) -> list[tuple[int, float, bool]]:
    max_frame = float(np.max(frame_scores)) if len(frame_scores) > 0 else 0.0
    if max_frame < config.frame_threshold:
        return []
    rel_floor = max(config.frame_threshold, max_frame * 0.52)

    candidates: list[tuple[int, float, bool]] = []
    for rel_bin, raw_score in enumerate(frame_scores):
        f_score = float(raw_score)
        if f_score < rel_floor * 0.85:
            continue
        o_score = float(onset_scores[rel_bin])
        midi_note = rel_bin + min_bin + MIDI_OFFSET
        since_last = t_start - last_attack_time.get(midi_note, -10.0)

        if midi_note not in recent_pitches:
            combined = o_score + config.pick_onset_weight * pick_peak
            if f_score >= rel_floor and (
                combined >= config.onset_threshold
                or f_score >= max(0.56, config.frame_threshold * 1.85)
            ):
                candidates.append((midi_note, f_score, True))
        elif f_score >= config.frame_threshold * 0.85:
            reattack = since_last >= 0.082 and (
                (o_score >= max(0.60, config.onset_threshold * 1.40) and (pick_peak >= 0.42 or has_rms_dip))
                or (o_score >= config.onset_threshold * 1.05 and pick_peak >= 0.78 and has_rms_dip)
            )
            candidates.append((midi_note, f_score, reattack))

    return _prune_adjacent_semitone_bleed(candidates)[: config.max_polyphony]


def _prune_adjacent_semitone_bleed(
    candidates: list[tuple[int, float, bool]],
) -> list[tuple[int, float, bool]]:
    by_score = sorted(candidates, key=lambda c: c[1], reverse=True)
    kept: list[tuple[int, float, bool]] = []
    for midi_note, score, is_attack in by_score:
        if any(abs(midi_note - km) == 1 and score < ks * 0.78 for km, ks, _ in kept):
            continue
        kept.append((midi_note, score, is_attack))
    return kept


def _slot_bend_semitones(contours: np.ndarray, f0: int, f1: int, pitch_bin: int) -> float:
    center = pitch_bin * CONTOUR_BINS_PER_SEMITONE + 1
    lo, hi = max(0, center - 1), min(contours.shape[1], center + 8)
    patch = contours[f0:f1, lo:hi]
    if patch.size == 0 or float(np.max(patch)) < 0.32:
        return 0.0
    peak_idx = int(np.argmax(np.mean(patch, axis=0))) + lo
    return max(0.0, (peak_idx - center) / CONTOUR_BINS_PER_SEMITONE)


def _assemble_slices_and_notes(
    slot_lookup: list[tuple[int, int, float, float]],
    slot_states: list[dict[int, tuple[float, bool, float, bool]]],
    config: ExtractionConfig,
) -> tuple[tuple[QuantizedPitchSlice, ...], tuple[DetectedNote, ...]]:
    slices: list[QuantizedPitchSlice] = []
    detected: list[DetectedNote] = []
    n_slots = len(slot_lookup)

    for idx, state in enumerate(slot_states):
        attacks = sorted([(m, info) for m, info in state.items() if info[1]], key=lambda item: item[0])
        if not attacks:
            continue
        bar_idx, step_in_bar, t_start, _ = slot_lookup[idx]
        pitches, durs, confs, techs = [], [], [], []
        any_pm = False

        for midi_note, (score, _, bend, is_pm) in attacks[: config.max_polyphony]:
            dur_slots = _measure_sustain_slots(slot_states, idx, midi_note, n_slots)
            t_end = slot_lookup[min(n_slots - 1, idx + dur_slots - 1)][3]
            if t_end - t_start < config.min_note_duration_sec * 0.6:
                continue
            tech: TechniqueTag | None = "b" if bend >= 0.75 else ("pm" if is_pm else None)
            any_pm = any_pm or is_pm
            pitches.append(midi_note)
            durs.append(dur_slots)
            confs.append(score)
            techs.append(tech)
            detected.append(DetectedNote(midi_note, t_start, t_end, score, round(bend, 2), is_pm))

        if pitches:
            slices.append(
                QuantizedPitchSlice(
                    bar_idx, step_in_bar, t_start, tuple(pitches), tuple(durs),
                    tuple(confs), tuple(False for _ in pitches), tuple(techs), any_pm,
                )
            )
    return tuple(slices), tuple(detected)


def _measure_sustain_slots(
    slot_states: list[dict[int, tuple[float, bool, float, bool]]],
    start_idx: int,
    midi_note: int,
    n_slots: int,
    max_slots: int = 16,
) -> int:
    dur = 1
    while start_idx + dur < n_slots and dur < max_slots:
        nxt = slot_states[start_idx + dur].get(midi_note)
        if nxt is None or nxt[1]:
            break
        dur += 1
    return dur
