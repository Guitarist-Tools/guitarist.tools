import { describe, expect, it, vi } from 'vitest';
import { detectDecimatedGuitarPitch } from './harmonicComb';
import { playTunerReferenceTone, synthesizeBassPluckBuffer } from './bassSynth';

function createFakeAudioBufferContext(sampleRate = 48_000): BaseAudioContext {
  return {
    sampleRate,
    createBuffer: (channels: number, length: number, sr: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        getChannelData: (ch: number) => data[ch]!,
      } as unknown as AudioBuffer;
    },
  } as unknown as BaseAudioContext;
}

describe('bassSynth', () => {
  it('synthesizes bounded, pitch-accurate bass plucks down to B0 (30.87 Hz) and E1 (41.2 Hz) across bass pickups', () => {
    const ctx = createFakeAudioBufferContext(48_000);
    for (const pickup of ['p-bass', 'j-bass', 'bass-active-hb'] as const) {
      const b0Buf = synthesizeBassPluckBuffer(ctx, 23, { durationSec: 0.35, pickup });
      const b0Samples = b0Buf.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < b0Samples.length; i++) {
        const a = Math.abs(b0Samples[i]!);
        if (a > peak) peak = a;
      }
      expect(peak).toBeGreaterThan(0.15);
      expect(peak).toBeLessThanOrEqual(0.3);

      // Verify sustained tail preserves fundamental pitch without 85 Hz HPF collapse
      const slice = b0Samples.subarray(2400, 2400 + 6000);
      const detected = detectDecimatedGuitarPitch(slice, 48_000, 0.003, 20);
      expect(detected?.midiNote).toBe(23);
    }

    const e1Buf = synthesizeBassPluckBuffer(ctx, 28, { durationSec: 0.35, pickup: 'p-bass' });
    const e1Detected = detectDecimatedGuitarPitch(
      e1Buf.getChannelData(0).subarray(2400, 2400 + 5520),
      48_000,
      0.003,
      20,
    );
    expect(e1Detected?.midiNote).toBe(28);
  });

  it('layers 3 partials for sub-90 Hz bass reference tones, 2 for guitar, and disconnects all nodes on ended', () => {
    const runForFreq = (freqHz: number) => {
      const oscs: Array<{
        freq: number;
        onended: (() => void) | null;
        disconnect: ReturnType<typeof vi.fn>;
        stop: ReturnType<typeof vi.fn>;
      }> = [];
      const gains: Array<{ disconnect: ReturnType<typeof vi.fn> }> = [];
      const mockCtx = {
        currentTime: 1.0,
        destination: {},
        createGain: () => {
          const g = {
            gain: {
              setValueAtTime: vi.fn(),
              exponentialRampToValueAtTime: vi.fn(),
            },
            connect: vi.fn(),
            disconnect: vi.fn(),
          };
          gains.push(g);
          return g;
        },
        createOscillator: () => {
          const osc = {
            type: 'sine',
            freq: 0,
            frequency: {
              setValueAtTime: (val: number) => {
                osc.freq = val;
              },
            },
            onended: null as (() => void) | null,
            connect: vi.fn(),
            disconnect: vi.fn(),
            start: vi.fn(),
            stop: vi.fn(),
          };
          oscs.push(osc);
          return osc;
        },
      } as unknown as AudioContext;

      playTunerReferenceTone(mockCtx, freqHz, 0.02); // clamps to >= 0.08s
      return { oscs, gains };
    };

    const bass = runForFreq(41.2);
    expect(bass.oscs.map((o) => o.freq)).toEqual([41.2, 82.4, 123.60000000000001]);
    // Master + 3 partial gains
    expect(bass.gains.length).toBe(4);
    for (const o of bass.oscs) o.onended?.();
    for (const o of bass.oscs) expect(o.disconnect).toHaveBeenCalledTimes(1);
    for (const g of bass.gains) expect(g.disconnect).toHaveBeenCalledTimes(1);

    const guitar = runForFreq(110);
    expect(guitar.oscs.map((o) => o.freq)).toEqual([110, 220]);
    for (const o of guitar.oscs) o.onended?.();
    for (const g of guitar.gains) expect(g.disconnect).toHaveBeenCalledTimes(1);
  });
});
