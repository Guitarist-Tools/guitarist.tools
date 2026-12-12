import { describe, expect, it } from 'vitest';
import { structuredBarsToTabBars } from './tabModel';
import {
  computeBarArticulationGeometry,
  formatBendPitchLabel,
} from './tabArticulationGeometry';

describe('tabArticulationGeometry', () => {
  it('formats standard guitar bend pitch intervals concisely', () => {
    expect(formatBendPitchLabel(1)).toBe('½');
    expect(formatBendPitchLabel(2)).toBe('1');
    expect(formatBendPitchLabel(undefined)).toBe('1');
    expect(formatBendPitchLabel(3)).toBe('1½');
    expect(formatBendPitchLabel(4)).toBe('2');
  });

  it('builds bend curves from note strings, legato slurs, vibrato ribbons, and connected slides', () => {
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 8,
        notes: [
          { s: 3, f: 14, t: 0, d: 2, k: 'b', bend: 1 },
          { s: 2, f: 14, t: 0, d: 2, k: 'b', bend: 1 },
          { s: 2, f: 15, t: 2, d: 1, k: 'p' },
          { s: 2, f: 12, t: 3, d: 1, k: 's' },
          { s: 2, f: 14, t: 4, d: 1 },
          { s: 3, f: 12, t: 6, d: 2, k: 'v' },
        ],
      },
    ]);

    const geom = computeBarArticulationGeometry(bar!, 156, 13.44, 1);

    expect(geom.bends).toHaveLength(1);
    expect(geom.bends[0]!.curves).toHaveLength(2);
    expect(geom.bends[0]!.label).toBe('½');
    expect(geom.bends[0]!.tipY).toBeLessThan(0);

    expect(geom.legatos).toHaveLength(1);
    expect(geom.legatos[0]!.label).toBe('P');

    expect(geom.slides).toHaveLength(1);
    expect(geom.slides[0]!.kind).toBe('connect');
    expect(geom.slides[0]!.y2).toBeLessThan(geom.slides[0]!.y1);

    expect(geom.vibratos).toHaveLength(1);
    expect(geom.vibratos[0]!.wavePath.split('L').length).toBeGreaterThan(6);
  });

  it('only extends a slur to a barline when there is a landing on the same string', () => {
    const [bar, next] = structuredBarsToTabBars([
      { barNumber: 1, steps: 8, notes: [{ s: 2, f: 7, t: 7, d: 1, k: 'p' }] },
      { barNumber: 2, steps: 8, notes: [{ s: 2, f: 5, t: 0, d: 1 }] },
    ]);
    expect(computeBarArticulationGeometry(bar!, 400, 24).legatos).toEqual([]);
    const across = computeBarArticulationGeometry(bar!, 400, 24, 1, next!.columns[0]);
    expect(across.legatos).toHaveLength(1);
    expect(across.legatos[0]?.label).toBe('P');
  });

  it('renders slide-in (/4) instead of spanning across intervening notes to a same-fret note', () => {
    // Mirrors Supersonic Chorus Bar 37: /4 on A, 2 on D, 4p2 on A
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 37,
        steps: 16,
        notes: [
          { s: 5, f: 4, t: 0, d: 2, k: 's' },
          { s: 4, f: 2, t: 2, d: 2 },
          { s: 5, f: 4, t: 4, d: 2, k: 'p' },
          { s: 5, f: 2, t: 6, d: 4 },
        ],
      },
    ]);

    const geom = computeBarArticulationGeometry(bar!, 188, 13.44, 1);

    expect(geom.slides).toHaveLength(1);
    expect(geom.slides[0]!.kind).toBe('in');
    // Slide-in sits immediately to the left of step 0's fret (never spans across to step 4)
    expect(geom.slides[0]!.x2).toBeLessThan(12);
    expect(geom.slides[0]!.y2).toBeLessThan(geom.slides[0]!.y1);
  });

  it('draws intra-bar, incoming, and outgoing cross-barline sustain tie arcs', () => {
    const [bar1, bar2] = structuredBarsToTabBars([
      {
        barNumber: 12,
        steps: 16,
        notes: [{ s: 4, f: 4, t: 14, d: 2 }],
      },
      {
        barNumber: 13,
        steps: 16,
        notes: [{ s: 4, f: 4, t: 0, d: 16, tie: true }],
      },
    ]);

    const g1 = computeBarArticulationGeometry(bar1!, 188, 13.44, 1, bar2!.columns[0]);
    const g2 = computeBarArticulationGeometry(bar2!, 188, 13.44, 1, bar2!.columns[0]);

    expect(g1.ties).toHaveLength(1);
    expect(g1.ties[0]!.key).toContain('tie-out');
    // Bar 13 receives incoming tie from Bar 12 AND sends outgoing tie to Bar 14
    expect(g2.ties).toHaveLength(2);
    expect(g2.ties.some((t) => t.key.includes('tie-in'))).toBe(true);
    expect(g2.ties.some((t) => t.key.includes('tie-out'))).toBe(true);
  });
});
