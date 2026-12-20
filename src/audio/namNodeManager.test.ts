import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUNDLED_NAM_PROFILES } from '../domain/namBuiltins';
import { createDefaultNamConfig } from '../domain/pedalboard';
import { loadNamModelJson } from './namLibraryDb';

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

describe('NamNodeController', () => {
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
    vi.unstubAllGlobals();
    vi.mocked(loadNamModelJson).mockReset();
    vi.clearAllMocks();
  });

  it('keeps the selected amp when returning to it before another capture finishes loading', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const controller = new NamNodeController({
      audioWorklet: { addModule: async () => {} },
      createGain: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
    } as unknown as AudioContext);
    const first = createDefaultNamConfig();
    await controller.syncConfig({ ...first, activeProfileId: null }, true);
    const port = FakeWorkletNode.lastInstance!.port;
    const models: string[] = [];
    port.postMessage.mockImplementation(message => {
      if (message.type !== 'loadModel') return;
      models.push(message.modelJson);
      port.onmessage?.(new MessageEvent('message', {
        data: { type: 'modelLoaded', requestId: message.requestId, success: true },
      }));
    });
    const model = { json: 'first', meta: BUNDLED_NAM_PROFILES[0]! };
    vi.mocked(loadNamModelJson).mockResolvedValue(model);
    await controller.syncConfig(first, true);
    let finish!: () => void;
    vi.mocked(loadNamModelJson).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ ...model, json: 'second' });
    }));
    const pending = controller.syncConfig({ ...first, activeProfileId: 'second' }, true);
    await vi.waitFor(() => expect(finish).toBeDefined());
    await controller.syncConfig(first, true);
    finish();
    await pending;
    expect(models.at(-1)).toBe('first');
    controller.dispose();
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
