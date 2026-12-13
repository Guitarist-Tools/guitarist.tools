import { afterEach, expect, it, vi } from 'vitest';
import { SEVEN_EIGHT_RIFF } from '../domain/displacement';
import { DisplacementScore } from '../domain/displacementPlayback';
import { makeMetronome } from '../domain/studies';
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

it('schedules 7/8 calls on the audio clock with silent responses, independent click and immediate stop', () => {
  const { ctx, main, pulse, backing, advance } = mockTransport();
  const player = startDisplacementPlayer(
    { ...SEVEN_EIGHT_RIFF, mode: 'echo' }, 120, 'woodblock', false, new DisplacementScore(), vi.fn(),
  );
  expect(pulse.gain.value).toBe(0);
  expect(triggerMetronomeClick).toHaveBeenCalledWith(ctx, main, expect.closeTo(0.08), 0.5, 'woodblock', true, true);
  player.setClick(true);
  expect(pulse.gain.value).toBe(1);
  advance(5300);
  const clicks = vi.mocked(triggerMetronomeClick).mock.calls;
  const guitar = vi.mocked(triggerCallGuitarChug).mock.calls;
  expect(clicks).toHaveLength(22);
  clicks.forEach(([, , time], index) => expect(time).toBeCloseTo(0.08 + index * 0.25, 8));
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
  expect(clicks.filter(([, bus]) => Object.is(bus, main))).toHaveLength(7);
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
