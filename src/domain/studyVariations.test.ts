import { describe, expect, it } from 'vitest';
import { startSequence } from './chordSequenceDraft';
import { transposeSequence } from './chordTranspose';
import { fromSequence, makeRhythm, materialHeader, newStudy, reviseStudy, validateStudy, type Study } from './studies';
import { resolveStudy } from './studyTimeline';
import { playableVariation, prepareVariations, queueVariation, variationAt, withVariations, type VariationPlan } from './studyVariations';

function example(): Study {
  const base = { ...newStudy('guitar'), title: 'Cadence' };
  const sequence = startSequence('minor-ii-v', base.tuning, base.title, 24);
  return { ...base, harmony: { ...fromSequence(base, sequence), variationCycles: 2 } };
}

describe('progression variations', () => {
  it('keeps the written grips first and only saves the opt-in settings', () => {
    const study = example();
    const harmony = study.harmony!;
    const before = structuredClone(study);
    const plan = prepareVariations(harmony)!;
    expect(plan.rows.length).toBeGreaterThan(1);
    expect(plan.rows[0]).toBe(harmony.sequence);
    expect([0, 1, 2, 3, 2 * plan.rows.length].map(i => variationAt(plan, i))).toEqual([0, 0, 1, 1, 0]);
    expect(prepareVariations({ ...harmony, variationCycles: undefined })).toBeUndefined();
    for (const invalidCycles of [0, -2, 0.5, Number.POSITIVE_INFINITY, 1000]) {
      expect(prepareVariations({ ...harmony, variationCycles: invalidCycles })).toBeUndefined();
    }
    expect(prepareVariations({ ...harmony, voicingOptions: { strings: [] } })).toBeUndefined();
    expect(validateStudy({ ...study, harmony: { ...harmony, variationCycles: 0 } })).toBe(false);
    expect(validateStudy({ ...study, harmony: { ...harmony, variationCycles: 1.5 } })).toBe(false);
    expect(reviseStudy(study).value).toMatchObject({ harmony: { variationCycles: 2, source: harmony.source } });
    expect(study).toEqual(before);
  });

  it('tracks harmony phase inside a pass, across bar lines and in echo responses', () => {
    const study = example();
    study.harmony!.durations = [[1, 8], [1, 4]];
    study.echo = true;
    const plan = prepareVariations(study.harmony)!;
    const render = (pass: number) => withVariations(study, resolveStudy(study, pass), plan);
    const first = render(0);
    expect(first.occurrences.map(c => c.variation)).toEqual([0, 0, 0, 0, 1, 1]);
    expect(render(1).occurrences).toEqual(first.occurrences);
    expect(render(1).response).toBe(true);
    expect(render(2).occurrences[0]).toMatchObject({ index: 1, iteration: 2, variation: 1 });
    for (const frame of first.frames) {
      if (frame.occurrence === undefined) continue;
      const item = first.occurrences[frame.occurrence]!;
      expect(frame.pitches).toEqual(item.chord.pitches);
      expect(item.chord.frets).toEqual(plan.rows[item.variation!]!.chords[item.index]!.frets);
    }
  });

  it('allows holding a row and manually advancing it without changing previous cycles', () => {
    const plan = prepareVariations(example().harmony)!;
    const held = queueVariation(plan, 'hold', 1, 0);
    expect(variationAt(held, 15)).toBe(0);
    const next = queueVariation(held, 'next', 4, 0);
    expect(variationAt(next, 4)).toBe(0);
    expect(variationAt(next, 5)).toBe(1);
    expect(variationAt(next, 15)).toBe(1);
    const released = queueVariation(next, 'hold', 10, 8);
    expect(variationAt(released, 11)).toBe(1);
    expect(variationAt(released, 13)).toBe(2 % plan.rows.length);
    expect(variationAt(plan, 2)).toBe(1);
  });

  it('advances past an already-scheduled boundary on Next and preserves the queued row when followed by Hold', () => {
    const study = example();
    const oneCycle = prepareVariations({ ...study.harmony!, variationCycles: 1 })!;
    expect(oneCycle.rows.length).toBeGreaterThanOrEqual(3);
    // On cycles = 1, cycle 1 is already scheduled for row 1; Next must skip to row 2 immediately.
    const skippedOnOne = queueVariation(oneCycle, 'next', 0, 0);
    expect(variationAt(skippedOnOne, 0)).toBe(0);
    expect(variationAt(skippedOnOne, 1)).toBe(2 % oneCycle.rows.length);
    const skippedTwice = queueVariation(skippedOnOne, 'next', 0, 0);
    expect(variationAt(skippedTwice, 1)).toBe(3 % oneCycle.rows.length);

    // On cycles = 2, at the final cycle (through = 1), cycle 2 is already scheduled for row 1; Next skips to row 2.
    const twoCycles = prepareVariations(study.harmony)!;
    expect(variationAt(twoCycles, 2)).toBe(1);
    const skippedAtEnd = queueVariation(twoCycles, 'next', 1, 0);
    expect(variationAt(skippedAtEnd, 1)).toBe(0);
    expect(variationAt(skippedAtEnd, 2)).toBe(2 % twoCycles.rows.length);

    // Pressing Hold at the same boundary keeps the queued row from Next and holds it.
    const heldAtSameBoundary = queueVariation(skippedAtEnd, 'hold', 1, 0);
    expect(variationAt(heldAtSameBoundary, 1)).toBe(0);
    expect(variationAt(heldAtSameBoundary, 2)).toBe(2 % twoCycles.rows.length);
    expect(variationAt(heldAtSameBoundary, 10)).toBe(2 % twoCycles.rows.length);
  });

  it('falls back to original in playableVariation when transposition makes the scheduled row unplayable', () => {
    const study = example();
    const original = study.harmony!.sequence;
    // Construct a row with an open-string chord spanning frets 0 and 4 so transposing down/up fails shape mode if invalid,
    // or use a grip at fret 24 + 0 that cannot slide to any +1 semitone offset within 24 frets.
    const unplayableRow = {
      ...original,
      chords: original.chords.map((chord, index) => (
        index === 0 ? { ...chord, frets: [0, null, null, null, null, 24] } : chord
      )),
    };
    const plan: VariationPlan = {
      rows: [original, unplayableRow],
      cycles: 1,
      changes: [{ at: 0, row: 0, hold: false }],
    };
    expect(playableVariation(plan, 1, 0)).toBe(1);
    expect(playableVariation(plan, 1, 1)).toBe(0);
    expect(playableVariation(plan, 0, 1)).toBe(0);
  });

  it('shares the sounding key and grip with the saved variation and preserves the random melody', () => {
    const study = example();
    study.rotation = 5;
    study.rhythm = makeRhythm(study, 'Strum', 8);
    study.melody = { ...materialHeader('guitar', 'Notes'), kind: 'melody', mode: 'notes', values: [60, 64] };
    study.random = true;
    const plan = prepareVariations(study.harmony)!;
    const base = resolveStudy(study, 2, undefined, () => 0.9);
    const varied = withVariations(study, base, plan);
    const saved = transposeSequence(plan.rows[1]!, varied.offset, 'shape', 24)!;
    expect(varied.occurrences.map(c => c.chord.frets)).toEqual(saved.chords.map(c => c.frets));
    for (const [i, frame] of varied.frames.entries()) {
      expect(frame.at).toBe(base.frames[i]!.at);
      if (frame.attack) expect(frame.pitches!.at(-1)).toBe(64 + varied.offset);
      if (frame.occurrence !== undefined) {
        expect(frame.pitches!.slice(0, -1)).toEqual(varied.occurrences[frame.occurrence]!.chord.pitches);
      }
    }
  });
});
