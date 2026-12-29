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
  /** Optional user-edited BPM progress override for exercise-bpm gates. */
  readonly manualBpm?: number;
  /** Optional user-edited accuracy override paired with manualBpm. */
  readonly manualAccuracyPct?: number;
  /** Optional user-edited clean speed % override for song-speed gates. */
  readonly manualSpeedPct?: number;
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

export const DEFAULT_ROADMAP_BUDGET: RoadmapCategoryBudget = {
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

/** Creates a blank custom roadmap phase with a unique id. */
export function createRoadmapPhase(title: string, targetWeeks = 2): RoadmapPhase {
  const cleanTitle = title.trim().slice(0, 120) || 'Phase 1';
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id: `phase-${suffix}`,
    title: cleanTitle,
    targetWeeks: Math.max(1, Math.min(52, Math.round(targetWeeks))),
    gates: [],
  };
}

/** Creates a custom roadmap gate (rhythm BPM, song speed, or manual milestone). */
export function createRoadmapGate(input: {
  readonly id?: string;
  readonly label: string;
  readonly kind: RoadmapGateKind;
  readonly exerciseId?: string;
  readonly patternId?: string;
  readonly targetBpm?: number;
  readonly minAccuracyPct?: number;
  readonly songTitle?: string;
  readonly targetSpeedPct?: number;
  readonly requireVerifiedTake?: boolean;
  readonly manualBpm?: number;
  readonly manualAccuracyPct?: number;
  readonly manualSpeedPct?: number;
  readonly completed?: boolean;
  readonly effortHours?: number;
}): RoadmapGate {
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const effortHours =
    typeof input.effortHours === 'number' && Number.isFinite(input.effortHours) && input.effortHours > 0
      ? Math.min(100, Math.round(input.effortHours * 10) / 10)
      : 4;
  return {
    id: input.id ?? `gate-${suffix}`,
    label: input.label.trim().slice(0, 140),
    kind: input.kind,
    ...(input.kind === 'exercise-bpm'
      ? {
          exerciseId: input.exerciseId ?? 'gallop-sync',
          ...(input.patternId ? { patternId: input.patternId } : {}),
          targetBpm: Math.round(Math.max(40, Math.min(300, input.targetBpm ?? 140))),
          ...(typeof input.minAccuracyPct === 'number'
            ? { minAccuracyPct: Math.round(Math.max(0, Math.min(100, input.minAccuracyPct))) }
            : {}),
          ...(typeof input.manualBpm === 'number' && Number.isFinite(input.manualBpm)
            ? { manualBpm: Math.round(Math.max(0, Math.min(300, input.manualBpm))) }
            : {}),
          ...(typeof input.manualAccuracyPct === 'number' && Number.isFinite(input.manualAccuracyPct)
            ? { manualAccuracyPct: Math.round(Math.max(0, Math.min(100, input.manualAccuracyPct))) }
            : {}),
        }
      : {}),
    ...(input.kind === 'song-speed'
      ? {
          songTitle: (input.songTitle ?? input.label).trim().slice(0, 120),
          targetSpeedPct: Math.round(Math.max(30, Math.min(150, input.targetSpeedPct ?? 100))),
          ...(input.requireVerifiedTake ? { requireVerifiedTake: true } : {}),
          ...(typeof input.manualSpeedPct === 'number' && Number.isFinite(input.manualSpeedPct)
            ? { manualSpeedPct: Math.round(Math.max(0, Math.min(150, input.manualSpeedPct))) }
            : {}),
        }
      : {}),
    ...(input.kind === 'manual' ? { completed: Boolean(input.completed) } : {}),
    effortHours,
  };
}

/** Creates a user-defined PracticeRoadmap with an initial phase and focus budget. */
export function createCustomRoadmap(options: {
  readonly title: string;
  readonly instrument: InstrumentFamily;
  readonly firstPhaseTitle?: string;
  readonly budget?: Partial<RoadmapCategoryBudget>;
  readonly nowIso?: string;
}): PracticeRoadmap {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const clampPct = (v: number | undefined, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(0, Math.min(100, v))) : fb;
  const firstPhase = createRoadmapPhase(options.firstPhaseTitle?.trim() || 'Phase 1');
  return {
    id: `roadmap-${suffix}`,
    title: options.title.trim().slice(0, 120) || 'Practice Roadmap',
    instrument: options.instrument,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    phases: [firstPhase],
    budget: {
      rhythmMinPct: clampPct(options.budget?.rhythmMinPct, DEFAULT_ROADMAP_BUDGET.rhythmMinPct),
      songsMinPct: clampPct(options.budget?.songsMinPct, DEFAULT_ROADMAP_BUDGET.songsMinPct),
      fretboardMaxPct: clampPct(options.budget?.fretboardMaxPct, DEFAULT_ROADMAP_BUDGET.fretboardMaxPct),
      leadMinPct: clampPct(options.budget?.leadMinPct, DEFAULT_ROADMAP_BUDGET.leadMinPct),
    },
  };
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

  if (typeof gate.manualBpm === 'number' && Number.isFinite(gate.manualBpm)) {
    const manualBpm = Math.max(0, Math.round(gate.manualBpm));
    const manualAcc =
      typeof gate.manualAccuracyPct === 'number' && Number.isFinite(gate.manualAccuracyPct)
        ? Math.round(gate.manualAccuracyPct)
        : minAcc;
    const accOk = minAcc === 0 || manualAcc >= minAcc;
    const passed = manualBpm >= targetBpm && accOk;
    const rawRatio = accOk
      ? manualBpm / targetBpm
      : Math.min(0.85, (manualBpm / targetBpm) * (manualAcc / Math.max(1, minAcc)));
    const progressPct = passed ? 100 : Math.min(99, Math.max(0, Math.round(rawRatio * 100)));
    const currentSummary =
      manualBpm > 0
        ? minAcc > 0
          ? `${manualBpm} BPM (${manualAcc}%)`
          : `${manualBpm} BPM`
        : 'Not logged';
    return {
      gate,
      passed,
      progressPct,
      currentSummary,
      targetSummary: minAcc > 0 ? `${targetBpm} BPM @ ${minAcc}%` : `${targetBpm} BPM`,
      actionRoute: route,
    };
  }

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
  data: Pick<PracticeData, 'songSectionPlans' | 'songProgress'>,
  instrument: InstrumentFamily,
): EvaluatedGate {
  const targetSpeed = Math.max(50, gate.targetSpeedPct ?? 100);
  const needle = normTitle(gate.songTitle ?? gate.label);
  let bestSpeed = 0;
  let hasVerified = false;
  let matchedSectionPlan = false;

  for (const plan of Object.values(data.songSectionPlans ?? {})) {
    if (!matchesInstrument(plan.instrument, instrument)) continue;
    if (normTitle(plan.songTitle) !== needle) continue;
    if (plan.sections.length > 0) {
      matchedSectionPlan = true;
      const avgSec = Math.round(
        plan.sections.reduce((sum, s) => sum + s.bestCleanSpeedPct, 0) / plan.sections.length,
      );
      if (avgSec > bestSpeed) bestSpeed = avgSec;
      if (plan.sections.every((s) => Boolean(s.verifiedTakeAtIso))) {
        hasVerified = true;
      }
    }
  }

  if (typeof gate.manualSpeedPct === 'number' && Number.isFinite(gate.manualSpeedPct)) {
    bestSpeed = Math.max(0, Math.round(gate.manualSpeedPct));
  } else if (!matchedSectionPlan) {
    for (const [slug, status] of Object.entries(data.songProgress ?? {})) {
      if (normTitle(slug) === needle && status.rhythmStatus === 'mastered') {
        bestSpeed = Math.max(bestSpeed, 100);
      }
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
        return evaluateSongSpeedGate(gate, data, roadmap.instrument);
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
              ...(typeof g.manualBpm === 'number' && Number.isFinite(g.manualBpm)
                ? { manualBpm: Math.round(Math.max(0, Math.min(300, g.manualBpm))) }
                : {}),
              ...(typeof g.manualAccuracyPct === 'number' && Number.isFinite(g.manualAccuracyPct)
                ? { manualAccuracyPct: Math.round(Math.max(0, Math.min(100, g.manualAccuracyPct))) }
                : {}),
              ...(typeof g.manualSpeedPct === 'number' && Number.isFinite(g.manualSpeedPct)
                ? { manualSpeedPct: Math.round(Math.max(0, Math.min(150, g.manualSpeedPct))) }
                : {}),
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
        rhythmMinPct: clampPct(bRaw.rhythmMinPct, DEFAULT_ROADMAP_BUDGET.rhythmMinPct),
        songsMinPct: clampPct(bRaw.songsMinPct, DEFAULT_ROADMAP_BUDGET.songsMinPct),
        fretboardMaxPct: clampPct(bRaw.fretboardMaxPct, DEFAULT_ROADMAP_BUDGET.fretboardMaxPct),
        leadMinPct: clampPct(bRaw.leadMinPct, DEFAULT_ROADMAP_BUDGET.leadMinPct),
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
