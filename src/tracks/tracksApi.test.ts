import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deleteTrackJobArtwork,
  deleteTrackStem,
  isLoopbackApiUrl,
  isValidNativeWavBuffer,
  listAllTrackJobs,
  listTrackJobs,
  stemAudioUrl,
  syncTrackTab,
  trackArtworkUrl,
  uploadTrackJobArtwork,
} from './tracksApi';

function makeWavBuffer(byteLength: number, header = 'RIFF', format = 'WAVE'): ArrayBuffer {
  const buf = new ArrayBuffer(byteLength);
  const view = new Uint8Array(buf);
  for (let i = 0; i < Math.min(4, header.length, byteLength); i += 1) {
    view[i] = header.charCodeAt(i);
  }
  for (let i = 0; i < Math.min(4, format.length) && 8 + i < byteLength; i += 1) {
    view[8 + i] = format.charCodeAt(i);
  }
  return buf;
}

describe('isValidNativeWavBuffer', () => {
  it('accepts a valid RIFF/WAVE buffer with audio payload', () => {
    expect(isValidNativeWavBuffer(makeWavBuffer(64))).toBe(true);
  });

  it('versions playback stem URLs with ?v= while keeping downloads unversioned', () => {
    expect(stemAudioUrl('http://127.0.0.1:8765/api', 'job-1', 'drums')).toBe(
      'http://127.0.0.1:8765/api/jobs/job-1/stems/drums',
    );
    expect(stemAudioUrl('http://127.0.0.1:8765/api', 'job-1', 'drums', false, '2026-12|wav')).toBe(
      'http://127.0.0.1:8765/api/jobs/job-1/stems/drums?v=2026-12%7Cwav',
    );
    expect(stemAudioUrl('http://127.0.0.1:8765/api', 'job-1', 'drums', true, '2026-12|wav')).toBe(
      'http://127.0.0.1:8765/api/jobs/job-1/stems/drums?download=true',
    );
  });

  it('identifies loopback API URLs accurately', () => {
    expect(isLoopbackApiUrl('http://127.0.0.1:8765/api')).toBe(true);
    expect(isLoopbackApiUrl('http://localhost:5179/api')).toBe(true);
    expect(isLoopbackApiUrl('https://192.168.1.42:8765/api')).toBe(false);
    expect(isLoopbackApiUrl('not-a-url')).toBe(false);
  });

  it('rejects empty, truncated, non-RIFF, or non-ArrayBuffer payloads', () => {
    expect(isValidNativeWavBuffer(null)).toBe(false);
    expect(isValidNativeWavBuffer([1, 2, 3])).toBe(false);
    expect(isValidNativeWavBuffer(makeWavBuffer(44))).toBe(false);
    expect(isValidNativeWavBuffer(makeWavBuffer(64, 'ID3\0', 'WAVE'))).toBe(false);
    expect(isValidNativeWavBuffer(makeWavBuffer(64, 'RIFF', 'AVI '))).toBe(false);
  });

  it('rejects buffers exceeding the 200 MiB upload limit so raw compressed audio is uploaded instead', () => {
    const fakeLarge = {
      byteLength: 201 * 1024 * 1024,
    };
    Object.setPrototypeOf(fakeLarge, ArrayBuffer.prototype);
    expect(isValidNativeWavBuffer(fakeLarge)).toBe(false);
  });
});

describe('deleteTrackStem', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects invalid job IDs and stem IDs before issuing fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    for (const badStem of ['', '.', '..', '../bass', 'Bass', 'bass/extra', 'bass?x=1']) {
      await expect(deleteTrackStem('http://localhost/api', 'song-1', badStem)).rejects.toThrow(
        'Invalid stem ID',
      );
    }
    for (const badJob of ['', '.', '..', 'song/1', 'song 1', 'song?x=1']) {
      await expect(deleteTrackStem('http://localhost/api', badJob, 'bass')).rejects.toThrow(
        'Invalid job ID',
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends DELETE /jobs/{jobId}/stems/{stemId} for valid identifiers', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'job-e2e_1', stems: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const updated = await deleteTrackStem('http://127.0.0.1:8765/api', 'job-e2e_1', 'lead_guitar');
    expect(updated.id).toBe('job-e2e_1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8765/api/jobs/job-e2e_1/stems/lead_guitar');
    expect(init.method).toBe('DELETE');
  });
});

describe('syncTrackTab', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('serializes instrument ("bass" / "guitar") onto POST /jobs/{id}/sync-tab', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        strategy: 'bass_bar_hsmm',
        stem_used: 'bass',
        confidence: 0.91,
        offset_sec: 0,
        audio_duration_sec: 12,
        bars: [],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await syncTrackTab('http://127.0.0.1:8765/api', 'job-42', {
      bpm: 128,
      role: 'bass',
      instrument: 'bass',
      bars: [],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:8765/api/jobs/job-42/sync-tab');
    expect(JSON.parse(String(init.body))).toEqual({
      bpm: 128,
      role: 'bass',
      instrument: 'bass',
      bars: [],
      force: false,
    });

    // Defaults to 'guitar' when omitted for non-bass roles
    await syncTrackTab('http://127.0.0.1:8765/api', 'job-42', {
      bpm: 128,
      role: 'rhythm',
      bars: [],
    });
    const [, init2] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(init2.body)).instrument).toBe('guitar');
  });
});

describe('track artwork API helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds cache-busted artwork URLs when cacheKey is provided', () => {
    expect(trackArtworkUrl('http://127.0.0.1:8765/api', 'job-1')).toBe(
      'http://127.0.0.1:8765/api/jobs/job-1/artwork',
    );
    expect(trackArtworkUrl('http://127.0.0.1:8765/api', 'job-1', '2026-12-09T10:00:00Z')).toBe(
      'http://127.0.0.1:8765/api/jobs/job-1/artwork?v=2026-12-09T10%3A00%3A00Z',
    );
  });

  it('uploads and deletes cover artwork via PUT and DELETE /jobs/{id}/artwork', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'job-1', has_artwork: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'job-1', has_artwork: false }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'cover.png', {
      type: 'image/png',
    });
    const uploaded = await uploadTrackJobArtwork('http://127.0.0.1:8765/api', 'job-1', file);
    expect(uploaded.has_artwork).toBe(true);

    const [putUrl, putInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(putUrl).toBe('http://127.0.0.1:8765/api/jobs/job-1/artwork');
    expect(putInit.method).toBe('PUT');
    expect(putInit.body).toBeInstanceOf(FormData);
    expect((putInit.body as FormData).get('artwork')).toBeInstanceOf(File);

    const removed = await deleteTrackJobArtwork('http://127.0.0.1:8765/api', 'job-1');
    expect(removed.has_artwork).toBe(false);
    const [delUrl, delInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(delUrl).toBe('http://127.0.0.1:8765/api/jobs/job-1/artwork');
    expect(delInit.method).toBe('DELETE');
  });

  it('requests listTrackJobs with cache: no-store so WebKit never serves a stale song list', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ id: 'song-1', song_title: 'The Trooper' }],
    });
    vi.stubGlobal('fetch', fetchMock);

    const jobs = await listTrackJobs('http://127.0.0.1:54321');

    expect(jobs).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:54321/jobs');
    expect(init.cache).toBe('no-store');
  });

  it('paginates listAllTrackJobs past 25 and 100 songs across multiple pages', async () => {
    const allJobs = Array.from({ length: 125 }, (_, i) => ({
      id: `song-${String(i).padStart(3, '0')}`,
      song_title: `Song #${i}`,
      status: i === 0 ? 'running' : 'completed',
    }));

    const fetchMock = vi.fn().mockImplementation(async (rawUrl: string) => {
      const parsed = new URL(rawUrl);
      const limit = Number(parsed.searchParams.get('limit') ?? 25);
      const offset = Number(parsed.searchParams.get('offset') ?? 0);
      return {
        ok: true,
        json: async () => allJobs.slice(offset, offset + limit),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const jobs = await listAllTrackJobs('http://127.0.0.1:8765/api');

    expect(jobs).toHaveLength(125);
    expect(jobs[0]?.id).toBe('song-000');
    expect(jobs[124]?.id).toBe('song-124');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:8765/api/jobs?limit=100&offset=0');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('http://127.0.0.1:8765/api/jobs?limit=100&offset=100');
  });
});
