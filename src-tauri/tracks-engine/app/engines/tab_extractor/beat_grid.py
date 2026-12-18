"""Beat-map sanitization and subdivision grid generation for guitar tab alignment."""

from __future__ import annotations

from typing import Any

import numpy as np

from app.engines.tab_extractor.types import BarGrid


def build_sanitized_bar_grids(
    beat_map: dict[str, Any],
    subdivision_per_beat: int = 4,
    audio_duration_sec: float | None = None,
) -> tuple[BarGrid, ...]:
    """Convert raw beat_map.json into clean musical bars with per-slot timestamps.

    Drumless guitar intros (e.g. Seek & Destroy) often cause beat trackers to emit
    spurious 1-beat downbeats even though beat times are accurate. This sanitizer
    groups fragmented runs back into `dominant_beats_per_bar` (typically 4/4) while
    preserving genuine isolated meter changes (e.g. a 5/4 transition bar).
    """
    raw_beats: list[dict[str, Any]] = list(beat_map.get("beats", []))
    if len(raw_beats) < 2:
        return ()

    dominant_bpb = int(beat_map.get("dominant_beats_per_bar") or 4)
    dominant_bpb = max(2, min(7, dominant_bpb))
    duration = float(audio_duration_sec or beat_map.get("duration_seconds") or raw_beats[-1]["time"] + 0.5)

    grouped_bars = (
        _split_by_raw_downbeats(raw_beats)
        if beat_map.get("grid") else _group_beats_into_clean_bars(raw_beats, dominant_bpb)
    )
    return _materialize_bar_grids(grouped_bars, subdivision_per_beat, duration)


def _group_beats_into_clean_bars(
    raw_beats: list[dict[str, Any]],
    dominant_bpb: int,
) -> list[list[dict[str, Any]]]:
    """Group beats into bars, merging fragmented 1-2 beat drumless intros into dominant_bpb."""
    raw_groups = _split_by_raw_downbeats(raw_beats)
    merged: list[list[dict[str, Any]]] = []
    pending_fragment: list[dict[str, Any]] = []

    for idx, group in enumerate(raw_groups):
        if _is_fragment_group(group, raw_groups, idx, dominant_bpb):
            pending_fragment.extend(group)
            while len(pending_fragment) >= dominant_bpb:
                merged.append(pending_fragment[:dominant_bpb])
                pending_fragment = pending_fragment[dominant_bpb:]
            continue

        if pending_fragment:
            merged.extend(_flush_fragment(pending_fragment, dominant_bpb))
            pending_fragment = []
        merged.append(group)

    if pending_fragment:
        merged.extend(_flush_fragment(pending_fragment, dominant_bpb))
    return [bar for bar in merged if bar]


def _split_by_raw_downbeats(raw_beats: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    groups: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    for beat in raw_beats:
        if beat.get("is_downbeat") and current:
            groups.append(current)
            current = [beat]
        else:
            current.append(beat)
    if current:
        groups.append(current)
    return groups


def _is_fragment_group(
    group: list[dict[str, Any]],
    all_groups: list[list[dict[str, Any]]],
    idx: int,
    dominant_bpb: int,
) -> bool:
    """True when a bar is shorter than dominant_bpb and adjacent to another irregular bar."""
    n = len(group)
    if n >= dominant_bpb:
        return False
    if n == 1:
        return True
    prev_ok = idx > 0 and len(all_groups[idx - 1]) == dominant_bpb
    next_ok = idx + 1 < len(all_groups) and len(all_groups[idx + 1]) == dominant_bpb
    # Preserve isolated genuine 2/4 or 3/4 transition bar surrounded by normal 4/4 bars
    return not (prev_ok and next_ok)


def _flush_fragment(fragment: list[dict[str, Any]], dominant_bpb: int) -> list[list[dict[str, Any]]]:
    bars: list[list[dict[str, Any]]] = []
    for start in range(0, len(fragment), dominant_bpb):
        bars.append(fragment[start : start + dominant_bpb])
    return bars


def _materialize_bar_grids(
    grouped_bars: list[list[dict[str, Any]]],
    subdivision_per_beat: int,
    duration_sec: float,
) -> tuple[BarGrid, ...]:
    grids: list[BarGrid] = []
    for bar_idx, bar_beats in enumerate(grouped_bars):
        beat_times = [float(b["time"]) for b in bar_beats]
        next_bar_start = (
            float(grouped_bars[bar_idx + 1][0]["time"])
            if bar_idx + 1 < len(grouped_bars)
            else _estimate_bar_end(beat_times, duration_sec)
        )
        slot_times = _interpolate_slot_times(beat_times, next_bar_start, subdivision_per_beat)
        bar_dur = max(0.05, next_bar_start - beat_times[0])
        # Beat maps count written units. Tab playback measures BPM in quarters.
        unit = int(bar_beats[0].get("beat_unit") or 4)
        bpm = (len(beat_times) * 60.0 * 4 / unit) / bar_dur
        grids.append(
            BarGrid(
                bar_index=bar_idx,
                start_sec=beat_times[0],
                end_sec=next_bar_start,
                beats=len(beat_times),
                beat_unit=unit,
                bpm=float(np.clip(bpm, 35.0, 300.0)),
                steps_per_bar=len(beat_times) * subdivision_per_beat,
                slot_times=tuple(slot_times),
            )
        )
    return tuple(grids)


def _estimate_bar_end(beat_times: list[float], duration_sec: float) -> float:
    if len(beat_times) >= 2:
        last_step = beat_times[-1] - beat_times[-2]
    else:
        last_step = 0.5
    return min(duration_sec, beat_times[-1] + max(0.15, last_step))


def _interpolate_slot_times(
    beat_times: list[float],
    bar_end_sec: float,
    subdivision_per_beat: int,
) -> list[float]:
    edges = beat_times + [bar_end_sec]
    slots: list[float] = []
    for b_idx in range(len(beat_times)):
        t0 = edges[b_idx]
        t1 = max(t0 + 1e-4, edges[b_idx + 1])
        for sub in range(subdivision_per_beat):
            slots.append(t0 + (t1 - t0) * (sub / subdivision_per_beat))
    return slots


def build_uniform_bar_grids(
    duration_sec: float,
    bpm: float,
    beats_per_bar: int = 4,
    subdivision_per_beat: int = 4,
    offset_sec: float = 0.0,
) -> tuple[BarGrid, ...]:
    """Fallback uniform bar grid when no beat_map.json is available."""
    beat_dur = 60.0 / max(35.0, min(300.0, bpm))
    bar_dur = beat_dur * beats_per_bar
    grids: list[BarGrid] = []
    t = offset_sec
    idx = 0
    while t + 0.05 < duration_sec:
        beat_times = [t + b * beat_dur for b in range(beats_per_bar)]
        end_t = min(duration_sec, t + bar_dur)
        slots = _interpolate_slot_times(beat_times, end_t, subdivision_per_beat)
        grids.append(
            BarGrid(
                bar_index=idx,
                start_sec=t,
                end_sec=end_t,
                beats=beats_per_bar,
                bpm=bpm,
                steps_per_bar=beats_per_bar * subdivision_per_beat,
                slot_times=tuple(slots),
            )
        )
        t += bar_dur
        idx += 1
    return tuple(grids)
