import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioOutputTime, OutputCues, watchAudioClock } from './playbackClock';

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
});
