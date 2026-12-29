import { describe, expect, it } from 'vitest';
import { SONG_SPEED_RAMP_BOUNDS } from './speedRamp';
import {
  clampRecorderSplitRatio,
  clampSongPitchSemitones,
  clampSyncedTabZoom,
  DEFAULT_RECORDER_SPLIT_RATIO,
  DEFAULT_SONG_PITCH_SEMITONES,
  DEFAULT_SYNCED_TAB_ZOOM,
  DEFAULT_TRACK_STUDIO_PREFS,
  formatSemitoneShift,
  MAX_RECORDER_SPLIT_RATIO,
  MAX_SONG_PITCH_SEMITONES,
  MAX_SYNCED_TAB_ZOOM,
  MIN_RECORDER_SPLIT_RATIO,
  MIN_SONG_PITCH_SEMITONES,
  MIN_SYNCED_TAB_ZOOM,
  normalizeTrackStudioPreferences,
} from './trackStudioPrefs';

describe('trackStudioPrefs', () => {
  it('defaults to 70% song / 30% video split and global count-in enabled', () => {
    const prefs = normalizeTrackStudioPreferences(undefined);
    expect(prefs.countInEnabled).toBe(true);
    expect(prefs.recorderSplitRatio).toBe(DEFAULT_RECORDER_SPLIT_RATIO);
    expect(prefs.recordedGuitarGain).toBe(DEFAULT_TRACK_STUDIO_PREFS.recordedGuitarGain);
    expect(prefs.recordedBackingGain).toBe(DEFAULT_TRACK_STUDIO_PREFS.recordedBackingGain);
    expect(prefs.trackMixByJobId).toEqual({});
    expect(prefs.fixedMetronomeByJobId).toEqual({});
  });

  it('clamps out-of-range slider values and preserves valid per-track stem mixes', () => {
    const prefs = normalizeTrackStudioPreferences({
      countInEnabled: false,
      recordedGuitarGain: 4.5,
      recordedBackingGain: -1,
      smartMetronomeVolume: 1.4,
      recorderSplitRatio: 0.9,
      trackMixByJobId: {
        'job-1': {
          masterVolume: 0.85,
          playbackRate: 0.75,
          guitarMode: 'combined',
          stemVolumes: { drums: 1.1, rhythm_guitar: 0.25, invalid: Number.NaN },
        },
      },
    });

    expect(prefs.countInEnabled).toBe(false);
    expect(prefs.recordedGuitarGain).toBe(1.5);
    expect(prefs.recordedBackingGain).toBe(0);
    expect(prefs.smartMetronomeVolume).toBe(1.4);
    expect(prefs.recorderSplitRatio).toBe(MAX_RECORDER_SPLIT_RATIO);
    expect(prefs.trackMixByJobId['job-1']).toEqual({
      masterVolume: 0.85,
      playbackRate: 0.75,
      guitarMode: 'combined',
      stemVolumes: { drums: 1.1, rhythm_guitar: 0.25 },
    });
  });

  it('clamps split ratio within safe bounds', () => {
    expect(clampRecorderSplitRatio(0.05)).toBe(MIN_RECORDER_SPLIT_RATIO);
    expect(clampRecorderSplitRatio(0.8)).toBe(MAX_RECORDER_SPLIT_RATIO);
    expect(clampRecorderSplitRatio(0.35)).toBe(0.35);
  });

  it('defaults and clamps global syncedTabZoom cleanly (never NaN)', () => {
    expect(normalizeTrackStudioPreferences(undefined).syncedTabZoom).toBe(DEFAULT_SYNCED_TAB_ZOOM);
    expect(normalizeTrackStudioPreferences({ syncedTabZoom: 1.3 }).syncedTabZoom).toBe(1.3);
    expect(normalizeTrackStudioPreferences({ syncedTabZoom: 5 }).syncedTabZoom).toBe(MAX_SYNCED_TAB_ZOOM);
    expect(normalizeTrackStudioPreferences({ syncedTabZoom: 0.2 }).syncedTabZoom).toBe(MIN_SYNCED_TAB_ZOOM);
    expect(clampSyncedTabZoom(Number.NaN)).toBe(DEFAULT_SYNCED_TAB_ZOOM);
    expect(clampSyncedTabZoom(undefined as unknown as number)).toBe(DEFAULT_SYNCED_TAB_ZOOM);
  });

  it('keeps an explicit TAB choice per song and ignores malformed score views', () => {
    const restore = (syncedTabScoreViewByJobId: unknown) =>
      normalizeTrackStudioPreferences({ syncedTabScoreViewByJobId }).syncedTabScoreViewByJobId;
    expect(restore(undefined)).toEqual({});
    expect(restore(['staff'])).toEqual({});
    expect(restore({
      a: 'staff', b: 'both', c: 'tab', d: 'invalid', '': 'staff', ['__proto__']: 'both',
    })).toEqual({ a: 'staff', b: 'both', c: 'tab' });
  });

  it('persists syncedTabsOpen, syncedTabsExpanded, smart metronome settings, and per-song sync offsets', () => {
    const prefs = normalizeTrackStudioPreferences({
      syncedTabsOpen: false,
      syncedTabsExpanded: true,
      snapToBars: false,
      followPlayhead: false,
      smartMetronomeEnabled: true,
      smartMetronomeSubdivision: 2,
      smartMetronomeAccentDownbeat: false,
      syncedTabOffsetByJobId: { 'job-a': -0.15, 'job-b': 9.9 },
      syncedTabKeyByJobId: { 'job-a': 'tab-1' },
    });

    expect(prefs.syncedTabsOpen).toBe(false);
    expect(prefs.syncedTabsExpanded).toBe(true);
    expect(prefs.snapToBars).toBe(false);
    expect(prefs.followPlayhead).toBe(false);
    expect(prefs.smartMetronomeEnabled).toBe(true);
    expect(prefs.smartMetronomeSubdivision).toBe(2);
    expect(prefs.smartMetronomeAccentDownbeat).toBe(false);
    expect(prefs.syncedTabOffsetByJobId).toEqual({ 'job-a': -0.15, 'job-b': 2 });
    expect(prefs.syncedTabKeyByJobId).toEqual({ 'job-a': 'tab-1' });
  });

  it('remembers Fixed mode and timing independently for each song, even with the click off', () => {
    const fixedMetronomeByJobId = {
      a: { enabled: true, bpm: 126, firstDownbeat: 0.396, beatsPerBar: 4, beatUnit: 4 },
      b: { enabled: false, bpm: 92.36, firstDownbeat: 12.34, beatsPerBar: 7, beatUnit: 8 },
    };
    const prefs = normalizeTrackStudioPreferences({ fixedMetronomeByJobId, smartMetronomeEnabled: false });
    expect(prefs.smartMetronomeEnabled).toBe(false);
    expect(prefs.fixedMetronomeByJobId).toEqual(fixedMetronomeByJobId);
    expect(normalizeTrackStudioPreferences({ smartMetronomeEnabled: true }).fixedMetronomeByJobId).toEqual({});
  });

  it('normalizes fixed timing and meter without enabling invalid or incomplete settings', () => {
    const prefs = normalizeTrackStudioPreferences({
      fixedMetronomeByJobId: {
        low: { enabled: 'true', bpm: 12, firstDownbeat: -1, beatsPerBar: 0, beatUnit: 3 },
        high: { bpm: 500, firstDownbeat: 0.1236, beatsPerBar: 99, beatUnit: 32 },
        decimal: { bpm: 77.126, firstDownbeat: 1.2341, beatsPerBar: 6.7, beatUnit: 16 },
        corrupt: { enabled: true, bpm: 96, firstDownbeat: Infinity },
        missing: { firstDownbeat: 0 },
        badTempo: { bpm: NaN, firstDownbeat: 0 },
        empty: null,
      },
    });
    expect(prefs.fixedMetronomeByJobId).toEqual({
      low: { enabled: false, bpm: 30, firstDownbeat: 0, beatsPerBar: 1, beatUnit: 4 },
      high: { enabled: false, bpm: 300, firstDownbeat: 0.124, beatsPerBar: 32, beatUnit: 32 },
      decimal: { enabled: false, bpm: 77.13, firstDownbeat: 1.234, beatsPerBar: 7, beatUnit: 16 },
    });
  });

  it('persists extraction upload defaults and song speed ramp with bounds clamping', () => {
    const prefs = normalizeTrackStudioPreferences({
      defaultSeparationMode: 'ultra_roformer',
      defaultOutputFormat: 'mp3',
      defaultSplitGuitar: false,
      songSpeedRamp: {
        enabled: true,
        startValue: 65,
        targetValue: 100,
        stepValue: 5,
        passesPerStep: 3,
        minAccuracyPct: 0,
      },
    });

    expect(prefs.defaultSeparationMode).toBe('ultra_roformer');
    expect(prefs.defaultOutputFormat).toBe('mp3');
    expect(prefs.defaultSplitGuitar).toBe(false);
    expect(prefs.songSpeedRamp).toEqual({
      enabled: true,
      startValue: 65,
      targetValue: 100,
      stepValue: 5,
      passesPerStep: 3,
      minAccuracyPct: 0,
    });

    const invalid = normalizeTrackStudioPreferences({
      defaultSeparationMode: 'invalid' as never,
      defaultOutputFormat: 'flac' as never,
      songSpeedRamp: {
        enabled: true,
        startValue: 10,
        targetValue: 300,
        stepValue: 0,
        passesPerStep: 99,
        minAccuracyPct: 50,
      },
    });
    expect(invalid.defaultSeparationMode).toBe(DEFAULT_TRACK_STUDIO_PREFS.defaultSeparationMode);
    expect(invalid.defaultOutputFormat).toBe(DEFAULT_TRACK_STUDIO_PREFS.defaultOutputFormat);
    expect(invalid.songSpeedRamp.startValue).toBe(SONG_SPEED_RAMP_BOUNDS.min);
    expect(invalid.songSpeedRamp.targetValue).toBe(SONG_SPEED_RAMP_BOUNDS.max);
    expect(invalid.songSpeedRamp.stepValue).toBe(1);
  });

  it('clamps, formats, and persists per-song pitchSemitones independently', () => {
    expect(clampSongPitchSemitones(-2.4)).toBe(-2);
    expect(clampSongPitchSemitones(19)).toBe(MAX_SONG_PITCH_SEMITONES);
    expect(clampSongPitchSemitones(-19)).toBe(MIN_SONG_PITCH_SEMITONES);
    expect(clampSongPitchSemitones(Number.NaN)).toBe(DEFAULT_SONG_PITCH_SEMITONES);
    expect(Object.is(clampSongPitchSemitones(-0), 0)).toBe(true);
    expect(formatSemitoneShift(-2)).toBe('-2 st');
    expect(formatSemitoneShift(0)).toBe('0 st');
    expect(formatSemitoneShift(3)).toBe('+3 st');

    const prefs = normalizeTrackStudioPreferences({
      trackMixByJobId: {
        'song-eb': { masterVolume: 1, pitchSemitones: -1, stemVolumes: {} },
        'song-d': { masterVolume: 0.9, playbackRate: 0.85, pitchSemitones: -2.2, stemVolumes: {} },
        'song-bad': { masterVolume: 1, pitchSemitones: Number.NaN, stemVolumes: {} },
      },
    });
    expect(prefs.trackMixByJobId['song-eb']?.pitchSemitones).toBe(-1);
    expect(prefs.trackMixByJobId['song-d']?.pitchSemitones).toBe(-2);
    expect(prefs.trackMixByJobId['song-d']?.playbackRate).toBe(0.85);
    expect(prefs.trackMixByJobId['song-bad']?.pitchSemitones).toBeUndefined();
  });

  it('persists optional per-song click, count-in, subdivision, accent, ramp, and notes with safe fallbacks', () => {
    const prefs = normalizeTrackStudioPreferences({
      trackMixByJobId: {
        'song-full': {
          masterVolume: 0.9,
          stemVolumes: {},
          countInEnabled: false,
          smartMetronomeEnabled: true,
          smartMetronomeSubdivision: 2,
          smartMetronomeAccentDownbeat: false,
          songSpeedRamp: {
            enabled: true,
            startValue: 75,
            targetValue: 100,
            stepValue: 5,
            passesPerStep: 2,
            minAccuracyPct: 0,
          },
          notes: 'Start on the upbeat.',
        },
        'song-legacy': {
          masterVolume: 1,
          stemVolumes: {},
          smartMetronomeSubdivision: 99,
          notes: '',
        },
      },
    });
    expect(prefs.trackMixByJobId['song-full']).toEqual({
      masterVolume: 0.9,
      stemVolumes: {},
      countInEnabled: false,
      smartMetronomeEnabled: true,
      smartMetronomeSubdivision: 2,
      smartMetronomeAccentDownbeat: false,
      songSpeedRamp: {
        enabled: true,
        startValue: 75,
        targetValue: 100,
        stepValue: 5,
        passesPerStep: 2,
        minAccuracyPct: 0,
      },
      notes: 'Start on the upbeat.',
    });
    expect(prefs.trackMixByJobId['song-legacy']).toEqual({
      masterVolume: 1,
      stemVolumes: {},
    });
  });
});
