import type { ExerciseCategoryId, ExerciseTabId } from '../../domain/exercisesCatalog';
import type { ExerciseMasteryCard, ProgressionTrend } from '../../domain/exerciseAnalytics';
import { formatLoggedDuration } from '../../domain/routineStats';
import { Badge, Button, Card } from '../ui/Primitives';
import styles from './ExerciseMasteryGrid.module.css';

export interface ExerciseMasteryLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly masteryLabel: string;
  readonly cleanCeiling: string;
  readonly avgAccuracy: string;
  readonly coverage: string;
  readonly scaleDegrees: string;
  readonly bestBpm: string;
  readonly runSingularLabel: string;
  readonly runsLabel: string;
  readonly startDrill: string;
  readonly inspectDrill: string;
  readonly unexplored: string;
  readonly trendImproving: string;
  readonly trendSteady: string;
  readonly trendDeclining: string;
  readonly exerciseLabels: Record<ExerciseTabId, string>;
  readonly categoryLabels: Record<ExerciseCategoryId, string>;
}

interface ExerciseMasteryGridProps {
  readonly exercises: readonly ExerciseMasteryCard[];
  readonly categoryFilter: ExerciseCategoryId | 'all';
  readonly labels: ExerciseMasteryLabels;
  readonly onClearCategoryFilter?: () => void;
  readonly onInspectItem: (itemId: string) => void;
  readonly onStartExercise: (route: string) => void;
}

function renderTrendBadge(
  trend: ProgressionTrend,
  deltaPct: number | null,
  labels: ExerciseMasteryLabels,
) {
  if (trend === 'unexplored') {
    return <Badge tone="neutral">{labels.unexplored}</Badge>;
  }
  if (trend === 'improving') {
    const suffix = deltaPct !== null ? ` +${Math.round(deltaPct)}%` : '';
    return <Badge tone="success">↗ {labels.trendImproving}{suffix}</Badge>;
  }
  if (trend === 'declining') {
    const suffix = deltaPct !== null ? ` ${Math.round(deltaPct)}%` : '';
    return <Badge tone="danger">↘ {labels.trendDeclining}{suffix}</Badge>;
  }
  return <Badge tone="info">→ {labels.trendSteady}</Badge>;
}

function formatRunCount(count: number, labels: ExerciseMasteryLabels): string {
  return `${count} ${count === 1 ? labels.runSingularLabel : labels.runsLabel}`;
}

function renderSignatureStat(card: ExerciseMasteryCard, labels: ExerciseMasteryLabels): string {
  if (card.runCount === 0) return labels.unexplored;
  const parts: string[] = [];
  if (card.cleanCeilingBpm !== null) {
    parts.push(`${labels.cleanCeiling}: ${card.cleanCeilingBpm} BPM`);
  } else if (card.bestBpm !== null) {
    parts.push(`${labels.bestBpm}: ${card.bestBpm} BPM`);
  }
  if (card.avgAccuracyPct !== null) {
    parts.push(`${Math.round(card.avgAccuracyPct)}%`);
  }
  if (card.avgTimingOffsetMs !== null) {
    const sign = card.avgTimingOffsetMs >= 0 ? '+' : '';
    const jitter = card.avgTimingStdDevMs !== null ? ` ±${Math.round(card.avgTimingStdDevMs)}ms` : '';
    parts.push(`${sign}${Math.round(card.avgTimingOffsetMs)}ms${jitter}`);
  } else if (card.avgPitchErrorCents !== null) {
    parts.push(`±${card.avgPitchErrorCents.toFixed(1)}¢`);
  } else if (card.avgLegatoPurityPct !== null) {
    parts.push(`${Math.round(card.avgLegatoPurityPct)}% legato`);
  } else if (card.bestCoveragePct !== null) {
    const label = card.exerciseId === 'scale-heatmap' ? labels.scaleDegrees : labels.coverage;
    parts.push(`${label}: ${card.bestCoveragePct}%`);
  }
  return parts.join(' · ') || formatRunCount(card.runCount, labels);
}

export function ExerciseMasteryGrid({
  exercises,
  categoryFilter,
  labels,
  onClearCategoryFilter,
  onInspectItem,
  onStartExercise,
}: ExerciseMasteryGridProps) {
  const visible =
    categoryFilter === 'all'
      ? exercises
      : exercises.filter((ex) => ex.category === categoryFilter);

  return (
    <Card className={styles.section}>
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>{labels.title}</h2>
          <p className={styles.subtitle}>{labels.subtitle}</p>
        </div>
        {categoryFilter !== 'all' && onClearCategoryFilter && (
          <Button
            variant="secondary"
            size="sm"
            icon="close"
            onClick={onClearCategoryFilter}
          >
            {labels.categoryLabels[categoryFilter]}
          </Button>
        )}
      </div>

      <div className={styles.grid}>
        {visible.map((ex) => {
          const isPracticed = ex.runCount > 0;
          return (
            <article
              key={ex.copyId ?? ex.exerciseId}
              className={`${styles.tile} ${!isPracticed ? styles.tileMuted : ''}`}
            >
              <div className={styles.tileTop}>
                <div className={styles.tileIdentity}>
                  <span
                    className={`material-symbols-outlined ${styles.tileIcon}`}
                    aria-hidden="true"
                  >
                    {ex.icon}
                  </span>
                  <div className={styles.tileTitles}>
                    <h3 className={styles.tileName}>{ex.copyId ? ex.label : labels.exerciseLabels[ex.exerciseId]}</h3>
                    <span className={styles.tileCategory}>
                      {labels.categoryLabels[ex.category]}
                    </span>
                  </div>
                </div>
                {renderTrendBadge(ex.trend, ex.accuracyDeltaPct, labels)}
              </div>

              <div className={styles.scoreRow}>
                <span className={styles.scoreLabel}>{labels.masteryLabel}</span>
                <span className={`${styles.scoreVal} mono-tabular`}>{ex.masteryScore}/100</span>
              </div>
              <div className={styles.track} aria-hidden="true">
                <div
                  className={`${styles.fill} ${
                    ex.masteryScore >= 80
                      ? styles.fillHigh
                      : ex.masteryScore >= 50
                        ? styles.fillMid
                        : styles.fillLow
                  }`}
                  style={{ inlineSize: `${Math.max(ex.masteryScore > 0 ? 6 : 0, ex.masteryScore)}%` }}
                />
              </div>

              <p className={`${styles.signatureLine} mono-tabular`}>
                {renderSignatureStat(ex, labels)}
              </p>

              <div className={styles.tileFooter}>
                <span className={`${styles.durationText} mono-tabular`}>
                  {isPracticed
                    ? `${formatRunCount(ex.runCount, labels)} · ${formatLoggedDuration(ex.totalDurationSec)}`
                    : '—'}
                </span>
                <div className={styles.tileActions}>
                  {ex.drilldownItemId && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onInspectItem(ex.drilldownItemId!)}
                    >
                      {labels.inspectDrill}
                    </Button>
                  )}
                  <Button
                    variant={isPracticed ? 'secondary' : 'primary'}
                    size="sm"
                    icon="play_arrow"
                    onClick={() => onStartExercise(ex.route)}
                  >
                    {labels.startDrill}
                  </Button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </Card>
  );
}
