import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DISPLACEMENT,
  normalizeDisplacementSettings,
  regroupPhrase,
  resizePhrase,
  SEVEN_EIGHT_RIFF,
  type PhraseMeter,
} from './displacement';
import { countLabel, createPhraseClock, DisplacementScore, PhraseGrader } from './displacementPlayback';
import { RHYTHM_PATTERNS } from './rhythm';

describe('rhythmic displacement', () => {
  it.each([
    ['4/4', 16, 2_000, 4],
    ['5/8', 10, 1_250, 5],
    ['7/8', 14, 1_750, 7],
  ] as const)('schedules exact %s bars at quarter note = 120 BPM', (meter, size, ms, beats) => {
    const settings = resizePhrase(DEFAULT_DISPLACEMENT, meter, 2);
    const clock = createPhraseClock(settings, 120);
    expect(clock.stepMs).toBe(125);
    expect(clock.barMs).toBe(ms);
    expect(clock.phraseMs).toBe(2 * ms);
    expect(clock.length).toBe(2 * size);
    expect(settings.steps.slice(0, size)).toEqual(settings.steps.slice(size));
    expect(Array.from({ length: size }, (_, i) => clock.stepAt(i)).filter((s) => s.click)).toHaveLength(beats);
    expect(clock.stepAt(-1).phase).toBe('count');
    expect(clock.stepAt(0).phase).toBe('play');
    expect(clock.stepAt(clock.length)).toEqual(clock.stepAt(0));
    expect(countLabel(settings, size)).toBe('1');
    expect(countLabel(settings, size - 1)).toBe(meter === '4/4' ? '4a' : `${beats}&`);
  });

  it('sanitizes unknown input and bounds the grid', () => {
    expect(normalizeDisplacementSettings(null)).toEqual(DEFAULT_DISPLACEMENT);
    const input = normalizeDisplacementSettings({
      meter: '5/8', grouping: '3+2+2', mode: 'wrong', bars: -2, steps: [9, 1, 2, 'hit'],
    });
    expect(input).toEqual({ meter: '5/8', grouping: '2+3', bars: 1, mode: 'loop', steps: [0, 1, 2, 0, 0, 0, 0, 0, 0, 0] });
    expect(createPhraseClock(input, NaN).stepMs).toBeCloseTo(15_000 / 90);
  });

  it('moves the 7/8 accents without changing the riff or either bar boundary', () => {
    const original = resizePhrase(SEVEN_EIGHT_RIFF, '7/8', 2);
    const regrouped = regroupPhrase(original, '3+2+2');
    const clock = createPhraseClock(regrouped, 120);
    expect(regrouped.steps.map(Boolean)).toEqual(original.steps.map(Boolean));
    expect(regrouped.steps.flatMap((s, i) => s === 2 ? [i] : [])).toEqual([0, 6, 10, 14, 20, 24]);
    expect(clock.stepAt(4)).toMatchObject({ chug: 1, click: 1, target: 1 });
    expect(clock.stepAt(6)).toMatchObject({ chug: 2, click: 2, target: 2 });
    expect(regroupPhrase(regrouped, '2+2+3')).toEqual(original);
    expect(resizePhrase(regrouped, '5/8', 2).steps[10]).toBe(2);
  });

  it('separates the click, played riff, and grading windows in loop and echo modes', () => {
    const loop = createPhraseClock(DEFAULT_DISPLACEMENT, 120);
    expect(loop.stepAt(0)).toMatchObject({ click: 2, chug: 0, target: 0 });
    expect(loop.stepAt(1)).toMatchObject({ click: 0, chug: 2, target: 2 });
    const phrase = { ...SEVEN_EIGHT_RIFF, mode: 'echo' as const };
    const clock = createPhraseClock(phrase, 120);
    expect(clock.stepAt(0)).toMatchObject({ phase: 'listen', click: 2, chug: 2, target: 0 });
    expect(clock.stepAt(14)).toMatchObject({ phase: 'play', click: 2, chug: 0, target: 2 });
    expect(clock.stepAt(28)).toEqual(clock.stepAt(0));

    const score = new DisplacementScore();
    const grader = new PhraseGrader(phrase, clock, score);
    grader.onset(5);
    grader.onset(clock.phraseMs - 18, true);
    grader.onset(clock.phraseMs + 19);
    grader.onset(clock.phraseMs + 125);
    grader.onset(clock.phraseMs + 3 * clock.stepMs + 45);
    grader.advance(2 * clock.phraseMs + 160);
    expect(score.snapshot(120)).toMatchObject({
      extras: 2, missed: 6,
      metrics: {
        hits: 2, attempts: 10, accuracyPct: 20, avgTimingOffsetMs: 13.5,
        completedCycles: 1, usedGuitarInput: true,
      },
    });
  });

  it('keeps late offsets for diagnostics without charging the same attack as an extra', () => {
    const phrase = SEVEN_EIGHT_RIFF;
    const score = new DisplacementScore();
    const take = new PhraseGrader(phrase, createPhraseClock(phrase, 75), score);
    take.onset(72);
    take.advance(310);
    expect(score.snapshot(75)).toMatchObject({
      metrics: { avgTimingOffsetMs: 72, attempts: 1, hits: 0 },
      missed: 1, extras: 0,
    });
  });

  it('accepts an early loop downbeat only once and keeps hits through stop/start', () => {
    const clock = createPhraseClock(SEVEN_EIGHT_RIFF, 120);
    const score = new DisplacementScore();
    const take = new PhraseGrader(SEVEN_EIGHT_RIFF, clock, score);
    take.onset(clock.phraseMs - 12);
    take.advance(clock.phraseMs + 220);
    expect(score.snapshot(120).metrics.hits).toBe(1);
    const next = new PhraseGrader(SEVEN_EIGHT_RIFF, clock, score);
    next.onset(10);
    next.advance(25, true);
    expect(score.snapshot(120).metrics.hits).toBe(2);
    score.reset();
    expect(score.snapshot(120).metrics.hits).toBeUndefined();
  });

  it('leaves the original Gallop targets intact across all meters', () => {
    for (const meter of ['4/4', '5/8', '7/8'] as PhraseMeter[]) {
      const phrase = resizePhrase(DEFAULT_DISPLACEMENT, meter, 1);
      createPhraseClock(phrase, 128).stepAt(0);
    }
    const coreIds = ['gallop', 'reverse-gallop', 'downpicking', 'sixteenths'];
    expect(
      coreIds.map((id) => RHYTHM_PATTERNS.find((p) => p.id === id)?.activeSlotsPerBeat),
    ).toEqual([[0, 2, 3], [0, 1, 2], [0, 2], [0, 1, 2, 3]]);
  });
});
