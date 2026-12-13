import { expect, it, vi } from 'vitest';
import { makeMetronome } from '../domain/studies';
import { triggerMetronomeClick } from './clickSynth';
import { playTrainerPulses } from './trainerPulse';

vi.mock('./clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

it('keeps dotted quarters continuous through eighth-note scoring slots and displays silent dots', () => {
  const pattern = { ...makeMetronome('guitar', 'Dotted', 'cowbell'), note: 'dotted-quarter' as const };
  const cues: number[] = [];
  // Two 4/4 bars at 120 BPM, scheduled one strumming slot at a time.
  for (let i = 0; i < 16; i++) {
    playTrainerPulses({} as AudioContext, {} as AudioNode, pattern, 4, i / 4, 0.5,
      i % 8 * 12, 12, Math.floor(i / 8), 0.4, ({ bar, tick }, time) => {
        expect(time).toBe(2 * bar + tick / 48);
        cues.push(time);
      });
  }
  expect(cues).toEqual(Array.from({ length: 16 }, (_, i) => i / 4));
  expect(vi.mocked(triggerMetronomeClick).mock.calls.map(call => call[2])).toEqual([0, .75, 1.5, 2.25, 3, 3.75]);
});
