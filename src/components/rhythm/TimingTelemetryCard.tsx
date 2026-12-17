import { memo } from 'react';
import type { HitJudgment, RhythmTimingStats } from '../../domain/rhythm';
import { useI18n } from '../../i18n/useI18n';
import { Button, Card } from '../ui/Primitives';
import styles from './RhythmSyncMonitor.module.css';

interface TimingTelemetryCardProps {
  stats: RhythmTimingStats;
  lastJudgment: HitJudgment | null;
  onReset: () => void;
}

/** Displays Early/Late bias gauge, On-Grid %, Tight %, and streak telemetry. */
export const TimingTelemetryCard = memo(function TimingTelemetryCard({ stats, lastJudgment, onReset }: TimingTelemetryCardProps) {
  const { t } = useI18n();
  const biasMarkerPct = 50 + Math.max(-46, Math.min(46, (stats.avgOffsetMs / 60) * 46));

  return (
    <Card className={styles.telemetryCard}>
      <div className={styles.telemetryHeader}>
        <div className={styles.telemetryHeadCopy}>
          <h3 className={styles.cardHeading}>{t('rhythm.telemetryTitle')}</h3>
          <p
            className={`${styles.cardHint} ${
              lastJudgment ? styles.telemetryLiveHint : styles.telemetryIdleHint
            } mono-tabular`}
          >
            {lastJudgment
              ? `${lastJudgment.deltaMs > 0 ? '+' : ''}${lastJudgment.deltaMs}ms (${
                  lastJudgment.direction === 'on'
                    ? t('callResp.lockedIn')
                    : lastJudgment.direction === 'early'
                      ? t('rhythm.earlyRushing')
                      : t('rhythm.lateDragging')
                })`
              : t('rhythm.telemetryIdle')}
          </p>
        </div>
        <Button variant="ghost" size="sm" icon="restart_alt" className={styles.telemetryResetBtn} onClick={onReset}>
          {t('bend.resetStats')}
        </Button>
      </div>

      <div className={styles.biasBarWrap}>
        <div className={styles.biasLabels}>
          <span>{t('rhythm.earlyRushing')}</span>
          <span className="mono-tabular">
            {t('rhythm.avgLabel')}: {stats.avgOffsetMs > 0 ? '+' : ''}
            {stats.avgOffsetMs} ms
          </span>
          <span>{t('rhythm.lateDragging')}</span>
        </div>
        <div className={styles.biasTrack} aria-hidden="true">
          <div className={styles.biasCenter} />
          <div className={styles.biasNeedle} style={{ insetInlineStart: `${biasMarkerPct}%` }} />
        </div>
      </div>

      <div className={styles.metricsGrid}>
        <div className={styles.metricBox}>
          <span className={styles.metricLabel}>{t('rhythm.onGrid')}</span>
          <span className={`${styles.metricVal} mono-tabular`}>{stats.onGridPercent}%</span>
        </div>
        <div className={styles.metricBox}>
          <span className={styles.metricLabel}>{t('rhythm.tight')}</span>
          <span className={`${styles.metricVal} mono-tabular`}>{stats.tightPercent}%</span>
        </div>
        <div className={styles.metricBox}>
          <span className={styles.metricLabel}>{t('rhythm.streakBest')}</span>
          <span className={`${styles.metricVal} mono-tabular`}>
            {stats.currentStreak} / {stats.bestStreak}
          </span>
        </div>
        <div className={styles.metricBox}>
          <span className={styles.metricLabel}>{t('rhythm.hitsGraded')}</span>
          <span className={`${styles.metricVal} mono-tabular`}>{stats.totalHits}</span>
        </div>
      </div>
    </Card>
  );
});
