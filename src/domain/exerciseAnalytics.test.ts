import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from './backup';
import { buildBeatSuccessBpmSeries } from './beatSuccessTrend';
import { computeActivePlayPct } from './rhythmMetrics';
import {
  buildExerciseMasteryOverview,
  buildSpeedAccuracyFrontier,
  resolveExerciseHistory,
  resolveExerciseTabId,
} from './exerciseAnalytics';
import {
  buildExercisePatternInsights,
  buildRhythmProgressionSummary,
  buildTimingPitchDiagnostics,
  buildWeakSpotHotspots,
} from './exerciseDiagnostics';
import {
  buildTopMissedTargets,
  computeSampleStdDev,
  formatEighthSlotLabel,
  formatSixteenthSlotLabel,
  sanitizePracticeActivity,
  sanitizePracticeMetrics,
  type PracticeActivityEntry,
} from './practiceActivity';
import { RhythmTelemetryAccumulator } from './telemetryAccumulators';
import {
  buildCategoryBreakdown,
  buildPracticeInsights,
  buildPracticeItemSummaries,
  computeOverviewKpis,
} from './statisticsAnalytics';
import { normalizeExerciseLibrary } from './exerciseLibrary';
import { buildExerciseTabLabels } from '../components/statistics/statsLabels';
import { en } from '../i18n/locales/en';
import { createInitialPracticeData } from '../state/storage';

function makeEntry(overrides: Partial<PracticeActivityEntry> = {}): PracticeActivityEntry {
  return {
    id: overrides.id ?? 'e-1',
    source: overrides.source ?? 'exercise',
    category: overrides.category ?? 'rhythm',
    itemId: overrides.itemId ?? 'exercise:gallop-sync:gallop',
    title: overrides.title ?? 'Gallop 16ths',
    subtitle: overrides.subtitle ?? 'Gallop & Rhythm Sync',
    exerciseType: 'exerciseType' in overrides ? overrides.exerciseType : 'gallop-sync',
    route: overrides.route ?? '/exercises?tab=gallop-sync',
    startedAtIso: overrides.startedAtIso ?? '2026-12-03T10:00:00.000Z',
    endedAtIso: overrides.endedAtIso ?? '2026-12-03T10:05:00.000Z',
    durationSec: overrides.durationSec ?? 300,
    metrics: overrides.metrics ?? {
      bpm: 130,
      peakBpm: 135,
      targetBpm: 160,
      accuracyPct: 88,
      usedGuitarInput: true,
    },
  };
}

describe('practiceActivity extended telemetry sanitization & helpers', () => {
  it('computes sample standard deviation and caps top missed targets cleanly', () => {
    expect(computeSampleStdDev([])).toBeUndefined();
    expect(computeSampleStdDev([10])).toBeUndefined();
    expect(computeSampleStdDev([10, 10, 10])).toBe(0);
    expect(computeSampleStdDev([-10, 10])).toBe(10);

    const top = buildTopMissedTargets({ F: 7, Bm: 12, C: 0, G: -2, D: 3 }, 2);
    expect(top).toEqual({ Bm: 12, F: 7 });
    expect(buildTopMissedTargets({ C: 0, G: -1 })).toBeUndefined();
  });

  it('formats 16th-note and 8th-note slot labels with wrapping for negative or multi-bar indices', () => {
    expect(formatSixteenthSlotLabel(0)).toBe('1');
    expect(formatSixteenthSlotLabel(1)).toBe('1e');
    expect(formatSixteenthSlotLabel(2)).toBe('1&');
    expect(formatSixteenthSlotLabel(3)).toBe('1a');
    expect(formatSixteenthSlotLabel(15)).toBe('4a');
    expect(formatSixteenthSlotLabel(18)).toBe('1&');
    expect(formatSixteenthSlotLabel(-1)).toBe('4a');

    expect(formatEighthSlotLabel(0)).toBe('1');
    expect(formatEighthSlotLabel(3)).toBe('2&');
    expect(formatEighthSlotLabel(7)).toBe('4&');
    expect(formatEighthSlotLabel(9)).toBe('1&');
    expect(formatEighthSlotLabel(-1)).toBe('4&');
  });

  it('accumulates rhythm telemetry accurately across bounded offset eviction, streaks, BPM ramps, and resets', () => {
    const acc = new RhythmTelemetryAccumulator();
    expect(acc.toMetrics(Number.NaN)).toEqual({ bpm: undefined, peakBpm: undefined });
    expect(acc.toMetrics(120)).toEqual({ bpm: 120, peakBpm: 120 });

    acc.noteBpm(145);
    acc.noteBpm(130);
    acc.recordHit({ grade: 'tight', deltaMs: -10 });
    acc.recordHit({ grade: 'close', deltaMs: -4 });
    acc.recordHit({ grade: 'off', deltaMs: 26, slotLabel: 'Beat 2&' });
    acc.recordHit({ grade: 'tight', deltaMs: -6 });
    acc.recordHit({ grade: 'tight', deltaMs: -6 });
    acc.recordHit({ grade: 'tight', deltaMs: 0 });

    const snap = acc.toMetrics(130);
    expect(snap.bpm).toBe(130);
    expect(snap.peakBpm).toBe(145);
    expect(snap.attempts).toBe(6);
    expect(snap.hits).toBe(5);
    expect(snap.misses).toBe(1);
    expect(snap.accuracyPct).toBe(83);
    expect(snap.bestStreak).toBe(3);
    expect(snap.avgTimingOffsetMs).toBe(0);
    expect(snap.tightHitPct).toBe(66.7);
    expect(snap.earlyHitPct).toBe(66.7);
    expect(snap.timingStdDevMs).toBeGreaterThan(0);
    expect(snap.missedTargets).toEqual({ 'Beat 2&': 1 });

    // Exceed MAX_OFFSET_SAMPLES (600) and verify full-session mean/earlyHitPct stay exact
    acc.reset(100);
    for (let i = 0; i < 650; i += 1) {
      acc.recordHit({ grade: 'tight', deltaMs: i < 325 ? -20 : 10 });
    }
    const longSnap = acc.toMetrics(100);
    expect(longSnap.attempts).toBe(650);
    expect(longSnap.avgTimingOffsetMs).toBe(-5);
    expect(longSnap.earlyHitPct).toBe(50);
    expect(longSnap.timingStdDevMs).toBeGreaterThan(0);

    acc.reset(90);
    expect(acc.toMetrics(90)).toEqual({ bpm: 90, peakBpm: 90 });
  });

  it('sanitizes new metrics and preserves them through JSON backup round-trip', () => {
    const rawTargets: Record<string, number> = {};
    for (let i = 0; i < 16; i += 1) rawTargets[`Chord${i}`] = i + 1;
    const clean = sanitizePracticeActivity({
      ...makeEntry(),
      metrics: {
        bpm: 140,
        accuracyPct: 91,
        timingStdDevMs: 18.46,
        tightHitPct: 76.4,
        earlyHitPct: 112,
        missedTargets: { ...rawTargets, '': 5, BadNeg: -4 },
        subdivisionStats: {
          '1': { attempts: 20, hits: 19, tightHits: 16, avgOffsetMs: -3.26 },
          a: { attempts: 20, hits: 14, tightHits: 8, avgOffsetMs: 14.84 },
        },
      },
    });
    expect(clean).not.toBeNull();
    expect(clean!.metrics.timingStdDevMs).toBe(18.5);
    expect(clean!.metrics.tightHitPct).toBe(76.4);
    expect(clean!.metrics.earlyHitPct).toBe(100);
    expect(Object.keys(clean!.metrics.missedTargets ?? {})).toHaveLength(12);
    expect(clean!.metrics.missedTargets?.Chord15).toBe(16);
    expect(clean!.metrics.missedTargets?.BadNeg).toBeUndefined();
    expect(clean!.metrics.subdivisionStats).toEqual({
      '1': { attempts: 20, hits: 19, tightHits: 16, avgOffsetMs: -3.3 },
      a: { attempts: 20, hits: 14, tightHits: 8, avgOffsetMs: 14.8 },
    });

    const base = createInitialPracticeData();
    const raw = serializeBackup({ ...base, practiceActivities: [clean!] });
    const restored = parseBackup(raw, createInitialPracticeData());
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      const m = restored.data.practiceActivities[0]!.metrics;
      expect(m.timingStdDevMs).toBe(18.5);
      expect(m.tightHitPct).toBe(76.4);
      expect(m.missedTargets?.Chord15).toBe(16);
      expect(m.subdivisionStats?.a).toEqual({ attempts: 20, hits: 14, tightHits: 8, avgOffsetMs: 14.8 });
    }
  });
});

describe('exerciseAnalytics mastery & speed-vs-accuracy frontier', () => {
  const now = new Date('2026-12-08T18:00:00.000Z');

  it('resolves canonical exercise tab IDs from exerciseType or itemId', () => {
    expect(resolveExerciseTabId(makeEntry({ exerciseType: 'bending' }))).toBe('bending');
    expect(
      resolveExerciseTabId(
        makeEntry({ exerciseType: undefined, itemId: 'exercise:scale-heatmap:am-pent' }),
      ),
    ).toBe('scale-heatmap');
    expect(
      resolveExerciseTabId(makeEntry({ exerciseType: undefined, itemId: 'tab:song-1' })),
    ).toBeNull();
  });

  it('keeps historical patterns and copies separate through rename, reset and deletion', () => {
    const library = normalizeExerciseLibrary([
      { id: 'gallop-sync', title: 'Rhythm Trainer' },
      { id: 'custom-lead', title: 'Verse' },
    ].map((row) => ({
      id: row.id, updatedAtIso: now.toISOString(), definition: { ...row, trainer: 'gallop-sync' },
    })));
    const defaults = buildExerciseTabLabels((key) => en[key]);
    const original = makeEntry({
      route: '/exercises?tab=gallop-sync&pattern=gallop',
      exerciseType: undefined,
      metrics: { bpm: 115, missedTargets: { 'Beat 2': 3 } },
    });
    const copy = makeEntry({
      id: 'e-copy', itemId: 'exercise:gallop-sync:custom-lead',
      title: 'Old name', subtitle: 'Gallop 16ths', route: '/exercises?tab=custom-lead',
      metrics: { bpm: 150, missedTargets: { 'Beat 2': 5 } },
    });
    const entries = [original, copy, { ...copy, id: 'e-edited', subtitle: 'Reverse Gallop' }];
    const feed = resolveExerciseHistory(entries, library, defaults);
    expect(feed[0]).toEqual({ ...original, subtitle: 'Rhythm Trainer' });
    expect(feed[1]).toEqual({ ...copy, title: 'Verse' });
    expect(original.subtitle).toBe('Gallop & Rhythm Sync');
    const allowed = new Set(['gallop-sync'] as const);
    const { exercises } = buildExerciseMasteryOverview(feed, feed, now, allowed, { library });
    expect(exercises).toMatchObject([
      { runCount: 1, bestBpm: 115, drilldownItemId: original.itemId, route: '/exercises?tab=gallop-sync' },
      { runCount: 2, bestBpm: 150, drilldownItemId: copy.itemId, route: copy.route, label: 'Verse' },
    ]);
    expect(buildWeakSpotHotspots(feed)).toMatchObject([
      { count: 10, exerciseLabel: 'Verse', route: copy.route },
      { count: 3, route: original.route },
    ]);

    const removed = library.map((record) => ({ ...record, definition: null }));
    const historical = resolveExerciseHistory(feed, removed, defaults);
    expect(historical[0]).toEqual(original);
    expect(historical[1]).toEqual({ ...copy, title: 'Verse', route: '/exercises' });
    expect(buildPracticeItemSummaries(historical)).toHaveLength(2);
    expect(buildExerciseMasteryOverview(historical, historical, now, allowed, { library: removed }).exercises)
      .toMatchObject([{ runCount: 1, bestBpm: 115 }]);
  });

  it('separates Heatmap collections and keeps chromatic free play out of graded metrics', () => {
    const library = normalizeExerciseLibrary(['scale-heatmap', 'classic-heatmap', 'heatmap-bass'].map((id) => ({
      id, updatedAtIso: now.toISOString(), definition: { id, trainer: id, title: `My ${id}` },
    })));
    const advanced = makeEntry({
      itemId: 'exercise:scale-heatmap:advanced:0:0.2.4.5.7.9.11',
      exerciseType: 'scale-heatmap', category: 'fretboard', title: 'Scale Heatmap', subtitle: 'C major',
      metrics: { attempts: 3, coverageCompleted: 3, coverageTotal: 7, bpm: 80 },
    });
    const classic = { ...advanced, id: 'classic', itemId: 'exercise:scale-heatmap:0:major', metrics: { accuracyPct: 55 } };
    const bass = { ...advanced, id: 'bass', instrument: 'bass' as const };
    const feed = resolveExerciseHistory([advanced, classic, bass], library, buildExerciseTabLabels((key) => en[key]));
    expect(feed.map((entry) => entry.title)).toEqual(['My scale-heatmap', 'My classic-heatmap', 'My heatmap-bass']);
    const summarize = (entries: readonly PracticeActivityEntry[]) => buildExerciseMasteryOverview(
      entries, entries, now, new Set(['scale-heatmap']), { library, heatmapTrainer: 'scale-heatmap' },
    ).exercises[0]!;
    expect(summarize(feed)).toMatchObject({ runCount: 1, bestCoveragePct: 43, avgAccuracyPct: null, cleanCeilingBpm: null });
    const chromatic = { ...advanced, metrics: { ...advanced.metrics, attempts: 30 } };
    expect(summarize([chromatic]).masteryScore).toBe(summarize([advanced]).masteryScore);
    expect(buildSpeedAccuracyFrontier([chromatic]).points).toEqual([]);
    expect(computeOverviewKpis([chromatic], [chromatic], [], now).gradedRunCount).toBe(0);
  });

  it('computes clean ceiling BPM, breakdown BPM, and recency weights on speed-accuracy frontier', () => {
    const entries = [
      makeEntry({
        id: 'f1',
        endedAtIso: '2026-12-01T10:00:00.000Z',
        metrics: { bpm: 110, accuracyPct: 93 },
      }),
      makeEntry({
        id: 'f2',
        endedAtIso: '2026-12-03T10:00:00.000Z',
        metrics: { bpm: 135, accuracyPct: 87 },
      }),
      makeEntry({
        id: 'f3',
        endedAtIso: '2026-12-05T10:00:00.000Z',
        exerciseType: 'strumming',
        itemId: 'exercise:strumming:rock',
        metrics: { bpm: 155, accuracyPct: 68 },
      }),
      makeEntry({
        id: 'f4',
        endedAtIso: '2026-12-07T10:00:00.000Z',
        metrics: { bpm: 170, accuracyPct: 60 },
      }),
    ];

    const frontier = buildSpeedAccuracyFrontier(entries);
    expect(frontier.points).toHaveLength(4);
    expect(frontier.points[0]!.recencyWeight).toBe(0.4);
    expect(frontier.points[3]!.recencyWeight).toBe(1);
    expect(frontier.cleanCeilingBpm).toBe(135);
    expect(frontier.breakdownBpm).toBe(155);
    expect(frontier.breakdownExerciseId).toBe('strumming');
    expect(frontier.avgAccuracyInCleanZone).toBe(90);
    expect(frontier.avgAccuracyAboveCeiling).toBe(64);
  });

  it('builds mastery cards for all 16 interactive drills and supports Guitar (4-pillar) & Bass (3-pillar) scoping', () => {
    const entries: PracticeActivityEntry[] = [
      makeEntry({
        id: 'g1',
        endedAtIso: '2026-12-02T10:00:00.000Z',
        metrics: { bpm: 120, targetBpm: 160, accuracyPct: 76, timingStdDevMs: 22 },
      }),
      makeEntry({
        id: 'g2',
        endedAtIso: '2026-12-04T10:00:00.000Z',
        metrics: { bpm: 130, targetBpm: 160, accuracyPct: 80, timingStdDevMs: 18 },
      }),
      makeEntry({
        id: 'g3',
        endedAtIso: '2026-12-06T10:00:00.000Z',
        metrics: { bpm: 140, targetBpm: 160, accuracyPct: 89, timingStdDevMs: 14 },
      }),
      makeEntry({
        id: 'g4',
        endedAtIso: '2026-12-08T10:00:00.000Z',
        metrics: { bpm: 150, targetBpm: 160, accuracyPct: 93, timingStdDevMs: 11 },
      }),
      makeEntry({
        id: 'b1',
        category: 'lead',
        exerciseType: 'bending',
        itemId: 'exercise:bending:full',
        title: 'String Bending',
        endedAtIso: '2026-12-07T10:00:00.000Z',
        metrics: { accuracyPct: 82, avgPitchErrorCents: 12, avgSignedPitchErrorCents: -10 },
      }),
    ];

    const { exercises, pillars } = buildExerciseMasteryOverview(entries, entries, now);
    expect(exercises).toHaveLength(16);
    expect(pillars).toHaveLength(4);

    const bassAllowed = new Set<
      | 'gallop-sync'
      | 'call-response'
      | 'legato'
      | 'scale-heatmap'
      | 'bass-patterns'
      | 'bass-arpeggios'
      | 'bass-3nps'
      | 'bass-horizontal'
      | 'bass-berklee'
    >([
      'gallop-sync',
      'call-response',
      'legato',
      'scale-heatmap',
      'bass-patterns',
      'bass-arpeggios',
      'bass-3nps',
      'bass-horizontal',
      'bass-berklee',
    ]);
    const bassScoped = buildExerciseMasteryOverview(entries, entries, now, bassAllowed);
    expect(bassScoped.exercises).toHaveLength(9);
    expect(bassScoped.pillars.map((p) => p.category)).toEqual(['rhythm', 'lead', 'fretboard']);

    const gallop = exercises.find((e) => e.exerciseId === 'gallop-sync')!;
    expect(gallop.runCount).toBe(4);
    expect(gallop.trend).toBe('improving');
    expect(gallop.accuracyDeltaPct).toBe(13);
    expect(gallop.cleanCeilingBpm).toBe(150);
    expect(gallop.masteryScore).toBeGreaterThan(75);

    const openChords = exercises.find((e) => e.exerciseId === 'open-chords')!;
    expect(openChords.trend).toBe('unexplored');
    expect(openChords.masteryScore).toBe(0);

    const rhythmPillar = pillars.find((p) => p.category === 'rhythm')!;
    expect(rhythmPillar.practicedExercises).toBe(1);
    expect(rhythmPillar.totalExercises).toBe(3);
    expect(rhythmPillar.recommendedRoute).toBe('/exercises?tab=call-response');
  });
});

describe('exerciseDiagnostics & pattern coaching insights', () => {
  const now = new Date('2026-12-08T18:00:00.000Z');

  it('computes timing bias/improvement, bend intonation tendency, legato profile, hotspots, and insights', () => {
    const entries: PracticeActivityEntry[] = [
      makeEntry({
        id: 'r1',
        endedAtIso: '2026-12-01T10:00:00.000Z',
        metrics: {
          bpm: 125,
          accuracyPct: 89,
          avgTimingOffsetMs: -18,
          timingStdDevMs: 24,
          tightHitPct: 62,
          earlyHitPct: 74,
          missedTargets: { '2&': 3, '4a': 1 },
        },
      }),
      makeEntry({
        id: 'r2',
        endedAtIso: '2026-12-02T10:00:00.000Z',
        metrics: {
          bpm: 135,
          accuracyPct: 86,
          avgTimingOffsetMs: -14,
          timingStdDevMs: 19,
          tightHitPct: 70,
          earlyHitPct: 68,
          missedTargets: { '2&': 2 },
        },
      }),
      makeEntry({
        id: 'r3',
        endedAtIso: '2026-12-05T10:00:00.000Z',
        metrics: {
          bpm: 155,
          accuracyPct: 66,
          avgTimingOffsetMs: -10,
          timingStdDevMs: 16,
          tightHitPct: 76,
          earlyHitPct: 62,
        },
      }),
      makeEntry({
        id: 'r4',
        endedAtIso: '2026-12-07T10:00:00.000Z',
        metrics: {
          bpm: 130,
          accuracyPct: 92,
          avgTimingOffsetMs: -8,
          timingStdDevMs: 13,
          tightHitPct: 84,
          earlyHitPct: 58,
        },
      }),
      makeEntry({
        id: 'bend1',
        category: 'lead',
        exerciseType: 'bending',
        itemId: 'exercise:bending:full',
        title: 'String Bending',
        route: '/exercises?tab=bending',
        endedAtIso: '2026-12-04T10:00:00.000Z',
        metrics: {
          accuracyPct: 78,
          avgPitchErrorCents: 16,
          avgSignedPitchErrorCents: -13,
          missedTargets: { 'Full (+200¢)': 4 },
        },
      }),
      makeEntry({
        id: 'leg1',
        category: 'lead',
        exerciseType: 'legato',
        itemId: 'exercise:legato:trill',
        title: 'Legato & Hammer-Ons',
        route: '/exercises?tab=legato',
        endedAtIso: '2026-12-06T10:00:00.000Z',
        metrics: {
          accuracyPct: 84,
          legatoPurityPct: 86,
          peakNotesPerSec: 8.4,
        },
      }),
    ];

    const diagnostics = buildTimingPitchDiagnostics(entries);
    expect(diagnostics.timing?.direction).toBe('early');
    expect(diagnostics.timing?.avgOffsetMs).toBe(-12.5);
    expect(diagnostics.timing?.improvementMs).toBe(7);
    expect(diagnostics.timing?.avgStdDevMs).toBe(18);
    expect(diagnostics.timing?.primaryExerciseId).toBe('gallop-sync');

    expect(diagnostics.pitch?.tendency).toBe('flat');
    expect(diagnostics.pitch?.avgSignedCents).toBe(-13);

    expect(diagnostics.legato?.avgPurityPct).toBe(86);
    expect(diagnostics.legato?.peakNotesPerSec).toBe(8.4);
    expect(diagnostics.legato?.peakEquivBpm).toBe(126);

    const hotspots = buildWeakSpotHotspots(entries);
    expect(hotspots[0]?.target).toBe('2&');
    expect(hotspots[0]?.count).toBe(5);
    expect(hotspots[1]?.target).toBe('Full (+200¢)');
    expect(hotspots[1]?.count).toBe(4);

    const frontier = buildSpeedAccuracyFrontier(entries);
    const { exercises, pillars } = buildExerciseMasteryOverview(entries, entries, now);
    const insights = buildExercisePatternInsights(exercises, pillars, frontier, diagnostics, hotspots);
    expect(insights.map((i) => i.kind)).toEqual([
      'tempo-breakdown',
      'rushing-dragging',
      'bend-tendency',
      'weak-hotspot',
      'unexplored-pillar',
    ]);

    // Also verify extended PracticeItemSummary & pitch-tendency overview insight
    const items = buildPracticeItemSummaries(entries);
    const bendItem = items.find((i) => i.itemId === 'exercise:bending:full')!;
    expect(bendItem.avgSignedPitchErrorCents).toBe(-13);
    const legItem = items.find((i) => i.itemId === 'exercise:legato:trill')!;
    expect(legItem.avgLegatoPurityPct).toBe(86);

    const bendOnly = [entries.find((e) => e.id === 'bend1')!];
    const bendKpis = computeOverviewKpis(bendOnly, bendOnly, [], now);
    const overviewInsights = buildPracticeInsights(
      bendKpis,
      buildCategoryBreakdown(bendOnly),
      buildPracticeItemSummaries(bendOnly),
    );
    expect(overviewInsights.some((i) => i.kind === 'pitch-tendency')).toBe(true);
  });

  it('detects gallop strumming progression from tight-hit & timing-spread tightening even at steady BPM', () => {
    const steadyBpmGallops = [
      makeEntry({
        id: 'g1',
        endedAtIso: '2026-12-01T10:00:00.000Z',
        metrics: {
          bpm: 140,
          accuracyPct: 86,
          tightHitPct: 48,
          timingStdDevMs: 24,
          avgTimingOffsetMs: -6,
          subdivisionStats: {
            '1': { attempts: 40, hits: 39, tightHits: 30, avgOffsetMs: -2 },
            '&': { attempts: 40, hits: 36, tightHits: 22, avgOffsetMs: -6 },
            a: { attempts: 40, hits: 28, tightHits: 10, avgOffsetMs: -14 },
          },
        },
      }),
      makeEntry({
        id: 'g2',
        endedAtIso: '2026-12-03T10:00:00.000Z',
        metrics: {
          bpm: 140,
          accuracyPct: 87,
          tightHitPct: 54,
          timingStdDevMs: 20,
          avgTimingOffsetMs: -5,
          subdivisionStats: {
            '1': { attempts: 40, hits: 39, tightHits: 32, avgOffsetMs: -1 },
            '&': { attempts: 40, hits: 37, tightHits: 24, avgOffsetMs: -4 },
            a: { attempts: 40, hits: 30, tightHits: 14, avgOffsetMs: -11 },
          },
        },
      }),
      makeEntry({
        id: 'g3',
        endedAtIso: '2026-12-05T10:00:00.000Z',
        metrics: {
          bpm: 140,
          accuracyPct: 88,
          tightHitPct: 72,
          timingStdDevMs: 14,
          avgTimingOffsetMs: -3,
        },
      }),
      makeEntry({
        id: 'g4',
        endedAtIso: '2026-12-07T10:00:00.000Z',
        metrics: {
          bpm: 140,
          accuracyPct: 89,
          tightHitPct: 80,
          timingStdDevMs: 11,
          avgTimingOffsetMs: -2,
        },
      }),
    ];

    const overview = buildExerciseMasteryOverview(
      steadyBpmGallops,
      steadyBpmGallops,
      now,
      new Set(['gallop-sync']),
    );
    expect(overview.exercises[0]?.trend).toBe('improving');
    expect(overview.exercises[0]?.avgTightHitPct).toBe(63.5);

    const progression = buildRhythmProgressionSummary(steadyBpmGallops);
    expect(progression).not.toBeNull();
    expect(progression!.tightHitDeltaPct).toBe(25);
    expect(progression!.stdDevImprovementMs).toBe(9.5);
    expect(progression!.weakestSubdivision?.key).toBe('a');
    expect(progression!.weakestSubdivision?.accuracyPct).toBe(73);

    const diag = buildTimingPitchDiagnostics(steadyBpmGallops);
    expect(diag.timing?.stdDevImprovementMs).toBe(9.5);
    expect(diag.timing?.tightHitDeltaPct).toBe(25);
    expect(diag.timing?.subdivisions.map((s) => s.key)).toEqual(['1', '&', 'a']);
  });

  it('separates silent rest-slot strays into restSubdivisions, filters short aborted runs, and preserves strayHits in backup round-trip', () => {
    const entries: PracticeActivityEntry[] = [
      makeEntry({
        id: 'gallop-legacy-1',
        endedAtIso: '2026-12-20T05:00:00.000Z',
        durationSec: 600,
        metrics: {
          bpm: 150,
          accuracyPct: 58,
          hits: 1767,
          misses: 1266,
          attempts: 3033,
          completedCycles: 227,
          tightHitPct: 32.5,
          timingStdDevMs: 29.7,
          avgTimingOffsetMs: 7.5,
          subdivisionStats: {
            '1': { attempts: 832, hits: 402, tightHits: 263, avgOffsetMs: -0.3 },
            e: { attempts: 282, hits: 0, tightHits: 0 },
            '&': { attempts: 974, hits: 684, tightHits: 372, avgOffsetMs: 4.4 },
            a: { attempts: 945, hits: 681, tightHits: 351, avgOffsetMs: 14.7 },
          },
        },
      }),
      makeEntry({
        id: 'gallop-short-abort',
        endedAtIso: '2026-12-21T05:00:00.000Z',
        durationSec: 17,
        metrics: {
          bpm: 130,
          accuracyPct: 50,
          hits: 3,
          misses: 3,
          attempts: 6,
          completedCycles: 1,
          tightHitPct: 33.3,
          timingStdDevMs: 26.5,
          avgTimingOffsetMs: 5.7,
        },
      }),
      makeEntry({
        id: 'gallop-new-2',
        endedAtIso: '2026-12-22T05:00:00.000Z',
        durationSec: 640,
        metrics: {
          bpm: 150,
          accuracyPct: 68,
          hits: 1962,
          misses: 910,
          attempts: 2872,
          strayHits: 184,
          completedCycles: 242,
          tightHitPct: 42.5,
          timingStdDevMs: 25.9,
          avgTimingOffsetMs: 9.0,
          subdivisionStats: {
            '1': { attempts: 954, hits: 718, tightHits: 450, avgOffsetMs: 5.0 },
            e: { attempts: 184, hits: 0, tightHits: 0 },
            '&': { attempts: 965, hits: 658, tightHits: 400, avgOffsetMs: 8.0 },
            a: { attempts: 953, hits: 586, tightHits: 370, avgOffsetMs: 14.0 },
          },
        },
      }),
    ];

    const summary = buildRhythmProgressionSummary(entries);
    expect(summary).not.toBeNull();
    // Short 17-second aborted run excluded when substantive runs exist
    expect(summary?.runCount).toBe(2);
    // Rest 'e' is separated into restSubdivisions instead of appearing as 0% in subdivisions
    expect(summary?.subdivisions.map((s) => s.key)).toEqual(['1', '&', 'a']);
    expect(summary?.restSubdivisions).toHaveLength(1);
    expect(summary?.restSubdivisions[0]?.key).toBe('e');
    expect(summary?.restSubdivisions[0]?.strayCount).toBe(466);
    expect(summary?.restSubdivisions[0]?.cleanPct).toBe(76);
    expect(summary?.strayHits).toBe(466);
    expect(summary?.noteAccuracyPct).toBe(66);
    expect(summary?.avgActivePlayPct).toBe(61);

    // Backup JSON round-trip preserves strayHits
    const sanitized = sanitizePracticeMetrics({ hits: 100, misses: 20, attempts: 120, strayHits: 14.4 });
    expect(sanitized.strayHits).toBe(14);
    const base = createInitialPracticeData();
    const data = { ...base, practiceActivities: [entries[2]!] };
    const parsed = parseBackup(serializeBackup(data), base);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.practiceActivities[0]?.metrics.strayHits).toBe(184);
    }

    // Legacy BeatSuccessBpmSeries keeps hits/attempts aligned with rest-excluded note accuracy
    const series = buildBeatSuccessBpmSeries([entries[0]!]);
    expect(series.points).toHaveLength(1);
    expect(series.points[0]?.hits).toBe(1767);
    expect(series.points[0]?.attempts).toBe(2751);
    expect(series.points[0]?.accuracyPct).toBe(64.2);
  });

  it('guards computeActivePlayPct to gallop-sync and preserves short rhythm runs when mixed with non-rhythm entries', () => {
    const chordRun = makeEntry({
      id: 'chord-1',
      category: 'chords',
      exerciseType: 'open-chords',
      itemId: 'exercise:open-chords:1',
      durationSec: 600,
      metrics: { bpm: 120, completedCycles: 6, accuracyPct: 92 },
    });
    const tabRun = makeEntry({
      id: 'tab-1',
      source: 'tab',
      category: 'tabs',
      exerciseType: undefined,
      itemId: 'tab:song-1',
      durationSec: 600,
      metrics: { bpm: 140, completedCycles: 4 },
    });
    const shortGallopRun = makeEntry({
      id: 'gallop-only-short',
      category: 'rhythm',
      exerciseType: 'gallop-sync',
      itemId: 'exercise:gallop-sync:gallop',
      durationSec: 18,
      metrics: {
        bpm: 140,
        accuracyPct: 75,
        hits: 9,
        misses: 3,
        attempts: 12,
        completedCycles: 2,
        avgTimingOffsetMs: 4.5,
        timingStdDevMs: 18,
      },
    });

    expect(computeActivePlayPct(chordRun)).toBeNull();
    expect(computeActivePlayPct(tabRun)).toBeNull();
    expect(computeActivePlayPct(shortGallopRun)).toBe(19);

    // Mixed non-rhythm + only short rhythm run must NOT drop the user's sole rhythm diagnostics or chart point
    const mixed = [chordRun, shortGallopRun];
    const diag = buildTimingPitchDiagnostics(mixed);
    expect(diag.timing?.runCount).toBe(1);
    expect(diag.timing?.avgOffsetMs).toBe(4.5);

    const series = buildBeatSuccessBpmSeries(mixed);
    expect(series.points).toHaveLength(1);
    expect(series.points[0]?.id).toBe('gallop-only-short');

    // Legacy runs without subdivisionStats must not inflate expectedBeats in restSubdivisions.cleanPct
    const legacyNoSubs = makeEntry({
      id: 'gallop-old-no-subs',
      durationSec: 600,
      metrics: { bpm: 150, completedCycles: 500, accuracyPct: 80, avgTimingOffsetMs: 2 },
    });
    const withSubs = makeEntry({
      id: 'gallop-with-subs',
      durationSec: 600,
      metrics: {
        bpm: 150,
        completedCycles: 100,
        accuracyPct: 75,
        avgTimingOffsetMs: 2,
        subdivisionStats: {
          '1': { attempts: 400, hits: 300, tightHits: 200, avgOffsetMs: 1 },
          e: { attempts: 100, hits: 0, tightHits: 0 },
          '&': { attempts: 400, hits: 300, tightHits: 200, avgOffsetMs: 2 },
          a: { attempts: 400, hits: 300, tightHits: 200, avgOffsetMs: 3 },
        },
      },
    });
    const prog = buildRhythmProgressionSummary([legacyNoSubs, withSubs]);
    expect(prog?.restSubdivisions[0]?.cleanPct).toBe(75);
  });
});
