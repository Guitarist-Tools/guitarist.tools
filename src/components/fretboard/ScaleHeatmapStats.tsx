import { memo } from 'react';
import type { ScaleHeatmapSnapshot } from '../../domain/scaleHeatmap';
import { useI18n } from '../../i18n/useI18n';
import { Button } from '../ui/Primitives';
import styles from './ScaleHeatmapStats.module.css';

export interface ScaleHeatmapStatsProps {
  snapshot: ScaleHeatmapSnapshot;
  onReset: () => void;
}

/** Live note-frequency statistics and per-note density breakdown for Scale Heatmap mode. */
export const ScaleHeatmapStats = memo(function ScaleHeatmapStats({ snapshot, onReset }: ScaleHeatmapStatsProps) {
  const { t } = useI18n();
  return (
    <section className={styles.panel} aria-label={t('heatmap.statsAria')}>
      <div className={styles.kpiRow}>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>{t('heatmap.notesPlayed')}</span>
          <strong className={`${styles.kpiVal} mono-tabular`}>{snapshot.totalPlayed}</strong>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>{t('heatmap.inScale')}</span>
          <strong className={`${styles.kpiVal} ${styles.kpiGood} mono-tabular`}>
            {snapshot.inScaleCount}{' '}
            <span className={styles.kpiSub}>
              ({snapshot.totalPlayed > 0 ? `${snapshot.inScaleAccuracyPct}%` : '—'})
            </span>
          </strong>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>{t('heatmap.outsideScale')}</span>
          <strong
            className={`${styles.kpiVal} ${snapshot.outsideScaleCount > 0 ? styles.kpiDanger : ''} mono-tabular`}
          >
            {snapshot.outsideScaleCount}
          </strong>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>{t('heatmap.scaleCoverage')}</span>
          <strong className={`${styles.kpiVal} mono-tabular`}>
            {snapshot.scaleDegreesHit}/{snapshot.scaleDegreesTotal}
          </strong>
        </div>
        <div className={styles.resetCol}>
          <Button
            variant="ghost"
            size="sm"
            icon="replay"
            disabled={snapshot.totalPlayed === 0}
            onClick={onReset}
          >
            {t('heatmap.resetHeatmap')}
          </Button>
        </div>
      </div>

      <div className={styles.noteGrid} role="list" aria-label={t('heatmap.breakdownAria')}>
        {snapshot.pitchClassStats.map((stat) => {
          const heatClass = stat.inScale
            ? styles[`dotIn_${stat.heatLevel}`]
            : styles[`dotOut_${Math.max(1, stat.heatLevel)}`];
          return (
            <div
              key={stat.pitchClass}
              role="listitem"
              className={`${styles.noteCard} ${!stat.inScale ? styles.noteCardOutside : ''}`}
              title={t('heatmap.noteTooltip', {
                note: stat.noteName,
                interval: stat.interval,
                count: stat.count,
                unit: stat.count === 1 ? t('common.timeSingular') : t('common.timePlural'),
                pct: stat.percent,
                status: stat.inScale ? t('heatmap.statusInScale') : t('heatmap.statusOutsideScale'),
              })}
            >
              <div className={styles.noteHead}>
                <span className={`${styles.heatDot} ${heatClass}`} aria-hidden="true" />
                <span className={`${styles.noteName} mono-tabular`}>{stat.noteName}</span>
                <span className={`${styles.noteInterval} mono-tabular`}>{stat.interval}</span>
                {!stat.inScale && <span className={styles.outsideTag}>{t('heatmap.outTag')}</span>}
              </div>
              <div className={`${styles.noteCountRow} mono-tabular`}>
                <strong>{stat.count}×</strong>
                <span>{stat.percent}%</span>
              </div>
              <div className={styles.barTrack} aria-hidden="true">
                <div
                  className={`${styles.barFill} ${stat.inScale ? styles.barFillIn : styles.barFillOut}`}
                  style={{ inlineSize: `${stat.percent}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
});
