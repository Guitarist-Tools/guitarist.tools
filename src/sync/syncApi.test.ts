import { describe, expect, it } from 'vitest';
import type { Workout } from '../domain/types';
import { createInitialPracticeData } from '../state/storage';
import type { TrackJobRecord } from '../tracks/types';
import { generateQrMatrix } from './qrCodeSvg';
import {
  applySyncedSongUpdate,
  collectRoutineSongIds,
  computeLocalSyncSnapshot,
  formatSyncSummary,
} from './syncApi';

describe('device sync utilities', () => {
  it('generates a valid square QR matrix with finder patterns for pairing URIs', () => {
    const uri = 'gt-pair://192.168.1.42:54321?pin=482917';
    const matrix = generateQrMatrix(uri);
    expect(matrix).not.toBeNull();
    expect(matrix!.length).toBeGreaterThanOrEqual(25);
    expect(matrix!.every((row) => row.length === matrix!.length)).toBe(true);
    // Top-left 7x7 finder outer ring must be dark modules
    expect(matrix![0]![0]).toBe(true);
    expect(matrix![0]![6]).toBe(true);
    expect(matrix![6]![0]).toBe(true);
    expect(matrix![3]![3]).toBe(true);
  });

  it('formats two-way sync summaries cleanly including pushed routine edits and BPM/session progress', () => {
    expect(
      formatSyncSummary({
        addedActivities: 5,
        totalActivities: 20,
        addedBpmLogs: 2,
        addedSessions: 1,
        addedWorkouts: 1,
        addedTabs: 3,
        addedFolders: 0,
        addedRigs: 0,
        addedChordSequences: 2,
      }),
    ).toBe('+1 routine · +5 stats · +2 BPM logs · +3 tabs · +2 chords');

    expect(
      formatSyncSummary({
        addedActivities: 0,
        totalActivities: 10,
        addedBpmLogs: 3,
        addedSessions: 2,
        addedWorkouts: 0,
        updatedWorkouts: 1,
        totalWorkouts: 2,
        totalRoutineExercises: 9,
        addedTabs: 0,
        addedFolders: 0,
        addedRigs: 0,
        addedChordSequences: 0,
      }),
    ).toBe('1 routine updated · +2 sessions · +3 BPM logs');

    // Pushing routine edits from iPhone to Mac (local received 0, host merged 1 updated routine)
    expect(
      formatSyncSummary(
        {
          addedActivities: 0,
          totalActivities: 10,
          addedBpmLogs: 0,
          addedSessions: 0,
          addedWorkouts: 0,
          updatedWorkouts: 0,
          totalWorkouts: 2,
          totalRoutineExercises: 8,
          addedTabs: 0,
          addedFolders: 0,
          addedRigs: 0,
          addedChordSequences: 0,
        },
        {
          addedActivities: 0,
          totalActivities: 10,
          addedBpmLogs: 0,
          addedSessions: 0,
          addedWorkouts: 0,
          updatedWorkouts: 1,
          totalWorkouts: 2,
          totalRoutineExercises: 8,
          addedTabs: 0,
          addedFolders: 0,
          addedRigs: 0,
          addedChordSequences: 0,
        },
      ),
    ).toBe('Sent 1 routine updated');

    expect(
      formatSyncSummary({
        addedActivities: 0,
        totalActivities: 10,
        addedBpmLogs: 0,
        addedSessions: 0,
        addedWorkouts: 0,
        addedTabs: 0,
        addedFolders: 0,
        addedRigs: 2,
        addedRigAssets: 3,
        addedChordSequences: 0,
      }),
    ).toBe('+2 rigs · +3 models/IRs');

    expect(
      formatSyncSummary({
        addedActivities: 0,
        totalActivities: 10,
        addedBpmLogs: 0,
        addedSessions: 0,
        addedWorkouts: 0,
        updatedWorkouts: 0,
        totalWorkouts: 2,
        totalRoutineExercises: 9,
        addedTabs: 0,
        addedFolders: 0,
        addedRigs: 0,
        addedChordSequences: 0,
      }),
    ).toBe('All up to date — 2 routines (9 exercises) in sync');

    expect(
      formatSyncSummary({
        addedActivities: 0,
        totalActivities: 10,
        addedBpmLogs: 0,
        addedSessions: 0,
        addedWorkouts: 0,
        addedTabs: 0,
        addedFolders: 0,
        addedRigs: 0,
        addedChordSequences: 0,
      }),
    ).toBe('Everything already up to date');
  });

  it('computes local sync snapshot and collects song IDs embedded inside routines', () => {
    const data = createInitialPracticeData();
    const snapshot = computeLocalSyncSnapshot(data);
    expect(snapshot.routineCount).toBe(1);
    expect(snapshot.routineExerciseCount).toBe(5);

    const routines: Workout[] = [
      {
        id: 'r1',
        name: 'Metal Warmup',
        description: '',
        updatedAt: '2026-12-10T00:00:00Z',
        blocks: [
          {
            id: 'b1',
            exerciseId: 'widget-song',
            title: 'Master of Puppets',
            category: 'song-rhythm',
            mode: 'timer',
            durationMin: 15,
            defaultBpm: 120,
            subdivision: 1,
            beatsPerBar: 4,
            cues: [],
            widget: { type: 'song', trackJobId: 'job-mop', songTitle: 'Master of Puppets' },
          },
        ],
      },
    ];
    expect(Array.from(collectRoutineSongIds(routines))).toEqual(['job-mop']);
  });

  it('upserts newly downloaded synced songs and removes deleted songs cleanly', () => {
    const makeJob = (id: string, title: string): TrackJobRecord => ({
      id,
      original_filename: `${title}.mp3`,
      song_title: title,
      mode: 'ensemble',
      output_format: 'wav',
      split_guitar: true,
      status: 'completed',
      progress: 100,
      stage_message: 'Done',
      duration_seconds: 210,
      created_at: '2026-12-10T00:00:00Z',
      updated_at: '2026-12-10T00:00:00Z',
      error_message: null,
      stems: [],
      beat_map_status: 'ready',
      is_variable_tempo: false,
      has_artwork: true,
    });

    const first = makeJob('song-1', 'The Trooper');
    const second = makeJob('song-2', 'Paranoid');
    const updatedFirst = makeJob('song-1', 'The Trooper (Remastered)');

    const afterAdd1 = applySyncedSongUpdate([], { addedJob: first });
    expect(afterAdd1.map((j) => j.id)).toEqual(['song-1']);

    const afterAdd2 = applySyncedSongUpdate(afterAdd1, { addedJob: second });
    expect(afterAdd2.map((j) => j.id)).toEqual(['song-2', 'song-1']);

    const afterReplace = applySyncedSongUpdate(afterAdd2, { addedJob: updatedFirst });
    expect(afterReplace.map((j) => j.song_title)).toEqual(['Paranoid', 'The Trooper (Remastered)']);

    const afterRemove = applySyncedSongUpdate(afterReplace, { removedJobId: 'song-2' });
    expect(afterRemove.map((j) => j.id)).toEqual(['song-1']);
  });
});
