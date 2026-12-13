import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  computePitchRestorerLatencySec,
  createPitchPreservingNode,
  PITCH_PRESERVING_WORKLET_SOURCE,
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
