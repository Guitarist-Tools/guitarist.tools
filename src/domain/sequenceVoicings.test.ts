import { describe, expect, it } from 'vitest';
import type { ChordSequence } from './chordSequence';
import { scaleForMode } from './chordSequence';
import { bassPitchClass, isChordShapeValid } from './chordCatalog';
import { fromSequence, newStudy, validateStudy } from './studies';
import { retuneStudy } from './studyTuning';
import { getTuningConfigByPresetId } from './tuning';
import {
  compactVoicingOptions, gripPitches, proposeVoicings, pruneVoicingOptions,
  solveVoicings, validVoicingOptions, voiceMotion,
} from './sequenceVoicings';

const tuning = getTuningConfigByPresetId('7-bb-standard')!;
const standard6 = getTuningConfigByPresetId('6-standard')!;
const dropD6 = getTuningConfigByPresetId('6-drop-d')!;
const bass4 = getTuningConfigByPresetId('4-bass-standard')!;

const cadence: ChordSequence = {
  id: 'minor', name: 'iiø7 – Valt – i', key: { rootPc: 6, mode: 'minor' }, tuning,
  chords: [
    { id: 'ii', spec: { rootPc: 8, quality: 'm7b5', inversion: 0, spacing: 'any' },
      frets: [null, 1, 0, 1, 0, null, null], overlay: scaleForMode(8, 'melodic-minor', 6) },
    { id: 'V', spec: { rootPc: 1, quality: '7alt', inversion: 0, spacing: 'spread' },
      frets: [null, 1, 1, 4, null, 4, 3], overlay: null },
    { id: 'i', spec: { rootPc: 6, quality: 'm7', inversion: 0, spacing: 'spread' },
      frets: [null, null, 3, 3, 1, 3, null], overlay: null },
  ],
};

describe('sequence voicings', () => {
  it('matches actual pitches when a chord gains or loses a voice', () => {
    expect(voiceMotion([48, 52, 55], [48, 52, 55])).toBe(0);
    expect(voiceMotion([48, 52, 55], [47, 52, 55])).toBe(1);
    expect(voiceMotion([48, 52, 55], [40, 48, 52, 55])).toBe(5);
    expect(voiceMotion([40, 48, 52, 55], [48, 52, 55])).toBe(5);
  });

  it('finds a chromatic bass and smooth upper voices on the same four strings', () => {
    const { best } = solveVoicings(cadence, { spacing: 'spread', range: [3, 6], strings: [3, 4, 5, 6] });
    expect(best!.chords.map(c => gripPitches(c.frets!, tuning))).toEqual([
      [44, 50, 54, 59], [43, 49, 53, 59], [42, 49, 52, 57],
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
    const [ii, v, i] = cadence.chords;
    const slash = { ...i!, spec: { ...i!.spec, bassPc: 9 } };
    const rows = proposeVoicings({ ...cadence, chords: [ii!, v!, slash] },
      { lockedGrips: ['ii'], lockedBass: ['V'], priority: 'hand', loop: false });
    expect(rows.length).toBeGreaterThan(0);
    for (const { chords } of rows) {
      expect(chords[0]).toEqual(ii);
      expect(bassPitchClass(chords[1]!.spec)).toBe(1);
      expect(chords[2]!.spec.bassPc).toBe(9);
    }
  });

  it('handles empty, single-chord, polychord, 4-string bass, and all-open voicings', () => {
    expect(solveVoicings({ ...cadence, chords: [] })).toEqual({ blocked: -1, proposals: [], best: undefined });

    const single = solveVoicings({ ...cadence, chords: [cadence.chords[0]!] });
    expect(single.blocked).toBe(-1);
    expect(single.best?.chords).toHaveLength(1);
    expect(single.proposals.length).toBeGreaterThan(0);

    const polychordSeq: ChordSequence = {
      id: 'poly', name: 'Polychord', key: null, tuning: standard6,
      chords: [{
        id: 'p1',
        spec: { rootPc: 2, quality: 'major', inversion: 0, spacing: 'any', lower: { rootPc: 0, quality: 'major' } },
        frets: null,
        overlay: null,
      }],
    };
    const polyResult = solveVoicings(polychordSeq);
    expect(polyResult.blocked).toBe(-1);
    expect(polyResult.best?.chords[0]?.spec.lower).toEqual({ rootPc: 0, quality: 'major' });
    expect(isChordShapeValid(polyResult.best!.chords[0]!.spec, standard6, { frets: polyResult.best!.chords[0]!.frets! })).toBe(true);

    const bassSeq: ChordSequence = {
      id: 'bass', name: 'Bass cadence', key: null, tuning: bass4,
      chords: [
        { id: 'b1', spec: { rootPc: 2, quality: 'm7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
        { id: 'b2', spec: { rootPc: 7, quality: '7', inversion: 0, spacing: 'any' }, frets: null, overlay: null },
      ],
    };
    const bassResult = solveVoicings(bassSeq);
    expect(bassResult.blocked).toBe(-1);
    expect(bassResult.best?.chords.every(c => c.frets?.length === 4)).toBe(true);

    const openSeq: ChordSequence = {
      id: 'open', name: 'All open', key: null, tuning: standard6,
      chords: [
        { id: 'g', spec: { rootPc: 7, quality: 'major', inversion: 0, spacing: 'any' }, frets: [null, 0, 0, 0, null, null], overlay: null },
        { id: 'em', spec: { rootPc: 4, quality: 'minor', inversion: 0, spacing: 'any' }, frets: [0, 0, 0, null, null, null], overlay: null },
      ],
    };
    const openResult = solveVoicings(openSeq, { range: [0, 3] });
    expect(openResult.blocked).toBe(-1);
    expect(openResult.best).toBeDefined();
  });

  it('treats a locked grip entry whose chord has null frets as unlocked', () => {
    const withNullGrip: ChordSequence = {
      ...cadence,
      chords: [
        { ...cadence.chords[0]!, frets: null },
        cadence.chords[1]!,
        cadence.chords[2]!,
      ],
    };
    const solved = solveVoicings(withNullGrip, { lockedGrips: ['ii'] });
    expect(solved.blocked).toBe(-1);
    expect(solved.best?.chords[0]?.frets).not.toBeNull();
  });

  it('declines impossible settings and validates voicing option payloads strictly', () => {
    expect(solveVoicings(cadence, { strings: [2, 3] }).blocked).toBe(0);
    expect(proposeVoicings(cadence, { lockedGrips: ['ii', 'V', 'i'] })).toEqual([]);
    expect(validVoicingOptions({ range: [9, 3] })).toBe(false);
    expect(validVoicingOptions({ strings: [1, 7], lockedBass: ['ii'] })).toBe(true);
    expect(validVoicingOptions(null)).toBe(false);
    expect(validVoicingOptions([])).toBe(false);
    expect(validVoicingOptions({ unknownKey: true })).toBe(false);
    expect(validVoicingOptions({ strings: [1, 1] })).toBe(false);
    expect(validVoicingOptions({ strings: [0, 2] })).toBe(false);
    expect(validVoicingOptions({ strings: [1, 7] }, 6)).toBe(false);
    expect(validVoicingOptions({ strings: [1, 2, 3, 4, 5, 6, 7] }, 6)).toBe(false);
    expect(validVoicingOptions({ lockedBass: [''] })).toBe(false);
    expect(validVoicingOptions({ lockedGrips: Array.from({ length: 257 }, (_, i) => `c${i}`) })).toBe(false);

    const study = { ...newStudy('guitar'), title: 'Voicing options test', tuning: standard6 };
    const seq6: ChordSequence = {
      id: 's6', name: 'Six', key: null, tuning: standard6,
      chords: [{ id: 'c1', spec: { rootPc: 0, quality: 'major', inversion: 0, spacing: 'any' }, frets: [0, 1, 0, 2, 3, null], overlay: null }],
    };
    const harmony = fromSequence(study, seq6);
    expect(validateStudy({ ...study, harmony: { ...harmony, voicingOptions: { strings: [1, 6] } } })).toBe(true);
    expect(validateStudy({ ...study, harmony: { ...harmony, voicingOptions: { strings: [1, 7] } } })).toBe(false);
    expect(validateStudy({ ...study, harmony: { ...harmony, voicingOptions: { extra: 1 } as never } })).toBe(false);
  });

  it('prunes stale voicingOptions when retuning studies or editing chords', () => {
    const base = newStudy('guitar');
    const seq6: ChordSequence = {
      id: 'drop', name: 'Drop test', key: null, tuning: standard6,
      chords: [
        // Uses strings 2-5 only -> identical frets in Drop D
        { id: 'c1', spec: { rootPc: 0, quality: 'major', inversion: 0, spacing: 'any' }, frets: [null, 1, 0, 2, 3, null], overlay: null },
        // Uses string 6 -> frets change in Drop D
        { id: 'c2', spec: { rootPc: 4, quality: 'minor', inversion: 0, spacing: 'any' }, frets: [0, 0, 0, 2, 2, 0], overlay: null },
      ],
    };
    const study6 = {
      ...base,
      tuning: standard6,
      strings: [1, 2, 3, 4, 5, 6],
      harmony: {
        ...fromSequence(base, seq6),
        voicingOptions: { lockedGrips: ['c1', 'c2'], lockedBass: ['c1'] },
      },
    };
    const retunedDropD = retuneStudy(study6, dropD6)!;
    expect(retunedDropD.harmony?.voicingOptions).toEqual({ lockedGrips: ['c1'], lockedBass: ['c1'] });

    const study7 = {
      ...base,
      tuning,
      strings: [1, 2, 3, 4, 5, 6, 7],
      harmony: {
        ...fromSequence(base, cadence),
        voicingOptions: { strings: [7], lockedGrips: ['ii'] },
      },
    };
    const shrunkTo6 = retuneStudy(study7, standard6)!;
    expect(shrunkTo6.harmony?.voicingOptions).toBeUndefined();

    const partialStrings = {
      ...study7,
      harmony: { ...study7.harmony, voicingOptions: { strings: [2, 3, 7] } },
    };
    expect(retuneStudy(partialStrings, standard6)!.harmony?.voicingOptions).toEqual({ strings: [2, 3] });

    const fullAfterShrink = {
      ...study7,
      harmony: { ...study7.harmony, voicingOptions: { strings: [1, 2, 3, 4, 5, 6, 7] } },
    };
    expect(retuneStudy(fullAfterShrink, standard6)!.harmony?.voicingOptions).toBeUndefined();

    expect(compactVoicingOptions({})).toBeUndefined();
    expect(compactVoicingOptions({ lockedBass: [], lockedGrips: [] })).toBeUndefined();
    expect(compactVoicingOptions({ extensions: false, root: undefined })).toBeUndefined();
    expect(compactVoicingOptions({ root: 'optional', extensions: true })).toEqual({ root: 'optional', extensions: true });
    expect(compactVoicingOptions({ root: 'rootless', extensions: false })).toEqual({ root: 'rootless' });
    expect(pruneVoicingOptions({ lockedBass: ['ii', 'V'], lockedGrips: ['ii', 'V'] }, [cadence.chords[0]!], { unlockIds: ['ii'] }))
      .toEqual({ lockedBass: ['ii'] });
  });

  it('validates color settings and reports conflicting root and bass requirements', () => {
    expect(validVoicingOptions({ root: 'include', extensions: false })).toBe(true);
    expect(validVoicingOptions({ root: 'optional', extensions: true })).toBe(true);
    expect(validVoicingOptions({ root: 'rootless' })).toBe(true);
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
      root: 'rootless', spacing: 'spread', range: [1, 5], strings: [2, 4, 5],
    });
    expect(best!.chords.map(c => gripPitches(c.frets!, tuning))).toEqual([
      [47, 54, 62], [47, 53, 62], [45, 52, 61],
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
      expect(['m7b5', 'm11b5']).toContain(row.chords[0]!.spec.quality);
      expect(row.chords[1]!.spec.quality).toBe('7alt');
      expect(['m7', 'm9', 'm11', 'm13']).toContain(row.chords[2]!.spec.quality);
      expect(row.chords.every(c => isChordShapeValid(c.spec, tuning, { frets: c.frets! }))).toBe(true);
    }
    const keep = proposeVoicings(cadence, { ...options, bass: 'keep', lockedGrips: ['ii'] });
    expect(keep.some(row => row.chords[2]!.spec.quality !== 'm7')).toBe(true);
    for (const row of keep) {
      expect(row.chords[0]).toBe(cadence.chords[0]);
      expect(row.chords.map(c => bassPitchClass(c.spec))).toEqual([8, 1, 6]);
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
