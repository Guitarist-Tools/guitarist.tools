import { buildPlaybackBarOrder } from '../domain/tabAuthoringOps';
import type { TabBar } from '../domain/tabModel';
import type { SyncedBarTiming } from './tabSyncMath';

/** Only manual edits are persisted. The automatic times can be recomputed. */
export interface TabTimingPin {
  readonly occurrence: number;
  readonly barIndex: number;
  readonly barNumber: number;
  readonly pass: number;
  readonly time: number;
}

export type TabTimingPins = Readonly<Record<string, readonly TabTimingPin[]>>;

export function normalizeTabTimingPins(input: unknown): TabTimingPins {
  const result: Record<string, TabTimingPin[]> = {};
  if (!input || typeof input !== 'object') return result;
  for (const [key, values] of Object.entries(input)) {
    if (!key.startsWith('[') || !Array.isArray(values)) continue;
    const pins: TabTimingPin[] = [];
    let last = -1;
    for (const value of values) {
      if (!value || typeof value !== 'object') continue;
      const { occurrence, barIndex, barNumber, pass, time } = value;
      if (!Number.isInteger(occurrence) || occurrence <= last || !Number.isInteger(barIndex) ||
          barIndex < 0 || !Number.isInteger(barNumber) || !Number.isInteger(pass) || pass < 1 ||
          !Number.isFinite(time) || time < 0 || time <= (pins.at(-1)?.time ?? -1)) continue;
      pins.push({ occurrence, barIndex, barNumber, pass, time });
      last = occurrence;
    }
    if (pins.length) result[key] = pins;
  }
  return result;
}

export interface PlayedBar extends SyncedBarTiming {
  readonly barNumber: number;
  readonly pass: number;
  readonly passes: number;
}

/** The second ending belongs to pass 2 even though it only occurs once. */
export function describePlayedBars(
  bars: readonly TabBar[], timings: readonly SyncedBarTiming[],
): PlayedBar[] {
  const visits = new Map<number, number>();
  const total = new Map<number, number>();
  for (const timing of timings) {
    total.set(timing.bar_index, (total.get(timing.bar_index) ?? 0) + 1);
  }
  return timings.map(timing => {
    const index = timing.bar_index;
    const bar = bars[index];
    const pass = (visits.get(index) ?? 0) + 1;
    visits.set(index, pass);
    return {
      ...timing,
      barNumber: bar?.barNumber ?? (bar?.index ?? index) + 1,
      pass: bar?.volta || pass,
      passes: Math.max(bar?.volta ? 2 : 1, total.get(index) ?? 1),
    };
  });
}

export function estimateTempoTimings(bars: readonly TabBar[], defaultBpm: number): SyncedBarTiming[] {
  let bpm = Math.max(35, Math.min(320, defaultBpm || 120));
  const durations = bars.map(bar => {
    if (bar.bpm && bar.bpm >= 35) bpm = Math.min(320, bar.bpm);
    return Math.max(0.5, bar.beats || 4) * 4 / (bar.beatType || 4) * 60 / bpm;
  });
  let end = 0;
  return buildPlaybackBarOrder(bars).map(index => {
    const start = end;
    end += durations[index]!;
    return { bar_index: index, start_sec: start, end_sec: end };
  });
}

export function pinMatches(pin: TabTimingPin, bars: readonly PlayedBar[], duration: number): boolean {
  const bar = bars[pin.occurrence];
  return !!bar && bar.bar_index === pin.barIndex && bar.barNumber === pin.barNumber &&
    bar.pass === pin.pass && pin.time >= 0 && pin.time < duration;
}

export function setBarStart(
  pins: readonly TabTimingPin[], bars: readonly PlayedBar[], occurrence: number, time: number,
): TabTimingPin[] | null {
  const bar = bars[occurrence];
  if (!bar || !Number.isFinite(time) || time < 0) return null;
  const next = pins.filter(pin => pin.occurrence !== occurrence);
  next.push({ occurrence, time, barIndex: bar.bar_index, barNumber: bar.barNumber, pass: bar.pass });
  next.sort((a, b) => a.occurrence - b.occurrence);
  return next.some((pin, i) => i > 0 && next[i - 1]!.time >= pin.time) ? null : next;
}

/**
 * Interpolate in the matcher's time coordinates. Outside the first and last pins,
 * preserve the local tempo. A negative start represents music before the recording.
 * Clip at seek/loop boundaries only so a partial bar retains its correct beat phase.
 */
export function correctBarTimings(
  bars: readonly PlayedBar[], pins: readonly TabTimingPin[], duration: number,
): readonly PlayedBar[] {
  const points = pins.filter(pin => pinMatches(pin, bars, duration))
    .map(pin => ({ from: bars[pin.occurrence]!.start_sec, to: pin.time }));
  if (!points.length) return bars;
  let i = 0;
  function mapTime(t: number) {
    while (i + 1 < points.length && points[i + 1]!.from <= t) i++;
    const left = points[i]!;
    const right = points[i + 1];
    if (!right || t <= left.from) return left.to + (t - left.from);
    return left.to + (t - left.from) * (right.to - left.to) / (right.from - left.from);
  }
  return bars.map(bar => ({ ...bar, start_sec: mapTime(bar.start_sec), end_sec: mapTime(bar.end_sec) }));
}

export function findPlayedBar(timings: readonly SyncedBarTiming[], time: number): number {
  let low = 0;
  let high = timings.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (timings[mid]!.start_sec <= time + 1e-4) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

/** Stay within this forward run when seeking back, even across the second ending. */
export function pickOccurrence(
  timings: readonly SyncedBarTiming[], barIndex: number, time: number, bars: readonly TabBar[],
): number {
  const current = findPlayedBar(timings, time);
  const active = timings[current];
  if (active && active.end_sec > time) {
    const inRepeat = 'passes' in active
      ? Number(active.passes) > 1
      : bars[active.bar_index]?.volta ||
        timings.some(item => item !== active && item.bar_index === active.bar_index);
    for (let i = current; inRepeat && i >= 0; i--) {
      const index = timings[i]!.bar_index;
      if (index === barIndex) return i;
      if (bars[index]?.repeatStart || (i && timings[i - 1]!.bar_index >= index)) break;
    }
  }
  const next = timings.findIndex((item, index) => index >= current && item.bar_index === barIndex);
  return next >= 0 ? next : timings.findIndex(item => item.bar_index === barIndex);
}
