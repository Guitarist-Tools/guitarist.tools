import { afterEach, describe, expect, it, vi } from 'vitest';
import { triggerMetronomeClick } from '../audio/clickSynth';
import { buildFixedBeats } from './beatMapMath';
import { TrackBeatScheduler } from './trackBeatScheduler';
import type { SmartMetronomeSettings } from './types';

vi.mock('../audio/clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

function startClock(settings: Partial<SmartMetronomeSettings> = {}, rate = 1) {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const ctx = {
    currentTime: 0,
    createGain: () => ({
      connect: vi.fn(), disconnect: vi.fn(),
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() },
    }),
    createDynamicsCompressor: () => ({
      connect: vi.fn(), disconnect: vi.fn(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {},
    }),
  };
  const clicks: { time: number; active: boolean; beat: boolean }[] = [];
  vi.mocked(triggerMetronomeClick).mockImplementation((_ctx, _dest, time, _gain, _sound, _accent, beat) => {
    const click = { time, active: true, beat };
    clicks.push(click);
    return { disconnect: () => { click.active = false; } } as GainNode;
  });
  const scheduler = new TrackBeatScheduler({
    enabled: true, volume: 1, soundType: 'woodblock', accentDownbeat: true, subdivision: 1, ...settings,
  });
  const change = (firstDownbeat: number) => scheduler.setEffectiveBeats(
    buildFixedBeats({ firstDownbeat, bpm: 300, beatsPerBar: 4, beatUnit: 4 }, 2),
  );
  change(0.1);
  scheduler.start(ctx as unknown as AudioContext, 0, 0, null, 2, undefined, rate);
  const advance = (ms: number) => {
    for (let i = 0; i < ms; i++) {
      ctx.currentTime += 0.001;
      vi.advanceTimersByTime(1);
    }
  };
  return { scheduler, change, advance, audible: () => clicks.filter(click => click.active) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('TrackBeatScheduler', () => {
  it.each([0.04, 0.17])('replaces a queued click immediately when beat one moves to %s', first => {
    const { change, advance, audible, scheduler } = startClock();
    advance(10);
    change(first);
    advance(100);
    expect(audible().map(c => c.time)).toEqual([first]);
    scheduler.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a sounding click and prevents a second attack on a small late edit', () => {
    const { change, advance, audible, scheduler } = startClock();
    advance(105);
    change(0.11);
    advance(150);
    expect(audible().map(c => c.time)).toEqual([0.1, 0.31]);
    scheduler.stop();
    expect(audible().map(c => c.time)).toEqual([0.1]);
  });

  it('preserves real beats when triplets would exceed the click density limit', () => {
    const { advance, audible, scheduler } = startClock({ subdivision: 3 }, 1.25);
    scheduler.setEffectiveBeats(Array.from({ length: 7 }, (_, i) => ({
      time: 0.06 + i * 0.16, barIndex: 0, beatInBar: i + 1, isDownbeat: i === 0,
      localBpm: 375, beatsPerBar: 7, beatUnit: 8,
    })));
    advance(400);
    expect(audible().filter(c => c.beat).map(c => Math.round(c.time * 1000))).toEqual([48, 176, 304, 432]);
    scheduler.stop();
  });

  it('keeps evenly spaced clicks exactly at the 45 ms limit', () => {
    const { advance, audible, scheduler } = startClock({ subdivision: 4 }, 1.25);
    scheduler.setEffectiveBeats(Array.from({ length: 8 }, (_, i) => ({
      time: i * 0.225, barIndex: 0, beatInBar: i + 1, isDownbeat: i === 0,
      localBpm: 60 / 0.225, beatsPerBar: 8, beatUnit: 8,
    })));
    advance(1200);
    expect(audible().map(c => Math.round(c.time * 1000))).toEqual(Array.from({ length: 29 }, (_, i) => i * 45));
    scheduler.stop();
  });
});
