import { describe, expect, it } from 'vitest';
import { structuredBarsToTabBars } from './tabModel';
import { computeBarColumnGeometry, packBarsIntoFixedSystems, tabTieNeighbors } from './tabSheetLayout';
import {
  computeBarArticulationGeometry,
  formatBendPitchLabel,
  tabTechniqueSpans,
} from './tabArticulationGeometry';

function arc(path: string) {
  const [x1, y1, cx, cy, x2, y2] = path.match(/-?\d+(?:\.\d+)?/g)!.map(Number) as
    [number, number, number, number, number, number];
  return { x1, y1, cx, cy, x2, y2 };
}

describe('tabArticulationGeometry', () => {
  it('groups technique markings across blank grid steps until a rest or unmarked attack', () => {
    const [bar] = structuredBarsToTabBars([{
      steps: 12,
      notes: [
        ...[0, 3, 6, 10].map(t => ({ s: 4, f: 5, t, d: 1, k: 'pm' as const, letRing: true })),
        { s: 4, f: 7, t: 8, d: 1 },
      ],
      rests: [{ t: 4, d: 2 }],
    }]);
    const spans = [{ start: 0, end: 3 }, { start: 6, end: 6 }, { start: 10, end: 10 }];
    expect(tabTechniqueSpans(bar!.columns)).toEqual({ pmSpans: spans, letRingSpans: spans });
  });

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

  it.each([0, 2])('joins partial chord ties at the barline with %i px of staff padding', padding => {
    const bars = structuredBarsToTabBars([
      { steps: 8, notes: [{ s: 2, f: 4, t: 0, d: 8 }, { s: 4, f: 12, t: 0, d: 8 }] },
      { steps: 8, notes: [
        { s: 2, f: 4, t: 0, d: 2, tie: true }, { s: 4, f: 12, t: 0, d: 2, tie: true },
        { s: 6, f: 0, t: 0, d: 2 }, // A lower voice enters while the other two ring.
        { s: 1, f: 2, t: 5, d: 3 },
      ] },
    ]);
    const system = packBarsIntoFixedSystems(bars, 900)[0]!;
    const width = system.barWidths[0]! - 2 * padding;
    const layout = (i: number) => ({ ...tabTieNeighbors(system, i), horizontalPaddingPx: padding });
    const outgoing = computeBarArticulationGeometry(bars[0]!, width, 16, 1, bars[1]!.columns[0], layout(0));
    const incoming = computeBarArticulationGeometry(bars[1]!, width, 16, 1, undefined, layout(1));
    expect(outgoing.ties).toHaveLength(2);
    expect(incoming.ties).toHaveLength(2);
    for (const [i, tie] of outgoing.ties.entries()) {
      const a = arc(tie.path);
      const b = arc(incoming.ties[i]!.path);
      expect(a.x2).toBe(width + padding);
      expect(b.x1 + padding).toBe(0);
      expect(a.y2).toBe(b.y1);
      expect(a.y1).toBe(b.y2);
      // The slopes must agree even when the barline is far from the arc's midpoint.
      const slope = (a.y2 - a.cy) / (a.x2 - a.cx);
      expect(slope).toBeCloseTo((b.cy - b.y1) / (b.cx - b.x1), 2);
      expect(Math.abs(slope)).toBeGreaterThan(0.01);
    }
  });

  it('does not link an earlier matching fret across an intervening attack or rest', () => {
    const [bar, next] = structuredBarsToTabBars([
      { steps: 8, notes: [{ s: 2, f: 5, t: 0, d: 4 }, { s: 2, f: 7, t: 4, d: 4 }] },
      { steps: 8, notes: [{ s: 2, f: 5, t: 0, d: 8, tie: true }] },
    ]);
    const outgoing = () => computeBarArticulationGeometry(bar!, 188, 16, 1, next!.columns[0]).ties;
    expect(outgoing()).toHaveLength(0);
    bar!.columns[4]!.notes = [];
    bar!.columns[4]!.restDurationSteps = 4;
    expect(outgoing()).toHaveLength(0);
  });

  it('keeps both ends of a wrapped tie inside their own row and clear of the frets', () => {
    const bars = structuredBarsToTabBars([
      { steps: 16, notes: [{ s: 1, f: 12, t: 15, d: 1 }] },
      { steps: 16, notes: [{ s: 1, f: 12, t: 0, d: 16, tie: true }] },
    ]);
    const systems = packBarsIntoFixedSystems(bars, 220, 1.5);
    expect(systems).toHaveLength(2);
    const [outgoing, incoming] = systems.map((system, i) => {
      const width = system.barWidths[0]! - 4;
      const geom = computeBarArticulationGeometry(bars[i]!, width, 20, 1.5, bars[i + 1]?.columns[0],
        { ...tabTieNeighbors(system, 0), horizontalPaddingPx: 2 });
      const part = arc(geom.ties[0]!.path);
      expect(part.x1).toBeLessThan(part.x2);
      expect(part.x1).toBeGreaterThanOrEqual(-2);
      expect(part.x2).toBeLessThanOrEqual(width + 2);
      return part;
    });
    expect(outgoing!.y2).toBe(outgoing!.cy);
    expect(incoming!.y1).toBe(incoming!.cy);
  });

  it('suppresses orphaned incoming cross-barline ties on bar 0, after rests, and across wraps', () => {
    const [restBar, tiedBar] = structuredBarsToTabBars([
      { steps: 8, notes: [{ s: 2, f: 5, t: 0, d: 4 }] },
      { steps: 8, notes: [{ s: 2, f: 5, t: 0, d: 8, tie: true }] },
    ]);
    restBar!.columns[4]!.restDurationSteps = 4;

    // Bar 0 (prevBar: null) never renders an orphaned incoming tie
    expect(
      computeBarArticulationGeometry(tiedBar!, 188, 16, 1, undefined, {
        horizontalPaddingPx: 2,
        prevBar: null,
      }).ties,
    ).toHaveLength(0);

    // Same-row bar preceded by a rest suppresses the dangling incoming half-tie
    const system = packBarsIntoFixedSystems([restBar!, tiedBar!], 900)[0]!;
    expect(
      computeBarArticulationGeometry(tiedBar!, 188, 16, 1, undefined, {
        ...tabTieNeighbors(system, 1),
        horizontalPaddingPx: 2,
        prevBar: restBar!,
      }).ties,
    ).toHaveLength(0);

    // Wrapped row preceded by a rest also suppresses the dangling incoming half-tie
    expect(
      computeBarArticulationGeometry(tiedBar!, 188, 16, 1, undefined, {
        horizontalPaddingPx: 2,
        prevBar: restBar!,
      }).ties,
    ).toHaveLength(0);
  });

  it('separates bend arrowheads above legato labels and trims vibratos away from H/P markers', () => {
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 88,
        steps: 12,
        notes: [
          { s: 3, f: 9, t: 0, d: 1, k: 'b', bend: 2 },
          { s: 3, f: 7, t: 1, d: 1, k: 'h' },
          { s: 3, f: 9, t: 2, d: 1, k: 'p' },
          { s: 3, f: 7, t: 3, d: 1, k: 'h' },
          { s: 3, f: 9, t: 4, d: 3, k: 'v' },
          { s: 3, f: 9, t: 8, d: 2, k: 'b', bend: 2, bendStyle: 'bend-release' },
          { s: 3, f: 7, t: 10, d: 2 },
        ],
      },
    ]);

    const geom = computeBarArticulationGeometry(bar!, 360, 15.2, 1);
    expect(geom.bends).toHaveLength(2);
    expect(geom.legatos).toHaveLength(3);
    expect(geom.vibratos).toHaveLength(1);

    // Tier 2 bend arrowheads sit strictly above Tier 1 legato H/P baselines
    for (const bend of geom.bends) {
      for (const leg of geom.legatos) {
        expect(bend.tipY).toBeLessThan(leg.labelY - 10);
        expect(bend.labelY).toBeLessThan(bend.tipY);
      }
    }

    // Vibrato ribbon starts cleanly past the preceding H label instead of overlapping it
    const lastLegato = geom.legatos[geom.legatos.length - 1]!;
    const vibStartX = Number(geom.vibratos[0]!.wavePath.match(/^M\s+(-?\d+(?:\.\d+)?)/)?.[1]);
    expect(vibStartX).toBeGreaterThanOrEqual(lastLegato.labelX + 5);

    // Bend-release landing arrow stays strictly to the left of the following fret 7
    const colGeom = computeBarColumnGeometry(bar!.columns, 360);
    const releaseBend = geom.bends[1]!;
    expect(releaseBend.releaseArrowPath).toBeDefined();
    const relTipX = Number(releaseBend.releaseArrowPath!.match(/^M\s+(-?\d+(?:\.\d+)?)/)?.[1]);
    expect(relTipX).toBeLessThan(colGeom.centers[10]! - 5);
  });

  it('draws outgoing and incoming wrapped half-ties across split continuation slices of a dense bar', () => {
    const [fullBar] = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 16,
        notes: [
          { s: 3, f: 9, t: 0, d: 4 },
          { s: 3, f: 9, t: 7, d: 1 },
          { s: 3, f: 9, t: 8, d: 4, tie: true },
        ],
      },
    ]);
    const slice0 = { ...fullBar!, columns: fullBar!.columns.slice(0, 8) };
    const slice1 = { ...fullBar!, columns: fullBar!.columns.slice(8) };

    const outGeom = computeBarArticulationGeometry(slice0, 200, 16, 1, slice1.columns[0], {
      horizontalPaddingPx: 2,
      prevBar: null,
    });
    expect(outGeom.ties).toHaveLength(1);
    expect(outGeom.ties[0]!.key).toContain('tie-out-');

    const inGeom = computeBarArticulationGeometry(slice1, 200, 16, 1, undefined, {
      horizontalPaddingPx: 2,
      prevBar: slice0,
    });
    expect(inGeom.ties).toHaveLength(1);
    expect(inGeom.ties[0]!.key).toContain('tie-in-');
  });

  it('clamps wide chord badge centers within measure bounds including leading staff pad', () => {
    const [bar] = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 8,
        notes: [
          { s: 2, f: 5, t: 0, d: 4 },
          { s: 2, f: 7, t: 7, d: 1 },
        ],
      },
    ]);
    bar!.columns[0]!.chordName = 'Ebmaj13';
    bar!.columns[7]!.chordName = 'Gmaj13';

    const geom = computeBarArticulationGeometry(bar!, 180, 15.2, 1, undefined, {
      horizontalPaddingPx: 4,
      leadingPaddingPx: 12,
    });
    expect(geom.badges).toHaveLength(2);
    const leftChord = geom.badges[0]!;
    const rightChord = geom.badges[1]!;
    expect(leftChord.x).toBeGreaterThanOrEqual(-6 + 10);
    expect(rightChord.x).toBeLessThanOrEqual(180 - 20);
  });
});
