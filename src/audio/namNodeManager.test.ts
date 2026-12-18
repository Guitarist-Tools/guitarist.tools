import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./namWorklet.ts?worker&url', () => ({ default: 'blob:nam-worklet' }));
vi.mock('@opendaw/nam-wasm/nam.wasm?url', () => ({ default: 'blob:nam-wasm' }));
vi.mock('./namLibraryDb', () => ({
  loadNamModelJson: vi.fn(async () => null),
}));

import { NamNodeController } from './namNodeManager';

class FakeWorkletNode {
  public static lastInstance: FakeWorkletNode | null = null;
  public readonly port = {
    postMessage: vi.fn(),
    close: vi.fn(),
    onmessage: null as ((event: MessageEvent) => void) | null,
  };
  public readonly connect = vi.fn();
  public readonly disconnect = vi.fn();

  constructor() {
    FakeWorkletNode.lastInstance = this;
  }
}

describe('NamNodeController disposal', () => {
  const originalAudioWorkletNode = globalThis.AudioWorkletNode;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    FakeWorkletNode.lastInstance = null;
    (globalThis as unknown as { AudioWorkletNode: typeof FakeWorkletNode }).AudioWorkletNode =
      FakeWorkletNode;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    })) as unknown as typeof fetch;
  });

  afterEach(() => {
    (globalThis as unknown as { AudioWorkletNode: typeof AudioWorkletNode }).AudioWorkletNode =
      originalAudioWorkletNode;
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
  });

  it('posts dispose without synchronously closing the main-thread port', async () => {
    const fakeCtx = {
      audioWorklet: { addModule: vi.fn(async () => {}) },
      createGain: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    } as unknown as AudioContext;

    const controller = new NamNodeController(fakeCtx);
    await controller.syncConfig(
      {
        enabled: true,
        activeProfileId: null,
        activeProfileName: null,
        activeIrId: null,
        activeIrName: null,
        cabEnabled: true,
        inputDb: 0,
        outputDb: 0,
        normalize: true,
        gateThresholdDb: -80,
        eqEnabled: false,
        bass: 0,
        mid: 0,
        treble: 0,
      },
      true,
    );

    const workletNode = FakeWorkletNode.lastInstance;
    expect(workletNode).not.toBeNull();

    controller.dispose();

    expect(workletNode!.port.postMessage).toHaveBeenCalledWith({ type: 'dispose' });
    expect(workletNode!.port.onmessage).toBeNull();
    expect(workletNode!.port.close).not.toHaveBeenCalled();
    expect(workletNode!.disconnect).toHaveBeenCalledTimes(1);
  });
});
