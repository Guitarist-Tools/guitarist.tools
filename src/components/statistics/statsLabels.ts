import {
  INTERACTIVE_EXERCISES,
  type ExerciseCategoryId,
  type ExerciseTabId,
} from '../../domain/exercisesCatalog';
import type { ExercisePatternInsight } from '../../domain/exerciseDiagnostics';
import type { PracticeCategoryKey } from '../../domain/practiceActivity';
import type { PracticeInsight } from '../../domain/statisticsAnalytics';
import type { TranslationKey } from '../../i18n/locales/en';
import type { ExerciseMasteryLabels } from './ExerciseMasteryGrid';
import type { SkillRadarLabels } from './SkillRadarCard';
import type { SpeedAccuracyLabels } from './SpeedAccuracyChart';
import type { DiagnosticsPanelLabels } from './TimingPitchDiagnostics';

export type TranslateFn = (
  key: TranslationKey,
  vars?: Record<string, string | number>,
) => string;

export function buildExerciseTabLabels(t: TranslateFn): Record<ExerciseTabId, string> {
  return {
    'gallop-sync': t('exercises.tab.gallopSync'),
    'guide-tones': t('exercises.tab.guideTones'),
    'rhythmic-displacement': t('exercises.tab.displacement'),
    'call-response': t('exercises.tab.callResponse'),
    'open-chords': t('exercises.tab.openChords'),
    'barre-chords': t('exercises.tab.barreChords'),
    strumming: t('exercises.tab.strumming'),
    bending: t('exercises.tab.bending'),
    legato: t('exercises.tab.legato'),
    'caged-shapes': t('exercises.tab.cagedShapes'),
    'scale-heatmap': t('exercises.tab.scaleHeatmap'),
    'bass-patterns': t('exercises.tab.bassPatterns'),
    'bass-arpeggios': t('exercises.tab.bassArpeggios'),
    'bass-3nps': t('exercises.tab.bass3nps'),
    'bass-horizontal': t('exercises.tab.bassHorizontal'),
    'bass-berklee': t('exercises.tab.bassBerklee'),
  };
}

export function buildExerciseCategoryLabels(t: TranslateFn): Record<ExerciseCategoryId, string> {
  return {
    rhythm: t('stats.cat.rhythm'),
    chords: t('stats.cat.chords'),
    lead: t('stats.cat.lead'),
    fretboard: t('stats.cat.fretboard'),
  };
}

export function formatOverviewInsight(
  insight: PracticeInsight,
  categoryLabels: Record<PracticeCategoryKey, string>,
  t: TranslateFn,
): string {
  if (insight.kind === 'streak-momentum') {
    return t('stats.insight.streak', {
      days: insight.values.days ?? 0,
      best: insight.values.best ?? 0,
    });
  }
  if (insight.kind === 'top-focus') {
    const cat = insight.values.category as PracticeCategoryKey;
    return t('stats.insight.topFocus', {
      category: categoryLabels[cat] ?? cat,
      pct: insight.values.pct ?? 0,
    });
  }
  if (insight.kind === 'accuracy-strong') {
    return t('stats.insight.accuracy', {
      pct: insight.values.pct ?? 0,
      runs: insight.values.runs ?? 0,
    });
  }
  if (insight.kind === 'timing-tendency') {
    const rawDir = String(insight.values.direction ?? '');
    const direction =
      rawDir === 'early'
        ? t('stats.direction.early')
        : rawDir === 'late'
          ? t('stats.direction.late')
          : rawDir;
    return t('stats.insight.timing', {
      title: String(insight.values.title ?? ''),
      ms: insight.values.ms ?? 0,
      direction,
    });
  }
  if (insight.kind === 'pitch-tendency') {
    const rawDir = String(insight.values.direction ?? '');
    const direction =
      rawDir === 'flat'
        ? t('stats.direction.flat')
        : rawDir === 'sharp'
          ? t('stats.direction.sharp')
          : rawDir;
    return t('stats.insight.pitch', {
      title: String(insight.values.title ?? ''),
      cents: insight.values.cents ?? 0,
      direction,
    });
  }
  const cat = insight.values.category as PracticeCategoryKey;
  return t('stats.insight.neglected', { category: categoryLabels[cat] ?? cat });
}

export function formatExercisePatternInsight(
  insight: ExercisePatternInsight,
  exerciseLabels: Record<ExerciseTabId, string>,
  pillarLabels: Record<ExerciseCategoryId, string>,
  t: TranslateFn,
): string {
  const resolveExercise = (): string => {
    const id = String(insight.values.exerciseId ?? '') as ExerciseTabId;
    return (id && exerciseLabels[id]) || String(insight.values.exercise ?? '');
  };

  switch (insight.kind) {
    case 'tempo-breakdown':
      return t('stats.pattern.tempoBreakdown', {
        cleanBpm: insight.values.cleanBpm ?? 0,
        cleanAcc: insight.values.cleanAcc ?? 0,
        breakBpm: insight.values.breakBpm ?? 0,
        breakAcc: insight.values.breakAcc ?? 0,
      });
    case 'rushing-dragging': {
      const dir = String(insight.values.direction ?? '');
      return t('stats.pattern.rushingDragging', {
        ms: insight.values.ms ?? 0,
        direction: dir === 'early' ? t('stats.direction.early') : t('stats.direction.late'),
        stdDev: insight.values.stdDev ?? 0,
      });
    }
    case 'bend-tendency': {
      const dir = String(insight.values.direction ?? '');
      return t('stats.pattern.bendTendency', {
        cents: insight.values.cents ?? 0,
        direction: dir === 'flat' ? t('stats.direction.flat') : t('stats.direction.sharp'),
      });
    }
    case 'weak-hotspot':
      return t('stats.pattern.weakHotspot', {
        target: String(insight.values.target ?? ''),
        exercise: resolveExercise(),
        count: insight.values.count ?? 0,
      });
    case 'momentum-gain':
      return t('stats.pattern.momentumGain', {
        exercise: resolveExercise(),
        delta: insight.values.delta ?? 0,
      });
    case 'plateau-alert':
      return t('stats.pattern.plateauAlert', {
        exercise: resolveExercise(),
        runs: insight.values.runs ?? 0,
        acc: insight.values.acc ?? 0,
      });
    case 'unexplored-pillar': {
      const pillar = insight.values.pillar as ExerciseCategoryId;
      return t('stats.pattern.unexploredPillar', {
        pillar: pillarLabels[pillar] ?? pillar,
      });
    }
  }
}

export function buildExerciseAnalyticsLabelSets(
  t: TranslateFn,
  exerciseLabels: Record<ExerciseTabId, string>,
  pillarLabels: Record<ExerciseCategoryId, string>,
  exerciseCount?: number,
): {
  radar: SkillRadarLabels;
  mastery: ExerciseMasteryLabels;
  frontier: SpeedAccuracyLabels;
  diagnostics: DiagnosticsPanelLabels;
} {
  return {
    radar: {
      title: t('stats.radar.title'),
      subtitle: t('stats.radar.subtitle'),
      practicedOf: (practiced, total) => t('stats.radar.practicedOf', { practiced, total }),
      practiceNext: t('stats.radar.practiceNext'),
      emptyHint: t('stats.radar.empty'),
      categoryLabels: pillarLabels,
    },
    mastery: {
      title: t('stats.mastery.title', { count: exerciseCount ?? INTERACTIVE_EXERCISES.length }),
      subtitle: t('stats.mastery.subtitle'),
      masteryLabel: t('stats.mastery.score'),
      cleanCeiling: t('stats.mastery.cleanCeiling'),
      avgAccuracy: t('stats.avgAccuracy'),
      coverage: t('stats.metric.coverage'),
      scaleDegrees: t('heatmap.degrees'),
      bestBpm: t('stats.col.bestBpm'),
      runSingularLabel: t('stats.runSingular'),
      runsLabel: t('stats.runPlural'),
      startDrill: t('stats.practiceNow'),
      inspectDrill: t('stats.drillIn'),
      unexplored: t('stats.mastery.unexplored'),
      trendImproving: t('stats.mastery.improving'),
      trendSteady: t('stats.mastery.steady'),
      trendDeclining: t('stats.mastery.declining'),
      exerciseLabels,
      categoryLabels: pillarLabels,
    },
    frontier: {
      title: t('stats.frontier.title'),
      subtitle: t('stats.frontier.subtitle'),
      cleanCeiling: t('stats.frontier.cleanCeiling'),
      breakdownBpm: t('stats.frontier.breakdown'),
      cleanZoneLabel: t('stats.frontier.cleanZone'),
      emptyHint: t('stats.frontier.empty'),
      legendOlder: t('stats.frontier.older'),
      legendRecent: t('stats.frontier.recent'),
    },
    diagnostics: {
      diagnosticsTitle: t('stats.diag.title'),
      diagnosticsSub: t('stats.diag.subtitle'),
      timingHeading: t('stats.diag.timingHeading'),
      timingEarly: t('stats.direction.early'),
      timingCentered: t('stats.diag.centered'),
      timingLate: t('stats.direction.late'),
      timingSpread: t('stats.metric.timingSpread'),
      timingTightHits: t('stats.metric.tightHits'),
      timingTrackAria: (ms) =>
        t('stats.diag.timingTrackAria', { heading: t('stats.diag.timingHeading'), ms }),
      improvedBy: (delta) => t('stats.diag.improvedBy', { delta }),
      pitchHeading: t('stats.diag.pitchHeading'),
      pitchFlat: t('stats.direction.flat'),
      pitchCentered: t('stats.diag.pitchCentered'),
      pitchSharp: t('stats.direction.sharp'),
      pitchAbsError: t('stats.diag.pitchAbsError'),
      pitchTrackAria: (cents) =>
        t('stats.diag.pitchTrackAria', { heading: t('stats.diag.pitchHeading'), cents }),
      legatoHeading: t('stats.diag.legatoHeading'),
      legatoPurity: t('stats.metric.legatoPurity'),
      legatoPeakSpeed: t('stats.peakNps'),
      noDiagnosticsHint: t('stats.diag.noData'),
      hotspotsTitle: t('stats.hotspots.title'),
      hotspotsSub: t('stats.hotspots.subtitle'),
      noHotspotsHint: t('stats.hotspots.empty'),
      coachingTitle: t('stats.coaching.title'),
      coachingSub: t('stats.coaching.subtitle'),
      noCoachingHint: t('stats.coaching.empty'),
      practiceAction: t('stats.practiceNow'),
      missesUnit: t('stats.hotspots.misses'),
      exerciseLabels,
    },
  };
}
