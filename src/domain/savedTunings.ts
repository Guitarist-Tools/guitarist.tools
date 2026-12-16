import { inferTuningInstrument, normalizeGuitarTuning, type GuitarTuningConfig } from './tuning';

/** Selecting a saved tuning copies its pitches. Tabs never depend on this entry's ID. */
export interface SavedTuning {
  readonly id: string;
  readonly name: string;
  readonly tuning: GuitarTuningConfig;
}

export const MAX_SAVED_TUNING_NAME_LENGTH = 64;

function nameKey(name: string, tuning: GuitarTuningConfig) {
  return `${inferTuningInstrument(tuning)}:${tuning.stringCount}:${name.trim().normalize('NFKC').toLowerCase()}`;
}

export function savedTuningNameTaken(
  entries: readonly SavedTuning[], name: string, tuning: GuitarTuningConfig, exceptId?: string,
): boolean {
  const key = nameKey(name, tuning);
  return entries.some(entry => entry.id !== exceptId && nameKey(entry.name, entry.tuning) === key);
}

/** Reject damaged snapshots instead of saving a default or clamped tuning under the user's name. */
function readTuning(raw: Partial<GuitarTuningConfig> | undefined): GuitarTuningConfig | undefined {
  const pitches = raw?.midiNotes;
  if (!raw || !Array.isArray(pitches) || pitches.length !== raw.stringCount) return;
  const tuning = normalizeGuitarTuning(raw);
  if (tuning.stringCount !== raw.stringCount || tuning.midiNotes.some((midi, i) => midi !== pitches[i])) return;
  if (raw.instrument !== undefined && inferTuningInstrument(tuning) !== raw.instrument) return;
  return tuning;
}

export function normalizeSavedTunings(raw: unknown): readonly SavedTuning[] {
  if (!Array.isArray(raw)) return [];
  const saved: SavedTuning[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const pitches = new Set<string>();
  for (const entry of raw) {
    if (typeof entry?.id !== 'string' || typeof entry.name !== 'string') continue;
    const id = entry.id.trim();
    const name = entry.name.trim();
    if (!id || ids.has(id) || !name || name.length > MAX_SAVED_TUNING_NAME_LENGTH) continue;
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
