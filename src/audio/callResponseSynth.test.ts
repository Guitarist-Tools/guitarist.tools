import { afterEach, expect, it, vi } from 'vitest';
import { makeMetronome } from '../domain/studies';
import { withStudyGroups } from '../domain/studyMetronome';
import { scheduleCallResponseCycle } from './callResponseSynth';
import { triggerMetronomeClick } from './clickSynth';

vi.mock('./clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function mockTransport() {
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
  return { ctx, main, clicks };
}

it('anchors the response window to the audible click without shifting scheduled audio', () => {
  const { ctx } = mockTransport();
  vi.advanceTimersByTime(100);
  Object.assign(ctx, {
    currentTime: 5, baseLatency: 0.02, outputLatency: 0.08,
    getOutputTimestamp: () => ({ contextTime: 4.84, performanceTime: performance.now() }),
  });
  const round = scheduleCallResponseCycle({
    ctx, bpm: 120, bars: 1, slots: [], accentSlots: [], includeCountIn: true,
    clickEnabled: true, clickSound: 'synth',
  });
  expect(round.responseStartAudio).toBeCloseTo(9.08);
  expect(round.responseStartPerfMs - performance.now()).toBeCloseTo(4240);
  round.cancel();
});

it('uses the split tones throughout the count-in, call and response unless a local pattern links them', () => {
  const { ctx } = mockTransport();
  const opts = {
    ctx, bpm: 120, bars: 1, slots: [], accentSlots: [], includeCountIn: true,
    clickEnabled: true, clickSound: 'clave-low', accentSound: 'clave-african',
  } as const;
  const clicks = vi.mocked(triggerMetronomeClick);
  scheduleCallResponseCycle(opts).cancel();
  expect(clicks.mock.calls.map(call => call[4])).toEqual(
    Array(3).fill(['clave-african', 'clave-low', 'clave-low', 'clave-low']).flat(),
  );
  clicks.mockClear();
  const silent = withStudyGroups(makeMetronome('guitar', 'Muted', 'clave-warm'),
    { beats: 4, unit: 4, groups: [1, 1, 1, 1] }, '0');
  scheduleCallResponseCycle({ ...opts, ctx: mockTransport().ctx, clickPattern: silent }).cancel();
  expect(clicks.mock.calls.map(call => call[4])).toEqual(Array(4).fill('clave-warm'));
});

it('mutes the queued call and response independently of the count-in and keeps the triplet grid', () => {
  const { ctx, main, clicks } = mockTransport();
  const round = scheduleCallResponseCycle({
    ctx, bpm: 120, bars: 1, slots: [], accentSlots: [], includeCountIn: true,
    clickEnabled: false, clickSound: 'cowbell',
    clickPattern: { ...makeMetronome('guitar', 'Triplet', 'cowbell'), note: 'eighth-triplet' },
  });
  const calls = vi.mocked(triggerMetronomeClick).mock.calls;
  const count = calls.filter(([, node]) => Object.is(node, main));
  expect(count).toHaveLength(12);
  count.forEach(([, , time], i) => expect(time).toBeCloseTo(0.08 + i / 6));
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
  expect(calls).toHaveLength(36);
  round.cancel();
  expect(vi.getTimerCount()).toBe(0);
  expect(clicks.disconnect).toHaveBeenCalledOnce();
  expect(main.disconnect).toHaveBeenCalledOnce();
});

it.each([
  { groups: [3, 1], beats: [0, 3], accents: [true, true] },
  { groups: 'x' as const, beats: [0, 1, 2, 3], accents: [false, false, false, false] },
  { groups: '0' as const, beats: [0, 1, 2, 3], accents: [true, false, false, false] },
])('keeps a full, audible count-in with grouping $groups and Click off', ({ groups, beats, accents }) => {
  const { ctx, main } = mockTransport();
  const pattern = withStudyGroups(makeMetronome('guitar', 'Call', 'synth'),
    { beats: 4, unit: 4, groups: [1, 1, 1, 1] }, groups);
  const round = scheduleCallResponseCycle({
    ctx, bpm: 120, bars: 2, slots: [], accentSlots: [], includeCountIn: true,
    clickEnabled: false, clickSound: 'synth', clickPattern: pattern,
  });
  const count = vi.mocked(triggerMetronomeClick).mock.calls.filter(([, bus]) => Object.is(bus, main));
  expect(count.map(call => call[2])).toEqual(beats.map(beat => expect.closeTo(0.08 + beat / 2)));
  expect(count.map(call => call[5])).toEqual(accents);
  expect(round.callStartAudio).toBeCloseTo(2.08);
  expect(round.responseStartAudio).toBeCloseTo(6.08);
  round.cancel();
});
