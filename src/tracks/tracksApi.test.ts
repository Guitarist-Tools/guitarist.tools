import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidNativeWavBuffer, syncTrackTab } from './tracksApi';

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
