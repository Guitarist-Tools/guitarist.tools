import { describe, expect, it } from 'vitest';
import { SONG_SPEED_RAMP_BOUNDS } from './speedRamp';
import {
  clampRecorderSplitRatio,
  clampSyncedTabZoom,
  DEFAULT_RECORDER_SPLIT_RATIO,
  DEFAULT_SYNCED_TAB_ZOOM,
  DEFAULT_TRACK_STUDIO_PREFS,
  MAX_RECORDER_SPLIT_RATIO,
  MAX_SYNCED_TAB_ZOOM,
  MIN_RECORDER_SPLIT_RATIO,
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
});
