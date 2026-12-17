import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./audioContext', () => ({
  getSharedAudioContext: vi.fn(),
}));

import { getSharedAudioContext } from './audioContext';
import { RhythmInputEngine } from './rhythmInput';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeStream(deviceId: string) {
  const stop = vi.fn();
  const track = {
    stop,
    getSettings: () => ({ deviceId, channelCount: 2 }),
  };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, stop };
}

function createMockAudioContext(addModuleImpl: () => Promise<void>) {
  const sources: Array<{ disconnect: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn> }> = [];
  const ctx = {
    state: 'running',
    sampleRate: 48_000,
    baseLatency: 0.004,
    outputLatency: 0.004,
    destination: { id: 'dest' },
    resume: vi.fn().mockResolvedValue(undefined),
    audioWorklet: {
      addModule: vi.fn(addModuleImpl),
    },
    createMediaStreamSource: vi.fn(() => {
      const node = {
        channelCount: 2,
        channelInterpretation: 'speakers',
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      sources.push(node);
      return node;
    }),
    createGain: vi.fn(() => ({
      gain: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createChannelSplitter: vi.fn(() => ({
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createAnalyser: vi.fn(() => ({
      fftSize: 1024,
      getFloatTimeDomainData: vi.fn(),
      disconnect: vi.fn(),
    })),
  };
  return { ctx: ctx as unknown as AudioContext, sources };
}

describe('RhythmInputEngine epoch isolation (AUD-MEM-004)', () => {
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-worklet');
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'AudioWorkletNode',
      class FakeAudioWorkletNode {
        public connect = vi.fn();
        public disconnect = vi.fn();
        public port = {
          postMessage: vi.fn(),
          onmessage: null,
          close: vi.fn(),
        };
      },
    );
  });

  afterEach(() => {
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('does not teardown the second connection when an older epoch resolves enumerateDevices()', async () => {
    const first = createFakeStream('dev-1');
    const second = createFakeStream('dev-2');
    const enum1Entered = createDeferred<void>();
    const enum1Deferred = createDeferred<MediaDeviceInfo[]>();

    const { ctx } = createMockAudioContext(async () => undefined);
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);

    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(first.stream)
      .mockResolvedValueOnce(second.stream);
    const enumerateDevices = vi
      .fn()
      .mockImplementationOnce(() => {
        enum1Entered.resolve();
        return enum1Deferred.promise;
      })
      .mockResolvedValueOnce([] as MediaDeviceInfo[]);

    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia, enumerateDevices },
    });

    const engine = new RhythmInputEngine();
    const connect1 = engine.connect('dev-1');
    await enum1Entered.promise;

    engine.disconnect();
    const connect2 = engine.connect('dev-2');
    await connect2;

    expect(engine.getSnapshot().status).toBe('connected');
    expect(engine.getSnapshot().selectedDeviceId).toBe('dev-2');
    expect(second.stop).not.toHaveBeenCalled();

    // Now the stale epoch's enumerateDevices() resolves — must only stop first.stream, never second.stream
    enum1Deferred.resolve([] as MediaDeviceInfo[]);
    await connect1;

    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(second.stop).not.toHaveBeenCalled();
    expect(engine.getSnapshot().status).toBe('connected');
    expect(engine.getSnapshot().selectedDeviceId).toBe('dev-2');

    engine.disconnect();
    expect(second.stop).toHaveBeenCalledTimes(1);
  });

  it('does not teardown the second connection when an older epoch resolves audioWorklet.addModule()', async () => {
    const first = createFakeStream('dev-1');
    const second = createFakeStream('dev-2');
    const addModule1Entered = createDeferred<void>();
    const addModule1Deferred = createDeferred<void>();

    let addModuleCall = 0;
    const mockCtx1 = createMockAudioContext(() => {
      addModuleCall += 1;
      if (addModuleCall === 1) {
        addModule1Entered.resolve();
        return addModule1Deferred.promise;
      }
      return Promise.resolve();
    });
    const mockCtx2 = createMockAudioContext(() => Promise.resolve());
    vi.mocked(getSharedAudioContext)
      .mockReturnValueOnce(mockCtx1.ctx)
      .mockReturnValueOnce(mockCtx2.ctx);

    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(first.stream)
      .mockResolvedValueOnce(second.stream);
    const enumerateDevices = vi.fn().mockResolvedValue([] as MediaDeviceInfo[]);

    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia, enumerateDevices },
    });

    const engine = new RhythmInputEngine();
    const connect1 = engine.connect('dev-1');
    await addModule1Entered.promise;

    engine.disconnect();
    const connect2 = engine.connect('dev-2');
    await connect2;

    expect(engine.getSnapshot().status).toBe('connected');
    expect(second.stop).not.toHaveBeenCalled();

    // Stale addModule() resolves after second connection is active
    addModule1Deferred.resolve();
    await connect1;

    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(mockCtx1.sources[0]?.disconnect).toHaveBeenCalledTimes(1);
    expect(second.stop).not.toHaveBeenCalled();
    expect(engine.getSnapshot().status).toBe('connected');
    expect(engine.getSnapshot().selectedDeviceId).toBe('dev-2');

    engine.disconnect();
    expect(second.stop).toHaveBeenCalledTimes(1);
  });

  it('stops a stale upgradedStream without affecting a newer active connection', async () => {
    const initial = createFakeStream('built-in-mic');
    const upgraded = createFakeStream('scarlett-usb');
    const newer = createFakeStream('fractal-am4');
    const upgradeEntered = createDeferred<void>();
    const upgradeDeferred = createDeferred<MediaStream>();

    const { ctx } = createMockAudioContext(async () => undefined);
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);

    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(initial.stream)
      .mockImplementationOnce(() => {
        upgradeEntered.resolve();
        return upgradeDeferred.promise;
      })
      .mockResolvedValueOnce(newer.stream);
    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'audioinput', deviceId: 'built-in-mic', label: 'MacBook Pro Microphone' },
      { kind: 'audioinput', deviceId: 'scarlett-usb', label: 'Scarlett 2i2 USB' },
    ] as MediaDeviceInfo[]);

    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia, enumerateDevices },
    });

    const engine = new RhythmInputEngine();
    const connect1 = engine.connect('');
    await upgradeEntered.promise;

    engine.disconnect();
    const connect2 = engine.connect('fractal-am4');
    await connect2;

    upgradeDeferred.resolve(upgraded.stream);
    await connect1;

    expect(initial.stop).toHaveBeenCalledTimes(1);
    expect(upgraded.stop).toHaveBeenCalledTimes(1);
    expect(newer.stop).not.toHaveBeenCalled();
    expect(engine.getSnapshot().selectedDeviceId).toBe('fractal-am4');

    engine.disconnect();
    expect(newer.stop).toHaveBeenCalledTimes(1);
  });

  it('ignores stale-epoch promise rejections without overwriting a newer active connection', async () => {
    const first = createFakeStream('dev-1');
    const second = createFakeStream('dev-2');
    const enum1Entered = createDeferred<void>();
    const enum1Deferred = createDeferred<MediaDeviceInfo[]>();

    const { ctx } = createMockAudioContext(async () => undefined);
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);

    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(first.stream)
      .mockResolvedValueOnce(second.stream);
    const enumerateDevices = vi
      .fn()
      .mockImplementationOnce(() => {
        enum1Entered.resolve();
        return enum1Deferred.promise;
      })
      .mockResolvedValueOnce([] as MediaDeviceInfo[]);

    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia, enumerateDevices },
    });

    const engine = new RhythmInputEngine();
    const connect1 = engine.connect('dev-1');
    await enum1Entered.promise;

    engine.disconnect();
    await engine.connect('dev-2');
    expect(engine.getSnapshot().status).toBe('connected');

    enum1Deferred.reject(new Error('Permission dismissed after cancel'));
    await connect1;

    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(second.stop).not.toHaveBeenCalled();
    expect(engine.getSnapshot().status).toBe('connected');
    expect(engine.getSnapshot().error).toBeNull();

    engine.disconnect();
    expect(second.stop).toHaveBeenCalledTimes(1);
  });

  it('disposes partially constructed AudioWorkletNode if wiring throws in attachWorklet', async () => {
    const first = createFakeStream('dev-1');
    const createdNodes: Array<{
      disconnect: ReturnType<typeof vi.fn>;
      port: { postMessage: ReturnType<typeof vi.fn>; onmessage: unknown; close: ReturnType<typeof vi.fn> };
    }> = [];
    vi.stubGlobal(
      'AudioWorkletNode',
      class ThrowingWiringNode {
        public connect = vi.fn();
        public disconnect = vi.fn();
        public port = {
          postMessage: vi.fn(),
          onmessage: null as unknown,
          close: vi.fn(),
        };
        constructor() {
          createdNodes.push(this);
        }
      },
    );

    const { ctx } = createMockAudioContext(async () => undefined);
    (ctx.createMediaStreamSource as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      channelCount: 2,
      channelInterpretation: 'speakers',
      connect: vi.fn((target?: unknown) => {
        // Throw only when connecting source -> AudioWorkletNode, succeed on fallback splitter
        if (target === createdNodes[0]) {
          throw new Error('worklet node connection failed');
        }
      }),
      disconnect: vi.fn(),
    });
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValueOnce(first.stream),
        enumerateDevices: vi.fn().mockResolvedValue([] as MediaDeviceInfo[]),
      },
    });
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: vi.fn() },
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
    });

    const engine = new RhythmInputEngine();
    await engine.connect('dev-1');

    expect(createdNodes).toHaveLength(1);
    expect(createdNodes[0]!.port.postMessage).toHaveBeenCalledWith({ type: 'dispose' });
    expect(createdNodes[0]!.port.onmessage).toBeNull();
    expect(createdNodes[0]!.port.close).toHaveBeenCalledTimes(1);
    expect(createdNodes[0]!.disconnect).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().engineMode).toBe('analyser');

    engine.disconnect();
  });
});

describe('RhythmInputEngine device switching & persisted preference clamping (AUD-007)', () => {
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-worklet');
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'AudioWorkletNode',
      class FakeAudioWorkletNode {
        public connect = vi.fn();
        public disconnect = vi.fn();
        public port = {
          postMessage: vi.fn(),
          onmessage: null,
          close: vi.fn(),
        };
      },
    );
  });

  afterEach(() => {
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('reconnects via selectDevice when currently in error state', async () => {
    // Arrange
    const recovered = createFakeStream('usb-rig');
    const { ctx } = createMockAudioContext(async () => undefined);
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('Device lost'), { name: 'NotFoundError' }))
      .mockResolvedValueOnce(recovered.stream);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([] as MediaDeviceInfo[]),
      },
    });
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: vi.fn() },
    });

    const engine = new RhythmInputEngine();
    await engine.connect('missing-dev');
    expect(engine.getSnapshot().status).toBe('error');

    // Act
    engine.selectDevice('usb-rig');
    await vi.waitFor(() => {
      expect(engine.getSnapshot().status).toBe('connected');
    });

    // Assert
    expect(engine.getSnapshot().selectedDeviceId).toBe('usb-rig');
    expect(engine.getSnapshot().error).toBeNull();
    engine.disconnect();
    expect(recovered.stop).toHaveBeenCalledTimes(1);
  });

  it('supersedes an in-flight connect when selectDevice or connect is called during connecting without leaking tracks', async () => {
    // Arrange
    const first = createFakeStream('slow-mic');
    const second = createFakeStream('fast-di');
    const slowGumEntered = createDeferred<void>();
    const slowGumDeferred = createDeferred<MediaStream>();

    const { ctx } = createMockAudioContext(async () => undefined);
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);
    const getUserMedia = vi
      .fn()
      .mockImplementationOnce(() => {
        slowGumEntered.resolve();
        return slowGumDeferred.promise;
      })
      .mockResolvedValueOnce(second.stream);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([] as MediaDeviceInfo[]),
      },
    });
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: vi.fn() },
    });

    const engine = new RhythmInputEngine();
    const firstConnect = engine.connect('slow-mic');
    await slowGumEntered.promise;
    expect(engine.getSnapshot().status).toBe('connecting');

    // Act — switch device while first connect() is still pending
    engine.selectDevice('fast-di');
    await vi.waitFor(() => {
      expect(engine.getSnapshot().status).toBe('connected');
    });

    slowGumDeferred.resolve(first.stream);
    await firstConnect;

    // Assert — superseded stream was stopped immediately and active stream remains intact
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(second.stop).not.toHaveBeenCalled();
    expect(engine.getSnapshot().selectedDeviceId).toBe('fast-di');

    engine.disconnect();
    expect(second.stop).toHaveBeenCalledTimes(1);
  });

  it('clamps out-of-range and falls back on corrupted persisted threshold and latency values on load', () => {
    // Arrange — out-of-range high/low values
    const storageValues = new Map<string, string>([
      ['gt_rhythm_threshold', '99.5'],
      ['gt_rhythm_latency_ms', '-500'],
      ['gt_rhythm_channel_mode', 'ch3'],
    ]);
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storageValues.get(key) ?? null,
        setItem: vi.fn((k: string, v: string) => storageValues.set(k, v)),
      },
    });

    // Act
    const clampedEngine = new RhythmInputEngine();

    // Assert
    expect(clampedEngine.getSnapshot().threshold).toBe(0.25);
    expect(clampedEngine.getSnapshot().latencyMs).toBe(-80);
    expect(clampedEngine.getSnapshot().channelMode).toBe('ch3');

    // Arrange — negative threshold, excessive latency, and NaN/empty corruption
    storageValues.set('gt_rhythm_threshold', '-0.5');
    storageValues.set('gt_rhythm_latency_ms', '420.6');
    const lowHighEngine = new RhythmInputEngine();
    expect(lowHighEngine.getSnapshot().threshold).toBe(0.01);
    expect(lowHighEngine.getSnapshot().latencyMs).toBe(180);

    storageValues.set('gt_rhythm_threshold', '');
    storageValues.set('gt_rhythm_latency_ms', 'not-a-number');
    storageValues.set('gt_rhythm_channel_mode', 'invalid-mode');
    const corruptedEngine = new RhythmInputEngine();
    expect(corruptedEngine.getSnapshot().threshold).toBe(0.045);
    expect(corruptedEngine.getSnapshot().latencyMs).toBe(25);
    expect(corruptedEngine.getSnapshot().channelMode).toBe('auto');

    // Non-finite inputs to setters keep existing valid clamped values
    corruptedEngine.setThreshold(Number.NaN);
    corruptedEngine.setLatencyMs(Number.POSITIVE_INFINITY);
    expect(corruptedEngine.getSnapshot().threshold).toBe(0.045);
    expect(corruptedEngine.getSnapshot().latencyMs).toBe(25);
  });
});
