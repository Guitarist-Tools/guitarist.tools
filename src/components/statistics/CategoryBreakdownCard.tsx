import type { PracticeCategoryKey } from '../../domain/practiceActivity';
import { formatLoggedDuration } from '../../domain/routineStats';
import type {
  CategoryBreakdownRow,
  PracticeInsight,
} from '../../domain/statisticsAnalytics';
import { Badge, Card } from '../ui/Primitives';
import styles from './CategoryBreakdownCard.module.css';

interface CategoryBreakdownCardProps {
  readonly categories: readonly CategoryBreakdownRow[];
  readonly insights: readonly PracticeInsight[];
  readonly balanceTitle: string;
  readonly balanceSubtitle: string;
  readonly insightsTitle: string;
  readonly insightsSubtitle: string;
  readonly noInsightsLabel: string;
  readonly categoryLabels: Readonly<Record<PracticeCategoryKey, string>>;
  readonly renderInsightText: (insight: PracticeInsight) => string;
  readonly onSelectCategory: (category: PracticeCategoryKey) => void;
}

const FILL_CLASS: Readonly<Record<PracticeCategoryKey, string | undefined>> = {
  rhythm: styles.cat_rhythm,
  chords: styles.cat_chords,
  lead: styles.cat_lead,
  fretboard: styles.cat_fretboard,
  tabs: styles.cat_tabs,
  songs: styles.cat_songs,
  workout: styles.cat_workout,
};

export function CategoryBreakdownCard({
  categories,
  insights,
  balanceTitle,
  balanceSubtitle,
  insightsTitle,
  insightsSubtitle,
  noInsightsLabel,
  categoryLabels,
  renderInsightText,
  onSelectCategory,
}: CategoryBreakdownCardProps) {
  return (
    <div className={styles.grid}>
      <Card className={styles.card}>
        <div>
          <h2 className={styles.title}>{balanceTitle}</h2>
          <p className={styles.subtitle}>{balanceSubtitle}</p>
        </div>

        <div className={styles.barsList}>
          {categories.map((row) => (
            <button
              key={row.category}
              type="button"
              className={styles.barRow}
              onClick={() => onSelectCategory(row.category)}
            >
              <div className={styles.barMeta}>
                <span className={styles.catName}>{categoryLabels[row.category]}</span>
                <span className={`${styles.catStats} mono-tabular`}>
                  {row.avgAccuracyPct !== null && (
                    <Badge tone={row.avgAccuracyPct >= 85 ? 'success' : 'neutral'}>
                      {Math.round(row.avgAccuracyPct)}%
                    </Badge>
                  )}
                  <span>{row.durationSec > 0 ? formatLoggedDuration(row.durationSec) : '0m'}</span>
                  <span>({row.sharePct}%)</span>
                </span>
              </div>
              <div className={styles.track} aria-hidden="true">
                <div
                  className={`${styles.fill} ${FILL_CLASS[row.category] ?? ''}`}
                  style={{ inlineSize: `${Math.max(row.durationSec > 0 ? 4 : 0, row.sharePct)}%` }}
                />
              </div>
            </button>
          ))}
        </div>
      </Card>

      <Card className={styles.card}>
        <div>
          <h2 className={styles.title}>{insightsTitle}</h2>
          <p className={styles.subtitle}>{insightsSubtitle}</p>
        </div>

        {insights.length === 0 ? (
          <p className={styles.empty}>{noInsightsLabel}</p>
        ) : (
          <ul className={styles.insightsList}>
            {insights.map((insight) => (
              <li key={insight.id} className={styles.insightItem}>
                <Badge tone={insight.tone}>
                  {insight.tone === 'success' ? '★' : insight.tone === 'accent' ? '●' : 'i'}
                </Badge>
                <span>{renderInsightText(insight)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
