import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./audioContext', () => ({
  getSharedAudioContext: vi.fn(),
}));

import { getSharedAudioContext } from './audioContext';
import { TunerEngine } from './tunerEngine';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeStream(deviceId: string, label = `Device ${deviceId}`) {
  const stop = vi.fn();
  const track = {
    stop,
    label,
    getSettings: () => ({ deviceId, channelCount: 2 }),
  };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, stop };
}

function createMockAudioContext(resumeImpl: () => Promise<void> = async () => undefined, state: AudioContextState = 'running') {
  const sources: Array<{ disconnect: ReturnType<typeof vi.fn> }> = [];
  const ctx = {
    state,
    sampleRate: 48_000,
    resume: vi.fn(resumeImpl),
    createMediaStreamSource: vi.fn(() => {
      const node = {
        channelCount: 2,
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      sources.push(node);
      return node;
    }),
    createChannelSplitter: vi.fn(() => ({
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'discrete',
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createAnalyser: vi.fn(() => ({
      fftSize: 4096,
      getFloatTimeDomainData: vi.fn(),
      getByteFrequencyData: vi.fn(),
      disconnect: vi.fn(),
    })),
  };
  return { ctx: ctx as unknown as AudioContext, sources };
}

describe('TunerEngine device switching, epoch isolation & prefs validation (AUD-007)', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      hidden: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('reconnects via selectDevice when in error state and persists the selected device', async () => {
    // Arrange
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: vi.fn((k: string, v: string) => storage.set(k, v)),
        removeItem: vi.fn((k: string) => storage.delete(k)),
      },
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
    });
    const recovered = createFakeStream('scarlett-di', 'Focusrite Scarlett');
    const { ctx } = createMockAudioContext();
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('No mic'), { name: 'NotFoundError' }))
      .mockResolvedValueOnce(recovered.stream);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'scarlett-di', label: 'Focusrite Scarlett' },
        ] as MediaDeviceInfo[]),
      },
    });

    const engine = new TunerEngine();
    await engine.connect('missing-mic');
    expect(engine.getSnapshot().status).toBe('error');

    // Act
    engine.selectDevice('scarlett-di');
    await vi.waitFor(() => {
      expect(engine.getSnapshot().status).toBe('connected');
    });

    // Assert
    expect(engine.getSnapshot().selectedDeviceId).toBe('scarlett-di');
    expect(engine.getSnapshot().activeDeviceLabel).toBe('Focusrite Scarlett');
    expect(storage.get('gt_tuner_device_id')).toBe('scarlett-di');

    engine.disconnect();
    expect(recovered.stop).toHaveBeenCalledTimes(1);
  });

  it('supersedes an in-flight connect when selectDevice or connect is called during connecting without leaking tracks', async () => {
    // Arrange
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
    });
    const slowStream = createFakeStream('slow-dev');
    const fastStream = createFakeStream('fast-dev', 'Fractal AM4');
    const slowGumEntered = createDeferred<void>();
    const slowGumDeferred = createDeferred<MediaStream>();

    const { ctx } = createMockAudioContext();
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);
    const getUserMedia = vi
      .fn()
      .mockImplementationOnce(() => {
        slowGumEntered.resolve();
        return slowGumDeferred.promise;
      })
      .mockResolvedValueOnce(fastStream.stream);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'fast-dev', label: 'Fractal AM4' },
        ] as MediaDeviceInfo[]),
      },
    });

    const engine = new TunerEngine();
    const firstConnect = engine.connect('slow-dev');
    await slowGumEntered.promise;
    expect(engine.getSnapshot().status).toBe('connecting');

    // Act — switch device while first connect() is still in-flight
    engine.selectDevice('fast-dev');
    await vi.waitFor(() => {
      expect(engine.getSnapshot().status).toBe('connected');
    });

    slowGumDeferred.resolve(slowStream.stream);
    await firstConnect;

    // Assert
    expect(slowStream.stop).toHaveBeenCalledTimes(1);
    expect(fastStream.stop).not.toHaveBeenCalled();
    expect(engine.getSnapshot().selectedDeviceId).toBe('fast-dev');
    expect(engine.getSnapshot().activeDeviceLabel).toBe('Fractal AM4');

    engine.disconnect();
    expect(fastStream.stop).toHaveBeenCalledTimes(1);
  });

  it('cancels a suspended AudioContext.resume() connect cleanly when superseded by a newer connect()', async () => {
    // Arrange
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
    });
    const resume1Entered = createDeferred<void>();
    const resume1Deferred = createDeferred<void>();
    const fastStream = createFakeStream('dev-2');

    let resumeCalls = 0;
    const { ctx } = createMockAudioContext(() => {
      resumeCalls += 1;
      if (resumeCalls === 1) {
        resume1Entered.resolve();
        return resume1Deferred.promise;
      }
      return Promise.resolve();
    }, 'suspended');
    vi.mocked(getSharedAudioContext).mockReturnValue(ctx);
    const getUserMedia = vi.fn().mockResolvedValueOnce(fastStream.stream);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([] as MediaDeviceInfo[]),
      },
    });

    const engine = new TunerEngine();
    const firstConnect = engine.connect('dev-1');
    await resume1Entered.promise;
    expect(engine.getSnapshot().status).toBe('connecting');

    // Act — direct second connect supersedes while ctx.resume() is pending
    const secondConnect = engine.connect('dev-2');
    await secondConnect;
    resume1Deferred.resolve();
    await firstConnect;

    // Assert — getUserMedia was called only once (for dev-2)
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot().status).toBe('connected');
    expect(engine.getSnapshot().selectedDeviceId).toBe('dev-2');

    engine.disconnect();
    expect(fastStream.stop).toHaveBeenCalledTimes(1);
  });

  it('sanitizes corrupted persisted channelMode and whitespace deviceId on load', () => {
    // Arrange
    const storage = new Map<string, string>([
      ['gt_tuner_channel_mode', 'bogus-mode'],
      ['gt_tuner_device_id', '   '],
    ]);
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: vi.fn(),
        removeItem: vi.fn(),
      },
    });

    // Act
    const engine = new TunerEngine();

    // Assert
    expect(engine.getSnapshot().channelMode).toBe('auto');
    expect(engine.getSnapshot().selectedDeviceId).toBe('');
  });
});
