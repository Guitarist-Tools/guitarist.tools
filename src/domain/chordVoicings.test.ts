import { describe, expect, it } from 'vitest';
import {
  CHORD_QUALITIES, DEFAULT_CHORD_SPEC, chordShapeDistance, findChordVoicings, formatChordSymbol, isChordShapeValid,
  type ChordShape, type ChordSpec,
} from './chordVoicings';
import { matchShapeChoices } from './chordShapeGroups';
import {
  DEFAULT_GUITAR_TUNING_CONFIG as guitar, getDefaultTuningForStringCount, getTuningConfigByPresetId,
  type GuitarTuningConfig,
} from './tuning';

function pitches(shape: ChordShape, tuning: GuitarTuningConfig = guitar): number[] {
  return shape.frets.flatMap((f, i) => f === null ? [] : [f + tuning.midiNotes[i]!]).sort((a, b) => a - b);
}

describe('tuning-aware chord shapes', () => {
  it('keeps F in the bass for both close and spread D minor inversions', () => {
    const first: ChordSpec = { ...DEFAULT_CHORD_SPEC, rootPc: 2, quality: 'minor', inversion: 1 };
    expect(formatChordSymbol(first)).toBe('Dm/F');
    const spread = findChordVoicings({ ...first, spacing: 'spread' }, guitar);
    expect(spread[0]?.frets).toEqual([null, 3, 2, null, null, 1]);
    expect(pitches(spread[0]!)).toEqual([41, 57, 62]);
    const close = findChordVoicings({ ...first, spacing: 'close' }, guitar);
    expect(close.length).toBeGreaterThan(0);
    for (const [shapes, withinOctave] of [[close, true], [spread, false]] as const) {
      for (const shape of shapes) {
        const notes = pitches(shape);
        expect(notes[0]! % 12).toBe(5);
        expect(notes.at(-1)! - notes[0]! <= 12).toBe(withinOctave);
      }
    }
  });

  it('preserves a slash bass independently of the upper chord quality', () => {
    const slash = { ...DEFAULT_CHORD_SPEC, bassPc: 10 };
    expect(formatChordSymbol(slash)).toBe('C/B♭');
    const shape = findChordVoicings(slash, guitar)[0]!;
    expect(pitches(shape)[0]! % 12).toBe(10);
    expect(new Set(pitches(shape).slice(1).map((p) => p % 12))).toEqual(new Set([0, 4, 7]));
    expect(isChordShapeValid({ ...DEFAULT_CHORD_SPEC, quality: '7', inversion: 3 }, guitar, shape)).toBe(true);
  });

  it('puts a real upper structure above the complete lower one', () => {
    const poly: ChordSpec = { ...DEFAULT_CHORD_SPEC, rootPc: 2, lower: { rootPc: 0, quality: 'major' } };
    const stacked = { ...guitar, midiNotes: [69, 66, 62, 55, 52, 48], presetId: 'custom' };
    const interleaved = { ...stacked, midiNotes: [69, 66, 50, 55, 52, 48] };
    const open = { frets: [0, 0, 0, 0, 0, 0] };
    expect(formatChordSymbol(poly)).toBe('D over C');
    expect(isChordShapeValid(poly, stacked, open)).toBe(true);
    expect(isChordShapeValid(poly, interleaved, open)).toBe(false);
    const results = findChordVoicings(poly, interleaved);
    expect(results.length).toBeGreaterThan(0);
    for (const shape of results) {
      const pcs = pitches(shape, interleaved).map((n) => n % 12);
      expect(new Set(pcs.slice(0, 3))).toEqual(new Set([0, 4, 7]));
      expect(new Set(pcs.slice(3))).toEqual(new Set([2, 6, 9]));
    }
    expect(findChordVoicings(poly, getDefaultTuningForStringCount(4))).toEqual([]);
  });

  it('retains separate voices when the upper and lower structures share pitch classes', () => {
    const repeated: ChordSpec = { ...DEFAULT_CHORD_SPEC, lower: { rootPc: 0, quality: 'major' } };
    const custom = { ...guitar, midiNotes: [79, 76, 72, 55, 52, 48], presetId: 'custom' };
    expect(isChordShapeValid(repeated, custom, { frets: [0, 0, 0, 0, 0, 0] })).toBe(true);
    expect(isChordShapeValid(repeated, custom, { frets: [null, null, null, 0, 0, 0] })).toBe(false);
  });

  it('uses sounding pitch to find the bass even when the strings cross', () => {
    const crossed: GuitarTuningConfig = { stringCount: 4, midiNotes: [52, 55, 48, 64], presetId: 'custom' };
    const open = { frets: [0, 0, 0, 0] };
    expect(isChordShapeValid(DEFAULT_CHORD_SPEC, crossed, open)).toBe(true);
    expect(isChordShapeValid({ ...DEFAULT_CHORD_SPEC, inversion: 1 }, crossed, open)).toBe(false);
    const shapes = findChordVoicings({ ...DEFAULT_CHORD_SPEC, inversion: 1 }, crossed);
    expect(shapes.length).toBeGreaterThan(0);
    for (const shape of shapes) expect(pitches(shape, crossed)[0]! % 12).toBe(4);
  });

  it('offers familiar basic and jazz fingerings with their defining extensions', () => {
    const common = [
      ['major', [0, 1, 0, 2, 3, null]], ['maj9', [null, 3, 4, 2, 3, null]],
      ['m9', [null, 3, 3, 1, 3, null]], ['13', [null, 10, 9, 8, null, 8]],
    ] as const;
    for (const [quality, frets] of common) {
      expect(findChordVoicings({ ...DEFAULT_CHORD_SPEC, quality }, guitar).map((s) => s.frets)).toContainEqual(frets);
    }
    const eight = getDefaultTuningForStringCount(8);
    for (const shape of findChordVoicings({ ...DEFAULT_CHORD_SPEC, quality: '7alt' }, eight)) {
      const pcs = pitches(shape, eight).map((n) => n % 12);
      expect(pcs).toEqual(expect.arrayContaining([0, 4, 10]));
      expect(pcs.some((pc) => [1, 3, 6, 8].includes(pc))).toBe(true);
      expect(pcs).not.toContain(7);
    }
  });

  it('adds and releases just the high ♯11 on a seven-string Dmaj9', () => {
    const tuning: GuitarTuningConfig = { stringCount: 7, presetId: 'custom', midiNotes: [63, 58, 54, 49, 44, 39, 34] };
    const maj9 = { ...DEFAULT_CHORD_SPEC, rootPc: 2, quality: 'maj9' } as const;
    const sharp11 = { ...maj9, quality: 'maj9#11' } as const;
    const original = [null, 6, 7, 5, 6, null, null];
    const extended = [5, 6, 7, 5, 6, null, null];
    expect(findChordVoicings(sharp11, tuning, 1, 22, original)).toEqual([{ frets: extended }]);
    expect(findChordVoicings(maj9, tuning, 1, 22, extended)).toEqual([{ frets: original }]);

    const upOctave = (shape: ChordShape['frets']) => shape.map((fret) => fret === null ? null : fret + 12);
    expect(findChordVoicings(sharp11, tuning)).not.toContainEqual({ frets: upOctave(extended) });
    expect(findChordVoicings(sharp11, tuning, 1, 22, upOctave(original))).toEqual([{ frets: upOctave(extended) }]);
  });

  it('keeps the doubled E when opening the B string of a C major shape for Cmaj7', () => {
    const maj7 = { ...DEFAULT_CHORD_SPEC, quality: 'maj7' } as const;
    const original = [0, 1, 0, 2, 3, null];
    const edited = [0, 0, 0, 2, 3, null];
    expect(findChordVoicings(maj7, guitar, 1, 22, original)).toEqual([{ frets: edited }]);
    expect(findChordVoicings(maj7, guitar, 1, 22, edited)).toEqual([{ frets: edited }]);
    expect(findChordVoicings(maj7, guitar, 1, 22, [null, 1])).toEqual(findChordVoicings(maj7, guitar, 1));
  });

  it('applies inversion, spacing, slash bass and polychord requirements to nearby shapes', () => {
    const reference = [0, 0, 0, 2, 3, null];
    const variants: ChordSpec[] = [
      { ...DEFAULT_CHORD_SPEC, inversion: 1, spacing: 'close' },
      { ...DEFAULT_CHORD_SPEC, bassPc: 10, spacing: 'spread' },
      { ...DEFAULT_CHORD_SPEC, rootPc: 2, lower: { rootPc: 0, quality: 'major' } },
    ];
    for (const spec of variants) {
      const nearby = findChordVoicings(spec, guitar, 8, 22, reference);
      expect(nearby.length).toBeGreaterThan(0);
      expect(nearby.every((shape) => isChordShapeValid(spec, guitar, shape))).toBe(true);
      expect(new Set(nearby.map(({ frets }) => frets.join(','))).size).toBe(nearby.length);
      const distances = nearby.map(({ frets }) => chordShapeDistance(reference, frets));
      expect(distances).toEqual([...distances].sort((a, b) => a - b));
    }
  });

  it('generates legal, distinct shapes across the catalogue and in a different tuning', () => {
    const drop = getTuningConfigByPresetId('6-dadgad')!;
    for (const q of CHORD_QUALITIES) {
      for (const tuning of [guitar, drop]) {
        const chord = { ...DEFAULT_CHORD_SPEC, quality: q.id };
        const results = findChordVoicings(chord, tuning, 5);
        expect(results.length, q.id).toBeGreaterThan(0);
        expect(results.length).toBeLessThanOrEqual(5);
        expect(new Set(results.map((s) => s.frets.join(','))).size).toBe(results.length);
        expect(results.every((s) => isChordShapeValid(chord, tuning, s)), q.id).toBe(true);
      }
    }
  });

  it('rejects shapes that exceed the hand span or need five independent fingers', () => {
    const eight: GuitarTuningConfig = {
      stringCount: 8, presetId: 'custom', midiNotes: [71, 67, 63, 60, 54, 50, 45, 44],
    };
    const tooManyFingers = { frets: [1, 0, 1, 0, 1, 2, 3, 4] };
    expect(new Set(pitches(tooManyFingers, eight).map((n) => n % 12))).toEqual(new Set([0, 4, 7]));
    expect(isChordShapeValid(DEFAULT_CHORD_SPEC, eight, tooManyFingers)).toBe(false);
    expect(isChordShapeValid(DEFAULT_CHORD_SPEC, guitar, { frets: [0, 1, 0, 2, 3, 8] })).toBe(false);
  });

  it('includes the final two frets only on a 24-fret neck', () => {
    const emOverG: ChordSpec = { ...DEFAULT_CHORD_SPEC, quality: 'minor', rootPc: 4, inversion: 1 };
    const highShape = { frets: [24, 24, 24, null, null, null] };
    expect(isChordShapeValid(emOverG, guitar, highShape, 24)).toBe(true);
    expect(isChordShapeValid(emOverG, guitar, highShape, 22)).toBe(false);
    expect(findChordVoicings(emOverG, guitar, Infinity, 24)).toContainEqual(highShape);
    const shorterNeck = findChordVoicings(emOverG, guitar, Infinity, 22);
    expect(shorterNeck.every(({ frets }) => frets.every((fret) => fret === null || fret <= 22))).toBe(true);
  });

  it('keeps the selected slot anchored when matching nearby voicings across chord edits', () => {
    const cMajor = DEFAULT_CHORD_SPEC;
    const cMaj7: ChordSpec = { ...DEFAULT_CHORD_SPEC, quality: 'maj7' };
    const previous = findChordVoicings(cMajor, guitar);
    const chosenSlot = 2;
    const reference = previous[chosenSlot]!.frets;
    const matched = matchShapeChoices(cMaj7, guitar, 22, reference, previous);
    expect(matched.frets).not.toBeNull();
    expect(matched.shapes[chosenSlot]?.frets).toEqual(matched.frets);
    expect(new Set(matched.shapes.map(({ frets }) => frets.join(','))).size).toBe(matched.shapes.length);
  });
});
