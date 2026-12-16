import { describe, expect, it } from 'vitest';
import type { ChordSequence } from './chordSequence';
import { bassPitchClass, isChordShapeValid } from './chordCatalog';
import { getTuningConfigByPresetId } from './tuning';
import { scaleForMode } from './chordSequence';
import { gripPitches, proposeVoicings, solveVoicings, validVoicingOptions, voiceMotion } from './sequenceVoicings';

const tuning = getTuningConfigByPresetId('7-bb-standard')!;
const cadence: ChordSequence = {
  id: 'minor', name: 'iiø7 – Valt – i', key: { rootPc: 6, mode: 'minor' }, tuning,
  chords: [
    { id: 'ii', spec: { rootPc: 8, quality: 'm7b5', inversion: 0, spacing: 'any' },
      frets: [null,1,0,1,0,null,null], overlay: scaleForMode(8, 'melodic-minor', 6) },
    { id: 'V', spec: { rootPc: 1, quality: '7alt', inversion: 0, spacing: 'spread' },
      frets: [null,1,1,4,null,4,3], overlay: null },
    { id: 'i', spec: { rootPc: 6, quality: 'm7', inversion: 0, spacing: 'spread' },
      frets: [null,null,3,3,1,3,null], overlay: null },
  ],
};

describe('sequence voicings', () => {
  it('matches actual pitches when a chord gains or loses a voice', () => {
    expect(voiceMotion([48,52,55], [48,52,55])).toBe(0);
    expect(voiceMotion([48,52,55], [47,52,55])).toBe(1);
    expect(voiceMotion([48,52,55], [40,48,52,55])).toBe(5);
    expect(voiceMotion([40,48,52,55], [48,52,55])).toBe(5);
  });

  it('finds a chromatic bass and smooth upper voices on the same four strings', () => {
    const { best } = solveVoicings(cadence, { spacing: 'spread', range: [3,6], strings: [3,4,5,6] });
    expect(best!.chords.map(c => gripPitches(c.frets!, tuning))).toEqual([
      [44,50,54,59], [43,49,53,59], [42,49,52,57],
    ]);
  });

  it('gives deterministic distinct playable rows without changing the sequence', () => {
    const before = structuredClone(cadence);
    const rows = proposeVoicings(cadence);
    expect(rows).toEqual(proposeVoicings(cadence));
    expect(new Set([...rows, cadence].map(r => JSON.stringify(r.chords.map(c => c.frets)))).size).toBe(4);
    for (const row of rows) row.chords.forEach((chord, i) => {
      expect(chord.overlay).toEqual(cadence.chords[i]!.overlay);
      expect(chord.id).toBe(cadence.chords[i]!.id);
      expect(isChordShapeValid(chord.spec, tuning, { frets: chord.frets! })).toBe(true);
    });
    expect(cadence).toEqual(before);
  });

  it('protects a grip, an independently locked bass and an explicit slash', () => {
    const [ii,v,i] = cadence.chords;
    const slash = { ...i!, spec: { ...i!.spec, bassPc: 9 } };
    const rows = proposeVoicings({ ...cadence, chords: [ii!, v!, slash] },
      { lockedGrips: ['ii'], lockedBass: ['V'], priority: 'hand', loop: false });
    expect(rows.length).toBeGreaterThan(0);
    for (const {chords} of rows) {
      expect(chords[0]).toEqual(ii);
      expect(bassPitchClass(chords[1]!.spec)).toBe(1);
      expect(chords[2]!.spec.bassPc).toBe(9);
    }
  });

  it('declines impossible settings and keeps a locked original out of the alternatives', () => {
    expect(solveVoicings(cadence, { strings: [2,3] }).blocked).toBe(0);
    expect(proposeVoicings(cadence, { lockedGrips: ['ii','V','i'] })).toEqual([]);
    expect(validVoicingOptions({ range: [9, 3] })).toBe(false);
    expect(validVoicingOptions({ strings: [1,7], lockedBass: ['ii'] })).toBe(true);
  });

  it('validates color settings and reports conflicting root and bass requirements', () => {
    expect(validVoicingOptions({ root: 'optional', extensions: true })).toBe(true);
    expect(validVoicingOptions({ root: 'all' as never })).toBe(false);
    expect(validVoicingOptions({ extensions: 1 as never })).toBe(false);
    expect(solveVoicings(cadence, { root: 'rootless', bass: 'root' })).toEqual({
      blocked: 0, best: undefined, proposals: [],
    });
    expect(solveVoicings(cadence, { root: 'rootless', lockedBass: ['V'] }).blocked).toBe(1);
    expect(solveVoicings(cadence, { root: 'rootless', lockedGrips: ['i'] }).blocked).toBe(2);
  });

  it('finds the spread rootless line and keeps written root choices by default', () => {
    const { best } = solveVoicings(cadence, {
      root: 'rootless', spacing: 'spread', range: [1,5], strings: [2,4,5],
    });
    expect(best!.chords.map(c => gripPitches(c.frets!, tuning))).toEqual([
      [47,54,62], [47,53,62], [45,52,61],
    ]);
    const mixed = { ...cadence, chords: [cadence.chords[0]!, ...best!.chords.slice(1)] };
    const saved = solveVoicings(mixed).best!;
    expect(saved.chords.map(c => !!c.spec.rootless)).toEqual([false, true, true]);
    expect(solveVoicings(mixed, { root: 'include', lockedGrips: ['V'] }).blocked).toBe(1);
    const rooted = solveVoicings(mixed, { root: 'include', lockedBass: ['V'] }).best!;
    expect(rooted.chords.some(c => c.spec.rootless)).toBe(false);
    expect(bassPitchClass(rooted.chords[1]!.spec)).toBe(11);
  });

  it('offers optional root omissions and different compatible colors on the tonic', () => {
    const options = { root: 'optional', extensions: true } as const;
    const rows = proposeVoicings(cadence, options);
    expect(rows).toEqual(proposeVoicings(cadence, options));
    expect(rows.some(row => row.chords.some(c => c.spec.rootless))).toBe(true);
    const qualities = new Set(rows.map(row => row.chords[2]!.spec.quality));
    expect(qualities.size).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row.chords.slice(0, 2).map(c => c.spec.quality)).toEqual(['m7b5', '7alt']);
      expect(['m7', 'm9', 'm11', 'm13']).toContain(row.chords[2]!.spec.quality);
      expect(row.chords.every(c => isChordShapeValid(c.spec, tuning, { frets: c.frets! }))).toBe(true);
    }
    const keep = proposeVoicings(cadence, { ...options, bass: 'keep', lockedGrips: ['ii'] });
    expect(keep.some(row => row.chords[2]!.spec.quality !== 'm7')).toBe(true);
    for (const row of keep) {
      expect(row.chords[0]).toBe(cadence.chords[0]);
      expect(row.chords.map(c => bassPitchClass(c.spec))).toEqual([8,1,6]);
      expect(row.chords.some(c => c.spec.rootless)).toBe(false);
    }
  });

  it('protects explicit basses and both layers of a polychord under color expansion', () => {
    const base = cadence.chords[2]!;
    const slash = { ...base, spec: { ...base.spec, bassPc: 9 } };
    const poly = { ...base, id: 'poly', spec: { ...base.spec, rootPc: 2, quality: 'major' as const,
      lower: { rootPc: 0, quality: 'major' as const } }, frets: null };
    const sequence = { ...cadence, chords: [slash, poly] };
    const { best } = solveVoicings(sequence, { root: 'optional', extensions: true });
    expect(best?.chords.map(c => c.spec)).toEqual([slash.spec, poly.spec]);
    expect(solveVoicings(sequence, { root: 'rootless' }).blocked).toBe(0);
    expect(solveVoicings({ ...cadence, chords: [poly] }, { root: 'rootless' }).blocked).toBe(0);
  });

  it('shares search work across repeated changes while respecting per-step locks', () => {
    const sequence = { ...cadence, chords: Array.from({ length: 48 }, (_, i) =>
      ({ ...cadence.chords[i % 3]!, id: String(i) })) };
    const rows = proposeVoicings(sequence, { root: 'optional', extensions: true, lockedGrips: ['3'] });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.chords[3]).toBe(sequence.chords[3]);
      expect(row.chords.map(c => c.id)).toEqual(sequence.chords.map(c => c.id));
    }
    expect(rows.some(row => row.chords[0]!.frets !== sequence.chords[0]!.frets)).toBe(true);
  });
});
