import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from '../domain/backup';
import { deleteStudy, newStudy, reviseStudy, type Study } from '../domain/studies';
import { tabFromDocument } from '../domain/studyTab';
import { applyStudy, resolveWorkoutStudy } from '../domain/studyWorkouts';
import { createBlankTabDocument, createEmptyBar } from '../domain/tabBuilder';
import { createInitialPracticeData, mergePracticeStudies, normalizePracticeData, serializePracticeMetadata } from './storage';

function score(): Study {
  const doc = createBlankTabDocument('Passage');
  doc.bars = Array.from({ length: 17 }, (_, i) => createEmptyBar(i));
  doc.bars[16]!.columns[0]!.notes = [{ stringIndex: 1, fret: 5, midiNote: 64, finger: '1' }];
  return { ...newStudy('guitar'), title: 'Intro', views: ['tab'], tab: tabFromDocument(doc) };
}

describe('portable exercise documents', () => {
  it('keeps long scores out of practice metadata but includes every revision in a backup', () => {
    const defaults = createInitialPracticeData();
    const value = score();
    const first = reviseStudy(value);
    const edit = reviseStudy({ ...value, title: 'Ending' }, [first]);
    const data = mergePracticeStudies(defaults, [first, edit]);
    const metadata = JSON.parse(serializePracticeMetadata(data));
    expect(metadata).not.toHaveProperty('studies');
    expect(normalizePracticeData(metadata, defaults, data.studies).studies).toEqual([edit, first]);
    const backup = parseBackup(serializeBackup(data), defaults);
    expect(backup.ok && backup.data.studies).toEqual([edit, first]);

    const old = parseBackup(JSON.stringify({ app: 'guitarist.tools', schemaVersion: 2, data: metadata }), data);
    expect(old.ok && old.data.studies).toEqual([]);
  });

  it('merges offline edits before updating linked workouts and resolves detached snapshots after deletion', () => {
    const defaults = createInitialPracticeData();
    const value = score();
    const first = reviseStudy(value);
    const edit = reviseStudy({ ...value, title: 'Ending' }, [first]);
    const workout = defaults.customWorkouts[0]!;
    const block = applyStudy({ ...workout.blocks[0]!, defaultBpm: 73, durationMin: 9 }, value);
    const disk = { ...defaults, studies: [first], customWorkouts: [{ ...workout, blocks: [block] }] };
    const merged = normalizePracticeData(disk, defaults, [edit]);
    expect(merged.customWorkouts[0]!.blocks[0]).toMatchObject({
      title: 'Ending', defaultBpm: 73, durationMin: 9, widget: { revision: edit.revision },
    });
    const removed = deleteStudy(value.id, [edit]);
    const deleted = mergePracticeStudies(merged, [removed]);
    const detached = deleted.customWorkouts[0]!.blocks[0]!;
    expect(detached.libraryExerciseId).toBeUndefined();
    expect(mergePracticeStudies(deleted, [edit])).toBe(deleted);
    const widget = detached.widget;
    if (widget?.type !== 'study') throw new Error('Missing study reference');
    expect(resolveWorkoutStudy(widget, deleted.studies!, k => k)).toEqual(edit.value);
    expect(JSON.stringify(detached)).not.toContain('durationSteps');
  });
});
