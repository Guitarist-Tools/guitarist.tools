/**
 * Goal & Milestone Roadmap plus Song Section Mastery domain model and live evaluator.
 * Evaluates exit gates automatically from PracticeActivityEntry, BpmLogEntry, SongProgressState,
 * and SongSectionPlan records while filtering strictly by the roadmap's target instrument.
 */

import type { InstrumentFamily } from './modes/types';
import type { PracticeActivityEntry } from './practiceActivity';
import type { PracticeData } from './types';

export type RoadmapGateKind = 'exercise-bpm' | 'song-speed' | 'manual';

export interface RoadmapGate {
  readonly id: string;
  readonly label: string;
  readonly kind: RoadmapGateKind;
  readonly exerciseId?: string;
  readonly patternId?: string;
  readonly targetBpm?: number;
  readonly minAccuracyPct?: number;
  readonly minDurationSec?: number;
  readonly songTitle?: string;
  readonly targetSpeedPct?: number;
  readonly requireVerifiedTake?: boolean;
  readonly completed?: boolean;
  readonly completedAtIso?: string;
  /** Estimated practice hours required to clear this gate from scratch (used for pace ETA). */
  readonly effortHours: number;
}

export interface RoadmapPhase {
  readonly id: string;
  readonly title: string;
  readonly targetWeeks: number;
  readonly gates: readonly RoadmapGate[];
}

export interface RoadmapCategoryBudget {
  readonly rhythmMinPct: number;
  readonly songsMinPct: number;
  readonly fretboardMaxPct: number;
  readonly leadMinPct: number;
}

export interface PracticeRoadmap {
  readonly id: string;
  readonly title: string;
  readonly instrument: InstrumentFamily;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly phases: readonly RoadmapPhase[];
  readonly budget: RoadmapCategoryBudget;
}

export interface SongSectionItem {
  readonly id: string;
  readonly name: string;
  /** Highest clean speed percentage achieved (0..100). */
  readonly bestCleanSpeedPct: number;
  /** ISO timestamp when a full clean recorded take was verified by ear. */
  readonly verifiedTakeAtIso?: string;
  readonly updatedAtIso: string;
}

export interface SongSectionPlan {
  readonly id: string;
  readonly songTitle: string;
  readonly artist?: string;
  readonly linkedJobId?: string;
  readonly instrument?: InstrumentFamily;
  readonly sections: readonly SongSectionItem[];
  readonly updatedAtIso: string;
}

export interface EvaluatedGate {
  readonly gate: RoadmapGate;
  readonly passed: boolean;
  readonly progressPct: number;
  readonly currentSummary: string;
  readonly targetSummary: string;
  readonly actionRoute: string;
}

export interface EvaluatedPhase {
  readonly phase: RoadmapPhase;
  readonly gates: readonly EvaluatedGate[];
  readonly completedCount: number;
  readonly progressPct: number;
  readonly isComplete: boolean;
}

export interface EvaluatedRoadmap {
  readonly roadmap: PracticeRoadmap;
  readonly phases: readonly EvaluatedPhase[];
  readonly activePhaseIndex: number;
  readonly totalGates: number;
  readonly completedGates: number;
  readonly overallProgressPct: number;
  readonly weakestOpenGate: EvaluatedGate | null;
  readonly rolling14DayMinPerDay: number;
  readonly projectedWeeksRemaining: number | null;
  readonly projectedReadyDateIso: string | null;
}

export const DEFAULT_THRASH_BUDGET: RoadmapCategoryBudget = {
  rhythmMinPct: 25,
  songsMinPct: 40,
  fretboardMaxPct: 20,
  leadMinPct: 8,
};

function normTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Creates the pre-populated 4-phase Bay Area Thrash Band Ready curriculum template. */
export function createThrashBandRoadmap(nowIso = new Date().toISOString()): PracticeRoadmap {
  return {
    id: 'roadmap-bay-area-thrash',
    title: 'Bay Area Thrash Band Ready',
    instrument: 'guitar',
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    budget: DEFAULT_THRASH_BUDGET,
    phases: [
      {
        id: 'phase-1-loops',
        title: 'Phase 1: Close Open Loops & Core Engines',
        targetWeeks: 2,
        gates: [
          {
            id: 'g-p1-gallop',
            label: 'Gallop 150 BPM (>= 90% on-grid)',
            kind: 'exercise-bpm',
            exerciseId: 'gallop-sync',
            patternId: 'gallop',
            targetBpm: 150,
            minAccuracyPct: 90,
            effortHours: 4,
          },
          {
            id: 'g-p1-downpick',
            label: 'Downpicking 165 BPM (>= 88% on-grid)',
            kind: 'exercise-bpm',
            exerciseId: 'gallop-sync',
            patternId: 'downpicking',
            targetBpm: 165,
            minAccuracyPct: 88,
            effortHours: 4,
          },
          {
            id: 'g-p1-alt16',
            label: '16th Alt Picking 120 BPM (>= 88% on-grid)',
            kind: 'exercise-bpm',
            exerciseId: 'gallop-sync',
            patternId: 'sixteenths',
            targetBpm: 120,
            minAccuracyPct: 88,
            effortHours: 3,
          },
          {
            id: 'g-p1-seek',
            label: 'Seek & Destroy (100% speed)',
            kind: 'song-speed',
            songTitle: 'Seek & Destroy',
            targetSpeedPct: 100,
            effortHours: 4,
          },
          {
            id: 'g-p1-hellbent',
            label: 'Hell Bent for Leather (100% rhythm)',
            kind: 'song-speed',
            songTitle: 'Hell Bent for Leather',
            targetSpeedPct: 100,
            effortHours: 4,
          },
        ],
      },
      {
        id: 'phase-2-pocket',
        title: 'Phase 2: Mid-Tempo Bay Area Pocket',
        targetWeeks: 4,
        gates: [
          {
            id: 'g-p2-gallop',
            label: 'Gallop 160 BPM (>= 90% on-grid)',
            kind: 'exercise-bpm',
            exerciseId: 'gallop-sync',
            patternId: 'gallop',
            targetBpm: 160,
            minAccuracyPct: 90,
            effortHours: 5,
          },
          {
            id: 'g-p2-downpick',
            label: 'Downpicking 180 BPM (>= 88% on-grid)',
            kind: 'exercise-bpm',
            exerciseId: 'gallop-sync',
            patternId: 'downpicking',
            targetBpm: 180,
            minAccuracyPct: 88,
            effortHours: 6,
          },
          {
            id: 'g-p2-amievil',
            label: 'Am I Evil? (100% rhythm)',
            kind: 'song-speed',
            songTitle: 'Am I Evil?',
            targetSpeedPct: 100,
            effortHours: 6,
          },
          {
            id: 'g-p2-pwyp',
            label: 'Practice What You Preach (100% rhythm)',
            kind: 'song-speed',
            songTitle: 'Practice What You Preach',
            targetSpeedPct: 100,
            effortHours: 7,
          },
        ],
      },
      {
        id: 'phase-3-speed',
        title: 'Phase 3: Thrash Speed & String Crossing',
        targetWeeks: 5,
        gates: [
          {
            id: 'g-p3-downpick',
            label: 'Downpicking 195 BPM (>= 88% on-grid)',
            kind: 'exercise-bpm',
            exerciseId: 'gallop-sync',
            patternId: 'downpicking',
            targetBpm: 195,
            minAccuracyPct: 88,
            effortHours: 8,
          },
          {
            id: 'g-p3-alt16',
            label: '16th Alt Picking 160 BPM (>= 88% on-grid)',
            kind: 'exercise-bpm',
            exerciseId: 'gallop-sync',
            patternId: 'sixteenths',
            targetBpm: 160,
            minAccuracyPct: 88,
            effortHours: 8,
          },
          {
            id: 'g-p3-rtl',
            label: 'Ride the Lightning (100% rhythm + harmonies)',
            kind: 'song-speed',
            songTitle: 'Ride the Lightning',
            targetSpeedPct: 100,
            effortHours: 8,
          },
          {
            id: 'g-p3-otw',
            label: 'Over the Wall (100% rhythm)',
            kind: 'song-speed',
            songTitle: 'Over the Wall',
            targetSpeedPct: 100,
            effortHours: 10,
          },
        ],
      },
      {
        id: 'phase-4-audition',
        title: 'Phase 4: Audition Set & Endurance',
        targetWeeks: 4,
        gates: [
          {
            id: 'g-p4-creeping',
            label: 'Creeping Death (100% rhythm)',
            kind: 'song-speed',
            songTitle: 'Creeping Death',
            targetSpeedPct: 100,
            effortHours: 10,
          },
          {
            id: 'g-p4-set',
            label: 'Recorded 4-song thrash audition set back-to-back',
            kind: 'manual',
            completed: false,
            effortHours: 6,
          },
        ],
      },
    ],
  };
}

/** Creates starter section mastery plans for the Bay Area Thrash curriculum queue. */
export function createDefaultThrashSectionPlans(
  nowIso = new Date().toISOString(),
): Record<string, SongSectionPlan> {
  const mk = (
    id: string,
    songTitle: string,
    artist: string,
    names: readonly string[],
  ): SongSectionPlan => ({
    id,
    songTitle,
    artist,
    instrument: 'guitar',
    updatedAtIso: nowIso,
    sections: names.map((name, idx) => ({
      id: `${id}-sec-${idx + 1}`,
      name,
      bestCleanSpeedPct: 0,
      updatedAtIso: nowIso,
    })),
  });

  const plans = [
    mk('plan-the-trooper', 'The Trooper', 'Iron Maiden', [
      'Intro Riff',
      'Main Theme (Trills)',
      'Transition Chords',
      'Verse Gallop',
      'Chorus Riff',
      'Solo Rhythm Backing',
      'Solo 1 (Adrian)',
      'Solo 2 (Dave)',
    ]),
    mk('plan-seek-and-destroy', 'Seek & Destroy', 'Metallica', [
      'Main Riff',
      'Verse',
      'Chorus',
      'Fast Bridge',
      'Outro',
    ]),
    mk('plan-practice-what-you-preach', 'Practice What You Preach', 'Testament', [
      'Intro & Main Riff',
      'Verse Chugs',
      'Chorus',
      'Bridge / Interlude',
      'Solo Backing',
    ]),
    mk('plan-over-the-wall', 'Over the Wall', 'Testament', [
      'Intro Harmony',
      'Main Alt-Pick Riff',
      'Verse',
      'Chorus',
      'Bridge & Outro',
    ]),
    mk('plan-ride-the-lightning', 'Ride the Lightning', 'Metallica', [
      'Intro & Main Riff',
      'Verse',
      'Chorus',
      'Spider-Chord Bridge',
      'Harmony Interlude',
    ]),
    mk('plan-creeping-death', 'Creeping Death', 'Metallica', [
      'Intro & Main Downpick Riff',
      'Verse',
      'Chorus',
      'Die Bridge',
      'Outro',
    ]),
  ];
  return Object.fromEntries(plans.map((p) => [p.id, p]));
}

function matchesInstrument(
  entryInstrument: InstrumentFamily | undefined,
  target: InstrumentFamily,
): boolean {
  return (entryInstrument ?? 'guitar') === target;
}

function evaluateExerciseBpmGate(
  gate: RoadmapGate,
  activities: readonly PracticeActivityEntry[],
  data: Pick<PracticeData, 'bpmLogs'>,
  instrument: InstrumentFamily,
): EvaluatedGate {
  const targetBpm = Math.max(40, gate.targetBpm ?? 140);
  const minAcc = gate.minAccuracyPct ?? 0;
  const patternId = gate.patternId;
  const route = patternId
    ? `/exercises?tab=${gate.exerciseId ?? 'gallop-sync'}&pattern=${patternId}`
    : `/exercises?tab=${gate.exerciseId ?? 'gallop-sync'}`;

  let bestQualifiedBpm = 0;
  let bestAnyBpm = 0;
  let bestAccAtPeak = 0;

  for (const act of activities) {
    if (!matchesInstrument(act.instrument, instrument)) continue;
    const matchesPattern = patternId
      ? act.itemId === `exercise:gallop-sync:${patternId}`
      : act.exerciseType === gate.exerciseId;
    if (!matchesPattern) continue;

    const bpm = act.metrics.peakBpm ?? act.metrics.bpm ?? 0;
    const acc = act.metrics.accuracyPct ?? 100;
    if (bpm > bestAnyBpm) {
      bestAnyBpm = bpm;
      bestAccAtPeak = acc;
    }
    if (acc >= minAcc && bpm > bestQualifiedBpm) {
      bestQualifiedBpm = bpm;
    }
  }

  if (minAcc === 0 && patternId) {
    for (const log of data.bpmLogs) {
      if (!matchesInstrument(log.instrument, instrument)) continue;
      if (log.exerciseId.includes(patternId) && log.bpm > bestQualifiedBpm) {
        bestQualifiedBpm = log.bpm;
      }
    }
  }

  const effectiveBpm = bestQualifiedBpm > 0 ? bestQualifiedBpm : bestAnyBpm;
  const passed = bestQualifiedBpm >= targetBpm;
  const rawRatio =
    bestQualifiedBpm > 0
      ? bestQualifiedBpm / targetBpm
      : bestAnyBpm > 0
        ? Math.min(0.85, (bestAnyBpm / targetBpm) * (minAcc > 0 ? Math.min(1, bestAccAtPeak / minAcc) : 1))
        : 0;
  const progressPct = passed ? 100 : Math.min(99, Math.max(0, Math.round(rawRatio * 100)));

  const currentSummary =
    effectiveBpm > 0
      ? minAcc > 0
        ? `${Math.round(effectiveBpm)} BPM (${Math.round(bestQualifiedBpm > 0 ? minAcc : bestAccAtPeak)}%)`
        : `${Math.round(effectiveBpm)} BPM`
      : 'Not logged';
  const targetSummary = minAcc > 0 ? `${targetBpm} BPM @ ${minAcc}%` : `${targetBpm} BPM`;

  return {
    gate,
    passed,
    progressPct,
    currentSummary,
    targetSummary,
    actionRoute: route,
  };
}

function evaluateSongSpeedGate(
  gate: RoadmapGate,
  activities: readonly PracticeActivityEntry[],
  data: Pick<PracticeData, 'songSectionPlans' | 'songProgress'>,
  instrument: InstrumentFamily,
): EvaluatedGate {
  const targetSpeed = Math.max(50, gate.targetSpeedPct ?? 100);
  const needle = normTitle(gate.songTitle ?? gate.label);
  let bestSpeed = 0;
  let hasVerified = false;

  for (const act of activities) {
    if (!matchesInstrument(act.instrument, instrument)) continue;
    if (act.source !== 'song' && act.source !== 'tab') continue;
    if (!normTitle(act.title).includes(needle) && !needle.includes(normTitle(act.title))) continue;
    const spd = act.metrics.speedPct ?? 0;
    if (spd > bestSpeed) bestSpeed = spd;
  }

  for (const plan of Object.values(data.songSectionPlans ?? {})) {
    if (!matchesInstrument(plan.instrument, instrument)) continue;
    if (normTitle(plan.songTitle) !== needle) continue;
    if (plan.sections.length > 0) {
      const avgSec = Math.round(
        plan.sections.reduce((sum, s) => sum + s.bestCleanSpeedPct, 0) / plan.sections.length,
      );
      if (avgSec > bestSpeed) bestSpeed = avgSec;
      if (plan.sections.every((s) => Boolean(s.verifiedTakeAtIso))) {
        hasVerified = true;
      }
    }
  }

  for (const [slug, status] of Object.entries(data.songProgress ?? {})) {
    if (normTitle(slug) === needle && status.rhythmStatus === 'mastered') {
      bestSpeed = Math.max(bestSpeed, 100);
    }
  }

  const passed = bestSpeed >= targetSpeed && (!gate.requireVerifiedTake || hasVerified);
  const progressPct = passed
    ? 100
    : Math.min(99, Math.max(0, Math.round((bestSpeed / targetSpeed) * 100)));

  return {
    gate,
    passed,
    progressPct,
    currentSummary: bestSpeed > 0 ? `${bestSpeed}% speed` : 'Not started',
    targetSummary: `${targetSpeed}% speed`,
    actionRoute: '/track-extraction',
  };
}

/** Evaluates a PracticeRoadmap live against user telemetry and projects ETA from 14-day pace. */
export function evaluateRoadmap(
  roadmap: PracticeRoadmap,
  data: Pick<PracticeData, 'practiceActivities' | 'bpmLogs' | 'songProgress' | 'songSectionPlans'>,
  nowIso = new Date().toISOString(),
): EvaluatedRoadmap {
  const nowMs = Date.parse(nowIso);
  const cutoff14Ms = nowMs - 14 * 86_400_000;
  let last14Sec = 0;

  for (const act of data.practiceActivities) {
    if (!matchesInstrument(act.instrument, roadmap.instrument)) continue;
    const endedMs = Date.parse(act.endedAtIso);
    if (Number.isFinite(endedMs) && endedMs >= cutoff14Ms && endedMs <= nowMs + 86_400_000) {
      last14Sec += Math.max(0, act.durationSec);
    }
  }
  const rolling14DayMinPerDay = Math.round((last14Sec / 60 / 14) * 10) / 10;

  const evaluatedPhases: EvaluatedPhase[] = roadmap.phases.map((phase) => {
    const gates = phase.gates.map((gate): EvaluatedGate => {
      if (gate.kind === 'exercise-bpm') {
        return evaluateExerciseBpmGate(gate, data.practiceActivities, data, roadmap.instrument);
      }
      if (gate.kind === 'song-speed') {
        return evaluateSongSpeedGate(gate, data.practiceActivities, data, roadmap.instrument);
      }
      const passed = Boolean(gate.completed);
      return {
        gate,
        passed,
        progressPct: passed ? 100 : 0,
        currentSummary: passed ? 'Completed' : 'Pending',
        targetSummary: 'Check off',
        actionRoute: '/track-extraction',
      };
    });
    const completedCount = gates.filter((g) => g.passed).length;
    const progressPct =
      gates.length > 0
        ? Math.round(gates.reduce((sum, g) => sum + g.progressPct, 0) / gates.length)
        : 100;
    return {
      phase,
      gates,
      completedCount,
      progressPct,
      isComplete: gates.length > 0 && completedCount === gates.length,
    };
  });

  const activePhaseIdx = evaluatedPhases.findIndex((p) => !p.isComplete);
  const activePhaseIndex = activePhaseIdx >= 0 ? activePhaseIdx : Math.max(0, evaluatedPhases.length - 1);
  const allGates = evaluatedPhases.flatMap((p) => p.gates);
  const totalGates = allGates.length;
  const completedGates = allGates.filter((g) => g.passed).length;
  const overallProgressPct =
    totalGates > 0
      ? Math.round(allGates.reduce((sum, g) => sum + g.progressPct, 0) / totalGates)
      : 0;

  const activePhaseOpen = (evaluatedPhases[activePhaseIndex]?.gates ?? []).filter((g) => !g.passed);
  const weakestOpenGate =
    [...activePhaseOpen].sort((a, b) => a.progressPct - b.progressPct)[0] ?? null;

  const remainingHours = allGates.reduce((sum, g) => {
    if (g.passed) return sum;
    return sum + Math.max(0.5, g.gate.effortHours) * (1 - g.progressPct / 100);
  }, 0);

  let projectedWeeksRemaining: number | null = null;
  let projectedReadyDateIso: string | null = null;
  if (remainingHours <= 0.1) {
    projectedWeeksRemaining = 0;
    projectedReadyDateIso = nowIso;
  } else if (rolling14DayMinPerDay >= 5) {
    const hoursPerWeek = (rolling14DayMinPerDay * 7) / 60;
    projectedWeeksRemaining = Math.max(1, Math.round((remainingHours / hoursPerWeek) * 10) / 10);
    projectedReadyDateIso = new Date(
      nowMs + projectedWeeksRemaining * 7 * 86_400_000,
    ).toISOString();
  }

  return {
    roadmap,
    phases: evaluatedPhases,
    activePhaseIndex,
    totalGates,
    completedGates,
    overallProgressPct,
    weakestOpenGate,
    rolling14DayMinPerDay,
    projectedWeeksRemaining,
    projectedReadyDateIso,
  };
}

/** Sanitizes persisted roadmaps safely without throwing on malformed JSON. */
export function normalizePracticeRoadmaps(raw: unknown): PracticeRoadmap[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PracticeRoadmap[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id.trim() || seen.has(r.id)) continue;
    if (typeof r.title !== 'string' || !r.title.trim()) continue;
    if (!Array.isArray(r.phases)) continue;

    const phases: RoadmapPhase[] = [];
    for (const pRaw of r.phases) {
      if (!pRaw || typeof pRaw !== 'object' || Array.isArray(pRaw)) continue;
      const p = pRaw as Record<string, unknown>;
      if (typeof p.id !== 'string' || !p.id.trim() || typeof p.title !== 'string') continue;
      const gates: RoadmapGate[] = Array.isArray(p.gates)
        ? p.gates
            .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === 'object' && !Array.isArray(g)))
            .filter((g) => typeof g.id === 'string' && typeof g.label === 'string')
            .map((g) => ({
              id: g.id as string,
              label: (g.label as string).trim().slice(0, 140),
              kind:
                g.kind === 'exercise-bpm' || g.kind === 'song-speed' || g.kind === 'manual'
                  ? g.kind
                  : 'manual',
              ...(typeof g.exerciseId === 'string' ? { exerciseId: g.exerciseId } : {}),
              ...(typeof g.patternId === 'string' ? { patternId: g.patternId } : {}),
              ...(typeof g.targetBpm === 'number' && Number.isFinite(g.targetBpm)
                ? { targetBpm: Math.round(Math.max(40, Math.min(300, g.targetBpm))) }
                : {}),
              ...(typeof g.minAccuracyPct === 'number' && Number.isFinite(g.minAccuracyPct)
                ? { minAccuracyPct: Math.round(Math.max(0, Math.min(100, g.minAccuracyPct))) }
                : {}),
              ...(typeof g.songTitle === 'string' ? { songTitle: g.songTitle.trim().slice(0, 120) } : {}),
              ...(typeof g.targetSpeedPct === 'number' && Number.isFinite(g.targetSpeedPct)
                ? { targetSpeedPct: Math.round(Math.max(30, Math.min(150, g.targetSpeedPct))) }
                : {}),
              ...(g.requireVerifiedTake === true ? { requireVerifiedTake: true } : {}),
              ...(g.completed === true ? { completed: true } : {}),
              ...(typeof g.completedAtIso === 'string' ? { completedAtIso: g.completedAtIso } : {}),
              effortHours:
                typeof g.effortHours === 'number' && Number.isFinite(g.effortHours) && g.effortHours > 0
                  ? Math.min(100, Math.round(g.effortHours * 10) / 10)
                  : 4,
            }))
        : [];
      phases.push({
        id: p.id,
        title: p.title.trim().slice(0, 120),
        targetWeeks:
          typeof p.targetWeeks === 'number' && Number.isFinite(p.targetWeeks) && p.targetWeeks > 0
            ? Math.round(Math.min(52, p.targetWeeks))
            : 2,
        gates,
      });
    }

    const bRaw =
      r.budget && typeof r.budget === 'object' && !Array.isArray(r.budget)
        ? (r.budget as Record<string, unknown>)
        : {};
    const clampPct = (v: unknown, fb: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(0, Math.min(100, v))) : fb;

    seen.add(r.id);
    out.push({
      id: r.id,
      title: r.title.trim().slice(0, 120),
      instrument: r.instrument === 'bass' ? 'bass' : 'guitar',
      createdAtIso: typeof r.createdAtIso === 'string' ? r.createdAtIso : '',
      updatedAtIso: typeof r.updatedAtIso === 'string' ? r.updatedAtIso : '',
      phases,
      budget: {
        rhythmMinPct: clampPct(bRaw.rhythmMinPct, DEFAULT_THRASH_BUDGET.rhythmMinPct),
        songsMinPct: clampPct(bRaw.songsMinPct, DEFAULT_THRASH_BUDGET.songsMinPct),
        fretboardMaxPct: clampPct(bRaw.fretboardMaxPct, DEFAULT_THRASH_BUDGET.fretboardMaxPct),
        leadMinPct: clampPct(bRaw.leadMinPct, DEFAULT_THRASH_BUDGET.leadMinPct),
      },
    });
  }
  return out.length > 0 ? out : undefined;
}

/** Sanitizes persisted SongSectionPlans safely without throwing. */
export function normalizeSongSectionPlans(
  raw: unknown,
): Record<string, SongSectionPlan> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, SongSectionPlan> = {};
  for (const [key, item] of Object.entries(raw as Record<string, unknown>)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const p = item as Record<string, unknown>;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : key;
    if (typeof p.songTitle !== 'string' || !p.songTitle.trim()) continue;
    const sections: SongSectionItem[] = Array.isArray(p.sections)
      ? p.sections
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && !Array.isArray(s)))
          .filter((s) => typeof s.id === 'string' && typeof s.name === 'string')
          .map((s) => ({
            id: s.id as string,
            name: (s.name as string).trim().slice(0, 80),
            bestCleanSpeedPct:
              typeof s.bestCleanSpeedPct === 'number' && Number.isFinite(s.bestCleanSpeedPct)
                ? Math.round(Math.max(0, Math.min(125, s.bestCleanSpeedPct)))
                : 0,
            ...(typeof s.verifiedTakeAtIso === 'string' && s.verifiedTakeAtIso.trim()
              ? { verifiedTakeAtIso: s.verifiedTakeAtIso }
              : {}),
            updatedAtIso: typeof s.updatedAtIso === 'string' ? s.updatedAtIso : '',
          }))
      : [];
    out[id] = {
      id,
      songTitle: p.songTitle.trim().slice(0, 120),
      ...(typeof p.artist === 'string' && p.artist.trim() ? { artist: p.artist.trim().slice(0, 100) } : {}),
      ...(typeof p.linkedJobId === 'string' && p.linkedJobId.trim()
        ? { linkedJobId: p.linkedJobId.trim() }
        : {}),
      ...(p.instrument === 'bass' || p.instrument === 'guitar' ? { instrument: p.instrument } : {}),
      sections,
      updatedAtIso: typeof p.updatedAtIso === 'string' ? p.updatedAtIso : '',
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
