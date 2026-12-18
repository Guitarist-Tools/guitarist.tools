"""Pure post-processing that converts raw beat/downbeat timestamps into a structured BeatMap."""

from __future__ import annotations

from collections import Counter
from typing import Sequence

import numpy as np

from app.models import BeatMap, BeatMapOverrides, BeatMarker, TempoSegment

MIN_BEAT_INTERVAL_SEC = 0.12
DOWNBEAT_SNAP_TOLERANCE_SEC = 0.12
MIN_BPM = 30.0
MAX_BPM = 300.0
DEFAULT_BEATS_PER_BAR = 4
MIN_BAR_BEATS = 2
MAX_BAR_BEATS = 12
VARIABLE_TEMPO_SPREAD_BPM = 4.0
SEGMENT_BPM_DELTA_THRESHOLD = 5.0


def build_beat_map(
    beat_times: Sequence[float],
    downbeat_times: Sequence[float],
    duration_seconds: float,
    engine: str,
    model: str,
    analyzed_at: str,
    overrides: BeatMapOverrides | None = None,
) -> BeatMap:
    """Build an immutable BeatMap with bar indexing, local BPMs, and tempo segments."""
    clean_beats = _sanitize_sorted_times(beat_times, duration_seconds)
    resolved_overrides = overrides or BeatMapOverrides()
    if len(clean_beats) < 2:
        return _empty_beat_map(duration_seconds, engine, model, analyzed_at, resolved_overrides)

    # The beat-spacing filter assumes a steady pulse. Applying it to barlines
    # discards real short measures (e.g. 2/4 between 5/4 bars). Instead snap
    # and deduplicate downbeats against the already cleaned pulse train.
    clean_downbeats = sorted(
        float(t) for t in downbeat_times if np.isfinite(t) and 0 <= t <= duration_seconds + 0.05
    )
    downbeat_indices = _match_downbeat_indices(clean_beats, clean_downbeats)
    local_bpms = _compute_smoothed_bpms(clean_beats)
    markers = _assign_bars_and_markers(clean_beats, downbeat_indices, local_bpms)
    segments = _build_tempo_segments(markers)
    median_bpm, min_bpm, max_bpm, is_variable, dominant_meter = _compute_tempo_stats(
        markers, segments
    )

    return BeatMap(
        version=1,
        engine=engine,
        model=model,
        analyzed_at=analyzed_at,
        duration_seconds=round(float(duration_seconds), 4),
        median_bpm=median_bpm,
        min_bpm=min_bpm,
        max_bpm=max_bpm,
        is_variable_tempo=is_variable,
        dominant_beats_per_bar=dominant_meter,
        overrides=resolved_overrides,
        beats=markers,
        segments=segments,
    )


def _empty_beat_map(
    duration_seconds: float,
    engine: str,
    model: str,
    analyzed_at: str,
    overrides: BeatMapOverrides,
) -> BeatMap:
    return BeatMap(
        version=1,
        engine=engine,
        model=model,
        analyzed_at=analyzed_at,
        duration_seconds=round(float(max(0.0, duration_seconds)), 4),
        median_bpm=0.0,
        min_bpm=0.0,
        max_bpm=0.0,
        is_variable_tempo=False,
        dominant_beats_per_bar=DEFAULT_BEATS_PER_BAR,
        overrides=overrides,
        beats=(),
        segments=(),
    )


def _sanitize_sorted_times(times: Sequence[float], duration_seconds: float) -> list[float]:
    valid = sorted(
        float(t)
        for t in times
        if np.isfinite(t) and 0.0 <= float(t) <= max(duration_seconds + 0.05, 0.0)
    )
    if len(valid) < 3:
        deduped: list[float] = []
        for timestamp in valid:
            if not deduped or timestamp - deduped[-1] >= MIN_BEAT_INTERVAL_SEC:
                deduped.append(timestamp)
        return deduped

    raw_diffs = np.diff(np.asarray(valid, dtype=np.float64))
    plausible = raw_diffs[(raw_diffs >= 0.2) & (raw_diffs <= 2.0)]
    median_interval = float(np.median(plausible)) if len(plausible) > 0 else 0.5
    min_interval = max(0.18, median_interval * 0.56)
    max_leading_gap = max(1.8, median_interval * 3.5)

    start_idx = 0
    for idx in range(min(4, len(valid) - 2)):
        if valid[idx + 1] - valid[idx] > max_leading_gap:
            start_idx = idx + 1

    deduped = [valid[start_idx]]
    for timestamp in valid[start_idx + 1 :]:
        if timestamp - deduped[-1] >= min_interval:
            deduped.append(timestamp)
    return deduped


def _match_downbeat_indices(beats: Sequence[float], downbeats: Sequence[float]) -> list[int]:
    if not downbeats:
        return list(range(0, len(beats), DEFAULT_BEATS_PER_BAR))

    beats_arr = np.asarray(beats, dtype=np.float64)
    matched: list[int] = []
    for downbeat_time in downbeats:
        idx = int(np.argmin(np.abs(beats_arr - downbeat_time)))
        if abs(beats_arr[idx] - downbeat_time) <= DOWNBEAT_SNAP_TOLERANCE_SEC:
            if not matched or idx > matched[-1]:
                matched.append(idx)

    if not matched:
        return list(range(0, len(beats), DEFAULT_BEATS_PER_BAR))
    return matched


def _compute_smoothed_bpms(beats: Sequence[float]) -> list[float]:
    intervals = np.diff(np.asarray(beats, dtype=np.float64))
    raw_bpms = np.clip(60.0 / np.maximum(intervals, MIN_BEAT_INTERVAL_SEC), MIN_BPM, MAX_BPM)
    padded = np.append(raw_bpms, raw_bpms[-1])

    smoothed: list[float] = []
    count = len(padded)
    for idx in range(count):
        window = padded[max(0, idx - 1) : min(count, idx + 2)]
        smoothed.append(round(float(np.median(window)), 1))
    return smoothed


def _infer_dominant_meter(downbeat_indices: Sequence[int]) -> int:
    bar_lengths = [
        end - start
        for start, end in zip(downbeat_indices, downbeat_indices[1:])
        if MIN_BAR_BEATS <= (end - start) <= MAX_BAR_BEATS
    ]
    if not bar_lengths:
        return DEFAULT_BEATS_PER_BAR
    return Counter(bar_lengths).most_common(1)[0][0]


def _assign_bars_and_markers(
    beats: Sequence[float],
    downbeat_indices: Sequence[int],
    local_bpms: Sequence[float],
) -> tuple[BeatMarker, ...]:
    dominant_meter = _infer_dominant_meter(downbeat_indices)
    first_downbeat = downbeat_indices[0]
    markers: list[BeatMarker] = []

    if first_downbeat > 0:
        pickup_start_beat = max(1, dominant_meter - first_downbeat + 1)
        for idx in range(first_downbeat):
            markers.append(
                BeatMarker(
                    time=round(beats[idx], 4),
                    beat_in_bar=pickup_start_beat + idx,
                    bar_index=0,
                    is_downbeat=False,
                    local_bpm=local_bpms[idx],
                    beats_per_bar=dominant_meter,
                )
            )

    bar_offset = 1 if first_downbeat > 0 else 0
    for bar_pos, start_idx in enumerate(downbeat_indices):
        next_start = (
            downbeat_indices[bar_pos + 1] if bar_pos + 1 < len(downbeat_indices) else len(beats)
        )
        raw_len = next_start - start_idx
        is_last_bar = bar_pos + 1 == len(downbeat_indices)
        bar_meter = (
            dominant_meter
            if is_last_bar and raw_len < dominant_meter
            else max(1, min(raw_len, MAX_BAR_BEATS))
        )
        for offset in range(raw_len):
            beat_idx = start_idx + offset
            markers.append(
                BeatMarker(
                    time=round(beats[beat_idx], 4),
                    beat_in_bar=offset + 1,
                    bar_index=bar_offset + bar_pos,
                    is_downbeat=offset == 0,
                    local_bpm=local_bpms[beat_idx],
                    beats_per_bar=bar_meter,
                )
            )

    return tuple(markers)


def _build_tempo_segments(markers: Sequence[BeatMarker]) -> tuple[TempoSegment, ...]:
    if not markers:
        return ()

    bars: list[list[BeatMarker]] = []
    for marker in markers:
        if not bars or bars[-1][0].bar_index != marker.bar_index:
            bars.append([marker])
        else:
            bars[-1].append(marker)

    segments: list[TempoSegment] = []
    seg_bars: list[list[BeatMarker]] = [bars[0]]

    for bar in bars[1:]:
        current_bpm = _mean_bar_bpm(seg_bars)
        candidate_bpm = _mean_bar_bpm([bar])
        same_meter = (
            seg_bars[0][0].beats_per_bar == bar[0].beats_per_bar
            and seg_bars[0][0].beat_unit == bar[0].beat_unit
        )
        within_bpm = abs(candidate_bpm - current_bpm) < SEGMENT_BPM_DELTA_THRESHOLD
        if same_meter and within_bpm:
            seg_bars.append(bar)
            continue
        segments.append(_finalize_segment(seg_bars))
        seg_bars = [bar]

    segments.append(_finalize_segment(seg_bars))
    return tuple(segments)


def _mean_bar_bpm(bars: Sequence[Sequence[BeatMarker]]) -> float:
    bpms = [m.local_bpm for bar in bars for m in bar]
    return float(np.median(bpms)) if bpms else 0.0


def _finalize_segment(bars: Sequence[Sequence[BeatMarker]]) -> TempoSegment:
    all_markers = [m for bar in bars for m in bar]
    return TempoSegment(
        start_time=all_markers[0].time,
        end_time=all_markers[-1].time,
        start_bar=bars[0][0].bar_index,
        end_bar=bars[-1][0].bar_index,
        average_bpm=round(float(np.median([m.local_bpm for m in all_markers])), 1),
        beats_per_bar=bars[0][0].beats_per_bar,
        beat_unit=bars[0][0].beat_unit,
    )


def _compute_tempo_stats(
    markers: Sequence[BeatMarker], segments: Sequence[TempoSegment]
) -> tuple[float, float, float, bool, int]:
    bpms = np.asarray([m.local_bpm for m in markers], dtype=np.float64)
    median_bpm = round(float(np.median(bpms)), 1)
    p10 = float(np.percentile(bpms, 10))
    p90 = float(np.percentile(bpms, 90))
    min_bpm = round(float(np.min(bpms)), 1)
    max_bpm = round(float(np.max(bpms)), 1)
    is_variable = (p90 - p10) >= VARIABLE_TEMPO_SPREAD_BPM or len(segments) > 1
    dominant_meter = Counter(m.beats_per_bar for m in markers if m.is_downbeat).most_common(1)
    meter = dominant_meter[0][0] if dominant_meter else DEFAULT_BEATS_PER_BAR
    return median_bpm, min_bpm, max_bpm, is_variable, meter
