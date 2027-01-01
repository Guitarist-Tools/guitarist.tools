import { describe, expect, it } from 'vitest';
import { createInitialPracticeData, normalizePracticeData } from '../../state/storage';
import { parseBackup, serializeBackup } from '../backup';
import { buildExerciseMasteryOverview } from '../exerciseAnalytics';
import { normalizeExercisePreferences } from '../exercisePrefs';
import { clonePedalboardConfig } from '../pedalboard';
import { sanitizePracticeActivity } from '../practiceActivity';
import { filterActivitiesByInstrument } from '../statisticsAnalytics';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningSummary,
  getDefaultTuningForInstrument,
  getTuningConfigByPresetId,
  inferTuningInstrument,
  normalizeGuitarTuning,
} from '../tuning';
import {
  isCapabilityVisibleInMode,
  resolveEffectiveFretCount,
  resolveWorkspaceMode,
} from './specs';
import {
  applyFretCountOverride,
  applyHandSpan,
  applyPracticeProfile,
  scrubDeletedRigFromParked,
  scrubDeletedWorkoutFromParked,
  switchInstrumentWorkspace,
} from './workspace';

describe('workspace mode specs & Park-on-Switch state', () => {
  it('resolves automatic fret counts by mode and tuning while respecting explicit override', () => {
    expect(resolveEffectiveFretCount({ instrument: 'guitar', profile: 'classic' }, { stringCount: 6 })).toBe(22);
    expect(resolveEffectiveFretCount({ instrument: 'guitar', profile: 'classic' }, { stringCount: 7 })).toBe(24);
    expect(resolveEffectiveFretCount({ instrument: 'guitar', profile: 'advanced' }, { stringCount: 6 })).toBe(24);
    expect(resolveEffectiveFretCount({ instrument: 'bass', profile: 'classic' }, { stringCount: 4 })).toBe(24);
    expect(
      resolveEffectiveFretCount({ instrument: 'guitar', profile: 'advanced' }, { stringCount: 6 }, 22),
    ).toBe(22);
  });

  it('evaluates declarative capability requirements across all 4 matrix combinations', () => {
    const classicGuitar = resolveWorkspaceMode({ instrument: 'guitar', profile: 'classic' });
    const advancedGuitar = resolveWorkspaceMode({ instrument: 'guitar', profile: 'advanced' });
    const classicBass = resolveWorkspaceMode({ instrument: 'bass', profile: 'classic' });
    const advancedBass = resolveWorkspaceMode({ instrument: 'bass', profile: 'advanced' });

    const cagedReq = { instruments: ['guitar'] as const, pedagogyTag: 'caged' as const };
    const bassReq = { instruments: ['bass'] as const };
    const sharedReq = { instruments: ['guitar', 'bass'] as const };

    expect(isCapabilityVisibleInMode(cagedReq, classicGuitar)).toBe(true);
    expect(isCapabilityVisibleInMode(cagedReq, advancedGuitar)).toBe(false);
    expect(isCapabilityVisibleInMode(cagedReq, classicBass)).toBe(false);

    expect(isCapabilityVisibleInMode(bassReq, classicBass)).toBe(true);
    expect(isCapabilityVisibleInMode(bassReq, advancedBass)).toBe(true);
    expect(isCapabilityVisibleInMode(bassReq, classicGuitar)).toBe(false);

    expect(isCapabilityVisibleInMode(sharedReq, advancedBass)).toBe(true);
    expect(advancedBass.availablePositionMasks).toContain('bass-cell');
    expect(advancedBass.profile.enableExtendedScaleFamilies).toBe(true);
  });

  it('preserves guitar tuning, unsaved pedalboard edits, and Today routine across Guitar -> Bass -> Guitar', () => {
    const initial = createInitialPracticeData();
    const dropA7 = getTuningConfigByPresetId('7-drop-a')!;
    const tweakedBoard = clonePedalboardConfig(initial.pedalboard);
    tweakedBoard.nam.inputDb = 4.5;

    const guitarState = {
      ...initial,
      guitarTuning: dropA7,
      pedalboard: tweakedBoard,
      activeRigId: 'metal-5153',
      activeTodayWorkoutId: initial.customWorkouts[0]?.id,
    };

    const inBass = switchInstrumentWorkspace(guitarState, 'bass');
    expect(inBass.workspaceMode).toEqual({ instrument: 'bass', profile: 'classic' });
    expect(inBass.guitarTuning).toEqual(DEFAULT_BASS_TUNING_CONFIG);
    expect(inBass.pedalboard.voicing).toBe('bass');
    expect(inBass.parkedWorkspaces?.guitar?.tuning).toEqual(dropA7);
    expect(inBass.parkedWorkspaces?.guitar?.pedalboard.nam.inputDb).toBe(4.5);
    expect(inBass.parkedWorkspaces?.bass).toBeUndefined();

    // Tweak bass tuning & rig, then switch back to guitar
    const bass5 = getDefaultTuningForInstrument('bass', 5);
    const tweakedBassBoard = clonePedalboardConfig(inBass.pedalboard);
    tweakedBassBoard.nam.outputDb = -2.5;
    const bassEdited = { ...inBass, guitarTuning: bass5, pedalboard: tweakedBassBoard };

    const backToGuitar = switchInstrumentWorkspace(bassEdited, 'guitar');
    expect(backToGuitar.workspaceMode).toEqual({ instrument: 'guitar', profile: 'classic' });
    expect(backToGuitar.guitarTuning).toEqual(dropA7);
    expect(backToGuitar.pedalboard.nam.inputDb).toBe(4.5);
    expect(backToGuitar.parkedWorkspaces?.guitar).toBeUndefined();
    expect(backToGuitar.parkedWorkspaces?.bass?.tuning).toEqual(bass5);
    expect(backToGuitar.parkedWorkspaces?.bass?.pedalboard.nam.outputDb).toBe(-2.5);
  });

  it('switches Classic <-> Advanced without modifying tuning, rig, or unsaved pedalboard', () => {
    const initial = createInitialPracticeData();
    const dropA7 = getTuningConfigByPresetId('7-drop-a')!;
    const edited = { ...initial, guitarTuning: dropA7 };

    const advanced = applyPracticeProfile(edited, 'advanced');
    expect(advanced.workspaceMode).toEqual({ instrument: 'guitar', profile: 'advanced' });
    expect(advanced.guitarTuning).toEqual(dropA7);
    expect(advanced.pedalboard).toBe(edited.pedalboard);
    expect(advanced.activeRigId).toBe(edited.activeRigId);
    expect(advanced.activeTodayWorkoutId).toBe(edited.activeTodayWorkoutId);
  });

  it('scrubs deleted rig and workout IDs from parked workspaces cleanly', () => {
    const initial = createInitialPracticeData();
    const inBass = switchInstrumentWorkspace(initial, 'bass');
    const guitarRigId = inBass.parkedWorkspaces!.guitar!.activeRigId!;
    const guitarWorkoutId = inBass.parkedWorkspaces!.guitar!.activeTodayWorkoutId!;

    const remainingRigs = inBass.savedRigs.filter((r) => r.id !== guitarRigId);
    const scrubbedRigs = scrubDeletedRigFromParked(inBass.parkedWorkspaces, guitarRigId, remainingRigs);
    expect(scrubbedRigs?.guitar?.activeRigId).not.toBe(guitarRigId);

    const scrubbedWorkouts = scrubDeletedWorkoutFromParked(inBass.parkedWorkspaces, guitarWorkoutId);
    expect(scrubbedWorkouts?.guitar?.activeTodayWorkoutId).toBeUndefined();
  });

  it('falls back both activeRigId and pedalboard when a parked workspace rig was deleted externally', () => {
    const initial = createInitialPracticeData();
    const customRigId = 'rig-deleted-externally';
    const customBoard = {
      ...initial.pedalboard,
      nam: { ...initial.pedalboard.nam, inputDb: 9.5 },
    };
    const inBass = switchInstrumentWorkspace(
      {
        ...initial,
        activeRigId: customRigId,
        pedalboard: customBoard,
        savedRigs: [
          {
            id: customRigId,
            name: 'Temporary Custom Rig',
            tagline: '',
            isFactory: false,
            voicing: 'guitar',
            board: customBoard,
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          ...initial.savedRigs,
        ],
      },
      'bass',
    );
    // Simulate external deletion of the parked guitar rig without scrubbing parkedWorkspaces
    const afterExternalDelete = {
      ...inBass,
      savedRigs: inBass.savedRigs.filter((r) => r.id !== customRigId),
    };

    const backToGuitar = switchInstrumentWorkspace(afterExternalDelete, 'guitar');
    const fallbackRig = afterExternalDelete.savedRigs.find(
      (r) => (r.voicing ?? r.board.voicing ?? 'guitar') === 'guitar',
    )!;
    expect(backToGuitar.activeRigId).toBe(fallbackRig.id);
    expect(backToGuitar.pedalboard).toEqual(fallbackRig.board);
    expect(backToGuitar.pedalboard.nam.inputDb).not.toBe(9.5);
  });

  it('applies fretCountOverride, restores lastExerciseTab, and drops dangling parked activeTodayWorkoutId', () => {
    const initial = createInitialPracticeData();
    const withOverride = applyFretCountOverride(initial, 24);
    expect(withOverride.fretCountOverride).toBe(24);
    expect(applyFretCountOverride(withOverride, undefined).fretCountOverride).toBeUndefined();

    const editedGuitar = {
      ...initial,
      exercisePrefs: {
        ...initial.exercisePrefs,
        exercisesNav: { ...initial.exercisePrefs.exercisesNav, lastTab: 'bending' as const },
      },
    };
    const inBass = switchInstrumentWorkspace(editedGuitar, 'bass');
    const inBassWithDangling = {
      ...inBass,
      parkedWorkspaces: {
        ...inBass.parkedWorkspaces,
        guitar: {
          ...inBass.parkedWorkspaces!.guitar!,
          activeTodayWorkoutId: 'deleted-workout-id',
        },
      },
    };
    const backToGuitar = switchInstrumentWorkspace(inBassWithDangling, 'guitar');
    expect(backToGuitar.exercisePrefs.exercisesNav.lastTab).toBe('bending');
    expect(backToGuitar.activeTodayWorkoutId).toBe(initial.customWorkouts[0]?.id);
  });

  it('parks, restores, applies, and normalizes per-instrument handSpan calibration', () => {
    const initial = createInitialPracticeData();
    const withSpan = applyHandSpan(initial, { lowMaxFret: 5, midMaxFret: 12 });
    expect(withSpan.handSpan).toEqual({ lowMaxFret: 5, midMaxFret: 12 });
    // Invalid update clears to undefined rather than storing malformed anchors
    expect(applyHandSpan(withSpan, { lowMaxFret: 7, midMaxFret: 11 }).handSpan).toBeUndefined();

    const inBass = switchInstrumentWorkspace(withSpan, 'bass');
    expect(inBass.handSpan).toBeUndefined();
    expect(inBass.parkedWorkspaces?.guitar?.handSpan).toEqual({ lowMaxFret: 5, midMaxFret: 12 });

    const inBassCalibrated = applyHandSpan(inBass, { lowMaxFret: 4, midMaxFret: 11 });
    const backToGuitar = switchInstrumentWorkspace(inBassCalibrated, 'guitar');
    expect(backToGuitar.handSpan).toEqual({ lowMaxFret: 5, midMaxFret: 12 });
    expect(backToGuitar.parkedWorkspaces?.bass?.handSpan).toEqual({ lowMaxFret: 4, midMaxFret: 11 });

    // Normalization preserves valid calibration and strips invalid ones
    const normalized = normalizePracticeData(backToGuitar);
    expect(normalized.handSpan).toEqual({ lowMaxFret: 5, midMaxFret: 12 });
    expect(normalized.parkedWorkspaces?.bass?.handSpan).toEqual({ lowMaxFret: 4, midMaxFret: 11 });
    const stripped = normalizePracticeData({
      ...backToGuitar,
      handSpan: { lowMaxFret: 2, midMaxFret: 12 },
    });
    expect(stripped.handSpan).toBeUndefined();
  });
});

describe('4/5/6-string bass tunings, unified backup, and instrument-scoped analytics', () => {
  it('supports 4-, 5-, and 6-string bass presets and disambiguates 6-string bass from guitar', () => {
    const bass4 = getDefaultTuningForInstrument('bass', 4);
    const bass5 = getTuningConfigByPresetId('5-bass-drop-a')!;
    const bass6 = getTuningConfigByPresetId('6-bass-standard')!;

    expect(bass4.midiNotes).toEqual([43, 38, 33, 28]);
    expect(formatTuningSummary(bass4)).toBe('4-String Bass Standard E (E A D G)');
    expect(bass5.midiNotes).toEqual([43, 38, 33, 28, 21]);
    expect(bass6.instrument).toBe('bass');

    // Legacy 6-string bass object omitting `instrument` still infers `'bass'`
    expect(
      inferTuningInstrument({ stringCount: 6, midiNotes: [48, 43, 38, 33, 28, 23] }),
    ).toBe('bass');
    expect(inferTuningInstrument(DEFAULT_GUITAR_TUNING_CONFIG)).toBe('guitar');

    const normalizedBass6 = normalizeGuitarTuning({
      stringCount: 6,
      presetId: 'custom',
      midiNotes: [48, 43, 38, 33, 28, 23],
    });
    expect(normalizedBass6.instrument).toBe('bass');
    expect(normalizedBass6.presetId).toBe('6-bass-standard');
  });

  it('round-trips workspaceMode, parkedWorkspaces, voicing, dismissedFactoryRigIds, and bass activity instrument', () => {
    const initial = createInitialPracticeData();
    const inBass = switchInstrumentWorkspace(initial, 'bass');
    const activity = sanitizePracticeActivity({
      id: 'act-bass-1',
      source: 'exercise',
      category: 'rhythm',
      itemId: 'exercise:gallop-sync:gallop',
      title: 'Gallop & Rhythm Sync',
      exerciseType: 'gallop-sync',
      instrument: 'bass',
      startedAtIso: '2026-12-09T10:00:00.000Z',
      endedAtIso: '2026-12-09T10:05:00.000Z',
      durationSec: 300,
      metrics: { accuracyPct: 92, bpm: 120 },
    })!;

    const withMeta = {
      ...inBass,
      fretCountOverride: 24 as const,
      dismissedFactoryRigIds: ['vintage-clean'],
      practiceActivities: [activity],
    };

    const json = serializeBackup(withMeta);
    const parsed = parseBackup(json, createInitialPracticeData());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.data.workspaceMode).toEqual({ instrument: 'bass', profile: 'classic' });
    expect(parsed.data.fretCountOverride).toBe(24);
    expect(parsed.data.pedalboard.voicing).toBe('bass');
    expect(parsed.data.dismissedFactoryRigIds).toEqual(['vintage-clean']);
    expect(parsed.data.parkedWorkspaces?.guitar?.tuning).toEqual(DEFAULT_GUITAR_TUNING_CONFIG);
    expect(parsed.data.practiceActivities[0]?.instrument).toBe('bass');

    // Accepts portable backups from future bassist.tools edition
    const bassistJson = json.replace('"guitarist.tools"', '"bassist.tools"');
    const parsedBassist = parseBackup(bassistJson, createInitialPracticeData());
    expect(parsedBassist.ok).toBe(true);
  });

  it('migrates legacy tools.activeTool "caged" -> "fretboard" and widens bending MIDI floor to 21', () => {
    const prefs = normalizeExercisePreferences({
      tools: { activeTool: 'caged' as unknown as 'fretboard' },
      bending: { startMidi: 23, endMidi: 28 },
    });
    expect(prefs.tools.visiblePanels).toEqual(['fretboard']);
    expect(prefs.bending.startMidi).toBe(23);
    expect(prefs.bending.endMidi).toBe(28);
  });

  it('scopes exercise mastery overview and omits empty pillars when allowedExerciseIds is supplied', () => {
    const bassRun = sanitizePracticeActivity({
      id: 'b1',
      source: 'exercise',
      category: 'rhythm',
      itemId: 'exercise:gallop-sync:gallop',
      title: 'Gallop',
      exerciseType: 'gallop-sync',
      instrument: 'bass',
      startedAtIso: '2026-12-09T10:00:00.000Z',
      endedAtIso: '2026-12-09T10:03:00.000Z',
      durationSec: 180,
      metrics: { accuracyPct: 90, bpm: 110, attempts: 20, hits: 18 },
    })!;
    const legacyGuitarRun = sanitizePracticeActivity({
      id: 'g1',
      source: 'exercise',
      category: 'chords',
      itemId: 'exercise:open-chords:pop',
      title: 'Open Chords',
      exerciseType: 'open-chords',
      startedAtIso: '2026-12-09T10:00:00.000Z',
      endedAtIso: '2026-12-09T10:03:00.000Z',
      durationSec: 180,
      metrics: { accuracyPct: 88, bpm: 80, attempts: 12, hits: 11 },
    })!;

    expect(filterActivitiesByInstrument([bassRun, legacyGuitarRun], 'guitar')).toHaveLength(1);
    expect(filterActivitiesByInstrument([bassRun, legacyGuitarRun], 'bass')).toHaveLength(1);

    const bassAllowed = new Set(['gallop-sync', 'call-response', 'legato', 'scale-heatmap'] as const);
    const { exercises, pillars } = buildExerciseMasteryOverview(
      [bassRun],
      [bassRun],
      new Date('2026-12-09T12:00:00.000Z'),
      bassAllowed,
    );
    expect(exercises).toHaveLength(4);
    expect(pillars.map((p) => p.category)).not.toContain('chords');

    // Normalize data strips any stale parked entry for active instrument
    const normalized = normalizePracticeData({
      ...createInitialPracticeData(),
      workspaceMode: { instrument: 'guitar', profile: 'classic' },
      parkedWorkspaces: {
        guitar: {
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          pedalboard: createInitialPracticeData().pedalboard,
        },
      },
    });
    expect(normalized.parkedWorkspaces).toBeUndefined();
  });

  it('safely handles corrupt backup arrays, null pedals, invalid 7-string bass MIDI, and cross-edition imports', () => {
    const fallback = createInitialPracticeData();

    // Array `data` must be rejected
    const arrayData = parseBackup('{"app":"guitarist.tools","schemaVersion":3,"data":[]}', fallback);
    expect(arrayData.ok).toBe(false);

    // Corrupt pedals (`[null]`), non-object `nam`, invalid `pickup`, and corrupt `savedRigs` never throw
    const corruptBackup = JSON.stringify({
      app: 'guitarist.tools',
      schemaVersion: 3,
      exportedAt: '2026-12-09T00:00:00.000Z',
      data: {
        version: 2,
        pedalboard: {
          pickup: 'not-a-pickup',
          pedals: [null, 42, { id: 'ok', type: 'comp', enabled: true, position: 'pre', params: [] }],
          nam: 'corrupt',
        },
        savedRigs: [null, { id: 'bad' }],
      },
    });
    const parsedCorrupt = parseBackup(corruptBackup, fallback);
    expect(parsedCorrupt.ok).toBe(true);
    if (parsedCorrupt.ok) {
      expect(parsedCorrupt.data.pedalboard.pickup).toBe(fallback.pedalboard.pickup);
      expect(parsedCorrupt.data.pedalboard.pedals).toHaveLength(1);
      expect(parsedCorrupt.data.savedRigs.length).toBe(fallback.savedRigs.length);
    }

    // Invalid 7-string bass with non-finite MIDI clamps safely as 7-string guitar with zero NaNs
    const weirdTuning = normalizeGuitarTuning({
      stringCount: 7,
      instrument: 'bass',
      presetId: 'custom',
      midiNotes: [64, 59, 55, 50, Number.NaN, 40, Number.POSITIVE_INFINITY],
    });
    expect(weirdTuning.instrument).toBeUndefined();
    expect(weirdTuning.midiNotes.every((n) => Number.isFinite(n))).toBe(true);

    // Bass workspace with missing guitarTuning gets 4-string bass default, not 6-string guitar
    const bassWithoutTuning = normalizePracticeData({
      version: 2,
      workspaceMode: { instrument: 'bass', profile: 'classic' },
    });
    expect(bassWithoutTuning.guitarTuning).toEqual(DEFAULT_BASS_TUNING_CONFIG);

    // Legacy pre-workspace guitarist.tools backup imported into a bass-default fallback stays guitar
    const bassFallback = switchInstrumentWorkspace(fallback, 'bass');
    const legacyGuitarBackup = JSON.stringify({
      app: 'guitarist.tools',
      schemaVersion: 2,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: { version: 2, activeStageId: 'stage-2' },
    });
    const restoredLegacy = parseBackup(legacyGuitarBackup, bassFallback);
    expect(restoredLegacy.ok).toBe(true);
    if (restoredLegacy.ok) {
      expect(restoredLegacy.data.workspaceMode?.instrument).toBe('guitar');
      expect(restoredLegacy.data.guitarTuning).toEqual(DEFAULT_GUITAR_TUNING_CONFIG);
    }

    // ScaleExplorer & BassPatterns prefs clamp/sanitize invalid fields cleanly
    const normalizedPrefs = normalizeExercisePreferences({
      scaleExplorer: {
        category: 'bebop-blues',
        parentRootPc: 99,
        modeDegree: 9,
        fretMin: 18,
        fretMax: 10,
        accidentalStyle: 'flats',
        highlightedDegrees: ['1', '3', 'b7', '', 123 as unknown as string, '1'],
      },
      bassPatterns: {
        keyIndex: -5,
        patternKind: 'berklee',
        positionIndex: 99,
        showGuideTones: false,
      },
    });
    expect(normalizedPrefs.scaleExplorer.category).toBe('bebop-blues');
    expect(normalizedPrefs.scaleExplorer.parentRootPc).toBe(11);
    expect(normalizedPrefs.scaleExplorer.modeDegree).toBe(7);
    expect(normalizedPrefs.scaleExplorer.fretMax).toBeGreaterThanOrEqual(21);
    expect(normalizedPrefs.scaleExplorer.highlightedDegrees).toEqual(['1', '3', 'b7']);
    expect(normalizedPrefs.bassPatterns.keyIndex).toBe(0);
    expect(normalizedPrefs.bassPatterns.patternKind).toBe('berklee');
    expect(normalizedPrefs.bassPatterns.positionIndex).toBe(7);
    expect(normalizedPrefs.bassPatterns.showGuideTones).toBe(false);
  });
});
