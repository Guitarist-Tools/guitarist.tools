"""Viterbi dynamic-programming guitar fretboard (string & fret) optimizer."""

from __future__ import annotations

from dataclasses import dataclass

from app.engines.tab_extractor.types import (
    BarGrid,
    GuitarTuning,
    QuantizedPitchSlice,
    TabBarData,
    TabColumnData,
    TabNoteData,
)

MAX_HAND_SPAN = 4
MAX_VOICINGS_PER_SLICE = 24


@dataclass(frozen=True)
class FretPosition:
    """Physical location of one pitch on a guitar string."""

    string_index: int  # 0 = high e .. 5 = low E
    fret: int
    midi_note: int


@dataclass(frozen=True)
class VoicingCandidate:
    """Simultaneous playable string/fret assignment for one QuantizedPitchSlice."""

    positions: tuple[FretPosition, ...]
    fretted_anchor: float | None  # Mean fret of non-open notes; None if all open
    has_open_only: bool
    emission_cost: float


def assign_fretboard_viterbi(
    slices: tuple[QuantizedPitchSlice, ...],
    bar_grids: tuple[BarGrid, ...],
    tuning: GuitarTuning,
) -> tuple[TabBarData, ...]:
    """Globally optimize string & fret choices via Viterbi DP and assemble TabBarData."""
    if not slices:
        return _assemble_tab_bars(bar_grids, (), ())

    candidate_lists = [generate_voicing_candidates(s.pitches, tuning) for s in slices]
    chosen_voicings = _run_viterbi_decode(slices, candidate_lists)
    return _assemble_tab_bars(bar_grids, slices, chosen_voicings)


def generate_voicing_candidates(
    pitches: tuple[int, ...],
    tuning: GuitarTuning,
) -> tuple[VoicingCandidate, ...]:
    """Enumerate physically playable fretboard voicings for a simultaneous pitch set."""
    unique_pitches = tuple(sorted(set(pitches)))
    per_pitch_options = [_positions_for_pitch(p, tuning) for p in unique_pitches]
    valid_sets = [opts for opts in per_pitch_options if opts]
    if not valid_sets:
        return ()

    raw_combos: list[tuple[FretPosition, ...]] = []
    _backtrack_voicings(valid_sets, 0, [], set(), raw_combos)
    if not raw_combos:
        # Fallback: drop lowest-priority notes until playable
        return generate_voicing_candidates(unique_pitches[:-1], tuning) if len(unique_pitches) > 1 else ()

    scored = [_score_voicing(combo, tuning) for combo in raw_combos]
    scored.sort(key=lambda v: v.emission_cost)
    return tuple(scored[:MAX_VOICINGS_PER_SLICE])


def _positions_for_pitch(midi_note: int, tuning: GuitarTuning) -> list[FretPosition]:
    out: list[FretPosition] = []
    for s_idx, open_midi in enumerate(tuning.midi_notes):
        fret = midi_note - open_midi
        if 0 <= fret <= tuning.max_fret:
            out.append(FretPosition(string_index=s_idx, fret=fret, midi_note=midi_note))
    return out


def _backtrack_voicings(
    option_lists: list[list[FretPosition]],
    depth: int,
    chosen: list[FretPosition],
    used_strings: set[int],
    out: list[tuple[FretPosition, ...]],
) -> None:
    if depth == len(option_lists):
        if _is_playable_hand_span(chosen):
            out.append(tuple(chosen))
        return
    for pos in option_lists[depth]:
        if pos.string_index in used_strings:
            continue
        chosen.append(pos)
        used_strings.add(pos.string_index)
        _backtrack_voicings(option_lists, depth + 1, chosen, used_strings, out)
        used_strings.remove(pos.string_index)
        chosen.pop()


def _is_playable_hand_span(positions: list[FretPosition]) -> bool:
    fretted = [p.fret for p in positions if p.fret > 0]
    if len(fretted) <= 1:
        return True
    return (max(fretted) - min(fretted)) <= MAX_HAND_SPAN


def _is_bass_tuning(tuning: GuitarTuning) -> bool:
    return tuning.string_count <= 5 or (
        tuning.min_midi <= 31 and max(tuning.midi_notes) <= 52
    )


def _score_voicing(
    positions: tuple[FretPosition, ...],
    tuning: GuitarTuning,
) -> VoicingCandidate:
    """Biomechanical emission cost tuned for guitar and 4/5/6-string bass ergonomics.

    Uses a flat sweet-spot across frets 1..9 so transition locality (adjacent strings &
    consistent 4-fret box) governs position choice instead of dragging 5th-8th fret riffs
    down onto thin treble strings in 1st position.
    """
    fretted = [p.fret for p in positions if p.fret > 0]
    anchor = (sum(fretted) / len(fretted)) if fretted else None
    has_open_only = len(fretted) == 0
    last_string = max(0, tuning.string_count - 1)
    is_bass = _is_bass_tuning(tuning)

    cost = 0.0
    for p in positions:
        if p.fret == 0:
            # Open lowest two pedal strings (E/A on guitar or E/A / B/E on bass) are natural
            if p.string_index >= last_string - 1:
                cost += -0.65
            elif p.string_index == last_string - 2:
                cost += -0.20
            else:
                cost += 0.15
        else:
            # Gentle neck-register gradient + avoid muddy high frets (>9) on thick lowest strings
            cost += 0.042 * p.fret
            if p.string_index >= max(1, last_string - 2) and p.fret > 9:
                cost += 0.38 * (p.fret - 9)
            if p.fret > 12:
                cost += 0.30 * (p.fret - 12)
            # Guitar timbre prior: slightly favor wound/mid strings over thin B/e for low frets (disabled on bass)
            if not is_bass and p.string_index <= 1 and p.fret <= 5:
                cost += 0.48

    if len(fretted) >= 2:
        span = max(fretted) - min(fretted)
        cost += 0.55 * span

    if len(positions) >= 2:
        cost += _chord_shape_bonus(positions)

    return VoicingCandidate(
        positions=positions,
        fretted_anchor=anchor,
        has_open_only=has_open_only,
        emission_cost=cost,
    )


def _chord_shape_bonus(positions: tuple[FretPosition, ...]) -> float:
    """Reward adjacent-string power chords and penalize wide string skips inside chords."""
    by_string = sorted(positions, key=lambda p: p.string_index, reverse=True)
    bonus = 0.0
    for a, b in zip(by_string, by_string[1:]):
        str_gap = a.string_index - b.string_index
        if str_gap > 1:
            bonus += 1.4 * (str_gap - 1)
        # Classic adjacent-string fifth power chord: (s, f) + (s-1, f+2)
        if str_gap == 1 and (b.midi_note - a.midi_note) == 7 and (b.fret - a.fret) in (2, 3):
            bonus -= 1.5
        # Classic octave or double-stop on adjacent strings
        if str_gap == 1 and b.fret == a.fret and a.fret > 0:
            bonus -= 0.7
    return bonus


def _run_viterbi_decode(
    slices: tuple[QuantizedPitchSlice, ...],
    candidate_lists: list[tuple[VoicingCandidate, ...]],
) -> tuple[VoicingCandidate | None, ...]:
    """Forward Viterbi DP tracking effective fretted hand anchor across open-string pedals."""
    n = len(slices)
    dp_costs: list[list[float]] = []
    dp_anchors: list[list[float | None]] = []
    backptrs: list[list[int]] = []

    first_cands = candidate_lists[0]
    if not first_cands:
        return tuple(None for _ in range(n))

    dp_costs.append([c.emission_cost for c in first_cands])
    dp_anchors.append([c.fretted_anchor for c in first_cands])
    backptrs.append([-1 for _ in first_cands])

    for t in range(1, n):
        cands = candidate_lists[t]
        prev_cands = candidate_lists[t - 1]
        if not cands:
            dp_costs.append([0.0])
            dp_anchors.append([dp_anchors[-1][0]])
            backptrs.append([0])
            continue

        dt_sec = max(0.05, slices[t].time_sec - slices[t - 1].time_sec)
        tempo_urgency = min(2.2, 0.35 / dt_sec)
        cur_costs: list[float] = []
        cur_anchors: list[float | None] = []
        cur_ptrs: list[int] = []

        for cur in cands:
            best_cost = float("inf")
            best_prev = 0
            best_anchor: float | None = cur.fretted_anchor
            for p_idx, prev_c in enumerate(prev_cands):
                prev_anchor = dp_anchors[t - 1][p_idx]
                trans = _transition_cost(prev_c, cur, prev_anchor, tempo_urgency)
                total = dp_costs[t - 1][p_idx] + trans + cur.emission_cost
                if total < best_cost:
                    best_cost = total
                    best_prev = p_idx
                    # Open strings preserve the previous fretted hand anchor!
                    best_anchor = (
                        cur.fretted_anchor if cur.fretted_anchor is not None else prev_anchor
                    )
            cur_costs.append(best_cost)
            cur_anchors.append(best_anchor)
            cur_ptrs.append(best_prev)

        dp_costs.append(cur_costs)
        dp_anchors.append(cur_anchors)
        backptrs.append(cur_ptrs)

    # Traceback
    chosen: list[VoicingCandidate | None] = [None] * n
    idx = int(min(range(len(dp_costs[-1])), key=lambda i: dp_costs[-1][i]))
    for t in range(n - 1, -1, -1):
        if candidate_lists[t]:
            chosen[t] = candidate_lists[t][idx]
        idx = backptrs[t][idx] if backptrs[t][idx] >= 0 else 0
    return tuple(chosen)


def _transition_cost(
    prev: VoicingCandidate,
    cur: VoicingCandidate,
    prev_anchor: float | None,
    tempo_urgency: float,
) -> float:
    """Compute ergonomic hand-shift + string-crossing cost between consecutive columns."""
    cost = 0.0
    if cur.fretted_anchor is not None and prev_anchor is not None:
        fret_shift = abs(cur.fretted_anchor - prev_anchor)
        # Moving within a 4-fret box is nearly free; larger shifts incur nonlinear cost
        if fret_shift <= 3.0:
            cost += 0.22 * fret_shift
        else:
            cost += (0.66 + 0.85 * (fret_shift - 3.0)) * tempo_urgency

    prev_strings = [p.string_index for p in prev.positions]
    cur_strings = [p.string_index for p in cur.positions]
    min_str_jump = min(abs(a - b) for a in prev_strings for b in cur_strings)
    if min_str_jump == 0:
        cost -= 0.18  # Mild same-string continuity bonus (e.g. A: 0 -> 2 -> 3)
    elif min_str_jump > 1:
        cost += 0.70 * (min_str_jump - 1) * min(1.5, tempo_urgency)
    return cost


def _assemble_tab_bars(
    bar_grids: tuple[BarGrid, ...],
    slices: tuple[QuantizedPitchSlice, ...],
    voicings: tuple[VoicingCandidate | None, ...],
) -> tuple[TabBarData, ...]:
    cols_by_bar: dict[int, list[TabColumnData]] = {}
    for slc, voicing in zip(slices, voicings):
        if voicing is None:
            continue
        meta_by_midi = {
            slc.pitches[i]: (
                slc.durations_steps[i] if i < len(slc.durations_steps) else 1,
                slc.tied_flags[i] if i < len(slc.tied_flags) else False,
                slc.techniques[i] if i < len(slc.techniques) else None,
            )
            for i in range(len(slc.pitches))
        }
        tab_notes = tuple(
            TabNoteData(
                string_index=pos.string_index,
                fret=pos.fret,
                midi_note=pos.midi_note,
                duration_steps=meta_by_midi.get(pos.midi_note, (1, False, None))[0],
                tied=meta_by_midi.get(pos.midi_note, (1, False, None))[1],
                technique=meta_by_midi.get(pos.midi_note, (1, False, None))[2],
            )
            for pos in sorted(voicing.positions, key=lambda p: p.string_index)
        )
        cols_by_bar.setdefault(slc.bar_index, []).append(
            TabColumnData(
                bar_index=slc.bar_index,
                step_in_bar=slc.step_in_bar,
                notes=tab_notes,
                is_palm_muted=slc.is_palm_muted,
            )
        )

    return tuple(
        TabBarData(
            index=bar.bar_index,
            steps_per_bar=bar.steps_per_bar,
            beats=bar.beats,
            beat_unit=bar.beat_unit,
            bpm=bar.bpm,
            start_sec=bar.start_sec,
            end_sec=bar.end_sec,
            columns=tuple(sorted(cols_by_bar.get(bar.bar_index, []), key=lambda c: c.step_in_bar)),
        )
        for bar in bar_grids
    )
