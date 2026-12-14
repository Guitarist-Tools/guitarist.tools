import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordingSink } from './desktopRecordingBridge';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const hookState = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function unmountHook() {
  for (const eff of hookState.effects) {
    eff.cleanup?.();
  }
  hookState.slots = [];
  hookState.index = 0;
  hookState.effects = [];
  hookState.effectIndex = 0;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useRef: <T,>(init: T) => {
      const idx = hookState.index++;
      if (!(idx in hookState.slots)) {
        hookState.slots[idx] = { current: init };
      }
      return hookState.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = hookState.index++;
      if (!(idx in hookState.slots)) {
        hookState.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookState.slots[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        hookState.slots[idx] = resolved;
      };
      return [hookState.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = hookState.index++;
      const prev = hookState.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        hookState.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = hookState.index++;
      const prev = hookState.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        hookState.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookState.effectIndex++;
      const existing = hookState.effects[idx];
      if (!existing) {
        hookState.effects[idx] = { deps, fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
  };
});

const mocks = vi.hoisted(() => ({
  isTauri: true,
  openRecordingSink: vi.fn(),
  setNativePlayAlongStreaming: vi.fn(),
  setNativePlayAlongChannelMode: vi.fn(),
  startNativePlayAlongCapture: vi.fn(),
  stopNativePlayAlongCapture: vi.fn(),
  listNativeAudioInputDevices: vi.fn(),
  triggerMetronomeClick: vi.fn(),
  graphInstances: [] as FakeGraph[],
  prepareRecordingStreamImpl: null as (() => Promise<MediaStream>) | null,
  waitForNativeBridgePrimedImpl: null as ((timeoutMs?: number) => Promise<boolean>) | null,
  startWavCaptureImpl: null as
    | ((onChunk: (bytes: Uint8Array) => void, onReady?: () => Promise<void>) => Promise<void>)
    | null,
}));

interface FakeGraph {
  detectedChannels: number;
  hasGuitarStream: boolean;
  enableNativeInput: ReturnType<typeof vi.fn>;
  attachGuitarStream: ReturnType<typeof vi.fn>;
  setChannelMode: ReturnType<typeof vi.fn>;
  setGuitarGain: ReturnType<typeof vi.fn>;
  setBackingGain: ReturnType<typeof vi.fn>;
  setMonitorGuitar: ReturnType<typeof vi.fn>;
  setSyncCompensationMs: ReturnType<typeof vi.fn>;
  prepareRecordingStreamAsync: ReturnType<typeof vi.fn>;
  waitForNativeBridgePrimed: ReturnType<typeof vi.fn>;
  startWavCaptureAsync: ReturnType<typeof vi.fn>;
  flushAndStopWavCapture: ReturnType<typeof vi.fn>;
  releaseRecordingBranch: ReturnType<typeof vi.fn>;
  readRecordedPathGuitarPeakLevel: ReturnType<typeof vi.fn>;
  readLoudnessSnapshot: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

vi.mock('../audio/clickSynth', () => ({
  triggerMetronomeClick: mocks.triggerMetronomeClick,
}));

vi.mock('../audio/nativeLiveRig', () => ({
  getSharedNativeLiveRig: () => ({
    getSnapshot: () => ({ status: 'idle', awaitingHeadphones: false, rig: null }),
    subscribe: () => () => undefined,
  }),
}));

vi.mock('../audio/nativeRhythmBridge', () => ({
  isTauriRuntime: () => mocks.isTauri,
}));

vi.mock('./desktopRecordingBridge', () => ({
  formatRecordingError: (err: unknown, fallback: string) =>
    err instanceof Error ? err.message : fallback,
  getDesktopMoviesDir: vi.fn(async () => '/Users/test/Movies'),
  getDesktopMusicDir: vi.fn(async () => '/Users/test/Music'),
  openRecordingSink: mocks.openRecordingSink,
  revealSavedVideo: vi.fn(async () => undefined),
}));

vi.mock('./nativeRecordingAudioBridge', () => ({
  NATIVE_PCM_BATCH_SEC: 0.01,
  NATIVE_WORKLET_TARGET_SEC: 0.025,
  listNativeAudioInputDevices: mocks.listNativeAudioInputDevices,
  setNativePlayAlongChannelMode: mocks.setNativePlayAlongChannelMode,
  setNativePlayAlongStreaming: mocks.setNativePlayAlongStreaming,
  startNativePlayAlongCapture: mocks.startNativePlayAlongCapture,
  stopNativePlayAlongCapture: mocks.stopNativePlayAlongCapture,
}));

vi.mock('./recordingAudioGraph', () => ({
  PlayAlongAudioGraph: class MockPlayAlongAudioGraph implements FakeGraph {
    detectedChannels = 2;
    hasGuitarStream = false;
    enableNativeInput = vi.fn(() => {
      this.hasGuitarStream = true;
    });
    attachGuitarStream = vi.fn(() => {
      this.hasGuitarStream = true;
    });
    setChannelMode = vi.fn();
    setGuitarGain = vi.fn();
    setBackingGain = vi.fn();
    setMonitorGuitar = vi.fn();
    setSyncCompensationMs = vi.fn();
    prepareRecordingStreamAsync = vi.fn(async () => {
      if (mocks.prepareRecordingStreamImpl) {
        return mocks.prepareRecordingStreamImpl();
      }
      return { getAudioTracks: () => [{ kind: 'audio', stop: vi.fn() }] } as unknown as MediaStream;
    });
    waitForNativeBridgePrimed = vi.fn(async (timeoutMs?: number) => {
      if (mocks.waitForNativeBridgePrimedImpl) {
        return mocks.waitForNativeBridgePrimedImpl(timeoutMs);
      }
      return true;
    });
    startWavCaptureAsync = vi.fn(
      async (onChunk: (bytes: Uint8Array) => void, onReady?: () => Promise<void>) => {
        if (mocks.startWavCaptureImpl) {
          return mocks.startWavCaptureImpl(onChunk, onReady);
        }
        await onReady?.();
      },
    );
    flushAndStopWavCapture = vi.fn(async () => undefined);
    releaseRecordingBranch = vi.fn();
    readRecordedPathGuitarPeakLevel = vi.fn(() => 0);
    readLoudnessSnapshot = vi.fn(() => ({
      guitarPeak: 0,
      guitarRms: 0,
      rawGuitarPeak: 0,
      rawGuitarRms: 0,
      backingPeak: 0,
      backingRms: 0,
      rawBackingRms: 0,
    }));
    dispose = vi.fn();

    constructor() {
      mocks.graphInstances.push(this);
    }
  },
}));

import { usePlayAlongRecorder, type PlayAlongRecorderOptions } from './usePlayAlongRecorder';

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(ticks = 8): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

interface FakeMediaRecorderInstance {
  state: 'inactive' | 'recording';
  ondataavailable: ((ev: BlobEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onstop: (() => void) | null;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

describe('usePlayAlongRecorder async lifecycle races (AUD-049)', () => {
  let activeIntervals: Map<number, () => void>;
  let nextIntervalId: number;
  let rafQueue: Array<() => void>;
  let recorderInstances: FakeMediaRecorderInstance[];
  let createdClickGains: Array<{ gain: { value: number }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }>;
  let fakeCtx: {
    state: AudioContextState;
    currentTime: number;
    sampleRate: number;
    baseLatency: number;
    outputLatency: number;
    destination: object;
    resume: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    createGain: ReturnType<typeof vi.fn>;
  };

  function createFakeSink() {
    const events: string[] = [];
    const sink: RecordingSink & { events: string[] } = {
      isDesktopMoviesSink: true,
      events,
      appendChunk: vi.fn(async () => {
        events.push('appendChunk');
      }),
      finish: vi.fn(async () => {
        events.push('finish');
        return {
          path: '/Users/test/Movies/take.webm',
          fileName: 'take.webm',
          bytesWritten: 128,
          savedToMovies: true,
        };
      }),
      cancel: vi.fn(async () => {
        events.push('cancel');
      }),
    };
    return sink;
  }

  function RenderRecorder(options: PlayAlongRecorderOptions) {
    hookState.index = 0;
    hookState.effectIndex = 0;
    const ctrl = usePlayAlongRecorder(options);
    for (const eff of hookState.effects) {
      if (eff.cleanup === undefined) {
        const cleanup = eff.fn();
        eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
      }
    }
    return ctrl;
  }

  async function flushRafs() {
    while (rafQueue.length > 0) {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const cb of batch) cb();
      await flushMicrotasks();
    }
  }

  async function mountReadyRecorder(overrides: Partial<PlayAlongRecorderOptions> = {}) {
    const baseOptions: PlayAlongRecorderOptions = {
      isEnabled: true,
      songTitle: 'Test Song',
      hasBackingTrack: true,
      ensureAudioOutputBus: () => ({
        ctx: fakeCtx as unknown as AudioContext,
        mixOutputBus: { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 } } as unknown as GainNode,
      }),
      isTrackPlaying: false,
      onStartTrackPlayback: vi.fn(),
      onStopTrackPlayback: vi.fn(),
      ...overrides,
    };

    RenderRecorder(baseOptions);
    await flushRafs();
    RenderRecorder(baseOptions);
    await flushRafs();
    const ctrl = RenderRecorder(baseOptions);
    expect(ctrl.status).toBe('ready');
    expect(ctrl.isAudioInputArmed).toBe(true);
    return { ctrl, baseOptions };
  }

  beforeEach(() => {
    mocks.isTauri = true;
    mocks.graphInstances.length = 0;
    mocks.prepareRecordingStreamImpl = null;
    mocks.waitForNativeBridgePrimedImpl = null;
    mocks.startWavCaptureImpl = null;
    mocks.openRecordingSink.mockReset();
    mocks.setNativePlayAlongStreaming.mockReset().mockResolvedValue(undefined);
    mocks.setNativePlayAlongChannelMode.mockReset().mockResolvedValue(undefined);
    mocks.stopNativePlayAlongCapture.mockReset().mockResolvedValue(undefined);
    mocks.triggerMetronomeClick.mockReset();
    mocks.listNativeAudioInputDevices.mockReset().mockResolvedValue({
      devices: [{ deviceId: 'AudioBox USB', label: 'AudioBox USB' }],
      recommendedDeviceId: 'AudioBox USB',
    });
    mocks.startNativePlayAlongCapture.mockReset().mockResolvedValue({
      deviceName: 'AudioBox USB',
      channels: 2,
      sampleRate: 48_000,
      bufferFrames: 256,
    });

    activeIntervals = new Map();
    nextIntervalId = 1;
    rafQueue = [];
    recorderInstances = [];
    createdClickGains = [];

    fakeCtx = {
      state: 'running',
      currentTime: 0,
      sampleRate: 48_000,
      baseLatency: 0.005,
      outputLatency: 0.01,
      destination: {},
      resume: vi.fn(async () => {
        fakeCtx.state = 'running';
      }),
      close: vi.fn(async () => undefined),
      createGain: vi.fn(() => {
        const gainNode = {
          gain: { value: 1 },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        createdClickGains.push(gainNode);
        return gainNode;
      }),
    };

    const storageMap = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, v),
        removeItem: (k: string) => storageMap.delete(k),
      },
      requestAnimationFrame: (cb: () => void) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
      cancelAnimationFrame: vi.fn(),
      setInterval: (cb: () => void) => {
        const id = nextIntervalId++;
        activeIntervals.set(id, cb);
        return id;
      },
      clearInterval: (id: number) => {
        activeIntervals.delete(id);
      },
    });

    const videoStream = {
      getTracks: () => [{ kind: 'video', stop: vi.fn() }],
      getVideoTracks: () => [
        {
          kind: 'video',
          label: 'FaceTime HD',
          getSettings: () => ({ deviceId: 'cam-1' }),
          stop: vi.fn(),
        },
      ],
      getAudioTracks: () => [],
    } as unknown as MediaStream;

    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => videoStream),
        enumerateDevices: vi.fn(async () => [
          { kind: 'videoinput', deviceId: 'cam-1', label: 'FaceTime HD' },
          { kind: 'audioinput', deviceId: 'mic-1', label: 'AudioBox USB' },
        ]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });

    vi.stubGlobal(
      'MediaStream',
      class FakeMediaStream {
        tracks: unknown[];
        constructor(tracks: unknown[] = []) {
          this.tracks = tracks;
        }
        getTracks() {
          return this.tracks;
        }
        getVideoTracks() {
          return this.tracks;
        }
        getAudioTracks() {
          return this.tracks;
        }
      },
    );

    vi.stubGlobal(
      'MediaRecorder',
      class FakeMediaRecorder implements FakeMediaRecorderInstance {
        static isTypeSupported = () => true;
        state: 'inactive' | 'recording' = 'inactive';
        ondataavailable: ((ev: BlobEvent) => void) | null = null;
        onerror: ((ev: Event) => void) | null = null;
        onstop: (() => void) | null = null;
        start = vi.fn(() => {
          this.state = 'recording';
        });
        stop = vi.fn(() => {
          this.state = 'inactive';
          // Simulate browser delivering final chunk when stop() runs
          this.ondataavailable?.({ data: new Blob(['final-chunk']) } as BlobEvent);
          this.onstop?.();
        });
        constructor() {
          recorderInstances.push(this);
        }
      },
    );
  });

  afterEach(() => {
    unmountHook();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('cancels sink and never starts MediaRecorder when disabled while openRecordingSink is pending', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const sinkDeferred = createDeferred<RecordingSink>();
    const sink = createFakeSink();
    mocks.openRecordingSink.mockReturnValueOnce(sinkDeferred.promise);

    const startPromise = ctrl.startRecording();
    await flushMicrotasks();

    // Disable recorder before openRecordingSink resolves
    RenderRecorder({ ...baseOptions, isEnabled: false });
    await flushMicrotasks();

    sinkDeferred.resolve(sink);
    await startPromise;
    await flushMicrotasks();

    expect(sink.cancel).toHaveBeenCalledTimes(1);
    expect(recorderInstances).toHaveLength(0);
    expect(baseOptions.onStartTrackPlayback).not.toHaveBeenCalled();
    expect(activeIntervals.size).toBe(0);
  });

  it('cancels sink and cleans up native branch when disabled while waitForNativeBridgePrimed is pending in startRecording', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const sink = createFakeSink();
    mocks.openRecordingSink.mockResolvedValueOnce(sink);

    const primedDeferred = createDeferred<boolean>();
    mocks.waitForNativeBridgePrimedImpl = () => primedDeferred.promise;

    const startPromise = ctrl.startRecording();
    await flushMicrotasks();
    expect(mocks.setNativePlayAlongStreaming).toHaveBeenCalledWith(true);

    // Disable recorder while waitForNativeBridgePrimed is pending
    RenderRecorder({ ...baseOptions, isEnabled: false });
    await flushMicrotasks();

    primedDeferred.resolve(true);
    await startPromise;
    await flushMicrotasks();

    expect(sink.cancel).toHaveBeenCalledTimes(1);
    expect(mocks.setNativePlayAlongStreaming).toHaveBeenCalledWith(false);
    expect(mocks.graphInstances[0]!.releaseRecordingBranch).toHaveBeenCalled();
    expect(recorderInstances).toHaveLength(0);
    expect(baseOptions.onStartTrackPlayback).not.toHaveBeenCalled();
    expect(activeIntervals.size).toBe(0);
  });

  it('bails cleanly without opening sink or starting playback when unmounted while ctx.resume is pending', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const resumeDeferred = createDeferred<void>();
    fakeCtx.state = 'suspended';
    fakeCtx.resume.mockReturnValueOnce(resumeDeferred.promise);

    const startPromise = ctrl.startRecording();
    await flushMicrotasks();

    unmountHook();
    resumeDeferred.resolve();
    await startPromise;
    await flushMicrotasks();

    expect(mocks.openRecordingSink).not.toHaveBeenCalled();
    expect(recorderInstances).toHaveLength(0);
    expect(baseOptions.onStartTrackPlayback).not.toHaveBeenCalled();
    expect(activeIntervals.size).toBe(0);
  });

  it('aborts runSyncCalibration cleanly when disabled during waitForNativeBridgePrimed and when unmounted during ctx.resume', async () => {
    // Case A: disabled during waitForNativeBridgePrimed
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const primedDeferred = createDeferred<boolean>();
    mocks.waitForNativeBridgePrimedImpl = () => primedDeferred.promise;

    const calPromise = ctrl.runSyncCalibration();
    await flushMicrotasks();
    expect(mocks.setNativePlayAlongStreaming).toHaveBeenCalledWith(true);

    RenderRecorder({ ...baseOptions, isEnabled: false });
    await flushMicrotasks();

    primedDeferred.resolve(true);
    await calPromise;
    await flushMicrotasks();

    expect(mocks.setNativePlayAlongStreaming).toHaveBeenCalledWith(false);
    expect(mocks.graphInstances[0]!.releaseRecordingBranch).toHaveBeenCalled();
    expect(createdClickGains).toHaveLength(0);
    expect(activeIntervals.size).toBe(0);

    // Case B: unmounted during ctx.resume
    unmountHook();
    mocks.graphInstances.length = 0;
    mocks.waitForNativeBridgePrimedImpl = null;
    const mounted2 = await mountReadyRecorder();
    const resumeDeferred = createDeferred<void>();
    fakeCtx.state = 'suspended';
    fakeCtx.resume.mockReturnValueOnce(resumeDeferred.promise);

    const calPromise2 = mounted2.ctrl.runSyncCalibration();
    await flushMicrotasks();

    unmountHook();
    resumeDeferred.resolve();
    await calPromise2;
    await flushMicrotasks();

    expect(createdClickGains).toHaveLength(0);
    expect(activeIntervals.size).toBe(0);
  });

  it('aborts runAutoBalance without starting playback or intervals when disabled/unmounted during ctx.resume', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const resumeDeferred = createDeferred<void>();
    fakeCtx.state = 'suspended';
    fakeCtx.resume.mockReturnValueOnce(resumeDeferred.promise);

    const autoBalancePromise = ctrl.runAutoBalance();
    await flushMicrotasks();

    RenderRecorder({ ...baseOptions, isEnabled: false });
    await flushMicrotasks();

    resumeDeferred.resolve();
    await autoBalancePromise;
    await flushMicrotasks();

    expect(baseOptions.onStartTrackPlayback).not.toHaveBeenCalled();
    expect(activeIntervals.size).toBe(0);
  });

  it('terminates runSyncCalibration via wall-clock ceiling when AudioContext clock is suspended/stalled', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();

    let fakeNow = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    // ctx.currentTime remains frozen at 0 (simulating a suspended AudioContext)
    fakeCtx.currentTime = 0;
    await ctrl.runSyncCalibration();
    await flushMicrotasks();

    const latestCtrl = RenderRecorder(baseOptions);
    expect(latestCtrl.calibration.phase).toBe('count-in');
    // Meter interval + calibration 6ms poll interval should both be active
    expect(activeIntervals.size).toBe(2);
    expect(createdClickGains).toHaveLength(1);

    // Advance wall clock past the 12,000 ms ceiling while ctx.currentTime is still 0
    fakeNow += 12_500;
    for (const cb of [...activeIntervals.values()]) {
      cb();
    }

    const afterTimeout = RenderRecorder(baseOptions);
    expect(afterTimeout.calibration.phase).toBe('failed');
    expect(createdClickGains[0]!.disconnect).toHaveBeenCalledTimes(1);
    // Calibration poll interval cleared; only meter interval remains until disabled
    expect(activeIntervals.size).toBe(1);

    RenderRecorder({ ...baseOptions, isEnabled: false });
    expect(activeIntervals.size).toBe(0);
  });

  it('nulls MediaRecorder handlers before stop() on unmount so sink.appendChunk is never called after sink.cancel()', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const sink = createFakeSink();
    mocks.openRecordingSink.mockResolvedValueOnce(sink);

    await ctrl.startRecording();
    await flushMicrotasks();

    const recordingCtrl = RenderRecorder(baseOptions);
    expect(recordingCtrl.status).toBe('recording');
    expect(recorderInstances).toHaveLength(1);
    const activeRecorder = recorderInstances[0]!;
    expect(activeRecorder.start).toHaveBeenCalledTimes(1);
    expect(activeRecorder.ondataavailable).not.toBeNull();

    // Unmount during active recording — FakeMediaRecorder.stop() attempts to fire ondataavailable
    unmountHook();
    await flushMicrotasks();

    expect(activeRecorder.ondataavailable).toBeNull();
    expect(activeRecorder.onerror).toBeNull();
    expect(activeRecorder.onstop).toBeNull();
    expect(activeRecorder.stop).toHaveBeenCalledTimes(1);
    expect(sink.cancel).toHaveBeenCalledTimes(1);
    expect(sink.appendChunk).not.toHaveBeenCalled();
    expect(activeIntervals.size).toBe(0);
  });

  it('cancels audio-mode WAV sink and skips startWavCaptureAsync when unmounted while openRecordingSink is pending', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    ctrl.setRecordingMode('audio');
    RenderRecorder(baseOptions);
    await flushMicrotasks();
    const readyAudioCtrl = RenderRecorder(baseOptions);
    expect(readyAudioCtrl.recordingMode).toBe('audio');
    expect(readyAudioCtrl.status).toBe('ready');

    const sinkDeferred = createDeferred<RecordingSink>();
    const sink = createFakeSink();
    mocks.openRecordingSink.mockReturnValueOnce(sinkDeferred.promise);

    const startPromise = readyAudioCtrl.startRecording();
    await flushMicrotasks();

    unmountHook();
    sinkDeferred.resolve(sink);
    await startPromise;
    await flushMicrotasks();

    expect(sink.cancel).toHaveBeenCalledTimes(1);
    expect(mocks.graphInstances[0]!.startWavCaptureAsync).not.toHaveBeenCalled();
    expect(activeIntervals.size).toBe(0);
  });

  it('aborts stale startRecording via sessionEpochRef even when recorder is quickly disabled and re-enabled', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const sinkDeferred = createDeferred<RecordingSink>();
    const sink = createFakeSink();
    mocks.openRecordingSink.mockReturnValueOnce(sinkDeferred.promise);

    const startPromise = ctrl.startRecording();
    await flushMicrotasks();

    // Quickly disable then re-enable so isEnabledRef.current is true again, but epoch advanced
    RenderRecorder({ ...baseOptions, isEnabled: false });
    RenderRecorder({ ...baseOptions, isEnabled: true });
    await flushRafs();

    sinkDeferred.resolve(sink);
    await startPromise;
    await flushMicrotasks();

    expect(sink.cancel).toHaveBeenCalledTimes(1);
    expect(recorderInstances).toHaveLength(0);
    expect(baseOptions.onStartTrackPlayback).not.toHaveBeenCalled();
  });

  it('cleans up audio-mode WAV sink and native streaming when disabled during waitForNativeBridgePrimed', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    ctrl.setRecordingMode('audio');
    RenderRecorder(baseOptions);
    await flushMicrotasks();
    const readyAudioCtrl = RenderRecorder(baseOptions);

    const sink = createFakeSink();
    mocks.openRecordingSink.mockResolvedValueOnce(sink);
    const primedDeferred = createDeferred<boolean>();
    mocks.waitForNativeBridgePrimedImpl = () => primedDeferred.promise;

    const startPromise = readyAudioCtrl.startRecording();
    await flushMicrotasks();
    expect(mocks.setNativePlayAlongStreaming).toHaveBeenCalledWith(true);

    RenderRecorder({ ...baseOptions, isEnabled: false });
    await flushMicrotasks();

    primedDeferred.resolve(true);
    await startPromise;
    await flushMicrotasks();

    expect(mocks.setNativePlayAlongStreaming).toHaveBeenCalledWith(false);
    expect(mocks.graphInstances[0]!.releaseRecordingBranch).toHaveBeenCalled();
    expect(sink.cancel).toHaveBeenCalledTimes(1);
    expect(activeIntervals.size).toBe(0);
  });

  it('deduplicates rapid double-click startRecording calls within the same epoch so only one sink and MediaRecorder open', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const sinkDeferred = createDeferred<RecordingSink>();
    const sink = createFakeSink();
    mocks.openRecordingSink.mockReturnValue(sinkDeferred.promise);

    const firstStart = ctrl.startRecording();
    const secondStart = ctrl.startRecording();
    await flushMicrotasks();

    expect(mocks.openRecordingSink).toHaveBeenCalledTimes(1);

    sinkDeferred.resolve(sink);
    await Promise.all([firstStart, secondStart]);
    await flushMicrotasks();

    expect(mocks.openRecordingSink).toHaveBeenCalledTimes(1);
    expect(recorderInstances).toHaveLength(1);
    expect(recorderInstances[0]!.start).toHaveBeenCalledTimes(1);

    // Stop cleanly and verify starting a new take in the same epoch works afterward
    const recordingCtrl = RenderRecorder(baseOptions);
    expect(recordingCtrl.status).toBe('recording');
    await recordingCtrl.stopRecording();
    await flushMicrotasks();

    const readyAgainCtrl = RenderRecorder(baseOptions);
    expect(readyAgainCtrl.status).toBe('ready');
    const sink2 = createFakeSink();
    mocks.openRecordingSink.mockResolvedValueOnce(sink2);
    await readyAgainCtrl.startRecording();
    await flushMicrotasks();
    expect(mocks.openRecordingSink).toHaveBeenCalledTimes(2);
    expect(recorderInstances).toHaveLength(2);
  });

  it('settles stopRecording without hanging or calling sink.finish() when disabled or unmounted while recorder.stop() is pending', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const sink1 = createFakeSink();
    mocks.openRecordingSink.mockResolvedValueOnce(sink1);

    // Override MediaRecorder so stop() does not fire onstop synchronously (simulating async browser stop)
    const manualRecorders: FakeMediaRecorderInstance[] = [];
    vi.stubGlobal(
      'MediaRecorder',
      class AsyncStopMediaRecorder implements FakeMediaRecorderInstance {
        static isTypeSupported = () => true;
        state: 'inactive' | 'recording' = 'inactive';
        ondataavailable: ((ev: BlobEvent) => void) | null = null;
        onerror: ((ev: Event) => void) | null = null;
        onstop: (() => void) | null = null;
        start = vi.fn(() => {
          this.state = 'recording';
        });
        stop = vi.fn(() => {
          this.state = 'inactive';
        });
        constructor() {
          manualRecorders.push(this);
        }
      },
    );

    await ctrl.startRecording();
    await flushMicrotasks();
    const recordingCtrl = RenderRecorder(baseOptions);
    expect(recordingCtrl.status).toBe('recording');
    expect(manualRecorders).toHaveLength(1);

    // Start stopRecording — now waiting on stopResolverRef for async onstop
    const stopPromise = recordingCtrl.stopRecording();
    await flushMicrotasks();

    // Disable and immediately re-enable while stopRecording is awaiting onstop
    RenderRecorder({ ...baseOptions, isEnabled: false });
    await flushMicrotasks();

    // stopPromise MUST settle (not hang) and must NOT call sink1.finish() on the cancelled sink
    await stopPromise;
    await flushMicrotasks();

    expect(sink1.cancel).toHaveBeenCalledTimes(1);
    expect(sink1.finish).not.toHaveBeenCalled();

    // Verify unmount during pending stopRecording also settles cleanly without hanging or calling finish()
    unmountHook();
    mocks.graphInstances.length = 0;
    const mounted2 = await mountReadyRecorder();
    const sink2 = createFakeSink();
    mocks.openRecordingSink.mockResolvedValueOnce(sink2);

    await mounted2.ctrl.startRecording();
    await flushMicrotasks();
    const recordingCtrl2 = RenderRecorder(mounted2.baseOptions);
    const stopPromise2 = recordingCtrl2.stopRecording();
    await flushMicrotasks();

    unmountHook();
    await stopPromise2;
    await flushMicrotasks();

    expect(sink2.cancel).toHaveBeenCalledTimes(1);
    expect(sink2.finish).not.toHaveBeenCalled();
    expect(activeIntervals.size).toBe(0);
  });

  it('does not let a stale stopRecording finally block wipe a re-enabled session recording', async () => {
    const { ctrl, baseOptions } = await mountReadyRecorder();
    const sink1FinishDeferred = createDeferred<{
      path: string;
      fileName: string;
      bytesWritten: number;
      savedToMovies: boolean;
    }>();
    const sink1 = createFakeSink();
    vi.mocked(sink1.finish).mockReturnValueOnce(sink1FinishDeferred.promise);
    mocks.openRecordingSink.mockResolvedValueOnce(sink1);

    await ctrl.startRecording();
    await flushMicrotasks();
    const recordingCtrl1 = RenderRecorder(baseOptions);
    expect(recordingCtrl1.status).toBe('recording');

    // Start stopping session 1; it is now suspended on sink1.finish()
    const stopPromise1 = recordingCtrl1.stopRecording();
    await flushMicrotasks();
    expect(sink1.finish).toHaveBeenCalledTimes(1);

    // Disable and re-enable into session 2, then start a new recording in session 2
    RenderRecorder({ ...baseOptions, isEnabled: false });
    await flushMicrotasks();
    RenderRecorder({ ...baseOptions, isEnabled: true });
    await flushRafs();
    RenderRecorder({ ...baseOptions, isEnabled: true });
    await flushRafs();
    const session2Ctrl = RenderRecorder({ ...baseOptions, isEnabled: true });
    expect(session2Ctrl.status).toBe('ready');

    const sink2 = createFakeSink();
    mocks.openRecordingSink.mockResolvedValueOnce(sink2);
    await session2Ctrl.startRecording();
    await flushMicrotasks();
    const session2RecordingCtrl = RenderRecorder({ ...baseOptions, isEnabled: true });
    expect(session2RecordingCtrl.status).toBe('recording');

    // Now session 1's sink1.finish() resolves — its stale finally MUST NOT clobber session 2
    sink1FinishDeferred.resolve({
      path: '/Users/test/Movies/stale.webm',
      fileName: 'stale.webm',
      bytesWritten: 64,
      savedToMovies: true,
    });
    await stopPromise1;
    await flushMicrotasks();

    // Session 2 must still be able to stop and finish sink2 cleanly
    const session2StillRecording = RenderRecorder({ ...baseOptions, isEnabled: true });
    expect(session2StillRecording.status).toBe('recording');
    expect(session2StillRecording.lastSaved).toBeNull();
    await session2StillRecording.stopRecording();
    await flushMicrotasks();

    expect(sink2.finish).toHaveBeenCalledTimes(1);
    expect(RenderRecorder({ ...baseOptions, isEnabled: true }).lastSaved?.fileName).toBe(
      'take.webm',
    );
  });
});
