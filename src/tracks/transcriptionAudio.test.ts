import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSharedAudioContext } from '../audio/audioContext';
import {
  clearTranscriptionAudio, deleteTranscriptionAudio, importTranscriptionWav, isTranscriptionSource,
  loadTranscriptionAudio, RecordingDurationError, RecordingStorageError,
} from './transcriptionAudio';
import type { TrackJobRecord } from './types';
import { fetchExtractedSongs } from './useAvailableSongs';

vi.mock('../audio/audioContext', () => ({ getSharedAudioContext: vi.fn() }));
vi.mock('./useAvailableSongs', () => ({ fetchExtractedSongs: vi.fn() }));

function audio(samples: number[][], duration = 1): AudioBuffer {
  const channels = samples.map(values => new Float32Array(values));
  return {
    duration, numberOfChannels: channels.length, length: channels[0]!.length,
    getChannelData: (channel: number) => channels[channel],
  } as AudioBuffer;
}

const song = { kind: 'song' as const, jobId: '123', stemId: null, name: 'Take' };

function songs(...buffers: AudioBuffer[]) {
  const job = {
    id: song.jobId, median_bpm: 89,
    stems: [{ id: 'guitar' }, { id: 'vocals' }, { id: 'lead', is_sub_stem: true }],
  } as unknown as TrackJobRecord;
  vi.mocked(fetchExtractedSongs).mockResolvedValue({ apiBaseUrl: 'http://localhost', jobs: [job] });
  vi.mocked(getSharedAudioContext).mockReturnValue({
    createBuffer: () => audio([[0, 0], [0, 0]]),
    decodeAudioData: () => Promise.resolve(buffers.shift()),
  } as unknown as AudioContext);
  const fetch = vi.fn(async () => new Response());
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('transcription media', () => {
  it('requires stable job or WAV IDs and a valid stem selection', () => {
    expect(isTranscriptionSource(song)).toBe(true);
    expect(isTranscriptionSource({ ...song, stemId: 'lead' })).toBe(true);
    expect(isTranscriptionSource({ ...song, stemId: '' })).toBe(false);
    expect(isTranscriptionSource({ ...song, jobId: null })).toBe(false);
    expect(isTranscriptionSource({ kind: 'wav', id: 'wav-123', name: 'Take.wav' })).toBe(true);
    expect(isTranscriptionSource({ kind: 'wav', name: 'Take.wav' })).toBe(false);
  });

  it('reconstructs the full song with mono and stereo stems, excluding split children', async () => {
    const fetch = songs(audio([[0.5, 0.25], [0.25, 0]]), audio([[-0.25, 0.5]]));
    const { source, buffer, bpm } = await loadTranscriptionAudio(song);
    expect(source).toEqual(song);
    expect(bpm).toBe(89);
    expect([...buffer.getChannelData(0)]).toEqual([0.25, 0.75]);
    expect([...buffer.getChannelData(1)]).toEqual([0, 0.5]);
    await deleteTranscriptionAudio(song);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('loads a split track on its own and never falls back to a different stem', async () => {
    const lead = audio([[0.5, 0.25]]);
    const fetch = songs(lead);
    expect((await loadTranscriptionAudio({ ...song, stemId: 'lead' })).buffer).toBe(lead);
    await expect(loadTranscriptionAudio({ ...song, stemId: 'unknown' })).rejects.toThrow();
    expect(fetch).toHaveBeenCalledExactlyOnceWith('http://localhost/jobs/123/stems/lead', {
      signal: undefined,
      cache: 'no-store',
    });
  });

  it('keeps both channels in proportion when a sum would clip', async () => {
    songs(audio([[0.75, -0.75], [0, 0]]), audio([[0.75, -0.75]]));
    const { buffer } = await loadTranscriptionAudio(song);
    expect([...buffer.getChannelData(0)]).toEqual([1, -1]);
    expect([...buffer.getChannelData(1)]).toEqual([0.5, -0.5]);
  });

  it('rejects bad WAV data before storage and reports unavailable storage separately', async () => {
    const wav = new File(['RIFF0000WAVE', new Uint8Array(100)], 'test.wav');
    const invalid = new File(['not a wave file'], 'invalid.wav');
    songs(audio([[0]], 0.24), audio([[0]], 0.25));
    vi.stubGlobal('indexedDB', undefined);
    await expect(importTranscriptionWav(invalid)).rejects.toThrow('Invalid WAV');
    await expect(importTranscriptionWav(wav)).rejects.toThrow('too short');
    await expect(importTranscriptionWav(wav)).rejects.toBeInstanceOf(RecordingStorageError);
  });

  it('relinks a renamed WAV under the existing ID without changing synced metadata', async () => {
    const source = { kind: 'wav' as const, id: 'wav-123', name: 'Original.wav' };
    const file = new File(['RIFF0000WAVE', new Uint8Array(100)], 'Moved.wav');
    const put = vi.fn(() => ({ result: source.id }));
    const db = {
      close: vi.fn(),
      transaction() {
        const tx = { objectStore: () => ({put}), oncomplete: () => {} };
        queueMicrotask(() => tx.oncomplete());
        return tx;
      },
    };
    vi.stubGlobal('indexedDB', { open() {
      const request = { result: db, onsuccess: () => {} };
      queueMicrotask(() => request.onsuccess());
      return request;
    } });
    songs(audio([[0]], 1.01));
    const result = await importTranscriptionWav(file, undefined, { source, duration: 1 });
    expect(result.source).toBe(source);
    expect(put).toHaveBeenCalledExactlyOnceWith(await file.arrayBuffer(), source.id);
  });

  it('rejects mismatched relinks before storing bytes, including a change of source type', async () => {
    const source = { kind: 'wav' as const, id: 'wav-123', name: 'Original.wav' };
    const wav = new File(['RIFF0000WAVE', new Uint8Array(100)], 'Wrong.wav');
    const open = vi.fn();
    vi.stubGlobal('indexedDB', { open });
    songs(audio([[0]]), audio([[0]]), audio([[0]]));
    for (const previous of [song, source]) {
      await expect(importTranscriptionWav(wav, undefined, { source: previous, duration: 3 }))
        .rejects.toBeInstanceOf(RecordingDurationError);
    }
    await expect(loadTranscriptionAudio({ ...song, stemId: 'lead' }, undefined, 3))
      .rejects.toBeInstanceOf(RecordingDurationError);
    expect(open).not.toHaveBeenCalled();
  });

  it('cancels a discarded import before contacting the Songs engine', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(loadTranscriptionAudio(song, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchExtractedSongs).not.toHaveBeenCalled();
  });

  it('early-returns cleanly in clearTranscriptionAudio when indexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await expect(clearTranscriptionAudio()).resolves.toBeUndefined();
  });
});
