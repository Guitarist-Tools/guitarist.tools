import { formatLoggedDuration } from '../../domain/routineStats';
import type { PracticeCategoryKey, PracticeSourceKind } from '../../domain/practiceActivity';
import type { PracticeItemSummary } from '../../domain/statisticsAnalytics';
import { Badge, Button } from '../ui/Primitives';
import type { SortableColumn } from './SortableStatsTable';
import styles from '../../pages/StatisticsPage.module.css';

interface ItemColumnsOptions {
  readonly locale: string;
  readonly categoryLabels: Readonly<Record<PracticeCategoryKey, string>>;
  readonly sourceLabels: Readonly<Record<PracticeSourceKind, string>>;
  readonly labels: {
    readonly colExercise: string;
    readonly colSongOrTab: string;
    readonly colCategory: string;
    readonly colSource: string;
    readonly colTotalLogged: string;
    readonly colRuns: string;
    readonly colBestBpm: string;
    readonly colMaxSpeed: string;
    readonly colAccuracy: string;
    readonly colLoopPasses: string;
    readonly colLastPlayed: string;
    readonly colActions: string;
    readonly drillIn: string;
    readonly practiceNow: string;
  };
  readonly onDrillIn: (itemId: string) => void;
  readonly onNavigate: (route: string) => void;
}

export function buildExerciseColumns(opts: ItemColumnsOptions): SortableColumn<PracticeItemSummary>[] {
  const { locale, categoryLabels, labels, onDrillIn, onNavigate } = opts;
  return [
    {
      id: 'title',
      label: labels.colExercise,
      sortType: 'text',
      sortValue: (r) => r.title,
      renderCell: (r) => (
        <div>
          <div className={styles.rowTitle}>{r.title}</div>
          {r.subtitle && <div className={styles.rowMeta}>{r.subtitle}</div>}
        </div>
      ),
    },
    {
      id: 'category',
      label: labels.colCategory,
      sortType: 'text',
      sortValue: (r) => categoryLabels[r.category],
      renderCell: (r) => <Badge tone="neutral">{categoryLabels[r.category]}</Badge>,
    },
    {
      id: 'time',
      label: labels.colTotalLogged,
      sortType: 'number',
      sortValue: (r) => r.totalDurationSec,
      mono: true,
      renderCell: (r) => formatLoggedDuration(r.totalDurationSec),
    },
    {
      id: 'runs',
      label: labels.colRuns,
      sortType: 'number',
      sortValue: (r) => r.runCount,
      mono: true,
      renderCell: (r) => `${r.runCount}×`,
    },
    {
      id: 'bpm',
      label: labels.colBestBpm,
      sortType: 'number',
      sortValue: (r) => r.bestBpm ?? 0,
      mono: true,
      renderCell: (r) => (r.bestBpm ? `${r.bestBpm} BPM` : '—'),
    },
    {
      id: 'accuracy',
      label: labels.colAccuracy,
      sortType: 'number',
      sortValue: (r) => r.avgAccuracyPct ?? -1,
      mono: true,
      renderCell: (r) =>
        r.avgAccuracyPct !== null ? (
          <Badge tone={r.avgAccuracyPct >= 85 ? 'success' : 'accent'}>
            {Math.round(r.avgAccuracyPct)}%
          </Badge>
        ) : (
          '—'
        ),
    },
    {
      id: 'last',
      label: labels.colLastPlayed,
      sortType: 'number',
      sortValue: (r) => Date.parse(r.lastPracticedIso),
      mono: true,
      renderCell: (r) => new Date(r.lastPracticedIso).toLocaleDateString(locale),
    },
    {
      id: 'actions',
      label: labels.colActions,
      align: 'end',
      renderCell: (r) => (
        <div className={styles.actionsCell} onClick={(e) => e.stopPropagation()}>
          <Button variant="secondary" size="sm" onClick={() => onDrillIn(r.itemId)}>
            {labels.drillIn}
          </Button>
          {r.route && (
            <Button variant="primary" size="sm" icon="play_arrow" onClick={() => onNavigate(r.route!)}>
              {labels.practiceNow}
            </Button>
          )}
        </div>
      ),
    },
  ];
}

export function buildRepertoireColumns(opts: ItemColumnsOptions): SortableColumn<PracticeItemSummary>[] {
  const { locale, sourceLabels, labels, onDrillIn, onNavigate } = opts;
  return [
    {
      id: 'title',
      label: labels.colSongOrTab,
      sortType: 'text',
      sortValue: (r) => r.title,
      renderCell: (r) => (
        <div>
          <div className={styles.rowTitle}>{r.title}</div>
          {r.subtitle && <div className={styles.rowMeta}>{r.subtitle}</div>}
        </div>
      ),
    },
    {
      id: 'source',
      label: labels.colSource,
      sortType: 'text',
      sortValue: (r) => sourceLabels[r.source],
      renderCell: (r) => (
        <Badge tone={r.source === 'tab' ? 'info' : 'accent'}>{sourceLabels[r.source]}</Badge>
      ),
    },
    {
      id: 'time',
      label: labels.colTotalLogged,
      sortType: 'number',
      sortValue: (r) => r.totalDurationSec,
      mono: true,
      renderCell: (r) => formatLoggedDuration(r.totalDurationSec),
    },
    {
      id: 'speed',
      label: labels.colMaxSpeed,
      sortType: 'number',
      sortValue: (r) => r.maxSpeedPct ?? 0,
      mono: true,
      renderCell: (r) => (r.maxSpeedPct ? `${r.maxSpeedPct}%` : '—'),
    },
    {
      id: 'accuracy',
      label: labels.colAccuracy,
      sortType: 'number',
      sortValue: (r) => r.avgAccuracyPct ?? -1,
      mono: true,
      renderCell: (r) =>
        r.avgAccuracyPct !== null ? (
          <Badge tone={r.avgAccuracyPct >= 85 ? 'success' : 'neutral'}>
            {Math.round(r.avgAccuracyPct)}%
          </Badge>
        ) : (
          '—'
        ),
    },
    {
      id: 'cycles',
      label: labels.colLoopPasses,
      sortType: 'number',
      sortValue: (r) => r.totalCycles,
      mono: true,
      renderCell: (r) => (r.totalCycles > 0 ? `${r.totalCycles}×` : '—'),
    },
    {
      id: 'last',
      label: labels.colLastPlayed,
      sortType: 'number',
      sortValue: (r) => Date.parse(r.lastPracticedIso),
      mono: true,
      renderCell: (r) => new Date(r.lastPracticedIso).toLocaleDateString(locale),
    },
    {
      id: 'actions',
      label: labels.colActions,
      align: 'end',
      renderCell: (r) => (
        <div className={styles.actionsCell} onClick={(e) => e.stopPropagation()}>
          <Button variant="secondary" size="sm" onClick={() => onDrillIn(r.itemId)}>
            {labels.drillIn}
          </Button>
          {r.route && (
            <Button variant="primary" size="sm" icon="play_arrow" onClick={() => onNavigate(r.route!)}>
              {labels.practiceNow}
            </Button>
          )}
        </div>
      ),
    },
  ];
}
