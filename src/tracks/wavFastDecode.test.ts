import { describe, expect, it, vi } from 'vitest';
import {
  createAudioBufferFromChannels,
  decodePcmWavDirectlyAsync,
  decodePcmWavDirectlyToAudioBuffer,
  decodePcmWavToChannels,
  parsePcmWavHeader,
} from './wavFastDecode';

function writeFourCc(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < 4; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function buildPcm16Wav(options: {
  readonly sampleRate: number;
  readonly channels: number;
  readonly samples: readonly number[];
  readonly prefixChunks?: readonly { id: string; data: Uint8Array }[];
}): ArrayBuffer {
  const { sampleRate, channels, samples, prefixChunks = [] } = options;
  const dataBytes = samples.length * 2;
  let extraBytes = 0;
  for (const chunk of prefixChunks) {
    extraBytes += 8 + chunk.data.byteLength + (chunk.data.byteLength & 1);
  }
  const totalBytes = 12 + extraBytes + 24 + 8 + dataBytes;
  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  writeFourCc(view, 0, 'RIFF');
  view.setUint32(4, totalBytes - 8, true);
  writeFourCc(view, 8, 'WAVE');

  let offset = 12;
  for (const chunk of prefixChunks) {
    writeFourCc(view, offset, chunk.id);
    view.setUint32(offset + 4, chunk.data.byteLength, true);
    bytes.set(chunk.data, offset + 8);
    offset += 8 + chunk.data.byteLength + (chunk.data.byteLength & 1);
  }

  writeFourCc(view, offset, 'fmt ');
  view.setUint32(offset + 4, 16, true);
  view.setUint16(offset + 8, 1, true); // PCM
  view.setUint16(offset + 10, channels, true);
  view.setUint32(offset + 12, sampleRate, true);
  view.setUint32(offset + 16, sampleRate * channels * 2, true);
  view.setUint16(offset + 20, channels * 2, true);
  view.setUint16(offset + 22, 16, true);
  offset += 24;

  writeFourCc(view, offset, 'data');
  view.setUint32(offset + 4, dataBytes, true);
  offset += 8;
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(offset + i * 2, samples[i]!, true);
  }
  return buf;
}

function buildExtensibleFloat32Wav(sampleRate: number, monoSamples: readonly number[]): ArrayBuffer {
  const dataBytes = monoSamples.length * 4;
  const totalBytes = 12 + 48 + 8 + dataBytes;
  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);

  writeFourCc(view, 0, 'RIFF');
  view.setUint32(4, totalBytes - 8, true);
  writeFourCc(view, 8, 'WAVE');

  writeFourCc(view, 12, 'fmt ');
  view.setUint32(16, 40, true);
  view.setUint16(20, 0xfffe, true); // WAVE_FORMAT_EXTENSIBLE
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 32, true);
  view.setUint16(36, 22, true); // cbSize
  view.setUint16(38, 32, true); // valid bits
  view.setUint32(40, 4, true); // channel mask
  // KSDATAFORMAT_SUBTYPE_IEEE_FLOAT (0003 + standard GUID tail)
  view.setUint16(44, 3, true);
  const guidTail = [0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71];
  for (let i = 0; i < guidTail.length; i += 1) {
    view.setUint8(46 + i, guidTail[i]!);
  }

  writeFourCc(view, 60, 'data');
  view.setUint32(64, dataBytes, true);
  for (let i = 0; i < monoSamples.length; i += 1) {
    view.setFloat32(68 + i * 4, monoSamples[i]!, true);
  }
  return buf;
}

function makeFakeContext(sampleRate = 48_000): AudioContext {
  return {
    sampleRate,
    createBuffer: vi.fn((channels: number, length: number, sr: number) => {
      const arrays = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        getChannelData: (idx: number) => arrays[idx]!,
        copyToChannel: (src: Float32Array, idx: number) => arrays[idx]!.set(src),
      } as unknown as AudioBuffer;
    }),
  } as unknown as AudioContext;
}

describe('wavFastDecode', () => {
  it('decodes canonical stereo PCM16 WAV preserving 44.1 kHz sample rate and exact tail frames', () => {
    const frames = 25; // Not divisible by 8 peak bars -> tests tail frame decoding
    const interleaved: number[] = [];
    for (let f = 0; f < frames; f += 1) {
      const left = f === 24 ? 16_384 : f === 3 ? -32_768 : 0;
      const right = f === 24 ? -16_384 : 8_192;
      interleaved.push(left, right);
    }
    const wav = buildPcm16Wav({ sampleRate: 44_100, channels: 2, samples: interleaved });

    const header = parsePcmWavHeader(wav);
    expect(header).toMatchObject({
      encoding: 'pcm16',
      channels: 2,
      sampleRate: 44_100,
      frameCount: frames,
    });

    const ctx = makeFakeContext(48_000);
    const direct = decodePcmWavDirectlyToAudioBuffer(ctx, wav, 8);
    expect(direct).not.toBeNull();
    // Preserves native 44.1 kHz instead of forcing upfront 44.1 -> 48 kHz resampling.
    expect(direct!.buffer.sampleRate).toBe(44_100);
    expect(direct!.buffer.numberOfChannels).toBe(2);
    expect(direct!.buffer.length).toBe(frames);

    const ch0 = direct!.buffer.getChannelData(0);
    const ch1 = direct!.buffer.getChannelData(1);
    expect(ch0[3]).toBeCloseTo(-1.0, 5);
    expect(ch0[24]).toBeCloseTo(0.5, 5);
    expect(ch1[24]).toBeCloseTo(-0.5, 5);
    expect(direct!.peaks.length).toBe(8);
    // Bar 1 contains frame 3 (|-1.0| = max peak -> normalized 1.0); last bar includes tail frame 24 (0.5).
    expect(direct!.peaks[1]).toBeCloseTo(1.0, 5);
    expect(direct!.peaks[7]).toBeCloseTo(0.5, 5);

    // Worker channel path produces identical samples and peaks.
    const workerDecoded = decodePcmWavToChannels(wav, 8);
    expect(workerDecoded).not.toBeNull();
    const wrapped = createAudioBufferFromChannels(ctx, workerDecoded!.channels, workerDecoded!.sampleRate);
    expect(Array.from(wrapped.getChannelData(0))).toEqual(Array.from(ch0));
    expect(Array.from(wrapped.getChannelData(1))).toEqual(Array.from(ch1));
    expect(Array.from(workerDecoded!.peaks)).toEqual(Array.from(direct!.peaks));
  });

  it('walks arbitrary metadata chunks with odd RIFF padding before fmt and data', () => {
    const wav = buildPcm16Wav({
      sampleRate: 44_100,
      channels: 1,
      samples: [0, 16_384, -16_384, 32_767],
      prefixChunks: [
        { id: 'JUNK', data: new Uint8Array([1, 2, 3]) }, // Odd length -> requires 1 pad byte
        { id: 'LIST', data: new Uint8Array([4, 5, 6, 7]) },
      ],
    });
    const decoded = decodePcmWavToChannels(wav, 4);
    expect(decoded).not.toBeNull();
    expect(decoded!.channels).toHaveLength(1);
    expect(decoded!.channels[0]![1]).toBeCloseTo(0.5, 5);
    expect(decoded!.channels[0]![2]).toBeCloseTo(-0.5, 5);
    expect(decoded!.channels[0]![3]).toBeCloseTo(32_767 / 32_768, 5);
  });

  it('decodes WAVE_FORMAT_EXTENSIBLE 32-bit IEEE float WAV cleanly', () => {
    const wav = buildExtensibleFloat32Wav(48_000, [0.25, -0.5, 0.75, 0]);
    const decoded = decodePcmWavToChannels(wav, 4);
    expect(decoded).not.toBeNull();
    expect(decoded!.sampleRate).toBe(48_000);
    expect(Array.from(decoded!.channels[0]!)).toEqual([0.25, -0.5, 0.75, 0]);
    expect(decoded!.peaks[2]).toBeCloseTo(1.0, 5);
  });

  it('returns null for non-WAV, compressed WAV, or truncated buffers so decodeAudioData handles fallback', () => {
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    expect(parsePcmWavHeader(mp3Bytes.buffer)).toBeNull();

    const valid = buildPcm16Wav({ sampleRate: 44_100, channels: 2, samples: [100, -100, 200, -200] });
    // Truncate inside data payload
    expect(parsePcmWavHeader(valid.slice(0, valid.byteLength - 2))).toBeNull();

    // Mutate format tag to ADPCM (0x0011)
    const adpcm = valid.slice(0);
    new DataView(adpcm).setUint16(20, 0x0011, true);
    expect(parsePcmWavHeader(adpcm)).toBeNull();
  });

  it('decodePcmWavDirectlyAsync matches synchronous decode across multiple bar slices and honors AbortSignal', async () => {
    const frames = 2500;
    const interleaved: number[] = [];
    for (let f = 0; f < frames; f += 1) {
      interleaved.push(f === 1200 ? 32_767 : (f % 100) * 100, -((f % 50) * 200));
    }
    const wav = buildPcm16Wav({ sampleRate: 44_100, channels: 2, samples: interleaved });
    const ctx = makeFakeContext(48_000);

    const syncResult = decodePcmWavDirectlyToAudioBuffer(ctx, wav, 600);
    const asyncResult = await decodePcmWavDirectlyAsync(ctx, wav, 600);
    expect(asyncResult).not.toBeNull();
    expect(asyncResult!.buffer.sampleRate).toBe(44_100);
    expect(Array.from(asyncResult!.buffer.getChannelData(0))).toEqual(
      Array.from(syncResult!.buffer.getChannelData(0)),
    );
    expect(Array.from(asyncResult!.peaks)).toEqual(Array.from(syncResult!.peaks));

    const controller = new AbortController();
    controller.abort();
    expect(await decodePcmWavDirectlyAsync(ctx, wav, 600, controller.signal)).toBeNull();
  });
});
