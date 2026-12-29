import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSeparationToken,
  computeMasterWaveformPeaks,
  formatTrackFileSize,
  formatTrackTime,
  isPureStemSubsetDeletion,
  loadAndDecodeStems,
  remainingDecodedStems,
} from './audioWaveforms';
import { hasGuitarMixModes, partitionStemsByPriority } from './guitarMix';
import * as tracksApi from './tracksApi';
import type { StemMetadata } from './types';

function makeStem(id: string, isSub = false): StemMetadata {
  return {
    id,
    label: id,
    group: 'main',
    filename: `${id}.mp3`,
    format: 'mp3',
    size_bytes: 1024,
    is_experimental: false,
    is_sub_stem: isSub,
    parent_stem: isSub ? 'guitar' : null,
  };
}

describe('remainingDecodedStems', () => {
  const drums = makeStem('drums');
  const piano = makeStem('piano');
  const decoded = {
    buffers: { drums: { duration: 2 } as AudioBuffer, piano: { duration: 3 } as AudioBuffer },
    waveforms: { drums: new Float32Array([1]), piano: new Float32Array([0]) },
    duration: 3,
  };

  it('reuses the surviving buffers and peaks and drops the deleted stem', () => {
    const kept = remainingDecodedStems(decoded, [drums, piano], [drums]);
    expect(Object.keys(kept!.buffers)).toEqual(['drums']);
    expect(Object.keys(kept!.waveforms)).toEqual(['drums']);
    expect(kept!.buffers.drums).toBe(decoded.buffers.drums);
    expect(kept!.waveforms.drums).toBe(decoded.waveforms.drums);
    expect(kept!.duration).toBe(2);
  });

  it('forces a fresh decode for changed or regenerated files', () => {
    expect(remainingDecodedStems(decoded, [drums, piano], [{ ...drums, size_bytes: 12 }])).toBeNull();
    expect(remainingDecodedStems(decoded, [drums, piano], [{ ...drums, filename: 'new.mp3' }])).toBeNull();
    expect(remainingDecodedStems(decoded, [drums], [drums, piano])).toBeNull();
  });

  it('prevents WAV false-positive reuse when separationToken changes despite identical size_bytes', () => {
    const wavDrums: StemMetadata = { ...drums, filename: 'drums.wav', format: 'wav', size_bytes: 264_644 };
    const wavPiano: StemMetadata = { ...piano, filename: 'piano.wav', format: 'wav', size_bytes: 264_644 };
    const tokenA = buildSeparationToken({
      separation_started_at: '2026-12-01T12:00:00Z',
      mode: 'ensemble',
      output_format: 'wav',
      split_guitar: true,
    });
    const tokenB = buildSeparationToken({
      separation_started_at: '2026-12-01T12:05:00Z',
      mode: 'ensemble',
      output_format: 'wav',
      split_guitar: false,
    });

    expect(remainingDecodedStems(decoded, [wavDrums, wavPiano], [wavDrums], tokenA, tokenA)).not.toBeNull();
    expect(remainingDecodedStems(decoded, [wavDrums, wavPiano], [wavDrums], tokenA, tokenB)).toBeNull();
    expect(isPureStemSubsetDeletion([wavDrums, wavPiano], [wavDrums], tokenA, tokenA)).toBe(true);
    expect(isPureStemSubsetDeletion([wavDrums, wavPiano], [wavDrums], tokenA, tokenB)).toBe(false);
  });
});

describe('formatTrackFileSize', () => {
  it('handles negative, NaN, and infinite values safely and formats B, KB, and MB', () => {
    expect(formatTrackFileSize(-1)).toBe('0 B');
    expect(formatTrackFileSize(-1024)).toBe('0 B');
    expect(formatTrackFileSize(Number.NaN)).toBe('0 B');
    expect(formatTrackFileSize(Number.POSITIVE_INFINITY)).toBe('0 B');
    expect(formatTrackFileSize(Number.NEGATIVE_INFINITY)).toBe('0 B');
    expect(formatTrackFileSize(0)).toBe('0 B');
    expect(formatTrackFileSize(512)).toBe('512 B');
    expect(formatTrackFileSize(1024)).toBe('1.0 KB');
    expect(formatTrackFileSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });
});

describe('computeMasterWaveformPeaks', () => {
  it('keeps Rhythm separate from Full Guitar after deleting Lead and ignores hidden solos', () => {
    const guitar = makeStem('guitar');
    const rhythm = makeStem('rhythm_guitar', true);
    const stems = [guitar, rhythm, makeStem('drums')];
    const waveforms = {
      guitar: new Float32Array([0, 0, 1]),
      rhythm_guitar: new Float32Array([1, 0, 0]),
      drums: new Float32Array([0, 1, 0]),
    };
    const mix = {
      guitar: { volume: 1, isMuted: false, isSolo: true },
      rhythm_guitar: { volume: 0.5, isMuted: false, isSolo: false },
      drums: { volume: 1, isMuted: false, isSolo: false },
    };

    const hasSplit = hasGuitarMixModes(stems);
    expect(hasSplit).toBe(true);
    expect(computeMasterWaveformPeaks(waveforms, stems, 'split', hasSplit, mix))
      .toEqual(new Float32Array([0.5, 1, 0]));
    expect(hasGuitarMixModes([guitar])).toBe(false);
    expect(hasGuitarMixModes([rhythm])).toBe(false);
  });

  it('blends active stems into a normalized full-song waveform without double-counting split guitar', () => {
    const stems = [
      makeStem('drums'),
      makeStem('guitar'),
      makeStem('lead_guitar', true),
      makeStem('rhythm_guitar', true),
    ];
    const waveforms = {
      drums: new Float32Array([0.2, 0.8, 0.1, 0.4]),
      guitar: new Float32Array([1.0, 0.0, 0.0, 0.0]),
      lead_guitar: new Float32Array([0.0, 0.2, 0.9, 0.1]),
      rhythm_guitar: new Float32Array([0.1, 0.2, 0.3, 0.6]),
    };

    // Split mode excludes parent `guitar`, so index 0 should stay low while index 2 peaks
    const splitMaster = computeMasterWaveformPeaks(waveforms, stems, 'split', true);
    expect(splitMaster).toBeDefined();
    expect(splitMaster!.length).toBe(4);
    expect(splitMaster![0]!).toBeLessThan(0.35);
    expect(Math.max(...Array.from(splitMaster!))).toBeCloseTo(1, 5);

    // Combined mode excludes sub-stems and includes parent `guitar` (strong at index 0)
    const combinedMaster = computeMasterWaveformPeaks(waveforms, stems, 'combined', true);
    expect(combinedMaster).toBeDefined();
    expect(combinedMaster![0]!).toBeGreaterThan(0.7);
  });
});

describe('formatTrackTime', () => {
  it('formats whole seconds by default', () => {
    expect(formatTrackTime(0)).toBe('0:00');
    expect(formatTrackTime(182.53)).toBe('3:02');
    expect(formatTrackTime(59.999)).toBe('0:59');
    expect(formatTrackTime(-3)).toBe('0:00');
    expect(formatTrackTime(Number.NaN)).toBe('0:00');
    expect(formatTrackTime(Number.POSITIVE_INFINITY)).toBe('0:00');
  });

  it('formats millisecond precision with zero padding and carry-over rounding', () => {
    expect(formatTrackTime(0, { showMilliseconds: true })).toBe('0:00.000');
    expect(formatTrackTime(182.53, { showMilliseconds: true })).toBe('3:02.530');
    expect(formatTrackTime(61.005, { showMilliseconds: true })).toBe('1:01.005');
    expect(formatTrackTime(59.9999, { showMilliseconds: true })).toBe('1:00.000');
    expect(formatTrackTime(3661.042, { showMilliseconds: true })).toBe('61:01.042');
    expect(formatTrackTime(-1, { showMilliseconds: true })).toBe('0:00.000');
    expect(formatTrackTime(Number.NaN, { showMilliseconds: true })).toBe('0:00.000');
  });
});

function buildTestPcm16Wav(frames = 64, sampleRate = 44_100): ArrayBuffer {
  const dataBytes = frames * 4;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const fourCc = (off: number, s: string) => {
    for (let i = 0; i < 4; i += 1) view.setUint8(off + i, s.charCodeAt(i));
  };
  fourCc(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  fourCc(8, 'WAVE');
  fourCc(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  fourCc(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < frames; i += 1) {
    view.setInt16(44 + i * 4, i % 2 === 0 ? 16_384 : -16_384, true);
    view.setInt16(44 + i * 4 + 2, 8_192, true);
  }
  return buf;
}

describe('partitionStemsByPriority', () => {
  const stems = [
    makeStem('drums'),
    makeStem('bass'),
    makeStem('guitar'),
    makeStem('lead_guitar', true),
    makeStem('rhythm_guitar', true),
  ];

  it('defers combined guitar in split mode and defers sub-stems in combined mode', () => {
    const split = partitionStemsByPriority(stems, true, 'split');
    expect(split.priorityStems.map((s) => s.id)).toEqual(['drums', 'bass', 'lead_guitar', 'rhythm_guitar']);
    expect(split.deferredStems.map((s) => s.id)).toEqual(['guitar']);

    const combined = partitionStemsByPriority(stems, true, 'combined');
    expect(combined.priorityStems.map((s) => s.id)).toEqual(['drums', 'bass', 'guitar']);
    expect(combined.deferredStems.map((s) => s.id)).toEqual(['lead_guitar', 'rhythm_guitar']);
  });

  it('promotes an explicitly auditioned stem into the priority batch', () => {
    const auditioning = partitionStemsByPriority(stems, true, 'split', 'guitar');
    expect(auditioning.priorityStems.map((s) => s.id)).toContain('guitar');
    expect(auditioning.deferredStems).toEqual([]);
  });
});

describe('loadAndDecodeStems', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function createFakeAudioCtx() {
    const decodeAudioData = vi.fn(async () => ({
      numberOfChannels: 2,
      length: 32,
      sampleRate: 48_000,
      duration: 32 / 48_000,
      getChannelData: () => new Float32Array(32).fill(0.5),
    }));
    const ctx = {
      sampleRate: 48_000,
      decodeAudioData,
      createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return {
          numberOfChannels: channels,
          length,
          sampleRate,
          duration: length / sampleRate,
          getChannelData: (idx: number) => data[idx]!,
          copyToChannel: (src: Float32Array, idx: number) => data[idx]!.set(src),
        };
      }),
    } as unknown as AudioContext;
    return { ctx, decodeAudioData };
  }

  it('uses direct PCM16 WAV fast-path without calling decodeAudioData while falling back for MP3', async () => {
    const wavBytes = buildTestPcm16Wav(128, 44_100);
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0]).buffer;

    vi.spyOn(tracksApi, 'readLocalTrackStem').mockResolvedValue(null);
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => ({
      ok: true,
      arrayBuffer: async () => (url.includes('/drums') ? wavBytes.slice(0) : mp3Bytes.slice(0)),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const { ctx, decodeAudioData } = createFakeAudioCtx();
    const drums: StemMetadata = { ...makeStem('drums'), filename: 'drums.wav', format: 'wav' };
    const bass: StemMetadata = { ...makeStem('bass'), filename: 'bass.mp3', format: 'mp3' };

    const result = await loadAndDecodeStems(
      ctx,
      'http://127.0.0.1:8765/api',
      'job-1',
      [drums, bass],
      undefined,
      { concurrency: 3, cacheVersion: 'sep-v1' },
    );

    // WAV bypassed decodeAudioData completely; only MP3 invoked decodeAudioData.
    expect(decodeAudioData).toHaveBeenCalledTimes(1);
    expect(result.buffers.drums!.sampleRate).toBe(44_100);
    expect(result.buffers.bass!.sampleRate).toBe(48_000);
    expect(result.waveforms.drums!.length).toBeGreaterThan(0);

    // Versioned URL uses default HTTP caching instead of no-store.
    const [drumsUrl, drumsInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(drumsUrl).toContain('?v=sep-v1');
    expect(drumsInit.cache).toBe('default');
  });

  it('decodes Rust symphonia-converted MP3 stems via zero-copy WAV fast-path without decodeAudioData', async () => {
    const wavFromRustMp3 = buildTestPcm16Wav(128, 44_100);
    const nativeSpy = vi.spyOn(tracksApi, 'readLocalTrackStem').mockResolvedValue(wavFromRustMp3);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { ctx, decodeAudioData } = createFakeAudioCtx();
    const vocals: StemMetadata = { ...makeStem('vocals'), filename: 'vocals.mp3', format: 'mp3' };

    const result = await loadAndDecodeStems(
      ctx,
      'http://127.0.0.1:8765/api',
      'job-mp3',
      [vocals],
      undefined,
      { concurrency: 3, cacheVersion: 'sep-mp3', preferNativeRead: true, decodeCompressedNatively: true },
    );

    expect(nativeSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:8765/api',
      'job-mp3',
      vocals,
      { decodeCompressed: true },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(decodeAudioData).not.toHaveBeenCalled();
    expect(result.buffers.vocals!.sampleRate).toBe(44_100);
  });

  it('prefers native Tauri IPC reads when available and runs up to 3 concurrent desktop workers', async () => {
    const wavBytes = buildTestPcm16Wav(64, 44_100);
    let inFlight = 0;
    let peakInFlight = 0;

    const nativeSpy = vi.spyOn(tracksApi, 'readLocalTrackStem').mockImplementation(async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return wavBytes.slice(0);
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { ctx, decodeAudioData } = createFakeAudioCtx();
    const stems = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'].map((id) => ({
      ...makeStem(id),
      filename: `${id}.wav`,
      format: 'wav' as const,
    }));

    const decoded = await loadAndDecodeStems(
      ctx,
      'http://127.0.0.1:8765/api',
      'job-2',
      stems,
      undefined,
      { concurrency: 3, cacheVersion: 'sep-v2', preferNativeRead: true },
    );

    expect(nativeSpy).toHaveBeenCalledTimes(6);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(decodeAudioData).not.toHaveBeenCalled();
    expect(peakInFlight).toBe(3);
    expect(Object.keys(decoded.buffers)).toHaveLength(6);
  });
});
