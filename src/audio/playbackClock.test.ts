import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acquireAudioInputLease,
  audioOutputTime,
  hasAudioInputLease,
  isAudioContextRetired,
  OutputCues,
  retireStalledAudioContext,
  watchAudioClock,
} from './playbackClock';

describe('visual cues on the output clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.advanceTimersByTime(1000);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('projects the hardware timestamp without adding its latency again', () => {
    const ctx = {
      currentTime: 90, baseLatency: .01, outputLatency: .04,
      getOutputTimestamp: () => ({ contextTime: 89.8, performanceTime: performance.now() - 10 }),
    } as AudioContext;
    expect(audioOutputTime(ctx)).toBeCloseTo(89.81);
  });

  it('falls back to reported latency for absent, cold or stale timestamps', () => {
    const ctx = { currentTime: 90, baseLatency: .01, outputLatency: .04 } as AudioContext;
    expect(audioOutputTime(ctx)).toBeCloseTo(89.95);
    ctx.getOutputTimestamp = () => ({ contextTime: 0, performanceTime: 0 });
    expect(audioOutputTime(ctx)).toBeCloseTo(89.95);
    ctx.getOutputTimestamp = () => ({ contextTime: 12, performanceTime: performance.now() - 900 });
    expect(audioOutputTime(ctx)).toBeCloseTo(89.95);
    ctx.getOutputTimestamp = () => { throw new Error('Unavailable during route change'); };
    expect(audioOutputTime(ctx)).toBeCloseTo(89.95);
  });

  it('allows a delayed resume after background timers were suspended', () => {
    const ctx = { state: 'running', currentTime: 30, resume: vi.fn(async () => {}) };
    const stalled = watchAudioClock(ctx as unknown as AudioContext);
    vi.advanceTimersByTime(90_000);
    ctx.state = 'interrupted';
    expect(stalled()).toBe(false);
    vi.advanceTimersByTime(500);
    expect(stalled()).toBe(false);
    expect(ctx.resume).toHaveBeenCalledOnce();
    ctx.state = 'running';
    ctx.currentTime += .01;
    expect(stalled()).toBe(false);
    vi.advanceTimersByTime(800);
    expect(stalled()).toBe(true);
  });

  it('keeps simultaneous and overdue cues in order when latency drops', () => {
    const ctx = { get currentTime() { return performance.now() / 1000; }, outputLatency: .30 };
    const cues = new OutputCues();
    const seen: number[] = [];
    cues.schedule(ctx as AudioContext, 1.185, () => seen.push(2));
    cues.schedule(ctx as AudioContext, 1.06, () => seen.push(1));
    cues.schedule(ctx as AudioContext, 1.185, () => seen.push(3));
    vi.advanceTimersByTime(210);
    expect(seen).toEqual([]);
    ctx.outputLatency = .02;
    vi.advanceTimersByTime(25);
    expect(seen).toEqual([1, 2, 3]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits for audio to start and tracks changes in output delay while a cue is pending', () => {
    const timers = new OutputCues();
    const cue = vi.fn();
    let latency = 0;
    const ctx = {
      get currentTime() { return Math.max(0, performance.now() - 1160) / 1000; },
      getOutputTimestamp() {
        return { contextTime: Math.max(0, ctx.currentTime - latency), performanceTime: performance.now() };
      },
    } as AudioContext;
    timers.schedule(ctx, .06, cue);
    vi.advanceTimersByTime(210);
    expect(cue).not.toHaveBeenCalled();
    latency = .04;
    vi.advanceTimersByTime(45);
    expect(cue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10);
    expect(cue).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tracks advancing contextTime when WebKit performanceTime skews after system sleep', () => {
    // Simulate macOS WKWebView after sleep/wake: CoreAudio mHostTime (`performanceTime`) is
    // skewed by -45s relative to `performance.now()`, and WebKit omits `outputLatency`.
    let currentTime = 90;
    let hwContextTime = 89.82;
    const ctx = {
      get currentTime() { return currentTime; },
      getOutputTimestamp: () => ({
        contextTime: hwContextTime,
        performanceTime: performance.now() - 45_000,
      }),
    } as AudioContext;

    expect(audioOutputTime(ctx)).toBeCloseTo(89.82, 2);
    vi.advanceTimersByTime(15);
    currentTime = 90.015;
    expect(audioOutputTime(ctx)).toBeCloseTo(89.835, 2);
    vi.advanceTimersByTime(25);
    currentTime = 90.04;
    hwContextTime = 89.86;
    expect(audioOutputTime(ctx)).toBeCloseTo(89.86, 2);
  });

  it('interpolates smoothly across coarse 48 ms hardware callback steps without projecting frozen clocks', () => {
    let currentTime = 10.12;
    let hwContextTime = 10.0;
    let stampPerf = performance.now();
    const ctx = {
      get currentTime() { return currentTime; },
      getOutputTimestamp: () => ({ contextTime: hwContextTime, performanceTime: stampPerf }),
    } as AudioContext;

    expect(audioOutputTime(ctx)).toBeCloseTo(10.0, 3);
    vi.advanceTimersByTime(48);
    currentTime = 10.168;
    hwContextTime = 10.048;
    stampPerf = performance.now();
    expect(audioOutputTime(ctx)).toBeCloseTo(10.048, 3);

    // 36 ms into the next 48 ms callback period: interpolates smoothly past the old 20 ms cap.
    vi.advanceTimersByTime(36);
    currentTime = 10.204;
    expect(audioOutputTime(ctx)).toBeCloseTo(10.084, 3);
  });

  it('flags a stall if a running hardware timestamp drops back to 0, while tolerating permanent 0 timestamps', () => {
    // Privacy/headless environments that always report 0 must never false-trigger while currentTime advances.
    const zeroCtx = {
      state: 'running',
      currentTime: 5,
      getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }),
    } as unknown as AudioContext;
    const zeroStalled = watchAudioClock(zeroCtx);
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(100);
      (zeroCtx as { currentTime: number }).currentTime += 0.1;
      expect(zeroStalled()).toBe(false);
    }

    // A context that previously reported live hardware positions and then drops to 0 has lost its audio sink.
    let sinkTime = 12.4;
    const droppedCtx = {
      state: 'running',
      currentTime: 12.5,
      getOutputTimestamp: () => ({ contextTime: sinkTime, performanceTime: performance.now() }),
    } as unknown as AudioContext;
    const droppedStalled = watchAudioClock(droppedCtx);
    expect(droppedStalled()).toBe(false);
    vi.advanceTimersByTime(100);
    (droppedCtx as { currentTime: number }).currentTime += 0.1;
    sinkTime = 0;
    expect(droppedStalled()).toBe(false);
    vi.advanceTimersByTime(760);
    (droppedCtx as { currentTime: number }).currentTime += 0.76;
    expect(droppedStalled()).toBe(true);
  });

  it('retires a stalled shared AudioContext only when no live MediaStream input lease holds it', () => {
    const close = vi.fn(async () => {});
    const ctx = { state: 'running', close } as unknown as AudioContext;
    const release = acquireAudioInputLease(ctx);
    expect(hasAudioInputLease(ctx)).toBe(true);
    expect(retireStalledAudioContext(ctx)).toBe(false);
    expect(close).not.toHaveBeenCalled();

    release();
    expect(hasAudioInputLease(ctx)).toBe(false);
    expect(retireStalledAudioContext(ctx)).toBe(true);
    expect(isAudioContextRetired(ctx)).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });

  it('getSharedAudioContext replaces a retired context even before async close() flips state', async () => {
    const created: Array<{ state: string; close: ReturnType<typeof vi.fn> }> = [];
    class FakeAudioContext {
      state = 'running';
      close = vi.fn(() => new Promise<void>(() => {})); // never settles synchronously
      constructor() {
        created.push(this);
      }
    }
    vi.stubGlobal('window', { setTimeout, clearTimeout, AudioContext: FakeAudioContext });
    vi.resetModules();
    const { getSharedAudioContext } = await import('./audioContext');
    const { retireStalledAudioContext: retire } = await import('./playbackClock');

    const first = getSharedAudioContext();
    expect(retire(first)).toBe(true);
    expect(first.state).toBe('running');
    const second = getSharedAudioContext();
    expect(second).not.toBe(first);
    expect(created).toHaveLength(2);
  });
});
