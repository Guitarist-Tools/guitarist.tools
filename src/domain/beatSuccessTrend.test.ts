import { describe, expect, it } from 'vitest';
import { buildBeatSuccessBpmSeries, formatBeatSuccessPointSummary } from './beatSuccessTrend';
import type { PracticeActivityEntry } from './practiceActivity';

function makeGallopRun(
  id: string,
  endedAtIso: string,
  metrics: PracticeActivityEntry['metrics'],
): PracticeActivityEntry {
  return {
    id,
    source: 'exercise',
    category: 'rhythm',
    itemId: 'exercise:gallop-sync:gallop',
    title: 'Gallop',
    exerciseType: 'gallop-sync',
    startedAtIso: endedAtIso,
    endedAtIso,
    durationSec: 300,
    metrics,
  };
}

describe('buildBeatSuccessBpmSeries', () => {
  it('sorts runs chronologically and pairs beat-hit accuracy with BPM deltas over time', () => {
    const entries = [
      makeGallopRun('run-3', '2026-12-19T05:00:00.000Z', {
        bpm: 150,
        peakBpm: 160,
        accuracyPct: 92,
        hits: 92,
        attempts: 100,
        tightHitPct: 76,
      }),
      makeGallopRun('run-1', '2026-12-17T05:00:00.000Z', {
        bpm: 130,
        accuracyPct: 88,
        hits: 88,
        attempts: 100,
        tightHitPct: 64,
      }),
      makeGallopRun('run-2', '2026-12-18T05:00:00.000Z', {
        bpm: 145,
        peakBpm: 145,
        accuracyPct: 90,
      }),
    ];

    const series = buildBeatSuccessBpmSeries(entries);

    expect(series.points).toHaveLength(3);
    expect(series.points.map((p) => p.id)).toEqual(['run-1', 'run-2', 'run-3']);
    expect(series.points.map((p) => p.bpm)).toEqual([130, 145, 160]);
    expect(series.points.map((p) => p.bpmDelta)).toEqual([null, 15, 15]);
    expect(series.points[2]?.startBpm).toBe(150);
    expect(series.points[2]?.hits).toBe(92);
    expect(series.points[2]?.attempts).toBe(100);
    expect(series.netBpmChange).toBe(30);
    expect(series.latestAccuracyPct).toBe(92);
    expect(series.minBpm).toBeLessThan(130);
    expect(series.maxBpm).toBeGreaterThan(160);
    expect(series.maxAccuracyPct).toBe(100);
  });

  it('skips entries missing accuracy or tempo and guards flat or low BPM domains', () => {
    const entries = [
      makeGallopRun('no-acc', '2026-12-17T05:00:00.000Z', { bpm: 120 }),
      makeGallopRun('no-bpm', '2026-12-18T05:00:00.000Z', { accuracyPct: 95 }),
      makeGallopRun('low-bpm', '2026-12-19T05:00:00.000Z', { bpm: 6, accuracyPct: 25 }),
    ];

    const series = buildBeatSuccessBpmSeries(entries);

    expect(series.points).toHaveLength(1);
    expect(series.points[0]?.id).toBe('low-bpm');
    expect(series.netBpmChange).toBeNull();
    expect(series.minBpm).toBe(0);
    expect(series.maxBpm).toBeGreaterThan(series.minBpm);
    expect(series.minAccuracyPct).toBe(20);
    expect(series.maxAccuracyPct).toBe(100);
  });

  it('returns an empty series with safe default bounds when no paired entries exist', () => {
    const series = buildBeatSuccessBpmSeries([]);

    expect(series.points).toEqual([]);
    expect(series.netBpmChange).toBeNull();
    expect(series.latestAccuracyPct).toBeNull();
    expect(series.maxBpm).toBeGreaterThan(series.minBpm);
  });

  it('excludes non-rhythm drills without beat-timing telemetry while keeping strumming and rhythm drills', () => {
    const nonRhythmEntries: PracticeActivityEntry[] = [
      {
        id: 'legato-1',
        source: 'exercise',
        category: 'lead',
        itemId: 'exercise:legato:hammer-climb',
        title: 'Legato Practice Lab',
        exerciseType: 'legato',
        startedAtIso: '2026-12-18T05:00:00.000Z',
        endedAtIso: '2026-12-18T05:00:00.000Z',
        durationSec: 240,
        metrics: { bpm: 120, peakBpm: 132, accuracyPct: 89, legatoPurityPct: 89 },
      },
      {
        id: 'chords-1',
        source: 'exercise',
        category: 'chords',
        itemId: 'exercise:open-chords:pop-4',
        title: 'Open Chord Progressions',
        exerciseType: 'open-chords',
        startedAtIso: '2026-12-18T06:00:00.000Z',
        endedAtIso: '2026-12-18T06:00:00.000Z',
        durationSec: 240,
        metrics: { bpm: 86, accuracyPct: 85 },
      },
      {
        id: 'tab-1',
        source: 'tab',
        category: 'tabs',
        itemId: 'tab:song-1',
        title: 'Seek & Destroy',
        startedAtIso: '2026-12-18T07:00:00.000Z',
        endedAtIso: '2026-12-18T07:00:00.000Z',
        durationSec: 240,
        metrics: { bpm: 136, accuracyPct: 91 },
      },
    ];
    expect(buildBeatSuccessBpmSeries(nonRhythmEntries).points).toEqual([]);

    const strummingEntry: PracticeActivityEntry = {
      id: 'strum-1',
      source: 'exercise',
      category: 'chords',
      itemId: 'exercise:strumming:rock-8ths',
      title: 'Strumming Patterns',
      exerciseType: 'strumming',
      startedAtIso: '2026-12-18T08:00:00.000Z',
      endedAtIso: '2026-12-18T08:00:00.000Z',
      durationSec: 240,
      metrics: { bpm: 108, accuracyPct: 92, tightHitPct: 74 },
    };
    expect(buildBeatSuccessBpmSeries([...nonRhythmEntries, strummingEntry]).points.map((p) => p.id)).toEqual([
      'strum-1',
    ]);
  });

  it('formats ramped BPM, beat hits, delta, and tight percentage into a readable readout', () => {
    const summary = formatBeatSuccessPointSummary(
      {
        id: 'run-1',
        iso: '2026-12-19T05:00:00.000Z',
        accuracyPct: 93.6,
        bpm: 160,
        startBpm: 145,
        bpmDelta: 10,
        tightHitPct: 78.2,
        hits: 94,
        attempts: 100,
      },
      'Dec 19',
      'On-Grid',
      'tight',
    );
    expect(summary).toBe('Dec 19 · 94% On-Grid (94/100) · 145→160 BPM (+10) · 78% tight');
  });
});
