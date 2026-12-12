import { describe, expect, it } from 'vitest';
import { structuredBarsToTabBars } from './tabModel';
import { computeBarArticulationGeometry } from './tabArticulationGeometry';
import { computeBarRhythmGeometry } from './tabRhythmGeometry';

describe('tabRhythmGeometry', () => {
  it('renders explicit rests at their column centers in compound meter', () => {
    const [bar] = structuredBarsToTabBars([
      {
        beats: 6,
        beatType: 8,
        steps: 12,
        notes: [{ s: 3, f: 5, t: 6, d: 2 }],
      },
    ]);
    bar!.columns[0]!.restDurationSteps = 2;
    bar!.columns[2]!.restDurationSteps = 4;

    const geom = computeBarRhythmGeometry(bar!.columns, 12, 6, 188, 1, 8);
    expect(geom.rests.map((rest) => rest.duration)).toEqual(['1/8', '1/4']);
    expect(geom.rests[1]!.x).toBeGreaterThan(geom.rests[0]!.x);
    expect(geom.rests[1]!.x).toBeLessThan(geom.stems[0]!.x);
    expect(geom.stems).toHaveLength(1);
    expect(geom.flags).toHaveLength(1); // two steps in 6/8 are an eighth, like the first rest
  });

  it('beams consecutive 8th notes across beats 1-2 in 4/4 (matching Supersonic Chorus Bar 37)', () => {
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 37,
        steps: 16,
        notes: [
          { s: 5, f: 4, t: 0, d: 2 },
          { s: 4, f: 2, t: 2, d: 2 },
          { s: 5, f: 4, t: 4, d: 2 },
          { s: 5, f: 2, t: 6, d: 4 },
          { s: 5, f: 0, t: 10, d: 4 },
          { s: 5, f: 0, t: 14, d: 2 },
        ],
      },
    ]);

    const geom = computeBarRhythmGeometry(bar!.columns, 16, 4, 188, 1);

    // Notes at steps 0, 2, 4 share ONE primary beam (not broken into [0,2] + flagged 4)
    expect(geom.beams).toHaveLength(1);
    expect(geom.beams[0]!.x2).toBeGreaterThan(geom.beams[0]!.x1 * 4);
    // Only step 14 gets a single curved 8th flag
    expect(geom.flags).toHaveLength(1);
    expect(geom.stems).toHaveLength(6);
  });

  it('marks dotted 8th and dotted quarter stems with augmentation dots and omits whole-note stems', () => {
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 45,
        steps: 16,
        notes: [
          { s: 3, f: 16, t: 4, d: 3 }, // dotted 8th
          { s: 3, f: 14, t: 10, d: 6 }, // dotted quarter
        ],
      },
    ]);
    const [wholeBar] = structuredBarsToTabBars([
      {
        barNumber: 13,
        steps: 16,
        notes: [{ s: 4, f: 4, t: 0, d: 16, tie: true }],
      },
    ]);

    const geom = computeBarRhythmGeometry(bar!.columns, 16, 4, 188, 1);
    expect(geom.stems).toHaveLength(2);
    expect(geom.stems.every((s) => s.isDotted)).toBe(true);

    const wholeGeom = computeBarRhythmGeometry(wholeBar!.columns, 16, 4, 188, 1);
    expect(wholeGeom.stems).toHaveLength(0);
    expect(wholeGeom.beams).toHaveLength(0);
    expect(wholeGeom.flags).toHaveLength(0);
  });

  it('renders triplet brackets and lifts P.H. above legato H plus bend-release contours', () => {
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 16,
        notes: [
          { s: 3, f: 12, t: 0, d: 2 },
          { s: 3, f: 14, t: 2, d: 2 },
          { s: 3, f: 12, t: 4, d: 2 },
          { s: 2, f: 14, t: 8, d: 4 },
        ],
      },
    ]);
    // Mark first three notes as triplet and first note as legato H + pinch harmonic, fourth note as bend-release
    bar!.columns[0]!.notes[0] = {
      ...bar!.columns[0]!.notes[0]!,
      technique: 'h',
      tuplet: 3,
      harmonic: 'pinch',
    };
    bar!.columns[2]!.notes[0] = { ...bar!.columns[2]!.notes[0]!, tuplet: 3 };
    bar!.columns[4]!.notes[0] = { ...bar!.columns[4]!.notes[0]!, tuplet: 3 };
    bar!.columns[8]!.notes[0] = {
      ...bar!.columns[8]!.notes[0]!,
      technique: 'b',
      bendSemitones: 2,
      bendStyle: 'bend-release',
    };

    const rhythm = computeBarRhythmGeometry(bar!.columns, 16, 4, 188, 1);
    expect(rhythm.triplets).toHaveLength(1);
    expect(rhythm.triplets[0]!.x2).toBeGreaterThan(rhythm.triplets[0]!.x1);

    const artic = computeBarArticulationGeometry(bar!, 188, 16, 1);
    expect(artic.harmonics).toHaveLength(1);
    expect(artic.legatos).toHaveLength(1);
    // P.H. sits cleanly above legato H without overlapping vertically
    expect(artic.harmonics[0]!.y).toBeLessThan(artic.legatos[0]!.labelY - 5);
    expect(artic.bends).toHaveLength(1);
    expect(artic.bends[0]!.releaseCurve).toBeTruthy();
    expect(artic.bends[0]!.releaseArrowPath).toBeTruthy();
  });
});
