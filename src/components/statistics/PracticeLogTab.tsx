import { useMemo, useState } from 'react';
import { formatLoggedDuration } from '../../domain/routineStats';
import type { PracticeActivityEntry, PracticeSourceKind } from '../../domain/practiceActivity';
import { toLocalDateKey } from '../../domain/statisticsAnalytics';
import { Badge, Button, Card } from '../ui/Primitives';
import { SortableStatsTable, type SortableColumn } from './SortableStatsTable';
import styles from '../../pages/StatisticsPage.module.css';

interface PracticeLogTabProps {
  readonly entries: readonly PracticeActivityEntry[];
  readonly locale: string;
  readonly dayFilterKey: string | null;
  readonly sourceLabels: Readonly<Record<PracticeSourceKind, string>>;
  readonly labels: {
    readonly title: string;
    readonly searchPlaceholder: string;
    readonly allSources: string;
    readonly clearDayFilter: string;
    readonly empty: string;
    readonly colDate: string;
    readonly colActivity: string;
    readonly colSource: string;
    readonly colDuration: string;
    readonly colMetrics: string;
    readonly colActions: string;
    readonly deleteEntry: string;
    readonly tagGuitarIn: string;
    readonly tightShort?: string;
    readonly formatInWorkout: (name: string) => string;
  };
  readonly onClearDayFilter: () => void;
  readonly onSelectItem: (itemId: string) => void;
  readonly onDeleteEntry: (entryId: string) => void;
}

const SOURCE_TONES: Readonly<Record<PracticeSourceKind, 'accent' | 'success' | 'info' | 'neutral'>> = {
  workout: 'accent',
  exercise: 'success',
  tab: 'info',
  song: 'neutral',
};

export function PracticeLogTab({
  entries,
  locale,
  dayFilterKey,
  sourceLabels,
  labels,
  onClearDayFilter,
  onSelectItem,
  onDeleteEntry,
}: PracticeLogTabProps) {
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | PracticeSourceKind>('all');

  const dateTimeFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    [locale],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (dayFilterKey && toLocalDateKey(entry.endedAtIso) !== dayFilterKey) return false;
      if (sourceFilter !== 'all' && entry.source !== sourceFilter) return false;
      if (!q) return true;
      const hay = `${entry.title} ${entry.subtitle ?? ''} ${entry.workoutName ?? ''} ${entry.metrics.detail ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [entries, dayFilterKey, sourceFilter, query]);

  const columns = useMemo<SortableColumn<PracticeActivityEntry>[]>(
    () => [
      {
        id: 'date',
        label: labels.colDate,
        sortType: 'number',
        sortValue: (e) => Date.parse(e.endedAtIso),
        mono: true,
        renderCell: (e) => dateTimeFmt.format(new Date(e.endedAtIso)),
      },
      {
        id: 'activity',
        label: labels.colActivity,
        sortType: 'text',
        sortValue: (e) => e.title,
        renderCell: (e) => (
          <div>
            <button
              type="button"
              className={styles.rowTitleBtn}
              onClick={(ev) => {
                ev.stopPropagation();
                onSelectItem(e.itemId);
              }}
            >
              {e.title}
            </button>
            {(e.subtitle || e.workoutName) && (
              <div className={styles.rowMeta}>
                {[e.subtitle, e.workoutName ? labels.formatInWorkout(e.workoutName) : undefined]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
          </div>
        ),
      },
      {
        id: 'source',
        label: labels.colSource,
        sortType: 'text',
        sortValue: (e) => sourceLabels[e.source],
        renderCell: (e) => <Badge tone={SOURCE_TONES[e.source]}>{sourceLabels[e.source]}</Badge>,
      },
      {
        id: 'duration',
        label: labels.colDuration,
        sortType: 'number',
        sortValue: (e) => e.durationSec,
        mono: true,
        renderCell: (e) => formatLoggedDuration(e.durationSec),
      },
      {
        id: 'metrics',
        label: labels.colMetrics,
        renderCell: (e) => (
          <div className={styles.tagsRow}>
            {e.metrics.accuracyPct !== undefined && (
              <Badge tone={e.metrics.accuracyPct >= 85 ? 'success' : 'neutral'}>
                {Math.round(e.metrics.accuracyPct)}%
              </Badge>
            )}
            {e.metrics.bpm !== undefined && <Badge tone="neutral">{e.metrics.bpm} BPM</Badge>}
            {e.metrics.speedPct !== undefined && <Badge tone="neutral">{e.metrics.speedPct}%</Badge>}
            {e.metrics.avgTimingOffsetMs !== undefined && (
              <Badge tone="neutral">
                {e.metrics.avgTimingOffsetMs >= 0 ? '+' : ''}
                {e.metrics.avgTimingOffsetMs.toFixed(0)}ms
              </Badge>
            )}
            {e.metrics.timingStdDevMs !== undefined && (
              <Badge tone="neutral">±{e.metrics.timingStdDevMs.toFixed(0)}ms</Badge>
            )}
            {e.metrics.tightHitPct !== undefined && (
              <Badge tone={e.metrics.tightHitPct >= 75 ? 'success' : 'neutral'}>
                {Math.round(e.metrics.tightHitPct)}% {labels.tightShort ?? 'tight'}
              </Badge>
            )}
            {e.metrics.avgPitchErrorCents !== undefined && (
              <Badge tone="neutral">±{e.metrics.avgPitchErrorCents.toFixed(1)}¢</Badge>
            )}
            {e.metrics.usedGuitarInput && <Badge tone="info">{labels.tagGuitarIn}</Badge>}
          </div>
        ),
      },
      {
        id: 'actions',
        label: labels.colActions,
        align: 'end',
        renderCell: (e) =>
          e.id.startsWith('legacy-') ? null : (
            <Button
              variant="ghost"
              size="sm"
              icon="delete"
              aria-label={labels.deleteEntry}
              onClick={(ev) => {
                ev.stopPropagation();
                onDeleteEntry(e.id);
              }}
            />
          ),
      },
    ],
    [dateTimeFmt, labels, onDeleteEntry, onSelectItem, sourceLabels],
  );

  return (
    <Card className={styles.section}>
      <div className={styles.filterToolbar}>
        <div className={styles.filterLeft}>
          <h2 className={styles.sectionTitle}>
            {labels.title} ({filtered.length})
          </h2>
          {dayFilterKey && (
            <Button variant="secondary" size="sm" icon="close" onClick={onClearDayFilter}>
              {dayFilterKey} · {labels.clearDayFilter}
            </Button>
          )}
        </div>

        <div className={styles.filterControls}>
          <input
            type="search"
            className={styles.searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={labels.searchPlaceholder}
            aria-label={labels.searchPlaceholder}
          />
          <select
            className={styles.selectInput}
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | PracticeSourceKind)}
            aria-label={labels.colSource}
          >
            <option value="all">{labels.allSources}</option>
            <option value="workout">{sourceLabels.workout}</option>
            <option value="exercise">{sourceLabels.exercise}</option>
            <option value="tab">{sourceLabels.tab}</option>
            <option value="song">{sourceLabels.song}</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className={styles.sectionSub}>{labels.empty}</p>
      ) : (
        <SortableStatsTable
          caption={labels.title}
          rows={filtered.slice(0, 200)}
          getRowKey={(e) => e.id}
          columns={columns}
          defaultSortId="date"
          defaultSortDir="descending"
          locale={locale}
          onRowClick={(e) => onSelectItem(e.itemId)}
        />
      )}
    </Card>
  );
}
