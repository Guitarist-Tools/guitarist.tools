import { afterEach, expect, it, vi } from 'vitest';
import { makeMetronome } from '../domain/studies';
import { scheduleCallResponseCycle } from './callResponseSynth';
import { triggerMetronomeClick } from './clickSynth';

vi.mock('./clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('mutes the queued call and response independently of the count-in and keeps the triplet grid', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  const bus = () => ({
    gain: { value: 1, setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
    connect: vi.fn(), disconnect: vi.fn(),
  });
  const main = bus(), clicks = bus();
  const ctx = {
    currentTime: 0,
    createGain: vi.fn().mockReturnValueOnce(main).mockReturnValueOnce(clicks),
  } as unknown as AudioContext;
  const round = scheduleCallResponseCycle({
    ctx, bpm: 120, bars: 1, slots: [], accentSlots: [], includeCountIn: true,
    clickEnabled: false, clickSound: 'cowbell',
    clickPattern: { ...makeMetronome('guitar', 'Triplet', 'cowbell'), note: 'eighth-triplet' },
  });
  const calls = vi.mocked(triggerMetronomeClick).mock.calls;
  expect(calls.filter(([, node]) => Object.is(node, main))).toHaveLength(4);
  const queued = calls.filter(([, node]) => Object.is(node, clicks));
  expect(queued).toHaveLength(24);
  expect(round.pulses).toHaveLength(24);
  round.pulses.forEach(({ bar, tick, time }, i) => {
    expect(bar).toBe(Math.floor(i / 12));
    expect(tick).toBe(i % 12 * 8);
    expect(time).toBeCloseTo(2.08 + i / 6);
    expect(queued[i]![2]).toBe(time);
  });
  expect(clicks.gain.value).toBe(0);
  round.setClick(true);
  expect(clicks.gain.value).toBe(1);
  round.setClick(false);
  expect(clicks.gain.value).toBe(0);
  expect(main.gain.value).toBe(1);
  expect(calls).toHaveLength(28);
  round.cancel();
  expect(vi.getTimerCount()).toBe(0);
  expect(clicks.disconnect).toHaveBeenCalledOnce();
  expect(main.disconnect).toHaveBeenCalledOnce();
});
