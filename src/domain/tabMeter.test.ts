import { describe, expect, it } from 'vitest';
import { createEmptyBar, setFretAtCursor } from './tabBuilder';
import { rebarScore, selectionMeter } from './tabMeter';
import { arrangeBarsToTimeSignature, fixAllSafeIssues, validateTabBar, validateTabScore } from './tabValidation';
import type { TabBar } from './tabModel';

const two = { startBar: 0, endBar: 1 };
const waltz = { beats: 3, beatType: 4 } as const;
const note = (fret: number, durationSteps = 1, stringIndex = 0) =>
  ({ fret, durationSteps, stringIndex, midiNote: 64 + fret - 5 * stringIndex });

function quarters(index: number) {
  const bar = createEmptyBar(index, 4, 4);
  bar.columns.forEach((column, i) => column.notes.push(note(index * 4 + i + 1)));
  return bar;
}

function change(...args: Parameters<typeof rebarScore>) {
  const result = rebarScore(...args);
  if (!result.ok) throw Error(result.reason);
  return result.tracks;
}

function frets(bars: TabBar[]) {
  return bars.map(bar => bar.columns.flatMap(col => col.notes.map(n => n.fret)));
}

describe('rebarScore', () => {
  it('keeps eight quarters in order, filling the ninth beat with a rest', () => {
    const original = [quarters(0), quarters(1)];
    const [bars] = change([original], two, waltz);
    expect(frets(bars!)).toEqual([[1, 2, 3], [4, 5, 6], [7, 8]]);
    expect(bars!.every(b => b.stepsPerBar === 3 && validateTabBar(b).usedFraction === 1)).toBe(true);
    expect(bars![2]!.columns[2]).toMatchObject({ id: 'b2-s2', restDurationSteps: 1 });
    expect(original).toEqual([quarters(0), quarters(1)]);
  });

  it('preserves voices, markings and silence while splitting sustained notes and explicit rests', () => {
    const bar = createEmptyBar(0);
    bar.columns[0]!.restDurationSteps = 10;
    Object.assign(bar.columns[10]!, { notes: [{ ...note(7, 6), accent: true, technique: 'v' }, note(4, 2, 2)],
      dynamic: 'mf', chordName: 'C', pickStroke: 'down' });
    const rest = createEmptyBar(1);
    rest.columns[0]!.restDurationSteps = 16;
    rest.columns[1]!.annotation = 'rit.';
    const [bars] = change([[bar, rest]], two, waltz);
    expect(bars![0]!.columns[10]).toMatchObject({ dynamic: 'mf', chordName: 'C', pickStroke: 'down',
      notes: [{ ...note(7, 2), accent: true, technique: 'v' }, note(4, 2, 2)] });
    expect(bars![1]!.columns[0]!.notes).toEqual([{ ...note(7, 4), tied: true }]);
    expect(bars![1]!.columns[4]!.restDurationSteps).toBe(8);
    expect(bars![1]!.columns[5]!.annotation).toBe('rit.');
    expect(bars![2]!.columns[0]!.restDurationSteps).toBe(8);
    expect(bars!.every(b => validateTabBar(b).isValid)).toBe(true);
  });

  it('uses exact subdivisions across unequal part lengths and mixed source meters', () => {
    const lead = createEmptyBar(0, 4, 12);
    lead.columns[1]!.notes = [note(1)];
    const bass = createEmptyBar(0, 4, 8);
    bass.columns[1]!.notes = [note(2)];
    const odd = createEmptyBar(1, 7, 7, { beatType: 8 });
    odd.columns[6]!.notes = [note(3)];
    expect(selectionMeter([bass, odd], two)).toBe('');
    const parts = change([[lead], [bass, odd]], two, { beats: 5, beatType: 8 });
    for (const bars of parts) {
      expect(bars).toHaveLength(3);
      expect(bars.every(b => b.stepsPerBar === 15 && b.beatType === 8)).toBe(true);
      expect(selectionMeter(bars, two)).toBe('5/8');
    }
    expect(parts[0]![0]!.columns[2]!.notes).toEqual([note(1, 2)]);
    expect(parts[1]![0]!.columns[3]!.notes).toEqual([note(2, 3)]);
    expect(parts[1]![2]!.columns[12]!.notes).toEqual([note(3, 3)]);
  });

  it('pads at tempo, section and repeat boundaries in either part and preserves the unselected bars', () => {
    const lead = [0, 1, 2, 3].map(quarters);
    const bass = [0, 1, 2, 3].map(quarters);
    Object.assign(bass[1]!, { repeatStart: true, repeatEnd: 3 });
    Object.assign(lead[2]!, { bpm: 95, section: 'Solo', doubleBarline: true });
    const parts = change([lead, bass], { startBar: 1, endBar: 2 }, waltz);
    for (const bars of parts) {
      expect(frets(bars)).toEqual([[1,2,3,4], [5,6,7], [8], [9,10,11], [12], [13,14,15,16]]);
      expect(bars[0]).toEqual(lead[0]);
      expect(bars[2]!.columns[1]!.restDurationSteps).toBe(2);
      expect(bars[5]).toMatchObject({ beats: 4, barNumber: 6 });
    }
    expect(parts[1]![1]!.repeatStart).toBe(true);
    expect(parts[1]![2]!.repeatEnd).toBe(3);
    expect(parts[0]![3]).toMatchObject({ bpm: 95, section: 'Solo' });
    expect(parts[0]![4]!.doubleBarline).toBe(true);
  });

  it('preserves blank sustain bars as ties and stops at an explicit rest', () => {
    const chord = createEmptyBar(0, 4, 4);
    chord.columns[0]!.notes = [note(5, 4), note(3, 2, 1)];
    const sustain = createEmptyBar(1, 4, 4);
    const [bars] = change([[chord, sustain]], two, waltz);
    expect(bars).toHaveLength(3);
    expect(bars![1]!.columns[0]!.notes).toEqual([{ ...note(5), tied: true }]);
    expect(bars![1]!.columns[1]!.notes).toEqual([{ ...note(5, 2), tied: true }]);
    expect(bars![2]!.columns[0]!.notes).toEqual([{ ...note(5, 2), tied: true }]);
    expect(bars![2]!.columns[2]!.restDurationSteps).toBe(1);
    expect(sustain.columns[0]!.notes).toEqual([]);

    sustain.columns[0]!.restDurationSteps = 4;
    const [silent] = change([[chord, sustain]], two, waltz);
    expect(silent![1]!.columns[1]!.restDurationSteps).toBe(2);
    expect(silent![2]!.columns[0]!.notes).toEqual([]);
  });

  it('resolves held voices across a selection boundary without rewriting unselected bars', () => {
    const held = [quarters(0), createEmptyBar(1, 4, 4), createEmptyBar(2, 4, 4)];
    const [bars] = change([held], { startBar: 2, endBar: 2 }, waltz);
    expect(bars!.slice(0, 2)).toEqual(held.slice(0, 2));
    expect(bars![2]!.columns[0]!.notes).toEqual([{ ...note(4, 3), tied: true }]);
    expect(validateTabScore(bars!).issues).toEqual([]);
    expect(fixAllSafeIssues(bars!)).toEqual(bars);
    const stopped = [...bars!];
    stopped[1] = createEmptyBar(1, 4, 4);
    stopped[1].columns[0]!.restDurationSteps = 4;
    expect(validateTabScore(stopped).issues.map(issue => issue.code)).toContain('dangling-tie');
    expect(rebarScore([held], { startBar: 0, endBar: 0 }, waltz))
      .toEqual({ ok: false, reason: 'tabs.meterConflict' });
    const [short] = change([[quarters(0)], held.slice(0, 2)], two, waltz);
    expect(frets(short!)).toEqual([[1, 2, 3], [4], []]);
  });

  it('requires matching downbeats across parts while allowing equivalent grids', () => {
    const lead = [createEmptyBar(0, 3, 3), quarters(1)];
    const bass = [createEmptyBar(0, 4, 4), quarters(1)];
    expect(rebarScore([lead, bass], two, waltz)).toEqual({ ok: false, reason: 'tabs.meterConflict' });
    bass[0] = createEmptyBar(0, 6, 6, { beatType: 8 });
    const parts = change([lead, bass], two, waltz);
    for (const bars of parts) expect(bars[1]!.columns[0]!.notes).toEqual([note(5, 2)]);
  });

  it('refuses to shift later downbeats in just one part when repairing an overlap', () => {
    const overlapping = [quarters(0), quarters(1)];
    overlapping[0]!.columns[0]!.notes[0]!.durationSteps = 2;
    const aligned = [quarters(0), quarters(1)];
    expect(rebarScore([overlapping, aligned], two, waltz, true))
      .toEqual({ ok: false, reason: 'tabs.meterConflict' });
  });

  it('lets the user write inside a generated rest without leaving overlaps', () => {
    const [bars] = change([[createEmptyBar(0)]], { startBar: 0, endBar: 0 }, waltz);
    const edited = setFretAtCursor(bars!, { barIndex: 0, stepInBar: 4, stringIndex: 0 }, 3, '1/4');
    expect(edited[0]!.columns.filter(c => c.restDurationSteps).map(c => [c.stepInBar, c.restDurationSteps]))
      .toEqual([[0,4],[8,4]]);
  });

  it('arranges mixed bars using the same conversion without compacting internal gaps', () => {
    const bar = createEmptyBar(0, 3, 3);
    bar.columns[0]!.notes = [note(1)];
    const next = quarters(1);
    expect(arrangeBarsToTimeSignature([bar, next])).toEqual(change([[bar, next]], two, waltz)[0]);
    expect(frets(arrangeBarsToTimeSignature([bar, next]))).toEqual([[1], [5,6,7], [8]]);
  });

  it('refuses impossible grids, conflicting attacks and ties disconnected by boundary padding', () => {
    const huge = [createEmptyBar(0, 4, 97), createEmptyBar(1, 4, 83)];
    expect(rebarScore([huge], two, waltz)).toEqual({ ok: false, reason: 'tabs.meterTooDense' });
    const bars = [quarters(0), quarters(1)];
    bars[0]!.columns[2]!.notes[0]!.durationSteps = 2;
    expect(rebarScore([bars], two, waltz)).toEqual({ ok: false, reason: 'tabs.meterConflict' });
    bars[0] = quarters(0);
    bars[1]!.columns[0]!.notes = [{ ...note(4), tied: true }];
    expect(rebarScore([bars], { startBar: 0, endBar: 0 }, waltz)).toEqual({ ok: false, reason: 'tabs.meterConflict' });
    expect(bars[1]!.columns[0]!.notes[0]!.tied).toBe(true);
  });
});
