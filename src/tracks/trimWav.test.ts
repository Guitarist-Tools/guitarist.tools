import { describe, expect, it } from 'vitest';
import { trimWav } from './trimWav';

const rate = 48_000;
const ascii = (tag: string) => [...new TextEncoder().encode(tag)];
const u16 = (n: number) => [n & 255, n >> 8 & 255];
const u32 = (n: number) => [...u16(n), ...u16(n >> 16)];

function chunk(id: string, body: number[]) {
  return [...ascii(id), ...u32(body.length), ...body, ...(body.length % 2 ? [0] : [])];
}

function wav(...chunks: number[][]) {
  const contents = [...ascii('WAVE'), ...chunks.flat()];
  return new Uint8Array([...ascii('RIFF'), ...u32(contents.length), ...contents]).buffer;
}

function format(codec: number, bits: number, channels: number, extended = false) {
  const stride = channels * bits / 8;
  const base = [...u16(extended ? 0xfffe : codec), ...u16(channels), ...u32(rate), ...u32(rate * stride),
    ...u16(stride), ...u16(bits)];
  if (!extended) return chunk('fmt ', base);
  return chunk('fmt ', [...base, ...u16(22), ...u16(bits), ...u32(3), ...u32(codec),
    0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]);
}

const pcm = format(1, 16, 2);
const samples = Array.from({length: 240}, (_, i) => i);
const data = chunk('data', samples);

describe('lossless WAV selection', () => {
  it('rounds edges out to source frames, strips unrelated chunks and leaves the original unchanged', () => {
    const source = wav(chunk('JUNK', [1, 2, 3]), pcm, chunk('bext', ascii('session')), data, chunk('cue ', [1, 2]));
    const copy = source.slice(0);
    const result = trimWav(source, 1.9 / rate, 5.1 / rate);
    expect(result.start).toBe(1 / rate);
    expect(result.end).toBe(6 / rate);
    expect(result.bytes).toEqual(wav(pcm, chunk('data', samples.slice(4, 24))));
    expect(source).toEqual(copy);
  });

  it('clamps pre/post-roll and reapplies saved frame times without an extra sample', () => {
    const source = wav(pcm, data);
    const full = trimWav(source, -2, 10);
    expect(full).toEqual({ bytes: source, start: 0, end: 60 / rate });
    const clip = trimWav(source, 27.2 / rate, 50.7 / rate);
    expect(clip.bytes).toEqual(wav(pcm, chunk('data', samples.slice(27 * 4, 51 * 4))));
    expect(trimWav(source, clip.start, clip.end)).toEqual(clip);
  });

  it.each([8, 24])('pads odd mono PCM%d payloads without counting padding as audio', bits => {
    const fmt = format(1, bits, 1);
    const result = trimWav(wav(fmt, data), 1 / rate, 4 / rate);
    const expected = wav(fmt, chunk('data', samples.slice(bits / 8, bits / 2)));
    expect(result.bytes).toEqual(expected);
    expect(new DataView(result.bytes).getUint32(40, true)).toBe(3 * bits / 8);
    expect(trimWav(result.bytes, 0, 1).end).toBe(3 / rate);
  });

  it('preserves the extensible PCM channel mask and valid bits', () => {
    const fmt = format(1, 32, 2, true);
    fmt[26] = 24; // 24 valid bits in a 32-bit container
    const result = trimWav(wav(fmt, data), 1 / rate, 2 / rate);
    expect(result.bytes).toEqual(wav(fmt, chunk('data', samples.slice(8, 16))));
  });

  it.each([32, 64])('writes the corrected fact sample count for float%d', bits => {
    const fmt = format(3, bits, 2, bits === 32);
    const source = wav(fmt, chunk('fact', u32(240 / (bits / 4))), data);
    expect(trimWav(source, 0, 3 / rate).bytes).toEqual(
      wav(fmt, chunk('fact', u32(3)), chunk('data', samples.slice(0, 3 * bits / 4))),
    );
  });

  it('rejects truncated files, conflicting chunks, partial frames and unsupported formats', () => {
    const badAlign = [...pcm];
    badAlign[20] = 0;
    const badGuid = format(1, 24, 2, true);
    badGuid[47] = 0;
    const source = wav(pcm, data);
    for (const bytes of [
      source.slice(0, -1), wav(pcm, data.slice(0, -1)), wav(pcm, data, [1]), wav(pcm), wav(data),
      wav(pcm, data, data), wav(pcm, pcm, data), wav(pcm, chunk('data', [1, 2])),
      wav(badAlign, data), wav(badGuid, data), wav(format(6, 8, 1), data), wav(format(3, 16, 2), data),
    ]) expect(() => trimWav(bytes, 0, 1)).toThrow();
  });

  it('rejects empty, reversed or non-finite selections', () => {
    const source = wav(pcm, data);
    for (const [a, b] of [[1, 2], [-4, -1], [1, 0], [0, 0], [NaN, 1], [0, Infinity]] as const) {
      expect(() => trimWav(source, a, b)).toThrow(RangeError);
    }
  });
});
