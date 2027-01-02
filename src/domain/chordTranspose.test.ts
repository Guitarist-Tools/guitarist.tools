import { describe, expect, it } from 'vitest';
import { normalizeChordSequences, scaleForMode, type ChordSequence, type SequenceChord } from './chordSequence';
import { nearbyChordAlternatives, sequenceHandPosition, transposeSequence, withChordShape } from './chordTranspose';
import { DEFAULT_CHORD_SPEC, findChordVoicings, handPosition, isChordShapeValid } from './chordVoicings';
import { DEFAULT_BASS_TUNING_CONFIG, DEFAULT_GUITAR_TUNING_CONFIG, getTuningConfigByPresetId } from './tuning';

const guitar = DEFAULT_GUITAR_TUNING_CONFIG;
const dmF: SequenceChord = {
  id: 'dm-f', spec: { rootPc: 2, quality: 'minor', inversion: 1, spacing: 'spread' },
  frets: [null, 3, 2, null, null, 1], overlay: null,
};
const sequence: ChordSequence = {
  id: 'example', name: 'Practice', key: { rootPc: 2, mode: 'minor' }, tuning: guitar, chords: [dmF],
};

describe('chord sequence transposition', () => {
  it('slides small intervals directly in both modes and preserves block identity', () => {
    for (const mode of ['shape', 'position'] as const) {
      const shifted = transposeSequence(sequence, 1, mode, 22)!;
      expect(shifted).toMatchObject({
        id: sequence.id, name: sequence.name, key: { rootPc: 3, mode: 'minor' }, tuning: guitar,
        chords: [{ id: dmF.id, spec: { ...dmF.spec, rootPc: 3 }, frets: [null, 4, 3, null, null, 2] }],
      });
      expect(transposeSequence(shifted, -1, mode, 22)).toEqual(sequence);
    }
  });

  it('transposes the slash bass, lower layer and overlay parent with their roots', () => {
    const slash = { ...DEFAULT_CHORD_SPEC, bassPc: 10 };
    const poly = { ...DEFAULT_CHORD_SPEC, rootPc: 2, lower: { rootPc: 0, quality: 'major' as const } };
    const overlay = scaleForMode(0, 'melodic-minor', 7);
    const chords = [slash, poly].map((spec, i) => ({
      id: String(i), spec, frets: findChordVoicings(spec, guitar, 1)[0]!.frets, overlay,
    }));
    const shifted = transposeSequence({ ...sequence, key: null, chords }, -3, 'position', 22)!;
    expect(shifted.key).toBeNull();
    expect(shifted.chords[0]?.spec).toEqual({ ...slash, rootPc: 9, bassPc: 7 });
    expect(shifted.chords[1]?.spec).toEqual({ ...poly, rootPc: 11, lower: { rootPc: 9, quality: 'major' } });
    for (const chord of shifted.chords) {
      expect(chord.overlay).toEqual({ ...overlay, parentRootPc: (overlay.parentRootPc + 9) % 12 });
      expect(isChordShapeValid(chord.spec, guitar, { frets: chord.frets! })).toBe(true);
    }
  });

  it('retains exact four-note sources on a seven-string transposition and save/reload', () => {
    const tuning = getTuningConfigByPresetId('7-bb-standard')!;
    const chord: SequenceChord = {
      id: 'd', spec: { ...DEFAULT_CHORD_SPEC, quality: 'maj9#11', rootPc: 2 },
      frets: [5, 6, 7, 5, 6, null, null], sourceFrets: [5, null, 7, 5, 6, null, null], overlay: null,
    };
    const shifted = transposeSequence({ ...sequence, tuning, chords: [chord] }, 4, 'shape', 22)!;
    expect(shifted.chords[0]?.frets).toEqual([9, 10, 11, 9, 10, null, null]);
    expect(shifted.chords[0]?.sourceFrets).toEqual([9, null, 11, 9, 10, null, null]);
    expect(normalizeChordSequences([shifted])[0]).toEqual(shifted);
    expect(withChordShape(chord, { frets: chord.frets! }, tuning)).toEqual(chord);
  });

  it('wraps all shapes by one octave together at the fret limit', () => {
    const spec = { ...DEFAULT_CHORD_SPEC, quality: 'minor' as const, rootPc: 4, inversion: 1 };
    const chords = [24, 12].map((fret) => ({ id: String(fret), spec, frets: [fret, fret, fret, null, null, null], overlay: null }));
    const shifted = transposeSequence({ ...sequence, chords }, 1, 'shape', 24)!;
    expect(shifted.chords.map((chord) => chord.frets)).toEqual([
      [13, 13, 13, null, null, null], [1, 1, 1, null, null, null],
    ]);
  });

  it('uses separate octaves when the end blocks span the entire neck', () => {
    const spec = { ...DEFAULT_CHORD_SPEC, quality: 'minor' as const, rootPc: 4, inversion: 1 };
    const chords = [24, 0].map((fret) => ({ id: String(fret), spec, frets: [fret, fret, fret, null, null, null], overlay: null }));
    const shifted = transposeSequence({ ...sequence, chords }, 1, 'shape', 24)!;
    expect(shifted.chords.map((chord) => chord.frets)).toEqual([
      [13, 13, 13, null, null, null], [1, 1, 1, null, null, null],
    ]);
  });

  it('declines an unplayable rigid translation without editing the other blocks', () => {
    const openHigh: SequenceChord = {
      ...dmF, id: 'open-high', spec: { ...DEFAULT_CHORD_SPEC, rootPc: 4, quality: 'minor' },
      frets: [0, 0, 0, null, null, 12],
    };
    expect(isChordShapeValid(openHigh.spec, guitar, { frets: openHigh.frets! })).toBe(true);
    const original = { ...sequence, chords: [dmF, openHigh] };
    expect(transposeSequence(original, 1, 'shape', 22)).toBeNull();
    expect(original.chords[0]).toBe(dmF);
    expect(transposeSequence(original, 1, 'position', 22)?.chords.every((chord) =>
      chord.frets && isChordShapeValid(chord.spec, guitar, { frets: chord.frets }))).toBe(true);
  });

  it('revoices distant blocks near the original starting position through repeated shifts', () => {
    const high = { ...dmF, id: 'high', frets: dmF.frets!.map((fret) => fret === null ? null : fret + 12) };
    let draft: ChordSequence = { ...sequence, chords: [dmF, high] };
    const anchor = sequenceHandPosition(draft)!;
    expect(anchor).toBe(1);
    for (const semitones of [-6, 4, 5, -3]) {
      draft = transposeSequence(draft, semitones, 'position', 22, anchor)!;
      for (const chord of draft.chords) {
        expect(isChordShapeValid(chord.spec, guitar, { frets: chord.frets! })).toBe(true);
        expect(Math.abs(handPosition(chord.frets!) - anchor)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('widens to the nearest playable fret when the requested neighborhood has no voicing', () => {
    const tuning = { ...DEFAULT_BASS_TUNING_CONFIG, presetId: 'custom', midiNotes: [60, 60, 60, 60] };
    const unvoiced = { ...dmF, spec: { ...DEFAULT_CHORD_SPEC, rootPc: 11 }, frets: null };
    const draft = { ...sequence, chords: [unvoiced], tuning };
    expect(sequenceHandPosition(draft)).toBeUndefined();
    const [voiced] = transposeSequence(draft, 1, 'position', 22, 1)!.chords;
    expect(handPosition(voiced!.frets!)).toBe(4);
    expect(isChordShapeValid(voiced!.spec, tuning, { frets: voiced!.frets! })).toBe(true);
  });

  it('uses a doubled note to voice an empty D7 block in the first-position neighborhood', () => {
    const empty: SequenceChord = {
      ...dmF, id: 'empty', spec: { ...DEFAULT_CHORD_SPEC, rootPc: 1, quality: '7', spacing: 'close' }, frets: null,
    };
    for (const chords of [[empty, dmF], [empty]]) {
      const [chord] = transposeSequence({ ...sequence, chords }, 1, 'position', 22)!.chords;
      expect(handPosition(chord!.frets!)).toBeLessThanOrEqual(3);
      expect(isChordShapeValid(chord!.spec, guitar, { frets: chord!.frets! })).toBe(true);
    }
  });

  it('fills an unvoiced step near the next transposed grip in Shape mode', () => {
    const spec = { ...DEFAULT_CHORD_SPEC, quality: 'minor' as const, rootPc: 9, inversion: 1 };
    const high = { ...dmF, id: 'high', spec, frets: [17, 17, 17, null, null, null] };
    const [unvoiced, voiced] = transposeSequence(
      { ...sequence, chords: [{ ...dmF, frets: null }, high] }, 5, 'shape', 22,
    )!.chords;
    expect(voiced!.frets).toEqual([22, 22, 22, null, null, null]);
    expect(isChordShapeValid(unvoiced!.spec, guitar, { frets: unvoiced!.frets! })).toBe(true);
    expect(handPosition(unvoiced!.frets!)).toBeGreaterThanOrEqual(20);
  });

  it('keeps an impossible chord in a four-string sequence with its new harmony', () => {
    const poly = { ...DEFAULT_CHORD_SPEC, lower: { rootPc: 7, quality: 'major' as const } };
    const draft = { ...sequence, tuning: DEFAULT_BASS_TUNING_CONFIG, chords: [{ ...dmF, spec: poly, frets: null }] };
    const [chord] = transposeSequence(draft, -1, 'position', 24)!.chords;
    expect(chord).toMatchObject({ frets: null, spec: { rootPc: 11, lower: { rootPc: 6 } } });
    expect(transposeSequence(draft, -1, 'shape', 24)?.chords[0]).toEqual(chord);
    expect(nearbyChordAlternatives(chord!, draft.tuning, 24)).toEqual([]);
  });

  it('offers distinct nearby alternatives and drops an unrelated source when one is selected', () => {
    const choices = nearbyChordAlternatives(dmF, guitar, 22);
    expect(choices.length).toBeGreaterThan(0);
    expect(new Set(choices.map(({ frets }) => frets.join(','))).size).toBe(choices.length);
    for (const shape of choices) {
      expect(shape.frets).not.toEqual(dmF.frets);
      expect(handPosition(shape.frets)).toBeLessThanOrEqual(3);
      expect(isChordShapeValid(dmF.spec, guitar, shape)).toBe(true);
    }
    const selected = withChordShape({ ...dmF, sourceFrets: dmF.frets! }, choices[0]!, guitar);
    expect(selected.frets).toEqual(choices[0]!.frets);
    expect(selected.sourceFrets).toBeUndefined();
  });

  it('looks beyond the initial neighborhood if it contains only the selected grip', () => {
    const chord = { ...dmF, spec: DEFAULT_CHORD_SPEC, frets: [0, 2, 3, null] };
    const choices = nearbyChordAlternatives(chord, DEFAULT_BASS_TUNING_CONFIG, 22);
    expect(choices.length).toBeGreaterThan(0);
    expect(choices.every(({ frets }) => handPosition(frets) > 4)).toBe(true);
  });

  it('tracks cumulative transposition across multiple shifts and clears it when reset to 0', () => {
    const down2 = transposeSequence(sequence, -2, 'position', 22)!;
    expect(down2.transposition).toBe(-2);

    const backToZero = transposeSequence(down2, 2, 'position', 22)!;
    expect(backToZero.transposition).toBeUndefined();
    expect('transposition' in backToZero).toBe(false);

    const down3 = transposeSequence(down2, -3, 'position', 22)!;
    expect(down3.transposition).toBe(-5);

    const resetMulti = transposeSequence(down3, 5, 'position', 22)!;
    expect(resetMulti.transposition).toBeUndefined();
    expect('transposition' in resetMulti).toBe(false);
  });
});
