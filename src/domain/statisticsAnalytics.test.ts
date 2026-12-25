import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from './backup';
import { DEFAULT_EXERCISE_PREFS } from './exercisePrefs';
import { getExerciseStats, getPracticeStreak, getWeeklyMinutes } from './progress';
import { newStudy, reviseStudy } from './studies';
import { getRhythmBpmId, getRhythmPattern } from './rhythm';
import {
  normalizePracticeActivities,
  sanitizePracticeActivity,
  upsertPracticeActivityList,
  type PracticeActivityEntry,
} from './practiceActivity';
import {
  buildCategoryBreakdown,
  buildPracticeHeatmap,
  buildPracticeInsights,
  buildPracticeItemSummaries,
  buildPracticeVolumeSeries,
  buildUnifiedActivityFeed,
  buildUnifiedBpmRecords,
  computeOverviewKpis,
  computeUnifiedStreaks,
  filterActivitiesByInstrument,
  filterActivitiesByPeriod,
  filterBpmLogsByInstrument,
  getUnifiedWeeklyMinutes,
} from './statisticsAnalytics';
import {
  buildTrackedActivityEntry,
  createTrackerState,
  hasCapturablePractice,
  identifyExercise,
} from '../hooks/usePracticeActivityTracker';
import { createInitialPracticeData, normalizePracticeData } from '../state/storage';

function makeActivity(overrides: Partial<PracticeActivityEntry> = {}): PracticeActivityEntry {
  return {
    id: overrides.id ?? 'act-1',
    source: overrides.source ?? 'exercise',
    category: overrides.category ?? 'rhythm',
    itemId: overrides.itemId ?? 'exercise:gallop-sync:gallop',
    title: overrides.title ?? 'Gallop 16ths',
    subtitle: overrides.subtitle ?? 'Gallop & Rhythm Sync',
    exerciseType: overrides.exerciseType ?? 'gallop-sync',
    ...(overrides.instrument ? { instrument: overrides.instrument } : {}),
    workoutId: overrides.workoutId,
    workoutName: overrides.workoutName,
    route: overrides.route ?? '/exercises?tab=gallop-sync&pattern=gallop',
    startedAtIso: overrides.startedAtIso ?? '2026-12-03T10:00:00.000Z',
    endedAtIso: overrides.endedAtIso ?? '2026-12-03T10:08:00.000Z',
    durationSec: overrides.durationSec ?? 480,
    metrics: overrides.metrics ?? {
      bpm: 140,
      peakBpm: 145,
      targetBpm: 165,
      accuracyPct: 88,
      hits: 44,
      misses: 6,
      attempts: 50,
      bestStreak: 19,
      avgTimingOffsetMs: -9.5,
      usedGuitarInput: true,
    },
  };
}

describe('practiceActivity normalization & tracker helpers', () => {
  it('sanitizes valid entries, clamps out-of-range metrics, and rejects malformed records', () => {
    expect(sanitizePracticeActivity(null)).toBeNull();
    expect(sanitizePracticeActivity({ id: 'x', source: 'invalid' })).toBeNull();

    const clean = sanitizePracticeActivity({
      ...makeActivity(),
      metrics: {
        bpm: 135.6,
        accuracyPct: 120,
        avgTimingOffsetMs: -12.34,
        usedGuitarInput: true,
      },
    });
    expect(clean).not.toBeNull();
    expect(clean!.metrics.bpm).toBe(136);
    expect(clean!.metrics.accuracyPct).toBe(100);
    expect(clean!.metrics.avgTimingOffsetMs).toBe(-12.3);
  });

  it('upserts entries by id while preserving newest-first ordering', () => {
    const older = makeActivity({ id: 'a1', endedAtIso: '2026-12-01T10:00:00.000Z', durationSec: 120 });
    const newer = makeActivity({ id: 'a2', endedAtIso: '2026-12-03T10:00:00.000Z', durationSec: 180 });
    let list = normalizePracticeActivities([older, newer, older]);
    expect(list.map((e) => e.id)).toEqual(['a2', 'a1']);

    const updated = { ...newer, durationSec: 360 };
    list = upsertPracticeActivityList(list, updated);
    expect(list).toHaveLength(2);
    expect(list[0]!.durationSec).toBe(360);
  });

  it('preserves variants for renamed trainers and uses one item per copy across edits', () => {
    const trainer = { id: 'gallop-sync', trainer: 'gallop-sync', title: 'Rhythm Trainer' } as const;
    const original = makeActivity({ workoutId: 'wk-intro' });
    expect(identifyExercise(original, trainer)).toEqual({ ...original, subtitle: trainer.title });
    const copy = { ...trainer, id: 'custom-verse', title: 'Verse' };
    const itemId = 'exercise:gallop-sync:custom-verse';
    expect(identifyExercise(original, copy)).toMatchObject({
      title: 'Verse', subtitle: original.title, route: '/exercises?tab=custom-verse', itemId, workoutId: 'wk-intro',
    });
    const edited = { ...original, title: 'Reverse Gallop', itemId: 'exercise:gallop-sync:reverse' };
    expect(identifyExercise(edited, copy)).toMatchObject({ itemId, subtitle: edited.title });
    const other = makeActivity({ exerciseType: 'open-chords', subtitle: 'C – G – Am' });
    expect(identifyExercise(other, copy)).toBe(other);
    expect(identifyExercise(other, { id: 'custom-pop', trainer: 'open-chords', title: 'Pop' }))
      .toMatchObject({ itemId: 'exercise:open-chords:custom-pop', title: 'Pop', subtitle: other.subtitle });
  });

  it('captures tracker entries only when active duration or graded reps meet minimum threshold', () => {
    expect(hasCapturablePractice(2, {})).toBe(false);
    expect(hasCapturablePractice(5, {})).toBe(true);
    expect(hasCapturablePractice(2, { attempts: 3 })).toBe(true);
    expect(hasCapturablePractice(2, { completedCycles: 1 })).toBe(true);

    const state = {
      ...createTrackerState(),
      entryId: 'act-track-1',
      startedAtIso: '2026-12-03T10:00:00.000Z',
      activeSec: 42.4,
    };
    const built = buildTrackedActivityEntry(
      state,
      {
        source: 'tab',
        category: 'tabs',
        itemId: 'tab:seek:rhythm',
        title: 'Seek and Destroy',
        route: '/tabs?tab=seek',
      },
      { bpm: 120, speedPct: 85, usedGuitarInput: true },
      Date.parse('2026-12-03T10:01:00.000Z'),
    );
    expect(built).not.toBeNull();
    expect(built!.durationSec).toBe(42);
    expect(built!.metrics.speedPct).toBe(85);
  });
});

describe('statisticsAnalytics engine', () => {
  const now = new Date('2026-12-03T18:00:00.000Z');

  it('merges activities with legacy sessions without double-counting covered workout runs', () => {
    const coveredChild = makeActivity({
      id: 'child-1',
      workoutId: 'wk-metal',
      workoutName: 'Metal Precision',
      endedAtIso: '2026-12-03T12:15:00.000Z',
      durationSec: 600,
    });
    const feed = buildUnifiedActivityFeed({
      practiceActivities: [coveredChild],
      sessions: [
        {
          id: 'sess-covered',
          workoutId: 'wk-metal',
          workoutName: 'Metal Precision',
          dateIso: '2026-12-03T12:16:00.000Z',
          durationSec: 600,
          completedBlockIds: ['b1'],
        },
        {
          id: 'sess-legacy',
          workoutId: 'wk-old',
          workoutName: 'Old Routine',
          dateIso: '2026-11-20T12:00:00.000Z',
          durationSec: 900,
          completedBlockIds: ['b1', 'b2'],
        },
      ],
    });

    expect(feed).toHaveLength(2);
    expect(feed.map((e) => e.id)).toEqual(['child-1', 'legacy-sess-legacy']);
  });

  it('computes unified streaks, period deltas, heatmap cells, volume buckets, and drill-down summaries', () => {
    const entries: PracticeActivityEntry[] = [
      makeActivity({
        id: 'e1',
        source: 'exercise',
        category: 'rhythm',
        itemId: 'exercise:gallop-sync:gallop',
        title: 'Gallop 16ths',
        endedAtIso: '2026-12-03T14:00:00.000Z',
        durationSec: 600,
        metrics: { bpm: 150, peakBpm: 155, accuracyPct: 92, avgTimingOffsetMs: -11, bestStreak: 24, usedGuitarInput: true },
      }),
      makeActivity({
        id: 'e2',
        source: 'exercise',
        category: 'rhythm',
        itemId: 'exercise:gallop-sync:gallop',
        title: 'Gallop 16ths',
        endedAtIso: '2026-12-02T14:00:00.000Z',
        durationSec: 300,
        metrics: { bpm: 140, peakBpm: 140, accuracyPct: 84, avgTimingOffsetMs: -13, bestStreak: 15, usedGuitarInput: true },
      }),
      makeActivity({
        id: 't1',
        source: 'tab',
        category: 'tabs',
        itemId: 'tab:master:rhythm',
        title: 'Master of Puppets',
        subtitle: 'Metallica · Rhythm',
        endedAtIso: '2026-12-01T14:00:00.000Z',
        durationSec: 900,
        metrics: { bpm: 180, speedPct: 85, accuracyPct: 88, completedCycles: 6, usedGuitarInput: true, usedLoop: true },
      }),
      makeActivity({
        id: 's1',
        source: 'song',
        category: 'songs',
        itemId: 'song:job-1',
        title: 'Holy Diver',
        subtitle: 'Dio',
        endedAtIso: '2026-11-24T14:00:00.000Z',
        durationSec: 600,
        metrics: { speedPct: 90, completedCycles: 4, usedLoop: true },
      }),
    ];

    const streaks = computeUnifiedStreaks(entries, now);
    expect(streaks).toEqual({ currentStreakDays: 3, longestStreakDays: 3 });

    expect(getUnifiedWeeklyMinutes({ sessions: [], practiceActivities: entries }, now)).toBe(30);

    const { current, previous } = filterActivitiesByPeriod(entries, '7d', 'all', now);
    expect(current).toHaveLength(3);
    expect(previous).toHaveLength(1);

    const kpis = computeOverviewKpis(entries, current, previous, now);
    expect(kpis.totalDurationSec).toBe(1800);
    expect(kpis.previousDurationSec).toBe(600);
    expect(kpis.durationDeltaPct).toBe(200);
    expect(kpis.avgAccuracyPct).toBe(88);
    expect(kpis.guitarInRatioPct).toBe(100);
    expect(kpis.runsBySource).toEqual({ workout: 0, exercise: 2, tab: 1, song: 0 });

    const heatmap = buildPracticeHeatmap(entries, 16, now);
    expect(heatmap).toHaveLength(112);
    expect(heatmap.filter((c) => c.durationSec > 0)).toHaveLength(4);

    const volume = buildPracticeVolumeSeries(current, '7d', 'en-US', now);
    expect(volume).toHaveLength(7);
    expect(volume.reduce((s, b) => s + b.totalSec, 0)).toBe(1800);

    const categories = buildCategoryBreakdown(current);
    expect(categories[0]!.durationSec).toBe(900);

    const items = buildPracticeItemSummaries(current);
    const gallop = items.find((i) => i.itemId === 'exercise:gallop-sync:gallop')!;
    expect(gallop.runCount).toBe(2);
    expect(gallop.bestBpm).toBe(155);
    expect(gallop.bestAccuracyPct).toBe(92);
    expect(gallop.bestStreak).toBe(24);
    expect(gallop.avgTimingOffsetMs).toBe(-12);
    expect(gallop.entries[0]!.id).toBe('e2');
    expect(gallop.entries[1]!.id).toBe('e1');

    const bpmRecords = buildUnifiedBpmRecords([], entries);
    expect(bpmRecords.some((r) => r.exerciseId === 'exercise:gallop-sync:gallop' && r.bestBpm === 155)).toBe(true);

    const insights = buildPracticeInsights(kpis, categories, items);
    expect(insights.some((i) => i.kind === 'streak-momentum')).toBe(true);
    expect(insights.some((i) => i.kind === 'timing-tendency')).toBe(true);
  });

  it('gives copies independent manual and automatic BPM histories across edits', () => {
    const pattern = getRhythmPattern('gallop');
    const original = {
      id: 'gallop-sync', trainer: 'gallop-sync', title: 'Rhythm Trainer', cues: '',
      settings: { patternId: 'gallop' },
    } as const;
    const copy = { ...original, id: 'custom-abc', title: 'Practice intro' };
    const bpmId = getRhythmBpmId(pattern, copy);
    expect(bpmId).toBe('exercise:gallop-sync:custom-abc');
    expect(getRhythmBpmId(getRhythmPattern('sixteenths'), copy)).toBe(bpmId);
    expect(getRhythmBpmId(pattern, original)).toBe(pattern.linkedExerciseId);
    expect(getRhythmBpmId(pattern)).toBe(pattern.linkedExerciseId);

    const dateIso = '2026-12-01T00:00:00.000Z';
    const logs = [
      { id: 'a', exerciseId: pattern.linkedExerciseId, bpm: 132, subdivision: 4 as const, dateIso },
      { id: 'b', exerciseId: bpmId, bpm: 158, subdivision: 4 as const, dateIso, note: copy.title },
    ];
    expect(getExerciseStats(pattern.linkedExerciseId, logs).bestBpm).toBe(132);
    expect(getExerciseStats(bpmId, logs).bestBpm).toBe(158);
    const library = [original, copy].map((definition) => ({ id: definition.id, definition, updatedAtIso: dateIso }));
    const records = buildUnifiedBpmRecords(logs, [makeActivity({ itemId: bpmId })], library);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ title: copy.title, bestBpm: 158, logCount: 2 });
    expect(records[1]?.title).toContain(original.title);
    expect(buildUnifiedBpmRecords(logs, [], library)[0]?.title).toBe(copy.title);
    expect(buildUnifiedBpmRecords(logs, [], [], 'Reset')[0]?.title).toBe(copy.title);
    expect(buildUnifiedBpmRecords(logs, [], [], 'Reset')[1]?.title).toContain('Reset');
  });

  it.each([
    ['classic-heatmap', 'scale-heatmap'],
    ['caged-shapes', 'caged-shapes'],
  ] as const)('merges manual and tracked %s tempos under the copy title', (trainer, tab) => {
    const id = 'custom-abc';
    const dateIso = '2026-12-01T00:00:00.000Z';
    const definition = { id, title: 'Slow runs', cues: '', trainer, settings: DEFAULT_EXERCISE_PREFS.caged };
    const library = [{ id, definition, updatedAtIso: dateIso }];
    const exerciseId = `exercise:${tab}:${id}`;
    const log = { id: 'a', exerciseId, bpm: 158, subdivision: 4 as const, dateIso, note: 'Old title' };
    const tracked = makeActivity({ itemId: exerciseId });
    const records = buildUnifiedBpmRecords([log], [tracked], library);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ title: definition.title, bestBpm: 158, logCount: 2 });
    expect(buildUnifiedBpmRecords([log], [], library)[0]?.title).toBe(definition.title);
    expect(buildUnifiedBpmRecords([{ ...log, exerciseId: id }], [tracked], library)).toHaveLength(1);
    expect(buildUnifiedBpmRecords([log], [])[0]?.title).toBe(log.note);
  });

  it('preserves practiceActivities across JSON backup export and import', () => {
    const base = createInitialPracticeData();
    const withStats = {
      ...base,
      practiceActivities: [makeActivity({ id: 'backup-act-1', durationSec: 320 })],
    };
    const raw = serializeBackup(withStats);
    const restored = parseBackup(raw, createInitialPracticeData());
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.data.practiceActivities).toHaveLength(1);
      expect(restored.data.practiceActivities[0]!.id).toBe('backup-act-1');
      expect(restored.data.practiceActivities[0]!.durationSec).toBe(320);
    }
  });

  it('scopes BPM logs, activity feed, and weekly minutes cleanly by instrument filter', () => {
    const now = new Date('2026-12-04T12:00:00.000Z');
    const guitarAct = makeActivity({
      id: 'g-1',
      durationSec: 600,
      endedAtIso: '2026-12-03T12:00:00.000Z',
    });
    const bassAct = makeActivity({
      id: 'b-1',
      instrument: 'bass',
      itemId: 'exercise:bass-patterns:root-fifth-octave',
      exerciseType: 'bass-patterns',
      durationSec: 300,
      endedAtIso: '2026-12-04T10:00:00.000Z',
      metrics: { bpm: 96, accuracyPct: 94 },
    });
    const logs = [
      { id: 'bl-g', exerciseId: 'ex-1', bpm: 140, subdivision: 4 as const, dateIso: '2026-12-03T12:00:00.000Z' },
      { id: 'bl-b', exerciseId: 'ex-2', bpm: 96, subdivision: 2 as const, dateIso: '2026-12-04T10:00:00.000Z', instrument: 'bass' as const },
    ];

    expect(filterActivitiesByInstrument([guitarAct, bassAct], 'bass').map((e) => e.id)).toEqual(['b-1']);
    expect(filterActivitiesByInstrument([guitarAct, bassAct], 'guitar').map((e) => e.id)).toEqual(['g-1']);

    const bassLogs = filterBpmLogsByInstrument(logs, 'bass');
    expect(bassLogs.map((l) => l.id)).toEqual(['bl-b']);
    const bassRecords = buildUnifiedBpmRecords(bassLogs, [bassAct]);
    expect(bassRecords.some((r) => r.exerciseId === 'ex-1')).toBe(false);
    expect(bassRecords.some((r) => r.exerciseId === 'ex-2' && r.bestBpm === 96)).toBe(true);

    expect(getUnifiedWeeklyMinutes({ sessions: [], practiceActivities: [guitarAct, bassAct] }, now, 'bass')).toBe(5);
    expect(getUnifiedWeeklyMinutes({ sessions: [], practiceActivities: [guitarAct, bassAct] }, now, 'guitar')).toBe(10);
    expect(getUnifiedWeeklyMinutes({ sessions: [], practiceActivities: [guitarAct, bassAct] }, now, 'all')).toBe(15);
  });

  it('runs analytics safely after normalizing malformed sessions and bpmLogs (AUD-038)', () => {
    const normalized = normalizePracticeData(
      JSON.parse(
        JSON.stringify({
          version: 2,
          sessions: [
            null,
            { id: 's1' },
            {
              id: 's2',
              workoutId: 'wk-daily',
              workoutName: 'Daily',
              dateIso: '2026-12-03T12:00:00.000Z',
              durationSec: 420,
              completedBlockIds: ['b1'],
            },
          ],
          bpmLogs: [
            null,
            {},
            { id: 'b-bad', exerciseId: 'gallop', bpm: 0 },
            { id: 'b-ok', exerciseId: 'gallop', bpm: 132, subdivision: 4, dateIso: '2026-12-03T12:00:00.000Z' },
          ],
        }),
      ),
    );

    const now = new Date('2026-12-04T12:00:00.000Z');
    const feed = buildUnifiedActivityFeed(normalized);
    expect(feed.length).toBe(2);
    const period = filterActivitiesByPeriod(feed, '30d', 'all', now);
    expect(() => computeOverviewKpis(feed, period.current, period.previous, now)).not.toThrow();
    expect(computeOverviewKpis(feed, period.current, period.previous, now).totalDurationSec).toBeGreaterThanOrEqual(420);
    expect(buildUnifiedBpmRecords(normalized.bpmLogs, feed).some((r) => r.bestBpm === 132)).toBe(true);
    expect(getPracticeStreak(normalized.sessions, now)).toBe(1);
    expect(getWeeklyMinutes(normalized.sessions, now)).toBe(7);
    expect(getExerciseStats('gallop', normalized.bpmLogs).bestBpm).toBe(132);
  });

  it('resolves titles for manual-only and deleted modular study BPM logs', () => {
    const liveStudy = reviseStudy({ ...newStudy('guitar', 'custom-live'), title: 'Odd-meter vamp' }, []);
    const records = buildUnifiedBpmRecords(
      [
        { id: 'b1', exerciseId: 'custom-live', bpm: 108, subdivision: 2, dateIso: '2026-12-20T10:00:00.000Z' },
        { id: 'b2', exerciseId: 'custom-deleted', bpm: 96, subdivision: 1, dateIso: '2026-12-21T10:00:00.000Z', note: 'Deleted étude' },
      ],
      [],
      [],
      'Gallop & Rhythm Sync',
      [liveStudy],
    );
    expect(records.find((r) => r.exerciseId === 'custom-live')?.title).toBe('Odd-meter vamp');
    expect(records.find((r) => r.exerciseId === 'custom-deleted')?.title).toBe('Deleted étude');
  });
});
