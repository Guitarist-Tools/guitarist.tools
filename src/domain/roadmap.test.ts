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

  it('does not falsely mark song gates 100% from passive playback and honors manual progress edits', () => {
    const now = '2026-12-28T00:00:00.000Z';
    const base = createCustomRoadmap({
      title: 'Song Accuracy Check',
      instrument: 'guitar',
      firstPhaseTitle: 'Phase 1',
      nowIso: now,
    });
    const songGate = createRoadmapGate({
      label: 'Song B (100% rhythm)',
      kind: 'song-speed',
      songTitle: 'Song B',
      targetSpeedPct: 100,
    });
    const bpmGate = createRoadmapGate({
      label: 'Gallop 160 BPM (>= 90%)',
      kind: 'exercise-bpm',
      exerciseId: 'gallop-sync',
      patternId: 'gallop',
      targetBpm: 160,
      minAccuracyPct: 90,
      manualBpm: 145,
      manualAccuracyPct: 91,
    });
    const roadmap: PracticeRoadmap = {
      ...base,
      phases: [{ ...base.phases[0]!, gates: [songGate, bpmGate] }],
    };

    const passivePlayback = evaluateRoadmap(
      roadmap,
      {
        practiceActivities: [
          {
            id: 'song-play-1',
            source: 'song',
            category: 'songs',
            itemId: 'song:b',
            title: 'Song B',
            instrument: 'guitar',
            startedAtIso: '2026-12-27T18:00:00.000Z',
            endedAtIso: '2026-12-27T18:05:00.000Z',
            durationSec: 300,
            metrics: { speedPct: 100 },
          },
        ],
        bpmLogs: [],
        songProgress: {},
      },
      now,
    );

    expect(passivePlayback.phases[0]!.gates[0]!.passed).toBe(false);
    expect(passivePlayback.phases[0]!.gates[0]!.progressPct).toBe(0);
    expect(passivePlayback.phases[0]!.gates[1]!.currentSummary).toBe('145 BPM (91%)');

    const editedRoadmap: PracticeRoadmap = {
      ...roadmap,
      phases: [
        {
          ...roadmap.phases[0]!,
          gates: [{ ...songGate, manualSpeedPct: 75 }, bpmGate],
        },
      ],
    };
    const edited = evaluateRoadmap(
      editedRoadmap,
      { practiceActivities: [], bpmLogs: [], songProgress: {} },
      now,
    );
    expect(edited.phases[0]!.gates[0]!.passed).toBe(false);
    expect(edited.phases[0]!.gates[0]!.progressPct).toBe(75);
    expect(edited.phases[0]!.gates[0]!.currentSummary).toBe('75% speed');

    const normalized = normalizePracticeRoadmaps([editedRoadmap]);
    expect(normalized?.[0]?.phases[0]?.gates[0]?.manualSpeedPct).toBe(75);
    expect(normalized?.[0]?.phases[0]?.gates[1]?.manualBpm).toBe(145);
  });
});
