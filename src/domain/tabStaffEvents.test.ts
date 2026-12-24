import { describe, expect, it } from 'vitest';
import { createEmptyBar } from './tabBuilder';
import { computeBarColumnGeometry, packBarsIntoFixedSystems } from './tabSheetLayout';
import { estimateSystemRowHeightPx } from './tabSheetVirtualization';
import { STAFF_STEP, type TabStaffOptions } from './tabStaffLayout';
import { tabStaffEvents } from './tabStaffEvents';
import type { TabBar } from './tabModel';

const both: TabStaffOptions = { instrument: 'guitar', scoreView: 'both', capo: 0 };
function score(bars: TabBar[], options = both, width = 1140, zoom = 1) {
  return packBarsIntoFixedSystems(bars, width, zoom, undefined, options);
}

describe('staff rows aligned to TAB', () => {
  it('advances past invalid saved durations without changing the score', () => {
    const bar = createEmptyBar(0, 4, 4);
    bar.columns[0]!.notes.push({ stringIndex: 1, fret: 0, midiNote: 59, durationSteps: 0 });
    bar.columns[1]!.restDurationSteps = -1;
    const staff = score([bar])[0]!.staff!;
    const grid = computeBarColumnGeometry(bar.columns, 200);
    expect(tabStaffEvents(bar, staff, grid).map(e => e.step)).toEqual([0, 1, 2]);
    expect(bar.columns[0]!.notes[0]!.durationSteps).toBe(0);
    expect(tabStaffEvents({ ...bar, beats: 0 }, staff, grid)).toEqual([]);
  });

  it('spells the actual notes of a voicing in its key, regardless of chord label or string order', () => {
    const bar = { ...createEmptyBar(0, 4, 8), keySignature: 'F' };
    bar.columns[0]!.chordName = 'G7';
    bar.columns[0]!.notes = [
      { stringIndex: 0, fret: 10, midiNote: 74, durationSteps: 8 },
      { stringIndex: 4, fret: 10, midiNote: 55, durationSteps: 8 },
      { stringIndex: 2, fret: 4, midiNote: 59, durationSteps: 8 },
    ];
    const staff = score([bar], both, 600, 1.5)[0]!.staff!;
    const grid = computeBarColumnGeometry(bar.columns, 300);
    const events = tabStaffEvents(bar, staff, grid);
    expect(events).toHaveLength(1);
    expect(events[0]!.x * staff.zoom).toBeCloseTo(grid.centers[0]!);
    expect(events[0]!.heads.map(h => [h.y / STAFF_STEP, h.accidental])).toEqual([[2, ''], [0, '='], [-9, '']]);
    expect(events[0]!.base).toBe(128);
  });

  it('separates chromatic neighbors within a chord and cancels a later accidental', () => {
    const bar = { ...createEmptyBar(0, 4, 4), keySignature: 'F' };
    bar.columns[0]!.notes = [{ stringIndex: 1, fret: 7, midiNote: 66 }, { stringIndex: 0, fret: 3, midiNote: 67 }];
    bar.columns[1]!.notes = [{ stringIndex: 1, fret: 6, midiNote: 65 }];
    const events = tabStaffEvents(bar, score([bar])[0]!.staff!, computeBarColumnGeometry(bar.columns, 200));
    expect(events[0]!.heads.map(h => [h.y / STAFF_STEP, h.accidental])).toEqual([[-4, '^'], [-5, '']]);
    expect(events[1]!.heads[0]!.accidental).toBe('=');
  });

  it('uses capo once, retains the sounding octave of the 12th-fret natural harmonic, and supports bass', () => {
    const bar = createEmptyBar(0, 4, 8);
    bar.columns[2]!.notes.push({ stringIndex: 0, fret: 12, midiNote: 76, durationSteps: 4, harmonic: 'natural' });
    const at = (options: TabStaffOptions) => tabStaffEvents(bar, score([bar], options)[0]!.staff!,
      computeBarColumnGeometry(bar.columns, 340))[1]!;
    expect(at(both)).toMatchObject({ step: 2, base: 64, top: -10 * STAFF_STEP });
    expect(at({ ...both, capo: 1 }).top).toBe(-11 * STAFF_STEP);
    bar.columns[2]!.notes = [{ stringIndex: 3, fret: 0, midiNote: 28, durationSteps: 4 }];
    expect(at({ ...both, instrument: 'bass' }).top).toBe(6 * STAFF_STEP);
  });

  it('repeats the key on wraps but prints the meter only at the pickup and on changes', () => {
    const bars = [
      { ...createEmptyBar(0, 1, 2), anacrusis: true, keySignature: 'F' },
      createEmptyBar(1, 4, 8),
      { ...createEmptyBar(2, 7, 14), beatType: 8 as const, keySignature: 'Bb' },
      ...Array.from({ length: 8 }, (_, i) => ({ ...createEmptyBar(i + 3, 7, 14), beatType: 8 as const })),
    ];
    const systems = score(bars);
    expect(systems[0]!.bars).toHaveLength(2);
    expect(systems[0]!.barWidths[0]).toBeLessThan(systems[0]!.barWidths[1]!);
    expect(systems[0]!.staff).toMatchObject({ beats: 4, beatType: 4, key: { id: 'F' } });
    expect(systems.length).toBeGreaterThan(2);
    expect(systems.map(s => s.staff!.timeSignature).filter(Boolean)).toEqual(['4/4', '7/8']);
    const narrow = score([...bars, createEmptyBar(bars.length, 4, 8)], both, 210);
    expect(narrow[0]!.bars).toHaveLength(1);
    expect(narrow.map(s => s.staff!.timeSignature).filter(Boolean)).toEqual(['4/4', '7/8', '4/4']);
    for (const system of systems.slice(1)) {
      expect(system.staff).toMatchObject({ beats: 7, beatType: 8, key: { id: 'Bb' } });
    }
    expect(systems.flatMap(s => s.bars)).toEqual(bars);
    expect(score(bars, { ...both, scoreView: 'tab' })).toEqual(packBarsIntoFixedSystems(bars, 1140));
  });

  it('lays out rests without a column grid and accounts for notation in virtual rows', () => {
    const bar = { ...createEmptyBar(0, 3, 6), columns: [] };
    const sys = score([bar])[0]!;
    const events = tabStaffEvents(bar, sys.staff!, computeBarColumnGeometry([], 220));
    expect(events).toMatchObject([{ heads: [], x: 110, base: 128, dots: 0 }]);
    const tab = score([bar], { ...both, scoreView: 'tab' })[0]!;
    const staff = score([bar], { ...both, scoreView: 'staff' })[0]!;
    expect(estimateSystemRowHeightPx(sys, 6, 1) - estimateSystemRowHeightPx(tab, 6, 1)).toBe(sys.staff!.heightPx);
    expect(estimateSystemRowHeightPx(staff, 6, 1)).toBeLessThan(estimateSystemRowHeightPx(sys, 6, 1));
  });
});
