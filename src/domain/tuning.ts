import type { SavedTuning } from './savedTunings';
import { NOTES } from './music';
import type { InstrumentFamily } from './modes/types';

export type GuitarStringCount = 4 | 5 | 6 | 7 | 8;
export type StringCount = GuitarStringCount;

export interface GuitarTuningConfig {
  readonly stringCount: GuitarStringCount;
  readonly presetId: string;
  /** Open-string MIDI pitches ordered high-to-low (index 0 = 1st/highest string ... stringCount-1 = lowest). */
  readonly midiNotes: readonly number[];
  /** Optional instrument discriminator (`'bass'` on bass tunings; omitted or `'guitar'` on guitar tunings). */
  readonly instrument?: InstrumentFamily;
}

export type InstrumentTuningConfig = GuitarTuningConfig;

export interface GuitarTuningPreset {
  readonly id: string;
  readonly name: string;
  readonly stringCount: GuitarStringCount;
  /** High-to-low MIDI notes (index 0 = high e / 1st string). */
  readonly midiNotes: readonly number[];
  readonly instrument?: InstrumentFamily;
}

export type InstrumentTuningPreset = GuitarTuningPreset;

export interface TunerStringSpec {
  readonly stringIndex: number; // 0 = highest string
  readonly note: string;
  readonly midi: number;
  readonly name: string; // '1st', '2nd', ..., '8th'
  readonly label: string; // e.g. 'E2', 'B1', 'F#1'
}

export const MIN_OPEN_STRING_MIDI = 21; // A0
export const MAX_OPEN_STRING_MIDI = 76; // E5

export const GUITAR_TUNING_PRESETS: readonly GuitarTuningPreset[] = [
  // 6-String Presets
  { id: '6-standard', name: 'Standard E', stringCount: 6, midiNotes: [64, 59, 55, 50, 45, 40] },
  { id: '6-drop-d', name: 'Drop D', stringCount: 6, midiNotes: [64, 59, 55, 50, 45, 38] },
  { id: '6-eb-standard', name: 'Eb Standard (Half-Step Down)', stringCount: 6, midiNotes: [63, 58, 54, 49, 44, 39] },
  { id: '6-d-standard', name: 'D Standard (Full-Step Down)', stringCount: 6, midiNotes: [62, 57, 53, 48, 43, 38] },
  { id: '6-drop-db', name: 'Drop C# / Db', stringCount: 6, midiNotes: [63, 58, 54, 49, 44, 37] },
  { id: '6-drop-c', name: 'Drop C', stringCount: 6, midiNotes: [62, 57, 53, 48, 43, 36] },
  { id: '6-c-standard', name: 'C Standard', stringCount: 6, midiNotes: [60, 55, 51, 46, 41, 36] },
  { id: '6-drop-b', name: 'Drop B', stringCount: 6, midiNotes: [61, 56, 52, 47, 42, 35] },
  { id: '6-dadgad', name: 'DADGAD', stringCount: 6, midiNotes: [62, 57, 55, 50, 45, 38] },
  { id: '6-open-g', name: 'Open G', stringCount: 6, midiNotes: [62, 59, 55, 50, 43, 38] },

  // 7-String Presets
  { id: '7-standard', name: 'Standard B', stringCount: 7, midiNotes: [64, 59, 55, 50, 45, 40, 35] },
  { id: '7-drop-a', name: 'Drop A', stringCount: 7, midiNotes: [64, 59, 55, 50, 45, 40, 33] },
  { id: '7-bb-standard', name: 'Bb Standard', stringCount: 7, midiNotes: [63, 58, 54, 49, 44, 39, 34] },
  { id: '7-drop-ab', name: 'Drop G# / Ab', stringCount: 7, midiNotes: [63, 58, 54, 49, 44, 39, 32] },
  { id: '7-a-standard', name: 'A Standard', stringCount: 7, midiNotes: [62, 57, 53, 48, 43, 38, 33] },
  { id: '7-drop-g', name: 'Drop G', stringCount: 7, midiNotes: [62, 57, 53, 48, 43, 38, 31] },

  // 8-String Presets
  { id: '8-standard', name: 'Standard F#', stringCount: 8, midiNotes: [64, 59, 55, 50, 45, 40, 35, 30] },
  { id: '8-drop-e', name: 'Drop E', stringCount: 8, midiNotes: [64, 59, 55, 50, 45, 40, 35, 28] },
  { id: '8-f-standard', name: 'F Standard', stringCount: 8, midiNotes: [63, 58, 54, 49, 44, 39, 34, 29] },
  { id: '8-drop-eb', name: 'Drop Eb', stringCount: 8, midiNotes: [63, 58, 54, 49, 44, 39, 34, 27] },
  { id: '8-e-standard', name: 'E Standard (Full-Step Down)', stringCount: 8, midiNotes: [62, 57, 53, 48, 43, 38, 33, 28] },
];

export const BASS_TUNING_PRESETS: readonly GuitarTuningPreset[] = [
  // 4-String Bass Presets (high-to-low)
  { id: '4-bass-standard', name: 'Standard E', stringCount: 4, midiNotes: [43, 38, 33, 28], instrument: 'bass' },
  { id: '4-bass-drop-d', name: 'Drop D', stringCount: 4, midiNotes: [43, 38, 33, 26], instrument: 'bass' },
  { id: '4-bass-eb-standard', name: 'Eb Standard (Half-Step Down)', stringCount: 4, midiNotes: [42, 37, 32, 27], instrument: 'bass' },
  { id: '4-bass-d-standard', name: 'D Standard (Full-Step Down)', stringCount: 4, midiNotes: [41, 36, 31, 26], instrument: 'bass' },
  { id: '4-bass-b-standard', name: 'B Standard (BEAD)', stringCount: 4, midiNotes: [38, 33, 28, 23], instrument: 'bass' },

  // 5-String Bass Presets (high-to-low)
  { id: '5-bass-standard', name: 'Standard B', stringCount: 5, midiNotes: [43, 38, 33, 28, 23], instrument: 'bass' },
  { id: '5-bass-drop-a', name: 'Drop A', stringCount: 5, midiNotes: [43, 38, 33, 28, 21], instrument: 'bass' },
  { id: '5-bass-eb-standard', name: 'Bb Standard (Half-Step Down)', stringCount: 5, midiNotes: [42, 37, 32, 27, 22], instrument: 'bass' },
  { id: '5-bass-tenor', name: 'Tenor E–C (EADGC)', stringCount: 5, midiNotes: [48, 43, 38, 33, 28], instrument: 'bass' },

  // 6-String Bass Presets (high-to-low: C3 G2 D2 A1 E1 B0)
  { id: '6-bass-standard', name: 'Standard B–C', stringCount: 6, midiNotes: [48, 43, 38, 33, 28, 23], instrument: 'bass' },
  { id: '6-bass-drop-a', name: 'Drop A–C', stringCount: 6, midiNotes: [48, 43, 38, 33, 28, 21], instrument: 'bass' },
];

export const ALL_TUNING_PRESETS: readonly GuitarTuningPreset[] = [
  ...GUITAR_TUNING_PRESETS,
  ...BASS_TUNING_PRESETS,
];

export const DEFAULT_GUITAR_TUNING_CONFIG: GuitarTuningConfig = {
  stringCount: 6,
  presetId: '6-standard',
  midiNotes: [64, 59, 55, 50, 45, 40],
};

export const DEFAULT_BASS_TUNING_CONFIG: GuitarTuningConfig = {
  stringCount: 4,
  presetId: '4-bass-standard',
  midiNotes: [43, 38, 33, 28],
  instrument: 'bass',
};

const ORDINAL_NAMES = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'] as const;

function isValidStringCount(val: unknown): val is GuitarStringCount {
  return val === 4 || val === 5 || val === 6 || val === 7 || val === 8;
}

function buildTuningConfig(
  stringCount: GuitarStringCount,
  presetId: string,
  midiNotes: readonly number[],
  instrument: InstrumentFamily,
): GuitarTuningConfig {
  const tuning = { stringCount, presetId, midiNotes: [...midiNotes] };
  // Keep the guitar tag when these pitches alone would be mistaken for a six-string bass.
  return instrument === 'bass' || inferTuningInstrument(tuning) !== instrument
    ? { ...tuning, instrument }
    : tuning;
}

/** Infers whether a tuning belongs to `'bass'` or `'guitar'`, disambiguating 6-string bass (`C3..B0`) from 6-string guitar. */
export function inferTuningInstrument(
  tuning: Pick<GuitarTuningConfig, 'stringCount' | 'midiNotes' | 'instrument'>,
): InstrumentFamily {
  if (tuning.instrument === 'bass' || tuning.instrument === 'guitar') {
    return tuning.instrument;
  }
  if (tuning.stringCount === 4 || tuning.stringCount === 5) return 'bass';
  if (tuning.stringCount === 6 && tuning.midiNotes.length === 6) {
    const highest = tuning.midiNotes[0] ?? 64;
    const lowest = tuning.midiNotes[5] ?? 40;
    if (lowest <= 31 && highest <= 52) return 'bass';
  }
  return 'guitar';
}

/** Returns all built-in tuning presets for an instrument and string count. */
export function getTuningPresetsForInstrument(
  instrument: InstrumentFamily,
  stringCount: GuitarStringCount,
): readonly GuitarTuningPreset[] {
  const pool = instrument === 'bass' ? BASS_TUNING_PRESETS : GUITAR_TUNING_PRESETS;
  return pool.filter((p) => p.stringCount === stringCount);
}

/** Returns all built-in tuning presets for a given string count (4–8), optionally filtered by instrument. */
export function getTuningPresetsForStringCount(
  stringCount: GuitarStringCount,
  instrument?: InstrumentFamily,
): readonly GuitarTuningPreset[] {
  const resolvedInstrument: InstrumentFamily =
    instrument ?? (stringCount === 4 || stringCount === 5 ? 'bass' : 'guitar');
  return getTuningPresetsForInstrument(resolvedInstrument, stringCount);
}

/** Returns the default standard tuning config for a given instrument and optional string count. */
export function getDefaultTuningForInstrument(
  instrument: InstrumentFamily,
  stringCount?: GuitarStringCount,
): GuitarTuningConfig {
  const defaultCount: GuitarStringCount = stringCount ?? (instrument === 'bass' ? 4 : 6);
  const pool = instrument === 'bass' ? BASS_TUNING_PRESETS : GUITAR_TUNING_PRESETS;
  const preset = pool.find((p) => p.stringCount === defaultCount) ?? pool[0]!;
  return buildTuningConfig(preset.stringCount, preset.id, preset.midiNotes, instrument);
}

/** Returns the default standard tuning config for a 4-, 5-, 6-, 7-, or 8-string instrument. */
export function getDefaultTuningForStringCount(
  stringCount: GuitarStringCount,
  instrument?: InstrumentFamily,
): GuitarTuningConfig {
  const resolvedInstrument: InstrumentFamily =
    instrument ?? (stringCount === 4 || stringCount === 5 ? 'bass' : 'guitar');
  return getDefaultTuningForInstrument(resolvedInstrument, stringCount);
}

/** Looks up a preset by ID across guitar & bass catalogs and returns a fresh immutable `GuitarTuningConfig`. */
export function getTuningConfigByPresetId(presetId: string): GuitarTuningConfig | null {
  const preset = ALL_TUNING_PRESETS.find((p) => p.id === presetId);
  if (!preset) return null;
  const instrument: InstrumentFamily = preset.instrument === 'bass' ? 'bass' : 'guitar';
  return buildTuningConfig(preset.stringCount, preset.id, preset.midiNotes, instrument);
}

/** Finds a matching built-in preset ID for the given string count and MIDI array, or `'custom'`. */
export function matchTuningPresetId(
  stringCount: GuitarStringCount,
  midiNotes: readonly number[],
  instrument?: InstrumentFamily,
): string {
  const pool =
    instrument === 'bass'
      ? BASS_TUNING_PRESETS
      : instrument === 'guitar'
        ? GUITAR_TUNING_PRESETS
        : ALL_TUNING_PRESETS;
  const match = pool.find(
    (p) =>
      p.stringCount === stringCount &&
      p.midiNotes.length === midiNotes.length &&
      p.midiNotes.every((m, idx) => m === midiNotes[idx]),
  );
  return match ? match.id : 'custom';
}

function resolveValidInstrumentForCount(
  count: GuitarStringCount,
  candidate: InstrumentFamily,
): InstrumentFamily {
  if (count === 4 || count === 5) return 'bass';
  if (count === 7 || count === 8) return 'guitar';
  return candidate;
}

/** Normalizes any partial/untrusted tuning object into a valid 4–8-string `GuitarTuningConfig`. */
export function normalizeGuitarTuning(
  raw: Partial<GuitarTuningConfig> | null | undefined,
  fallbackInstrument: InstrumentFamily = 'guitar',
): GuitarTuningConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return getDefaultTuningForInstrument(fallbackInstrument);
  }
  const explicitInstrument =
    raw.instrument === 'bass' || raw.instrument === 'guitar' ? raw.instrument : undefined;
  const count: GuitarStringCount = isValidStringCount(raw.stringCount)
    ? raw.stringCount
    : fallbackInstrument === 'bass'
      ? 4
      : 6;

  if (Array.isArray(raw.midiNotes) && raw.midiNotes.length === count) {
    const inferredRaw = inferTuningInstrument({
      stringCount: count,
      midiNotes: raw.midiNotes.map((m) => (typeof m === 'number' && Number.isFinite(m) ? Math.round(m) : 40)),
      instrument: explicitInstrument,
    });
    const resolvedInstrument = resolveValidInstrumentForCount(count, inferredRaw);
    const fallback = getDefaultTuningForInstrument(resolvedInstrument, count);
    const cleanMidi = raw.midiNotes.map((m, idx) => {
      const num =
        typeof m === 'number' && Number.isFinite(m)
          ? Math.round(m)
          : (fallback.midiNotes[idx] ?? 40);
      return Math.max(MIN_OPEN_STRING_MIDI, Math.min(MAX_OPEN_STRING_MIDI, num));
    });
    const matchedId = matchTuningPresetId(count, cleanMidi, resolvedInstrument);
    return buildTuningConfig(count, matchedId, cleanMidi, resolvedInstrument);
  }

  if (typeof raw.presetId === 'string') {
    const fromPreset = getTuningConfigByPresetId(raw.presetId);
    if (fromPreset && fromPreset.stringCount === count) return fromPreset;
  }

  const resolvedInstrument = resolveValidInstrumentForCount(
    count,
    explicitInstrument ?? fallbackInstrument,
  );
  return getDefaultTuningForInstrument(resolvedInstrument, count);
}

/** Custom tunings can share a preset ID but have different open pitches. */
export function sameTuning(a: GuitarTuningConfig, b: GuitarTuningConfig): boolean {
  return a.stringCount === b.stringCount && inferTuningInstrument(a) === inferTuningInstrument(b)
    && a.midiNotes.every((pitch, i) => pitch === b.midiNotes[i]);
}

/** Switches a tuning config to a new string count (4–8), preserving its instrument family. */
export function changeTuningStringCount(
  current: GuitarTuningConfig,
  nextCount: GuitarStringCount,
  targetInstrument?: InstrumentFamily,
): GuitarTuningConfig {
  const instrument = targetInstrument ?? inferTuningInstrument(current);
  if (current.stringCount === nextCount && inferTuningInstrument(current) === instrument) {
    return current;
  }
  return getDefaultTuningForInstrument(instrument, nextCount);
}

/** Updates a single open string's MIDI pitch immutably and resolves preset vs custom status. */
export function setTuningStringMidi(
  tuning: GuitarTuningConfig,
  stringIndex: number,
  nextMidi: number,
): GuitarTuningConfig {
  if (stringIndex < 0 || stringIndex >= tuning.stringCount) return tuning;
  const clamped = Math.max(MIN_OPEN_STRING_MIDI, Math.min(MAX_OPEN_STRING_MIDI, Math.round(nextMidi)));
  const midiNotes = tuning.midiNotes.map((m, idx) => (idx === stringIndex ? clamped : m));
  const instrument = inferTuningInstrument(tuning);
  return buildTuningConfig(
    tuning.stringCount,
    matchTuningPresetId(tuning.stringCount, midiNotes, instrument),
    midiNotes,
    instrument,
  );
}

/** Formats a MIDI note number as pitch + octave (e.g. `40 -> "E2"`, `30 -> "F#1"`). */
export function formatMidiNoteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTES[pc] ?? 'C'}${octave}`;
}

/** Formats a MIDI note number as pitch class only (e.g. `40 -> "E"`, `30 -> "F#"`). */
export function formatMidiPitchClass(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  return NOTES[pc] ?? 'C';
}

/** Returns the open-string MIDI pitch for a given string index (0 = highest string). */
export function getStringOpenMidi(
  stringIndex: number,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
): number {
  return tuning.midiNotes[stringIndex] ?? DEFAULT_GUITAR_TUNING_CONFIG.midiNotes[stringIndex] ?? 40;
}

/** Returns tab/fretboard string labels ordered high-to-low (index 0 = 1st/highest string). */
export function getTuningStringLabels(tuning: GuitarTuningConfig): string[] {
  const lowestPitchClass = formatMidiPitchClass(tuning.midiNotes[tuning.midiNotes.length - 1] ?? 40);
  return tuning.midiNotes.map((midi, idx) => {
    const pc = formatMidiPitchClass(midi);
    // Keep the classic lowercase 'e' on string 1 when it shares pitch class with a lower E string
    if (idx === 0 && pc === 'E' && lowestPitchClass === 'E') return 'e';
    if (idx === 0 && pc.length === 1 && tuning.midiNotes.slice(1).some((m) => formatMidiPitchClass(m) === pc)) {
      return pc.toLowerCase();
    }
    return pc;
  });
}

/** Returns open-string pitch classes (0–11) ordered high-to-low matching `tuning.midiNotes`. */
export function getTuningPitchClasses(tuning: GuitarTuningConfig): number[] {
  return tuning.midiNotes.map((m) => ((m % 12) + 12) % 12);
}

/** Returns open-string tuner descriptors ordered low-to-high (e.g. 6th..1st or 8th..1st). */
export function getTuningStringsLowToHigh(tuning: GuitarTuningConfig): TunerStringSpec[] {
  const specs: TunerStringSpec[] = [];
  for (let s = tuning.stringCount - 1; s >= 0; s--) {
    const midi = tuning.midiNotes[s] ?? 40;
    specs.push({
      stringIndex: s,
      note: formatMidiPitchClass(midi),
      midi,
      name: ORDINAL_NAMES[s] ?? `${s + 1}th`,
      label: formatMidiNoteName(midi),
    });
  }
  return specs;
}

/** Formats tuning open strings low-to-high (e.g. `"E A D G B E"`, `"B E A D G B E"`). */
export function formatTuningNotesLowToHigh(tuning: GuitarTuningConfig): string {
  return getTuningStringsLowToHigh(tuning)
    .map((s) => s.note)
    .join(' ');
}

/** Formats a readable tuning display label (e.g. `"Standard E (E A D G B E)"`, `"5-String Bass Standard B (B E A D G)"`). */
export function formatTuningSummary(tuning: GuitarTuningConfig, saved?: readonly SavedTuning[]): string {
  const notes = formatTuningNotesLowToHigh(tuning);
  return `${formatTuningShortName(tuning, saved)} (${notes})`;
}

/** Returns a concise tuning name without note list (e.g. `"Standard E"`, `"7-String Standard B"`, `"4-String Bass Standard E"`). */
export function formatTuningShortName(tuning: GuitarTuningConfig, saved?: readonly SavedTuning[]): string {
  const match = saved?.find(entry => sameTuning(entry.tuning, tuning));
  if (match) return match.name;
  const instrument = inferTuningInstrument(tuning);
  const preset = ALL_TUNING_PRESETS.find(
    (p) =>
      p.id === tuning.presetId &&
      p.stringCount === tuning.stringCount &&
      (p.instrument ?? 'guitar') === instrument,
  );
  if (instrument === 'bass') {
    const label = preset ? preset.name : 'Custom';
    return `${tuning.stringCount}-String Bass ${label}`;
  }
  const countPrefix = tuning.stringCount === 6 ? '' : `${tuning.stringCount}-String `;
  return preset ? `${countPrefix}${preset.name}` : `${tuning.stringCount}-String Custom`;
}

/**
 * Resolves the effective tab tuning for a workout block, honoring explicit `block.tabTuning`,
 * falling back to the active instrument's default tuning when ASCII/bar tab data omits tuning,
 * and otherwise preserving the workspace's active tuning when it matches `instrument`.
 */
export function resolveBlockTabTuning(
  block: {
    readonly tabTuning?: GuitarTuningConfig;
    readonly tabBars?: readonly unknown[];
    readonly tab?: string;
  } | null | undefined,
  globalTuning: GuitarTuningConfig,
  instrument: InstrumentFamily = 'guitar',
): GuitarTuningConfig {
  if (block?.tabTuning) return normalizeGuitarTuning(block.tabTuning, instrument);
  const hasTabContent =
    (block?.tabBars && block.tabBars.length > 0) ||
    (typeof block?.tab === 'string' && block.tab.trim().length > 0);
  if (hasTabContent) {
    return getDefaultTuningForInstrument(instrument);
  }
  return inferTuningInstrument(globalTuning) === instrument
    ? normalizeGuitarTuning(globalTuning, instrument)
    : getDefaultTuningForInstrument(instrument);
}

/**
 * Resolves the target tuning when switching track role in tab import so switching
 * from a Bass role to a Guitar role always yields 6-string Guitar tuning even in a Bass workspace.
 */
export function resolveTuningForTabRole(
  role: 'rhythm' | 'lead' | 'solo' | 'clean' | 'bass' | 'custom',
  currentTuning: GuitarTuningConfig,
  workspaceTuning: GuitarTuningConfig,
): GuitarTuningConfig {
  if (role === 'bass' && inferTuningInstrument(currentTuning) !== 'bass') {
    return DEFAULT_BASS_TUNING_CONFIG;
  }
  if (role !== 'bass' && role !== 'custom' && inferTuningInstrument(currentTuning) === 'bass') {
    return inferTuningInstrument(workspaceTuning) === 'guitar'
      ? normalizeGuitarTuning(workspaceTuning, 'guitar')
      : DEFAULT_GUITAR_TUNING_CONFIG;
  }
  return currentTuning;
}
