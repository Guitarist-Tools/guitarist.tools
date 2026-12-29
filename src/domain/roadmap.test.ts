import { describe, expect, it } from 'vitest';
import {
  createDefaultThrashSectionPlans,
  createThrashBandRoadmap,
  evaluateRoadmap,
  normalizePracticeRoadmaps,
  normalizeSongSectionPlans,
} from './roadmap';

describe('roadmap evaluation & normalization', () => {
  it('evaluates exercise-bpm and song-speed gates while ignoring other instruments', () => {
    const roadmap = createThrashBandRoadmap('2026-12-28T00:00:00.000Z');
    const result = evaluateRoadmap(
      roadmap,
      {
        practiceActivities: [
          {
            id: 'a1',
            source: 'exercise',
            category: 'rhythm',
            itemId: 'exercise:gallop-sync:gallop',
            title: 'Gallop',
            exerciseType: 'gallop-sync',
            instrument: 'guitar',
            startedAtIso: '2026-12-27T10:00:00.000Z',
            endedAtIso: '2026-12-27T10:15:00.000Z',
            durationSec: 900,
            metrics: { bpm: 152, peakBpm: 152, accuracyPct: 91 },
          },
          {
            id: 'a-bass',
            source: 'exercise',
            category: 'rhythm',
            itemId: 'exercise:gallop-sync:downpicking',
            title: 'Downpicking',
            exerciseType: 'gallop-sync',
            instrument: 'bass',
            startedAtIso: '2026-12-27T11:00:00.000Z',
            endedAtIso: '2026-12-27T11:20:00.000Z',
            durationSec: 1200,
            metrics: { bpm: 200, peakBpm: 200, accuracyPct: 95 },
          },
          {
            id: 'a-song',
            source: 'song',
            category: 'songs',
            itemId: 'song:seek',
            title: 'Seek & Destroy',
            instrument: 'guitar',
            startedAtIso: '2026-12-28T10:00:00.000Z',
            endedAtIso: '2026-12-28T10:20:00.000Z',
            durationSec: 1200,
            metrics: { speedPct: 100 },
          },
        ],
        bpmLogs: [],
        songProgress: {},
        songSectionPlans: createDefaultThrashSectionPlans('2026-12-28T00:00:00.000Z'),
      },
      '2026-12-28T12:00:00.000Z',
    );

    const p1 = result.phases[0]!;
    expect(p1.gates.find((g) => g.gate.id === 'g-p1-gallop')?.passed).toBe(true);
    expect(p1.gates.find((g) => g.gate.id === 'g-p1-downpick')?.passed).toBe(false);
    expect(p1.gates.find((g) => g.gate.id === 'g-p1-seek')?.passed).toBe(true);
    expect(result.weakestOpenGate).not.toBeNull();
  });

  it('round-trips roadmaps and song section plans through normalizers', () => {
    const roadmap = createThrashBandRoadmap('2026-12-28T00:00:00.000Z');
    const plans = createDefaultThrashSectionPlans('2026-12-28T00:00:00.000Z');
    const normR = normalizePracticeRoadmaps([roadmap]);
    const normP = normalizeSongSectionPlans(plans);
    expect(normR).toHaveLength(1);
    expect(normR![0]!.phases.length).toBe(4);
    expect(Object.keys(normP ?? {}).length).toBeGreaterThanOrEqual(5);
  });
});
