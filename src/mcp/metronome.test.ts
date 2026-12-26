import { expect, it } from 'vitest';
import { CLAVE_SOUNDS } from '../domain/types';
import { createInitialPracticeData, normalizePracticeData } from '../state/storage';
import { getMetronome, setMetronome } from './metronome';

it.each(CLAVE_SOUNDS)('offers %s and retains it through a settings reload', sound => {
  const data = createInitialPracticeData();
  expect(getMetronome(data).choices.sounds).toContain(sound);
  const updated = setMetronome(data, { sound });
  expect(getMetronome(normalizePracticeData(JSON.parse(JSON.stringify(updated)))).sound).toBe(sound);
});

it('persists a separate accent until explicitly linked, including when both tones match', () => {
  const initial = createInitialPracticeData();
  expect(getMetronome(initial).accentSound).toBeNull();
  const split = setMetronome(initial, { sound: 'clave-low', accentSound: 'clave-african' });
  const saved = normalizePracticeData(JSON.parse(JSON.stringify(split)));
  const matching = setMetronome(saved, { sound: 'clave-african' });
  expect(getMetronome(setMetronome(matching, { sound: 'synth' }))).toMatchObject({
    sound: 'synth', accentSound: 'clave-african',
  });
  expect(getMetronome(setMetronome(saved, { accentSound: null }))).toMatchObject({ sound: 'clave-low', accentSound: null });
  expect(() => setMetronome(saved, { accentSound: 'invalid' })).toThrow('Choose accentSound');
  const corrupted = JSON.parse(JSON.stringify({ ...saved, metronomeAccentSound: 'invalid' }));
  expect(normalizePracticeData(corrupted).metronomeAccentSound).toBeUndefined();
});

it('rejects unsupported sounds and falls back to wood for corrupt stored settings', () => {
  const data = createInitialPracticeData();
  expect(() => setMetronome(data, { sound: 'clave' })).toThrow('Choose sound');
  const invalid = JSON.parse(JSON.stringify({ ...data, metronomeSound: 'clave' }));
  expect(normalizePracticeData(invalid).metronomeSound).toBe('woodblock');
});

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
