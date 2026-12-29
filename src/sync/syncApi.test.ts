import { describe, expect, it } from 'vitest';
import type { Workout } from '../domain/types';
import { translateFromDict } from '../i18n/loader';
import { de } from '../i18n/locales/de';
import { createInitialPracticeData } from '../state/storage';
import type { TrackJobRecord } from '../tracks/types';
import { generateQrMatrix } from './qrCodeSvg';
import {
  applySyncedSongUpdate,
  collectRoutineSongIds,
  computeLocalSyncSnapshot,
  formatSyncSummary,
  getNormalizedPairedPeers,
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
    ).toBe('Received (Routines +1 · Statistics +5 · BPM logs +2 · Tabs +3 · Chords +2)');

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
    ).toBe('Received (Edited routines ×1 · Sessions +2 · BPM logs +3)');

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
    ).toBe('Sent (Edited routines ×1)');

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
    ).toBe('Received (Rigs +2 · Models/IRs +3)');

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
    ).toBe('Up to date · Routines (2) · Exercises (9)');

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
    ).toBe('Up to date');
  });

  it('reports library-only sync, including resets and deletes, as changes', () => {
    const summary = {
      addedActivities: 0, totalActivities: 0, addedBpmLogs: 0, addedSessions: 0,
      addedWorkouts: 0, addedTabs: 0, addedFolders: 0, addedRigs: 0, addedChordSequences: 0,
    };
    expect(formatSyncSummary({ ...summary, changedExercises: 2 }, { ...summary, changedExercises: 1 }))
      .toBe('Received (Exercise Library ×2) · Sent (Exercise Library ×1)');
    expect(formatSyncSummary({ ...summary, changedTabPractice: 1 }, { ...summary, changedTabPractice: 2 }))
      .toBe('Received (Tabs Practice ×1) · Sent (Tabs Practice ×2)');
  });

  it('reports preferences and saved tunings separately, even when preference sync is unavailable', () => {
    const summary = {
      addedActivities: 0, totalActivities: 0, addedBpmLogs: 0, addedSessions: 0,
      addedWorkouts: 0, addedTabs: 0, addedFolders: 0, addedRigs: 0, addedChordSequences: 0,
    };
    const preferences = { ...summary, changedInstrumentPreferences: true };
    const tunings = { ...summary, changedSavedTunings: true };
    const unavailable = { ...summary, instrumentSyncUnavailable: true };
    const warning = 'To sync instrument preferences, update the app and enable the option on both devices.';

    expect(formatSyncSummary(preferences, tunings))
      .toBe('Received (Instrument and fretboard) · Sent (Saved tunings)');
    expect(formatSyncSummary(tunings, preferences))
      .toBe('Received (Saved tunings) · Sent (Instrument and fretboard)');
    expect(formatSyncSummary(unavailable)).toBe(warning);
    expect(formatSyncSummary(unavailable, tunings)).toBe(`Sent (Saved tunings) · ${warning}`);
  });

  it('reports a skipped tuning library once, whether the limit comes from this device or its peer', () => {
    const summary = {
      addedActivities: 0, totalActivities: 0, addedBpmLogs: 0, addedSessions: 0,
      addedWorkouts: 0, addedTabs: 0, addedFolders: 0, addedRigs: 0, addedChordSequences: 0,
    };
    const skipped = { ...summary, savedTuningLimit: 100 };
    const warning = 'Skipped saved tunings because the combined library exceeds 100 presets.';
    expect(formatSyncSummary(skipped)).toBe(warning);
    expect(formatSyncSummary({ ...summary, addedWorkouts: 1 }, skipped)).toBe(`Received (Routines +1) · ${warning}`);
    expect(formatSyncSummary(skipped, { ...skipped, savedTuningLimit: 120 })).toBe(warning);
  });

  it('localizes changes received and sent during the same sync', () => {
    const summary = {
      addedActivities: 0, totalActivities: 0, addedBpmLogs: 0, addedSessions: 0,
      addedWorkouts: 2, addedTabs: 0, addedFolders: 0, addedRigs: 0, addedChordSequences: 0,
    };
    const sent = { ...summary, addedWorkouts: 0, addedRigs: 1 };
    expect(formatSyncSummary(summary, sent, (key, vars) => translateFromDict(de, key, vars)))
      .toBe('Empfangen (Routinen +2) · Gesendet (Rigs +1)');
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

  it('normalizes multi-peer lists and synthesizes legacy single-peer status cleanly', () => {
    expect(getNormalizedPairedPeers(null)).toEqual([]);

    const legacy = getNormalizedPairedPeers({
      serverRunning: false,
      serverHost: null,
      serverPort: null,
      pairingPin: null,
      pairingUri: null,
      deviceName: 'MacBook Air',
      pairedClients: [],
      pairedHost: '192.168.1.10:47832',
      pairedDeviceName: 'Studio Desktop',
      isPaired: true,
      lastSyncIso: '2026-12-28T10:00:00Z',
      syncedTracksApiUrl: null,
      syncedSongCount: 0,
    });
    expect(legacy).toEqual([
      {
        id: '192.168.1.10:47832',
        deviceName: 'Studio Desktop',
        host: '192.168.1.10:47832',
        lastSyncIso: '2026-12-28T10:00:00Z',
      },
    ]);

    const multi = getNormalizedPairedPeers({
      serverRunning: true,
      serverHost: '192.168.1.11:47832',
      serverPort: 47832,
      pairingPin: '123456',
      pairingUri: 'gt-pair://192.168.1.11:47832?pin=123456',
      deviceName: 'MacBook Air',
      pairedClients: ['iPhone'],
      pairedPeers: [
        { id: 'peer-1', deviceName: 'Studio Mac', host: '192.168.1.10:47832', lastSyncIso: null },
        { id: 'peer-2', deviceName: 'ThinkPad', host: '192.168.1.22:47832', lastSyncIso: '2026-12-28T11:00:00Z' },
      ],
      pairedHost: '192.168.1.10:47832',
      pairedDeviceName: 'Studio Mac',
      isPaired: true,
      lastSyncIso: '2026-12-28T11:00:00Z',
      syncedTracksApiUrl: null,
      syncedSongCount: 0,
    });
    expect(multi.map((p) => p.id)).toEqual(['peer-1', 'peer-2']);
  });
});
