import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXERCISE_PREFS,
  normalizeExercisePreferences,
  normalizeSubdivision,
  syncStudioSubdivision,
} from './exercisePrefs';
import { withStudioPulseState } from './studioMetronome';

describe('exercisePrefs normalization', () => {
  it('returns safe defaults when input is missing or corrupted', () => {
    expect(normalizeExercisePreferences(undefined)).toEqual(DEFAULT_EXERCISE_PREFS);
    expect(normalizeExercisePreferences(null)).toEqual(DEFAULT_EXERCISE_PREFS);
    expect(normalizeExercisePreferences('bad')).toEqual(DEFAULT_EXERCISE_PREFS);
  });

  it('restores chord chart views and falls back to fingerings for older or invalid preferences', () => {
    const restore = (chartView?: unknown) =>
      normalizeExercisePreferences({ chords: { chartView, accidentalStyle: 'flats' } }).chords;

    for (const view of ['fingerings', 'staff', 'grand']) {
      expect(restore(view).chartView).toBe(view);
    }
    expect(restore().chartView).toBe('fingerings');
    expect(restore('treble')).toMatchObject({ chartView: 'fingerings', accidentalStyle: 'flats' });
  });

  it('preserves valid gallop, bending, legato, caged, tools, and tabPlayer preferences', () => {
    const normalized = normalizeExercisePreferences({
      gallop: {
        patternId: 'reverse-gallop',
        clickSubdivision: '1/8',
        playBars: 1,
        restBars: 0,
        threshold: 0.025,
        fineTrimMs: -4.5,
        bufferFrames: 128,
      },
      bending: {
        mode: 'curve',
        intervalId: 'quarter',
        stringFilter: [1, 2],
        precision: 'studio',
        autoAdvance: false,
        orderMode: 'sequential',
        startMidi: 62,
        endMidi: 72,
        curveShape: 'pre-bend-release',
        curveDurationMs: 4000,
      },
      legato: {
        drillId: 'trill-endurance',
        baseFret: 12,
        stringIndex: 1,
      },
      caged: {
        keyIndex: 9,
        scaleType: 'blues',
        labelMode: 'intervals',
        showPentatonic: false,
        showChord: true,
        showBluesNote: true,
        autoAdvance: true,
        heatmapScope: 'G',
      },
      tools: {
        activeTool: 'metronome',
        metronomeBpm: 62.5,
        metronomeBeatsPerBar: 3,
      },
      tabPlayer: {
        metronomeEnabled: true,
        metronomeBeatsPerBar: 4,
        metronomeCountInBeats: 8,
        playbackVolume: 0.9,
        speedRatio: 0.75,
        loopEnabled: true,
      },
    });

    expect(normalized.gallop.playBars).toBe(1);
    expect(normalized.gallop.restBars).toBe(0);
    expect(normalized.gallop.clickSubdivision).toBe('1/8');
    expect(normalized.bending.mode).toBe('curve');
    expect(normalized.bending.intervalId).toBe('quarter');
    expect(normalized.bending.stringFilter).toEqual([1, 2]);
    expect(normalized.bending.precision).toBe('studio');
    expect(normalized.bending.autoAdvance).toBe(false);
    expect(normalized.bending.orderMode).toBe('sequential');
    expect(normalized.bending.startMidi).toBe(62);
    expect(normalized.bending.endMidi).toBe(72);
    expect(normalized.bending.curveShape).toBe('pre-bend-release');
    expect(normalized.bending.curveDurationMs).toBe(4000);
    expect(normalized.legato.baseFret).toBe(12);
    expect(normalized.caged.labelMode).toBe('intervals');
    expect(normalized.tools.visiblePanels).toEqual(['metronome']);
    expect(normalized.tools.metronomeBpm).toBe(63);
    expect(normalized.tabPlayer.metronomeCountInBeats).toBe(8);
    expect(normalized.tabPlayer.countInOnLoopDefault).toBe(true);
  });

  it('preserves the TAB playback cursor and defaults to note for missing or invalid values', () => {
    expect(DEFAULT_EXERCISE_PREFS.tabPlayer.playbackCursor).toBe('note');
    for (const playbackCursor of ['bar', 'note']) {
      expect(normalizeExercisePreferences({ tabPlayer: { playbackCursor } }).tabPlayer.playbackCursor)
        .toBe(playbackCursor);
    }
    for (const playbackCursor of [undefined, null, 'beat', true, 1]) {
      expect(normalizeExercisePreferences({ tabPlayer: { playbackCursor } }).tabPlayer.playbackCursor)
        .toBe('note');
    }
  });

  it('persists boolean countInOnLoopDefault and falls back to true for invalid inputs', () => {
    expect(DEFAULT_EXERCISE_PREFS.tabPlayer.countInOnLoopDefault).toBe(true);
    expect(
      normalizeExercisePreferences({ tabPlayer: { countInOnLoopDefault: false } }).tabPlayer
        .countInOnLoopDefault,
    ).toBe(false);
    expect(
      normalizeExercisePreferences({ tabPlayer: { countInOnLoopDefault: true } }).tabPlayer
        .countInOnLoopDefault,
    ).toBe(true);
    for (const invalid of [undefined, null, 'false', 0, {}]) {
      expect(
        normalizeExercisePreferences({ tabPlayer: { countInOnLoopDefault: invalid } }).tabPlayer
          .countInOnLoopDefault,
      ).toBe(true);
    }
  });

  it('restores a saved 400 BPM Studio tempo at the current ceiling', () => {
    expect(normalizeExercisePreferences({ tools: { metronomeBpm: 400 } }).tools.metronomeBpm).toBe(300);
  });

  it('keeps integer BPM and percentage nudges between 1 and 99', () => {
    for (const unit of ['bpm', 'percent']) {
      for (const value of [1, 7, 99]) {
        const tempoNudge = { unit, value };
        const prefs = normalizeExercisePreferences({ tools: { tempoNudge } });
        expect(prefs.tools.tempoNudge).toEqual(tempoNudge);
      }
    }
  });

  it('uses 5 BPM for missing or invalid nudges without changing the Studio tempo', () => {
    for (const tempoNudge of [
      undefined, null, {}, 5, { unit: 'percent' }, { value: 7 }, { unit: 'beats', value: 3 },
      { unit: 'bpm', value: 0 }, { unit: 'percent', value: 100 }, { unit: 'percent', value: 2.5 },
      { unit: 'percent', value: '7' }, { unit: 'bpm', value: Number.NaN },
    ]) {
      const prefs = normalizeExercisePreferences({ tools: { tempoNudge, metronomeBpm: 137 } });
      expect(prefs.tools.tempoNudge).toEqual({ unit: 'bpm', value: 5 });
      expect(prefs.tools.metronomeBpm).toBe(137);
    }
  });

  it('restores independent Studio panels, including a deliberately empty layout', () => {
    const restore = (visiblePanels: unknown) =>
      normalizeExercisePreferences({ tools: { activeTool: 'tuner', visiblePanels } }).tools.visiblePanels;

    expect(restore(['tuner', 'fretboard', 'unknown', 'tuner'])).toEqual(['fretboard', 'tuner']);
    expect(restore([])).toEqual([]);
    expect(restore(['unknown'])).toEqual(['tuner']);
    expect(restore(null)).toEqual(['tuner']);
  });

  it('syncs Studio subdivision when unedited or restored to default, while preserving custom notes and edits', () => {
    const synced = syncStudioSubdivision(DEFAULT_EXERCISE_PREFS, 4);
    expect(synced.tools.metronomePattern.note).toBe('sixteenth');

    // Custom Studio note value (not in legacy 1..4) is preserved.
    const dotted = {
      ...DEFAULT_EXERCISE_PREFS,
      tools: {
        ...DEFAULT_EXERCISE_PREFS.tools,
        metronomePattern: { ...DEFAULT_EXERCISE_PREFS.tools.metronomePattern, note: 'dotted-quarter' as const },
      },
    };
    expect(syncStudioSubdivision(dotted, 2)).toBe(dotted);

    // Active pulse override blocks sync, but cycling the dot back to default resumes syncing.
    const editedPattern = withStudioPulseState(DEFAULT_EXERCISE_PREFS.tools.metronomePattern, 24, 'off');
    const editedPrefs = {
      ...DEFAULT_EXERCISE_PREFS,
      tools: { ...DEFAULT_EXERCISE_PREFS.tools, metronomePattern: editedPattern },
    };
    expect(syncStudioSubdivision(editedPrefs, 2)).toBe(editedPrefs);

    const restoredPrefs = {
      ...DEFAULT_EXERCISE_PREFS,
      tools: {
        ...DEFAULT_EXERCISE_PREFS.tools,
        metronomePattern: withStudioPulseState(editedPattern, 24, 'normal'),
      },
    };
    expect(syncStudioSubdivision(restoredPrefs, 2).tools.metronomePattern.note).toBe('eighth');
  });

  it('normalizes subdivisions cleanly', () => {
    expect(normalizeSubdivision(4)).toBe(4);
    expect(normalizeSubdivision(2)).toBe(2);
    expect(normalizeSubdivision(99, 2)).toBe(2);
  });

  it('normalizes strumming practiceMode and singleChordId across open and barre styles', () => {
    const muted = normalizeExercisePreferences({
      strumming: { practiceMode: 'muted', chordStyle: 'open', singleChordId: 'Em' },
    });
    expect(muted.strumming.practiceMode).toBe('muted');
    expect(muted.strumming.singleChordId).toBe('Em');

    const singleBarre = normalizeExercisePreferences({
      strumming: { practiceMode: 'single', chordStyle: 'barre', singleChordId: 'Bm' },
    });
    expect(singleBarre.strumming.practiceMode).toBe('single');
    expect(singleBarre.strumming.chordStyle).toBe('barre');
    expect(singleBarre.strumming.singleChordId).toBe('Bm');

    // Invalid chord ID for barre falls back to 'F'
    const fallbackBarre = normalizeExercisePreferences({
      strumming: { practiceMode: 'single', chordStyle: 'barre', singleChordId: 'Cadd9' },
    });
    expect(fallbackBarre.strumming.singleChordId).toBe('F');
  });

  it('normalizes exercisesNav, callResponse, gallop speedRamp, tabPlayer autoAdvance/speedRamp, and rampMinAccuracyPct', () => {
    const normalized = normalizeExercisePreferences({
      exercisesNav: {
        lastTab: 'call-response',
        railCollapsed: true,
      },
      callResponse: {
        difficulty: 'advanced',
        bars: 2,
        bpm: 132,
        clickEnabled: false,
        earMode: true,
        autoLoop: false,
        speedRamp: {
          enabled: true,
          startValue: 90,
          targetValue: 140,
          stepValue: 10,
          passesPerStep: 3,
          minAccuracyPct: 85,
        },
      },
      gallop: {
        speedRamp: {
          enabled: true,
          startValue: 120,
          targetValue: 180,
          stepValue: 5,
          passesPerStep: 4,
          minAccuracyPct: 90,
        },
      },
      openChords: { rampMinAccuracyPct: 88 },
      barreChords: { rampMinAccuracyPct: 140 },
      strumming: { rampMinAccuracyPct: -20 },
      tabPlayer: {
        autoAdvance: true,
        speedRamp: {
          enabled: true,
          startValue: 70,
          targetValue: 110,
          stepValue: 5,
          passesPerStep: 2,
          minAccuracyPct: 80,
        },
      },
    });

    expect(normalized.exercisesNav).toEqual({
      lastTab: 'call-response',
      railCollapsed: true,
    });
    expect(normalized.callResponse).toEqual({
      difficulty: 'advanced',
      bars: 2,
      bpm: 132,
      clickEnabled: false,
      earMode: true,
      autoLoop: false,
      speedRamp: {
        enabled: true,
        startValue: 90,
        targetValue: 140,
        stepValue: 10,
        passesPerStep: 3,
        minAccuracyPct: 85,
      },
    });
    expect(normalized.gallop.speedRamp).toEqual({
      enabled: true,
      startValue: 120,
      targetValue: 180,
      stepValue: 5,
      passesPerStep: 4,
      minAccuracyPct: 90,
    });
    expect(normalized.openChords.rampMinAccuracyPct).toBe(88);
    expect(normalized.barreChords.rampMinAccuracyPct).toBe(100);
    expect(normalized.strumming.rampMinAccuracyPct).toBe(0);
    expect(normalized.tabPlayer.autoAdvance).toBe(true);
    expect(normalized.tabPlayer.speedRamp).toEqual({
      enabled: true,
      startValue: 70,
      targetValue: 110,
      stepValue: 5,
      passesPerStep: 2,
      minAccuracyPct: 80,
    });
  });

  it('falls back safely when exercisesNav or callResponse fields are invalid', () => {
    const normalized = normalizeExercisePreferences({
      exercisesNav: { lastTab: 'unknown-tab' as never, railCollapsed: 'yes' as never },
      callResponse: { difficulty: 'expert' as never, bars: 4 as never, bpm: 999 },
    });

    expect(normalized.exercisesNav).toEqual(DEFAULT_EXERCISE_PREFS.exercisesNav);
    expect(normalized.callResponse.difficulty).toBe(DEFAULT_EXERCISE_PREFS.callResponse.difficulty);
    expect(normalized.callResponse.bars).toBe(DEFAULT_EXERCISE_PREFS.callResponse.bars);
    expect(normalized.callResponse.bpm).toBe(240);
  });
});
