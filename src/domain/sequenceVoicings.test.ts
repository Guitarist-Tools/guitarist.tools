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
});
