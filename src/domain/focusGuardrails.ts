/**
 * Weekly Focus Guardrails evaluator.
 * Compares rolling 7-day instrument-scoped practice allocation against the active roadmap's
 * category budget and active phase bottleneck drills, surfacing at most 2 actionable alerts.
 */

import type { InstrumentFamily } from './modes/types';
import type { EvaluatedRoadmap } from './roadmap';
import type { PracticeData } from './types';

export interface CategoryMixEntry {
  readonly key: 'rhythm' | 'songs' | 'fretboard' | 'lead' | 'chords';
  readonly minutes: number;
  readonly sharePct: number;
}

export interface FocusGuardrailAlert {
  readonly id: string;
  readonly kind: 'over-indexed-fretboard' | 'missing-gate-drill' | 'low-rhythm-share';
  readonly tone: 'warning' | 'info';
  readonly actionRoute: string;
  readonly values: Readonly<Record<string, string | number>>;
}

export interface WeeklyFocusReport {
  readonly totalWeekMin: number;
  readonly categoryMix: readonly CategoryMixEntry[];
  readonly alerts: readonly FocusGuardrailAlert[];
}

export function evaluateWeeklyGuardrails(
  data: Pick<PracticeData, 'practiceActivities'>,
  evaluatedRoadmap: EvaluatedRoadmap,
  instrument: InstrumentFamily,
  nowIso = new Date().toISOString(),
): WeeklyFocusReport {
  const nowMs = Date.parse(nowIso);
  const cutoff7Ms = nowMs - 7 * 86_400_000;

  const secByCat: Record<CategoryMixEntry['key'], number> = {
    rhythm: 0,
    songs: 0,
    fretboard: 0,
    lead: 0,
    chords: 0,
  };
  const recentItemMinutes = new Map<string, number>();

  for (const act of data.practiceActivities) {
    if ((act.instrument ?? 'guitar') !== instrument) continue;
    const endedMs = Date.parse(act.endedAtIso);
    if (!Number.isFinite(endedMs) || endedMs < cutoff7Ms || endedMs > nowMs + 86_400_000) continue;

    const sec = Math.max(0, act.durationSec);
    if (act.category === 'rhythm') secByCat.rhythm += sec;
    else if (act.category === 'songs' || act.category === 'tabs') secByCat.songs += sec;
    else if (act.category === 'fretboard') secByCat.fretboard += sec;
    else if (act.category === 'lead') secByCat.lead += sec;
    else if (act.category === 'chords') secByCat.chords += sec;

    recentItemMinutes.set(act.itemId, (recentItemMinutes.get(act.itemId) ?? 0) + sec / 60);
  }

  const totalSec = Object.values(secByCat).reduce((sum, s) => sum + s, 0);
  const totalWeekMin = Math.round(totalSec / 60);

  const categoryMix: CategoryMixEntry[] = (
    ['songs', 'rhythm', 'fretboard', 'lead', 'chords'] as const
  ).map((key) => {
    const minutes = Math.round(secByCat[key] / 60);
    const sharePct = totalSec > 0 ? Math.round((secByCat[key] / totalSec) * 100) : 0;
    return { key, minutes, sharePct };
  });

  const alerts: FocusGuardrailAlert[] = [];
  const budget = evaluatedRoadmap.roadmap.budget;
  const activePhase = evaluatedRoadmap.phases[evaluatedRoadmap.activePhaseIndex];
  const openExerciseGate = activePhase?.gates.find(
    (g) => !g.passed && g.gate.kind === 'exercise-bpm' && g.gate.patternId,
  );

  if (totalWeekMin >= 30) {
    const fretboardShare = categoryMix.find((c) => c.key === 'fretboard')?.sharePct ?? 0;
    const rhythmShare = categoryMix.find((c) => c.key === 'rhythm')?.sharePct ?? 0;

    if (openExerciseGate?.gate.patternId) {
      const gateItemId = `exercise:gallop-sync:${openExerciseGate.gate.patternId}`;
      const gateWeekMin = Math.round(recentItemMinutes.get(gateItemId) ?? 0);
      if (gateWeekMin === 0) {
        alerts.push({
          id: `missing-${openExerciseGate.gate.id}`,
          kind: 'missing-gate-drill',
          tone: 'warning',
          actionRoute: openExerciseGate.actionRoute,
          values: {
            drill: openExerciseGate.gate.label,
          },
        });
      }
    }

    if (fretboardShare > budget.fretboardMaxPct) {
      alerts.push({
        id: 'over-fretboard',
        kind: 'over-indexed-fretboard',
        tone: 'info',
        actionRoute: openExerciseGate?.actionRoute ?? '/exercises?tab=gallop-sync',
        values: {
          pct: fretboardShare,
          maxPct: budget.fretboardMaxPct,
        },
      });
    } else if (rhythmShare < budget.rhythmMinPct && alerts.length < 2) {
      alerts.push({
        id: 'low-rhythm',
        kind: 'low-rhythm-share',
        tone: 'info',
        actionRoute: openExerciseGate?.actionRoute ?? '/exercises?tab=gallop-sync',
        values: {
          pct: rhythmShare,
          minPct: budget.rhythmMinPct,
        },
      });
    }
  }

  return {
    totalWeekMin,
    categoryMix,
    alerts: alerts.slice(0, 2),
  };
}
