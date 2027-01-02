import { clearOverlappingRests, createEmptyBar, reindexBars } from './tabBars';
import { rebarScore } from './tabMeter';
import type { InstrumentFamily } from './modes/types';
import type { TranscriptionRecord } from './transcription';
import {
  barsToAsciiTab,
  structuredBarsToTabBars,
  type TabBar,
  type TabColumn,
  type TabNote,
  type TabTrackRole,
} from './tabModel';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from './tuning';

export { createEmptyBar, reindexBars } from './tabBars';

export const SONGS_FOLDER_ID = 'folder-songs';
export type NoteDurationId = '1/32' | '1/16' | '1/8' | '1/4' | '1/2' | '1/1';
export type TabTechniqueId = NonNullable<TabNote['technique']>;

export interface TabFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TabEditorTrack {
  id: string;
  name: string;
  role: TabTrackRole;
  /** Optional instrument discriminator (`'guitar'` | `'bass'`). */
  instrument?: InstrumentFamily;
  tuning?: GuitarTuningConfig;
  bars: TabBar[];
  muted?: boolean;
  solo?: boolean;
  volume?: number;
  /** Optional capo fret offset (0..12) shifting sounding pitch without altering written frets. */
  capo?: number;
  /** When true, notes ring naturally until another note sounds on the same string (GP8 Auto Let Ring). */
  autoLetRing?: boolean;
}

export interface CustomTabDocument {
  id: string;
  title: string;
  artist: string;
  folderId: string | null;
  bpm: number;
  tuning?: GuitarTuningConfig;
  role?: TabTrackRole;
  trackName?: string;
  sourceFileName?: string;
  bars: TabBar[];
  /** Optional multi-track score (Rhythm / Lead / Solo / Bass). Top-level `bars` & `tuning` stay synced with activeTrackId. */
  tracks?: TabEditorTrack[];
  activeTrackId?: string;
  /** Optional capo fret (0..12) for the active track. */
  capo?: number;
  /** Optional Auto Let Ring flag for the active track. */
  autoLetRing?: boolean;
  starred?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TabLibraryState {
  version: 1;
  folders: TabFolder[];
  tabs: CustomTabDocument[];
  transcriptions?: TranscriptionRecord[];
}

export interface TabCursor {
  barIndex: number;
  stepInBar: number;
  stringIndex: number; // 0 = high e ... 5 = low E
}

export interface TabStepPos {
  barIndex: number;
  stepInBar: number;
}

export interface TabSelectionRange {
  startBar: number;
  startStep: number;
  endBar: number;
  endStep: number;
}

export const PRIMARY_DURATION_OPTIONS: readonly {
  id: NoteDurationId;
  label: string;
  shortLabel: string;
  sixteenths: number;
}[] = [
  { id: '1/16', label: '16th note', shortLabel: '1/16', sixteenths: 1 },
  { id: '1/8', label: '8th note', shortLabel: '1/8', sixteenths: 2 },
  { id: '1/4', label: 'Quarter note', shortLabel: '1/4', sixteenths: 4 },
  { id: '1/2', label: 'Half note', shortLabel: '1/2', sixteenths: 8 },
  { id: '1/1', label: 'Whole note', shortLabel: '1/1', sixteenths: 16 },
];

export const DURATION_OPTIONS: readonly {
  id: NoteDurationId;
  label: string;
  shortLabel: string;
  sixteenths: number;
}[] = [
  { id: '1/32', label: '32nd note', shortLabel: '1/32', sixteenths: 0.5 },
  ...PRIMARY_DURATION_OPTIONS,
];

export function createUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Converts a musical duration (e.g. `1/8`) into exact grid steps for a bar's beats/beatType/stepsPerBar. */
export function durationIdToSteps(
  durationId: NoteDurationId,
  bar: Pick<TabBar, 'beats' | 'beatType' | 'stepsPerBar'>,
): number {
  const beats = bar.beats ?? 4;
  const beatType = bar.beatType ?? 4;
  const sixteenthsPerBar = beats * (16 / beatType);
  const stepsPerSixteenth = bar.stepsPerBar / sixteenthsPerBar;
  const opt = DURATION_OPTIONS.find((d) => d.id === durationId) ?? DURATION_OPTIONS[1]!;
  return Math.max(1, Math.min(bar.stepsPerBar, Math.round(opt.sixteenths * stepsPerSixteenth)));
}

/** Infers the closest standard duration button (`1/16`..`1/1`) for a note's `durationSteps`. */
export function stepsToDurationId(
  durationSteps: number | undefined,
  bar: Pick<TabBar, 'beats' | 'beatType' | 'stepsPerBar'>,
): NoteDurationId {
  const beats = bar.beats ?? 4;
  const beatType = bar.beatType ?? 4;
  const sixteenthsPerBar = beats * (16 / beatType);
  const sixteenths = (Math.max(1, durationSteps ?? 1) * sixteenthsPerBar) / Math.max(1, bar.stepsPerBar);
  let best = DURATION_OPTIONS[1]!;
  let bestDiff = Infinity;
  for (const opt of DURATION_OPTIONS) {
    const diff = Math.abs(opt.sixteenths - sixteenths);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = opt;
    }
  }
  return best.id;
}

/** In a mixed-voice chord, follow the closest string. Retyping a fret keeps its own rhythm. */
export function chordEntryRhythm(col: TabColumn, stringIndex: number) {
  let closest: TabNote | undefined;
  for (const note of col.notes) {
    if (!closest || Math.abs(note.stringIndex - stringIndex) < Math.abs(closest.stringIndex - stringIndex)) {
      closest = note;
    }
  }
  if (!closest) return null;
  const { durationSteps, dotted, doubleDotted, tuplet, voice } = closest;
  return { durationSteps: Math.max(1, durationSteps ?? 1), dotted, doubleDotted, tuplet, voice };
}

/** Use a fallback for editor entry. An explicit duration can write an independent voice. */
export function setFretAtCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  fret: number,
  duration: NoteDurationId | { fallback: NoteDurationId } = { fallback: '1/8' },
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): TabBar[] {
  const clampedFret = Math.max(0, Math.min(24, Math.round(fret)));
  const bar = bars[cursor.barIndex];
  if (!bar) return [...bars];
  const col = bar.columns[cursor.stepInBar];
  if (!col) return [...bars];

  const maxStringIdx = Math.max(0, tuning.stringCount - 1);
  const strIdx = Math.max(0, Math.min(maxStringIdx, cursor.stringIndex));
  const midiNote = (tuning.midiNotes[strIdx] ?? 40) + clampedFret;
  const rhythm = typeof duration === 'string'
    ? { durationSteps: durationIdToSteps(duration, bar) }
    : chordEntryRhythm(col, strIdx) ?? { durationSteps: durationIdToSteps(duration.fallback, bar) };
  const existing = col.notes.find((n) => n.stringIndex === strIdx);

  const nextNote: TabNote = {
    ...(existing ?? {}),
    stringIndex: strIdx,
    fret: clampedFret,
    midiNote,
    ...rhythm,
    ...(existing?.technique ? { technique: existing.technique } : col.isPalmMuted ? { technique: 'pm' } : {}),
  };

  const nextNotes = [
    ...col.notes.filter((n) => n.stringIndex !== strIdx),
    nextNote,
  ].sort((a, b) => a.stringIndex - b.stringIndex);

  // A meter change can leave a long rest around the cursor. Keep the
  // unplayed portions on either side when writing into it.
  const start = cursor.stepInBar;
  const end = Math.min(bar.stepsPerBar, start + rhythm.durationSteps);
  const columns = clearOverlappingRests(bar.columns, bar, start, end);
  columns[start] = {
    ...columns[start]!,
    notes: nextNotes,
    restDurationSteps: undefined,
    isPalmMuted: nextNotes.some((n) => n.technique === 'pm'),
  };
  const next = [...bars];
  next[cursor.barIndex] = { ...bar, columns };
  return next;
}

/** Records silence on the grid without moving or shortening surrounding notes. */
export function setRestAtCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  durationId: NoteDurationId,
): TabBar[] {
  const { bars: workingBars, stepInBar: step } = prepareDurationGrid(bars, cursor, durationId);
  const bar = workingBars[cursor.barIndex];
  const column = bar?.columns[step];
  if (!bar || !column || column.notes.length > 0) return [...bars];

  const earlierColumns = bar.columns.slice(0, step);
  if (
    earlierColumns.some((col) => {
      const distance = step - col.stepInBar;
      return col.notes.some((note) => (note.durationSteps ?? 1) > distance);
    })
  ) {
    return [...bars];
  }

  const nextNote = bar.columns.slice(step + 1).find((col) => col.notes.length > 0);
  const restDurationSteps = Math.min(
    durationIdToSteps(durationId, bar),
    (nextNote?.stepInBar ?? bar.stepsPerBar) - step,
  );
  const columns = clearOverlappingRests(bar.columns, bar, step, step + restDurationSteps);
  columns[step] = { ...columns[step]!, restDurationSteps };
  const next = [...workingBars];
  next[cursor.barIndex] = { ...bar, columns };
  return next;
}

/** Removes the cursor's note or the rest at that step. */
export function clearNoteAtCursor(bars: readonly TabBar[], cursor: TabCursor): TabBar[] {
  const bar = bars[cursor.barIndex];
  const col = bar?.columns[cursor.stepInBar];
  if (!bar || !col) return [...bars];
  if (!col.restDurationSteps && !col.notes.some((n) => n.stringIndex === cursor.stringIndex)) return [...bars];

  return bars.map((b, bIdx) =>
    bIdx !== cursor.barIndex
      ? b
      : {
          ...b,
          columns: b.columns.map((c, sIdx) => {
            if (sIdx !== cursor.stepInBar) return c;
            const nextNotes = c.notes.filter((n) => n.stringIndex !== cursor.stringIndex);
            return {
              ...c,
              notes: nextNotes,
              restDurationSteps: undefined,
              isPalmMuted: nextNotes.some((n) => n.technique === 'pm'),
            };
          }),
        },
  );
}

/** Sets the bend pitch (in semitones: 1 = ½, 2 = 1/full, 3 = 1½, 4 = 2) on the note at `cursor`. */
export function setBendSemitonesAtCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  semitones: number,
): TabBar[] {
  const bar = bars[cursor.barIndex];
  const col = bar?.columns[cursor.stepInBar];
  if (!bar || !col) return [...bars];
  const targetNote = col.notes.find((n) => n.stringIndex === cursor.stringIndex);
  if (!targetNote) return [...bars];

  return bars.map((b, bIdx) =>
    bIdx !== cursor.barIndex
      ? b
      : {
          ...b,
          columns: b.columns.map((c, sIdx) =>
            sIdx !== cursor.stepInBar
              ? c
              : {
                  ...c,
                  notes: c.notes.map((n) =>
                    n.stringIndex !== cursor.stringIndex
                      ? n
                      : { ...n, technique: 'b' as const, bendSemitones: semitones },
                  ),
                },
          ),
        },
  );
}

/** Toggles a playing technique (`h`, `p`, `b`, `s`, `v`, `pm`) on the active note at `cursor`. */
export function toggleTechniqueAtCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  technique: TabTechniqueId,
): TabBar[] {
  const bar = bars[cursor.barIndex];
  const col = bar?.columns[cursor.stepInBar];
  if (!bar || !col) return [...bars];

  const targetNote = col.notes.find((n) => n.stringIndex === cursor.stringIndex);
  if (!targetNote && technique !== 'pm') return [...bars];

  return bars.map((b, bIdx) =>
    bIdx !== cursor.barIndex
      ? b
      : {
          ...b,
          columns: b.columns.map((c, sIdx) => {
            if (sIdx !== cursor.stepInBar) return c;
            if (technique === 'pm') {
              const turnOn = targetNote ? targetNote.technique !== 'pm' : !c.isPalmMuted;
              const nextNotes = c.notes.map((n) => {
                if (targetNote && n.stringIndex !== cursor.stringIndex && c.notes.length > 1) {
                  // For chords, apply palm mute across the entire struck chord column
                  return turnOn ? { ...n, technique: 'pm' as const } : { ...n, technique: n.technique === 'pm' ? undefined : n.technique };
                }
                return turnOn
                  ? { ...n, technique: 'pm' as const }
                  : { ...n, technique: n.technique === 'pm' ? undefined : n.technique };
              });
              return { ...c, notes: nextNotes, isPalmMuted: turnOn };
            }

            const nextNotes = c.notes.map((n) => {
              if (n.stringIndex !== cursor.stringIndex) return n;
              const nextTech = n.technique === technique ? undefined : technique;
              return {
                ...n,
                technique: nextTech,
                bendSemitones: nextTech === 'b' ? (n.bendSemitones ?? 2) : undefined,
              };
            });
            return {
              ...c,
              notes: nextNotes,
              isPalmMuted: nextNotes.some((n) => n.technique === 'pm'),
            };
          }),
        },
  );
}

/** Toggles tied sustain (`(7)`) on the note at `cursor`. */
export function toggleTieAtCursor(bars: readonly TabBar[], cursor: TabCursor): TabBar[] {
  const bar = bars[cursor.barIndex];
  const col = bar?.columns[cursor.stepInBar];
  if (!bar || !col || !col.notes.some((n) => n.stringIndex === cursor.stringIndex)) {
    return [...bars];
  }
  return bars.map((b, bIdx) =>
    bIdx !== cursor.barIndex
      ? b
      : {
          ...b,
          columns: b.columns.map((c, sIdx) =>
            sIdx !== cursor.stepInBar
              ? c
              : {
                  ...c,
                  notes: c.notes.map((n) =>
                    n.stringIndex === cursor.stringIndex ? { ...n, tied: !n.tied } : n,
                  ),
                },
          ),
        },
  );
}

function prepareDurationGrid(
  bars: readonly TabBar[],
  cursor: TabCursor,
  durationId: NoteDurationId,
): { bars: TabBar[]; stepInBar: number } {
  const bar = bars[cursor.barIndex];
  const requiredSteps = durationId === '1/32' ? 8 : durationId === '1/16' ? 4 : 0;
  if (!bar || !requiredSteps) return { bars: [...bars], stepInBar: cursor.stepInBar };

  const beats = bar.beats ?? 4;
  const beatType = bar.beatType ?? 4;
  const stepsPerQuarter = (bar.stepsPerBar / Math.max(1, beats)) * (beatType / 4);
  if (stepsPerQuarter >= requiredSteps) return { bars: [...bars], stepInBar: cursor.stepInBar };

  const stepsPerBeat = Math.max(1, requiredSteps * 4 / beatType);
  const nextBars = updateMeasureMeta(bars, cursor.barIndex, { stepsPerBeat });
  const nextSteps = nextBars[cursor.barIndex]!.stepsPerBar;
  const stepInBar = Math.min(nextSteps - 1, Math.round(cursor.stepInBar * nextSteps / bar.stepsPerBar));
  return { bars: nextBars, stepInBar };
}

/** Sets the duration of the chord or rest at the cursor, upgrading the grid for shorter durations. */
export function setDurationAtCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  durationId: NoteDurationId,
): TabBar[] {
  if (bars[cursor.barIndex]?.columns[cursor.stepInBar]?.restDurationSteps) {
    return setRestAtCursor(bars, cursor, durationId);
  }
  const { bars: workingBars, stepInBar } = prepareDurationGrid(bars, cursor, durationId);
  const bar = workingBars[cursor.barIndex];
  if (!bar) return workingBars;
  const col = bar.columns[stepInBar];
  if (!col || col.notes.length === 0) return workingBars;
  const durationSteps = durationIdToSteps(durationId, bar);
  const columns = clearOverlappingRests(
    bar.columns,
    bar,
    stepInBar,
    Math.min(bar.stepsPerBar, stepInBar + durationSteps),
  );
  columns[stepInBar] = {
    ...columns[stepInBar]!,
    notes: columns[stepInBar]!.notes.map((n) => ({ ...n, durationSteps })),
  };
  const next = [...workingBars];
  next[cursor.barIndex] = { ...bar, columns };
  return next;
}

/** Inserts a blank measure after `afterIndex` (or appends at end), preserving time signature & grid. */
export function insertMeasureAfter(bars: readonly TabBar[], afterIndex?: number): TabBar[] {
  const refIdx = afterIndex !== undefined ? Math.max(0, Math.min(bars.length - 1, afterIndex)) : bars.length - 1;
  const ref = bars[refIdx];
  const fresh = createEmptyBar(refIdx + 1, ref?.beats ?? 4, ref?.stepsPerBar ?? 16, { beatType: ref?.beatType });
  const next = [...bars];
  next.splice(refIdx + 1, 0, fresh);
  return reindexBars(next);
}

/** Deep-clones a measure right after itself. */
/** Returns a deep immutable clone of a single measure suitable for clipboard copy/paste. */
export function cloneMeasure(source: TabBar, preserveSection = false): TabBar {
  return {
    ...source,
    section: preserveSection ? source.section : undefined,
    columns: source.columns.map((c) => ({
      ...c,
      notes: c.notes.map((n) => ({ ...n })),
    })),
  };
}

export function duplicateMeasure(bars: readonly TabBar[], barIndex: number): TabBar[] {
  const source = bars[barIndex];
  if (!source) return [...bars];
  const next = [...bars];
  next.splice(barIndex + 1, 0, cloneMeasure(source, false));
  return reindexBars(next);
}

/** Pastes a previously copied measure immediately after `barIndex`. */
export function pasteMeasureAfter(
  bars: readonly TabBar[],
  barIndex: number,
  copiedBar: TabBar,
): TabBar[] {
  const safeIdx = Math.max(0, Math.min(bars.length - 1, barIndex));
  const next = [...bars];
  next.splice(safeIdx + 1, 0, cloneMeasure(copiedBar, false));
  return reindexBars(next);
}

/** Replaces the measure at `barIndex` with a deep copy of `copiedBar`. */
export function replaceMeasureWithCopy(
  bars: readonly TabBar[],
  barIndex: number,
  copiedBar: TabBar,
): TabBar[] {
  if (!bars[barIndex]) return [...bars];
  const existingSection = bars[barIndex]?.section;
  const next = bars.map((bar, idx) =>
    idx === barIndex
      ? { ...cloneMeasure(copiedBar, false), ...(existingSection ? { section: existingSection } : {}) }
      : bar,
  );
  return reindexBars(next);
}

/** Deletes a measure (always preserving at least 1 measure). */
export function deleteMeasure(bars: readonly TabBar[], barIndex: number): TabBar[] {
  if (bars.length <= 1) return [createEmptyBar(0, bars[0]?.beats ?? 4, bars[0]?.stepsPerBar ?? 16, { beatType: bars[0]?.beatType })];
  return reindexBars(bars.filter((_, idx) => idx !== barIndex));
}

/** Updates a bar's time signature, grid subdivision (8th/16th/32nd), section label, volta, tempo, or GP8 structural markers. */
export function updateMeasureMeta(
  bars: readonly TabBar[],
  barIndex: number,
  patch: {
    beats?: number;
    beatType?: TabBar['beatType'];
    stepsPerBeat?: number;
    section?: string;
    bpm?: number | undefined;
    volta?: number | undefined;
    repeatStart?: boolean | undefined;
    repeatEnd?: number | undefined;
    anacrusis?: boolean | undefined;
    freeTime?: boolean | undefined;
    doubleBarline?: boolean | undefined;
    keySignature?: string | undefined;
    tripletFeel?: TabBar['tripletFeel'];
    roadmap?: TabBar['roadmap'];
    fermata?: boolean | undefined;
    tempoRamp?: TabBar['tempoRamp'];
  },
): TabBar[] {
  const target = bars[barIndex];
  if (!target) return [...bars];

  if (patch.beats !== undefined || patch.beatType !== undefined) {
    const { beats = target.beats ?? 4, beatType = target.beatType ?? 4, stepsPerBeat, ...metadata } = patch;
    const result = rebarScore([bars], { startBar: barIndex, endBar: barIndex }, { beats, beatType, stepsPerBeat });
    if (!result.ok) return [...bars];
    let next = result.tracks[0]!;
    const { repeatEnd, doubleBarline, fermata, ...startMeta } = metadata;
    const endMeta: typeof metadata = {};
    if ('repeatEnd' in metadata) endMeta.repeatEnd = repeatEnd;
    if ('doubleBarline' in metadata) endMeta.doubleBarline = doubleBarline;
    if ('fermata' in metadata) endMeta.fermata = fermata;
    if (Object.keys(startMeta).length) next = updateMeasureMeta(next, barIndex, startMeta);
    if (Object.keys(endMeta).length) next = updateMeasureMeta(next, result.endBar, endMeta);
    return next;
  }
  const nextBeats = target.beats ?? 4;
  const nextBeatType = target.beatType ?? 4;
  // Changing a marker, key or tempo must never resample a custom grid.
  const nextStepsPerBar = patch.stepsPerBeat === undefined
    ? target.stepsPerBar : Math.max(4, Math.min(4096, Math.round(nextBeats * patch.stepsPerBeat)));

  let nextColumns = target.columns;
  if (nextStepsPerBar !== target.stepsPerBar) {
    const scale = nextStepsPerBar / target.stepsPerBar;
    const rebuilt: TabColumn[] = Array.from({ length: nextStepsPerBar }, (_, s) => ({
      id: `b${barIndex}-s${s}`,
      barIndex,
      stepInBar: s,
      notes: [],
      isPalmMuted: false,
    }));
    for (const col of target.columns) {
      const hasMeta = Boolean(
        col.dynamic ||
          col.pickStroke ||
          col.brush ||
          col.chordName ||
          col.annotation ||
          col.lyric ||
          col.hairpin,
      );
      if (col.notes.length === 0 && !col.restDurationSteps && !hasMeta) continue;
      const mappedStep = Math.min(nextStepsPerBar - 1, Math.round(col.stepInBar * scale));
      const dest = rebuilt[mappedStep]!;
      const merged = [...dest.notes];
      for (const note of col.notes) {
        if (!merged.some((m) => m.stringIndex === note.stringIndex)) {
          merged.push({
            ...note,
            durationSteps: Math.max(1, Math.round((note.durationSteps ?? 1) * scale)),
          });
        }
      }
      dest.notes = merged;
      if (dest.notes.length > 0) {
        dest.restDurationSteps = undefined;
      } else if (col.restDurationSteps) {
        const duration = Math.max(1, Math.round(col.restDurationSteps * scale));
        dest.restDurationSteps = Math.min(nextStepsPerBar - mappedStep, Math.max(dest.restDurationSteps ?? 0, duration));
      }
      dest.isPalmMuted = dest.notes.some((n) => n.technique === 'pm');
      if (col.dynamic && !dest.dynamic) dest.dynamic = col.dynamic;
      if (col.pickStroke && !dest.pickStroke) dest.pickStroke = col.pickStroke;
      if (col.brush && !dest.brush) dest.brush = col.brush;
      if (col.chordName && !dest.chordName) {
        dest.chordName = col.chordName;
        if (col.chordSpec) dest.chordSpec = col.chordSpec;
      }
      if (col.annotation && !dest.annotation) dest.annotation = col.annotation;
      if (col.lyric && !dest.lyric) dest.lyric = col.lyric;
      if (col.hairpin && !dest.hairpin) dest.hairpin = col.hairpin;
    }
    nextColumns = rebuilt;
  }

  return reindexBars(
    bars.map((b, idx) =>
      idx !== barIndex
        ? b
        : {
            ...b,
            beats: nextBeats,
            beatType: nextBeatType === 4 ? undefined : nextBeatType,
            stepsPerBar: nextStepsPerBar,
            columns: nextColumns,
            section: patch.section !== undefined ? (patch.section.trim() || undefined) : b.section,
            bpm: 'bpm' in patch ? patch.bpm : b.bpm,
            volta: 'volta' in patch ? patch.volta : b.volta,
            repeatStart: 'repeatStart' in patch ? (patch.repeatStart || undefined) : b.repeatStart,
            repeatEnd: 'repeatEnd' in patch ? patch.repeatEnd : b.repeatEnd,
            anacrusis: 'anacrusis' in patch ? (patch.anacrusis || undefined) : b.anacrusis,
            freeTime: 'freeTime' in patch ? (patch.freeTime || undefined) : b.freeTime,
            doubleBarline: 'doubleBarline' in patch ? (patch.doubleBarline || undefined) : b.doubleBarline,
            keySignature: 'keySignature' in patch ? (patch.keySignature || undefined) : b.keySignature,
            tripletFeel: 'tripletFeel' in patch ? (patch.tripletFeel === 'none' ? undefined : patch.tripletFeel) : b.tripletFeel,
            roadmap: 'roadmap' in patch ? patch.roadmap : b.roadmap,
            fermata: 'fermata' in patch ? (patch.fermata || undefined) : b.fermata,
            tempoRamp: 'tempoRamp' in patch ? patch.tempoRamp : b.tempoRamp,
          },
    ),
  );
}

/** Compares two `(barIndex, stepInBar)` positions chronologically. */
export function compareStepPos(a: TabStepPos, b: TabStepPos): number {
  if (a.barIndex !== b.barIndex) return a.barIndex - b.barIndex;
  return a.stepInBar - b.stepInBar;
}

/** Normalizes any drag anchor + head into an ascending `TabSelectionRange`. */
export function normalizeSelectionRange(a: TabStepPos, b: TabStepPos): TabSelectionRange {
  if (compareStepPos(a, b) <= 0) {
    return {
      startBar: a.barIndex,
      startStep: a.stepInBar,
      endBar: b.barIndex,
      endStep: b.stepInBar,
    };
  }
  return {
    startBar: b.barIndex,
    startStep: b.stepInBar,
    endBar: a.barIndex,
    endStep: a.stepInBar,
  };
}

/** Returns true if `(barIndex, stepInBar)` lies inclusively inside `range`. */
export function isStepInSelection(
  barIndex: number,
  stepInBar: number,
  range: TabSelectionRange | null,
): boolean {
  if (!range) return false;
  if (barIndex < range.startBar || barIndex > range.endBar) return false;
  if (barIndex === range.startBar && stepInBar < range.startStep) return false;
  if (barIndex === range.endBar && stepInBar > range.endStep) return false;
  return true;
}

/** Counts how many notes currently exist inside a sequential selection range. */
export function countNotesInRange(bars: readonly TabBar[], range: TabSelectionRange): number {
  return summarizeSelection(bars, range).noteCount;
}

export interface SelectionSummary {
  noteCount: number;
  uniformDuration: NoteDurationId | null;
  allPalmMuted: boolean;
  uniformTechnique: TabTechniqueId | null;
  allTied: boolean;
}

/** Summarizes uniform duration, palm-mute, technique, and tie states across a selection range. */
export function summarizeSelection(
  bars: readonly TabBar[],
  range: TabSelectionRange,
): SelectionSummary {
  let noteCount = 0;
  let uniformDuration: NoteDurationId | null = null;
  let durationMismatch = false;
  let uniformTechnique: TabTechniqueId | null = null;
  let techMismatch = false;
  let nonEmptyCols = 0;
  let pmCols = 0;
  let tiedCount = 0;

  for (let bIdx = range.startBar; bIdx <= range.endBar; bIdx++) {
    const bar = bars[bIdx];
    if (!bar) continue;
    const sStart = bIdx === range.startBar ? range.startStep : 0;
    const sEnd = bIdx === range.endBar ? range.endStep : bar.stepsPerBar - 1;
    for (let s = sStart; s <= sEnd; s++) {
      const col = bar.columns[s];
      if (!col || col.notes.length === 0) continue;
      nonEmptyCols++;
      if (col.isPalmMuted || col.notes.every((n) => n.technique === 'pm')) pmCols++;

      for (const n of col.notes) {
        noteCount++;
        if (n.tied) tiedCount++;

        const matchedDur = stepsToDurationId(n.durationSteps, bar);
        if (!durationMismatch) {
          if (noteCount === 1) uniformDuration = matchedDur;
          else if (uniformDuration !== matchedDur) {
            uniformDuration = null;
            durationMismatch = true;
          }
        }

        const tech = n.technique ?? null;
        if (!techMismatch) {
          if (noteCount === 1) uniformTechnique = tech;
          else if (uniformTechnique !== tech) {
            uniformTechnique = null;
            techMismatch = true;
          }
        }
      }
    }
  }

  return {
    noteCount,
    uniformDuration,
    allPalmMuted: nonEmptyCols > 0 && pmCols === nonEmptyCols,
    uniformTechnique,
    allTied: noteCount > 0 && tiedCount === noteCount,
  };
}

/** Applies a musical duration (`1/32`..`1/1`) to every note in `range`, upgrading bar grids if `1/32` or `1/16` requires finer resolution. */
export function setDurationForRange(
  bars: readonly TabBar[],
  range: TabSelectionRange,
  durationId: NoteDurationId,
): TabBar[] {
  let workingBars: TabBar[] = [...bars];
  const scaleMap = new Map<number, number>();

  for (let bIdx = range.startBar; bIdx <= range.endBar; bIdx++) {
    const bar = workingBars[bIdx];
    if (!bar) continue;
    const beats = bar.beats ?? 4;
    const beatType = bar.beatType ?? 4;
    const stepsPerQuarter = (bar.stepsPerBar / Math.max(1, beats)) * (beatType / 4);
    if (durationId === '1/32' && stepsPerQuarter < 8) {
      const prevSteps = bar.stepsPerBar;
      workingBars = updateMeasureMeta(workingBars, bIdx, { stepsPerBeat: Math.max(1, 32 / beatType) });
      scaleMap.set(bIdx, workingBars[bIdx]!.stepsPerBar / Math.max(1, prevSteps));
    } else if (durationId === '1/16' && stepsPerQuarter < 4) {
      const prevSteps = bar.stepsPerBar;
      workingBars = updateMeasureMeta(workingBars, bIdx, { stepsPerBeat: Math.max(1, 16 / beatType) });
      scaleMap.set(bIdx, workingBars[bIdx]!.stepsPerBar / Math.max(1, prevSteps));
    }
  }

  return workingBars.map((bar, bIdx) => {
    if (bIdx < range.startBar || bIdx > range.endBar) return bar;
    const scale = scaleMap.get(bIdx) ?? 1;
    const durationSteps = durationIdToSteps(durationId, bar);
    const sStart = bIdx === range.startBar ? Math.round(range.startStep * scale) : 0;
    const sEnd =
      bIdx === range.endBar
        ? Math.min(bar.stepsPerBar - 1, Math.round((range.endStep + 1) * scale) - 1)
        : bar.stepsPerBar - 1;
    let columns = [...bar.columns];
    for (let sIdx = sStart; sIdx <= sEnd; sIdx++) {
      const col = columns[sIdx]!;
      if (col.notes.length === 0) {
        if (!col.restDurationSteps) continue;
        const nextNote = columns.slice(sIdx + 1).find((c) => c.notes.length > 0);
        const maxSteps = Math.max(1, (nextNote?.stepInBar ?? bar.stepsPerBar) - sIdx);
        const nextRest = Math.min(durationSteps, maxSteps);
        columns = clearOverlappingRests(columns, bar, sIdx, Math.min(bar.stepsPerBar, sIdx + nextRest));
        columns[sIdx] = { ...columns[sIdx]!, restDurationSteps: nextRest };
        continue;
      }
      columns = clearOverlappingRests(columns, bar, sIdx, Math.min(bar.stepsPerBar, sIdx + durationSteps));
      columns[sIdx] = {
        ...columns[sIdx]!,
        notes: columns[sIdx]!.notes.map((n) => ({ ...n, durationSteps })),
      };
    }
    return { ...bar, columns };
  });
}

/**
 * Toggles a technique (`pm`, `h`, `p`, `b`, `s`, `v`) across an entire sequential selection range.
 * If every targeted note/column already has `technique`, it clears it; otherwise it applies it to all.
 */
export function toggleTechniqueForRange(
  bars: readonly TabBar[],
  range: TabSelectionRange,
  technique: TabTechniqueId,
): TabBar[] {
  let targetCount = 0;
  let alreadyActiveCount = 0;

  for (let bIdx = range.startBar; bIdx <= range.endBar; bIdx++) {
    const bar = bars[bIdx];
    if (!bar) continue;
    const sStart = bIdx === range.startBar ? range.startStep : 0;
    const sEnd = bIdx === range.endBar ? range.endStep : bar.stepsPerBar - 1;
    for (let s = sStart; s <= sEnd; s++) {
      const col = bar.columns[s];
      if (!col) continue;
      if (technique === 'pm') {
        if (col.notes.length > 0) {
          targetCount++;
          if (col.isPalmMuted || col.notes.every((n) => n.technique === 'pm')) {
            alreadyActiveCount++;
          }
        }
      } else {
        for (const n of col.notes) {
          targetCount++;
          if (n.technique === technique) alreadyActiveCount++;
        }
      }
    }
  }

  // Allow palm-muting empty selected columns too if no notes exist yet in the range
  const pmAllColumns = technique === 'pm' && targetCount === 0;
  if (pmAllColumns) {
    for (let bIdx = range.startBar; bIdx <= range.endBar; bIdx++) {
      const bar = bars[bIdx];
      if (!bar) continue;
      const sStart = bIdx === range.startBar ? range.startStep : 0;
      const sEnd = bIdx === range.endBar ? range.endStep : bar.stepsPerBar - 1;
      for (let s = sStart; s <= sEnd; s++) {
        const col = bar.columns[s];
        if (!col) continue;
        targetCount++;
        if (col.isPalmMuted) alreadyActiveCount++;
      }
    }
  }

  if (targetCount === 0) return [...bars];
  const turnOn = alreadyActiveCount < targetCount;

  return bars.map((bar, bIdx) => {
    if (bIdx < range.startBar || bIdx > range.endBar) return bar;
    const sStart = bIdx === range.startBar ? range.startStep : 0;
    const sEnd = bIdx === range.endBar ? range.endStep : bar.stepsPerBar - 1;
    return {
      ...bar,
      columns: bar.columns.map((col, sIdx) => {
        if (sIdx < sStart || sIdx > sEnd) return col;
        if (technique === 'pm') {
          if (!pmAllColumns && col.notes.length === 0) return col;
          const nextNotes = col.notes.map((n) => ({
            ...n,
            technique: turnOn
              ? ('pm' as const)
              : n.technique === 'pm'
                ? undefined
                : n.technique,
          }));
          return { ...col, notes: nextNotes, isPalmMuted: turnOn };
        }
        if (col.notes.length === 0) return col;
        const nextNotes = col.notes.map((n) => ({
          ...n,
          technique: turnOn
            ? technique
            : n.technique === technique
              ? undefined
              : n.technique,
        }));
        return {
          ...col,
          notes: nextNotes,
          isPalmMuted: nextNotes.some((n) => n.technique === 'pm'),
        };
      }),
    };
  });
}

/** Toggles tied sustain across all notes inside `range`. */
export function toggleTieForRange(bars: readonly TabBar[], range: TabSelectionRange): TabBar[] {
  let total = 0;
  let tiedCount = 0;
  for (let bIdx = range.startBar; bIdx <= range.endBar; bIdx++) {
    const bar = bars[bIdx];
    if (!bar) continue;
    const sStart = bIdx === range.startBar ? range.startStep : 0;
    const sEnd = bIdx === range.endBar ? range.endStep : bar.stepsPerBar - 1;
    for (let s = sStart; s <= sEnd; s++) {
      for (const n of bar.columns[s]?.notes ?? []) {
        total++;
        if (n.tied) tiedCount++;
      }
    }
  }
  if (total === 0) return [...bars];
  const turnOn = tiedCount < total;

  return bars.map((bar, bIdx) => {
    if (bIdx < range.startBar || bIdx > range.endBar) return bar;
    const sStart = bIdx === range.startBar ? range.startStep : 0;
    const sEnd = bIdx === range.endBar ? range.endStep : bar.stepsPerBar - 1;
    return {
      ...bar,
      columns: bar.columns.map((col, sIdx) => {
        if (sIdx < sStart || sIdx > sEnd || col.notes.length === 0) return col;
        return { ...col, notes: col.notes.map((n) => ({ ...n, tied: turnOn })) };
      }),
    };
  });
}

/** Clears timed events and palm-mute flags across the selected range. */
export function clearRange(bars: readonly TabBar[], range: TabSelectionRange): TabBar[] {
  return bars.map((bar, bIdx) => {
    if (bIdx < range.startBar || bIdx > range.endBar) return bar;
    const sStart = bIdx === range.startBar ? range.startStep : 0;
    const sEnd = bIdx === range.endBar ? range.endStep : bar.stepsPerBar - 1;
    return {
      ...bar,
      columns: bar.columns.map((col, sIdx) =>
        sIdx < sStart || sIdx > sEnd ? col : { ...col, notes: [], restDurationSteps: undefined, isPalmMuted: false },
      ),
    };
  });
}

/** Moves the active editor cursor cleanly across strings, steps, and measure boundaries. */
export function moveCursor(
  bars: readonly TabBar[],
  cursor: TabCursor,
  deltaStep: number,
  deltaString: number,
  stringCount = 6,
): TabCursor {
  if (bars.length === 0) return { barIndex: 0, stepInBar: 0, stringIndex: 0 };
  const maxStringIdx = Math.max(0, stringCount - 1);
  const nextString = Math.max(0, Math.min(maxStringIdx, cursor.stringIndex + deltaString));
  let barIdx = Math.max(0, Math.min(bars.length - 1, cursor.barIndex));
  let step = cursor.stepInBar + deltaStep;

  while (step < 0 && barIdx > 0) {
    barIdx--;
    step += bars[barIdx]!.stepsPerBar;
  }
  while (step >= bars[barIdx]!.stepsPerBar && barIdx < bars.length - 1) {
    step -= bars[barIdx]!.stepsPerBar;
    barIdx++;
  }
  const maxStep = Math.max(0, bars[barIdx]!.stepsPerBar - 1);
  return {
    barIndex: barIdx,
    stepInBar: Math.max(0, Math.min(maxStep, step)),
    stringIndex: nextString,
  };
}

/** Builds breadcrumb trail from root down to `folderId`. */
export function getFolderBreadcrumbs(
  folders: readonly TabFolder[],
  folderId: string | null,
): TabFolder[] {
  if (!folderId) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const trail: TabFolder[] = [];
  const seen = new Set<string>();
  let cur: string | null = folderId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const f = byId.get(cur);
    if (!f) break;
    trail.unshift(f);
    cur = f.parentId;
  }
  return trail;
}

/** Returns true if `candidateParentId` equals `folderId` or is nested inside `folderId` (cycle guard). */
export function isFolderDescendant(
  folders: readonly TabFolder[],
  candidateParentId: string | null,
  folderId: string,
): boolean {
  if (!candidateParentId) return false;
  if (candidateParentId === folderId) return true;
  const byId = new Map(folders.map((f) => [f.id, f]));
  const seen = new Set<string>();
  let cur: string | null = candidateParentId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    if (cur === folderId) return true;
    cur = byId.get(cur)?.parentId ?? null;
  }
  return false;
}

/** Counts all nested subfolders and tabs inside `folderId` (for delete confirmation warnings). */
export function countFolderContents(
  state: TabLibraryState,
  folderId: string,
): { subfolderCount: number; tabCount: number } {
  const scopeIds = new Set<string>([folderId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of state.folders) {
      if (f.parentId && scopeIds.has(f.parentId) && !scopeIds.has(f.id)) {
        scopeIds.add(f.id);
        expanded = true;
      }
    }
  }
  const subfolderCount = scopeIds.size - 1;
  const tabCount = state.tabs.filter((t) => t.folderId !== null && scopeIds.has(t.folderId)).length;
  return { subfolderCount, tabCount };
}

/** Returns true if dragging `folderId` into `targetParentId` is a valid non-cyclic move. */
export function canMoveFolder(
  folders: readonly TabFolder[],
  folderId: string,
  targetParentId: string | null,
): boolean {
  const folder = folders.find((f) => f.id === folderId);
  if (!folder) return false;
  if (folder.parentId === targetParentId) return false;
  return !isFolderDescendant(folders, targetParentId, folderId);
}

/** Moves a folder to `targetParentId` (`null` for root) immutably, rejecting cycles and no-ops. */
export function moveFolderInLibrary(
  state: TabLibraryState,
  folderId: string,
  targetParentId: string | null,
): TabLibraryState {
  if (!canMoveFolder(state.folders, folderId, targetParentId)) return state;
  const now = new Date().toISOString();
  return {
    ...state,
    folders: state.folders.map((f) =>
      f.id === folderId ? { ...f, parentId: targetParentId, updatedAt: now } : f,
    ),
  };
}

/** Moves a tab document to `targetFolderId` (`null` for root) immutably. */
export function moveTabInLibrary(
  state: TabLibraryState,
  tabId: string,
  targetFolderId: string | null,
): TabLibraryState {
  const existing = state.tabs.find((t) => t.id === tabId);
  if (!existing || existing.folderId === targetFolderId) return state;
  const now = new Date().toISOString();
  return {
    ...state,
    tabs: state.tabs.map((t) =>
      t.id === tabId ? { ...t, folderId: targetFolderId, updatedAt: now } : t,
    ),
  };
}

/** Deletes a folder, all nested subfolders, and tabs inside them. */
export function deleteFolderCascade(state: TabLibraryState, folderId: string): TabLibraryState {
  const removedIds = new Set<string>([folderId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of state.folders) {
      if (f.parentId && removedIds.has(f.parentId) && !removedIds.has(f.id)) {
        removedIds.add(f.id);
        expanded = true;
      }
    }
  }
  return {
    ...state,
    folders: state.folders.filter((f) => !removedIds.has(f.id)),
    tabs: state.tabs.filter((t) => !t.folderId || !removedIds.has(t.folderId)),
  };
}

/** Creates a blank 4-measure tab document ready for Guitar-Pro-style composition. */
export function createBlankTabDocument(
  title = 'Untitled Tab',
  folderId: string | null = null,
  bpm = 120,
  tuning?: GuitarTuningConfig,
): CustomTabDocument {
  const now = new Date().toISOString();
  return {
    id: createUid('tabdoc'),
    title,
    artist: 'Original',
    folderId,
    bpm,
    tuning: normalizeGuitarTuning(tuning),
    bars: [
      createEmptyBar(0, 4, 16, { section: 'Riff A' }),
      createEmptyBar(1, 4, 16),
      createEmptyBar(2, 4, 16),
      createEmptyBar(3, 4, 16),
    ],
    createdAt: now,
    updatedAt: now,
  };
}

/** Seeds a starter Google-Drive-style folder collection with playable metal & blues etudes. */
export function createDefaultTabLibrary(): TabLibraryState {
  const now = new Date().toISOString();
  const fRiffs = 'folder-riffs';
  const fMetal = 'folder-metal-sub';
  const fLeads = 'folder-leads';

  const gallopBars = structuredBarsToTabBars([
    {
      barNumber: 1,
      section: 'Gallop Riff',
      steps: 16,
      notes: [
        { s: 6, f: 0, t: 0, d: 2, k: 'pm' },
        { s: 6, f: 0, t: 2, d: 1, k: 'pm' },
        { s: 6, f: 0, t: 3, d: 1, k: 'pm' },
        { s: 6, f: 0, t: 4, d: 2, k: 'pm' },
        { s: 6, f: 0, t: 6, d: 1, k: 'pm' },
        { s: 6, f: 0, t: 7, d: 1, k: 'pm' },
        { s: 5, f: 7, t: 8, d: 2 },
        { s: 4, f: 9, t: 8, d: 2 },
        { s: 6, f: 0, t: 10, d: 2, k: 'pm' },
        { s: 5, f: 5, t: 12, d: 2 },
        { s: 4, f: 7, t: 12, d: 2 },
        { s: 5, f: 7, t: 14, d: 2 },
        { s: 4, f: 9, t: 14, d: 2 },
      ],
    },
    {
      barNumber: 2,
      steps: 16,
      notes: [
        { s: 6, f: 0, t: 0, d: 2, k: 'pm' },
        { s: 6, f: 0, t: 2, d: 1, k: 'pm' },
        { s: 6, f: 0, t: 3, d: 1, k: 'pm' },
        { s: 5, f: 3, t: 4, d: 4 },
        { s: 4, f: 5, t: 4, d: 4 },
        { s: 5, f: 5, t: 8, d: 4 },
        { s: 4, f: 7, t: 8, d: 4 },
        { s: 6, f: 0, t: 12, d: 4 },
        { s: 5, f: 2, t: 12, d: 4 },
      ],
    },
  ]);

  const bluesBendBars = structuredBarsToTabBars([
    {
      barNumber: 1,
      section: 'E Minor Blues',
      steps: 8,
      notes: [
        { s: 3, f: 12, t: 0, d: 1 },
        { s: 3, f: 14, t: 1, d: 2, k: 'b' },
        { s: 2, f: 12, t: 3, d: 1 },
        { s: 1, f: 12, t: 4, d: 1 },
        { s: 2, f: 15, t: 5, d: 1, k: 'p' },
        { s: 2, f: 12, t: 6, d: 2, k: 'v' },
      ],
    },
    {
      barNumber: 2,
      steps: 8,
      notes: [
        { s: 3, f: 14, t: 0, d: 1, k: 'p' },
        { s: 3, f: 12, t: 1, d: 1 },
        { s: 4, f: 14, t: 2, d: 2 },
        { s: 3, f: 12, t: 4, d: 1, k: 'h' },
        { s: 3, f: 14, t: 5, d: 1 },
        { s: 4, f: 14, t: 6, d: 2, k: 'v' },
      ],
    },
  ]);

  return {
    version: 1,
    folders: [
      { id: SONGS_FOLDER_ID, name: 'Songs', parentId: null, createdAt: now, updatedAt: now },
      { id: fRiffs, name: 'Riffs & Drills', parentId: null, createdAt: now, updatedAt: now },
      { id: fMetal, name: 'Metal Gallops', parentId: fRiffs, createdAt: now, updatedAt: now },
      { id: fLeads, name: 'Blues & Leads', parentId: null, createdAt: now, updatedAt: now },
    ],
    tabs: [
      {
        id: 'starter-tab-gallop',
        title: 'Thrash Gallop & Power Chord Etude',
        artist: 'Practice Studio',
        folderId: fMetal,
        bpm: 150,
        bars: gallopBars,
        starred: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'starter-tab-blues',
        title: 'E Minor Pentatonic Bend & Legato Phrase',
        artist: 'Practice Studio',
        folderId: fLeads,
        bpm: 96,
        bars: bluesBendBars,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}

/** Converts custom tab bars back to clean ASCII for backward-compatible WorkoutBlock serialization. */
export function tabBarsToAsciiSnippet(
  bars: readonly TabBar[],
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): string {
  return barsToAsciiTab([...bars], tuning);
}
