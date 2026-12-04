import { describe, expect, it } from 'vitest';
import { parseNativeAudioPacket } from './nativeRecordingAudioBridge';

function buildPacket(sampleRate: number, peak: number, rms: number, stereoI16: number[] = []): ArrayBuffer {
  const buf = new ArrayBuffer(16 + stereoI16.length * 2);
  const view = new DataView(buf);
  view.setUint32(0, 0x4754_4131, true);
  view.setUint32(4, sampleRate, true);
  view.setFloat32(8, peak, true);
  view.setFloat32(12, rms, true);
  for (let i = 0; i < stereoI16.length; i += 1) {
    view.setInt16(16 + i * 2, stereoI16[i]!, true);
  }
  return buf;
}

describe('nativeRecordingAudioBridge', () => {
  it('parses 16-byte meter-only packets cleanly with null pcmBuffer', () => {
    const parsed = parseNativeAudioPacket(buildPacket(48_000, 0.72, 0.31));
    expect(parsed).not.toBeNull();
    expect(parsed?.sampleRate).toBe(48_000);
    expect(parsed?.peak).toBeCloseTo(0.72, 4);
    expect(parsed?.rms).toBeCloseTo(0.31, 4);
    expect(parsed?.pcmBuffer).toBeNull();
  });

  it('parses interleaved stereo Int16 PCM payloads alongside peak and rms', () => {
    const parsed = parseNativeAudioPacket(buildPacket(44_100, 0.9, 0.45, [12000, -12000, 4000, 8000]));
    expect(parsed).not.toBeNull();
    expect(parsed?.sampleRate).toBe(44_100);
    expect(parsed?.pcmBuffer).not.toBeNull();
    const pcm = new Int16Array(parsed!.pcmBuffer!);
    expect(Array.from(pcm)).toEqual([12000, -12000, 4000, 8000]);
  });

  it('rejects malformed or truncated packets safely', () => {
    expect(parseNativeAudioPacket(new ArrayBuffer(8))).toBeNull();
    const badMagic = new ArrayBuffer(16);
    new DataView(badMagic).setUint32(0, 0xdeadbeef, true);
    expect(parseNativeAudioPacket(badMagic)).toBeNull();
  });
});
