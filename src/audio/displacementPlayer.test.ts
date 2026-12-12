import { afterEach, expect, it, vi } from 'vitest';
import { SEVEN_EIGHT_RIFF } from '../domain/displacement';
import { DisplacementScore } from '../domain/displacementPlayback';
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

it('schedules 7/8 calls on the audio clock with silent responses, independent click and immediate stop', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setInterval, clearInterval });
  const node = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() });
  const main = node();
  const pulse = node();
  const ctx = {
    currentTime: 0,
    destination: {},
    createGain: vi.fn().mockReturnValueOnce(main).mockReturnValueOnce(pulse),
  };
  vi.mocked(getSharedAudioContext).mockReturnValue(ctx as unknown as AudioContext);
  const player = startDisplacementPlayer(
    { ...SEVEN_EIGHT_RIFF, mode: 'echo' }, 120, 'woodblock', false, new DisplacementScore(), vi.fn(),
  );
  expect(pulse.gain.value).toBe(0);
  expect(triggerMetronomeClick).toHaveBeenCalledWith(ctx, main, expect.closeTo(0.08), 0.5, 'woodblock', true, true);
  player.setClick(true);
  expect(pulse.gain.value).toBe(1);
  for (let ms = 20; ms <= 5300; ms += 20) {
    ctx.currentTime = ms / 1000;
    vi.advanceTimersByTime(20);
  }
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
  ctx.currentTime = 12;
  vi.advanceTimersByTime(7000);
  expect(triggerMetronomeClick).toHaveBeenCalledTimes(22);
  expect(triggerCallGuitarChug).toHaveBeenCalledTimes(9);
});
