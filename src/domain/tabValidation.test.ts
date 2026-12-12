import { describe, expect, it } from 'vitest';
import { createBlankTabDocument, setDurationAtCursor, setFretAtCursor, updateMeasureMeta } from './tabBuilder';
import { structuredBarsToTabBars } from './tabModel';
import {
  arrangeBarsToTimeSignature,
  autoFixArticulations,
  fixAllSafeIssues,
  fixSingleIssue,
  validateTabBar,
  validateTabBars,
  validateTabScore,
} from './tabValidation';

describe('tabValidation', () => {
  it('accepts full and partial measures whose note durations fit within 1 bar', () => {
    const [fullBar, chordBar] = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 16,
        notes: [
          { s: 5, f: 0, t: 0, d: 4 },
          { s: 5, f: 2, t: 4, d: 4 },
          { s: 5, f: 3, t: 8, d: 4 },
          { s: 5, f: 5, t: 12, d: 4 },
        ],
      },
      {
        barNumber: 2,
        steps: 16,
        notes: [
          // Simultaneous 3-note power chord counts once (8 steps = 2 beats)
          { s: 6, f: 3, t: 0, d: 8 },
          { s: 5, f: 5, t: 0, d: 8 },
          { s: 4, f: 5, t: 0, d: 8 },
        ],
      },
    ]);

    expect(validateTabBar(fullBar!).isValid).toBe(true);
    expect(validateTabBar(chordBar!).isValid).toBe(true);
    expect(validateTabBars([fullBar!, chordBar!]).invalidBars).toHaveLength(0);
  });

  it('counts the note and three explicit eighth rests of a complete 2/4 measure', () => {
    const bars = structuredBarsToTabBars([
      {
        barNumber: 163,
        beats: 2,
        steps: 4,
        notes: [{ s: 1, f: 4, t: 0, d: 1 }],
        rests: [{ t: 1, d: 1 }, { t: 2, d: 1 }, { t: 3, d: 1 }],
      },
      { barNumber: 164, beats: 2, steps: 4, notes: [] },
    ]);

    expect(validateTabBar(bars[0]!)).toMatchObject({ isValid: true, usedBeats: 2, usedFraction: 1 });
    expect(validateTabScore(bars).issues).toEqual([]);
    expect(arrangeBarsToTimeSignature(bars)[0]?.columns.map((column) => column.restDurationSteps))
      .toEqual([undefined, 1, 1, 1]);
  });

  it('fills legacy trailing underfill through either safe repair without changing notes', () => {
    const bars = structuredBarsToTabBars([
      { barNumber: 163, beats: 2, steps: 4, notes: [{ s: 1, f: 4, t: 0, d: 1 }] },
      { barNumber: 164, beats: 2, steps: 4, notes: [] },
    ]);
    const report = validateTabScore(bars);
    const issue = report.issues[0]!;
    expect(issue).toMatchObject({ code: 'bar-underfilled', fixable: true, fixLabel: 'Fill with rests' });
    expect(report.fixableCount).toBe(1);

    const fixed = fixSingleIssue(bars, issue);
    expect(fixed[0]?.columns[0]).toEqual(bars[0]?.columns[0]);
    expect(fixed[0]?.columns[1]?.restDurationSteps).toBe(1);
    expect(fixed[0]?.columns[2]?.restDurationSteps).toBe(2);
    expect(fixed[1]).toBe(bars[1]);
    expect(validateTabScore(fixed).issues).toEqual([]);
    expect(fixAllSafeIssues(bars)).toEqual(fixed);
  });

  it('counts overlapping notes and rests once and still warns on uncovered time', () => {
    const bars = structuredBarsToTabBars([
      {
        beats: 2,
        steps: 4,
        notes: [{ s: 1, f: 4, t: 0, d: 3 }, { s: 2, f: 4, t: 1, d: 2 }],
        rests: [{ t: 2, d: 2 }, { t: 3, d: 1 }],
      },
      {
        beats: 2,
        steps: 4,
        notes: [{ s: 1, f: 4, t: 0, d: 1 }],
        rests: [{ t: 3, d: 1 }],
      },
      { beats: 2, steps: 4, notes: [] },
    ]);

    expect(validateTabBar(bars[0]!)).toMatchObject({ isValid: true, usedBeats: 2 });
    expect(validateTabScore(bars).issues).toEqual([
      expect.objectContaining({ barIndex: 1, code: 'bar-underfilled', fixable: false }),
    ]);
    expect(validateTabScore(fixAllSafeIssues(bars)).issues[0]).toMatchObject({ barIndex: 1, code: 'bar-underfilled' });
  });

  it('reports and trims an explicit rest that extends beyond the barline', () => {
    const [bar] = structuredBarsToTabBars([
      { beats: 2, steps: 4, notes: [], rests: [{ t: 3, d: 1 }] },
    ]);
    const bars = [{
      ...bar!,
      columns: bar!.columns.map((column) => (column.stepInBar === 3
        ? { ...column, restDurationSteps: 2 }
        : column)),
    }];

    const issue = validateTabScore(bars).issues[0]!;
    expect(issue).toMatchObject({ code: 'barline-overflow', message: expect.stringContaining('rest at step 4') });
    expect(fixSingleIssue(bars, issue)[0]?.columns[3]?.restDurationSteps).toBe(1);
  });

  it('flags measures whose note durations sum to more than 1 full bar', () => {
    const [overflowBar] = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 16,
        notes: [
          { s: 5, f: 0, t: 0, d: 8 }, // 1/2
          { s: 5, f: 2, t: 4, d: 8 }, // 1/2
          { s: 5, f: 3, t: 8, d: 4 }, // 1/4 -> sum = 5/4 > 1
        ],
      },
    ]);

    const res = validateTabBar(overflowBar!);
    expect(res.isValid).toBe(false);
    expect(res.usedFraction).toBeGreaterThan(1);
    expect(res.badgeLabel).toBe('5/4');
    expect(res.message).toContain('exceeds 4/4');
  });

  it('flags a measure when a late note duration spills past the barline', () => {
    const doc = createBlankTabDocument('Spill Test', null, 120);
    let bars = setFretAtCursor(doc.bars, { barIndex: 0, stepInBar: 12, stringIndex: 3 }, 7, '1/4');
    bars = setDurationAtCursor(bars, { barIndex: 0, stepInBar: 12, stringIndex: 3 }, '1/2');

    const res = validateTabBar(bars[0]!);
    expect(res.isValid).toBe(false);
    expect(res.badgeLabel).toBe('>4/4');
  });

  it('respects freeTime bars and /8 compound meters in error labels', () => {
    const doc = createBlankTabDocument('Compound Test', null, 120);
    let bars = updateMeasureMeta(doc.bars, 0, { beats: 6, beatType: 8 });
    bars = setFretAtCursor(bars, { barIndex: 0, stepInBar: 10, stringIndex: 5 }, 0, '1/4');
    const invalid = validateTabBar(bars[0]!);
    expect(invalid.isValid).toBe(false);
    expect(invalid.badgeLabel).toBe('>6/8');

    const freeBar = { ...bars[0]!, freeTime: true };
    expect(validateTabBar(freeBar).isValid).toBe(true);
  });

  it('detects inverted H/P, dangling ties, note overlaps, and fixes them deterministically', () => {
    const bars = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 16,
        notes: [
          { s: 3, f: 14, t: 0, d: 4, k: 'h' }, // descending H -> should flip to P + overlaps step 2!
          { s: 3, f: 12, t: 2, d: 2 },
          { s: 2, f: 10, t: 4, d: 2, tie: true }, // dangling tie
        ],
      },
    ]);

    const report = validateTabScore(bars);
    const codes = report.issues.map((i) => i.code);
    expect(codes).toContain('invalid-hammer-on');
    expect(codes).toContain('note-overlap');
    expect(codes).toContain('dangling-tie');

    const fixed = fixAllSafeIssues(bars);
    const afterReport = validateTabScore(fixed);
    expect(afterReport.issues.filter((i) => i.fixable)).toHaveLength(0);
    expect(fixed[0]!.columns[0]!.notes[0]!.technique).toBe('p');
    expect(fixed[0]!.columns[0]!.notes[0]!.durationSteps).toBe(2);
    expect(fixed[0]!.columns[4]!.notes[0]!.tied).toBeUndefined();
  });

  it('validates unmatched repeats, volta ordering, roadmap targets, and fret stretch', () => {
    const doc = createBlankTabDocument('Structure Check', null, 120);
    let bars = updateMeasureMeta(doc.bars, 0, { repeatStart: true });
    bars = updateMeasureMeta(bars, 1, { volta: 2, roadmap: 'ds-al-coda' });
    // Impossible 8-fret stretch (frets 1 and 9 on different strings at the same beat)
    bars = setFretAtCursor(bars, { barIndex: 2, stepInBar: 0, stringIndex: 5 }, 1, '1/4');
    bars = setFretAtCursor(bars, { barIndex: 2, stepInBar: 0, stringIndex: 1 }, 9, '1/4');

    const report = validateTabScore(bars);
    const codes = report.issues.map((i) => i.code);
    expect(codes).toContain('unmatched-repeat');
    expect(codes).toContain('invalid-volta');
    expect(codes).toContain('invalid-roadmap');
    expect(codes).toContain('impossible-fret-span');
  });

  it('reflows notes cleanly across barlines with Bar Arranger and fixes single issues', () => {
    const bars = structuredBarsToTabBars([
      {
        barNumber: 1,
        steps: 16,
        notes: [
          { s: 6, f: 0, t: 0, d: 8 },
          { s: 6, f: 2, t: 4, d: 8 },
          { s: 6, f: 3, t: 8, d: 8 },
        ],
      },
    ]);

    const arranged = arrangeBarsToTimeSignature(bars);
    expect(arranged.length).toBe(2);
    expect(validateTabBar(arranged[0]!).isValid).toBe(true);
    expect(validateTabBar(arranged[1]!).isValid).toBe(true);

    const singleReport = validateTabScore(bars);
    const overflowIssue = singleReport.issues.find((i) => i.code === 'bar-overfilled')!;
    const singleFixed = fixSingleIssue(bars, overflowIssue);
    expect(validateTabBar(singleFixed[0]!).isValid).toBe(true);

    const fixedArt = autoFixArticulations(bars);
    expect(fixedArt).toHaveLength(1);
  });

  it('splits non-standard trailing underfill gaps into beat-aligned standard musical rests', () => {
    // 4/4 bar (16 steps) with one 8th note at step 0 (d=2) leaves 14 trailing steps -> 8th rest (2) + dotted-half rest (12)
    const bars = structuredBarsToTabBars([
      { barNumber: 1, beats: 4, steps: 16, notes: [{ s: 1, f: 5, t: 0, d: 2 }] },
      { barNumber: 2, beats: 4, steps: 16, notes: [] },
    ]);
    const report = validateTabScore(bars);
    const underfill = report.issues.find((i) => i.code === 'bar-underfilled')!;
    expect(underfill.fixable).toBe(true);

    const fixed = fixSingleIssue(bars, underfill);
    const rests = fixed[0]!.columns
      .filter((col) => (col.restDurationSteps ?? 0) > 0)
      .map((col) => [col.stepInBar, col.restDurationSteps]);
    expect(rests).toEqual([[2, 2], [4, 12]]);
    expect(validateTabScore(fixed).issues).toEqual([]);
  });

  it('preserves valid polyphonic ringing notes when fixAllSafeIssues has no rhythm repairs', () => {
    const bars = structuredBarsToTabBars([
      {
        barNumber: 1,
        beats: 4,
        steps: 16,
        notes: [
          { s: 6, f: 0, t: 0, d: 8 },
          { s: 3, f: 5, t: 4, d: 4 },
          { s: 2, f: 7, t: 8, d: 4 },
        ],
      },
    ]);
    expect(validateTabScore(bars).fixableCount).toBe(0);
    const repaired = fixAllSafeIssues(bars);
    expect(repaired[0]!.columns[0]!.notes[0]!.durationSteps).toBe(8);
  });
});
