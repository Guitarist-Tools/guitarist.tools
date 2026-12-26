import { OutputCues } from './playbackClock';
import { expect, it, vi } from 'vitest';
import { makeMetronome } from '../domain/studies';
import { withStudyGroups } from '../domain/studyMetronome';
import { nativeRhythmPulses } from './nativeRhythmPulses';
import { studioPulses } from '../domain/studioMetronome';
import { triggerMetronomeClick } from './clickSynth';
import { fourBeatPattern, playTrainerPulses, trainerMeter, trainerPulseDisplay, trainerPulses } from './trainerPulse';

vi.mock('./clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

it('waits for the output device if its delay increases after a pulse is queued', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  try {
    const ctx = { get currentTime() { return performance.now() / 1000; }, outputLatency: 0.05 };
    const timers = new OutputCues();
    const show = vi.fn();
    const pulse = { bar: 0, tick: 12 };
    trainerPulseDisplay(timers, show, ctx as AudioContext)(pulse, 0.25);
    ctx.outputLatency = 0.15;
    vi.advanceTimersByTime(350);
    expect(show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(55);
    expect(show).toHaveBeenCalledExactlyOnceWith(pulse);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('plays x with a single unaccented voice in web and native trainers', () => {
  const meter = { beats: 4, unit: 4, groups: [1, 1, 1, 1] };
  const p = withStudyGroups(makeMetronome('guitar', 'Pulse', 'woodblock'), meter, [3, 1]);
  const full = withStudyGroups(p, meter, 'x');
  playTrainerPulses({} as AudioContext, {} as AudioNode, full, 4, 0, 0.5, 0, 96, 0);
  const clicks = vi.mocked(triggerMetronomeClick);
  expect(clicks.mock.calls.map(call => call.slice(3))).toEqual(Array(4).fill([0.4, 'woodblock', false, true]));
  clicks.mockClear();
  expect(nativeRhythmPulses(full).filter(Boolean)).toEqual([2, 2, 2, 2]);
});

it('uses the custom grouping for this meter without changing the phrase or its timing', () => {
  const pattern = { ...makeMetronome('guitar', 'Odd meter', 'woodblock'), groupsByMeter: { '7/8': [3, 2, 2] } };
  const phrase = { beats: 7, unit: 8, groups: [2, 2, 3] };
  expect(trainerPulses(pattern, phrase, 0).filter(p => p.state === 'accent').map(p => p.tick))
    .toEqual([0, 36, 60]);
  expect(phrase.groups).toEqual([2, 2, 3]);
  expect(trainerMeter(4, 2, pattern)).toEqual(trainerMeter(4, 2));
});

it('keeps interval accents in phase across the Studio and trainer clocks', () => {
  const pattern = { ...makeMetronome('guitar', 'Grouped', 'synth'), accent: 2 as const, groupsByMeter: { '4/4': [2, 1, 1] } };
  expect(trainerMeter(4, 1, pattern)).toMatchObject({ elapsedTicks: 96, elapsedGroups: 3 });
  const pulses = trainerPulses(pattern, 4, 1);
  expect(pulses.map(p => p.state)).toEqual(['normal', 'normal', 'accent', 'normal']);
  expect(studioPulses(fourBeatPattern(pattern)!, 1)).toEqual(pulses);
});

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

it('uses identical offbeats on web and native for the same eighth-note grid', () => {
  const pattern = { ...makeMetronome('guitar', 'Eighths', 'clave-low', 'clave-african'),
    note: 'eighth' as const, accent: 'bar' as const };
  const clicks = vi.mocked(triggerMetronomeClick);
  clicks.mockClear();
  playTrainerPulses({} as AudioContext, {} as AudioNode, pattern, 4, 0, 0.5, 0, 96, 0);
  const web = clicks.mock.calls.map(([, , time, volume, tone, accent, beat]) => {
    expect(volume).toBe(0.4);
    expect(tone).toBe(accent ? 'clave-african' : 'clave-low');
    return [time * 48, accent ? 3 : beat ? 2 : 1];
  });
  expect(web).toEqual([[0, 3], [12, 2], [24, 2], [36, 2], [48, 2], [60, 2], [72, 2], [84, 2]]);
  expect(nativeRhythmPulses(pattern).flatMap((level, tick) => level ? [[tick, level]] : [])).toEqual(web);
});
