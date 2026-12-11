import { describe, expect, it } from 'vitest';
import { parseBackup, serializeBackup } from './backup';
import {
  buildExerciseMasteryOverview,
  buildSpeedAccuracyFrontier,
  resolveExerciseTabId,
} from './exerciseAnalytics';
import {
  buildExercisePatternInsights,
  buildTimingPitchDiagnostics,
  buildWeakSpotHotspots,
} from './exerciseDiagnostics';
import {
  buildTopMissedTargets,
  computeSampleStdDev,
  formatEighthSlotLabel,
  formatSixteenthSlotLabel,
  sanitizePracticeActivity,
  type PracticeActivityEntry,
} from './practiceActivity';
import { RhythmTelemetryAccumulator } from './telemetryAccumulators';
import {
  buildCategoryBreakdown,
  buildPracticeInsights,
  buildPracticeItemSummaries,
  computeOverviewKpis,
} from './statisticsAnalytics';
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
      },
    });
    expect(clean).not.toBeNull();
    expect(clean!.metrics.timingStdDevMs).toBe(18.5);
    expect(clean!.metrics.tightHitPct).toBe(76.4);
    expect(clean!.metrics.earlyHitPct).toBe(100);
    expect(Object.keys(clean!.metrics.missedTargets ?? {})).toHaveLength(12);
    expect(clean!.metrics.missedTargets?.Chord15).toBe(16);
    expect(clean!.metrics.missedTargets?.BadNeg).toBeUndefined();

    const base = createInitialPracticeData();
    const raw = serializeBackup({ ...base, practiceActivities: [clean!] });
    const restored = parseBackup(raw, createInitialPracticeData());
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      const m = restored.data.practiceActivities[0]!.metrics;
      expect(m.timingStdDevMs).toBe(18.5);
      expect(m.tightHitPct).toBe(76.4);
      expect(m.missedTargets?.Chord15).toBe(16);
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

  it('builds mastery cards for all 14 interactive drills and supports Guitar (4-pillar) & Bass (3-pillar) scoping', () => {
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
    expect(exercises).toHaveLength(14);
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
    expect(rhythmPillar.totalExercises).toBe(2);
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
});
