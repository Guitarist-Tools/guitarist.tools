import { afterEach, describe, expect, it, vi } from 'vitest';
import { triggerMetronomeClick } from '../audio/clickSynth';
import { buildFixedBeats } from './beatMapMath';
import { TrackBeatScheduler } from './trackBeatScheduler';
import type { SmartMetronomeSettings } from './types';

vi.mock('../audio/clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

function startClock(settings: Partial<SmartMetronomeSettings> = {}, rate = 1) {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const limiter = { connect: vi.fn(), disconnect: vi.fn(), curve: new Float32Array() };
  const gain = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() };
  const ctx = {
    currentTime: 0,
    createGain: () => ({
      connect: vi.fn(), disconnect: vi.fn(),
      gain,
    }),
    createWaveShaper: () => limiter,
  };
  const clicks: { time: number; active: boolean; beat: boolean; sound: string; accent: boolean }[] = [];
  vi.mocked(triggerMetronomeClick).mockImplementation((_ctx, _dest, time, _gain, sound, accent, beat) => {
    const click = { time, active: true, beat, sound, accent };
    clicks.push(click);
    return { disconnect: () => { click.active = false; } } as GainNode;
  });
  const initial: SmartMetronomeSettings = {
    enabled: true, volume: 1, soundType: 'woodblock', accentDownbeat: true, subdivision: 1, ...settings,
  };
  const scheduler = new TrackBeatScheduler(initial);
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
  return { scheduler, change, advance, initial, gain, limiter, audible: () => clicks.filter(click => click.active) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('TrackBeatScheduler', () => {
  it('changes queued accents live, keeps the normal tone on subdivisions and can relink both tones', () => {
    const { scheduler, initial, advance, audible } = startClock({ soundType: 'clave-low', subdivision: 2 });
    scheduler.updateSettings({ ...initial, accentSound: 'clave-african' });
    advance(800);
    expect(audible().slice(0, 3)).toMatchObject([
      { sound: 'clave-african', accent: true, beat: true },
      { sound: 'clave-low', accent: false, beat: false },
      { sound: 'clave-low', accent: false, beat: true },
    ]);
    scheduler.updateSettings(initial);
    advance(100);
    expect(audible().filter(c => c.accent).map(c => c.sound)).toEqual(['clave-african', 'clave-low']);
    scheduler.stop();
  });

  it('passes normal clicks through at unity and limits boosted peaks without compressor lookahead', () => {
    const { scheduler, initial, gain, limiter } = startClock();
    const output = (sample: number, level: number) =>
      limiter.curve[Math.round((1 + sample * level) * (limiter.curve.length - 1) / 2)]!;
    const normal = gain.linearRampToValueAtTime.mock.calls[0]![0];
    expect(output(0.5, normal)).toBeCloseTo(0.5);
    expect(output(-0.5, normal)).toBeCloseTo(-0.5);
    scheduler.updateSettings({ ...initial, volume: 2 });
    const boosted = gain.setTargetAtTime.mock.calls[0]![0];
    expect(output(0.25, boosted)).toBeCloseTo(0.5);
    expect(output(0.65, boosted)).toBeGreaterThan(0.65);
    expect(output(0.65, boosted)).toBeLessThan(1);
    expect(output(-0.65, boosted)).toBeGreaterThan(-1);
    scheduler.stop();
  });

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
