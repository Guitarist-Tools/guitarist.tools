"""Learn a sequence of written meters when markers are sparser than the click."""

from __future__ import annotations

from bisect import bisect_left
from collections import Counter
from dataclasses import dataclass
from itertools import pairwise
from statistics import median

from app.engines.beat_postprocess import MAX_BAR_BEATS
from app.models import GridMeter, GridPulse


@dataclass(frozen=True)
class WrittenPhrase:
    bars: tuple[GridMeter, ...]
    anchors: tuple[int, ...]
    step: float
    reliable: bool


def learn_phrase(
    anchors: list[int], times: list[float], meters: dict[int, GridMeter], reliable: bool,
) -> WrittenPhrase | None:
    """Use actual meter changes, including two different bars with equal pulse counts."""
    bars = tuple(meters[i] for i in anchors[:-1] if i in meters)
    if not 2 <= len(bars) <= 32 or len(bars) != len(anchors) - 1 or anchors[-1] >= len(times):
        return None
    if len({m.unit for m in bars}) != 1 or any(m.beats > MAX_BAR_BEATS for m in bars):
        return None
    steps = [(times[b] - times[a]) / m.beats for (a, b), m in zip(pairwise(anchors), bars)]
    step = median(steps)
    # A partial bar or an ambiguous pulse scale is safer with ordinary inference.
    if any(abs(t / step - 1) > .2 for t in steps):
        return None
    # Preserve all written corrections, but a single short interruption
    # in otherwise longer bars should not be extrapolated indefinitely.
    counts = Counter(m.beats for m in bars)
    if max(counts) > 3:
        bars = tuple(m for m in bars if m.beats > 3 or counts[m.beats] > 1)
    return WrittenPhrase(bars, tuple(anchors), step, reliable)


def _ticks(times: list[float], step: float) -> list[int]:
    """Count written units locally. A tempo change must not cause cumulative drift."""
    ticks = [0]
    for a, b in pairwise(times):
        gap = b - a
        width = round(gap / step)
        if not 1 <= width <= MAX_BAR_BEATS:
            # Do not synthesize a sequence of barlines through a long silence.
            width = 1
        elif abs(gap / width - step) < .2 * step:
            step = .8 * step + .2 * gap / width
        ticks.append(ticks[-1] + width)
    return ticks


def _bar_path(
    phrase: WrittenPhrase, ticks: list[int], pulses: list[GridPulse], detected: set[float],
    fixed_first: bool, last: int,
) -> list[tuple[int, GridMeter]]:
    """Balance the next expected meter against detected starts, allowing short exceptions."""
    bars = phrase.bars
    observed = {t for t, p in zip(ticks, pulses) if p.source_time in detected}
    strong = {t for t, p in zip(ticks, pulses) if p.pinned and p.downbeat}
    weak = {t for t, p in zip(ticks, pulses) if p.pinned and not p.downbeat}
    physical = set(ticks)
    # Cost and backpointer for (written beat, next bar of the example).
    paths: list[dict[int, tuple[float, int, int]]] = [{} for _ in range(last + 1)]
    paths[0][0] = (0., -1, -1)
    best = (float("inf"), 0, 0)
    for start, states in enumerate(paths):
        if not states:
            continue
        for phase, (cost, _, _) in states.items():
            expected = bars[phase].beats
            for width in range(1, MAX_BAR_BEATS + 1):
                end = start + width
                if end > last:
                    # The last bar may be incomplete.
                    best = min(best, (cost + (0. if width <= expected else 1.), start, phase))
                    break
                if fixed_first and start == 0 and width != expected:
                    if end in strong:
                        break
                    continue
                if end in weak:
                    continue
                # Prefer real timestamps, but permit a barline between detected pulses.
                score = cost + (0 if end in physical else .35)
                if end in observed:
                    score -= 1.1 if phrase.reliable else .55
                if width != expected:
                    score += (1.18 if phrase.reliable else 1.65) + .1 * abs(expected - width)
                    if width == 1:
                        score += 2
                    # An inserted short bar need not displace the rest of the pattern.
                    if width <= 3 and score + .05 < paths[end].get(phase, (float("inf"),))[0]:
                        paths[end][phase] = (score + .05, start, phase)
                following = (phase + 1) % len(bars)
                if score < paths[end].get(following, (float("inf"),))[0]:
                    paths[end][following] = (score, start, phase)
                if end in strong:
                    break
    _, start, phase = best
    if best[0] == float("inf"):
        return []
    path = []
    while start >= 0:
        path.append((start, bars[phase]))
        _, start, phase = paths[start][phase]
    return path[::-1]


def suggest_meters(
    phrase: WrittenPhrase, pulses: list[GridPulse], detected: set[float],
    fixed_first: bool, cut: float | None,
) -> list[GridPulse] | None:
    """Only an inferred downbeat needs a new editable marker. Other subdivisions are clicks."""
    if pulses[0].pinned and not pulses[0].downbeat:
        return None
    times = [p.time for p in pulses]
    if cut is not None:
        times.append(cut)
    ticks = _ticks(times, phrase.step)
    last_tick = ticks[-1] - int(cut is not None)
    path = _bar_path(phrase, ticks, pulses, detected, fixed_first, last_tick)
    if not path:
        return None
    proposed = []
    for index, (start, template) in enumerate(path):
        end = path[index + 1][0] if index + 1 < len(path) else start + template.beats
        first, last = bisect_left(ticks, start), bisect_left(ticks, end)
        if index + 1 == len(path):
            last = len(pulses)
            end = ticks[-1] if cut is not None else max(end, ticks[-1] + 1)
        anchors = pulses[first:last]
        positions = ticks[first:last]
        if not positions or positions[0] != start:
            # Interpolate between two real neighbours. Never shift or replace a marker.
            fraction = (start - ticks[first - 1]) / (ticks[first] - ticks[first - 1])
            a, b = times[first - 1], times[first]
            anchors.insert(0, GridPulse(time=a + fraction * (b - a), downbeat=True))
            positions.insert(0, start)
        width = end - start
        if width != template.beats:
            # A different bar length supersedes the example's click pattern for this bar.
            template = template.model_copy(update={
                "beats": width, "groups": (width,),
                "accents": ("accent",) + ("normal",) * (width - 1),
            })
        spans = tuple(b - a for a, b in pairwise([*positions, end]))
        meter = template.model_copy(update={
            "time": anchors[0].time, "one_bar": True, "spans": spans,
        })
        for i, p in enumerate(anchors):
            proposed.append(p.model_copy(update={
                "downbeat": i == 0,
                "inferred_unit": meter.unit if i == 0 else None,
                "inferred_meter": meter if i == 0 else None,
            }))
    return proposed


def project_loop(
    phrase: WrittenPhrase, pulses: list[GridPulse], meters: dict[int, GridMeter],
    detected: set[float], left: int, right: int,
) -> tuple[int, list[GridPulse], dict[int, GridMeter]] | None:
    """Fit clipped one-bar signatures to the demonstrated timing and suggest the continuation."""
    begin = phrase.anchors[-1]
    if any(left <= i <= begin and not meter.one_bar for i, meter in meters.items()):
        return None  # A continuing explicit meter takes precedence.
    stop = min((i for i in meters if i > begin), default=right)
    stop = min(stop, right)
    if begin >= stop:
        return None
    first = meters.get(begin)
    if first and (first.pulse != "unit" or (first.beats, first.unit) != (
        phrase.bars[0].beats, phrase.bars[0].unit,
    )):
        return None
    # Two physical pulses can carry 3+2, 2+2 or 2+3 eighths. Only fit a
    # truncated unit-mode example when its timing accounts for every unit.
    fitted = {}
    for start, end in pairwise(phrase.anchors):
        meter = meters[start]
        if meter.pulse_count == end - start:
            continue
        if meter.pulse != "unit":
            return None
        positions = _ticks([p.time for p in pulses[start:end + 1]], phrase.step)
        if positions[-1] != meter.beats:
            return None
        fitted[start] = meter.model_copy(update={
            "spans": tuple(b - a for a, b in pairwise(positions)),
        })

    cut = pulses[stop].time if stop < len(pulses) else None
    proposed = suggest_meters(phrase, pulses[begin:stop], detected, first is not None, cut)
    if not proposed:
        return None
    # A one-bar override at B still owns its signature, accents and click mode.
    if first:
        inferred = proposed[0].inferred_meter
        if not inferred or inferred.beats != first.beats:
            return None
        fitted[begin] = first.model_copy(update={"spans": inferred.spans})
        proposed[0] = proposed[0].model_copy(update={"inferred_meter": None, "inferred_unit": None})
    return stop, proposed, fitted
