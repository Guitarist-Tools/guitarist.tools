import { afterEach, expect, it, vi } from 'vitest';
import { SEVEN_EIGHT_RIFF } from '../domain/displacement';
import { DisplacementScore } from '../domain/displacementPlayback';
import { makeMetronome } from '../domain/studies';
import { withStudyGroups } from '../domain/studyMetronome';
import { getSharedAudioContext } from './audioContext';
import { triggerCallGuitarChug } from './callResponseSynth';
import { triggerMetronomeClick } from './clickSynth';
import { startDisplacementPlayer } from './displacementPlayer';

vi.mock('./audioContext', () => ({ getSharedAudioContext: vi.fn(), unlockAudioContextSynchronously: vi.fn() }));
vi.mock('./callResponseSynth', () => ({ triggerCallGuitarChug: vi.fn() }));
vi.mock('./clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function mockTransport() {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setInterval, clearInterval });
  const node = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() });
  const main = node();
  const pulse = node();
  const backing = node();
  const ctx = {
    currentTime: 0,
    destination: {},
    createGain: vi.fn().mockReturnValueOnce(main).mockReturnValueOnce(pulse).mockReturnValueOnce(backing),
  };
  vi.mocked(getSharedAudioContext).mockReturnValue(ctx as unknown as AudioContext);
  function advance(until: number) {
    while (ctx.currentTime < until / 1000) {
      ctx.currentTime = (Math.round(ctx.currentTime * 1000) + 20) / 1000;
      vi.advanceTimersByTime(20);
    }
  }
  return { ctx, main, pulse, backing, advance };
}

it('aligns the count, first cue and tap with the device timestamp without adding latency twice', () => {
  const { ctx, advance } = mockTransport();
  Object.assign(ctx, {
    baseLatency: 0.02, outputLatency: 0.07,
    getOutputTimestamp: () => ({ contextTime: ctx.currentTime - 0.18, performanceTime: performance.now() }),
  });
  const frame = vi.fn(), score = new DisplacementScore();
  const player = startDisplacementPlayer(SEVEN_EIGHT_RIFF, 120, 'woodblock', true, score, frame);
  advance(2000);
  expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'count', slot: 13 }));
  advance(2020);
  expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'play', slot: 0 }));
  player.onset(performance.now() - 10, false);
  advance(2300);
  expect(score.results[0]).toBe('tight');
  player.stop();
});

it('schedules 7/8 calls on the audio clock with silent responses, independent click and immediate stop', () => {
  const { ctx, main, pulse, backing, advance } = mockTransport();
  const player = startDisplacementPlayer(
    { ...SEVEN_EIGHT_RIFF, mode: 'echo' }, 120, 'woodblock', false, new DisplacementScore(), vi.fn(),
    undefined, true, 'clave-african',
  );
  expect(pulse.gain.value).toBe(0);
  expect(triggerMetronomeClick).toHaveBeenCalledWith(ctx, main, expect.closeTo(0.08), 0.5, 'clave-african', true, true);
  player.setClick(true);
  expect(pulse.gain.value).toBe(1);
  advance(5300);
  const clicks = vi.mocked(triggerMetronomeClick).mock.calls;
  const guitar = vi.mocked(triggerCallGuitarChug).mock.calls;
  expect(clicks).toHaveLength(22);
  clicks.forEach(([, , time, , tone, accent], index) => {
    expect(time).toBeCloseTo(0.08 + index * 0.25, 8);
    expect(tone).toBe(accent ? 'clave-african' : 'woodblock');
  });
  expect(guitar).toHaveLength(9);
  expect(guitar[0]![2]).toBeCloseTo(1.83, 8);
  expect(guitar[8]![2]).toBeCloseTo(5.33, 8);
  expect(guitar.some(([, , time]) => time >= 3.58 && time < 5.33)).toBe(false);

  player.stop();
  expect(main.disconnect).toHaveBeenCalledOnce();
  expect(pulse.disconnect).toHaveBeenCalledOnce();
  expect(backing.disconnect).toHaveBeenCalledOnce();
  ctx.currentTime = 12;
  vi.advanceTimersByTime(7000);
  expect(triggerMetronomeClick).toHaveBeenCalledTimes(22);
  expect(triggerCallGuitarChug).toHaveBeenCalledTimes(9);
});

it('follows 7/8 through echo scoring with a continuous triplet pulse and one count-in', () => {
  const { main, pulse, backing, advance } = mockTransport();
  const score = new DisplacementScore();
  const frame = vi.fn();
  const pattern = makeMetronome('guitar', 'Triplet', 'cowbell');
  const player = startDisplacementPlayer({ ...SEVEN_EIGHT_RIFF, mode: 'echo' }, 120, 'synth', true,
    score, frame, { ...pattern, note: 'eighth-triplet' });
  advance(2020);
  expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ bar: 0, phase: 'listen', slot: 1, metronomeTick: 8 }));
  player.setBacking(false);
  expect(backing.gain.value).toBe(0);
  expect(pulse.gain.value).toBe(1);
  advance(3580);
  player.onset(performance.now(), false);
  advance(5600);
  const clicks = vi.mocked(triggerMetronomeClick).mock.calls;
  const count = clicks.filter(([, bus]) => Object.is(bus, main));
  expect(count).toHaveLength(11);
  count.forEach(([, , time], i) => expect(time).toBeCloseTo(0.08 + i / 6, 8));
  const audible = clicks.filter(([, bus]) => Object.is(bus, pulse));
  expect(audible).toHaveLength(24);
  audible.forEach(([, , time, , voice], index) => {
    expect(time).toBeCloseTo(1.83 + index / 6, 8);
    expect(voice).toBe('cowbell');
  });
  expect(score.cycles).toBe(1);
  expect(score.results[0]).toBe('tight');
  player.stop();
});

it.each([
  { groups: [3, 2, 2], beats: [0, 3, 5], accents: [0, 3, 5] },
  { groups: '0' as const, beats: [0, 1, 2, 3, 4, 5, 6], accents: [0, 2, 4] },
])('keeps the written 7/8 count and entrance with grouping $groups and Click off', ({ groups, beats, accents }) => {
  const { main, pulse, advance } = mockTransport();
  const pattern = withStudyGroups(makeMetronome('guitar', 'Odd meter', 'synth'),
    { beats: 7, unit: 8, groups: [2, 2, 3] }, groups);
  const frame = vi.fn();
  const player = startDisplacementPlayer(
    SEVEN_EIGHT_RIFF, 120, 'woodblock', false, new DisplacementScore(), frame, pattern,
  );
  advance(1820);
  expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'count', slot: 13 }));
  advance(1840);
  expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'play', slot: 0, bar: 0 }));
  const count = vi.mocked(triggerMetronomeClick).mock.calls.filter(([, bus]) => Object.is(bus, main));
  expect(count.map(call => call[2])).toEqual(beats.map(beat => expect.closeTo(0.08 + beat / 4)));
  expect(count.map(call => call[5])).toEqual(beats.map(beat => accents.includes(beat)));
  expect(count.every(call => call[4] === 'synth')).toBe(true);
  expect(pulse.gain.value).toBe(0);
  expect(vi.mocked(triggerCallGuitarChug).mock.calls[0]![2]).toBeCloseTo(1.83);
  player.stop();
});
