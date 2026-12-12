import { describe, expect, it } from 'vitest';
import {
  buildRecordingAudioUrl,
  clampTrimRange,
  computeRecordingsSyncCounts,
  countTakesBySongId,
  filterRecordings,
  formatLiveRecTimer,
  formatRecordingSize,
  formatTakeDuration,
  getAvailableAuditionTracks,
  isMobileRecordingEnabled,
  resolveDefaultAuditionTrack,
  shouldConfirmDiscard,
} from './mobileRecordingMath';
import type { RecordingTake } from './mobileRecordingTypes';

function makeTake(overrides: Partial<RecordingTake> = {}): RecordingTake {
  return {
    id: 'rec-1',
    title: 'The Trooper — Take 1',
    source: 'song_take',
    captureMode: 'rig_mix',
    createdAtIso: '1700000000',
    durationSec: 42.5,
    sampleRate: 48_000,
    songId: 'song-trooper',
    songTitle: 'The Trooper',
    songArtist: 'Iron Maiden',
    songStartSec: 10,
    playbackRate: 1,
    rigName: '5153 Rhythm',
    bpm: 160,
    starred: false,
    hasWet: true,
    hasDryDi: false,
    hasMix: true,
    wetPeaks: [0.3, 0.7, 0.5],
    mixPeaks: [0.5, 0.8, 0.6],
    markers: [{ id: 'm1', timeSec: 12.2, label: 'Harmony Riff' }],
    totalBytes: 12_400_000,
    droppedFrames: 0,
    clipped: false,
    syncedToDesktop: false,
    syncedAtIso: null,
    sourceDeviceName: 'iPhone',
    ...overrides,
  };
}

describe('mobileRecordingMath', () => {
  it('strictly gates mobile recording UI to the native mobile app (plus explicit preview harnesses)', () => {
    expect(
      isMobileRecordingEnabled({ isDesktopApp: true, isMobileNativeApp: true }, false),
    ).toBe(true);
    // Desktop Tauri must NEVER show mobile recording controls even if preview flag is set
    expect(
      isMobileRecordingEnabled({ isDesktopApp: true, isMobileNativeApp: false }, true),
    ).toBe(false);
    expect(
      isMobileRecordingEnabled({ isDesktopApp: true, isMobileNativeApp: false }, false),
    ).toBe(false);
    // Web browsers (desktop and mobile Safari) must not show native recording controls
    expect(
      isMobileRecordingEnabled({ isDesktopApp: false, isMobileNativeApp: false }, false),
    ).toBe(false);
    // Explicit seeded preview harness can opt in on non-Tauri web
    expect(
      isMobileRecordingEnabled({ isDesktopApp: false, isMobileNativeApp: false }, true),
    ).toBe(true);
  });

  it('formats live timers, take durations, and file sizes accurately', () => {
    expect(formatLiveRecTimer(0)).toBe('00:00.0');
    expect(formatLiveRecTimer(74.36)).toBe('01:14.3');
    expect(formatTakeDuration(125.4)).toBe('2:05');
    expect(formatRecordingSize(850_000)).toBe('830 KB');
    expect(formatRecordingSize(14_680_064)).toBe('14.0 MB');
  });

  it('requires discard confirmation only after 5 seconds of recording', () => {
    expect(shouldConfirmDiscard(0)).toBe(false);
    expect(shouldConfirmDiscard(4.9)).toBe(false);
    expect(shouldConfirmDiscard(5.0)).toBe(true);
    expect(shouldConfirmDiscard(18.2)).toBe(true);
  });

  it('resolves audition tracks and loopback URLs safely', () => {
    const songTake = makeTake({ hasMix: true, hasWet: true, hasDryDi: false });
    expect(resolveDefaultAuditionTrack(songTake)).toBe('mix');
    expect(getAvailableAuditionTracks(songTake)).toEqual(['mix', 'wet']);
    expect(buildRecordingAudioUrl('http://127.0.0.1:45123/', 'rec-1', 'mix')).toBe(
      'http://127.0.0.1:45123/recordings/rec-1/mix.wav',
    );

    const jamTake = makeTake({
      source: 'rig_jam',
      captureMode: 'rig_di',
      hasMix: false,
      hasWet: true,
      hasDryDi: true,
    });
    expect(resolveDefaultAuditionTrack(jamTake)).toBe('wet');
    expect(getAvailableAuditionTracks(jamTake)).toEqual(['wet', 'dry_di']);
  });

  it('clamps trim ranges within duration with a 0.5s minimum window', () => {
    expect(clampTrimRange(-2, 50, 30)).toEqual({ startSec: 0, endSec: 30 });
    expect(clampTrimRange(15, 15.1, 30)).toEqual({ startSec: 15, endSec: 15.5 });
    expect(clampTrimRange(29.8, 30, 30)).toEqual({ startSec: 29.5, endSec: 30 });
  });

  it('filters recordings by source, star, DI flag, song ID, and marker/rig search query', () => {
    const takes = [
      makeTake({ id: 'a', source: 'song_take', starred: true, syncedToDesktop: true }),
      makeTake({
        id: 'b',
        title: 'Crunch Jam #2',
        source: 'rig_jam',
        captureMode: 'rig_di',
        songId: null,
        songTitle: null,
        rigName: 'Marshall JCM800',
        hasMix: false,
        hasDryDi: true,
        markers: [],
        syncedToDesktop: false,
      }),
    ];

    expect(filterRecordings(takes, { filter: 'all' }).map((t) => t.id)).toEqual(['a', 'b']);
    expect(filterRecordings(takes, { filter: 'song_take' }).map((t) => t.id)).toEqual(['a']);
    expect(filterRecordings(takes, { filter: 'rig_jam' }).map((t) => t.id)).toEqual(['b']);
    expect(filterRecordings(takes, { filter: 'starred' }).map((t) => t.id)).toEqual(['a']);
    expect(filterRecordings(takes, { filter: 'has_di' }).map((t) => t.id)).toEqual(['b']);
    expect(filterRecordings(takes, { filter: 'all', query: 'jcm800' }).map((t) => t.id)).toEqual([
      'b',
    ]);
    expect(filterRecordings(takes, { filter: 'all', query: 'harmony' }).map((t) => t.id)).toEqual([
      'a',
    ]);
    expect(computeRecordingsSyncCounts(takes)).toEqual({ total: 2, synced: 1, unsynced: 1 });
    expect(countTakesBySongId(takes).get('song-trooper')).toBe(1);
  });
});
