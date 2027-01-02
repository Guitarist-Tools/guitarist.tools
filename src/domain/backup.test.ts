import { describe, expect, it } from 'vitest';
import { createDefaultTabLibrary } from './tabBuilder';
import { createInitialPracticeData, normalizePracticeData } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';

describe('backup (portable v2/v3 serialization)', () => {
  it('round-trips both PracticeData and TabLibraryState in schema v3', () => {
    const practice = { ...createInitialPracticeData(), activeStageId: 'stage-3' };
    const tabLibrary = createDefaultTabLibrary();

    const json = serializeBackup(practice, tabLibrary);
    const parsed = parseBackup(json, createInitialPracticeData());

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.activeStageId).toBe('stage-3');
    expect(parsed.tabLibrary?.folders.length).toBe(tabLibrary.folders.length);
    expect(parsed.tabLibrary?.tabs.length).toBe(tabLibrary.tabs.length);
  });

  it('remains backward-compatible with legacy schema v2 backups', () => {
    const legacy = JSON.stringify({
      app: 'guitarist.tools',
      schemaVersion: 2,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: { ...createInitialPracticeData(), metronomeSound: 'cowbell' },
    });

    const parsed = parseBackup(legacy, createInitialPracticeData());

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.metronomeSound).toBe('cowbell');
    expect(parsed.tabLibrary).toBeUndefined();
  });

  it.each([2, 3])('keeps credentials out of exports and v%i restores, even with legacy defaults', schemaVersion => {
    const fields = { geminiApiKey: 'legacy', openaiApiKey: { value: 'secret' }, openAiApiKey: false, openAIApiKey: null };
    const defaults = { ...createInitialPracticeData(), ...fields };
    const data = { ...defaults, activeStageId: 'stage-3' };
    const exported = JSON.parse(serializeBackup(data));
    const restored = parseBackup(JSON.stringify({ app: 'guitarist.tools', schemaVersion, data }), defaults);
    const oldBackup = parseBackup(JSON.stringify({ app: 'guitarist.tools', schemaVersion, data: {} }), defaults);
    expect(restored.ok && restored.data.activeStageId).toBe('stage-3');
    expect(oldBackup.ok).toBe(true);
    for (const key of Object.keys(fields)) {
      expect(exported.data).not.toHaveProperty(key);
      expect(restored.ok && restored.data).not.toHaveProperty(key);
      expect(oldBackup.ok && oldBackup.data).not.toHaveProperty(key);
    }
    expect(data).toMatchObject(fields);
  });

  it('rejects malformed or unsupported backup files safely', () => {
    const bad = parseBackup('{"app":"other","schemaVersion":99}', createInitialPracticeData());
    expect(bad.ok).toBe(false);
  });

  it('keeps valid routines, pins and practice history when a stored routine is corrupt', () => {
    const defaults = createInitialPracticeData();
    const routine = { ...defaults.customWorkouts[0]!, id: 'keep', name: 'Practice set' };
    const session = {
      id: 'log', dateIso: '2026-12-01T10:00:00Z', workoutId: routine.id, workoutName: routine.name,
      durationSec: 30, completedBlockIds: [],
    };
    const data = {
      version: 2, customWorkouts: [null, routine, { id: 42 }, { id: '   ' }],
      activeTodayWorkoutId: routine.id, pinnedRoutineIds: ['gone', routine.id, 42, routine.id],
      sessions: [session], lastBpmByExercise: { scales: 99 }, language: 'pt',
    };
    const restored = parseBackup(JSON.stringify({ app: 'guitarist.tools', schemaVersion: 2, data }), defaults);
    expect(restored.ok && restored.data.customWorkouts).toEqual([routine]);
    expect(restored.ok && restored.data).toMatchObject({
      activeTodayWorkoutId: routine.id, pinnedRoutineIds: [routine.id],
      sessions: [session], lastBpmByExercise: { scales: 99 }, language: 'pt',
    });
  });

  it('recovers invalid instruments before resolving a linked study', () => {
    const data = normalizePracticeData(JSON.parse(JSON.stringify({
      version: 2, customWorkouts: [
        { id: 'bass', instrument: 'bass', blocks: [] },
        { id: 'legacy', blocks: [] },
        { id: 'linked', instrument: 'piano', blocks: [{
          id: 'b', libraryExerciseId: 'study-guitar-guide', widget: { type: 'study', instrument: 'guitar' },
        }] },
      ],
    })));
    expect(data.customWorkouts.map(workout => workout.instrument)).toEqual(['bass', undefined, 'guitar']);
    expect(data.customWorkouts[2]?.blocks[0]?.libraryExerciseId).toBe('study-guitar-guide');
  });

  it('recovers unnamed routines and keeps usable blocks without changing their revision', () => {
    const routine = createInitialPracticeData().customWorkouts[0]!;
    const block = routine.blocks[0]!;
    const data = normalizePracticeData(JSON.parse(JSON.stringify({
      version: 2, customWorkouts: [
        { ...routine, name: undefined, blocks: [null, block, { ...block, id: 'other', title: 42 }] },
        { id: 'draft', name: false, updatedAt: 42, blocks: null },
      ],
    })));
    expect(data.customWorkouts).toEqual([
      { ...routine, name: '', blocks: [block, { ...block, id: 'other', title: '' }] },
      { id: 'draft', name: '', description: '', updatedAt: '', blocks: [] },
    ]);
    expect(normalizePracticeData(data).customWorkouts).toEqual(data.customWorkouts);
  });

  it('normalizes missing or non-finite block durations, descriptions, and deduplicates corrupt IDs', () => {
    const routine = createInitialPracticeData().customWorkouts[0]!;
    const block = routine.blocks[0]!;
    const data = normalizePracticeData({
      version: 2,
      customWorkouts: [
        {
          ...routine,
          id: 'dup-workout',
          description: 123 as unknown as string,
          blocks: [
            { ...block, id: 'b-missing', durationMin: undefined as unknown as number },
            { ...block, id: 'b-nan', durationMin: Number.NaN },
            { ...block, id: 'b-neg', durationMin: -5 },
            { ...block, id: 'b-valid', durationMin: 12 },
            { ...block, id: 'b-valid', durationMin: 99 },
          ],
        },
        { ...routine, id: 'dup-workout', name: 'Duplicate copy', blocks: [] },
      ],
    });
    expect(data.customWorkouts).toHaveLength(1);
    const normalized = data.customWorkouts[0]!;
    expect(normalized.description).toBe('');
    expect(normalized.blocks.map((b) => [b.id, b.durationMin])).toEqual([
      ['b-missing', 0],
      ['b-nan', 0],
      ['b-neg', 0],
      ['b-valid', 12],
    ]);
  });

  it('restores the old Studio meter and shared subdivision, then round-trips per-dot edits', () => {
    const defaults = createInitialPracticeData();
    expect(normalizePracticeData({ version: 2, metronomeSubdivision: 4 }).exercisePrefs.tools.metronomePattern.note)
      .toBe('sixteenth');
    const migrated = parseBackup(JSON.stringify({
      app: 'guitarist.tools',
      schemaVersion: 3,
      data: {
        version: 2,
        metronomeSubdivision: 3,
        exercisePrefs: { tools: { activeTool: 'metronome', metronomeBeatsPerBar: 5 } },
      },
    }), defaults);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) return;
    const prefs = migrated.data.exercisePrefs;
    expect(prefs.tools.metronomePattern).toEqual({ meter: '5/4', note: 'eighth-triplet', accent: 'bar', overrides: {} });
    expect(prefs.tools.tempoNudge).toEqual({ unit: 'bpm', value: 5 });
    const tempoNudge = { unit: 'percent', value: 7 } as const;
    const metronomePattern = { meter: '7/8', note: 'sixteenth-triplet', accent: 3, overrides: { 0: 'off', 4: 'accent' } } as const;
    const edited = {
      ...migrated.data,
      exercisePrefs: {
        ...prefs,
        tools: { ...prefs.tools, metronomePattern, tempoNudge },
        tabPlayer: { ...prefs.tabPlayer, countInOnLoopDefault: false, playbackCursor: 'bar' as const },
      },
    };
    const restored = parseBackup(serializeBackup(edited), defaults);
    expect(restored.ok && restored.data.exercisePrefs.tools.metronomePattern).toEqual(metronomePattern);
    expect(restored.ok && restored.data.exercisePrefs.tools.tempoNudge).toEqual(tempoNudge);
    expect(restored.ok && restored.data.exercisePrefs.tabPlayer.countInOnLoopDefault).toBe(false);
    expect(restored.ok && restored.data.exercisePrefs.tabPlayer.playbackCursor).toBe('bar');
  });

  it('normalizes missing or legacy pedalboard.nam fields when restoring backups', () => {
    const fallback = createInitialPracticeData();
    const legacyBackup = JSON.stringify({
      app: 'guitarist.tools',
      schemaVersion: 2,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: {
        ...fallback,
        pedalboard: {
          pickup: 'humbucker-bridge',
          pedals: [],
          nam: { activeProfileId: 'builtin-nam-old', activeProfileName: 'Old' },
        },
      },
    });

    const parsed = parseBackup(legacyBackup, fallback);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.pedalboard.nam.activeProfileId).toBe(fallback.pedalboard.nam.activeProfileId);
    expect(parsed.data.pedalboard.nam.cabEnabled).toBe(true);
    expect(parsed.data.pedalboard.nam.enabled).toBe(true);
  });

  it('defaults, normalizes, and round-trips leftHandedMode across storage and backups', () => {
    const initial = createInitialPracticeData();
    expect(initial.leftHandedMode).toBe(false);

    const normalizedTrue = normalizePracticeData({ ...initial, leftHandedMode: true });
    expect(normalizedTrue.leftHandedMode).toBe(true);

    const normalizedCorrupt = normalizePracticeData({
      ...initial,
      leftHandedMode: 'yes' as unknown as boolean,
    });
    expect(normalizedCorrupt.leftHandedMode).toBe(false);

    const backupJson = serializeBackup(normalizedTrue);
    const restored = parseBackup(backupJson, createInitialPracticeData());
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.data.leftHandedMode).toBe(true);

    const fallbackEnabled = { ...createInitialPracticeData(), leftHandedMode: true };
    const restoredFalse = parseBackup(serializeBackup(initial), fallbackEnabled);
    expect(restoredFalse.ok).toBe(true);
    if (!restoredFalse.ok) return;
    expect(restoredFalse.data.leftHandedMode).toBe(false);
  });

  it('defaults, normalizes, and round-trips experimentalAiJam across storage and backups', () => {
    const initial = createInitialPracticeData();
    expect(initial.experimentalAiJam).toBe(false);

    const normalizedTrue = normalizePracticeData({ ...initial, experimentalAiJam: true });
    expect(normalizedTrue.experimentalAiJam).toBe(true);

    const normalizedCorrupt = normalizePracticeData({
      ...initial,
      experimentalAiJam: 'true' as unknown as boolean,
    });
    expect(normalizedCorrupt.experimentalAiJam).toBe(false);

    const restored = parseBackup(serializeBackup(normalizedTrue), createInitialPracticeData());
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.data.experimentalAiJam).toBe(true);
  });

  it('defaults, normalizes, and round-trips experimentalAiJamModel across storage and backups', () => {
    const initial = createInitialPracticeData();
    expect(initial.experimentalAiJamModel).toBeUndefined();

    const normalizedQ4 = normalizePracticeData({ ...initial, experimentalAiJamModel: 'magenta_mrt3_q4' });
    expect(normalizedQ4.experimentalAiJamModel).toBe('magenta_mrt3_q4');

    const normalizedBase = normalizePracticeData({ ...initial, experimentalAiJamModel: 'magenta_mrt3_base' });
    expect(normalizedBase.experimentalAiJamModel).toBe('magenta_mrt3_base');

    const normalizedCorrupt = normalizePracticeData({
      ...initial,
      experimentalAiJamModel: 'evil_model' as unknown as 'magenta_mrt3_q4',
    });
    expect(normalizedCorrupt.experimentalAiJamModel).toBeUndefined();

    const restored = parseBackup(serializeBackup(normalizedQ4), createInitialPracticeData());
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.data.experimentalAiJamModel).toBe('magenta_mrt3_q4');
  });

  it('preserves globalRigEnabled and activeRigId across normalization and JSON backup round-trip', () => {
    const initial = createInitialPracticeData();
    const british = initial.savedRigs.find((r) => r.id === 'british-ac10')!;
    const withGlobalRig = {
      ...initial,
      globalRigEnabled: true,
      activeRigId: british.id,
      pedalboard: british.board,
    };

    const normalized = normalizePracticeData(withGlobalRig);
    expect(normalized.globalRigEnabled).toBe(true);
    expect(normalized.activeRigId).toBe('british-ac10');

    const restored = parseBackup(serializeBackup(withGlobalRig), createInitialPracticeData());
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.data.globalRigEnabled).toBe(true);
    expect(restored.data.activeRigId).toBe('british-ac10');

    const restoredOff = parseBackup(
      serializeBackup({ ...withGlobalRig, globalRigEnabled: false }),
      withGlobalRig,
    );
    expect(restoredOff.ok).toBe(true);
    if (!restoredOff.ok) return;
    expect(restoredOff.data.globalRigEnabled).toBe(false);
    expect(restoredOff.data.activeRigId).toBe('british-ac10');

    const restoredBypassed = parseBackup(
      serializeBackup({ ...withGlobalRig, globalRigBypassed: true }),
      createInitialPracticeData(),
    );
    expect(restoredBypassed.ok).toBe(true);
    if (!restoredBypassed.ok) return;
    expect(restoredBypassed.data.globalRigEnabled).toBe(true);
    expect(restoredBypassed.data.globalRigBypassed).toBe(true);
  });

  it('falls back cleanly when persisted activeRigId is deleted or empty while keeping globalRigEnabled', () => {
    const initial = createInitialPracticeData();

    const deletedRig = normalizePracticeData({
      ...initial,
      globalRigEnabled: true,
      activeRigId: 'rig-deleted-no-longer-exists',
    });
    expect(deletedRig.globalRigEnabled).toBe(true);
    expect(deletedRig.activeRigId).toBe('metal-5153');
    expect(deletedRig.savedRigs.some((r) => r.id === deletedRig.activeRigId)).toBe(true);

    const emptyRigId = normalizePracticeData({
      ...initial,
      globalRigEnabled: true,
      activeRigId: '',
    });
    expect(emptyRigId.globalRigEnabled).toBe(true);
    expect(emptyRigId.activeRigId).toBe('metal-5153');

    const deletedBassRig = normalizePracticeData({
      ...initial,
      workspaceMode: { instrument: 'bass', profile: 'classic' },
      globalRigEnabled: true,
      activeRigId: 'rig-deleted-bass',
    });
    expect(deletedBassRig.globalRigEnabled).toBe(true);
    expect(deletedBassRig.activeRigId).toBe('bass-p-clean');

    const malformedFallbackRig = normalizePracticeData({
      ...initial,
      globalRigEnabled: true,
      activeRigId: 'rig-deleted-malformed',
      savedRigs: [
        {
          id: 'metal-5153',
          name: 'Corrupt Rig Entry',
          tagline: '',
          isFactory: true,
          voicing: 'guitar',
          board: {} as unknown as (typeof initial)['pedalboard'],
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    expect(malformedFallbackRig.globalRigEnabled).toBe(true);
    expect(malformedFallbackRig.activeRigId).toBe('metal-5153');
    expect(Array.isArray(malformedFallbackRig.pedalboard.pedals)).toBe(true);
    expect(malformedFallbackRig.pedalboard.nam.activeProfileId).toBe(
      initial.pedalboard.nam.activeProfileId,
    );
  });

  it('normalizes malformed sessions, bpmLogs, and tabLibrary entries safely including >5000 sessions (AUD-038)', () => {
    const defaults = createInitialPracticeData();
    const validTab = createDefaultTabLibrary().tabs[0]!;
    const manySessions: unknown[] = [
      null,
      undefined,
      42,
      { id: '' },
      { id: 's1' },
      {
        id: 's-valid',
        workoutId: 'wk-1',
        workoutName: 'Daily',
        dateIso: '2026-12-13T12:00:00.000Z',
        durationSec: 600,
        completedBlockIds: ['b1', 123, null],
      },
    ];
    for (let i = 0; i < 5010; i += 1) {
      manySessions.push({
        id: `bulk-${i}`,
        workoutId: 'wk-bulk',
        workoutName: 'Bulk',
        dateIso: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}.000Z`,
        durationSec: i % 2 === 0 ? 120 : Number.NaN,
        completedBlockIds: i % 2 === 0 ? ['blk'] : 'corrupt',
      });
    }

    const rawBackup = JSON.stringify({
      app: 'guitarist.tools',
      schemaVersion: 3,
      exportedAt: '2026-12-14T00:00:00.000Z',
      data: {
        version: 2,
        sessions: manySessions,
        bpmLogs: [
          null,
          {},
          { id: 'bad-bpm', exerciseId: 'ex-1', bpm: -10 },
          { id: 'bad-ex', exerciseId: '', bpm: 120 },
          {
            id: 'good-bpm',
            exerciseId: 'gallop',
            bpm: 144,
            subdivision: 99,
            dateIso: 12345,
          },
        ],
      },
      tabLibrary: {
        version: 1,
        folders: [
          null,
          { id: 123, name: 'Bad' },
          { id: 'f1', name: '' },
          { id: 'f-ok', name: 'Riffs', parentId: 42 },
          { id: 'f-ok', name: 'Duplicate' },
        ],
        tabs: [
          null,
          {},
          { id: 't-no-bars', title: 'Missing Bars', bars: 'not-an-array' },
          { id: 't-no-title', bars: [] },
          validTab,
          validTab,
        ],
      },
    });

    const parsed = parseBackup(rawBackup, defaults);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // Trimmed safely to MAX_LOG_HISTORY (5000) without throwing on null/corrupt entries
    expect(parsed.data.sessions).toHaveLength(5000);
    expect(parsed.data.sessions.every((s) => typeof s.id === 'string' && Array.isArray(s.completedBlockIds))).toBe(true);
    const sValid = parsed.data.sessions.find((s) => s.id === 's-valid');
    expect(sValid).toBeDefined();
    expect(sValid!.completedBlockIds).toEqual(['b1']);

    // Malformed BPM logs filtered; valid one coerced safely
    expect(parsed.data.bpmLogs).toEqual([
      {
        id: 'good-bpm',
        exerciseId: 'gallop',
        bpm: 144,
        subdivision: 1,
        dateIso: '',
      },
    ]);

    // Malformed folders & tabs filtered and deduplicated
    expect(parsed.tabLibrary).toBeDefined();
    expect(parsed.tabLibrary!.folders).toEqual([
      { id: 'f-ok', name: 'Riffs', parentId: null, createdAt: '', updatedAt: '' },
    ]);
    expect(parsed.tabLibrary!.tabs).toHaveLength(1);
    expect(parsed.tabLibrary!.tabs[0]!.id).toBe(validTab.id);
  });
});
