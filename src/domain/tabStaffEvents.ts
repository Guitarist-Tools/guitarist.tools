import type { TabBar, TabNote } from './tabModel';
import type { BarColumnGeometry, TabStaffLayout } from './tabSheetLayout';
import { STAFF_STEP, staffPitchY } from './tabStaffLayout';
import { measureEvents, pitchWriter } from './transcriptionScore';

export interface StaffEvent {
  x: number;
  heads: { note: TabNote; y: number; accidental: string }[];
  top: number;
  bottom: number;
  base: number;
  dots: number;
  flags: number;
  bucket: number;
  step: number;
  tuplet?: string;
  stemUp: boolean;
  stemEnd: number;
  beamLeft: number;
  beamRight: number;
}

type StaffEventConfig = Pick<TabStaffLayout, 'key' | 'capo' | 'instrument' | 'zoom'>;

/** Returns the baseline Y coordinate for a tuplet numeral clearing every event in the group. */
export function computeTupletLabelY(events: readonly StaffEvent[], index: number, count: number): number {
  let y = -22;
  const end = Math.min(events.length, index + count);
  for (let i = index; i < end; i++) {
    const e = events[i]!;
    y = Math.min(y, e.top - 8);
    if (e.heads.length > 0 && e.base < 128 && e.stemUp) {
      y = Math.min(y, e.stemEnd - 4);
    }
  }
  return y;
}

/** Checks whether the preceding bar's final sounding event sustains a matching pitch into beat 1. */
export function barHasIncomingStaffTie(prevBar: TabBar | null | undefined, note: TabNote): boolean {
  if (note.dead) return false;
  if (prevBar === undefined) return true;
  if (prevBar === null) return false;
  const last = measureEvents(prevBar).at(-1);
  if (!last || last.notes.length === 0) return false;
  return last.notes.some(n => !n.dead && n.midiNote === note.midiNote);
}

// Work in unzoomed SVG coordinates. Even a reattack of a sustained chord
// must stay centered over its actual TAB column, including wide chord labels.
export function tabStaffEvents(
  bar: TabBar,
  staff: StaffEventConfig,
  geometry?: BarColumnGeometry,
): StaffEvent[] {
  const pitch = pitchWriter(staff.key, staff.capo);
  const events = measureEvents(bar);
  const beats = bar.beats ?? 4;
  const group = (bar.beatType ?? 4) < 8 || beats <= 3 ? 1 : beats % 3 === 0 ? 3 : 2;
  const width = geometry ? geometry.widths.reduce((sum, w) => sum + w, 0) / staff.zoom : 160;
  const steps = geometry ? new Map(bar.columns.map((c, i) => [c.stepInBar, i])) : undefined;
  const result: StaffEvent[] = events.map(event => {
    const rest = !event.notes.length;
    const fullRest = rest && events.length === 1;
    const i = steps?.get(Math.floor(event.step));
    const x = !geometry
      ? 0
      : fullRest
        ? width / 2
        : i === undefined
          ? (width * event.step) / bar.stepsPerBar
          : (geometry.centers[i]! + (event.step % 1) * geometry.widths[i]!) / staff.zoom;
    const heads = event.notes.map(note => {
      const written = pitch(note, event.notes);
      return { note, y: staffPitchY(written, staff.instrument), accidental: written.accidental };
    });
    const units = fullRest ? 128 : event.units;
    const base = 2 ** Math.floor(Math.log2(units));
    const dots = units === base ? 0 : units === base * 1.5 ? 1 : 2;
    const flags = Math.max(0, Math.log2(32 / base));
    const bucket = Math.floor((event.step / bar.stepsPerBar) * beats / group);
    const top = heads.at(-1)?.y ?? 0;
    const bottom = heads[0]?.y ?? 0;
    return {
      x, heads, top, bottom, base, dots, flags, bucket, step: event.step, tuplet: event.tuplet,
      stemUp: false, stemEnd: 0, beamLeft: 0, beamRight: 0,
    };
  });

  // Beam within beats. Keep a common stem direction and clear the outer notes
  // of a chord, including when a lower voice is held across melody attacks.
  for (let first = 0; first < result.length;) {
    const start = result[first]!;
    let end = first + 1;
    if (start.flags && start.heads.length) {
      while (end < result.length && result[end]!.bucket === start.bucket &&
        result[end]!.flags && result[end]!.heads.length) end++;
    }
    const run = result.slice(first, end);
    const top = Math.min(...run.map(e => e.top));
    const bottom = Math.max(...run.map(e => e.bottom));
    const up = bottom + top > 0;
    const length = (7 + Math.max(0, ...run.map(e => e.flags - 2))) * STAFF_STEP;
    for (let i = first; i < end; i++) {
      const e = result[i]!;
      e.stemUp = up;
      e.stemEnd = up ? Math.min(0, top - length) : Math.max(0, bottom + length);
      if (i > first) e.beamLeft = Math.min(e.flags, result[i - 1]!.flags);
      if (i + 1 < end) e.beamRight = Math.min(e.flags, result[i + 1]!.flags);
    }
    first = end;
  }
  return result;
}
