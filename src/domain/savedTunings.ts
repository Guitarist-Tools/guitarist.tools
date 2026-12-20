import type { InstrumentFamily } from './modes/types';
import type { PracticeData } from './types';
import {
  changeTuningStringCount,
  inferTuningInstrument,
  MIN_OPEN_STRING_MIDI,
  normalizeGuitarTuning,
  sameTuning,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from './tuning';

/** Selecting a saved tuning copies its pitches. Tabs never depend on this entry's ID. */
export interface SavedTuning {
  readonly id: string;
  readonly name: string;
  readonly tuning: GuitarTuningConfig;
  /** Legacy presets have no clock until the first edit. */
  readonly updatedAtIso?: string;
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
export function normalizeSavedTunings(raw: unknown, resolveNameConflicts = false): readonly SavedTuning[] {
  if (!Array.isArray(raw)) return [];
  const saved: SavedTuning[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const pitches = new Set<string>();
  for (const entry of raw) {
    if (saved.length >= MAX_SAVED_TUNINGS) break;
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') continue;
    const id = entry.id.trim();
    let name = entry.name.trim();
    if (!id || id.length > MAX_SAVED_TUNING_ID_LENGTH || ids.has(id)) continue;
    if (!name || name.length > MAX_SAVED_TUNING_NAME_LENGTH) continue;
    const tuning = readTuning(entry.tuning);
    if (!tuning) continue;
    const notes = `${inferTuningInstrument(tuning)}:${tuning.midiNotes.join(',')}`;
    if (pitches.has(notes)) continue;
    if (resolveNameConflicts) {
      const base = name;
      for (let i = 2; names.has(nameKey(name, tuning)); i++) {
        const suffix = ` (${i})`;
        name = base.slice(0, MAX_SAVED_TUNING_NAME_LENGTH - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
      }
    }
    const label = nameKey(name, tuning);
    if (names.has(label)) continue;
    ids.add(id);
    names.add(label);
    pitches.add(notes);
    const time = typeof entry.updatedAtIso === 'string' ? Date.parse(entry.updatedAtIso) : NaN;
    saved.push({ id, name, tuning, ...(Number.isFinite(time) ? { updatedAtIso: new Date(time).toISOString() } : {}) });
  }
  return saved;
}

/** Stamp only edited presets, including deletions, so an offline device can't undo another edit. */
export function applySavedTunings(data: PracticeData, next: readonly SavedTuning[], nowMs: number): PracticeData {
  const prior = new Map(data.savedTunings?.map(row => [row.id, row]));
  const deleted = new Map(Object.entries(data.deletedSavedTuningIds ?? {}));
  const stamp = (id: string, row?: SavedTuning) => new Date(Math.max(
    nowMs, (Date.parse(row?.updatedAtIso ?? '') || 0) + 1, (Date.parse(deleted.get(id) ?? '') || 0) + 1,
  )).toISOString();
  const savedTunings = normalizeSavedTunings(next).map(row => {
    const old = prior.get(row.id);
    prior.delete(row.id);
    if (old && row.name === old.name && sameTuning(row.tuning, old.tuning)) return old;
    const updatedAtIso = stamp(row.id, old);
    deleted.delete(row.id);
    return { ...row, updatedAtIso };
  });
  for (const [id, old] of prior) deleted.set(id, stamp(id, old));
  return { ...data, savedTunings, deletedSavedTuningIds: deleted.size ? Object.fromEntries(deleted) : undefined };
}

/** A sync reload can race the debounced save. Keep only newer local edits over the merged disk state. */
export function mergePendingSavedTunings(disk: PracticeData, pending: PracticeData): PracticeData {
  const rows = new Map(disk.savedTunings?.map(row => [row.id, row]));
  const deleted = new Map(Object.entries(disk.deletedSavedTuningIds ?? {}));
  let changed = false;
  for (const [id, time] of Object.entries(pending.deletedSavedTuningIds ?? {})) {
    if (time <= (deleted.get(id) ?? '') || time < (rows.get(id)?.updatedAtIso ?? '')) continue;
    rows.delete(id);
    deleted.set(id, time);
    changed = true;
  }
  for (const row of pending.savedTunings ?? []) {
    if (!row.updatedAtIso || row.updatedAtIso <= (rows.get(row.id)?.updatedAtIso ?? '')
      || row.updatedAtIso <= (deleted.get(row.id) ?? '')) continue;
    rows.set(row.id, row);
    deleted.delete(row.id);
    changed = true;
  }
  if (!changed) return disk;
  const latest = [...rows.values()].sort((a, b) => (b.updatedAtIso ?? '').localeCompare(a.updatedAtIso ?? ''));
  return {
    ...disk,
    savedTunings: normalizeSavedTunings(latest, true),
    deletedSavedTuningIds: deleted.size ? Object.fromEntries(deleted) : undefined,
  };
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
