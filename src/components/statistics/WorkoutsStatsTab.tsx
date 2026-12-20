import { useMemo } from 'react';
import { formatLoggedDuration, type RoutinePlayStats } from '../../domain/routineStats';
import type { UnifiedBpmRecord } from '../../domain/statisticsAnalytics';
import { BpmSparkline } from '../ui/BpmSparkline';
import { Badge, Button, Card } from '../ui/Primitives';
import { SortableStatsTable, type SortableColumn } from './SortableStatsTable';
import styles from '../../pages/StatisticsPage.module.css';

interface WorkoutsStatsTabProps {
  readonly routineStats: readonly RoutinePlayStats[];
  readonly bpmRecords: readonly UnifiedBpmRecord[];
  readonly customIds: ReadonlySet<string>;
  readonly activeTodayWorkoutId?: string;
  readonly locale: string;
  readonly labels: {
    readonly routineHistoryTitle: string;
    readonly routineHistorySub: string;
    readonly noRoutines: string;
    readonly openBuilder: string;
    readonly colRoutine: string;
    readonly colDuration: string;
    readonly colTimesPlayed: string;
    readonly colTotalLogged: string;
    readonly colLastPlayed: string;
    readonly colActions: string;
    readonly activeToday: string;
    readonly archived: string;
    readonly min: string;
    readonly exercise: string;
    readonly exercises: string;
    readonly playSingular: string;
    readonly playPlural: string;
    readonly never: string;
    readonly useToday: string;
    readonly edit: string;
    readonly run: string;
    readonly bpmHistoryTitle: string;
    readonly noBpmLogs: string;
    readonly pb: string;
    readonly latest: string;
    readonly goal: string;
    readonly tightShort?: string;
    readonly drillIn?: string;
  };
  readonly onSetActiveToday: (workoutId: string) => void;
  readonly onEditWorkout: (workoutId: string) => void;
  readonly onRunWorkout: (workoutId: string) => void;
  readonly onInspectWorkout: (workoutId: string) => void;
  readonly onInspectItem?: (itemId: string) => void;
  readonly onOpenBuilder: () => void;
}

export function WorkoutsStatsTab({
  routineStats,
  bpmRecords,
  customIds,
  activeTodayWorkoutId,
  locale,
  labels,
  onSetActiveToday,
  onEditWorkout,
  onRunWorkout,
  onInspectWorkout,
  onInspectItem,
  onOpenBuilder,
}: WorkoutsStatsTabProps) {
  const columns = useMemo<SortableColumn<RoutinePlayStats>[]>(
    () => [
      {
        id: 'name',
        label: labels.colRoutine,
        sortType: 'text',
        sortValue: (row) => row.workoutName,
        renderCell: (row) => (
          <div className={styles.routineNameCell}>
            <button
              type="button"
              className={styles.rowTitleBtn}
              onClick={(e) => {
                e.stopPropagation();
                onInspectWorkout(row.workoutId);
              }}
            >
              {row.workoutName}
            </button>
            {activeTodayWorkoutId === row.workoutId && (
              <Badge tone="success">{labels.activeToday}</Badge>
            )}
            {row.source === 'voice' && <Badge tone="info">Gemini</Badge>}
            {row.source === 'archived' && <Badge tone="neutral">{labels.archived}</Badge>}
          </div>
        ),
      },
      {
        id: 'duration',
        label: labels.colDuration,
        sortType: 'number',
        sortValue: (row) => row.exactDurationMin,
        mono: true,
        renderCell: (row) =>
          `${row.exactDurationMin} ${labels.min} (${row.blockCount} ${row.blockCount === 1 ? labels.exercise : labels.exercises})`,
      },
      {
        id: 'plays',
        label: labels.colTimesPlayed,
        sortType: 'number',
        sortValue: (row) => row.playCount,
        mono: true,
        renderCell: (row) =>
          `${row.playCount} ${row.playCount === 1 ? labels.playSingular : labels.playPlural}`,
      },
      {
        id: 'logged',
        label: labels.colTotalLogged,
        sortType: 'number',
        sortValue: (row) => row.totalLoggedSec,
        mono: true,
        renderCell: (row) =>
          row.totalLoggedSec > 0 ? formatLoggedDuration(row.totalLoggedSec) : '—',
      },
      {
        id: 'lastPlayed',
        label: labels.colLastPlayed,
        sortType: 'number',
        sortValue: (row) => (row.lastPlayedIso ? Date.parse(row.lastPlayedIso) : 0),
        mono: true,
        renderCell: (row) =>
          row.lastPlayedIso ? new Date(row.lastPlayedIso).toLocaleDateString(locale) : labels.never,
      },
      {
        id: 'actions',
        label: labels.colActions,
        align: 'end',
        renderCell: (row) =>
          customIds.has(row.workoutId) ? (
            <div className={styles.actionsCell} onClick={(e) => e.stopPropagation()}>
              {activeTodayWorkoutId !== row.workoutId && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onSetActiveToday(row.workoutId)}
                >
                  {labels.useToday}
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onEditWorkout(row.workoutId)}
              >
                {labels.edit}
              </Button>
              <Button
                variant="primary"
                size="sm"
                icon="play_arrow"
                onClick={() => onRunWorkout(row.workoutId)}
              >
                {labels.run}
              </Button>
            </div>
          ) : null,
      },
    ],
    [activeTodayWorkoutId, customIds, labels, locale, onEditWorkout, onInspectWorkout, onRunWorkout, onSetActiveToday],
  );

  return (
    <div className={styles.tabStack}>
      <Card className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>{labels.routineHistoryTitle}</h2>
          <p className={styles.sectionSub}>{labels.routineHistorySub}</p>
        </div>

        {routineStats.length === 0 ? (
          <>
            <p className={styles.sectionSub}>{labels.noRoutines}</p>
            <div className={styles.emptyActions}>
              <Button variant="secondary" icon="tune" onClick={onOpenBuilder}>
                {labels.openBuilder}
              </Button>
            </div>
          </>
        ) : (
          <SortableStatsTable
            caption={labels.routineHistoryTitle}
            rows={routineStats}
            getRowKey={(r) => r.workoutId}
            columns={columns}
            defaultSortId="lastPlayed"
            defaultSortDir="descending"
            locale={locale}
            onRowClick={(r) => onInspectWorkout(r.workoutId)}
          />
        )}
      </Card>

      <Card className={styles.section}>
        <h2 className={styles.sectionTitle}>{labels.bpmHistoryTitle}</h2>
        {bpmRecords.length === 0 ? (
          <p className={styles.sectionSub}>{labels.noBpmLogs}</p>
        ) : (
          <ul className={styles.list}>
            {bpmRecords.map((rec) => {
              const canInspect = Boolean(rec.itemId && onInspectItem);
              return (
                <li key={rec.exerciseId} className={styles.listRow}>
                  <div>
                    {canInspect ? (
                      <button
                        type="button"
                        className={styles.rowTitleBtn}
                        onClick={() => onInspectItem!(rec.itemId!)}
                      >
                        {rec.title}
                      </button>
                    ) : (
                      <div className={styles.rowTitle}>{rec.title}</div>
                    )}
                    <div className={`${styles.rowMeta} mono-tabular`}>
                      {labels.pb} {rec.bestBpm} BPM · {labels.latest} {rec.latestBpm} BPM · {rec.logCount}×
                      {rec.targetBpm ? ` · ${labels.goal} ${rec.targetBpm} BPM` : ''}
                      {rec.avgAccuracyPct != null ? ` · ${Math.round(rec.avgAccuracyPct)}%` : ''}
                      {rec.avgTightHitPct != null
                        ? ` · ${Math.round(rec.avgTightHitPct)}% ${labels.tightShort ?? 'tight'}`
                        : ''}
                      {rec.avgTimingStdDevMs != null ? ` · ±${rec.avgTimingStdDevMs.toFixed(0)}ms` : ''}
                    </div>
                  </div>
                  <div className={styles.actionsCell}>
                    <BpmSparkline entries={rec.history} targetBpm={rec.targetBpm} />
                    {canInspect && labels.drillIn && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onInspectItem!(rec.itemId!)}
                      >
                        {labels.drillIn}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
