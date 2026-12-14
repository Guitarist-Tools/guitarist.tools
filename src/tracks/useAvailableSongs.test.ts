import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackJobRecord } from './types';

vi.mock('../audio/nativeRhythmBridge', () => ({
  isTauriRuntime: vi.fn(() => true),
}));

vi.mock('../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: vi.fn(() => ({
    isDesktopApp: true,
    isMobileNativeApp: true,
    audioBackend: 'native' as const,
    isTabUploadAvailable: true,
    isTrackExtractionAvailable: false,
    isTone3000Available: false,
    inputShortLabel: 'Interface',
  })),
}));

vi.mock('../sync/syncApi', () => ({
  getDeviceSyncStatus: vi.fn(),
  SYNC_SONGS_UPDATED_EVENT: 'guitarist_tools_sync_songs_updated',
}));

vi.mock('./tracksApi', () => ({
  getTracksEngineStatus: vi.fn(),
  listAllTrackJobs: vi.fn(),
  listTrackJobs: vi.fn(),
  startTracksEngine: vi.fn(),
}));

import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { getDeviceSyncStatus } from '../sync/syncApi';
import { getTracksEngineStatus, listAllTrackJobs, listTrackJobs } from './tracksApi';
import { clearSongsLibraryCache, readSongsLibraryCache } from './songsLibraryCache';
import { fetchExtractedSongs } from './useAvailableSongs';
import { matchSongWidgetJob } from './songWidgetMatch';
import { isUnsupportedSyncEndpointError } from './useSyncedTabAlignment';

function makeJob(overrides: Partial<TrackJobRecord>): TrackJobRecord {
  return {
    id: 'job-1',
    original_filename: 'track.mp3',
    song_title: 'Untitled',
    artist: null,
    album: null,
    mode: 'fast_6stem',
    output_format: 'mp3',
    split_guitar: true,
    status: 'completed',
    progress: 100,
    stage_message: 'Done',
    duration_seconds: 240,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    error_message: null,
    stems: [],
    ...overrides,
  };
}

describe('fetchExtractedSongs & matchSongWidgetJob on mobile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearSongsLibraryCache();
  });

  it('loads synced offline songs from syncedTracksApiUrl on mobile without calling desktop engine', async () => {
    const trooper = makeJob({
      id: 'job-trooper',
      song_title: 'The Trooper',
      artist: 'Iron Maiden',
    });
    const seek = makeJob({
      id: 'job-seek',
      song_title: 'Seek & Destroy',
      artist: 'Metallica',
    });

    vi.mocked(getDeviceSyncStatus).mockResolvedValue({
      serverRunning: false,
      serverHost: null,
      serverPort: null,
      pairingPin: null,
      pairingUri: null,
      deviceName: "Minko's iPhone",
      pairedClients: [],
      pairedHost: '192.168.1.10:51234',
      pairedDeviceName: 'MacBook Pro',
      isPaired: true,
      lastSyncIso: null,
      syncedTracksApiUrl: 'http://127.0.0.1:54321',
      syncedSongCount: 2,
    });
    vi.mocked(listTrackJobs).mockResolvedValue([trooper, seek]);

    const result = await fetchExtractedSongs(true);

    expect(getTracksEngineStatus).not.toHaveBeenCalled();
    expect(listTrackJobs).toHaveBeenCalledWith('http://127.0.0.1:54321');
    expect(result.apiBaseUrl).toBe('http://127.0.0.1:54321');
    expect(result.jobs.map((j) => j.id)).toEqual(['job-trooper', 'job-seek']);
  });

  it('falls back to syncedTracksApiUrl on desktop when desktop tracks engine is stopped', async () => {
    vi.mocked(getRuntimeCapabilities).mockReturnValue({
      isDesktopApp: true,
      isMobileNativeApp: false,
      audioBackend: 'native',
      isTabUploadAvailable: true,
      isTrackExtractionAvailable: true,
      isTone3000Available: true,
      inputShortLabel: 'Interface',
    });
    vi.mocked(getTracksEngineStatus).mockResolvedValue({
      running: false,
      apiUrl: null,
      pythonReady: false,
      ffmpegReady: false,
      pythonPath: null,
      engineDir: null,
      storageDir: '',
      modelsCacheDir: '',
      isSettingUp: false,
      error: null,
    });
    vi.mocked(getDeviceSyncStatus).mockResolvedValue({
      serverRunning: false,
      serverHost: null,
      serverPort: null,
      pairingPin: null,
      pairingUri: null,
      deviceName: 'Mac',
      pairedClients: [],
      pairedHost: null,
      pairedDeviceName: null,
      isPaired: false,
      lastSyncIso: null,
      syncedTracksApiUrl: 'http://127.0.0.1:59999',
      syncedSongCount: 1,
    });
    const trooper = makeJob({ id: 'job-trooper', song_title: 'The Trooper' });
    vi.mocked(listTrackJobs).mockResolvedValue([trooper]);

    const result = await fetchExtractedSongs(true);
    expect(result.apiBaseUrl).toBe('http://127.0.0.1:59999');
    expect(result.jobs).toEqual([trooper]);
  });

  it('matches routine song widgets by trackJobId, section-suffixed title, and ampersand title', () => {
    const jobs = [
      makeJob({ id: 'job-other', song_title: 'Master of Puppets', artist: 'Metallica' }),
      makeJob({ id: 'job-trooper', song_title: '03 - The Trooper', artist: 'Iron Maiden' }),
      makeJob({ id: 'job-seek', song_title: 'Seek & Destroy', artist: 'Metallica' }),
    ];

    expect(
      matchSongWidgetJob(jobs, { trackJobId: 'job-trooper', songTitle: 'The Trooper Intro' })?.id,
    ).toBe('job-trooper');

    expect(matchSongWidgetJob(jobs, { songTitle: 'The Trooper Intro' })?.id).toBe('job-trooper');

    expect(matchSongWidgetJob(jobs, { songTitle: 'Seek and Destroy' })?.id).toBe('job-seek');
  });

  it('treats offline 404 / Endpoint not found sync responses as graceful beat-map fallback', () => {
    expect(isUnsupportedSyncEndpointError(new Error('Endpoint not found'))).toBe(true);
    expect(isUnsupportedSyncEndpointError(new Error('Route not found'))).toBe(true);
    expect(isUnsupportedSyncEndpointError(new Error('Request failed with status 404'))).toBe(true);
    expect(isUnsupportedSyncEndpointError(new Error('Network timeout'))).toBe(false);
  });

  it('loads all >25 desktop songs via listAllTrackJobs and caches full library', async () => {
    vi.mocked(getRuntimeCapabilities).mockReturnValue({
      isDesktopApp: true,
      isMobileNativeApp: false,
      audioBackend: 'native',
      isTabUploadAvailable: true,
      isTrackExtractionAvailable: true,
      isTone3000Available: true,
      inputShortLabel: 'Interface',
    });
    vi.mocked(getTracksEngineStatus).mockResolvedValue({
      running: true,
      apiUrl: 'http://127.0.0.1:8765/api',
      pythonReady: true,
      ffmpegReady: true,
      pythonPath: '/usr/bin/python3',
      engineDir: '/tmp/engine',
      storageDir: '/tmp/tracks',
      modelsCacheDir: '/tmp/models',
      isSettingUp: false,
      error: null,
    });
    const manyJobs = Array.from({ length: 32 }, (_, idx) =>
      makeJob({
        id: `desktop-song-${idx}`,
        song_title: `Desktop Song ${idx}`,
        status: idx === 0 ? 'queued' : 'completed',
      }),
    );
    vi.mocked(listAllTrackJobs).mockResolvedValue(manyJobs);

    const result = await fetchExtractedSongs(true);

    expect(listAllTrackJobs).toHaveBeenCalledWith('http://127.0.0.1:8765/api');
    expect(result.jobs).toHaveLength(31);
    expect(readSongsLibraryCache().jobs).toHaveLength(32);
  });
});
