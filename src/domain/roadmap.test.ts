import { describe, expect, it } from 'vitest';
import {
  createCustomRoadmap,
  createRoadmapGate,
  createRoadmapPhase,
  evaluateRoadmap,
  normalizePracticeRoadmaps,
  normalizeSongSectionPlans,
  type PracticeRoadmap,
  type SongSectionPlan,
} from './roadmap';

function makeSampleRoadmap(nowIso: string): PracticeRoadmap {
  const base = createCustomRoadmap({
    title: 'Live Rhythm Readiness',
    instrument: 'guitar',
    firstPhaseTitle: 'Phase 1: Core Pocket',
    nowIso,
  });
  const phase1 = {
    ...base.phases[0]!,
    gates: [
      createRoadmapGate({
        label: 'Gallop 150 BPM (>= 90%)',
        kind: 'exercise-bpm',
        exerciseId: 'gallop-sync',
        patternId: 'gallop',
        targetBpm: 150,
        minAccuracyPct: 90,
        effortHours: 4,
      }),
      createRoadmapGate({
        label: 'Song A (100% rhythm)',
        kind: 'song-speed',
        songTitle: 'Song A',
        targetSpeedPct: 100,
        effortHours: 4,
      }),
    ],
  };
  const phase2 = {
    ...createRoadmapPhase('Phase 2: Speed & Tightness', 3),
    gates: [
      createRoadmapGate({
        label: 'Downpicking 170 BPM (>= 88%)',
        kind: 'exercise-bpm',
        exerciseId: 'gallop-sync',
        patternId: 'downpicking',
        targetBpm: 170,
        minAccuracyPct: 88,
        effortHours: 6,
      }),
      createRoadmapGate({
        label: 'Record clean full take',
        kind: 'manual',
        effortHours: 3,
      }),
    ],
  };
  return { ...base, phases: [phase1, phase2] };
}

function makeSampleSectionPlans(nowIso: string): Record<string, SongSectionPlan> {
  return {
    'plan-song-a': {
      id: 'plan-song-a',
      songTitle: 'Song A',
      artist: 'Artist A',
      instrument: 'guitar',
      updatedAtIso: nowIso,
      sections: [
        { id: 'sec-1', name: 'Main Riff', bestCleanSpeedPct: 100, updatedAtIso: nowIso },
        { id: 'sec-2', name: 'Verse', bestCleanSpeedPct: 100, updatedAtIso: nowIso },
      ],
    },
  };
}

describe('roadmap evaluation and normalization', () => {
  it('auto-evaluates exercise BPM gates and song speed gates scoped by instrument', () => {
    const now = '2026-12-28T00:00:00.000Z';
    const roadmap = makeSampleRoadmap(now);
    const evaluated = evaluateRoadmap(
      roadmap,
      {
        practiceActivities: [
          {
            id: 'act-1',
            source: 'exercise',
            category: 'rhythm',
            itemId: 'exercise:gallop-sync:gallop',
            title: 'Gallop',
            exerciseType: 'gallop-sync',
            instrument: 'guitar',
            startedAtIso: '2026-12-27T18:00:00.000Z',
            endedAtIso: '2026-12-27T18:30:00.000Z',
            durationSec: 1800,
            metrics: { peakBpm: 155, accuracyPct: 92 },
          },
          {
            id: 'act-bass-ignored',
            source: 'exercise',
            category: 'rhythm',
            itemId: 'exercise:gallop-sync:downpicking',
            title: 'Downpicking',
            exerciseType: 'gallop-sync',
            instrument: 'bass',
            startedAtIso: '2026-12-27T19:00:00.000Z',
            endedAtIso: '2026-12-27T19:20:00.000Z',
            durationSec: 1200,
            metrics: { peakBpm: 200, accuracyPct: 98 },
          },
        ],
        bpmLogs: [],
        songProgress: {},
        songSectionPlans: makeSampleSectionPlans(now),
      },
      now,
    );

    const p1 = evaluated.phases[0]!;
    expect(p1.gates[0]!.passed).toBe(true);
    expect(p1.gates[1]!.passed).toBe(true);
    expect(p1.isComplete).toBe(true);
    // Bass telemetry must not satisfy the guitar downpicking gate in Phase 2.
    expect(evaluated.phases[1]!.gates[0]!.passed).toBe(false);
    expect(evaluated.activePhaseIndex).toBe(1);
    expect(evaluated.projectedWeeksRemaining).toBeNull();
  });

  it('normalizes roadmaps and song section plans safely without throwing', () => {
    const now = '2026-12-28T00:00:00.000Z';
    const roadmap = makeSampleRoadmap(now);
    const plans = makeSampleSectionPlans(now);

    const normRms = normalizePracticeRoadmaps([roadmap, null, { bad: true }]);
    expect(normRms).toHaveLength(1);
    expect(normRms![0]!.phases).toHaveLength(2);

    const normPlans = normalizeSongSectionPlans(plans);
    expect(normPlans).toBeDefined();
    expect(Object.keys(normPlans!)).toEqual(['plan-song-a']);
  });
});
