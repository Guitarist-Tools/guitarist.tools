import { afterEach, describe, expect, it, vi } from 'vitest';

const workletState = vi.hoisted(() => {
  class FakeAudioWorkletProcessor {
    public readonly port = {
      postMessage: vi.fn(),
      close: vi.fn(),
      onmessage: null as ((event: MessageEvent) => void) | null,
    };
  }

  let nextId = 1;
  const loadedModels = new Set<number>();
  const fakeNamModule = {
    setSampleRate: vi.fn(),
    setMaxBufferSize: vi.fn(),
    createInstance: vi.fn(() => nextId++),
    loadModel: vi.fn((id: number) => {
      loadedModels.add(id);
      return true;
    }),
    unloadModel: vi.fn((id: number) => {
      loadedModels.delete(id);
    }),
    hasModel: vi.fn((id: number) => loadedModels.has(id)),
    hasModelLoudness: vi.fn(() => false),
    getModelLoudness: vi.fn(() => -18),
    process: vi.fn((_id: number, input: Float32Array, output: Float32Array) => {
      output.set(input);
    }),
    reset: vi.fn(),
    destroyInstance: vi.fn(),
    dispose: vi.fn(),
  };

  (globalThis as Record<string, unknown>).sampleRate = 48_000;
  (globalThis as Record<string, unknown>).AudioWorkletProcessor = FakeAudioWorkletProcessor;
  (globalThis as Record<string, unknown>).registerProcessor = vi.fn();

  return { loadedModels, fakeNamModule };
});

vi.mock('@opendaw/nam-wasm', () => ({
  createNamModule: vi.fn(async () => ({})),
  NamWasmModule: {
    fromModule: vi.fn(() => workletState.fakeNamModule),
  },
}));

import { NamAudioWorkletProcessor } from './namWorklet';

async function createInitializedProcessor(): Promise<NamAudioWorkletProcessor> {
  const processor = new NamAudioWorkletProcessor();
  await vi.waitFor(() => {
    expect(processor.port.postMessage).toHaveBeenCalledWith({
      type: 'ready',
      sampleRate: 48_000,
    });
  });
  return processor;
}

describe('NamAudioWorkletProcessor stereo fade symmetry (AUD-008)', () => {
  afterEach(() => {
    workletState.loadedModels.clear();
    vi.clearAllMocks();
  });

  it('applies identical Left/Right fade-in ramps across render quanta after model load', async () => {
    // Arrange
    const processor = await createInitializedProcessor();
    const port = processor.port as unknown as {
      onmessage: ((ev: MessageEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
    };
    port.onmessage?.({
      data: { type: 'loadModel', modelJson: '{}', requestId: 1 },
    } as MessageEvent);
    port.onmessage?.({
      data: {
        type: 'setParams',
        inputDb: 0,
        outputDb: 0,
        normalize: false,
        gateThresholdDb: -80,
        enabled: true,
        stereoMode: true,
      },
    } as MessageEvent);

    const monoBlock = new Float32Array(128).fill(0.5);

    // Act & Assert — process 6 consecutive stereo blocks spanning the entire 14ms (672-sample) fade-in
    for (let block = 0; block < 6; block += 1) {
      const outL = new Float32Array(128);
      const outR = new Float32Array(128);
      processor.process([[monoBlock, new Float32Array(monoBlock)]], [[outL, outR]]);

      for (let i = 0; i < 128; i += 1) {
        expect(outR[i]).toBeCloseTo(outL[i]!, 7);
      }
      if (block === 0) {
        expect(outL[0]).toBe(0);
        expect(outL[127]).toBeGreaterThan(outL[1]!);
        expect(outL[127]).toBeLessThan(0.5);
      }
    }
  });

  it('applies identical Left/Right fade-in ramps when re-enabling NAM in stereo mode', async () => {
    // Arrange
    const processor = await createInitializedProcessor();
    const port = processor.port as unknown as {
      onmessage: ((ev: MessageEvent) => void) | null;
    };
    port.onmessage?.({
      data: { type: 'loadModel', modelJson: '{}', requestId: 1 },
    } as MessageEvent);

    // Drain initial model-load fade-in
    const silent = new Float32Array(128);
    for (let b = 0; b < 6; b += 1) {
      processor.process([[silent, silent]], [[new Float32Array(128), new Float32Array(128)]]);
    }

    // Bypass then re-enable to trigger bypass crossfade
    port.onmessage?.({
      data: {
        type: 'setParams',
        inputDb: 0,
        outputDb: 0,
        normalize: false,
        gateThresholdDb: -80,
        enabled: false,
        stereoMode: true,
      },
    } as MessageEvent);
    port.onmessage?.({
      data: {
        type: 'setParams',
        inputDb: 0,
        outputDb: 0,
        normalize: false,
        gateThresholdDb: -80,
        enabled: true,
        stereoMode: true,
      },
    } as MessageEvent);

    const input = new Float32Array(128);
    for (let i = 0; i < 128; i += 1) {
      input[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / 48_000);
    }
    const outL = new Float32Array(128);
    const outR = new Float32Array(128);

    // Act
    processor.process([[input, new Float32Array(input)]], [[outL, outR]]);

    // Assert
    for (let i = 0; i < 128; i += 1) {
      expect(outR[i]).toBeCloseTo(outL[i]!, 7);
    }
    expect(outL[0]).toBe(0);
    expect(Math.abs(outL[64]!)).toBeGreaterThan(0);
  });

  it('closes its port and stops processing on dispose', async () => {
    const processor = await createInitializedProcessor();
    const port = processor.port as unknown as {
      onmessage: ((ev: MessageEvent) => void) | null;
      close: ReturnType<typeof vi.fn>;
    };

    port.onmessage?.({ data: { type: 'dispose' } } as MessageEvent);

    expect(port.close).toHaveBeenCalledTimes(1);
    expect(port.onmessage).toBeNull();
    expect(workletState.fakeNamModule.dispose).toHaveBeenCalledTimes(1);
    expect(processor.process([[new Float32Array(128)]], [[new Float32Array(128)]])).toBe(false);
  });
});
