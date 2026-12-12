import type { ExerciseBpmStats } from '../../domain/progress';
import { BpmSparkline } from '../ui/BpmSparkline';
import { Card } from '../ui/Primitives';
import styles from './SessionBpmTrendCard.module.css';

interface SessionBpmTrendCardProps {
  readonly stats: ExerciseBpmStats;
  readonly targetBpm?: number;
}

/** Displays logged BPM progression history and a target sparkline when at least two logs exist. */
export function SessionBpmTrendCard({ stats, targetBpm }: SessionBpmTrendCardProps) {
  if (stats.history.length < 2) return null;

  return (
    <Card className={styles.trendCard}>
      <div>
        <div className={styles.trendLabel}>
          BPM Progression ({stats.logCount} {stats.logCount === 1 ? 'log' : 'logs'})
        </div>
        <div className={`${styles.trendSub} mono-tabular`}>
          Best: {stats.bestBpm} BPM · Latest: {stats.latestBpm} BPM
        </div>
      </div>
      <BpmSparkline entries={stats.history} targetBpm={targetBpm} />
    </Card>
  );
}
