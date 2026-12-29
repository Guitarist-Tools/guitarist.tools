import { memo } from 'react';
import type { RhythmTimingStats } from '../../domain/rhythm';
import type { FatigueDriftSnapshot } from '../../domain/telemetryAccumulators';
import { useI18n } from '../../i18n/useI18n';
import { Button, Card } from '../ui/Primitives';
import styles from './RhythmSyncMonitor.module.css';

interface TimingTelemetryCardProps {
  readonly stats: RhythmTimingStats;
  readonly onReset: () => void;
  readonly thresholdHint?: boolean;
  readonly fatigueDrift?: FatigueDriftSnapshot | null;
}

/** Displays On-Grid %, Tight %, Streak / Best, Hits Graded, and a stamina drift strip below. */
export const TimingTelemetryCard = memo(function TimingTelemetryCard({
  stats,
  onReset,
  thresholdHint = false,
  fatigueDrift = null,
}: TimingTelemetryCardProps) {
  const { t } = useI18n();
  const fatigueIcon =
    fatigueDrift === null
      ? 'trending_flat'
      : fatigueDrift.accuracyDeltaPct <= -4
        ? 'trending_down'
        : fatigueDrift.accuracyDeltaPct >= 3
          ? 'trending_up'
          : 'trending_flat';
  const fatigueTone =
    fatigueDrift === null
      ? ''
      : fatigueDrift.accuracyDeltaPct <= -4
        ? styles.fatigueStripWarn
        : fatigueDrift.accuracyDeltaPct >= 3
          ? styles.fatigueStripGood
          : '';
  const signedAcc =
    fatigueDrift !== null
      ? `${fatigueDrift.accuracyDeltaPct > 0 ? '+' : ''}${Math.round(fatigueDrift.accuracyDeltaPct)}%`
      : '';
  const offsetText =
    fatigueDrift?.offsetDriftMs !== null && fatigueDrift?.offsetDriftMs !== undefined
      ? fatigueDrift.offsetDriftMs > 3
        ? t('rhythm.fatigueDragging', { ms: `+${fatigueDrift.offsetDriftMs.toFixed(1)}` })
        : fatigueDrift.offsetDriftMs < -3
          ? t('rhythm.fatigueRushing', { ms: fatigueDrift.offsetDriftMs.toFixed(1) })
          : t('rhythm.fatigueSteadyOffset')
      : '';

  return (
    <Card className={styles.telemetryCard}>
      <div className={styles.telemetryHeader}>
        <h3 className={styles.cardHeading}>{t('rhythm.telemetryTitle')}</h3>
        <Button
          variant="ghost"
          size="sm"
          icon="restart_alt"
          className={styles.telemetryResetBtn}
          onClick={onReset}
        >
          {t('bend.resetStats')}
        </Button>
      </div>

      <div className={styles.metricsGrid} role="table" aria-label={t('rhythm.telemetryTitle')}>
        <div className={styles.metricBox} role="row">
          <span className={styles.metricLabel} role="rowheader">{t('rhythm.onGrid')}</span>
          <span className={`${styles.metricVal} mono-tabular`} role="cell">{stats.onGridPercent}%</span>
        </div>
        <div className={styles.metricBox} role="row">
          <span className={styles.metricLabel} role="rowheader">{t('rhythm.tight')}</span>
          <span className={`${styles.metricVal} mono-tabular`} role="cell">{stats.tightPercent}%</span>
        </div>
        <div className={styles.metricBox} role="row">
          <span className={styles.metricLabel} role="rowheader">{t('rhythm.streakBest')}</span>
          <span className={`${styles.metricVal} mono-tabular`} role="cell">
            {stats.currentStreak} / {stats.bestStreak}
          </span>
        </div>
        <div className={styles.metricBox} role="row">
          <span className={styles.metricLabel} role="rowheader">{t('rhythm.hitsGraded')}</span>
          <span className={`${styles.metricVal} mono-tabular`} role="cell">{stats.totalHits}</span>
        </div>
      </div>

      {fatigueDrift && (
        <div className={`${styles.fatigueStrip} ${fatigueTone}`} role="status" aria-live="polite">
          <span className="material-symbols-outlined" aria-hidden="true">
            {fatigueIcon}
          </span>
          <span className="mono-tabular">
            {t('rhythm.fatigueSummary', {
              acc: signedAcc,
              drift: offsetText ? ` · ${offsetText}` : '',
            })}
          </span>
        </div>
      )}

      {thresholdHint && (
        <p className={styles.thresholdHint} role="status">
          {t('rhythm.highStrayHint')}
        </p>
      )}
    </Card>
  );
});
