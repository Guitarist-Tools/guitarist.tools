import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  computeEffectivePitchRatio,
  computePitchRestorerLatencySec,
  createPitchPreservingNode,
  PITCH_PRESERVING_WORKLET_SOURCE,
  semitonesToPitchMultiplier,
} from './pitchPreservingWorkletSource';

interface Processor {
  process(input: Float32Array[][], output: Float32Array[][], parameters: { pitchRatio: number[] }): boolean;
}

let PitchProcessor: new (options: AudioWorkletNodeOptions) => Processor;
const construct = vi.fn<(_ctx: AudioContext, _name: string, options: AudioWorkletNodeOptions) => void>();

// Run the real DSP in 128-frame render blocks without a browser, speakers or input device.
beforeAll(async () => {
  vi.stubGlobal('AudioWorkletProcessor', class { port = {}; });
  vi.stubGlobal('registerProcessor', (_name: string, type: typeof PitchProcessor) => { PitchProcessor = type; });
  vi.stubGlobal('AudioWorkletNode', class {
    constructor(ctx: AudioContext, name: string, options: AudioWorkletNodeOptions) {
      construct(ctx, name, options);
    }
  });
  const url = 'data:text/javascript,' + encodeURIComponent(PITCH_PRESERVING_WORKLET_SOURCE);
  await import(/* @vite-ignore */ url);
});

afterAll(() => vi.unstubAllGlobals());

describe('transcription pitch restoration', () => {
  it('uses the wider window for transcription only and registers once across rapid changes', async () => {
    const addModule = vi.fn(async () => {});
    const ctx = { sampleRate: 48_000, audioWorklet: { addModule } } as unknown as AudioContext;
    await Promise.all([createPitchPreservingNode(ctx, 0.25), createPitchPreservingNode(ctx, 0.25, 'transcription')]);
    expect(addModule).toHaveBeenCalledTimes(1);
    expect(construct.mock.calls.map(call => call[2].parameterData?.pitchRatio)).toEqual([2, 4]);
    expect(computePitchRestorerLatencySec(0.25, 48_000)).toBeCloseTo(1728 / 48_000);
    expect(computePitchRestorerLatencySec(0.25, 48_000, 'transcription')).toBeCloseTo(6784 / 48_000, 6);
    expect(computePitchRestorerLatencySec(1, 48_000, 'transcription')).toBe(0);
  });

  it.each([
    [0.25, 30.87, 48_000],
    [0.25, 82.41, 96_000],
    [0.37, 41.2, 44_100],
    [0.50, 110, 48_000],
    [0.93, 440, 48_000],
    [1.57, 110, 44_100],
    [2, 440, 48_000],
  ])('keeps pitch at %dx for a %d Hz tone at %d Hz', async (speed, frequency, sampleRate) => {
    const ctx = { sampleRate, audioWorklet: { addModule: async () => {} } } as unknown as AudioContext;
    await createPitchPreservingNode(ctx, speed, 'transcription');
    const options = construct.mock.lastCall![2];
    const processor = new PitchProcessor(options);
    const pitchRatio = [options.parameterData!.pitchRatio!];
    const output = new Float32Array(sampleRate);
    for (let i = 0; i < output.length; i += 128) {
      const frame = output.subarray(i, i + 128);
      const input = Float32Array.from(frame, (_, j) => Math.sin(2 * Math.PI * frequency * speed * (i+j) / sampleRate));
      processor.process([[input]], [[frame]], { pitchRatio });
    }

    // Ignore startup latency, then measure the period between rising zero crossings.
    const crossings = [];
    for (let i = Math.ceil(sampleRate / 4); i < output.length; i++) {
      if (output[i - 1]! <= 0 && output[i]! > 0) crossings.push(i);
    }
    const measured = sampleRate * (crossings.length - 1) / (crossings.at(-1)! - crossings[0]!);
    const cents = 1200 * Math.log2(measured / frequency);
    expect(Math.abs(cents)).toBeLessThan(5);
  });
});

describe('song pitch transposition DSP', () => {
  it.each([
    [1.0, -3, 220, 48_000],
    [1.0, -2, 110, 48_000],
    [1.0, -1, 440, 44_100],
    [1.0, 1, 220, 48_000],
    [1.0, 2, 164.81, 48_000],
    [1.0, 3, 440, 48_000],
    [0.75, -2, 220, 48_000],
    [0.5, 3, 220, 48_000],
    [1.25, -2, 220, 48_000],
    [1.0, -6, 220, 48_000],
    [1.0, 6, 220, 48_000],
  ])(
    'transposes cleanly at %dx speed and %d st for %d Hz (%d Hz sample rate)',
    async (speed, semitones, baseFreq, sampleRate) => {
      const ctx = { sampleRate, audioWorklet: { addModule: async () => {} } } as unknown as AudioContext;
      await createPitchPreservingNode(ctx, speed, 'song', semitones);
      const options = construct.mock.lastCall![2];
      const processor = new PitchProcessor(options);
      const pitchRatio = [options.parameterData!.pitchRatio!];
      const output = new Float32Array(sampleRate);

      for (let i = 0; i < output.length; i += 128) {
        const frame = output.subarray(i, i + 128);
        const input = Float32Array.from(
          frame,
          (_, j) => Math.sin((2 * Math.PI * baseFreq * speed * (i + j)) / sampleRate),
        );
        processor.process([[input]], [[frame]], { pitchRatio });
      }

      const crossings: number[] = [];
      for (let i = Math.ceil(sampleRate / 4); i < output.length; i += 1) {
        if (output[i - 1]! <= 0 && output[i]! > 0) crossings.push(i);
      }
      const measured = (sampleRate * (crossings.length - 1)) / (crossings.at(-1)! - crossings[0]!);
      const targetFreq = baseFreq * semitonesToPitchMultiplier(semitones);
      const cents = 1200 * Math.log2(measured / targetFreq);
      expect(Math.abs(cents)).toBeLessThan(6);
    },
  );

  it('runs bit-exact zero-latency bypass at 1.0x and 0 semitones', async () => {
    const ctx = { sampleRate: 48_000, audioWorklet: { addModule: async () => {} } } as unknown as AudioContext;
    await createPitchPreservingNode(ctx, 1.0, 'song', 0);
    const options = construct.mock.lastCall![2];
    const processor = new PitchProcessor(options);
    const input = Float32Array.from({ length: 128 }, (_, i) => Math.sin(i * 0.13));
    const output = new Float32Array(128);
    processor.process([[input]], [[output]], { pitchRatio: [1.0] });
    expect(Array.from(output)).toEqual(Array.from(input));
    expect(computePitchRestorerLatencySec(1.0, 48_000, 'song', 0)).toBe(0);
  });

  it('computes combined effective pitch ratio and positive latency for transposed playback', () => {
    expect(computeEffectivePitchRatio(1.0, 0)).toBe(1);
    expect(computeEffectivePitchRatio(1.0, 12)).toBeCloseTo(2, 6);
    expect(computeEffectivePitchRatio(1.0, -12)).toBeCloseTo(0.5, 6);
    expect(computeEffectivePitchRatio(0.5, 12)).toBeCloseTo(4, 6);
    expect(computeEffectivePitchRatio(1.25, -12)).toBeCloseTo(0.4, 6);
    expect(computePitchRestorerLatencySec(1.0, 48_000, 'song', -2)).toBeGreaterThan(0);
    expect(computePitchRestorerLatencySec(1.0, 48_000, 'song', 2)).toBeGreaterThan(0);
  });
});
