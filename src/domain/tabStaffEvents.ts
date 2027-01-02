import type { TabBar, TabNote } from './tabModel';
import type { BarColumnGeometry, TabStaffLayout } from './tabSheetLayout';
import { STAFF_STEP, staffPitchY } from './tabStaffLayout';
import {
  finalBarSoundingSpellings,
  measureEvents,
  measureVoiceEvents,
  pitchWriter,
  type ScoreEvent,
} from './transcriptionScore';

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
  voice?: 1 | 2;
  xOffset?: number;
  beamBreakBefore?: boolean;
}

type StaffEventConfig = Pick<TabStaffLayout, 'key' | 'capo' | 'instrument' | 'zoom'>;

const unzoomedStaffEventsCache = new WeakMap<TabBar, Map<string, readonly StaffEvent[]>>();

const VOICE_COLLISION_OFFSET = 9.4;

/** Returns the baseline Y coordinate for a tuplet numeral clearing every event in the group. */
export function computeTupletLabelY(events: readonly StaffEvent[], index: number, count: number): number {
  const first = events[index];
  const end = Math.min(events.length, index + count);
  if (first?.voice === 2) {
    let y = 22;
    for (let i = index; i < end; i++) {
      const e = events[i]!;
      if (e.voice !== 2) continue;
      y = Math.max(y, e.bottom + 14);
      if (e.heads.length > 0 && e.base < 128 && !e.stemUp) {
        y = Math.max(y, e.stemEnd + 11);
      }
    }
    return y;
  }
  let y = -22;
  for (let i = index; i < end; i++) {
    const e = events[i]!;
    if (first?.voice === 1 && e.voice !== 1) continue;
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

function eventX(
  event: ScoreEvent,
  bar: TabBar,
  staff: StaffEventConfig,
  geometry: BarColumnGeometry | undefined,
  width: number,
  steps: Map<number, number> | undefined,
  fullRest: boolean,
): number {
  if (!geometry) return 0;
  if (fullRest) return width / 2;
  const i = steps?.get(Math.floor(event.step));
  if (i === undefined) return (width * event.step) / bar.stepsPerBar;
  return (geometry.centers[i]! + (event.step % 1) * geometry.widths[i]!) / staff.zoom;
}

function beamVoiceRun(events: StaffEvent[], forcedStemUp?: boolean): void {
  for (let first = 0; first < events.length;) {
    const start = events[first]!;
    let end = first + 1;
    if (start.flags && start.heads.length) {
      while (end < events.length && !events[end]!.beamBreakBefore && events[end]!.bucket === start.bucket &&
        events[end]!.flags && events[end]!.heads.length) end++;
    }
    const run = events.slice(first, end);
    const top = Math.min(...run.map(e => e.top));
    const bottom = Math.max(...run.map(e => e.bottom));
    const up = forcedStemUp ?? (bottom + top > 0);
    const length = (7 + Math.max(0, ...run.map(e => e.flags - 2))) * STAFF_STEP;
    for (let i = first; i < end; i++) {
      const e = events[i]!;
      e.stemUp = up;
      e.stemEnd = up ? Math.min(0, top - length) : Math.max(0, bottom + length);
      if (i > first) e.beamLeft = Math.min(e.flags, events[i - 1]!.flags);
      if (i + 1 < end) e.beamRight = Math.min(e.flags, events[i + 1]!.flags);
    }
    first = end;
  }
}

function buildStaffEventShell(
  event: ScoreEvent,
  heads: StaffEvent['heads'],
  x: number,
  bar: TabBar,
  beats: number,
  group: number,
  fullRest: boolean,
  voice?: 1 | 2,
): StaffEvent {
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
    ...(voice !== undefined ? { voice } : {}),
    ...(event.beamBreakBefore ? { beamBreakBefore: true } : {}),
  };
}

// Work in unzoomed SVG coordinates. Even a reattack of a sustained chord
// must stay centered over its actual TAB column, including wide chord labels.
export function tabStaffEvents(
  bar: TabBar,
  staff: StaffEventConfig,
  geometry?: BarColumnGeometry,
  prevBar?: TabBar | null,
): StaffEvent[] {
  const hasIncomingTie = Boolean(
    prevBar &&
      bar.columns[0]?.stepInBar === 0 &&
      bar.columns[0].notes.some(n => n.tied && !n.dead),
  );
  const cacheKey = !geometry && !hasIncomingTie ? `${staff.key.id}:${staff.capo}:${staff.instrument}` : undefined;
  if (cacheKey) {
    const cached = unzoomedStaffEventsCache.get(bar)?.get(cacheKey);
    if (cached) return cached as StaffEvent[];
  }
  const prevTiedSpellings =
    hasIncomingTie && prevBar ? finalBarSoundingSpellings(prevBar, staff.key, staff.capo) : undefined;
  const pitch = pitchWriter(staff.key, staff.capo, bar, prevTiedSpellings);
  const beats = bar.beats ?? 4;
  const group = (bar.beatType ?? 4) < 8 || beats <= 3 ? 1 : beats % 3 === 0 ? 3 : 2;
  const width = geometry ? geometry.widths.reduce((sum, w) => sum + w, 0) / staff.zoom : 160;
  const steps = geometry ? new Map(bar.columns.map((c, i) => [c.stepInBar, i])) : undefined;

  const storeCached = (events: StaffEvent[]): StaffEvent[] => {
    if (cacheKey) {
      let byKey = unzoomedStaffEventsCache.get(bar);
      if (!byKey) {
        byKey = new Map();
        unzoomedStaffEventsCache.set(bar, byKey);
      }
      byKey.set(cacheKey, events);
    }
    return events;
  };

  const voiceStreams = measureVoiceEvents(bar);
  if (!voiceStreams) {
    const events = measureEvents(bar);
    const result: StaffEvent[] = events.map(event => {
      const rest = !event.notes.length;
      const fullRest = rest && events.length === 1;
      const x = eventX(event, bar, staff, geometry, width, steps, fullRest);
      const heads = event.notes.map(note => {
        const written = pitch(note, event.notes);
        return { note, y: staffPitchY(written, staff.instrument), accidental: written.accidental };
      });
      return buildStaffEventShell(event, heads, x, bar, beats, group, fullRest);
    });
    beamVoiceRun(result);
    return storeCached(result);
  }

  // Share one bar-level pitchWriter in chronological step order so accidentals
  // cancel cleanly across both voices and chromatic neighbors at the same step
  // receive distinct staff positions.
  const allEntries = voiceStreams.flatMap(stream =>
    stream.events.map(event => ({ voice: stream.voice, event })),
  );
  allEntries.sort((a, b) => a.event.step - b.event.step || a.voice - b.voice);

  const notesByStep = new Map<number, TabNote[]>();
  for (const entry of allEntries) {
    if (entry.event.notes.length === 0) continue;
    const list = notesByStep.get(entry.event.step);
    if (list) list.push(...entry.event.notes);
    else notesByStep.set(entry.event.step, [...entry.event.notes]);
  }

  const headsByEvent = new Map<ScoreEvent, StaffEvent['heads']>();
  for (const entry of allEntries) {
    const chordContext = notesByStep.get(entry.event.step) ?? entry.event.notes;
    const heads = entry.event.notes.map(note => {
      const written = pitch(note, chordContext);
      return { note, y: staffPitchY(written, staff.instrument), accidental: written.accidental };
    });
    headsByEvent.set(entry.event, heads);
  }

  const v1Events: StaffEvent[] = [];
  const v2Events: StaffEvent[] = [];
  for (const stream of voiceStreams) {
    const built = stream.events.map(event => {
      const x = eventX(event, bar, staff, geometry, width, steps, false);
      const heads = headsByEvent.get(event) ?? [];
      return buildStaffEventShell(event, heads, x, bar, beats, group, false, stream.voice);
    });
    beamVoiceRun(built, stream.voice === 1);
    if (stream.voice === 1) v1Events.push(...built);
    else v2Events.push(...built);
  }

  // Offset Voice 2 horizontally when its noteheads collide with Voice 1 at the same step
  // (unisons, seconds, or overlapping inner voices).
  const v1ByStep = new Map<number, StaffEvent[]>();
  for (const e1 of v1Events) {
    if (e1.heads.length === 0) continue;
    const list = v1ByStep.get(e1.step);
    if (list) list.push(e1);
    else v1ByStep.set(e1.step, [e1]);
  }
  for (const e2 of v2Events) {
    if (e2.heads.length === 0) continue;
    const sameStep = v1ByStep.get(e2.step);
    if (!sameStep) continue;
    const collides = sameStep.some(e1 =>
      Math.abs(e1.bottom - e2.top) <= STAFF_STEP ||
      e1.heads.some(h1 => e2.heads.some(h2 => Math.abs(h1.y - h2.y) <= STAFF_STEP)),
    );
    if (collides) {
      e2.xOffset = VOICE_COLLISION_OFFSET;
    }
  }

  return storeCached([...v1Events, ...v2Events]);
}
