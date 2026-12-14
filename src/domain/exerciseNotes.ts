import { isExerciseDefinitionId, mergeRevisions, revisionTime } from './exerciseLibrary';
import type { PracticeData } from './types';

export const MAX_EXERCISE_NOTE_LENGTH = 4000;

interface ExerciseNote {
  readonly id: string;
  readonly updatedAtIso: string;
  /** Clearing a note must also clear it on an offline peer. */
  readonly value: string | null;
}
export type ExerciseNotes = readonly ExerciseNote[];

function isExerciseNoteValue(value: unknown): value is string | null {
  // Native JSON storage rejects unpaired UTF-16 surrogates.
  return value === null || (typeof value === 'string' && value.length > 0 &&
    value.length <= MAX_EXERCISE_NOTE_LENGTH && !/\p{Surrogate}/u.test(value));
}

function truncateUtf16Safe(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen);
  const last = sliced.charCodeAt(sliced.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? sliced.slice(0, -1) : sliced;
}

/** Strips unpaired UTF-16 surrogates and truncates user input safely at the UTF-16 boundary. */
export function sanitizeExerciseNoteInput(text: string): string {
  return truncateUtf16Safe(text.replace(/\p{Surrogate}/gu, ''), MAX_EXERCISE_NOTE_LENGTH);
}

export function mergeExerciseNotes(local: ExerciseNotes, incoming: ExerciseNotes): ExerciseNotes {
  return mergeRevisions(local, incoming, (a, b) =>
    b.value !== null && (a.value === null || a.value > b.value));
}

// A running workout keeps its snapshot even if a synced device deletes the exercise.
export function exerciseWasDeleted(data: PracticeData, id: string): boolean {
  return id.startsWith('custom-') && (
    data.studies?.find(row => row.id === id)?.value === null ||
    data.exerciseLibrary.find(row => row.id === id)?.definition === null
  );
}

// A null purge must supersede offline edits even when this device has no note.
export function applyExerciseNote(data: PracticeData, id: string, text: string | null, nowMs: number): PracticeData {
  const value = text === '' ? null : text;
  if (!isExerciseDefinitionId(id) || !isExerciseNoteValue(value)) return data;
  if (value !== null && exerciseWasDeleted(data, id)) return data;
  const notes = data.exerciseNotes ?? [];
  const prior = notes.find(record => record.id === id);
  if (text !== null && (prior?.value ?? null) === value) return data;
  const updatedAtIso = revisionTime(prior, nowMs);
  if (!updatedAtIso) return data;
  return { ...data, exerciseNotes: mergeExerciseNotes(notes, [{ id, value, updatedAtIso }]) };
}

export function normalizeExerciseNotes(raw: unknown): ExerciseNotes {
  if (!Array.isArray(raw)) return [];
  const valid: ExerciseNote[] = [];
  for (const row of raw) {
    if (!row || !isExerciseDefinitionId(row.id) || typeof row.updatedAtIso !== 'string') continue;
    const { id, value } = row;
    if (!isExerciseNoteValue(value)) continue;
    const time = Date.parse(row.updatedAtIso);
    if (Number.isFinite(time)) valid.push({ id, value, updatedAtIso: new Date(time).toISOString() });
  }
  return mergeExerciseNotes([], valid);
}
