import { describe, expect, it } from 'vitest';
import {
  CHORD_QUALITIES, DEFAULT_CHORD_SPEC, formatChordSymbol, getChordQuality,
  isChordShapeValid, type ChordSpec,
} from './chordCatalog';
import { colorVariants, setRootless } from './chordColors';
import { normalizeChordSequences, parseChordSpec, type ChordSequence } from './chordSequence';
import { retuneSequence } from './chordSequenceDraft';
import { transposeSequence } from './chordTranspose';
import { findChordVoicings } from './chordVoicings';
import { fromSequence, newStudy, validateMaterial } from './studies';
import { selectedTones, studyChords } from './studyTimeline';
import { retuneStudy } from './studyTuning';
import { DEFAULT_GUITAR_TUNING_CONFIG as guitar, getTuningConfigByPresetId } from './tuning';

const tuning = getTuningConfigByPresetId('7-bb-standard')!;
const cadence: ChordSequence = {
  id: 'cadence', name: 'iiø7 – Valt – i', key: { rootPc: 6, mode: 'minor' }, tuning,
  chords: [
    { id: 'ii', spec: { rootPc: 8, quality: 'm7b5', rootless: true, inversion: 1, spacing: 'spread' },
      frets: [null, 4, null, 5, 3, null, null], overlay: null },
    { id: 'v', spec: { rootPc: 1, quality: '7alt', rootless: true, inversion: 3, spacing: 'spread' },
      frets: [null, 4, null, 4, 3, null, null], overlay: null },
    { id: 'i', spec: { rootPc: 6, quality: 'm7', rootless: true, inversion: 1, spacing: 'spread' },
      frets: [null, 3, null, 3, 1, null, null], overlay: null },
  ],
};
const study = { ...newStudy('guitar'), tuning };
const harmony = fromSequence(study, cadence);

describe('sequence colors', () => {
  it('keeps the written quality available and adds only compatible colors on request', () => {
    const minor: ChordSpec = { ...DEFAULT_CHORD_SPEC, quality: 'm7', inversion: 3, spacing: 'spread' };
    expect(colorVariants(minor, 'include', false)).toEqual([minor]);
    const colored = colorVariants(minor, 'include', true);
    expect(colored.map(c => c.quality)).toEqual(['m7', 'm9', 'm11', 'm13']);
    expect(colored.every(c => c.inversion === 3 && c.spacing === 'spread')).toBe(true);
    expect(colorVariants({ ...minor, quality: 'maj7#11', inversion: 4 }, 'include', true)[1])
      .toMatchObject({ quality: 'maj9#11', inversion: 5 });
    expect(colorVariants({ ...minor, quality: '7' }, 'include', true).map(c => c.quality)).toEqual(['7', '9', '13', '13#11']);
    for (const source of CHORD_QUALITIES) {
      for (const candidate of colorVariants({ ...DEFAULT_CHORD_SPEC, quality: source.id }, 'optional', true)) {
        const target = getChordQuality(candidate.quality);
        expect(source.required.filter(n => n !== 7).every(n => target.required.includes(n))).toBe(true);
        expect(parseChordSpec(candidate)).toEqual(candidate);
      }
    }
  });

  it('protects an explicit bass and both layers of a polychord', () => {
    for (const chord of [
      { ...DEFAULT_CHORD_SPEC, bassPc: 0 },
      { ...DEFAULT_CHORD_SPEC, lower: { rootPc: 2, quality: 'm7' as const } },
    ]) {
      expect(colorVariants(chord, 'rootless', true)).toEqual([chord]);
      expect(setRootless(chord, true)).toBe(chord);
      const invalid = { ...chord, rootless: true, inversion: 1 };
      expect(parseChordSpec(invalid)).toBeNull();
      expect(findChordVoicings(invalid, guitar)).toEqual([]);
    }
  });

  it('makes the root optional without imposing a slash bass on the ensemble', () => {
    const spec: ChordSpec = { ...DEFAULT_CHORD_SPEC, quality: 'm7' };
    const variants = colorVariants(spec, 'optional', false);
    expect(variants[0]).toBe(spec);
    expect(variants.slice(1).map(v => v.inversion)).toEqual([1, 2, 3]);
    expect(variants.every(v => formatChordSymbol(v) === 'Cm7')).toBe(true);
    expect(formatChordSymbol({ ...spec, inversion: 1 })).toBe('Cm7/E♭');
    expect(setRootless(setRootless(spec, true), false)).toEqual(spec);
    expect(parseChordSpec({ ...spec, rootless: 'true' })).toBeNull();
    expect(parseChordSpec({ ...spec, rootless: true })).toBeNull();
    expect(findChordVoicings({ ...spec, rootless: true }, guitar)).toEqual([]);
  });

  it('preserves inversion symmetrically when colorVariants expands an already-rootless chord', () => {
    const rootlessThirdInversion: ChordSpec = {
      ...DEFAULT_CHORD_SPEC,
      quality: 'm7',
      rootless: true,
      inversion: 3,
      spacing: 'spread',
    };
    const included = colorVariants(rootlessThirdInversion, 'include', false);
    expect(included).toEqual([{ ...rootlessThirdInversion, rootless: undefined }]);
    expect(included[0]?.inversion).toBe(3);

    const optional = colorVariants(rootlessThirdInversion, 'optional', false);
    expect(optional).toEqual([
      { ...rootlessThirdInversion, rootless: undefined },
      rootlessThirdInversion,
    ]);

    // UI toggle helper still resets to root position when unchecking rootless.
    expect(setRootless(rootlessThirdInversion, false)).toEqual({
      ...rootlessThirdInversion,
      rootless: undefined,
      inversion: 0,
    });
  });

  it('finds the three spread shapes in the minor cadence with no root on any string', () => {
    for (const { spec, frets } of cadence.chords) {
      expect(colorVariants({ ...spec, rootless: false, inversion: 0 }, 'rootless', false)).toContainEqual(spec);
      expect(isChordShapeValid(spec, tuning, { frets: frets! })).toBe(true);
      expect(findChordVoicings(spec, tuning, 1, 24, frets)).toEqual([{ frets }]);
      const shapes = findChordVoicings(spec, tuning);
      expect(shapes.length).toBeGreaterThan(0);
      expect(shapes.every(shape => isChordShapeValid(spec, tuning, shape))).toBe(true);
      expect(shapes.some(shape => shape.frets.some((f, i) =>
        f !== null && (tuning.midiNotes[i]! + f) % 12 === spec.rootPc))).toBe(false);
    }
  });

  it('still requires the half-diminished fifth and at least one altered dominant tension', () => {
    const halfDim = cadence.chords[0]!.spec;
    const alt = cadence.chords[1]!.spec;
    expect(isChordShapeValid({ ...halfDim, spacing: 'any' }, tuning, { frets: [null, null, null, 5, 3, null, null] })).toBe(false);
    expect(isChordShapeValid({ ...alt, spacing: 'any' }, tuning, { frets: [null, null, null, 4, 3, null, null] })).toBe(false);
    const invalid = { ...cadence.chords[1]!, frets: [null, 4, null, 4, 3, null, 3] };
    expect(normalizeChordSequences([{ ...cadence, chords: [invalid] }])[0]?.chords[0]?.frets).toBeNull();
    expect(validateMaterial({ ...harmony, sequence: { ...cadence, chords: [invalid] }, durations: [[4,4]] })).toBe(false);
  });

  it('preserves rootless grips through persistence, transpose and retuning', () => {
    expect(normalizeChordSequences(JSON.parse(JSON.stringify([cadence])))).toEqual([cadence]);
    expect(validateMaterial(harmony)).toBe(true);
    for (const result of [
      transposeSequence(cadence, 2, 'shape', 24)!,
      transposeSequence(cadence, 3, 'position', 24)!,
      retuneSequence(cadence, guitar, 24),
      retuneStudy({ ...study, harmony }, guitar)!.harmony!.sequence,
    ]) {
      for (const chord of result.chords) {
        expect(chord.spec.rootless).toBe(true);
        expect(chord.frets && isChordShapeValid(chord.spec, result.tuning, { frets: chord.frets })).toBe(true);
      }
    }
  });

  it('uses the actual grip for playback and never reinserts the root for unvoiced steps', () => {
    expect(studyChords({ ...study, harmony }, 0).map(c => c.pitches)).toEqual([[62,54,47],[62,53,47],[61,52,45]]);
    const unvoiced = { ...cadence, chords: cadence.chords.map(c => ({ ...c, frets: null })) };
    for (const { chord, pitches } of studyChords({ ...study, harmony: { ...harmony, sequence: unvoiced } }, 3)) {
      expect(pitches.map(n => n % 12)).not.toContain(chord.rootPc);
      expect(selectedTones(study, chord)).not.toContain(chord.rootPc);
    }
  });
});
