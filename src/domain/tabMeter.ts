import type { TabSelectionRange } from './tabBuilder';
import type { TabBar, TabBeatType, TabColumn, TabNote } from './tabModel';
import { createEmptyBar, isBlankBar, previousNonBlankBar, reindexBars, splitRestSteps } from './tabBars';

type BarRange = Pick<TabSelectionRange, 'startBar' | 'endBar'>;
type Tracks = readonly (readonly TabBar[])[];
interface Meter {
  beats: number;
  beatType: TabBeatType;
  stepsPerBeat?: number;
}

export function selectionMeter(bars: readonly TabBar[], { startBar, endBar }: BarRange): string {
  const beats = bars[startBar]?.beats ?? 4;
  const unit = bars[startBar]?.beatType ?? 4;
  for (let i = startBar + 1; i <= endBar; i++) {
    const bar = bars[i];
    if ((bar?.beats ?? 4) !== beats || (bar?.beatType ?? 4) !== unit) return '';
  }
  return `${beats}/${unit}`;
}

type RebarResult =
  | { ok: false; reason: 'tabs.meterTooDense' | 'tabs.meterConflict' }
  | { ok: true; tracks: TabBar[][]; endBar: number };

const conflict = { ok: false, reason: 'tabs.meterConflict' } as const;
const tooDense = { ok: false, reason: 'tabs.meterTooDense' } as const;

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

// Every source column must have an exact address on the new grid. Use one
// grid per segment for ALL tracks so even a muted track can later lead playback.
function gridSize(tracks: Tracks, start: number, end: number, meter: Meter) {
  if (meter.stepsPerBeat) return meter.beats * meter.stepsPerBeat;
  let grid = meter.beats;
  for (const track of tracks) {
    for (let i = start; i <= end; i++) {
      const bar = track[i];
      if (!bar) continue;
      if (!Number.isInteger(bar.stepsPerBar) || bar.stepsPerBar < 1 || (bar.beats ?? 4) < 1) return NaN;
      const numerator = (bar.beats ?? 4) * meter.beatType;
      const denominator = (bar.beatType ?? 4) * bar.stepsPerBar * meter.beats;
      const divisor = denominator / gcd(numerator, denominator);
      grid *= divisor / gcd(grid, divisor);
      if (grid > 4096) return grid;
    }
  }
  return grid;
}

function startsSection(bar?: TabBar) {
  return bar && (bar.section || bar.bpm || bar.repeatStart || bar.volta || bar.keySignature ||
    bar.tripletFeel || bar.anacrusis || bar.freeTime || bar.tempoRamp || bar.fermata || bar.roadmap);
}

function endsSection(bar?: TabBar) {
  return bar && (bar.repeatEnd || bar.doubleBarline || bar.volta || bar.anacrusis ||
    bar.freeTime || bar.tempoRamp || bar.fermata || bar.roadmap);
}

interface Event {
  column: TabColumn;
  at: number;
  scale: number;
}

function continuation({ stringIndex, fret, midiNote }: TabNote, durationSteps: number): TabNote {
  return { stringIndex, fret, midiNote, durationSteps, tied: true };
}

// Playback carries voices ending on a barline through completely blank measures.
// Make those holds explicit before new barlines and closing rests erase their meaning.
function expandSustains(track: readonly TabBar[], start: number, end: number): TabBar[] {
  const bars = [...track];
  let previous = previousNonBlankBar(bars, start);
  // Include the following measure for the outgoing tie check. It stays outside the edit.
  for (let index = start; index <= end + 1 && index < bars.length; index++) {
    const bar = bars[index]!;
    if (!isBlankBar(bar)) {
      previous = index;
      continue;
    }
    const from = bars[previous];
    if (!from) continue;
    const notes = from.columns.flatMap(c => c.notes
      .filter(note => c.stepInBar + (note.durationSteps ?? 1) === from.stepsPerBar)
      .map(note => continuation(note, bar.stepsPerBar)));
    if (notes.length) {
      const columns = [...bar.columns];
      columns[0] = { ...columns[0]!, notes };
      bars[index] = { ...bar, columns };
    }
    previous = index;
  }
  return bars;
}

function timedEvents(
  bars: readonly TabBar[], start: number, end: number, grid: number, meter: Meter, repair: boolean,
) {
  const events: Event[] = [];
  let offset = 0;
  let length = 0;
  const voiceEnds = new Map<number, number>();
  for (let index = start; index <= end; index++) {
    const bar = bars[index]!;
    const numerator = grid * (bar.beats ?? 4) * meter.beatType;
    const scale = numerator / ((bar.beatType ?? 4) * bar.stepsPerBar * meter.beats);
    let shift = 0;
    for (const column of bar.columns) {
      const { notes, restDurationSteps: rest } = column;
      if (!notes.length && !rest && !column.isPalmMuted && !column.pickStroke && !column.dynamic &&
          !column.chordName && !column.brush && !column.annotation && !column.lyric && !column.hairpin) continue;
      const original = offset + column.stepInBar * scale;
      // Bar Arranger can repair a same-string overlap. A meter edit never moves
      // a valid polyphonic attack to the end of an unrelated sustained note.
      for (const note of notes) {
        const overlap = (voiceEnds.get(note.stringIndex) ?? 0) - original;
        if (overlap > shift && !repair) return;
        shift = Math.max(shift, overlap);
      }
      const at = original + shift;
      if (!Number.isSafeInteger(at) || at < 0 || (notes.length && rest)) return;
      for (const note of notes) {
        const duration = (note.durationSteps ?? 1) * scale;
        if (!Number.isSafeInteger(duration) || duration <= 0) return;
        voiceEnds.set(note.stringIndex, at + duration);
        length = Math.max(length, at + duration);
      }
      if (rest && (rest < 0 || !Number.isSafeInteger(rest * scale))) return;
      length = Math.max(length, at + (rest ? rest * scale : 1));
      events.push({ at, column, scale });
    }
    // Empty space between attacks is music. Only the unused tail of the
    // final bar can be replaced with the new meter's closing rests.
    length = Math.max(length, offset + 1);
    offset += bar.stepsPerBar * scale + shift;
  }
  return { events, length };
}

function writeEvents(bars: TabBar[], events: Event[], grid: number): boolean {
  function write(at: number, duration: number, note?: TabNote) {
    let remaining = duration;
    while (remaining > 0) {
      const step = at % grid;
      const column = bars[Math.floor(at / grid)]!.columns[step]!;
      const part = Math.min(remaining, grid - step);
      if (column.restDurationSteps) return false;
      if (note) {
        if (column.notes.some(n => n.stringIndex === note.stringIndex)) return false;
        column.notes.push(remaining !== duration
          ? continuation(note, part)
          : { ...note, durationSteps: part });
      } else {
        if (column.notes.length) return false;
        column.restDurationSteps = part;
      }
      remaining -= part;
      at += part;
    }
    return true;
  }

  for (const { column, at, scale } of events) {
    const { notes, restDurationSteps, ...marks } = column;
    const dest = bars[Math.floor(at / grid)]!.columns[at % grid]!;
    // IDs and positions are assigned once, after splicing in the new bars.
    Object.assign(dest, marks);
    for (const note of notes) {
      if (!write(at, (note.durationSteps ?? 1) * scale, note)) return false;
    }
    if (restDurationSteps && !write(at, restDurationSteps * scale)) return false;
  }

  for (const bar of bars) {
    let covered = 0;
    for (let i = 0; i <= grid; i++) {
      const col = bar.columns[i];
      if (col && !col.notes.length && !col.restDurationSteps) continue;
      if (i > covered) {
        for (const rest of splitRestSteps(covered, i, bar)) {
          bar.columns[rest.step]!.restDurationSteps = rest.durationSteps;
        }
      }
      if (!col) break;
      covered = Math.max(covered, i + (col.restDurationSteps ?? 0));
      for (const note of col.notes) covered = Math.max(covered, i + note.durationSteps!);
    }
  }
  return true;
}

/**
 * Reposition barlines on a common musical timeline. Split at structural marks
 * on ANY part, padding every part to the same downbeat before continuing.
 * No inputs are mutated, including when an exact conversion is impossible.
 */
export function rebarScore(
  source: Tracks, { startBar, endBar }: BarRange, meter: Meter, repair = false,
): RebarResult {
  if (!source.length || !Number.isInteger(startBar) || !Number.isInteger(endBar) ||
      startBar < 0 || endBar < startBar || !Number.isInteger(meter.beats) ||
      meter.beats < 1 || meter.beats > 128 || source.every(track => track.length <= endBar)) return conflict;
  // Imported parts can end early. Supply silent measures up to the edited
  // downbeat instead of skipping that part or deleting another part's tail.
  const tracks = source.map(track => {
    const padded = expandSustains(track, startBar, endBar);
    while (padded.length <= endBar) {
      const i = padded.length;
      const template = source.find(part => part[i])![i]!;
      padded.push(createEmptyBar(i, template.beats, template.stepsPerBar, template));
    }
    return padded;
  });
  const output = tracks.map(track => track.slice(0, startBar));
  let columns = 0;
  let start = startBar;
  for (let end = start; end <= endBar; end++) {
    const reference = tracks[0]![end]!;
    for (const track of tracks) {
      const bar = track[end]!;
      if ((bar.beats ?? 4) * (reference.beatType ?? 4) !==
          (reference.beats ?? 4) * (bar.beatType ?? 4)) return conflict;
    }
    if (end < endBar && !tracks.some(track => endsSection(track[end]) || startsSection(track[end + 1]))) continue;
    const grid = gridSize(tracks, start, end, meter);
    if (!Number.isSafeInteger(grid) || grid < 1 || grid > 4096) return tooDense;
    // Repairing an overlap by moving one part would displace it against the others.
    const parts = tracks.map(track => timedEvents(track, start, end, grid, meter, repair && tracks.length === 1));
    let length = 0;
    let empty = true;
    for (const part of parts) {
      if (!part) return conflict;
      length = Math.max(length, part.length);
      if (part.events.length) empty = false;
    }
    const count = empty ? end - start + 1 : Math.ceil(length / grid);
    // Bound expansion of incompatible imported subdivisions before allocating.
    columns += count * grid;
    if (columns > 250_000) return tooDense;
    for (const [i, track] of tracks.entries()) {
      const first = track[start]!;
      const last = track[end]!;
      const bars = Array.from({ length: count }, (_, index) => {
        const bar = createEmptyBar(index, meter.beats, grid, { beatType: meter.beatType });
        if (index === 0) {
          bar.section = first.section;
          bar.bpm = first.bpm;
          bar.repeatStart = first.repeatStart;
          bar.keySignature = first.keySignature;
          bar.tripletFeel = first.tripletFeel;
          bar.anacrusis = first.anacrusis;
          if (first.roadmap === 'segno' || first.roadmap === 'coda') bar.roadmap = first.roadmap;
        }
        bar.volta = first.volta;
        bar.freeTime = first.freeTime;
        bar.tempoRamp = first.tempoRamp;
        if (index === count - 1) {
          bar.repeatEnd = last.repeatEnd;
          bar.doubleBarline = last.doubleBarline;
          bar.fermata = last.fermata;
          if (last.roadmap !== 'segno' && last.roadmap !== 'coda') bar.roadmap = last.roadmap;
        }
        return bar;
      });
      if (!writeEvents(bars, parts[i]!.events, grid)) return conflict;
      // Padding before a protected boundary must not disconnect an outgoing
      // tie. Its continuation would be silent on playback.
      const incoming = track[end + 1]?.columns[0]?.notes;
      if (incoming?.some(n => n.tied && !bars.at(-1)!.columns.some(c =>
        c.notes.some(prev => prev.stringIndex === n.stringIndex && prev.fret === n.fret &&
          c.stepInBar + (prev.durationSteps ?? 1) === grid)))) return conflict;
      for (const bar of bars) output[i]!.push(bar);
    }
    start = end + 1;
  }
  return {
    ok: true,
    endBar: output[0]!.length - 1,
    tracks: output.map((next, i) =>
      reindexBars(next.concat(source[i]!.slice(endBar + 1)), tracks[i]![0]?.barNumber)),
  };
}
