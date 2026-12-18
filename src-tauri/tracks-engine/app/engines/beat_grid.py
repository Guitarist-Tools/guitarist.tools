"""Project timestamped corrections onto a playback map, without changing detected audio."""

from __future__ import annotations

from bisect import bisect_left
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from itertools import accumulate, pairwise
from statistics import median

from app.engines.beat_pattern import WrittenPhrase, learn_phrase, project_loop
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
    BeatUnit,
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


@dataclass(frozen=True)
class _BarExample:
    """Completed bars used as guidance, never as new persistent pins."""

    starts: tuple[int, ...]
    phase_origin: int
    period: int
    offsets: frozenset[int]
    units: dict[int, BeatUnit]
    reliable_detector: bool
    phrase: WrittenPhrase | None

    def cost(self, index: int, begin: int) -> float:
        # Restart the learned phrase on the exit from a later explicit meter.
        anchor = self.starts[0] if index < self.starts[0] else self.phase_origin
        if begin > self.starts[-1]:
            anchor = begin
        on_pattern = (index - anchor) % self.period in self.offsets
        # A detector that agrees inside the example can also locate changes
        # outside it. Otherwise prefer the corrected pattern over its phase.
        weight = 0.45 if self.reliable_detector else 1.65
        return -weight if on_pattern else weight


def _learn_bars(
    request: BeatGridRequest,
    times: list[float],
    pulses: list[GridPulse],
    starts: dict[int, GridMeter],
    detected: set[float],
    left: int,
    right: int,
) -> _BarExample | None:
    """Interpret consecutive corrections in a loop or a freshly cleared section."""
    if not request.grid.rebuild_bars and request.example_start is None:
        return None
    begin, end = left, right
    loop = request.example_start is not None and request.example_end is not None
    if request.example_start is not None and request.example_end is not None:
        begin = bisect_left(times, request.example_start - 0.001)
        end = bisect_left(times, request.example_end - 0.001)
        if not left <= begin < end <= right or abs(times[begin] - request.example_start) > 0.001:
            return None
        if end < len(times) and abs(times[end] - request.example_end) > 0.001:
            return None

    anchors = [
        i for i in range(begin, end)
        if (pulses[i].pinned and pulses[i].downbeat) or i in starts
    ]
    if not anchors or (loop and anchors[0] != begin):
        return None
    # A single-bar signature also states where that bar ends. Do not treat an
    # arbitrary loop endpoint or a partial last bar as a time signature.
    ends = [
        i + starts[i].pulse_count for i, limit in zip(anchors, [*anchors[1:], end])
        if i in starts and starts[i].one_bar and i + starts[i].pulse_count <= limit
    ]
    anchors = sorted(set(anchors + ends))
    if loop and anchors[-1] < end and end < len(times):
        widths = {b - a for a, b in pairwise(anchors)}
        finish = pulses[end]
        width = end - anchors[-1]
        supported = width in widths or finish.source_time in detected
        is_start = finish.downbeat if finish.pinned else supported
        last = starts.get(anchors[-1])
        if is_start and (2 <= width <= MAX_BAR_BEATS or (width == 1 and last and last.pulse_count == 1)):
            anchors.append(end)

    lengths = [b - a for a, b in pairwise(anchors)]
    if len(lengths) < 2 or any(
        not 2 <= width <= MAX_BAR_BEATS and not (
            width == 1 and a in starts and starts[a].pulse_count == 1
        )
        for a, width in zip(anchors, lengths)
    ):
        return None

    # Derive the shortest repeating phrase. An isolated short exception is
    # retained in the example, but is not a reason to add one every cycle.
    counts = Counter(lengths)
    pattern = lengths if max(lengths) <= 3 else [
        width for width in lengths if width > 3 or counts[width] > 1
    ]
    # Keep the phase of a partially demonstrated repeat. A skipped exception
    # shifts subsequent bars by its length.
    phase_origin = anchors[-1] - sum(pattern)
    for size in range(1, min(len(pattern), 17)):
        if pattern[size:] == pattern[:-size]:
            pattern = pattern[:size]
            break
    observed = {
        i for i in range(anchors[0], anchors[-1]) if pulses[i].source_time in detected
    }
    truth = set(anchors[:-1])
    reliable = len(truth & observed) >= 0.7 * len(truth | observed)
    units = {
        meter.beats: meter.unit
        for i, meter in starts.items()
        if i in truth and meter.pulse == "unit" and meter.beats in pattern
    }
    return _BarExample(
        tuple(anchors), phase_origin, sum(pattern), frozenset(accumulate(pattern[:-1], initial=0)),
        units, reliable, learn_phrase(anchors, times, starts, reliable) if loop else None,
    )


def _infer_barlines(
    pulses: list[GridPulse], detected: set[float], dominant: int,
    begin: int, example: _BarExample | None,
) -> set[int] | None:
    """Find a least-cost sequence of bar starts in one unmetered section.

    The state at a pulse is indexed by the preceding bar length. Crossing a
    pinned downbeat or starting on a pinned weak beat is forbidden. Evidence
    for unpinned starts comes from the audio, corrected phase and local meter.
    """
    n = len(pulses)
    locked = {i for i, p in enumerate(pulses) if p.pinned}
    strong = {i for i in locked if pulses[i].downbeat}
    if pulses[0].unmetered_downbeat is not None and pulses[0].downbeat:
        locked.add(0)
        strong.add(0)
    if example:
        # Locks inside the example are temporary. Only the user's own pins
        # are serialized, including explicitly pinned weak beats.
        demonstrated = set(example.starts)
        for i in range(max(0, example.starts[0] - begin), min(n, example.starts[-1] - begin + 1)):
            if i not in locked:
                locked.add(i)
                if i + begin in demonstrated:
                    strong.add(i)
    pins = sorted(strong)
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
    extend_phase = not example and not changes and bool(pins) and regular and len(gaps) <= 1
    preferred = next(iter(gaps)) if extend_phase and gaps else dominant
    if example and not example.reliable_detector:
        preferred = _infer_dominant_meter(example.starts)

    # Each entry holds (cumulative cost, preceding state). A zero length
    # seeds the first barline after a possible pickup.
    paths: list[dict[int, tuple[float, int]]] = [{} for _ in range(n + 1)]
    for i in range(min(n, MAX_BAR_BEATS)):
        if i in strong or i not in locked:
            paths[i][0] = (0.2 * i, 0)
        if i in strong:
            break

    for start in range(n):
        if not paths[start]:
            continue
        onset_cost = -1.25 if start in observed else 0.5
        if example:
            onset_cost += example.cost(begin + start, begin)
        elif extend_phase:
            k = bisect_left(pins, start)
            anchor = min(pins[max(0, k - 1):k + 1], key=lambda idx: abs(idx - start))
            weight = (1.4 if gaps else 1.05) / (1 + abs(start - anchor) / 48)
            onset_cost += -weight if (start - anchor) % preferred == 0 else weight

        for end in range(start + 1, min(start + MAX_BAR_BEATS, n) + 1):
            if end in locked and end not in strong:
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
            if end in strong:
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


def _meter_spans(
    meters: dict[int, GridMeter], left: int, right: int
) -> Iterator[tuple[int, int, GridMeter | None]]:
    """One-bar exceptions interrupt (rather than replace) the prevailing meter."""
    cuts = sorted({left, right, *(i for i in meters if left < i < right)})
    active = None
    for start, stop in pairwise(cuts):
        meter = meters.get(start)
        if meter and meter.one_bar:
            end = min(stop, start + meter.pulse_count)
            yield start, end, meter
            start = end
        elif meter:
            active = meter
        if start < stop:
            yield start, stop, active


def _resolve_pulses(
    request: BeatGridRequest, detected: set[float], dominant: int
) -> tuple[BeatGrid, dict[int, GridMeter], list[str], bool]:
    grid = request.grid
    times = [p.time for p in grid.pulses]
    meters = {bisect_left(times, m.time): m for m in grid.meters}
    edges = {bisect_left(times, t) for t in (*grid.boundaries, *grid.section_edges)}
    cuts = sorted({0, len(times), *edges})
    # Restore the underlying barlines before applying the current signatures.
    # This also handles removing a saved one-bar override or adding a boundary.
    pulses = [
        p if p.unmetered_downbeat is None else p.model_copy(update={
            "downbeat": p.downbeat if p.pinned else p.unmetered_downbeat,
            "unmetered_downbeat": None,
        })
        for p in grid.pulses
    ]
    conflicts: list[str] = []
    assigned: dict[int, GridMeter] = {}
    example_used = False
    projection = None
    for left, right in pairwise(cuts):
        example = (
            _learn_bars(request, times, pulses, meters, detected, left, right)
            if request.reanalyze else None
        )
        if example:
            example_used = request.example_start is not None
            # A new example supersedes learned notation in this section, even
            # when the new bar starts on a pulse shared by both patterns.
            for i in range(left, right):
                if pulses[i].inferred_unit is not None:
                    pulses[i] = pulses[i].model_copy(update={
                        "inferred_unit": None, "inferred_meter": None,
                    })
            if example.phrase:
                fitted = project_loop(example.phrase, pulses, meters, detected, left, right)
                if fitted:
                    stop, proposed, overrides = fitted
                    meters.update(overrides)
                    projection = example.phrase.anchors[-1], stop, proposed
        for start, stop, meter in _meter_spans(meters, left, right):
            # The fitted range is checked against pins in written time below.
            if projection and projection[0] <= start < projection[1]:
                continue
            if meter:
                width = meter.pulse_count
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
                        "unmetered_downbeat": p.downbeat,
                    })
                continue

            # The first pulse after an isolated exception starts a new bar.
            # Keep its prior state so clearing that meter remains reversible.
            after_meter = start > left and start - 1 in assigned
            if after_meter and not pulses[start].pinned:
                p = pulses[start]
                pulses[start] = p.model_copy(update={
                    "downbeat": True, "unmetered_downbeat": p.downbeat,
                })
            if not request.reanalyze:
                continue
            starts = _infer_barlines(pulses[start:stop], detected, dominant, start, example)
            if starts is None:
                conflicts.append(f"No bar pattern fits the pinned beats near {times[start]:.3f}s.")
                continue
            for i in range(start, stop):
                downbeat = i - start in starts
                pulses[i] = pulses[i].model_copy(update={
                    "downbeat": downbeat,
                    "inferred_unit": pulses[i].inferred_unit if downbeat else None,
                })
            if example and example.units:
                bars = [*(start + i for i in sorted(starts)), stop]
                for a, b in pairwise(bars):
                    unit = example.units.get(b - a)
                    if unit:
                        pulses[a] = pulses[a].model_copy(update={"inferred_unit": unit})

    if projection and not conflicts:
        # Apply the proposal through the ordinary save path. Inserted starts
        # can shift every later pulse index, but never a timestamp or a pin.
        start, stop, proposed = projection
        pulses[start:stop] = proposed
        candidate = grid.model_copy(update={"pulses": tuple(pulses), "meters": tuple(meters.values())})
        preview = BeatGridRequest(grid=candidate, revision=request.revision)
        updated, assigned, conflicts, _ = _resolve_pulses(preview, detected, dominant)
        return updated, assigned, conflicts, example_used
    return grid.model_copy(update={"pulses": tuple(pulses)}), assigned, conflicts, example_used


def _written_beats(
    pulses: tuple[GridPulse, ...], assigned: dict[int, GridMeter], duration: float, rebuilding: bool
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
        inferred = pulses[start].inferred_meter
        if not meter and not pickup and inferred and inferred.pulse_count == end - start:
            meter = inferred
        unmeasured = rebuilding and not meter and (
            pickup or end == len(pulses) or end - start > MAX_BAR_BEATS
        )
        if unmeasured:
            # Keep a safe count-in fallback without inventing a song-length
            # measure or any intermediate barlines in the cleared section.
            size = fallback
        elif meter:
            size = meter.beats
            groups = set(accumulate(meter.groups, initial=0))
        else:
            size = end - start
            if pickup or (end == len(pulses) and size not in lengths):
                size = max(fallback, size + int(pickup))

        position = size - (end - start) if pickup else 0
        for i in range(start, end):
            pulse = pulses[i]
            if unmeasured:
                position = 0 if pulse.downbeat else 1
            units = 1
            if meter and meter.spans:
                units = meter.spans[i - start]
            elif meter and meter.pulse == "group":
                units = meter.groups[i - start]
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
                    beat_unit=meter.unit if meter else (pulses[start].inferred_unit or 4),
                    unmeasured=unmeasured,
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
    grid, assigned, conflicts, example_used = _resolve_pulses(request, detected, dominant)
    rebuilding = grid.rebuild_bars and (not request.reanalyze or bool(conflicts))
    beats = _written_beats(grid.pulses, assigned, current.duration_seconds, rebuilding)
    segments = _build_tempo_segments(beats)
    bpm, low, high, variable, _ = _compute_tempo_stats(beats, segments)
    meters = Counter(
        (b.beats_per_bar, b.beat_unit) for b in beats if b.is_downbeat and not b.unmeasured
    )
    count, unit = meters.most_common(1)[0][0] if meters else (dominant, 4)
    updated = current.model_copy(update={
        "version": 2,
        "original_beats": original,
        "grid": grid.model_copy(update={"rebuild_bars": rebuilding}),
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
    return BeatGridPreview(
        map=updated, conflicts=tuple(conflicts), example_used=example_used and not conflicts,
    )
