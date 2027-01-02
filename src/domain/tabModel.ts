import type { ChordSpec } from './chordCatalog';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  inferTuningInstrument,
  type GuitarTuningConfig,
} from './tuning';

export type TabTrackRole = 'rhythm' | 'lead' | 'solo' | 'clean' | 'bass' | 'custom';

export type BendStyle = 'bend' | 'bend-release' | 'pre-bend' | 'pre-bend-release' | 'hold';
export type HarmonicKind = 'natural' | 'pinch' | 'artificial' | 'tapped' | 'semi';
export type SlideKind = 'shift' | 'legato' | 'in-below' | 'in-above' | 'out-down' | 'out-up';
export type WhammyKind = 'dive' | 'dip' | 'pre-dive' | 'flutter';
export type VibratoKind = 'standard' | 'wide';
export type TremoloPickSpeed = '1/8' | '1/16' | '1/32';
export type PickStrokeKind = 'down' | 'up';
export type BrushKind = 'brush-down' | 'brush-up' | 'arpeggio-down' | 'arpeggio-up' | 'rasgueado';
export type FadeKind = 'in' | 'out' | 'swell';
export type DynamicLevel = 'ppp' | 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' | 'fff';
export type TupletDivision = 3 | 5 | 6 | 7;
export type TripletFeel = 'none' | '8th' | '16th';
export type RoadmapMarker =
  | 'segno'
  | 'coda'
  | 'to-coda'
  | 'ds-al-coda'
  | 'dc-al-coda'
  | 'ds-al-fine'
  | 'dc-al-fine'
  | 'fine';
export type LeftHandFinger = '1' | '2' | '3' | '4' | 'T';

export interface TabNote {
  stringIndex: number; // 0 = highest string (e) ... stringCount - 1 = lowest string
  fret: number;
  midiNote: number;
  /** Duration in grid steps of the containing bar (e.g. on 16-step bar: 1=16th, 2=8th, 4=quarter, 8=half, 16=whole). */
  durationSteps?: number;
  /** True when note duration is dotted (1.5x base value). */
  dotted?: boolean;
  /** True when note duration is double-dotted (1.75x base value). */
  doubleDotted?: boolean;
  /** Tuplet subdivision marker (3=triplet, 5=quintuplet, 6=sextuplet, 7=septuplet). */
  tuplet?: TupletDivision;
  /** True when this note is a percussive muted/dead note (`X`). */
  dead?: boolean;
  /** True when this note is a soft ghost note (`(n)`) played quietly (~45% velocity). */
  ghost?: boolean;
  /** True when this note is accented (`>`) with extra pick attack (~125% velocity). */
  accent?: boolean;
  /** True when this note has a heavy accent / marcato (`^`, ~140% velocity). */
  heavyAccent?: boolean;
  /** True when this note is staccato (`.`, ~50% gate sustain). */
  staccato?: boolean;
  /** True when played via right-hand fretboard tapping (`T`). */
  tapped?: boolean;
  /** True when this note is a rapid grace note ornament preceding the beat. */
  grace?: boolean;
  /** Optional harmonic articulation (`natural` = `<12>`, `pinch` = `P.H.`, `artificial` = `A.H.`, `tapped` = `T.H.`, `semi` = `S.H.`). */
  harmonic?: HarmonicKind;
  /** True when note rings across subsequent notes (`let ring`). */
  letRing?: boolean;
  /** True when this note is a tied sustain continuation (printed in parentheses like `(7)` — held, not re-plucked). */
  tied?: boolean;
  technique?: 'h' | 'p' | 'b' | 's' | 'v' | 'pm';
  /** Optional slide subtype when `technique === 's'`. */
  slideKind?: SlideKind;
  /** Optional vibrato intensity when `technique === 'v'`. */
  vibratoKind?: VibratoKind;
  /** Optional bend pitch amount in semitones (0.5=¼, 1=½, 1.5=¾, 2=1/full [default], 3=1½, 4=2). */
  bendSemitones?: number;
  /** Bend contour style (`bend`, `bend-release`, `pre-bend`, `pre-bend-release`, `hold`). */
  bendStyle?: BendStyle;
  /** Optional whammy/tremolo bar articulation (`dive`, `dip`, `pre-dive`, `flutter`). */
  whammy?: WhammyKind;
  /** Optional tremolo picking speed (`1/8`, `1/16`, `1/32`). */
  tremoloPick?: TremoloPickSpeed;
  /** Optional auxiliary fret for a rapid trill (`tr`). */
  trillFret?: number;
  /** Optional volume fade envelope (`in`, `out`, `swell`). */
  fade?: FadeKind;
  /** Optional suggested left-hand fretting finger (`1`..`4` or `T`). */
  finger?: LeftHandFinger;
  /** Optional explicit notation voice (`1` = upper stems-up voice, `2` = lower stems-down voice). */
  voice?: 1 | 2;
}

export const MAX_TAB_ANNOTATION_LENGTH = 120;

export interface TabColumn {
  id: string;
  barIndex: number;
  stepInBar: number; // 0-based column index within bar
  notes: TabNote[];
  /** Duration of an explicit rest starting at this column, in bar grid steps. */
  restDurationSteps?: number;
  isPalmMuted?: boolean;
  /** Beat-level dynamic marking (`ppp`..`fff`). */
  dynamic?: DynamicLevel;
  /** Explicit pick stroke direction (`down` = `⊓`, `up` = `V`). */
  pickStroke?: PickStrokeKind;
  /** Chord strum/arpeggio roll articulation. */
  brush?: BrushKind;
  /** Optional chord symbol printed above this beat (e.g. `Em`, `Asus2`, `G5`). */
  chordName?: string;
  /** Generated symbol source for transposition, ignored once the text is edited. */
  chordSpec?: ChordSpec;
  /** Optional free-text performance annotation above this beat (e.g. `"Clean"`, `"Neck PU"`). */
  annotation?: string;
  /** Optional syllable lyric aligned under this beat. */
  lyric?: string;
  /** Optional crescendo/decrescendo hairpin marker. */
  hairpin?: 'cresc' | 'decresc';
}

export const TAB_BEAT_TYPES = [1, 2, 4, 8, 16, 32] as const;
export type TabBeatType = typeof TAB_BEAT_TYPES[number];

export interface TabBar {
  index: number;
  /** Printed measure number from the PDF (e.g. starts at 5 after a 4-bar intro rest). */
  barNumber?: number;
  stepsPerBar: number; // typically 8, 16, or 32 (or 10/20 for 5/4, 4 for 2/4)
  /** Beats per measure (defaults to 4 for 4/4 time; 5 for 5/4; 6 for 6/8; 12 for 12/8). */
  beats?: number;
  /** Time signature denominator. A missing denominator means quarter notes. */
  beatType?: TabBeatType;
  /** Optional mid-song tempo change printed at this measure (e.g. 180 or 208 BPM). */
  bpm?: number;
  /** Optional printed section header (e.g. "Intro 1", "Verse 2", "Chorus", "Solo"). */
  section?: string;
  /** True when a repeat-open barline (`|:`) begins at this measure. */
  repeatStart?: boolean;
  /** When set (>= 2), a repeat-close barline (`:|`) ends at this measure with this repeat count. */
  repeatEnd?: number;
  /** Optional alternate ending bracket (`1` = 1st ending, `2` = 2nd ending, `3` = 3rd ending). */
  volta?: number;
  /** True when this is an incomplete pickup measure (anacrusis) exempt from under-fill validation. */
  anacrusis?: boolean;
  /** True when this measure is played in Free Time / rubato (exempt from strict beat-capacity checks). */
  freeTime?: boolean;
  /** True when a double barline (`||`) closes this measure. */
  doubleBarline?: boolean;
  /** Optional key signature label (e.g. `C`, `G`, `Em`, `F#m`) starting at this measure. */
  keySignature?: string;
  /** Optional swing / triplet feel rhythmic interpretation starting at this measure. */
  tripletFeel?: TripletFeel;
  /** Optional musical roadmap navigation marker (`segno`, `coda`, `ds-al-coda`, `dc-al-fine`, `fine`). */
  roadmap?: RoadmapMarker;
  /** True when a fermata hold applies to this measure. */
  fermata?: boolean;
  /** Optional tempo ramp (`rit` = ritardando, `accel` = accelerando). */
  tempoRamp?: 'rit' | 'accel';
  columns: TabColumn[];
}

export interface TabTrack {
  id: string;
  name: string;
  role: TabTrackRole;
  bpm: number;
  tuning?: GuitarTuningConfig;
  rawAscii: string;
  bars: TabBar[];
  sourceFileName?: string;
}

export interface UploadedTabSong {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  tracks: TabTrack[];
  updatedAt: string;
}

/**
 * Resolves the effective tempo (BPM) at `barIndex` by walking backwards to the nearest
 * explicit mid-song tempo change (`bar.bpm`), falling back to `baseBpm`.
 */
export function getEffectiveBpmAtBar(
  bars: readonly TabBar[],
  baseBpm: number,
  barIndex: number,
): number {
  const safeBase = Number.isFinite(baseBpm) && baseBpm > 0 ? baseBpm : 120;
  if (bars.length === 0) return safeBase;
  const start = Math.max(0, Math.min(bars.length - 1, barIndex));
  for (let i = start; i >= 0; i -= 1) {
    const barBpm = bars[i]?.bpm;
    if (typeof barBpm === 'number' && Number.isFinite(barBpm) && barBpm > 0) {
      return barBpm;
    }
  }
  return safeBase;
}

const STRING_LINE_RE = /^\s*([a-gA-G][#b♯♭]?|[1-8])?\s*(?:[|:]+|(?=-{2,}))(.+)$/;

function isLikelyTabLine(line: string): boolean {
  const m = STRING_LINE_RE.exec(line);
  if (!m) return false;
  const label = m[1];
  const body = m[2] ?? '';
  const hyphens = body.match(/-/g)?.length ?? 0;
  const hasBarOrFret = /[\d|]/.test(body);
  // Prefixed lines need hyphens or frets/barlines; unprefixed lines must look unmistakably like tab lines
  if (label) {
    return hyphens >= 2 || (hasBarOrFret && /[-|\d\s/\\hpb~xX]+$/.test(body.trim()));
  }
  return hyphens >= 4 && body.includes('|');
}

function stringLetterToIndex(
  rawLabel: string | undefined,
  linePosInGroup: number,
  stringCount: number,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): number {
  const maxIdx = Math.max(0, stringCount - 1);
  const label = (rawLabel ?? '').trim();
  if (!label) return Math.min(maxIdx, Math.max(0, linePosInGroup));
  if (/^[1-8]$/.test(label)) return Math.min(maxIdx, Number(label) - 1);
  // Alternate tunings can repeat labels, e.g. D on strings 4 and 6 in Drop D.
  if (
    stringCount !== 6 ||
    inferTuningInstrument(tuning) === 'bass' ||
    tuning.presetId !== '6-standard'
  ) {
    return Math.min(maxIdx, Math.max(0, linePosInGroup));
  }
  const base = label[0] ?? 'E';
  if (base === 'e') return 0;
  if (base === 'B' || base === 'b') return 1;
  if (base === 'G' || base === 'g') return 2;
  if (base === 'D' || base === 'd') return 3;
  if (base === 'A' || base === 'a') return 4;
  if (base === 'E') return linePosInGroup === 0 ? 0 : 5;
  return Math.min(maxIdx, Math.max(0, linePosInGroup));
}

export interface StructuredBarNoteInput {
  s: number; // 1 (high e) .. stringCount (low E)
  f: number; // fret 0..24
  t: number; // step index 0..63
  d?: number; // optional duration in steps (1=16th on 16-step bar, 2=8th, 4=quarter, etc.)
  dotted?: boolean; // true when note duration is dotted (1.5x base value)
  tuplet?: 3; // triplet subdivision marker
  dead?: boolean; // percussive muted/dead note (X)
  ghost?: boolean; // soft ghost note printed in parentheses without tie
  accent?: boolean; // accented note (>)
  harmonic?: HarmonicKind; // natural (<12>) or pinch (P.H.)
  letRing?: boolean; // rings across subsequent notes
  tie?: boolean; // true when this note is a tied sustain continuation printed in parentheses e.g. (7)
  k?: string; // optional technique: h, p, b, s, v, pm
  bend?: number; // optional bend pitch in semitones (0.5=1/4, 1=half, 1.5=3/4, 2=full, 3=1.5, 4=2)
  bendStyle?: BendStyle; // optional bend contour: bend, bend-release, pre-bend
  voice?: 1 | 2; // optional explicit notation voice (1 = upper, 2 = lower)
}

export interface StructuredBarInput {
  barNumber?: number;
  steps?: number;
  beats?: number;
  beatType?: 4 | 8;
  bpm?: number;
  section?: string;
  sustain?: boolean;
  repeatStart?: boolean;
  repeatEnd?: number;
  volta?: number;
  notes?: StructuredBarNoteInput[];
  rests?: { t: number; d: number }[];
}

function normalizeTechnique(k?: string): TabNote['technique'] | undefined {
  if (!k) return undefined;
  const v = k.toLowerCase().trim();
  if (v === 'h' || v === 'p' || v === 'b' || v === 's' || v === 'v' || v === 'pm') return v;
  if (v === '/' || v === '\\' || v === 'slide') return 's';
  if (v === '~' || v === 'vib') return 'v';
  return undefined;
}

function normalizeBendStyle(style?: string): BendStyle | undefined {
  if (!style) return undefined;
  const v = style.toLowerCase().trim();
  if (
    v === 'bend' ||
    v === 'bend-release' ||
    v === 'pre-bend' ||
    v === 'pre-bend-release' ||
    v === 'hold'
  ) {
    return v;
  }
  if (v === 'release') return 'bend-release';
  return undefined;
}

function normalizeHarmonic(kind?: string): HarmonicKind | undefined {
  if (!kind) return undefined;
  const v = kind.toLowerCase().trim();
  if (
    v === 'natural' ||
    v === 'pinch' ||
    v === 'artificial' ||
    v === 'tapped' ||
    v === 'semi'
  ) {
    return v;
  }
  return undefined;
}

function resolveStepsPerBar(rawSteps: unknown, maxStep: number, beats: number): number {
  const numSteps = typeof rawSteps === 'number' && Number.isFinite(rawSteps) ? Math.round(rawSteps) : 0;
  if (numSteps >= 4 && numSteps <= 64 && numSteps > maxStep) return numSteps;
  const defaultEighths = Math.max(4, Math.round(beats * 2));
  const defaultSixteenths = Math.max(8, Math.round(beats * 4));
  return maxStep >= defaultEighths ? Math.max(defaultSixteenths, maxStep + 1) : defaultEighths;
}

/**
 * Recomputes every note's MIDI pitch in `bars` for `tuning`, dropping any notes whose
 * `stringIndex >= tuning.stringCount` when downsizing string count (e.g. 8 -> 6).
 */
export function recomputeBarsMidiForTuning(
  bars: readonly TabBar[],
  tuning: GuitarTuningConfig,
): TabBar[] {
  return bars.map((bar) => ({
    ...bar,
    columns: bar.columns.map((col) => {
      const nextNotes = col.notes
        .filter((note) => note.stringIndex >= 0 && note.stringIndex < tuning.stringCount)
        .map((note) => ({
          ...note,
          midiNote: (tuning.midiNotes[note.stringIndex] ?? 40) + note.fret,
        }));
      return {
        ...col,
        notes: nextNotes,
        isPalmMuted: nextNotes.length > 0 ? col.isPalmMuted || nextNotes.some((n) => n.technique === 'pm') : col.isPalmMuted,
      };
    }),
  }));
}

function buildTabNoteFromStructured(
  n: StructuredBarNoteInput,
  stringIndex: number,
  openMidi: number,
  step: number,
  stepsPerBar: number,
): TabNote {
  const fret = Math.max(0, Math.min(24, Math.round(n.f)));
  const rawDur =
    typeof n.d === 'number' && Number.isFinite(n.d) && n.d >= 1
      ? Math.min(stepsPerBar - step, Math.round(n.d))
      : undefined;
  const isTied = Boolean(n.tie);
  const rawTech = normalizeTechnique(n.k);
  const bendSemitones =
    typeof n.bend === 'number' && Number.isFinite(n.bend) && n.bend > 0 && n.bend <= 6
      ? Math.round(n.bend * 2) / 2
      : undefined;
  const bendStyle = normalizeBendStyle(n.bendStyle);
  const harmonic = normalizeHarmonic(n.harmonic);
  // Keep sustain-compatible articulations (`v` vibrato, `s` slide-out) even on tied continuations
  const technique = isTied
    ? rawTech === 'v' || rawTech === 's'
      ? rawTech
      : undefined
    : (rawTech ?? (bendSemitones !== undefined || bendStyle !== undefined ? 'b' : undefined));

  return {
    stringIndex,
    fret,
    midiNote: openMidi + fret,
    ...(rawDur !== undefined ? { durationSteps: rawDur } : {}),
    ...(n.dotted ? { dotted: true } : {}),
    ...(n.tuplet === 3 ? { tuplet: 3 as const } : {}),
    ...(n.dead ? { dead: true } : {}),
    ...(n.ghost ? { ghost: true } : {}),
    ...(n.accent ? { accent: true } : {}),
    ...(harmonic ? { harmonic } : {}),
    ...(n.letRing ? { letRing: true } : {}),
    ...(isTied ? { tied: true } : {}),
    ...(technique ? { technique } : {}),
    ...(bendSemitones !== undefined ? { bendSemitones } : {}),
    ...(bendStyle ? { bendStyle } : {}),
    ...(n.voice === 1 || n.voice === 2 ? { voice: n.voice } : {}),
  };
}

/** Converts compact structured JSON bar objects into playable `TabBar[]`. */
export function structuredBarsToTabBars(
  rawBars: readonly StructuredBarInput[],
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
  options?: { preserveLeadingRests?: boolean },
): TabBar[] {
  const bars: TabBar[] = [];
  const maxStringIdx = tuning.stringCount - 1;
  const preserveLeadingRests = Boolean(options?.preserveLeadingRests);

  for (const raw of rawBars) {
    const rawNotes = Array.isArray(raw?.notes) ? raw.notes : [];
    const beats =
      typeof raw?.beats === 'number' && Number.isFinite(raw.beats) && raw.beats >= 2 && raw.beats <= 12
        ? Math.round(raw.beats)
        : 4;
    const beatType = raw?.beatType === 8 ? 8 : undefined;
    const rawRests = Array.isArray(raw?.rests) ? raw.rests : [];
    const restMap = new Map<number, number>();
    for (const rest of rawRests) {
      if (!Number.isFinite(rest?.t) || !Number.isFinite(rest?.d) || rest.d < 1) continue;
      const step = Math.max(0, Math.min(63, Math.round(rest.t)));
      restMap.set(step, Math.round(rest.d));
    }
    const maxRestStep = Math.max(0, ...restMap.keys());
    const maxStep = rawNotes.reduce((acc, n) => Math.max(acc, Number.isFinite(n?.t) ? Math.round(n.t) : 0), maxRestStep);
    const stepsPerBar = resolveStepsPerBar(raw?.steps, maxStep, beats);
    const colMap = new Map<number, TabNote[]>();

    for (const n of rawNotes) {
      if (!n || typeof n.s !== 'number' || typeof n.t !== 'number') continue;
      if (typeof n.f !== 'number' && !n.dead) continue;
      const stringIndex = Math.max(0, Math.min(maxStringIdx, Math.round(n.s) - 1));
      const step = Math.max(0, Math.min(stepsPerBar - 1, Math.round(n.t)));
      const openMidi = tuning.midiNotes[stringIndex] ?? 40;
      const existing = colMap.get(step) ?? [];
      if (!existing.some((e) => e.stringIndex === stringIndex)) {
        const safeNote = typeof n.f === 'number' ? n : { ...n, f: 0 };
        existing.push(buildTabNoteFromStructured(safeNote, stringIndex, openMidi, step, stepsPerBar));
        colMap.set(step, existing);
        restMap.delete(step);
      }
    }

    // Infer missing note durations cleanly from spacing to the next event in the bar
    const activeSteps = [...colMap.keys(), ...restMap.keys()].sort((a, b) => a - b);
    for (let idx = 0; idx < activeSteps.length; idx++) {
      const step = activeSteps[idx]!;
      const nextStep = activeSteps[idx + 1] ?? stepsPerBar;
      const inferredDur = Math.max(1, nextStep - step);
      for (const note of colMap.get(step) ?? []) {
        if (note.durationSteps === undefined) {
          note.durationSteps = inferredDur;
        }
      }
    }

    // Skip leading empty rest bars before the instrument enters (unless preserving exact multi-track alignment)
    if (activeSteps.length === 0 && bars.length === 0 && !raw?.sustain && !preserveLeadingRests) continue;

    const barIndex = bars.length;
    const bpm =
      typeof raw?.bpm === 'number' && Number.isFinite(raw.bpm) && raw.bpm >= 40 && raw.bpm <= 260
        ? Math.round(raw.bpm)
        : undefined;
    const barNumber =
      typeof raw?.barNumber === 'number' && Number.isFinite(raw.barNumber) && raw.barNumber >= 1
        ? Math.round(raw.barNumber)
        : undefined;
    const section = typeof raw?.section === 'string' && raw.section.trim() ? raw.section.trim() : undefined;
    const repeatEnd =
      typeof raw?.repeatEnd === 'number' && Number.isFinite(raw.repeatEnd) && raw.repeatEnd >= 2
        ? Math.round(raw.repeatEnd)
        : undefined;
    const volta =
      typeof raw?.volta === 'number' && Number.isFinite(raw.volta) && raw.volta >= 1 && raw.volta <= 4
        ? Math.round(raw.volta)
        : undefined;

    const columns: TabColumn[] = Array.from({ length: stepsPerBar }, (_, stepInBar) => {
      const notes = colMap.get(stepInBar) ?? [];
      const restDuration = restMap.get(stepInBar);
      return {
        id: `b${barIndex}-s${stepInBar}`,
        barIndex,
        stepInBar,
        notes,
        ...(restDuration !== undefined ? { restDurationSteps: Math.min(restDuration, stepsPerBar - stepInBar) } : {}),
        isPalmMuted: notes.some((n) => n.technique === 'pm'),
      };
    });
    bars.push({
      index: barIndex,
      ...(barNumber !== undefined ? { barNumber } : {}),
      stepsPerBar,
      ...(beats !== 4 ? { beats } : {}),
      ...(beatType ? { beatType } : {}),
      ...(bpm !== undefined ? { bpm } : {}),
      ...(section ? { section } : {}),
      ...(raw?.repeatStart ? { repeatStart: true } : {}),
      ...(repeatEnd !== undefined ? { repeatEnd } : {}),
      ...(volta !== undefined ? { volta } : {}),
      columns,
    });
  }

  return bars;
}

function isColumnPalmMuted(col: TabColumn): boolean {
  return Boolean(col.isPalmMuted || col.notes.some((n) => n.technique === 'pm'));
}

/** Renders `TabBar[]` back into clean, aligned 6/7/8-string ASCII guitar tablature (4 bars per system, preserving P.M. spans). */
export function barsToAsciiTab(
  bars: readonly TabBar[],
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): string {
  const stringLabels = getTuningStringLabels(tuning);
  const stringCount = stringLabels.length;
  const systems: string[] = [];
  for (let start = 0; start < bars.length; start += 4) {
    const slice = bars.slice(start, start + 4);
    const systemHasPm = slice.some((b) => b.columns.some(isColumnPalmMuted));
    let pmLine = 'PM|';
    const lines = stringLabels.map((prefix) => `${prefix.padEnd(2, ' ')}|`);

    for (const bar of slice) {
      for (let cIdx = 0; cIdx < bar.columns.length; cIdx++) {
        const col = bar.columns[cIdx]!;
        if (systemHasPm) {
          const curPm = isColumnPalmMuted(col);
          const prevPm = cIdx > 0 && isColumnPalmMuted(bar.columns[cIdx - 1]!);
          const nextPm = cIdx + 1 < bar.columns.length && isColumnPalmMuted(bar.columns[cIdx + 1]!);
          if (curPm) {
            pmLine += !prevPm ? (nextPm ? 'PM--' : 'PM  ') : nextPm ? '----' : '--- ';
          } else {
            pmLine += '    ';
          }
        }
        for (let s = 0; s < stringCount; s++) {
          const note = col.notes.find((n) => n.stringIndex === s);
          if (note) {
            const tech = note.technique && note.technique !== 'pm' ? note.technique : '';
            const token = note.tied ? `(${note.fret})` : `${note.fret}${tech}`;
            lines[s] += token.padEnd(4, '-');
          } else {
            lines[s] += '----';
          }
        }
      }
      if (systemHasPm) pmLine += '|';
      for (let s = 0; s < stringCount; s++) {
        lines[s] += '|';
      }
    }

    systems.push(systemHasPm ? [pmLine, ...lines].join('\n') : lines.join('\n'));
  }
  return systems.join('\n\n');
}

function readFretAt(
  line: string,
  col: number,
): { fret: number; tied?: boolean; technique?: TabNote['technique'] } | null {
  const ch = line[col];
  if (!ch) return null;

  // Support parenthesized tied notes like `(7)` or `(12)`
  if (ch === '(') {
    const d1 = line[col + 1] ?? '';
    if (d1 < '0' || d1 > '9') return null;
    const d2 = line[col + 2] ?? '';
    const isTwo = d2 >= '0' && d2 <= '9';
    const close = line[col + (isTwo ? 3 : 2)] ?? '';
    if (close !== ')') return null;
    const fret = isTwo ? Number(`${d1}${d2}`) : Number(d1);
    return Number.isFinite(fret) && fret >= 0 && fret <= 24 ? { fret, tied: true } : null;
  }

  if (ch < '0' || ch > '9') return null;
  // Skip digits already consumed inside `(...)` or second digit of a two-digit fret
  const prev = col > 0 ? line[col - 1] : '';
  const prev2 = col > 1 ? line[col - 2] : '';
  if (prev === '(' || prev2 === '(' || (prev && prev >= '0' && prev <= '9')) return null;

  const next = line[col + 1] ?? '';
  const isTwoDigit = next >= '0' && next <= '9';
  const fret = isTwoDigit ? Number(`${ch}${next}`) : Number(ch);
  if (!Number.isFinite(fret) || fret < 0 || fret > 24) return null;

  const after = line[col + (isTwoDigit ? 2 : 1)] ?? '';
  const technique: TabNote['technique'] | undefined =
    after === 'h'
      ? 'h'
      : after === 'p'
        ? 'p'
        : after === 'b'
          ? 'b'
          : after === '/' || after === '\\'
            ? 's'
            : after === '~'
              ? 'v'
              : undefined;

  return { fret, technique };
}

const PM_LINE_RE = /^\s*(?:P\.?\s*M\.?)\s*(?:\|(.*)|([-._*\s|P.M]+))$/i;

function isLikelyPmLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^\s*PM\s*\|/i.test(line)) return true;
  return /P\.?\s*M\.?/i.test(trimmed) && !isLikelyTabLine(line);
}

function splitPmSegments(pmLine: string, firstTabLine: string, barCount: number): string[] {
  const pmPipeIdx = pmLine.indexOf('|');
  if (pmPipeIdx >= 0) {
    return pmLine
      .slice(pmPipeIdx + 1)
      .split('|')
      .map((seg) => seg.trimEnd());
  }
  // Align un-piped "P.M.----  P.M.--" annotations to the first tab line's barline positions
  const tabPipeIdx = firstTabLine.indexOf('|');
  if (tabPipeIdx < 0) return Array.from({ length: barCount }, () => '');
  const barBounds: Array<[number, number]> = [];
  let start = tabPipeIdx + 1;
  for (let i = start; i < firstTabLine.length; i++) {
    if (firstTabLine[i] === '|') {
      if (i - start >= 2) barBounds.push([start, i]);
      start = i + 1;
    }
  }
  return barBounds.map(([s, e]) => pmLine.slice(s, e));
}

function isCharColPalmMuted(pmSeg: string, col: number): boolean {
  if (!pmSeg || col < 0 || col >= pmSeg.length) return false;
  const ch = pmSeg[col]!;
  return ch !== ' ' && ch !== '\t';
}

/**
 * Parses 4-, 5-, 6-, 7-, or 8-string ASCII guitar/bass tab text into structured bars, columns, and MIDI notes.
 * Works cleanly with multi-stanza tabs, barlines (`|`), chords/power chords, two-digit frets, and P.M. lines.
 */
export function parseAsciiTabToBars(
  ascii: string,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): TabBar[] {
  const maxStrings = tuning.stringCount;
  const rawLines = ascii.replace(/\r\n/g, '\n').split('\n');
  const groups: Array<{ lines: string[]; pmLine?: string }> = [];
  let current: string[] = [];
  let pendingPmLine: string | undefined;

  for (const line of rawLines) {
    if (isLikelyTabLine(line)) {
      current.push(line);
      if (current.length === maxStrings) {
        groups.push({ lines: current, pmLine: pendingPmLine });
        current = [];
        pendingPmLine = undefined;
      }
    } else if (current.length === 0 && isLikelyPmLine(line)) {
      pendingPmLine = PM_LINE_RE.test(line) ? line : line;
    } else if (current.length > 0 && line.trim() !== '') {
      // Non-tab text breaks an incomplete group
      if (current.length >= 4) groups.push({ lines: current, pmLine: pendingPmLine });
      current = [];
      pendingPmLine = isLikelyPmLine(line) ? line : undefined;
    } else if (line.trim() === '' && current.length === 0) {
      pendingPmLine = undefined;
    }
  }
  if (current.length >= 4) groups.push({ lines: current, pmLine: pendingPmLine });

  const bars: TabBar[] = [];

  for (const group of groups) {
    const parsedStrings = group.lines.map((line, idx) => {
      const m = STRING_LINE_RE.exec(line);
      const letter = m?.[1];
      const body = (m?.[2] ?? '').replace(/\|\*|\*\|/g, '|').replace(/\|:+|:+\|/g, '|').replace(/\|{2,}/g, '|');
      return {
        stringIndex: stringLetterToIndex(letter, idx, maxStrings, tuning),
        segments: body
          .split('|')
          .map((seg) => seg.trimEnd())
          .filter((seg) => seg.length >= 2),
      };
    });

    const barCount = Math.max(...parsedStrings.map((s) => s.segments.length), 0);
    const pmSegments = group.pmLine
      ? splitPmSegments(group.pmLine, group.lines[0] ?? '', barCount)
      : [];

    for (let b = 0; b < barCount; b++) {
      const segs = parsedStrings.map((s) => ({
        stringIndex: s.stringIndex,
        text: s.segments[b] ?? '',
      }));
      const pmSeg = pmSegments[b] ?? '';
      const maxLen = Math.max(...segs.map((s) => s.text.length), 0);
      if (maxLen === 0) continue;

      const rawEvents: { charCol: number; notes: TabNote[]; isPm: boolean }[] = [];
      for (let c = 0; c < maxLen; c++) {
        const colIsPm = isCharColPalmMuted(pmSeg, c);
        const notes: TabNote[] = [];
        for (const s of segs) {
          const hit = readFretAt(s.text, c);
          if (!hit) continue;
          const openMidi = tuning.midiNotes[s.stringIndex] ?? 40;
          notes.push({
            stringIndex: s.stringIndex,
            fret: hit.fret,
            midiNote: openMidi + hit.fret,
            ...(hit.tied ? { tied: true } : {}),
            technique: hit.tied ? undefined : (hit.technique ?? (colIsPm ? 'pm' : undefined)),
          });
        }
        if (notes.length > 0) {
          rawEvents.push({ charCol: c, notes, isPm: colIsPm });
        }
      }

      if (rawEvents.length === 0) continue;

      // Quantize character columns onto an 8-step or 16-step bar grid preserving relative timing
      const stepsPerBar = rawEvents.length > 8 ? 16 : 8;
      const barIndex = bars.length;
      const colMap = new Map<number, TabNote[]>();
      const pmMap = new Map<number, boolean>();

      for (const ev of rawEvents) {
        let slot = Math.min(stepsPerBar - 1, Math.round((ev.charCol / Math.max(1, maxLen - 1)) * (stepsPerBar - 1)));
        // Avoid colliding consecutive rapid notes onto the same slot if the next slot is free
        while (colMap.has(slot) && slot < stepsPerBar - 1) {
          slot++;
        }
        const existing = colMap.get(slot) ?? [];
        colMap.set(slot, [...existing, ...ev.notes]);
        if (ev.isPm) pmMap.set(slot, true);
      }

      const activeSlots = Array.from(colMap.keys()).sort((a, b) => a - b);
      for (let idx = 0; idx < activeSlots.length; idx++) {
        const slot = activeSlots[idx]!;
        const nextSlot = activeSlots[idx + 1] ?? stepsPerBar;
        const dur = Math.max(1, nextSlot - slot);
        for (const n of colMap.get(slot)!) {
          if (n.durationSteps === undefined) n.durationSteps = dur;
        }
      }

      const columns: TabColumn[] = Array.from({ length: stepsPerBar }, (_, stepInBar) => {
        const notes = colMap.get(stepInBar) ?? [];
        return {
          id: `b${barIndex}-s${stepInBar}`,
          barIndex,
          stepInBar,
          notes,
          isPalmMuted: Boolean(pmMap.get(stepInBar) || notes.some((n) => n.technique === 'pm')),
        };
      });

      bars.push({ index: barIndex, stepsPerBar, columns });
    }
  }

  return bars;
}

/** Starter songs so users can test synth playback, tone switching, looping & live matching immediately. */
export function createStarterTabSongs(): UploadedTabSong[] {
  const gallopRhythmAscii = `e|--------------------------------|--------------------------------|
B|--------------------------------|--------------------------------|
G|--------------------------------|------------5-----------7-------|
D|--------------------------------|------------5-----------7-------|
A|--------------------------------|----3-3-3---3---5-5-5---5-------|
E|0---0-0-0---0-0-0---0-0-0---0-0-|--------------------------------|`;

  const gallopLeadAscii = `e|--------------------------------|--------------------------------|
B|--------------------------------|--------------------------------|
G|9p7---7-9p7---7-9---7-----------|7p5---5-7p5---5-7---9---11------|
D|----9-------9-----------9---7---|----7-------7-------------------|
A|--------------------------------|--------------------------------|
E|--------------------------------|--------------------------------|`;

  const bluesRhythmAscii = `e|--------------------------------|--------------------------------|
B|--------------------------------|--------------------------------|
G|--------------------------------|--------------------------------|
D|--------------------------------|--------------------------------|
A|2---2---4---2---5---4---2---4---|2---2---4---2---5---4---2-------|
E|0---0---0---0---0---0---0---0---|0---0---0---0---0---0---0-------|`;

  const bluesSoloAscii = `e|--------------------------------|--------12------15------12------|
B|----------------12------15------|15b17-------15------12----------|
G|--------12--14------14----------|--------------------------------|
D|12--14--------------------------|--------------------------------|
A|--------------------------------|--------------------------------|
E|--------------------------------|--------------------------------|`;

  const now = new Date().toISOString();
  return [
    {
      id: 'song-demo-nwobhm',
      title: 'Iron Gallop Study (Demo)',
      artist: 'Standard E · Rhythm & Lead',
      bpm: 145,
      updatedAt: now,
      tracks: [
        {
          id: 'trk-gallop-rhythm',
          name: 'Rhythm Guitar',
          role: 'rhythm',
          bpm: 145,
          rawAscii: gallopRhythmAscii,
          bars: parseAsciiTabToBars(gallopRhythmAscii),
        },
        {
          id: 'trk-gallop-lead',
          name: 'Lead Harmony',
          role: 'lead',
          bpm: 145,
          rawAscii: gallopLeadAscii,
          bars: parseAsciiTabToBars(gallopLeadAscii),
        },
      ],
    },
    {
      id: 'song-demo-blues',
      title: 'E Minor Blues Shuffle (Demo)',
      artist: 'Standard E · Rhythm & Solo',
      bpm: 112,
      updatedAt: now,
      tracks: [
        {
          id: 'trk-blues-rhythm',
          name: 'Blues Rhythm',
          role: 'rhythm',
          bpm: 112,
          rawAscii: bluesRhythmAscii,
          bars: parseAsciiTabToBars(bluesRhythmAscii),
        },
        {
          id: 'trk-blues-solo',
          name: 'Lead Solo',
          role: 'solo',
          bpm: 112,
          rawAscii: bluesSoloAscii,
          bars: parseAsciiTabToBars(bluesSoloAscii),
        },
      ],
    },
  ];
}
