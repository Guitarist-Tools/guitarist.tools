import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from '../domain/backup';
import { normalizeExerciseVisibility, type ExerciseDefinition } from '../domain/exerciseLibrary';
import { createLinkedBlock } from '../domain/linkedWorkouts';
import {
  applyExerciseRevision,
  applyExerciseVisibility,
  createInitialPracticeData,
  mergePracticeExercises,
  normalizePracticeData,
} from './storage';

const drill: ExerciseDefinition = {
  id: 'custom-abc',
  trainer: 'gallop-sync',
  title: 'My drill',
  cues: 'Listen',
  settings: { patternId: 'reverse-gallop' },
};
const stamp = Date.parse('2026-06-01T00:00:00.000Z');

describe('exercise library persistence', () => {
  it('reads older v2 data without replacing workouts or leaking definitions from a backup fallback', () => {
    const defaults = createInitialPracticeData();
    const current = applyExerciseVisibility(applyExerciseRevision(defaults, drill.id, drill, stamp), drill.id, true, stamp);
    const data = { ...defaults, exerciseLibrary: undefined, exerciseVisibility: undefined, activeStageId: 'stage-2' };
    const legacy = JSON.stringify({ app: 'guitarist.tools', schemaVersion: 2, data });
    const parsed = parseBackup(legacy, current);
    expect(parsed.ok && parsed.data).toMatchObject({
      version: 2, exerciseLibrary: [], exerciseVisibility: [], activeStageId: 'stage-2',
    });
    expect(parsed.ok && parsed.data.customWorkouts).toEqual(defaults.customWorkouts);
    expect(normalizePracticeData(data).exerciseLibrary).toEqual([]);
  });

  it('syncs a hide independently of a rename and keeps the same linked workout and history', () => {
    const defaults = createInitialPracticeData();
    const id = 'gallop-sync';
    const override = { ...drill, id };
    const edited = applyExerciseRevision(defaults, id, override, stamp);
    const hidden = applyExerciseVisibility(defaults, id, true, stamp);
    expect(hidden.exerciseLibrary).toEqual([]);
    expect(hidden.customWorkouts).toBe(defaults.customWorkouts);
    expect(hidden.practiceActivities).toBe(defaults.practiceActivities);
    const withBlock = {
      ...edited, customWorkouts: [{ ...edited.customWorkouts[0]!, blocks: [createLinkedBlock(override)] }],
    };
    const merged = mergePracticeExercises(withBlock, hidden.exerciseLibrary, hidden.exerciseVisibility);
    expect(merged.exerciseLibrary).toBe(edited.exerciseLibrary);
    expect(merged.exerciseVisibility).toEqual(hidden.exerciseVisibility);
    expect(merged.customWorkouts).toBe(withBlock.customWorkouts);
    expect(merged.customWorkouts[0]?.blocks[0]).toMatchObject({ libraryExerciseId: id, title: drill.title });
    const reset = applyExerciseRevision(merged, id, null, stamp + 2);
    expect(reset.exerciseVisibility).toEqual(hidden.exerciseVisibility);
    const restored = parseBackup(serializeBackup(reset), defaults);
    expect(restored.ok && restored.data.exerciseVisibility).toEqual(hidden.exerciseVisibility);
  });

  it('keeps a newer Show after a stale hide and prefers Hide on identical timestamps', () => {
    const defaults = createInitialPracticeData();
    const hidden = applyExerciseVisibility(defaults, drill.id, true, stamp);
    const visible = applyExerciseVisibility(hidden, drill.id, false, stamp - 500);
    expect(visible.exerciseVisibility).toEqual([
      { id: drill.id, updatedAtIso: new Date(stamp + 1).toISOString(), hidden: false },
    ]);
    expect(mergePracticeExercises(visible, [], hidden.exerciseVisibility)).toBe(visible);
    const tied = [{ ...hidden.exerciseVisibility[0]!, hidden: false }];
    expect(mergePracticeExercises(hidden, [], tied)).toBe(hidden);
    expect(normalizeExerciseVisibility([
      ...tied, ...hidden.exerciseVisibility,
      { ...tied[0]!, id: 'bad-id' },
      { ...tied[0]!, updatedAtIso: 'not-a-date' },
      { ...tied[0]!, id: 'gallop-sync', hidden: 'false' },
    ])).toEqual(hidden.exerciseVisibility);
  });

  it('round trips personal edits and built-in reset markers, even on a slow clock', () => {
    const defaults = createInitialPracticeData();
    const override = { ...drill, id: 'gallop-sync' };
    const saved = applyExerciseRevision(defaults, drill.id, drill, stamp);
    const edited = applyExerciseRevision(saved, override.id, override, stamp);
    const reset = applyExerciseRevision(edited, override.id, null, stamp - 1000);
    expect(reset.exerciseLibrary[0]).toEqual({
      id: override.id, definition: null, updatedAtIso: new Date(stamp + 1).toISOString(),
    });
    expect(mergePracticeExercises(reset, edited.exerciseLibrary)).toBe(reset);
    const restored = parseBackup(serializeBackup(reset), defaults);
    expect(restored.ok && restored.data.exerciseLibrary).toEqual(reset.exerciseLibrary);
    const renamed = applyExerciseRevision(reset, override.id, override, stamp);
    expect(renamed.exerciseLibrary[0]?.definition).toEqual(override);
  });

  it('preserves block overrides on sync and leaves a playable snapshot after offline deletion', () => {
    const defaults = createInitialPracticeData();
    const saved = applyExerciseRevision(defaults, drill.id, drill, stamp);
    const linked = { ...createLinkedBlock(drill), defaultBpm: 89, durationMin: 4 };
    const routine = { ...saved.customWorkouts[0]!, blocks: [linked] };
    const offline = { ...saved, customWorkouts: [routine] };
    const edited = applyExerciseRevision(saved, drill.id, {
      ...drill, title: 'Modified', trainer: 'gallop-sync', settings: { patternId: 'downpicking' },
    }, stamp);
    const synced = mergePracticeExercises(offline, edited.exerciseLibrary);
    const workout = synced.customWorkouts[0]!.blocks[0]!;
    expect(workout).toMatchObject({
      title: 'Modified', defaultBpm: 89, durationMin: 4, widget: { patternId: 'downpicking' },
    });
    const deleted = applyExerciseRevision(synced, drill.id, null, stamp);
    const restored = parseBackup(serializeBackup(deleted), defaults);
    if (!restored.ok) throw new Error(restored.error);
    const afterSync = mergePracticeExercises(restored.data, offline.exerciseLibrary);
    expect(afterSync.exerciseLibrary[0]?.definition).toBeNull();
    const copy = afterSync.customWorkouts[0]!.blocks[0]!;
    expect(copy.libraryExerciseId).toBeUndefined();
    expect(copy.widget).toEqual(workout.widget);
    expect(copy.defaultBpm).toBe(89);
  });
});
