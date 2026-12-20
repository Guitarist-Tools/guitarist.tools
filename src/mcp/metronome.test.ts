import { expect, it } from 'vitest';
import { createInitialPracticeData } from '../state/storage';
import { getMetronome, setMetronome } from './metronome';

it('keeps custom Studio groups through note and pulse changes and clears them on a new meter', () => {
  const data = createInitialPracticeData();
  const tools = data.exercisePrefs.tools;
  const metronomePattern = { ...tools.metronomePattern, meter: '7/8', note: 'eighth', groups: [3, 2, 2] } as const;
  const start = { ...data, exercisePrefs: { ...data.exercisePrefs, tools: { ...tools, metronomePattern } } };
  const changed = setMetronome(start, { note: 'sixteenth', accent: 1, resetPulses: true });
  expect(getMetronome(changed).groups).toEqual([3, 2, 2]);
  expect(getMetronome(changed).pulses.filter(pulse => pulse.state === 'accent').map(pulse => pulse.tick))
    .toEqual([0, 36, 60]);
  const next = setMetronome(changed, { meter: '7/4' });
  expect(next.exercisePrefs.tools.metronomePattern.groups).toBeUndefined();
  expect(getMetronome(next).groups).toEqual([1, 1, 1, 1, 1, 1, 1]);
});
