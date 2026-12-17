"""Project timestamped corrections onto a playback map, without changing detected audio."""

from __future__ import annotations

from bisect import bisect_left
from collections import Counter
from itertools import accumulate, pairwise
from statistics import median

from app.engines.beat_postprocess import (
    MAX_BAR_BEATS,
    _build_tempo_segments,
    _compute_tempo_stats,
    _infer_dominant_meter,
)
from app.errors import JobBusyError, TracksError
from app.models import (
    BeatGrid,
    BeatGridPreview,
    BeatGridRequest,
    BeatMap,
    BeatMapOverrides,
    BeatMarker,
    GridMeter,
    GridPulse,
)


def _corrected_starts(raw: list[int], pins: list[int]) -> dict[int, int]:
    """Estimate local phase shifts where nearby pins agree on the same error."""
    starts = set(raw)
    runs: list[tuple[int, list[int]]] = []
    for pin in pins:
        offset = next((k for k in (0, 1, -1, 2, -2) if pin + k in starts), 0)
        if not runs or runs[-1][0] != offset or pin - runs[-1][1][-1] > MAX_BAR_BEATS:
            runs.append((offset, []))
        runs[-1][1].append(pin)

    changes: dict[int, int] = {}
    for offset, run in runs:
        if not offset or len(run) < 2:
            continue
        first, last = (bisect_left(raw, anchor + offset) for anchor in (run[0], run[-1]))
        lengths = {b - a for a, b in pairwise(raw[first:last + 1])}
        if len(lengths) == 1:
            # Stop at a spacing change (including a return to the correct phase).
            while first and raw[first] - raw[first - 1] in lengths:
                first -= 1
            while last + 1 < len(raw) and raw[last + 1] - raw[last] in lengths:
                last += 1
        else:
            # In changing meters limit extrapolation to nearby bars.
            first = max(0, first - 6)
            last += 6
        changes.update((i, i - offset) for i in raw[first:last + 1])
    return changes


def _infer_barlines(
    pulses: list[GridPulse], detected: set[float], dominant: int
) -> set[int] | None:
    """Find a least-cost sequence of bar starts in one unmetered section.

    The state at a pulse is indexed by the preceding bar length. Crossing a
    pinned downbeat or starting on a pinned weak beat is forbidden. Evidence
    for unpinned starts comes from the audio, corrected phase and local meter.
    """
    pins = [i for i, p in enumerate(pulses) if p.pinned and p.downbeat]
    n = len(pulses)
    raw = [i for i, pulse in enumerate(pulses) if pulse.source_time in detected]
    if len(raw) > 1:
        dominant = _infer_dominant_meter(raw)

    changes = _corrected_starts(raw, pins)
    observed = set(raw)
    observed.update(i for i, pulse in enumerate(pulses) if pulse.downbeat)
    observed.difference_update(changes)
    observed.update(changes.values())

    # Only extend a regular phase when both the pins and detection support it.
    # In mixed meters, preserving local changes is more important than periodicity.
    gaps = {b - a for a, b in pairwise(pins) if 2 <= b - a <= 7}
    regular = sum(b - a == dominant for a, b in pairwise(raw)) >= 0.65 * (len(raw) - 1)
    extend_phase = not changes and bool(pins) and regular and len(gaps) <= 1
    preferred = next(iter(gaps)) if extend_phase and gaps else dominant

    # Each entry holds (cumulative cost, preceding state). A zero length
    # seeds the first barline after a possible pickup.
    paths: list[dict[int, tuple[float, int]]] = [{} for _ in range(n + 1)]
    for i in range(min(n, MAX_BAR_BEATS)):
        if pulses[i].downbeat or not pulses[i].pinned:
            paths[i][0] = (0.2 * i, 0)
        if pulses[i].pinned and pulses[i].downbeat:
            break

    for start in range(n):
        if not paths[start]:
            continue
        onset_cost = -1.25 if start in observed else 0.5
        if extend_phase:
            k = bisect_left(pins, start)
            anchor = min(pins[max(0, k - 1):k + 1], key=lambda idx: abs(idx - start))
            weight = (1.4 if gaps else 1.05) / (1 + abs(start - anchor) / 48)
            onset_cost += -weight if (start - anchor) % preferred == 0 else weight

        for end in range(start + 1, min(start + MAX_BAR_BEATS, n) + 1):
            if end < n and pulses[end].pinned and not pulses[end].downbeat:
                continue
            length = end - start
            # Keep an incomplete final bar. Penalize isolated one-beat bars
            # and unexplained changes, while allowing arbitrary meter shifts.
            partial = end == n and length < preferred
            cost = 0.0 if partial or length == preferred else 0.1 + 0.11 * abs(length - preferred)
            if length == 1 and not partial:
                cost += 3.0
            paths[end][length] = min(
                (score + onset_cost + cost + (0.15 if prev and prev != length and not partial else 0), prev)
                for prev, (score, _) in paths[start].items()
            )
            if end < n and pulses[end].pinned:
                break

    if not paths[n]:
        return set() if n <= MAX_BAR_BEATS and not pins else None
    length = min(paths[n], key=lambda size: paths[n][size][0])
    starts: set[int] = set()
    while length:
        previous = paths[n][length][1]
        n -= length
        starts.add(n)
        length = previous
    return starts


def _resolve_pulses(
    grid: BeatGrid, detected: set[float], dominant: int, reanalyze: bool
) -> tuple[list[GridPulse], dict[int, GridMeter], list[str]]:
    times = [p.time for p in grid.pulses]
    meters = {bisect_left(times, m.time): m for m in grid.meters}
    edges = {bisect_left(times, t) for t in (*grid.boundaries, *grid.section_edges)}
    cuts = sorted({0, len(times), *edges, *meters})
    pulses = list(grid.pulses)
    conflicts: list[str] = []
    assigned: dict[int, GridMeter] = {}
    for start, stop in pairwise(cuts):
        meter = meters.get(start)
        if meter:
            width = len(meter.groups) if meter.pulse == "group" else meter.beats
            clash = next((
                p for i, p in enumerate(pulses[start:stop])
                if p.pinned and p.downbeat != (i % width == 0)
            ), None)
            if clash:
                conflicts.append(
                    f"Pinned beat at {clash.time:.3f}s conflicts with {meter.beats}/{meter.unit} "
                    f"starting at {meter.time:.3f}s."
                )
                continue
            for i in range(start, stop):
                p = pulses[i]
                assigned[i] = meter
                pulses[i] = p.model_copy(update={
                    "downbeat": (i - start) % width == 0,
                    "unmetered_downbeat": p.downbeat if p.unmetered_downbeat is None else p.unmetered_downbeat,
                })
            continue

        # Removing a meter restores the underlying barlines, even after save/reload.
        for i in range(start, stop):
            p = pulses[i]
            if p.unmetered_downbeat is not None:
                pulses[i] = p.model_copy(update={
                    "downbeat": p.downbeat if p.pinned else p.unmetered_downbeat,
                    "unmetered_downbeat": None,
                })
        if reanalyze:
            starts = _infer_barlines(pulses[start:stop], detected, dominant)
            if starts is None:
                conflicts.append(f"No bar pattern fits the pinned beats near {times[start]:.3f}s.")
            else:
                for i in range(start, stop):
                    pulses[i] = pulses[i].model_copy(update={"downbeat": i - start in starts})

    return pulses, assigned, conflicts


def _written_beats(
    pulses: list[GridPulse], assigned: dict[int, GridMeter], duration: float
) -> tuple[BeatMarker, ...]:
    """Expand groups while keeping every physical pulse at its exact timestamp."""
    downbeats = [i for i, p in enumerate(pulses) if p.downbeat]
    fallback = _infer_dominant_meter(downbeats)
    lengths = {b - a for a, b in pairwise(downbeats) if a not in assigned}
    # A boundary may terminate a meter before the next detected downbeat.
    # Treat any intervening unmetered beats as a pickup into that next bar.
    exits = {i + 1 for i in assigned if i + 1 not in assigned}
    bars = sorted({0, len(pulses), *downbeats, *exits})
    beats: list[BeatMarker] = []
    for bar_index, (start, end) in enumerate(pairwise(bars)):
        meter = assigned.get(start)
        pickup = not pulses[start].downbeat
        if meter:
            size = meter.beats
            groups = set(accumulate(meter.groups, initial=0))
        else:
            size = end - start
            if pickup or (end == len(pulses) and size not in lengths):
                size = max(fallback, size + int(pickup))

        position = size - (end - start) if pickup else 0
        for i in range(start, end):
            pulse = pulses[i]
            units = meter.groups[i - start] if meter and meter.pulse == "group" else 1
            if i + 1 < len(pulses):
                step = (pulses[i + 1].time - pulse.time) / units
            else:
                # Extrapolate only the last group, never across a trailing silence.
                step = pulse.time - beats[-1].time
            for offset in range(units):
                time = pulse.time + offset * step
                if offset and time >= duration:
                    break
                beats.append(BeatMarker(
                    time=time,
                    beat_in_bar=position + 1,
                    bar_index=bar_index,
                    is_downbeat=position == 0,
                    local_bpm=60 / step,
                    beats_per_bar=size,
                    beat_unit=meter.unit if meter else 4,
                    accent=meter.accents[position] if meter else None,
                    group_start=bool(meter and position in groups),
                    group_only=bool(meter and meter.clicks == "groups"),
                ))
                position += 1
    # Smooth isolated timing nudges without clipping fast written subdivisions.
    return tuple(
        beat.model_copy(update={
            "local_bpm": round(median(b.local_bpm for b in beats[max(i-1, 0):i+2]), 1)
        })
        for i, beat in enumerate(beats)
    )


def preview_beat_grid(current: BeatMap, request: BeatGridRequest) -> BeatGridPreview:
    """Build an immutable preview from existing evidence and an explicit draft."""
    if request.revision != current.revision:
        raise JobBusyError("The beat grid changed. Reopen it before editing.")
    grid = request.grid
    if grid.pulses[-1].time > current.duration_seconds:
        raise TracksError("Beat is outside the recording.", 422)
    original = current.original_beats if current.grid is not None else current.beats
    detected = {b.time for b in original if b.is_downbeat}
    dominant = _infer_dominant_meter([i for i, b in enumerate(original) if b.is_downbeat])
    pulses, assigned, conflicts = _resolve_pulses(grid, detected, dominant, request.reanalyze)
    beats = _written_beats(pulses, assigned, current.duration_seconds)
    segments = _build_tempo_segments(beats)
    bpm, low, high, variable, _ = _compute_tempo_stats(beats, segments)
    meters = Counter((b.beats_per_bar, b.beat_unit) for b in beats if b.is_downbeat)
    count, unit = meters.most_common(1)[0][0] if meters else (dominant, 4)
    updated = current.model_copy(update={
        "version": 2,
        "original_beats": original,
        "grid": grid.model_copy(update={"pulses": tuple(pulses)}),
        "overrides": BeatMapOverrides(),
        "beats": beats,
        "segments": segments,
        "median_bpm": bpm,
        "min_bpm": low,
        "max_bpm": high,
        "is_variable_tempo": variable,
        "dominant_beats_per_bar": count,
        "dominant_beat_unit": unit,
    })
    return BeatGridPreview(map=updated, conflicts=tuple(conflicts))
