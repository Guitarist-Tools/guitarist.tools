import type { InstrumentFamily } from './modes/types';
import {
  changeTuningStringCount,
  inferTuningInstrument,
  MIN_OPEN_STRING_MIDI,
  normalizeGuitarTuning,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from './tuning';

/** Selecting a saved tuning copies its pitches. Tabs never depend on this entry's ID. */
export interface SavedTuning {
  readonly id: string;
  readonly name: string;
  readonly tuning: GuitarTuningConfig;
}

export interface DraftTuningResizeResult {
  readonly tuning: GuitarTuningConfig;
  readonly trimmedHighPitches: readonly number[];
}

export const MAX_SAVED_TUNING_NAME_LENGTH = 64;
export const MAX_SAVED_TUNING_ID_LENGTH = 128;
export const MAX_SAVED_TUNINGS = 100;

const DEFAULT_APPENDED_STRING_INTERVAL_SEMITONES = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nameKey(name: string, tuning: GuitarTuningConfig) {
  return `${inferTuningInstrument(tuning)}:${tuning.stringCount}:${name.trim().normalize('NFKC').toLowerCase()}`;
}

/** Returns whether `name` collides with another saved tuning for the same instrument and string count. */
export function savedTuningNameTaken(
  entries: readonly SavedTuning[], name: string, tuning: GuitarTuningConfig, exceptId?: string,
): boolean {
  const key = nameKey(name, tuning);
  return entries.some(entry => entry.id !== exceptId && nameKey(entry.name, entry.tuning) === key);
}

/** Reject damaged snapshots or built-in presets instead of hijacking built-in labels. */
function readTuning(raw: unknown): GuitarTuningConfig | undefined {
  if (!isRecord(raw)) return;
  const candidate = raw as Partial<GuitarTuningConfig>;
  const pitches = candidate.midiNotes;
  if (!Array.isArray(pitches) || pitches.length !== candidate.stringCount) return;
  const tuning = normalizeGuitarTuning(candidate);
  if (tuning.stringCount !== candidate.stringCount || tuning.midiNotes.some((midi, i) => midi !== pitches[i])) return;
  if (candidate.instrument !== undefined && inferTuningInstrument(tuning) !== candidate.instrument) return;
  if (tuning.presetId !== 'custom') return;
  return tuning;
}

/** Validates, deduplicates, and caps persisted custom tunings loaded from storage or backups. */
export function normalizeSavedTunings(raw: unknown): readonly SavedTuning[] {
  if (!Array.isArray(raw)) return [];
  const saved: SavedTuning[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const pitches = new Set<string>();
  for (const entry of raw) {
    if (saved.length >= MAX_SAVED_TUNINGS) break;
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') continue;
    const id = entry.id.trim();
    const name = entry.name.trim();
    if (!id || id.length > MAX_SAVED_TUNING_ID_LENGTH || ids.has(id)) continue;
    if (!name || name.length > MAX_SAVED_TUNING_NAME_LENGTH) continue;
    const tuning = readTuning(entry.tuning);
    if (!tuning) continue;
    const label = nameKey(name, tuning);
    const notes = `${inferTuningInstrument(tuning)}:${tuning.midiNotes.join(',')}`;
    if (names.has(label) || pitches.has(notes)) continue;
    ids.add(id);
    names.add(label);
    pitches.add(notes);
    saved.push({ id, name, tuning });
  }
  return saved;
}

/**
 * Resizes a custom tuning draft to `nextCount` strings while preserving high-side pitches
 * removed earlier in the same draft and ensuring appended low strings stay below the current lowest pitch.
 */
export function resizeDraftTuning(
  tuning: GuitarTuningConfig,
  trimmedHighPitches: readonly number[],
  nextCount: GuitarStringCount,
  instrument: InstrumentFamily,
): DraftTuningResizeResult {
  if (nextCount === tuning.stringCount) {
    return { tuning, trimmedHighPitches };
  }
  const fallback = changeTuningStringCount(tuning, nextCount, instrument);
  if (nextCount < tuning.stringCount) {
    const dropCount = tuning.stringCount - nextCount;
    const removed = tuning.midiNotes.slice(0, dropCount);
    const midiNotes = tuning.midiNotes.slice(dropCount);
    return {
      tuning: normalizeGuitarTuning({ ...fallback, midiNotes, instrument }),
      trimmedHighPitches: [...trimmedHighPitches, ...removed],
    };
  }
  const need = nextCount - tuning.stringCount;
  const restoreCount = Math.min(need, trimmedHighPitches.length);
  const restored = restoreCount > 0 ? trimmedHighPitches.slice(-restoreCount) : [];
  const nextTrimmed = restoreCount > 0 ? trimmedHighPitches.slice(0, -restoreCount) : trimmedHighPitches;
  const midiNotes = [...restored, ...tuning.midiNotes];
  while (midiNotes.length < nextCount) {
    const defaultMidi = fallback.midiNotes[midiNotes.length] ?? MIN_OPEN_STRING_MIDI;
    const currentLowest = midiNotes[midiNotes.length - 1] ?? defaultMidi;
    const appended =
      defaultMidi >= currentLowest
        ? Math.max(MIN_OPEN_STRING_MIDI, currentLowest - DEFAULT_APPENDED_STRING_INTERVAL_SEMITONES)
        : defaultMidi;
    midiNotes.push(appended);
  }
  return {
    tuning: normalizeGuitarTuning({ ...fallback, midiNotes, instrument }),
    trimmedHighPitches: nextTrimmed,
  };
}
