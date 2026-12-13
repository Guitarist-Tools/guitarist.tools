import type { ExerciseBpmStats } from '../../domain/progress';
import { useI18n } from '../../i18n/useI18n';
import { BpmSparkline } from '../ui/BpmSparkline';
import { Card } from '../ui/Primitives';
import styles from './SessionBpmTrendCard.module.css';

interface SessionBpmTrendCardProps {
  readonly stats: ExerciseBpmStats;
  readonly targetBpm?: number;
}

/** Displays logged BPM progression history and a target sparkline when at least two logs exist. */
export function SessionBpmTrendCard({ stats, targetBpm }: SessionBpmTrendCardProps) {
  const { t } = useI18n();
  if (stats.history.length < 2) return null;

  return (
    <Card className={styles.trendCard}>
      <div>
        <div className={styles.trendLabel}>
          {t('session.bpmProgressionCount', {
            count: stats.logCount,
            unit: t(stats.logCount === 1 ? 'session.logSingular' : 'session.logPlural'),
          })}
        </div>
        <div className={`${styles.trendSub} mono-tabular`}>
          {t('session.bestLatestBpm', {
            best: stats.bestBpm ?? '—',
            latest: stats.latestBpm ?? '—',
          })}
        </div>
      </div>
      <BpmSparkline entries={stats.history} targetBpm={targetBpm} />
    </Card>
  );
}
