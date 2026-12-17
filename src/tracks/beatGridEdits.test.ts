import { describe, expect, it } from 'vitest';
import {
  changeMeter, clearBars, defaultGroups, findMeterConflict, initialBeatGrid, insertPulse, meterAt, moveBarline, movePulse,
  parseBeatTime, parseGroups, patternFor, removePulse, setBarline,
} from './beatGridEdits';
import type { BeatGrid, BeatMap, GridMeter } from './types';

const meter: GridMeter = { time: 1, beats: 7, unit: 8, groups: [2, 2, 3],
  accents: patternFor([2, 2, 3]), pulse: 'unit', clicks: 'groups' };
const grid: BeatGrid = {
  pulses: [0, 1, 2, 3, 4, 5].map(time => ({ time, source_time: time, downbeat: time === 1, pinned: false })),
  meters: [meter], section_edges: [3], boundaries: [1],
};

describe('manual beat corrections', () => {
  it('keeps editable markers with the beat and leaves original evidence and practice sections fixed', () => {
    const moved = movePulse(grid, 1, 1.001, 6);
    expect(moved.pulses[1]).toMatchObject({ time: 1.001, source_time: 1 });
    expect(moved.meters[0]?.time).toBe(1.001);
    expect(moved.boundaries).toEqual([1.001]);
    expect(moved.section_edges).toEqual([3]);
    expect(movePulse(grid, 1, 2, 6)).toBe(grid);
    expect(movePulse(grid, 5, 6.01, 6)).toBe(grid);
    expect(movePulse(grid, 0, -0.01, 6)).toBe(grid);
  });
  it('clears only the bar layout and can start over on the chosen beat', () => {
    const inserted = insertPulse(movePulse(setBarline(grid, 2, false), 1, 1.01, 6), 0.4);
    const edited: BeatGrid = {
      ...inserted, pulses: inserted.pulses.map((p, i) => i === 2 ? { ...p, inferred_unit: 8 } : p),
    };
    const blank = clearBars(edited);
    expect(blank.rebuild_bars).toBe(true);
    expect(blank.meters).toEqual([]);
    expect(blank.boundaries).toEqual([1.01]);
    expect(blank.section_edges).toEqual([3]);
    expect(blank.pulses).toEqual(edited.pulses.map(({ time, source_time }) =>
      ({ time, source_time, downbeat: false, pinned: false })));
    const restarted = clearBars(edited, 1);
    expect(restarted.pulses.filter(p => p.downbeat || p.pinned))
      .toEqual([{ time: 0.4, source_time: null, downbeat: true, pinned: true }]);
    expect(edited.pulses[2]).toMatchObject({ downbeat: true, inferred_unit: 8 });
  });
  it('resumes the previous meter on a fresh bar after one short bar', () => {
    const changed = changeMeter({ ...grid, section_edges: [] }, 2, {
      ...meter, beats: 2, groups: [2], accents: patternFor([2]), one_bar: true,
    });
    expect(meterAt(changed, 2)).toMatchObject({ beats: 2, unit: 8 });
    expect(meterAt(changed, 3)?.one_bar).toBe(true);
    expect(meterAt(changed, 4)).toBe(meter);
    expect(findMeterConflict(setBarline(changed, 4, true))).toBeUndefined();
    expect(findMeterConflict(setBarline(changed, 5, true))).toMatchObject({ start: 1, pin: 5 });
    expect(meterAt({ ...changed, section_edges: [4] }, 4)).toBeUndefined();
    expect(meterAt({ ...changed, boundaries: [3] }, 4)).toBeUndefined();
  });
  it('pins both barline decisions without shifting the pulse', () => {
    const moved = moveBarline(grid, 1, 2);
    expect(moved.pulses.map(p => p.time)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(moved.pulses[1]).toMatchObject({ pinned: true, downbeat: false });
    expect(moved.pulses[2]).toMatchObject({ pinned: true, downbeat: true });
    expect(moved.meters[0]?.time).toBe(2);
    expect(setBarline(moved, 1, false, false).pulses[1]?.pinned).toBe(false);
  });
  it('adds and removes anchors without leaking a meter or a boundary', () => {
    expect(insertPulse(grid, 1)).toBe(grid);
    const added = insertPulse(grid, 0.4);
    expect(added.pulses[1]).toMatchObject({ source_time: null, time: 0.4 });
    expect(removePulse(added, 1)).toEqual(grid);
    expect(removePulse(grid, 1)).toMatchObject({ meters: [], boundaries: [] });
  });
  it('ends inherited meter at the first explicit boundary or practice edge', () => {
    expect(meterAt(grid, 2)).toBe(meter);
    expect(meterAt(grid, 3)).toBeUndefined();
    expect(meterAt({ ...grid, boundaries: [2] }, 2)).toBeUndefined();
    expect(meterAt(changeMeter(grid, 2, { ...meter, unit: 16 }), 2)?.unit).toBe(16);
    expect(meterAt(changeMeter(grid, 1), 1)).toBeUndefined();
  });
  it('locates conflicting pins for written or grouped pulses and respects both kinds of boundary', () => {
    const metered = changeMeter({ ...grid, section_edges: [] }, 1, {
      ...meter, beats: 5, groups: [3, 2], accents: patternFor([3, 2]),
    });
    const pinned = setBarline(metered, 5, true);
    expect(findMeterConflict(pinned)).toMatchObject({ start: 1, pin: 5 });
    expect(findMeterConflict({ ...pinned, boundaries: [5] })).toBeUndefined();
    expect(findMeterConflict({ ...pinned, section_edges: [4.5] })).toBeUndefined();
    const grouped = changeMeter(pinned, 1, { ...pinned.meters[0]!, pulse: 'group' });
    expect(findMeterConflict(grouped)).toBeUndefined();
    expect(findMeterConflict(setBarline(grouped, 3, false))).toMatchObject({ start: 1, pin: 3 });
    expect(findMeterConflict(changeMeter(pinned, 1))).toBeUndefined();
  });
  it('uses the active time offset and only saved practice section edges', () => {
    const map: BeatMap = {
      engine: 'test', model: 'test', analyzed_at: '', version: 1, segments: [],
      min_bpm: 60, max_bpm: 60, dominant_beats_per_bar: 4, is_variable_tempo: false,
      overrides: { tempo_multiplier: 1, downbeat_shift: 0, offset_ms: 12 },
      median_bpm: 60, duration_seconds: 7,
      beats: grid.pulses.map(p => ({
        time: p.time, is_downbeat: p.downbeat, local_bpm: 60,
        bar_index: 0, beat_in_bar: 1, beats_per_bar: 4,
      })),
    };
    const draft = initialBeatGrid(map, {
      sections: [{ id: 'a', name: 'A', startMarkerId: '1', endMarkerId: '3' }],
      markers: [1, 2, 3].map(time => ({ id: String(time), time, color: 'info', label: '' })),
      markersLocked: false,
    });
    expect(draft.pulses[1]).toMatchObject({ time: 1.012, source_time: 1 });
    expect(draft.section_edges).toEqual([1, 3]);
  });
  it('validates timestamps, custom grouping and group accents', () => {
    expect(parseBeatTime('1:03.053')).toBe(63.053);
    expect(parseBeatTime('63.053')).toBe(63.053);
    expect(parseBeatTime('1:60')).toBeNull();
    expect(parseBeatTime('')).toBeNull();
    expect(parseGroups('3 + 2 + 2', 7)).toEqual([3, 2, 2]);
    expect(parseGroups('2+2+2', 7)).toBeNull();
    expect(parseGroups('0+7', 7)).toBeNull();
    expect(defaultGroups(6, 8)).toEqual([3, 3]);
    expect(patternFor(defaultGroups(7, 8))).toEqual(['accent','normal','accent','normal','accent','normal','normal']);
  });
});
