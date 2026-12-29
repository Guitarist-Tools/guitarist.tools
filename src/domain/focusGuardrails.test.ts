import { describe, expect, it } from 'vitest';
import { evaluateWeeklyGuardrails } from './focusGuardrails';
import { createCustomRoadmap, createRoadmapGate, evaluateRoadmap } from './roadmap';

describe('evaluateWeeklyGuardrails', () => {
  it('flags missing active-phase gate drill and over-indexed fretboard allocation', () => {
    const now = '2026-12-28T12:00:00.000Z';
    const base = createCustomRoadmap({
      title: 'Rhythm Tightness Goal',
      instrument: 'guitar',
      firstPhaseTitle: 'Phase 1',
      nowIso: now,
    });
    const roadmap = {
      ...base,
      phases: [
        {
          ...base.phases[0]!,
          gates: [
            createRoadmapGate({
              label: 'Gallop 150 BPM (>= 90%)',
              kind: 'exercise-bpm',
              exerciseId: 'gallop-sync',
              patternId: 'gallop',
              targetBpm: 150,
              minAccuracyPct: 90,
            }),
          ],
        },
      ],
    };

    const data = {
      practiceActivities: [
        {
          id: 'fret-1',
          source: 'exercise' as const,
          category: 'fretboard' as const,
          itemId: 'exercise:note-finder',
          title: 'Note Finder',
          exerciseType: 'note-finder',
          instrument: 'guitar' as const,
          startedAtIso: '2026-12-27T10:00:00.000Z',
          endedAtIso: '2026-12-27T10:50:00.000Z',
          durationSec: 3000,
          metrics: { accuracyPct: 94 },
        },
      ],
      bpmLogs: [],
      songProgress: {},
    };

    const evalRm = evaluateRoadmap(roadmap, data, now);
    const report = evaluateWeeklyGuardrails(data, evalRm, 'guitar', now);

    expect(report.totalWeekMin).toBe(50);
    expect(report.alerts.length).toBeGreaterThanOrEqual(2);
    expect(report.alerts.some((a) => a.kind === 'missing-gate-drill')).toBe(true);
    expect(report.alerts.some((a) => a.kind === 'over-indexed-fretboard')).toBe(true);
  });
});
