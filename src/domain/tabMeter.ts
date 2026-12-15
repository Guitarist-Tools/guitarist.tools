import type { TabSelectionRange } from './tabBuilder';
import { MAX_TAB_ANNOTATION_LENGTH, type TabBar, type TabBeatType, type TabColumn, type TabNote } from './tabModel';
import {
  createEmptyBar,
  isBlankBar,
  nextNonBlankBar,
  previousNonBlankBar,
  reindexBars,
  splitRestSteps,
} from './tabBars';

type BarRange = Pick<TabSelectionRange, 'startBar' | 'endBar'>;
type Tracks = readonly (readonly TabBar[])[];
export type SectionMode = 'preserve' | 'continuous';
interface Meter {
  sectionMode?: SectionMode;
  beats: number;
  beatType: TabBeatType;
  stepsPerBeat?: number;
}

const EXACT_DOTTED_SIXTEENTHS = [24, 12, 6, 3, 1.5, 0.75] as const;
const EXACT_DOUBLE_DOTTED_SIXTEENTHS = [28, 14, 7, 3.5, 1.75, 0.875] as const;

/** Returns the uniform time signature (e.g. `"3/4"`) across the in-bounds bars of `range`, or `""` when mixed/empty. */
export function selectionMeter(bars: readonly TabBar[], { startBar, endBar }: BarRange): string {
  const last = Math.min(endBar, bars.length - 1);
  if (startBar < 0 || startBar > last) return '';
  const beats = bars[startBar]!.beats ?? 4;
  const unit = bars[startBar]!.beatType ?? 4;
  for (let i = startBar + 1; i <= last; i++) {
    const bar = bars[i]!;
    if ((bar.beats ?? 4) !== beats || (bar.beatType ?? 4) !== unit) return '';
  }
  return `${beats}/${unit}`;
}

type RebarFailure = { ok: false; reason: 'tabs.meterTooDense' | 'tabs.meterConflict' | 'tabs.meterAnnotationTooLong' };
type RebarResult = RebarFailure | { ok: true; tracks: TabBar[][]; endBar: number };

const conflict = { ok: false, reason: 'tabs.meterConflict' } as const;
const tooDense = { ok: false, reason: 'tabs.meterTooDense' } as const;

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

// Every source column must have an exact address on the new grid. Use one
// grid per segment for ALL tracks so even a muted track can later lead playback.
function gridSize(tracks: Tracks, start: number, end: number, meter: Meter): number {
  if (meter.stepsPerBeat) return meter.beats * meter.stepsPerBeat;
  let grid = meter.beats;
  for (const track of tracks) {
    for (let i = start; i <= end; i++) {
      const bar = track[i];
      if (!bar) continue;
      const beats = bar.beats ?? 4;
      const beatType = bar.beatType ?? 4;
      if (
        !Number.isInteger(bar.stepsPerBar) ||
        bar.stepsPerBar < 1 ||
        !Number.isInteger(beats) ||
        beats < 1 ||
        !Number.isInteger(beatType) ||
        beatType < 1
      ) {
        return NaN;
      }
      const numerator = beats * meter.beatType;
      const denominator = beatType * bar.stepsPerBar * meter.beats;
      const divisor = denominator / gcd(numerator, denominator);
      grid *= divisor / gcd(grid, divisor);
      if (grid > 4096) return grid;
    }
  }
  return grid;
}

function startsSection(bar?: TabBar) {
  return bar && (bar.bpm || bar.repeatStart || bar.keySignature ||
    bar.tripletFeel || bar.anacrusis || bar.fermata || bar.roadmap);
}

function endsSection(bar?: TabBar) {
  return bar && (bar.repeatEnd || bar.doubleBarline || bar.anacrusis ||
    bar.fermata || bar.roadmap);
}

function isSegmentBoundary(prev?: TabBar, next?: TabBar): boolean {
  return Boolean(
    endsSection(prev) ||
      startsSection(next) ||
      prev?.volta !== next?.volta ||
      Boolean(prev?.freeTime) !== Boolean(next?.freeTime) ||
      prev?.tempoRamp !== next?.tempoRamp,
  );
}

function normalizeSection(section?: string): string | undefined {
  return section?.trim() || undefined;
}

// Only a label on its own can move. Structural marks on any part bind all parts.
function boundaryAfter(tracks: Tracks, index: number) {
  let labeled = false;
  for (const track of tracks) {
    const next = track[index + 1];
    if (isSegmentBoundary(track[index], next)) return 'fixed';
    if (normalizeSection(next?.section)) labeled = true;
  }
  return labeled ? 'section' : undefined;
}

/** Ask only when a label would fall inside a bar in the new meter. */
export function wouldMoveSections(tracks: Tracks, { startBar, endBar }: BarRange, meter: Meter): boolean {
  if (
    !Number.isInteger(meter.beats) ||
    meter.beats < 1 ||
    !Number.isInteger(meter.beatType) ||
    meter.beatType < 1
  ) {
    return false;
  }
  let elapsed = 0;
  for (let index = startBar; index < endBar; index++) {
    const bar = tracks.find(track => track[index])?.[index];
    if (!bar) continue;
    // Tab beat units are powers of two, so these sums are exact.
    elapsed += (bar.beats ?? 4) * meter.beatType / (bar.beatType ?? 4);
    const boundary = boundaryAfter(tracks, index);
    if (boundary === 'fixed') elapsed = 0;
    if (boundary === 'section' && elapsed % meter.beats !== 0) return true;
  }
  return false;
}

interface Event {
  column: TabColumn;
  section?: string;
  at: number;
  scale: number;
}

function continuation({ stringIndex, fret, midiNote }: TabNote, durationSteps: number): TabNote {
  return { stringIndex, fret, midiNote, durationSteps, tied: true };
}

function applyExactDurationDots(chunk: TabNote, steps: number, bar: TabBar): void {
  const sixteenths = (steps * (bar.beats ?? 4) * 16) / ((bar.beatType ?? 4) * bar.stepsPerBar);
  if (EXACT_DOUBLE_DOTTED_SIXTEENTHS.some((valid) => Math.abs(valid - sixteenths) < 1e-6)) {
    chunk.doubleDotted = true;
  } else if (EXACT_DOTTED_SIXTEENTHS.some((valid) => Math.abs(valid - sixteenths) < 1e-6)) {
    chunk.dotted = true;
  }
}

function isEntrySlide(slideKind: TabNote['slideKind']): boolean {
  return slideKind === 'in-below' || slideKind === 'in-above';
}

function isExitSlide(note: TabNote): boolean {
  if (isEntrySlide(note.slideKind)) return false;
  return note.technique === 's' || note.slideKind === 'out-down' || note.slideKind === 'out-up';
}

function isReleaseBend(note: TabNote): boolean {
  return (
    note.technique === 'b' &&
    (note.bendStyle === 'bend-release' || note.bendStyle === 'pre-bend-release')
  );
}

function buildAttackSplitChunk(note: TabNote, part: number, bar: TabBar): TabNote {
  const { dotted, doubleDotted, tuplet, ...rest } = note;
  void dotted;
  void doubleDotted;
  void tuplet;
  const chunk: TabNote = { ...rest, durationSteps: part };
  applyExactDurationDots(chunk, part, bar);
  if (chunk.fade === 'out') delete chunk.fade;
  if (chunk.technique === 'h' || chunk.technique === 'p') {
    delete chunk.technique;
  } else if (isExitSlide(note)) {
    if (chunk.technique === 's') delete chunk.technique;
    delete chunk.slideKind;
  } else if (isReleaseBend(note)) {
    chunk.bendStyle = note.bendStyle === 'pre-bend-release' ? 'pre-bend' : 'bend';
  }
  return chunk;
}

function buildContinuationSplitChunk(
  note: TabNote,
  part: number,
  bar: TabBar,
  isFinal: boolean,
): TabNote {
  const chunk = continuation(note, part);
  applyExactDurationDots(chunk, part, bar);
  if (note.technique === 'v') chunk.technique = 'v';
  if (note.vibratoKind) chunk.vibratoKind = note.vibratoKind;
  if (note.tremoloPick) chunk.tremoloPick = note.tremoloPick;
  if (note.trillFret !== undefined) chunk.trillFret = note.trillFret;
  if (!isFinal) return chunk;
  if (note.fade === 'out') chunk.fade = 'out';
  if (note.technique === 'h' || note.technique === 'p') {
    chunk.technique = note.technique;
  } else if (isExitSlide(note)) {
    if (note.technique === 's') chunk.technique = 's';
    if (note.slideKind) chunk.slideKind = note.slideKind;
  } else if (isReleaseBend(note)) {
    chunk.technique = 'b';
    chunk.bendStyle = 'bend-release';
    if (note.bendSemitones !== undefined) chunk.bendSemitones = note.bendSemitones;
  }
  return chunk;
}

// Only expand blank sustain-only bars that genuinely bridge a voice ending on the
// preceding barline into a matching `tied: true` downbeat in the next non-blank bar.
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
    const after = bars[nextNonBlankBar(bars, index)];
    const afterDownbeat = after?.columns[0]?.notes;
    if (!from || !afterDownbeat?.length) continue;
    const notes = from.columns.flatMap((c) =>
      c.notes
        .filter(
          (note) =>
            c.stepInBar + (note.durationSteps ?? 1) === from.stepsPerBar &&
            afterDownbeat.some(
              (nextNote) =>
                nextNote.tied &&
                nextNote.stringIndex === note.stringIndex &&
                nextNote.fret === note.fret,
            ),
        )
        .map((note) => continuation(note, bar.stepsPerBar)),
    );
    if (notes.length) {
      const columns = [...bar.columns];
      columns[0] = { ...columns[0]!, notes };
      bars[index] = { ...bar, columns };
      previous = index;
    }
  }
  return bars;
}

function hasColumnContent(column: TabColumn): boolean {
  return Boolean(
    column.notes.length ||
      column.restDurationSteps ||
      column.isPalmMuted ||
      column.pickStroke ||
      column.dynamic ||
      column.chordName ||
      column.brush ||
      column.annotation ||
      column.lyric ||
      column.hairpin,
  );
}

function timedEvents(
  bars: readonly TabBar[],
  start: number,
  end: number,
  grid: number,
  meter: Meter,
  repair: boolean,
  allowBarShift: boolean,
) {
  const events: Event[] = [];
  let offset = 0;
  let length = 0;
  const voiceEnds = new Map<number, number>();
  for (let index = start; index <= end; index++) {
    const bar = bars[index]!;
    const numerator = grid * (bar.beats ?? 4) * meter.beatType;
    const scale = numerator / ((bar.beatType ?? 4) * bar.stepsPerBar * meter.beats);
    const barSpan = bar.stepsPerBar * scale;
    const barEnd = offset + barSpan;
    let shift = 0;
    let shiftedEnd = 0;
    for (const column of bar.columns) {
      const section = index > start && column.stepInBar === 0 ? normalizeSection(bar.section) : undefined;
      if (!section && !hasColumnContent(column)) continue;
      const { notes, restDurationSteps: rest } = column;
      const original = offset + column.stepInBar * scale;
      if (!allowBarShift && shift > 0) {
        shift = Math.max(0, Math.min(shift, shiftedEnd - original));
      }
      // Bar Arranger can repair a same-string overlap. A meter edit never moves
      // a valid polyphonic attack to the end of an unrelated sustained note.
      for (const note of notes) {
        const overlap = (voiceEnds.get(note.stringIndex) ?? 0) - original;
        if (overlap > shift && !repair) return;
        shift = Math.max(shift, overlap);
      }
      const at = original + shift;
      if (!Number.isSafeInteger(at) || at < 0 || (notes.length && rest)) return;
      if (!allowBarShift && shift > 0 && at >= barEnd) return;
      let colEnd = at + 1;
      for (const note of notes) {
        const duration = (note.durationSteps ?? 1) * scale;
        if (!Number.isSafeInteger(duration) || duration <= 0) return;
        if (!allowBarShift && shift > 0 && at + duration > barEnd) return;
        voiceEnds.set(note.stringIndex, at + duration);
        colEnd = Math.max(colEnd, at + duration);
        length = Math.max(length, at + duration);
      }
      if (rest) {
        const restDur = rest * scale;
        if (rest < 0 || !Number.isSafeInteger(restDur)) return;
        if (!allowBarShift && shift > 0 && at + restDur > barEnd) return;
        colEnd = Math.max(colEnd, at + restDur);
      }
      if (!allowBarShift && shift > 0) shiftedEnd = Math.max(shiftedEnd, colEnd);
      length = Math.max(length, colEnd);
      events.push({ at, column, scale, section });
    }
    // Empty space between attacks is music. Only the unused tail of the
    // final bar can be replaced with the new meter's closing rests.
    length = Math.max(length, offset + 1);
    offset += barSpan + (allowBarShift ? shift : 0);
  }
  return { events, length };
}

function writeSpan(bars: TabBar[], grid: number, startAt: number, duration: number, note?: TabNote): boolean {
  let at = startAt;
  let remaining = duration;
  while (remaining > 0) {
    const bar = bars[Math.floor(at / grid)]!;
    const step = at % grid;
    const column = bar.columns[step]!;
    const part = Math.min(remaining, grid - step);
    if (column.restDurationSteps) return false;
    if (note) {
      if (column.notes.some((n) => n.stringIndex === note.stringIndex)) return false;
      const isSplit = part < duration;
      const isAttack = remaining === duration;
      const isFinal = remaining === part;
      const nextNote = !isSplit
        ? { ...note, durationSteps: part }
        : isAttack
          ? buildAttackSplitChunk(note, part, bar)
          : buildContinuationSplitChunk(note, part, bar, isFinal);
      column.notes.push(nextNote);
    } else {
      const chunks = splitRestSteps(step, step + part, bar);
      for (const rest of chunks) {
        const target = bar.columns[rest.step]!;
        if (target.notes.length || target.restDurationSteps) return false;
      }
      for (const rest of chunks) {
        bar.columns[rest.step]!.restDurationSteps = rest.durationSteps;
      }
    }
    remaining -= part;
    at += part;
  }
  return true;
}

function fillBarGapsWithRests(bars: TabBar[], grid: number): void {
  for (const bar of bars) {
    if (bar.anacrusis || bar.freeTime || isBlankBar(bar)) continue;
    let covered = 0;
    for (let i = 0; i <= grid; i++) {
      const col = bar.columns[i];
      if (col && !col.notes.length && !col.restDurationSteps) continue;
      if (i > covered) {
        for (const rest of splitRestSteps(covered, i, bar)) {
          if (!bar.columns[rest.step]!.notes.length) {
            bar.columns[rest.step]!.restDurationSteps = rest.durationSteps;
          }
        }
      }
      if (!col) break;
      covered = Math.max(covered, i + (col.restDurationSteps ?? 0));
      for (const note of col.notes) covered = Math.max(covered, i + note.durationSteps!);
    }
  }
}

function writeEvents(bars: TabBar[], events: Event[], grid: number): RebarFailure | undefined {
  for (const { column, at, scale, section } of events) {
    const { id, barIndex, stepInBar, notes, restDurationSteps, ...marks } = column;
    void id;
    void barIndex;
    void stepInBar;
    const bar = bars[Math.floor(at / grid)]!;
    const dest = bar.columns[at % grid]!;
    Object.assign(dest, marks);
    if (section) {
      if (at % grid === 0) {
        bar.section = section;
      } else {
        const existing = dest.annotation?.trim();
        dest.annotation = existing && existing !== section
          ? `${section} · ${existing}`
          : section;
        if (dest.annotation.length > MAX_TAB_ANNOTATION_LENGTH) {
          return { ok: false, reason: 'tabs.meterAnnotationTooLong' };
        }
      }
    }
    for (const note of notes) {
      if (!writeSpan(bars, grid, at, (note.durationSteps ?? 1) * scale, note)) return conflict;
    }
    if (restDurationSteps && !writeSpan(bars, grid, at, restDurationSteps * scale)) return conflict;
  }
  fillBarGapsWithRests(bars, grid);
}

function createSegmentBars(first: TabBar, last: TabBar, count: number, grid: number, meter: Meter): TabBar[] {
  return Array.from({ length: count }, (_, index) => {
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
}

function hasDisconnectedOutgoingTie(track: readonly TabBar[], end: number, bars: readonly TabBar[], grid: number): boolean {
  const incoming = track[end + 1]?.columns[0]?.notes;
  if (!incoming?.length) return false;
  const lastColumns = bars.at(-1)!.columns;
  return incoming.some(
    (n) =>
      n.tied &&
      !lastColumns.some((c, colIdx) =>
        c.notes.some(
          (prev) =>
            prev.stringIndex === n.stringIndex &&
            prev.fret === n.fret &&
            colIdx + (prev.durationSteps ?? 1) === grid,
        ),
      ),
  );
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
      meter.beats < 1 || meter.beats > 128 || !Number.isInteger(meter.beatType) ||
      meter.beatType < 1 || source.every(track => track.length <= endBar)) return conflict;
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
    if (end < endBar) {
      const boundary = boundaryAfter(tracks, end);
      if (!boundary || (boundary === 'section' && meter.sectionMode === 'continuous')) continue;
    }
    const grid = gridSize(tracks, start, end, meter);
    if (!Number.isSafeInteger(grid) || grid < 1 || grid > 4096) return tooDense;
    const parts = tracks.map((track) =>
      timedEvents(track, start, end, grid, meter, repair, tracks.length === 1),
    );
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
      const bars = createSegmentBars(track[start]!, track[end]!, count, grid, meter);
      const failure = writeEvents(bars, parts[i]!.events, grid);
      if (failure) return failure;
      // Padding before a protected boundary must not disconnect an outgoing
      // tie. Its continuation would be silent on playback.
      if (hasDisconnectedOutgoingTie(track, end, bars, grid)) return conflict;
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
