import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clickSynth from '../audio/clickSynth';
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

import {
  computeEffectivePitchRatio,
  computePitchRestorerLatencySec,
} from './pitchPreservingWorkletSource';
import { decodedStemCache } from './decodedStemCache';
import { useMultiTrackAudio, type MultiTrackAudioController } from './useMultiTrackAudio';
import { TrackBeatScheduler } from './trackBeatScheduler';

interface FakeAudioParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
  setTargetAtTime: ReturnType<typeof vi.fn>;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
}

function createFakeAudioParam(initial = 1): FakeAudioParam {
  return {
    value: initial,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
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
    const channelData = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (index: number) => channelData[index] ?? new Float32Array(length),
    };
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

  public createOscillator() {
    return {
      type: 'sine' as OscillatorType,
      frequency: createFakeAudioParam(440),
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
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

function RenderMultiTrack(
  jobId: string,
  initialMixPreset?: import('../domain/trackStudioPrefs').TrackMixPreset,
  activeLoopRange: import('./trackLoopMath').TrackLoopRange | null = null,
  countInBars = 0,
  metronome = METRONOME,
  stems: readonly StemMetadata[] = STEMS,
  separationToken = '',
): MultiTrackAudioController {
  hookState.index = 0;
  hookState.effectIndex = 0;
  const ctrl = useMultiTrackAudio(
    'http://127.0.0.1:9999/api',
    jobId,
    stems,
    [],
    metronome,
    activeLoopRange,
    countInBars,
    120,
    4,
    initialMixPreset,
    separationToken,
  );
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
    decodedStemCache.clear();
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
    decodedStemCache.clear();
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
    expect(mockCreatePitchPreservingNode).toHaveBeenCalledWith(
      FakeAudioContext.instances[0],
      0.75,
      'song',
      0,
    );
  });

  it('transposes song pitch without altering playback speed and keeps metronome latency-aligned', async () => {
    const rateChange = vi.spyOn(TrackBeatScheduler.prototype, 'setPlaybackRate');
    const ratioParam = createFakeAudioParam(1);
    mockCreatePitchPreservingNode.mockResolvedValue({
      parameters: new Map([['pitchRatio', ratioParam]]),
      port: { postMessage: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    });

    RenderMultiTrack('pitch-job');
    await vi.advanceTimersByTimeAsync(0);
    const loaded = RenderMultiTrack('pitch-job');
    loaded.play();
    const ctx = FakeAudioContext.instances[0]!;
    ctx.currentTime = ctx.starts[0]!.when + 5;

    // Shift down 2 semitones at 1.0x speed: worklet splices in, speed remains 1.0x, beat clock re-anchors.
    loaded.setPitchSemitones(-2);
    await Promise.resolve();

    expect(mockCreatePitchPreservingNode).toHaveBeenCalledWith(ctx, 1, 'song', -2);
    expect(RenderMultiTrack('pitch-job').pitchSemitones).toBe(-2);
    expect(RenderMultiTrack('pitch-job').playbackRate).toBe(1);
    expect(ratioParam.setValueAtTime).toHaveBeenCalledWith(
      expect.closeTo(Math.pow(2, -2 / 12), 5),
      ctx.currentTime,
    );
    expect(rateChange).toHaveBeenLastCalledWith(
      1,
      expect.any(Number),
      expect.closeTo(5, 4),
      true,
    );
    // Live pitch change updates the pitchRatio AudioParam in place without restarting sources.
    loaded.setPitchSemitones(3);
    expect(ratioParam.setTargetAtTime).toHaveBeenCalledWith(
      expect.closeTo(Math.pow(2, 3 / 12), 5),
      ctx.currentTime,
      0.015,
    );
    expect(ctx.starts).toHaveLength(1);
  });

  it('re-anchors accurately when resetting pitch back to 0 st (negative latency delta) and on rapid consecutive steps', async () => {
    const rateChange = vi.spyOn(TrackBeatScheduler.prototype, 'setPlaybackRate');
    const ratioParam = createFakeAudioParam(1);
    mockCreatePitchPreservingNode.mockResolvedValue({
      parameters: new Map([['pitchRatio', ratioParam]]),
      port: { postMessage: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    });

    RenderMultiTrack('rapid-pitch');
    await vi.advanceTimersByTimeAsync(0);
    const loaded = RenderMultiTrack('rapid-pitch');
    loaded.play();
    const ctx = FakeAudioContext.instances[0]!;
    const initialStart = ctx.starts[0]!.when;

    // Rapid steps during startup lead window (now < startedAtContextTime): must preserve full lead + latency.
    loaded.setPitchSemitones(1);
    await Promise.resolve();
    loaded.setPitchSemitones(2);
    loaded.setPitchSemitones(3);
    const lat3 = computePitchRestorerLatencySec(1, ctx.sampleRate, 'song', 3);
    expect(rateChange).toHaveBeenLastCalledWith(
      1,
      expect.closeTo(initialStart + lat3, 6),
      expect.closeTo(0, 6),
      true,
    );

    // Advance into playback, then reset back to 0 st (negative latency delta = -lat3).
    ctx.currentTime = initialStart + lat3 + 4;
    loaded.setPitchSemitones(0);
    expect(rateChange).toHaveBeenLastCalledWith(
      1,
      expect.closeTo(ctx.currentTime - lat3, 6),
      expect.closeTo(4, 6),
      true,
    );
    expect(ctx.starts).toHaveLength(1);
  });

  it('uses independent accent and normal tones during count-in with the song click off', async () => {
    const clicks = vi.spyOn(clickSynth, 'triggerMetronomeClick');
    const settings: SmartMetronomeSettings = { ...METRONOME, soundType: 'clave-low', accentSound: 'clave-african' };
    RenderMultiTrack('countin-tones', undefined, null, 1, settings);
    await vi.advanceTimersByTimeAsync(0);
    RenderMultiTrack('countin-tones', undefined, null, 1, settings).play();
    expect(clicks.mock.calls.map(call => call[4])).toEqual(['clave-african', 'clave-low', 'clave-low', 'clave-low']);
  });

  it('restarts count-in cleanly on pitch shift during count-in and schedules repeated loop Pass 2 with updated latency', async () => {
    const ratioParam = createFakeAudioParam(1);
    mockCreatePitchPreservingNode.mockResolvedValue({
      parameters: new Map([['pitchRatio', ratioParam]]),
      port: { postMessage: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    });

    // 1. Non-loop count-in: changing pitch mid-count-in restarts with new latency so clicks & stems stay locked.
    RenderMultiTrack('countin-pitch', undefined, null, 1);
    await vi.advanceTimersByTimeAsync(0);
    const loadedNonLoop = RenderMultiTrack('countin-pitch', undefined, null, 1);
    loadedNonLoop.play();
    const ctx1 = FakeAudioContext.instances[0]!;
    expect(ctx1.starts).toHaveLength(1);
    const firstStemStart = ctx1.starts[0]!.when;
    // Halfway through the 2s count-in at 120 BPM
    ctx1.currentTime += 0.5;
    loadedNonLoop.setPitchSemitones(-2);
    await Promise.resolve();
    expect(ctx1.starts.length).toBeGreaterThanOrEqual(2);
    const restartedStemStart = ctx1.starts.at(-1)!.when;
    expect(restartedStemStart).toBeGreaterThan(firstStemStart);

    // 2. Repeated count-in loop: transposing mid-Pass 1 schedules Pass 2 with live latency (not stale 0).
    resetHookState();
    FakeAudioContext.instances = [];
    const loop = { startTime: 0, endTime: 4 };
    RenderMultiTrack('loop-pitch', undefined, loop, 1);
    await vi.advanceTimersByTimeAsync(0);
    const loadedLoop = RenderMultiTrack('loop-pitch', undefined, loop, 1);
    loadedLoop.play();
    const ctx2 = FakeAudioContext.instances[0]!;
    // Advance past the 2s count-in into Pass 1 active audio, then transpose to -2 st.
    ctx2.currentTime = ctx2.starts[0]!.when + 1.0;
    loadedLoop.setPitchSemitones(-2);
    await Promise.resolve();
    const latNeg2 = computePitchRestorerLatencySec(1, ctx2.sampleRate, 'song', -2);
    // Advance near end of Pass 1 so maintainPasses schedules Pass 2.
    ctx2.currentTime = ctx2.starts[0]!.when + 3.8;
    vi.advanceTimersByTime(60);
    expect(ctx2.starts.length).toBeGreaterThanOrEqual(2);
    const pass2StemStart = ctx2.starts.at(-1)!.when;
    // Pass 2 song audio starts after Pass 1 songEndAt (initialStart + 4 + latNeg2) + 2s count-in,
    // and its stem source starts `latNeg2` earlier -> exactly `initialStart + 6`!
    expect(pass2StemStart).toBeCloseTo(ctx2.starts[0]!.when + 6, 4);
    expect(latNeg2).toBeGreaterThan(0.01);
  });

  it('cancels rate and pitch back to unity bypass (0.5x at -12 st => pitchRatio 1.0, 0 latency)', async () => {
    expect(computeEffectivePitchRatio(0.5, -12)).toBeCloseTo(1, 6);
    expect(computePitchRestorerLatencySec(0.5, 48_000, 'song', -12)).toBe(0);

    RenderMultiTrack('unity-cancel', {
      masterVolume: 1,
      playbackRate: 0.5,
      pitchSemitones: -12,
      stemVolumes: {},
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(mockCreatePitchPreservingNode).not.toHaveBeenCalled();
  });

  it('restores saved per-song pitchSemitones from initialMixPreset and combines with playbackRate', async () => {
    const ratioParam = createFakeAudioParam(1);
    mockCreatePitchPreservingNode.mockResolvedValue({
      parameters: new Map([['pitchRatio', ratioParam]]),
      port: { postMessage: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    });

    RenderMultiTrack('saved-pitch', {
      masterVolume: 1,
      playbackRate: 0.75,
      pitchSemitones: -2,
      stemVolumes: {},
    });
    await vi.advanceTimersByTimeAsync(0);

    const loaded = RenderMultiTrack('saved-pitch', {
      masterVolume: 1,
      playbackRate: 0.75,
      pitchSemitones: -2,
      stemVolumes: {},
    });
    expect(loaded.pitchSemitones).toBe(-2);
    expect(loaded.playbackRate).toBe(0.75);
    expect(mockCreatePitchPreservingNode).toHaveBeenCalledWith(
      FakeAudioContext.instances[0],
      0.75,
      'song',
      -2,
    );
    expect(ratioParam.setValueAtTime).toHaveBeenCalledWith(
      expect.closeTo(Math.pow(2, -2 / 12) / 0.75, 5),
      expect.any(Number),
    );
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
    expect(rateChange).toHaveBeenLastCalledWith(
      0.5,
      expect.closeTo(audibleAt, 6),
      expect.closeTo(8.05, 6),
      true,
    );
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

  it('serves an instant warm cache hit when exiting and re-opening the same song', async () => {
    RenderMultiTrack('job-warm');
    await Promise.resolve();
    await Promise.resolve();

    expect(mockLoadAndDecodeStems).toHaveBeenCalledTimes(1);
    expect(RenderMultiTrack('job-warm').isLoading).toBe(false);

    // Simulate exiting Song Studio back to Library (full StemMixer unmount closes AudioContext).
    resetHookState();
    expect(FakeAudioContext.instances[0]!.close).toHaveBeenCalledTimes(1);

    // Re-opening the same song is immediately ready with 0 reload calls and working playback.
    const reopened = RenderMultiTrack('job-warm');
    expect(reopened.isLoading).toBe(false);
    expect(reopened.duration).toBe(120);
    expect(reopened.waveforms.guitar).toBeDefined();
    expect(mockLoadAndDecodeStems).toHaveBeenCalledTimes(1);

    reopened.play();
    expect(RenderMultiTrack('job-warm').isPlaying).toBe(true);
  });

  it('invalidates cached stems when separationToken changes after re-separation', async () => {
    RenderMultiTrack('job-resep', undefined, null, 0, METRONOME, STEMS, 'run-1|ensemble|wav|0');
    await Promise.resolve();
    await Promise.resolve();
    expect(mockLoadAndDecodeStems).toHaveBeenCalledTimes(1);

    resetHookState();
    // Same song with a new separation token must miss cache and re-decode.
    const afterResep = RenderMultiTrack(
      'job-resep',
      undefined,
      null,
      0,
      METRONOME,
      STEMS,
      'run-2|ultra_roformer_6s|wav|0',
    );
    expect(afterResep.isLoading).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(mockLoadAndDecodeStems).toHaveBeenCalledTimes(2);
    expect(
      RenderMultiTrack(
        'job-resep',
        undefined,
        null,
        0,
        METRONOME,
        STEMS,
        'run-2|ultra_roformer_6s|wav|0',
      ).isLoading,
    ).toBe(false);
  });

  it('prioritizes active split-guitar stems first, unlocks Play early, and seamlessly attaches deferred guitar on mode switch', async () => {
    const splitStems: readonly StemMetadata[] = [
      { ...STEMS[0]!, id: 'drums', filename: 'drums.wav', group: 'main' },
      { ...STEMS[0]!, id: 'guitar', filename: 'guitar.wav', group: 'guitar', is_sub_stem: false },
      { ...STEMS[0]!, id: 'lead_guitar', filename: 'lead_guitar.wav', group: 'guitar', is_sub_stem: true, parent_stem: 'guitar' },
      { ...STEMS[0]!, id: 'rhythm_guitar', filename: 'rhythm_guitar.wav', group: 'guitar', is_sub_stem: true, parent_stem: 'guitar' },
    ];

    let resolveDeferred!: (value: unknown) => void;
    const deferredPromise = new Promise((resolve) => {
      resolveDeferred = resolve;
    });

    mockLoadAndDecodeStems
      .mockResolvedValueOnce({
        buffers: {
          drums: { duration: 100, numberOfChannels: 2, length: 1000 },
          lead_guitar: { duration: 100, numberOfChannels: 2, length: 1000 },
          rhythm_guitar: { duration: 100, numberOfChannels: 2, length: 1000 },
        },
        waveforms: {
          drums: new Float32Array(8),
          lead_guitar: new Float32Array(8),
          rhythm_guitar: new Float32Array(8),
        },
        duration: 100,
      })
      .mockReturnValueOnce(deferredPromise);

    const renderSplit = () =>
      RenderMultiTrack('job-split', undefined, null, 0, METRONOME, splitStems, 'tok-split');

    renderSplit();
    await Promise.resolve();
    await Promise.resolve();

    // First call loaded ONLY the 3 active split stems; deferred guitar waits briefly so Play has 0 contention.
    expect(mockLoadAndDecodeStems).toHaveBeenCalledTimes(1);
    const firstBatch = mockLoadAndDecodeStems.mock.calls[0]![3] as readonly StemMetadata[];
    expect(firstBatch.map((s) => s.id)).toEqual(['drums', 'lead_guitar', 'rhythm_guitar']);

    // Mixer is already usable and Play starts immediately before deferred guitar even kicks off!
    const ready = renderSplit();
    expect(ready.isLoading).toBe(false);
    ready.play();
    expect(renderSplit().isPlaying).toBe(true);
    const startsBeforeDeferred = FakeAudioContext.instances[0]!.starts.length;
    expect(startsBeforeDeferred).toBe(3);

    // Advance past the 250 ms settle window -> deferred combined guitar starts loading in background.
    vi.advanceTimersByTime(260);
    expect(mockLoadAndDecodeStems).toHaveBeenCalledTimes(2);
    const secondBatch = mockLoadAndDecodeStems.mock.calls[1]![3] as readonly StemMetadata[];
    expect(secondBatch.map((s) => s.id)).toEqual(['guitar']);

    // Deferred combined guitar finishes in the background (while still in split mode -> no restart).
    resolveDeferred({
      buffers: { guitar: { duration: 100, numberOfChannels: 2, length: 1000 } },
      waveforms: { guitar: new Float32Array(8) },
      duration: 100,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(FakeAudioContext.instances[0]!.starts.length).toBe(startsBeforeDeferred);

    // User later toggles to Combined mode while playing -> playback seamlessly restarts to attach guitar!
    renderSplit().setGuitarMode('combined');
    renderSplit();
    expect(FakeAudioContext.instances[0]!.starts.length).toBeGreaterThan(startsBeforeDeferred);
  });
});
