import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartMetronomeSettings, StemMetadata } from './types';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
  pending: boolean;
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

function resetHookState() {
  for (const eff of hookState.effects) {
    eff.cleanup?.();
  }
  hookState.slots = [];
  hookState.index = 0;
  hookState.effects = [];
  hookState.effectIndex = 0;
}

function flushEffects() {
  for (const eff of hookState.effects) {
    if (!eff.pending) continue;
    eff.pending = false;
    const cleanup = eff.fn();
    eff.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
  }
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useMemo: <T,>(factory: () => T, deps: readonly unknown[]) => {
      const idx = hookState.index++;
      const prev = hookState.slots[idx] as { value: T; deps: readonly unknown[] } | undefined;
      if (prev && !depsChanged(prev.deps, deps)) return prev.value;
      const value = factory();
      hookState.slots[idx] = { value, deps };
      return value;
    },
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
        hookState.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [hookState.slots[idx] as T, setState] as const;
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
        hookState.effects[idx] = { deps, fn, pending: true };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
        existing.pending = true;
      }
    },
  };
});

const mockCreatePitchPreservingNode = vi.fn();
const mockLoadAndDecodeStems = vi.fn();

vi.mock('./pitchPreservingWorkletSource', async importOriginal => ({
  ...await importOriginal<typeof import('./pitchPreservingWorkletSource')>(),
  createPitchPreservingNode: (...args: unknown[]) => mockCreatePitchPreservingNode(...args),
}));

vi.mock('./audioWaveforms', () => ({
  isPureStemSubsetDeletion: () => false,
  remainingDecodedStems: () => null,
  loadAndDecodeStems: (...args: unknown[]) => mockLoadAndDecodeStems(...args),
}));

import { useMultiTrackAudio, type MultiTrackAudioController } from './useMultiTrackAudio';
import { TrackBeatScheduler } from './trackBeatScheduler';

interface FakeAudioParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  setTargetAtTime: ReturnType<typeof vi.fn>;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
}

function createFakeAudioParam(initial = 1): FakeAudioParam {
  return {
    value: initial,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  };
}

class FakeAudioContext {
  public static instances: FakeAudioContext[] = [];
  public static nextResumeMode: 'resolve' | 'hang' = 'resolve';
  public static nextInitialState: AudioContextState = 'running';

  public state: AudioContextState;
  public currentTime = 1.0;
  public readonly starts: { when: number; offset: number }[] = [];
  public sampleRate = 48_000;
  public destination = {};
  public resume = vi.fn(() => {
    if (this.resumeMode === 'hang') {
      return new Promise<void>(() => {});
    }
    this.state = 'running';
    return Promise.resolve();
  });
  public close = vi.fn(() => {
    this.state = 'closed';
    return Promise.resolve();
  });
  public addEventListener = vi.fn();
  public removeEventListener = vi.fn();
  private readonly resumeMode: 'resolve' | 'hang';

  constructor() {
    this.state = FakeAudioContext.nextInitialState;
    this.resumeMode = FakeAudioContext.nextResumeMode;
    FakeAudioContext.nextInitialState = 'running';
    FakeAudioContext.nextResumeMode = 'resolve';
    FakeAudioContext.instances.push(this);
  }

  public createGain() {
    return {
      context: this,
      gain: createFakeAudioParam(1),
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }

  public createBuffer(channels: number, length: number, sampleRate: number) {
    return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate };
  }

  public createBufferSource() {
    return {
      buffer: null as unknown,
      playbackRate: createFakeAudioParam(1),
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: (when: number, offset?: number) => {
        // Ignore the one-frame WebKit unlock buffer.
        if (offset !== undefined) this.starts.push({ when, offset });
      },
      stop: vi.fn(),
    };
  }

  public createWaveShaper() {
    return {
      curve: null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }
}

const STEMS: readonly StemMetadata[] = [
  {
    id: 'guitar',
    label: 'Guitar',
    group: 'guitar',
    filename: 'guitar.wav',
    format: 'wav',
    size_bytes: 1024,
    is_experimental: false,
    is_sub_stem: false,
    parent_stem: null,
  },
];

const METRONOME: SmartMetronomeSettings = {
  enabled: false,
  volume: 0.7,
  soundType: 'woodblock',
  subdivision: 1,
  accentDownbeat: true,
};

function RenderMultiTrack(jobId: string): MultiTrackAudioController {
  hookState.index = 0;
  hookState.effectIndex = 0;
  const ctrl = useMultiTrackAudio('http://127.0.0.1:9999/api', jobId, STEMS, [], METRONOME);
  flushEffects();
  return ctrl;
}

describe('useMultiTrackAudio WebKit AudioWorklet & resume recovery', () => {
  const originalAudioContext = globalThis.AudioContext;
  const originalWindow = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;

  beforeEach(() => {
    vi.useFakeTimers();
    resetHookState();
    FakeAudioContext.instances = [];
    FakeAudioContext.nextInitialState = 'running';
    FakeAudioContext.nextResumeMode = 'resolve';

    (globalThis as unknown as { AudioContext: typeof FakeAudioContext }).AudioContext =
      FakeAudioContext;
    (globalThis as unknown as { window: typeof globalThis }).window = globalThis;
    (globalThis as unknown as { requestAnimationFrame: (cb: FrameRequestCallback) => number }).requestAnimationFrame =
      () => 1;
    (globalThis as unknown as { cancelAnimationFrame: (id: number) => void }).cancelAnimationFrame =
      () => {};

    mockCreatePitchPreservingNode.mockReset();
    mockCreatePitchPreservingNode.mockResolvedValue({
      parameters: new Map([['pitchRatio', createFakeAudioParam(1)]]),
      port: { postMessage: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    });

    mockLoadAndDecodeStems.mockReset();
    mockLoadAndDecodeStems.mockResolvedValue({
      buffers: { guitar: { duration: 120 } },
      waveforms: { guitar: new Float32Array(16) },
      duration: 120,
    });
  });

  afterEach(() => {
    resetHookState();
    vi.restoreAllMocks();
    vi.useRealTimers();
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext =
      originalAudioContext;
    (globalThis as unknown as { window: typeof window }).window = originalWindow;
    (globalThis as unknown as { requestAnimationFrame: typeof requestAnimationFrame }).requestAnimationFrame =
      originalRaf;
    (globalThis as unknown as { cancelAnimationFrame: typeof cancelAnimationFrame }).cancelAnimationFrame =
      originalCancelRaf;
  });

  it('bypasses WSOLA AudioWorklet at 1.0x and lazily attaches it when speed changes', async () => {
    RenderMultiTrack('job-1');
    await Promise.resolve();
    await Promise.resolve();

    const loaded = RenderMultiTrack('job-1');
    expect(loaded.isLoading).toBe(false);
    expect(mockCreatePitchPreservingNode).not.toHaveBeenCalled();

    loaded.setPlaybackRate(0.75);
    await Promise.resolve();

    expect(mockCreatePitchPreservingNode).toHaveBeenCalledTimes(1);
    expect(mockCreatePitchPreservingNode).toHaveBeenCalledWith(FakeAudioContext.instances[0], 0.75);
  });

  it('keeps the click and playhead aligned when pitch correction loads during playback', async () => {
    const rateChange = vi.spyOn(TrackBeatScheduler.prototype, 'setPlaybackRate');
    RenderMultiTrack('slow');
    await vi.advanceTimersByTimeAsync(0);
    const loaded = RenderMultiTrack('slow');
    loaded.play();
    const ctx = FakeAudioContext.instances[0]!;
    ctx.currentTime = ctx.starts[0]!.when + 8;
    loaded.setPlaybackRate(0.5);
    ctx.currentTime += 0.1;
    await Promise.resolve();
    // At 48 kHz the half-speed worklet adds 1,728 samples of delay.
    const audibleAt = ctx.currentTime + 1728 / ctx.sampleRate;
    ctx.currentTime = audibleAt + 1;
    loaded.togglePlay();
    expect(loaded.getCurrentTime()).toBeCloseTo(8.55, 6);
    expect(rateChange).toHaveBeenLastCalledWith(0.5, expect.closeTo(audibleAt, 6), expect.closeTo(8.05, 6));
    expect(ctx.starts).toHaveLength(1);
  });

  it('keeps the original clock when pitch correction is unavailable', async () => {
    mockCreatePitchPreservingNode.mockResolvedValueOnce(null);
    RenderMultiTrack('direct');
    await vi.advanceTimersByTimeAsync(0);
    const loaded = RenderMultiTrack('direct');
    loaded.play();
    const ctx = FakeAudioContext.instances[0]!;
    ctx.currentTime = ctx.starts[0]!.when + 8;
    loaded.setPlaybackRate(0.5);
    await Promise.resolve();
    ctx.currentTime += 1;
    loaded.togglePlay();
    expect(loaded.getCurrentTime()).toBeCloseTo(8.5, 6);
  });

  it('recycles a wedged AudioContext and launches playback when resume() hangs', async () => {
    FakeAudioContext.nextInitialState = 'suspended';
    FakeAudioContext.nextResumeMode = 'hang';

    RenderMultiTrack('job-2');
    await Promise.resolve();
    await Promise.resolve();

    const loaded = RenderMultiTrack('job-2');
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(loaded.isLoading).toBe(false);

    // Clicking Play on the wedged suspended context starts a hanging resume().
    loaded.play();
    expect(RenderMultiTrack('job-2').isPlaying).toBe(false);

    // After the resume timeout elapses, the hook recycles the AudioContext and starts cleanly.
    vi.advanceTimersByTime(1250);
    await Promise.resolve();

    const recovered = RenderMultiTrack('job-2');
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(FakeAudioContext.instances[0]!.close).toHaveBeenCalledTimes(1);
    expect(recovered.isPlaying).toBe(true);
    expect(recovered.loadError).toBeNull();
  });

  it.each(['stall', 'timeout', 'reject'] as const)(
    'preserves a single live nudge when the audio clock is replaced after a %s',
    async failure => {
      RenderMultiTrack('nudge');
      await vi.advanceTimersByTimeAsync(0);
      const loaded = RenderMultiTrack('nudge');
      loaded.play();
      const original = FakeAudioContext.instances[0]!;
      original.currentTime = original.starts[0]!.when + 8;
      if (failure !== 'stall') {
        original.state = 'suspended';
        if (failure === 'timeout') original.resume.mockImplementation(() => new Promise<void>(() => {}));
        else original.resume.mockRejectedValue(new Error('device changed'));
      }

      const delta = failure === 'stall' ? 0.02 : -0.02;
      loaded.nudge(delta);
      await vi.advanceTimersByTimeAsync(1250);
      expect(FakeAudioContext.instances).toHaveLength(2);
      const replacement = FakeAudioContext.instances[1]!;
      expect(replacement.starts).toHaveLength(1);
      const recovered = replacement.starts[0]!;
      expect(recovered.when - replacement.currentTime).toBeLessThan(0.1);
      if (failure === 'stall') {
        const launched = original.starts[1]!;
        expect(launched.offset).toBeCloseTo(8 + delta + launched.when - original.currentTime, 6);
        expect(recovered.offset).toBeCloseTo(launched.offset, 6);
      } else {
        expect(recovered.offset).toBeCloseTo(8 + delta, 6);
      }
    },
  );

  it('surfaces loadError if recycled AudioContext resume() also hangs, and clears it on next play', async () => {
    FakeAudioContext.nextInitialState = 'suspended';
    FakeAudioContext.nextResumeMode = 'hang';

    RenderMultiTrack('job-3');
    await Promise.resolve();
    await Promise.resolve();

    const loaded = RenderMultiTrack('job-3');
    // Force the recycled context created during recovery to also stay suspended & hang.
    FakeAudioContext.nextInitialState = 'suspended';
    FakeAudioContext.nextResumeMode = 'hang';

    loaded.play();
    // First resume times out -> recycles to context #2 (which also hangs).
    vi.advanceTimersByTime(1250);
    await Promise.resolve();
    // Second resume times out -> surfaces actionable error without looping forever.
    vi.advanceTimersByTime(1250);
    await Promise.resolve();

    const failed = RenderMultiTrack('job-3');
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(failed.isPlaying).toBe(false);
    expect(failed.loadError).toMatch(/Audio output could not resume/);

    // Subsequent successful play() clears the stale loadError.
    FakeAudioContext.instances[1]!.state = 'running';
    failed.play();
    const restarted = RenderMultiTrack('job-3');
    expect(restarted.isPlaying).toBe(true);
    expect(restarted.loadError).toBeNull();
  });

  it('recycles a stalled running AudioContext via the 350ms watchdog and keeps isPlaying in sync if the fresh context stays suspended', async () => {
    FakeAudioContext.nextInitialState = 'running';

    RenderMultiTrack('job-4');
    await Promise.resolve();
    await Promise.resolve();

    const loaded = RenderMultiTrack('job-4');
    expect(FakeAudioContext.instances).toHaveLength(1);
    loaded.play();
    expect(RenderMultiTrack('job-4').isPlaying).toBe(true);

    // Keep context #1 clock frozen at 0s while making recycled context #2 start suspended & pending.
    FakeAudioContext.nextInitialState = 'suspended';
    FakeAudioContext.nextResumeMode = 'hang';

    // After 350ms with no currentTime progress (+48ms soft-fade close), watchdog recycles to context #2 and syncs isPlaying=false while suspended.
    vi.advanceTimersByTime(420);
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(FakeAudioContext.instances[0]!.close).toHaveBeenCalledTimes(1);
    expect(RenderMultiTrack('job-4').isPlaying).toBe(false);
  });

  it('recycles AudioContext on Web mediaDevices devicechange and seamlessly resumes active playback', async () => {
    const listeners = new Set<() => void>();
    const originalNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        mediaDevices: {
          addEventListener: (ev: string, fn: () => void) => {
            if (ev === 'devicechange') listeners.add(fn);
          },
          removeEventListener: (ev: string, fn: () => void) => {
            if (ev === 'devicechange') listeners.delete(fn);
          },
        },
      },
    });

    try {
      FakeAudioContext.nextInitialState = 'running';
      RenderMultiTrack('job-5');
      await Promise.resolve();
      await Promise.resolve();

      const loaded = RenderMultiTrack('job-5');
      loaded.play();
      // Advance context clock slightly so stall watchdog does not trip before route change.
      FakeAudioContext.instances[0]!.currentTime = 0.5;
      expect(RenderMultiTrack('job-5').isPlaying).toBe(true);
      expect(listeners.size).toBe(1);

      for (const fn of listeners) fn();
      // 220ms route debounce + 48ms soft-fade close on the outgoing running AudioContext
      vi.advanceTimersByTime(300);

      expect(FakeAudioContext.instances).toHaveLength(2);
      expect(FakeAudioContext.instances[0]!.close).toHaveBeenCalledTimes(1);
      expect(RenderMultiTrack('job-5').isPlaying).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: originalNavigator,
      });
    }
  });
});
