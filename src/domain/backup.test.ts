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

  it('rejects malformed or unsupported backup files safely', () => {
    const bad = parseBackup('{"app":"other","schemaVersion":99}', createInitialPracticeData());
    expect(bad.ok).toBe(false);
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
    const metronomePattern = { meter: '7/8', note: 'sixteenth-triplet', accent: 3, overrides: { 0: 'off', 4: 'accent' } } as const;
    const edited = {
      ...migrated.data,
      exercisePrefs: { ...prefs, tools: { ...prefs.tools, metronomePattern } },
    };
    const restored = parseBackup(serializeBackup(edited), defaults);
    expect(restored.ok && restored.data.exercisePrefs.tools.metronomePattern).toEqual(metronomePattern);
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
});
