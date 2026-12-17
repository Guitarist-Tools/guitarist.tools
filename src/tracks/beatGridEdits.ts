import { buildEffectiveBeats } from './beatMapMath';
import type { SongPracticeMap } from './songMarkersMath';
import type { BeatGrid, BeatMap, GridMeter, GridPulse } from './types';

export function initialBeatGrid(map: BeatMap, practice: SongPracticeMap): BeatGrid {
  const markerTimes = new Map(practice.markers.map(marker => [marker.id, marker.time]));
  const edges = practice.sections.flatMap(s => [s.startMarkerId, s.endMarkerId])
    .map(id => markerTimes.get(id))
    .filter((time): time is number => time != null && time >= 0 && time <= map.duration_seconds);
  const section_edges = [...new Set(edges)].sort((a, b) => a - b);
  if (map.grid) return { ...map.grid, section_edges };
  // Start from exactly what the musician hears, including legacy phase, feel and offset.
  const offset = map.overrides.offset_ms / 1000;
  const sources = new Map(map.beats.map(beat => [Math.max(0, beat.time + offset), beat.time]));
  const pulses = buildEffectiveBeats(map)
    .filter((beat, i, all) => beat.time <= map.duration_seconds && (!i || beat.time > all[i - 1]!.time))
    .map(beat => ({
      time: beat.time, downbeat: beat.isDownbeat, pinned: false,
      source_time: sources.get(beat.time) ?? null,
    }));
  return { pulses, meters: [], boundaries: [], section_edges };
}

export function nearestPulse(pulses: readonly GridPulse[], time: number): number {
  let best = 0;
  for (let i = 1; i < pulses.length; ++i) {
    if (Math.abs(pulses[i]!.time - time) < Math.abs(pulses[best]!.time - time)) best = i;
  }
  return best;
}

export function parseBeatTime(input: string): number | null {
  const match = /^(?:(\d+):([0-5]\d)|(\d+))(\.\d{1,3})?$/.exec(input.trim());
  if (!match) return null;
  return Number(match[1] ?? 0) * 60 + Number((match[2] ?? match[3]) + (match[4] ?? ''));
}

export function movePulse(grid: BeatGrid, index: number, time: number, duration: number): BeatGrid {
  const pulse = grid.pulses[index];
  if (!pulse || !Number.isFinite(time) || time < 0 || time > duration || time === pulse.time ||
    (index > 0 && time <= grid.pulses[index - 1]!.time) ||
    (index + 1 < grid.pulses.length && time >= grid.pulses[index + 1]!.time)) return grid;
  return {
    ...grid,
    pulses: grid.pulses.map((p, i) => i === index ? { ...p, time } : p),
    meters: grid.meters.map(m => m.time === pulse.time ? { ...m, time } : m),
    boundaries: grid.boundaries.map(t => t === pulse.time ? time : t),
  };
}

export function insertPulse(grid: BeatGrid, time: number): BeatGrid {
  if (grid.pulses.some(p => Math.abs(p.time - time) < 0.001)) return grid;
  const pulse = { time, downbeat: false, pinned: false, source_time: null };
  return { ...grid, pulses: [...grid.pulses, pulse].sort((a, b) => a.time - b.time) };
}

export function removePulse(grid: BeatGrid, index: number): BeatGrid {
  if (grid.pulses.length <= 2) return grid;
  const time = grid.pulses[index]!.time;
  return {
    ...grid,
    pulses: grid.pulses.filter((_, i) => i !== index),
    meters: grid.meters.filter(m => m.time !== time),
    boundaries: grid.boundaries.filter(t => t !== time),
  };
}

export function setBarline(grid: BeatGrid, index: number, downbeat: boolean, pinned = true): BeatGrid {
  return { ...grid, pulses: grid.pulses.map((p, i) => i === index
    ? { ...p, pinned, downbeat, unmetered_downbeat: downbeat } : p) };
}

export function moveBarline(grid: BeatGrid, from: number, to: number): BeatGrid {
  if (from === to) return grid;
  const start = grid.pulses[from]!.time;
  const time = grid.pulses[to]!.time;
  const meter = grid.meters.find(m => m.time === start);
  const moved = setBarline(setBarline(grid, from, false), to, true);
  if (!meter) return moved;
  if (grid.meters.some(m => m.time === time)) return grid;
  return { ...moved, meters: grid.meters.map(m => m === meter ? { ...m, time } : m)
    .sort((a, b) => a.time - b.time) };
}

export function meterAt(grid: BeatGrid, time: number): GridMeter | undefined {
  const last = grid.meters.filter(m => m.time <= time).at(-1);
  if (!last || [...grid.boundaries, ...grid.section_edges].some(t => t > last.time && t <= time)) return;
  return last;
}

// Locate the first engine-reported pin conflict without parsing its message.
export function findMeterConflict(grid: BeatGrid) {
  for (let pin = 0; pin < grid.pulses.length; pin++) {
    const pulse = grid.pulses[pin]!;
    if (!pulse.pinned) continue;
    const meter = meterAt(grid, pulse.time);
    if (!meter) continue;
    const start = grid.pulses.findIndex(p => p.time === meter.time);
    const width = meter.pulse === 'group' ? meter.groups.length : meter.beats;
    if (start >= 0 && pulse.downbeat !== ((pin - start) % width === 0)) {
      return { pin, start, meter };
    }
  }
}

export function defaultGroups(beats: number, unit: number): number[] {
  if (beats === 7) return [2, 2, 3];
  if (beats === 5) return [3, 2];
  if (unit === 8 && beats % 3 === 0) return Array<number>(beats / 3).fill(3);
  return [beats];
}

export function parseGroups(text: string, beats: number): number[] | null {
  if (!/^\s*\d+(\s*\+\s*\d+)*\s*$/.test(text)) return null;
  const sizes = text.split('+').map(Number);
  return sizes.every(n => n > 0) && sizes.reduce((a, b) => a + b, 0) === beats ? sizes : null;
}

export function patternFor(groups: readonly number[]): GridMeter['accents'] {
  return groups.flatMap(n => Array.from({ length: n }, (_, i) => i ? 'normal' as const : 'accent' as const));
}

export function changeMeter(grid: BeatGrid, time: number, meter?: GridMeter): BeatGrid {
  const meters = grid.meters.filter(m => m.time !== time);
  if (meter) meters.push({ ...meter, time });
  return { ...grid, meters: meters.sort((a, b) => a.time - b.time) };
}
