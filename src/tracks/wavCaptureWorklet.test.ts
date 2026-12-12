import { describe, expect, it } from 'vitest';
import { buildPcm24WavHeader, encodeStereoFloatToPcm24 } from './wavCaptureWorklet';

describe('wavCaptureWorklet', () => {
  it('builds a valid 44-byte 24-bit stereo PCM WAV header', () => {
    const header = buildPcm24WavHeader(48_000, 2, 1200);
    expect(header.byteLength).toBe(44);

    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    expect(String.fromCharCode(...header.slice(0, 4))).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(1236);
    expect(String.fromCharCode(...header.slice(8, 12))).toBe('WAVE');
    expect(String.fromCharCode(...header.slice(12, 16))).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48_000);
    expect(view.getUint32(28, true)).toBe(48_000 * 6);
    expect(view.getUint16(32, true)).toBe(6);
    expect(view.getUint16(34, true)).toBe(24);
    expect(String.fromCharCode(...header.slice(36, 40))).toBe('data');
    expect(view.getUint32(40, true)).toBe(1200);
  });

  it('encodes stereo float samples into clamped 24-bit little-endian PCM', () => {
    const left = new Float32Array([0, 1.5, -1.5, Number.NaN]);
    const right = new Float32Array([0.5, -0.5, 0, 1]);
    const bytes = encodeStereoFloatToPcm24(left, right);
    expect(bytes.byteLength).toBe(24);

    const decode24 = (offset: number) => {
      const raw = bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
      return raw >= 0x800_000 ? raw - 0x1_000_000 : raw;
    };

    expect(decode24(0)).toBe(0);
    expect(decode24(3)).toBe(Math.round(0.5 * 8_388_607));
    expect(decode24(6)).toBe(8_388_607);
    expect(decode24(9)).toBe(Math.round(-0.5 * 8_388_607));
    expect(decode24(12)).toBe(-8_388_607);
    expect(decode24(15)).toBe(0);
    expect(decode24(18)).toBe(0);
    expect(decode24(21)).toBe(8_388_607);
  });
});
