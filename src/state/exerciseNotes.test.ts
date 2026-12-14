import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from '../domain/backup';
import { applyExerciseNote, MAX_EXERCISE_NOTE_LENGTH, normalizeExerciseNotes } from '../domain/exerciseNotes';
import { createStudyBlock } from '../domain/linkedWorkouts';
import { newStudy, reviseStudy } from '../domain/studies';
import {
  applyExerciseRevision, createInitialPracticeData, mergePracticeExercises, mergePracticeStudies,
  normalizePracticeData, serializePracticeMetadata,
} from './storage';

const initial = createInitialPracticeData();
const now = Date.parse('2026-12-14T00:00:00.000Z');
const id = 'custom-' + 'a'.repeat(64);
const withTrainer = applyExerciseRevision(initial, id, {
  id, title: 'Triplets', cues: '', trainer: 'gallop-sync', settings: { patternId: 'reverse-gallop' },
}, now);

describe('personal exercise notes', () => {
  it('keeps exact text across edits and backups without changing the score, coaching cues or workout', () => {
    const study = { ...newStudy('guitar', id), title: 'Permutations', cues: 'Alternate pick' };
    const first = reviseStudy(study);
    const workout = { ...initial.customWorkouts[0]!, blocks: [createStudyBlock(study)] };
    const data = mergePracticeStudies({ ...initial, customWorkouts: [workout] }, [first]);
    const text = ' 80 bpm\nTry 83 next time.\n';
    const edited = applyExerciseNote(data, id, text, now);
    expect(edited.studies).toBe(data.studies);
    expect(edited.customWorkouts).toBe(data.customWorkouts);
    expect(edited.customWorkouts[0]!.blocks[0]!.cues).toEqual([study.cues]);
    expect(edited.practiceActivities).toBe(data.practiceActivities);
    expect(applyExerciseNote(edited, id, text, now + 1)).toBe(edited);

    const renamed = mergePracticeStudies(edited, [reviseStudy({ ...study, title: 'Triplets' }, [first])]);
    expect(renamed.exerciseNotes).toEqual([{ id, value: text, updatedAtIso: new Date(now).toISOString() }]);
    expect(normalizePracticeData(JSON.parse(serializePracticeMetadata(renamed))).exerciseNotes).toEqual(edited.exerciseNotes);
    const backup = parseBackup(serializeBackup(renamed), initial);
    expect(backup.ok && backup.data.exerciseNotes).toEqual(edited.exerciseNotes);
    const legacy = parseBackup(JSON.stringify({ app: 'guitarist.tools', schemaVersion: 2, data: {} }), edited);
    expect(legacy.ok && legacy.data.exerciseNotes).toEqual([]);
  });

  it('merges by ID and advances past a fast peer to keep an offline clear', () => {
    expect(applyExerciseNote(initial, id, '', now)).toBe(initial);
    const saved = applyExerciseNote(initial, id, 'Bar 3', now);
    const peer = applyExerciseNote(saved, 'legato', '   ', now);
    const cleared = applyExerciseNote(saved, id, '', now - 1000);
    const merged = mergePracticeExercises(peer, [], [], [], cleared.exerciseNotes);
    expect(merged.exerciseNotes).toEqual([
      { id, updatedAtIso: new Date(now + 1).toISOString(), value: null },
      { id: 'legato', updatedAtIso: new Date(now).toISOString(), value: '   ' },
    ]);
    expect(mergePracticeExercises(merged, [], [], [], peer.exerciseNotes)).toBe(merged);
    const backup = parseBackup(serializeBackup(merged), saved);
    expect(backup.ok && backup.data.exerciseNotes).toEqual(merged.exerciseNotes);
  });

  it('clears notes on custom trainer deletion and keeps them on built-in reset', () => {
    const notes = applyExerciseNote(applyExerciseNote(withTrainer, id, 'Bar 3', now), 'legato', 'Slow', now);
    expect(applyExerciseRevision(notes, id, null, NaN)).toBe(notes);
    const deleted = applyExerciseRevision(notes, id, null, now);
    expect(deleted.exerciseNotes).toEqual([
      { id, updatedAtIso: new Date(now + 1).toISOString(), value: null },
      { id: 'legato', updatedAtIso: new Date(now).toISOString(), value: 'Slow' },
    ]);
    expect(mergePracticeExercises(deleted, [], [], [], notes.exerciseNotes)).toBe(deleted);
    expect(applyExerciseNote(deleted, id, 'Stale workout', now + 100)).toBe(deleted);
    expect(applyExerciseRevision(deleted, 'legato', null, now).exerciseNotes).toBe(deleted.exerciseNotes);
  });

  it('supersedes an offline note when the deleting device has no text', () => {
    const cleared = applyExerciseNote(applyExerciseNote(withTrainer, id, 'Old', now), id, '', now + 1);
    expect(applyExerciseNote(cleared, id, '', now + 2)).toBe(cleared);
    const peer = applyExerciseNote(withTrainer, id, 'Offline edit', now + 2);
    for (const local of [withTrainer, cleared]) {
      const deleted = applyExerciseRevision(local, id, null, now + 3);
      expect(deleted.exerciseNotes).toEqual([{ id, value: null, updatedAtIso: new Date(now + 3).toISOString() }]);
      expect(mergePracticeExercises(deleted, [], [], [], peer.exerciseNotes)).toBe(deleted);
      const synced = mergePracticeExercises(peer, deleted.exerciseLibrary, [], [], deleted.exerciseNotes);
      expect(synced.exerciseNotes).toEqual(deleted.exerciseNotes);
      expect(serializeBackup(synced)).not.toContain('Offline edit');
    }
  });

  it('breaks ties by UTF-16 order with clears winning in both directions', () => {
    const row = { id, updatedAtIso: new Date(now).toISOString(), value: '🎸' };
    const other = { ...row, value: '\ue000' };
    const cleared = { ...row, value: null };
    for (const entries of [[row, other], [other, row]]) {
      expect(normalizeExerciseNotes(entries)).toEqual([other]);
      expect(normalizeExerciseNotes([cleared, ...entries])).toEqual([cleared]);
      expect(normalizeExerciseNotes([...entries, cleared])).toEqual([cleared]);
    }
  });

  it('validates exercise IDs and limits text to 4000 UTF-16 units', () => {
    const value = '🎸'.repeat(MAX_EXERCISE_NOTE_LENGTH / 2);
    const valid = { id: 'study-guitar-legato', updatedAtIso: new Date(now).toISOString(), value };
    expect(normalizeExerciseNotes([
      null, valid, { ...valid, id: 'unknown' }, { ...valid, id: id + 'b' },
      { ...valid, updatedAtIso: 'invalid' },
      ...[false, '', '\ud800', value + 'a'].map(text => ({ ...valid, id: 'legato', value: text })),
    ])).toEqual([valid]);
    expect(applyExerciseNote(initial, 'unknown', value, now)).toBe(initial);
    expect(applyExerciseNote(initial, id, value + 'a', now)).toBe(initial);
    expect(applyExerciseNote(initial, valid.id, value, now).exerciseNotes).toEqual([valid]);
  });
});
