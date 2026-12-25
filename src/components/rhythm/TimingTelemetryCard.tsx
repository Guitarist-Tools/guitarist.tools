import { memo } from 'react';
import type { RhythmTimingStats } from '../../domain/rhythm';
import { useI18n } from '../../i18n/useI18n';
import { Button, Card } from '../ui/Primitives';
import styles from './RhythmSyncMonitor.module.css';

interface TimingTelemetryCardProps {
  readonly stats: RhythmTimingStats;
  readonly onReset: () => void;
  readonly thresholdHint?: boolean;
}

/** Displays On-Grid %, Tight %, Streak / Best, and Hits Graded directly below the waveform. */
export const TimingTelemetryCard = memo(function TimingTelemetryCard({
  stats,
  onReset,
  thresholdHint = false,
}: TimingTelemetryCardProps) {
  const { t } = useI18n();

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

      {thresholdHint && (
        <p className={styles.thresholdHint} role="status">
          {t('rhythm.highStrayHint')}
        </p>
      )}
    </Card>
  );
});
