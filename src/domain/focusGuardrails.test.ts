import { describe, expect, it } from 'vitest';
import { evaluateWeeklyGuardrails } from './focusGuardrails';
import { createThrashBandRoadmap, evaluateRoadmap } from './roadmap';

describe('evaluateWeeklyGuardrails', () => {
  it('flags over-indexed fretboard time and missing active-phase rhythm drill', () => {
    const now = '2026-12-28T12:00:00.000Z';
    const roadmap = createThrashBandRoadmap(now);
    const activities = [
      {
        id: 'fb-1',
        source: 'exercise' as const,
        category: 'fretboard' as const,
        itemId: 'exercise:scale-heatmap:0:major',
        title: 'Scale Heatmap',
        exerciseType: 'scale-heatmap',
        instrument: 'guitar' as const,
        startedAtIso: '2026-12-26T10:00:00.000Z',
        endedAtIso: '2026-12-26T11:00:00.000Z',
        durationSec: 3600,
        metrics: { accuracyPct: 99 },
      },
      {
        id: 'song-1',
        source: 'song' as const,
        category: 'songs' as const,
        itemId: 'song:seek',
        title: 'Seek & Destroy',
        instrument: 'guitar' as const,
        startedAtIso: '2026-12-27T10:00:00.000Z',
        endedAtIso: '2026-12-27T10:30:00.000Z',
        durationSec: 1800,
        metrics: { speedPct: 90 },
      },
    ];

    const evalRm = evaluateRoadmap(
      roadmap,
      { practiceActivities: activities, bpmLogs: [], songProgress: {} },
      now,
    );
    const report = evaluateWeeklyGuardrails({ practiceActivities: activities }, evalRm, 'guitar', now);

    expect(report.totalWeekMin).toBe(90);
    expect(report.alerts.some((a) => a.kind === 'over-indexed-fretboard')).toBe(true);
    expect(report.alerts.some((a) => a.kind === 'missing-gate-drill')).toBe(true);
  });
});
