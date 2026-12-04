import { describe, expect, it } from 'vitest';
import { computePiDriftRateAdj, hermiteInterpolate } from './nativeGuitarBridgeWorklet';
import { parseNativeAudioPacket } from './nativeRecordingAudioBridge';

function buildPacket(sampleRate: number, peak: number, rms: number, stereoF32: number[] = []): ArrayBuffer {
  const buf = new ArrayBuffer(16 + stereoF32.length * 4);
  const view = new DataView(buf);
  view.setUint32(0, 0x4754_4132, true);
  view.setUint32(4, sampleRate, true);
  view.setFloat32(8, peak, true);
  view.setFloat32(12, rms, true);
  for (let i = 0; i < stereoF32.length; i += 1) {
    view.setFloat32(16 + i * 4, stereoF32[i]!, true);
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

  it('parses lossless interleaved stereo Float32 PCM payloads alongside peak and rms', () => {
    const parsed = parseNativeAudioPacket(buildPacket(44_100, 0.9, 0.45, [0.5, -0.5, 0.125, -0.75]));
    expect(parsed).not.toBeNull();
    expect(parsed?.sampleRate).toBe(44_100);
    expect(parsed?.pcmBuffer).not.toBeNull();
    const pcm = new Float32Array(parsed!.pcmBuffer!);
    expect(Array.from(pcm)).toEqual([0.5, -0.5, 0.125, -0.75]);
  });

  it('rejects malformed, legacy GTA1, or truncated packets safely', () => {
    expect(parseNativeAudioPacket(new ArrayBuffer(8))).toBeNull();
    const badMagic = new ArrayBuffer(16);
    new DataView(badMagic).setUint32(0, 0x4754_4131, true);
    expect(parseNativeAudioPacket(badMagic)).toBeNull();
  });

  it('reconstructs smooth curves with 4-point Hermite cubic interpolation', () => {
    // Quadratic f(x) = x^2 at x = -1, 0, 1, 2 -> values 1, 0, 1, 4; midpoint x=0.5 -> 0.25
    expect(hermiteInterpolate(1, 0, 1, 4, 0.5)).toBeCloseTo(0.25, 5);
    expect(hermiteInterpolate(1, 0, 1, 4, 0)).toBeCloseTo(0, 6);
    expect(hermiteInterpolate(1, 0, 1, 4, 1)).toBeCloseTo(1, 6);
  });

  it('clamps PI clock-drift micro-adjustment to ±500 ppm (< 0.85 cents)', () => {
    expect(computePiDriftRateAdj(0, 0)).toBe(1);
    expect(computePiDriftRateAdj(0.5, 0.5)).toBeCloseTo(1.0005, 6);
    expect(computePiDriftRateAdj(-0.5, -0.5)).toBeCloseTo(0.9995, 6);
    const gentle = computePiDriftRateAdj(0.004, 0);
    expect(gentle).toBeGreaterThan(1);
    expect(gentle).toBeLessThan(1.0002);
  });
});
