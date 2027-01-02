import { describe, expect, it } from 'vitest';
import type { TabBar } from '../domain/tabModel';
import { normalizeTrackStudioPreferences } from '../domain/trackStudioPrefs';
import {
  estimateBarTimingsFromBeatMap, extractSongChaptersFromTab, resolveSectionFromSyncedTab,
} from './songSectionMath';
import {
  resolveSyncedTabCursor, resolveSyncedTabPositionToSeconds, resolveTabLoopToTrackLoop,
  resolveTrackLoopToTabLoop,
} from './tabSyncMath';
import {
  correctBarTimings, describePlayedBars, estimateTempoTimings, pinMatches, setBarStart,
} from './tabTimeline';

const makeBar = (index: number, properties: Partial<TabBar> = {}): TabBar => ({
  index, beats: 4, stepsPerBar: 4, barNumber: index + 1,
  columns: [0, 1, 2, 3].map(stepInBar => ({
    id: index + '-' + stepInBar, barIndex: index, stepInBar, notes: [],
  })),
  ...properties,
});
const bars = [
  makeBar(0), makeBar(1, { repeatStart: true, section: 'Intro' }), makeBar(2),
  makeBar(3, { volta: 1 }), makeBar(4, { volta: 1, repeatEnd: 2 }),
  makeBar(5, { volta: 2 }), makeBar(6, { volta: 2 }), makeBar(7, { section: 'Verse' }),
  makeBar(8, { repeatStart: true, section: 'Chorus' }), makeBar(9, { repeatEnd: 2 }),
  makeBar(10, { section: 'Solo' }), makeBar(11, { section: 'Chorus' }),
];
const timings = describePlayedBars(bars, estimateTempoTimings(bars, 120));
const fromRepeat = { startBar: 1, startStep: 0, endBar: 2, endStep: 3 };

describe('the timeline shared by Songs, the score and marker detection', () => {
  it('keeps repeat visits on both estimated paths, including both bars of ending 2', () => {
    const beats = Array.from({ length: 65 }, (_, i) => ({
      time: i / 2, isDownbeat: i % 4 === 0, barIndex: Math.floor(i / 4), beatInBar: i % 4 + 1,
      beatsPerBar: 4, localBpm: 120,
    }));
    const estimate = estimateBarTimingsFromBeatMap(bars, beats, 32);
    expect(describePlayedBars(bars, estimate)).toEqual(timings);
    expect(timings.map(b => b.bar_index)).toEqual([0, 1, 2, 3, 4, 1, 2, 5, 6, 7, 8, 9, 8, 9, 10, 11]);
    expect(timings.map(b => b.pass)).toEqual([1, 1, 1, 1, 1, 2, 2, 2, 2, 1, 1, 1, 2, 2, 1, 1]);
    expect(timings.map(b => b.passes)).toEqual([1, 2, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 1, 1]);
  });

  it('honors written beat units and restores earlier tempo on the second pass', () => {
    const odd = [makeBar(0, { repeatStart: true, beats: 7, beatType: 8 }), makeBar(1, { bpm: 60, repeatEnd: 2 })];
    expect(estimateTempoTimings(odd, 120).map(b => b.end_sec)).toEqual([1.75, 5.75, 7.5, 11.5]);
  });

  it('uses each edited pulse in a mixed 4/4 and 7/8 grid, including the final eighth note', () => {
    const mixed = [makeBar(0), makeBar(1, { beats: 7, beatType: 8 })];
    const grid = Array.from({ length: 11 }, (_, i) => ({
      time: i < 4 ? i / 2 : 2 + (i - 4) / 4,
      isDownbeat: i === 0 || i === 4, barIndex: i < 4 ? 0 : 1,
      beatInBar: i < 4 ? i + 1 : i - 3, beatsPerBar: i < 4 ? 4 : 7,
      beatUnit: i < 4 ? 4 : 8, localBpm: i < 4 ? 120 : 240,
    }));
    expect(estimateBarTimingsFromBeatMap(mixed, grid, 3.75)).toEqual(estimateTempoTimings(mixed, 120));
  });

  it('maps a time, a backward seek and a dragged loop to the current pass', () => {
    expect(resolveSyncedTabCursor(10, timings, bars)).toEqual({ bar: 1, step: 0 });
    expect(resolveSyncedTabCursor(14, timings, bars)).toEqual({ bar: 5, step: 0 });
    const jump = (time: number) =>
      resolveSyncedTabPositionToSeconds({ bar: 1, step: 1 }, timings, bars, 0.25, time);
    expect(jump(4)).toBe(2.25);
    expect(jump(12)).toBe(10.25);
    expect(jump(16)).toBe(10.25);
    expect(jump(19)).toBe(2.25);
    const loop = resolveTabLoopToTrackLoop(fromRepeat, timings, bars, 32, 0, 12);
    expect(loop).toEqual({ startTime: 10, endTime: 14 });
    expect(resolveTrackLoopToTabLoop(loop, timings, bars)).toEqual(fromRepeat);
  });

  it('keeps the chosen ending and limits backward seeks to the current repeat', () => {
    for (const map of [timings, estimateTempoTimings(bars, 120)]) {
      const jump = (time: number) =>
        resolveSyncedTabPositionToSeconds({ bar: 1, step: 0 }, map, bars, 0, time);
      expect(jump(16)).toBe(10); // Inside the second ending.
      expect(jump(22)).toBe(2); // In a later, unrelated repeat.
      expect(resolveTabLoopToTrackLoop({ ...fromRepeat, endBar: 4 }, map, bars, 32, 0, 12))
        .toEqual({ startTime: 2, endTime: 10 });
      expect(resolveTabLoopToTrackLoop({ ...fromRepeat, endBar: 6 }, map, bars, 32, 0, 4))
        .toEqual({ startTime: 10, endTime: 18 });
    }
  });

  it('imports a repeated label once and retains separately written names', () => {
    const chapters = extractSongChaptersFromTab(bars, timings, 32, 'synced-tab');
    expect(chapters.map(s => [s.label, s.startTime, s.endTime])).toEqual([
      ['Intro', 2, 18], ['Verse', 18, 20], ['Chorus', 20, 28], ['Solo', 28, 30], ['Chorus', 30, 32],
    ]);
    expect(resolveSectionFromSyncedTab('Chorus', bars, timings, 32)?.range)
      .toEqual({ startTime: 20, endTime: 28 });
  });

  it('leaves a genuine lead-in intact and keeps the correct beat of a partial opening', () => {
    expect(resolveSyncedTabCursor(0, timings.slice(1), bars)).toBeNull();
    expect(resolveSyncedTabCursor(1.98, timings.slice(1), bars)).toBeNull();
    expect(resolveSyncedTabCursor(32, timings, bars)).toBeNull();
    const partial = correctBarTimings(timings, setBarStart([], timings, 1, 0.05)!, 32);
    expect(partial[1]!.start_sec).toBe(0.05);
    expect(resolveSyncedTabCursor(0, partial, bars)).toEqual({ bar: 0, step: 3 });
    const exact = correctBarTimings(timings, setBarStart([], timings, 1, 0)!, 32);
    expect(resolveSyncedTabCursor(0, exact, bars)).toEqual({ bar: 1, step: 0 });
    expect(resolveSyncedTabPositionToSeconds({ bar: 0, step: 0 }, exact, bars)).toBeNull();
    expect(resolveTabLoopToTrackLoop({ ...fromRepeat, startBar: 0, endBar: 0 }, exact, bars, 32)).toBeNull();
    expect(resolveTabLoopToTrackLoop(fromRepeat, exact, bars, 1.7)).toEqual({ startTime: 0, endTime: 1.7 });
    expect(resolveTabLoopToTrackLoop(fromRepeat, timings, bars, 1.7)).toBeNull();
  });

  it('persists pins per source, rejects crossings and reapplies after re-sync', () => {
    const a = setBarStart([], timings, 1, 0)!;
    const b = setBarStart(a, timings, 5, 10)!;
    const c = setBarStart(b, timings, 14, 29)!;
    expect(setBarStart(c, timings, 4, 10)).toBeNull();
    expect(setBarStart(c, timings, 5, 30)).toBeNull();
    const key = JSON.stringify(['recording', 'source']);
    const saved = normalizeTrackStudioPreferences({ syncedTabPins: { [key]: [...c, null, {}, c[0]] } });
    expect(saved.syncedTabPins[key]).toEqual(c);
    expect(saved.syncedTabPins[JSON.stringify(['recording', 'other'])]).toBeUndefined();
    const result = correctBarTimings(timings, c, 40);
    expect([1, 3, 5, 14, 15].map(i => result[i]!.start_sec)).toEqual([0, 5, 10, 29, 31]);
    const updated = describePlayedBars(bars, estimateTempoTimings(bars, 131));
    const reapplied = correctBarTimings(updated, c, 40);
    expect([1, 5, 14].map(i => reapplied[i]!.start_sec)).toEqual([0, 10, 29]);
    const edited = timings.slice(0, 5).concat(timings.slice(7));
    expect(pinMatches(c[1]!, edited, 40)).toBe(false);
    expect(correctBarTimings(edited, c, 40)).toEqual(correctBarTimings(edited, a, 40));
    expect(correctBarTimings(timings, [], 40)).toBe(timings);
  });
});
