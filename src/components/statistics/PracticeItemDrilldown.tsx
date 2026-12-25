import { useEffect, useMemo, useRef } from 'react';
import { buildSpeedAccuracyFrontier } from '../../domain/exerciseAnalytics';
import {
  buildRhythmProgressionSummary,
  buildWeakSpotHotspots,
} from '../../domain/exerciseDiagnostics';
import { computeActivePlayPct, extractEntryStrayHits } from '../../domain/rhythmMetrics';
import { formatLoggedDuration } from '../../domain/routineStats';
import type { PracticeActivityEntry } from '../../domain/practiceActivity';
import type { PracticeItemSummary } from '../../domain/statisticsAnalytics';
import { Badge, Button, Card } from '../ui/Primitives';
import { DrilldownTrendChart, type DrilldownTrendLabels } from './DrilldownTrendChart';
import {
  RhythmProgressionCard,
  type RhythmProgressionLabels,
} from './RhythmProgressionCard';
import { SpeedAccuracyChart, type SpeedAccuracyLabels } from './SpeedAccuracyChart';
import { SortableStatsTable, type SortableColumn } from './SortableStatsTable';
import styles from './PracticeItemDrilldown.module.css';

interface PracticeItemDrilldownProps {
  readonly summary: PracticeItemSummary;
  readonly locale: string;
  readonly sourceLabel: string;
  readonly categoryLabel: string;
  readonly labels: {
    readonly back: string;
    readonly practiceNow: string;
    readonly totalTime: string;
    readonly runs: string;
    readonly bestBpm: string;
    readonly maxSpeed: string;
    readonly avgAccuracy: string;
    readonly bestStreak: string;
    readonly avgTiming: string;
    readonly timingSpread: string;
    readonly tightHits: string;
    readonly avgPitch: string;
    readonly legatoPurity: string;
    readonly bestCoverage: string;
    readonly peakNps: string;
    readonly hotspotsTitle: string;
    readonly missesUnit: string;
    readonly trendTitle: string;
    readonly runHistory: string;
    readonly colDate: string;
    readonly colDuration: string;
    readonly colTempo: string;
    readonly colAccuracy: string;
    readonly colDetails: string;
    readonly colActions: string;
    readonly deleteEntry: string;
    readonly tagGuitarIn: string;
    readonly tagLoop: string;
    readonly tagRamp: string;
    readonly perRun: string;
    readonly cycles: string;
    readonly goal: string;
    readonly latest: string;
    readonly best: string;
    readonly trendMetrics: DrilldownTrendLabels;
    readonly speedAccuracyLabels: SpeedAccuracyLabels;
    readonly rhythmProgression?: RhythmProgressionLabels;
    readonly tightShort?: string;
    readonly streakShort?: string;
    readonly activeShort?: string;
    readonly straysShort?: (count: number) => string;
  };
  readonly onBack: () => void;
  readonly onPracticeNow?: () => void;
  readonly onDeleteEntry?: (entryId: string) => void;
}

export function PracticeItemDrilldown({
  summary,
  locale,
  sourceLabel,
  categoryLabel,
  labels,
  onBack,
  onPracticeNow,
  onDeleteEntry,
}: PracticeItemDrilldownProps) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [summary.itemId]);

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

  const newestFirstEntries = useMemo(
    () => [...summary.entries].reverse(),
    [summary.entries],
  );
  const itemFrontier = useMemo(
    () => buildSpeedAccuracyFrontier(summary.entries),
    [summary.entries],
  );
  const itemHotspots = useMemo(
    () => buildWeakSpotHotspots(summary.entries, 6),
    [summary.entries],
  );
  const rhythmProgression = useMemo(
    () => buildRhythmProgressionSummary(summary.entries),
    [summary.entries],
  );

  const columns = useMemo<SortableColumn<PracticeActivityEntry>[]>(() => {
    const hasVariants = summary.source === 'exercise'
      && summary.entries.some((entry) => entry.subtitle && entry.subtitle !== summary.subtitle);
    const cols: SortableColumn<PracticeActivityEntry>[] = [
      {
        id: 'date',
        label: labels.colDate,
        sortType: 'number',
        sortValue: (e) => Date.parse(e.endedAtIso),
        mono: true,
        renderCell: (e) => dateTimeFmt.format(new Date(e.endedAtIso)),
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
        id: 'tempo',
        label: labels.colTempo,
        sortType: 'number',
        sortValue: (e) => e.metrics.peakBpm ?? e.metrics.bpm ?? e.metrics.speedPct ?? 0,
        mono: true,
        renderCell: (e) => {
          const parts: string[] = [];
          if (e.metrics.bpm && e.metrics.peakBpm && e.metrics.peakBpm > e.metrics.bpm) {
            parts.push(`${e.metrics.bpm}→${e.metrics.peakBpm} BPM`);
          } else if (e.metrics.peakBpm ?? e.metrics.bpm) {
            parts.push(`${e.metrics.peakBpm ?? e.metrics.bpm} BPM`);
          }
          if (e.metrics.speedPct) parts.push(`${e.metrics.speedPct}%`);
          if (e.metrics.peakNotesPerSec) parts.push(`${e.metrics.peakNotesPerSec} n/s`);
          return parts.length > 0 ? parts.join(' · ') : '—';
        },
      },
      {
        id: 'accuracy',
        label: labels.colAccuracy,
        sortType: 'number',
        sortValue: (e) => e.metrics.accuracyPct ?? -1,
        mono: true,
        renderCell: (e) => {
          if (e.metrics.accuracyPct === undefined) return '—';
          const tone =
            e.metrics.accuracyPct >= 85
              ? 'success'
              : e.metrics.accuracyPct >= 65
                ? 'accent'
                : 'neutral';
          return <Badge tone={tone}>{Math.round(e.metrics.accuracyPct)}%</Badge>;
        },
      },
      {
        id: 'details',
        label: labels.colDetails,
        renderCell: (e) => {
          const activePlayPct = computeActivePlayPct(e);
          const strayHits = extractEntryStrayHits(e);
          return (
            <div className={styles.tagsWrap}>
              {e.metrics.usedGuitarInput && <Badge tone="info">{labels.tagGuitarIn}</Badge>}
              {e.metrics.usedLoop && <Badge tone="neutral">{labels.tagLoop}</Badge>}
              {e.metrics.usedSpeedRamp && <Badge tone="accent">{labels.tagRamp}</Badge>}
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
                  {Math.round(e.metrics.tightHitPct)}% {labels.tightShort ?? labels.tightHits}
                </Badge>
              )}
              {strayHits > 0 && labels.straysShort && (
                <Badge tone="neutral">{labels.straysShort(strayHits)}</Badge>
              )}
              {activePlayPct !== null && labels.activeShort && (
                <Badge tone="neutral">
                  {activePlayPct}% {labels.activeShort}
                </Badge>
              )}
              {e.metrics.bestStreak !== undefined && e.metrics.bestStreak >= 3 && (
                <Badge tone="neutral">
                  {e.metrics.bestStreak} {labels.streakShort ?? labels.bestStreak}
                </Badge>
              )}
              {e.metrics.avgPitchErrorCents !== undefined && (
                <Badge tone="neutral">±{e.metrics.avgPitchErrorCents.toFixed(1)}¢</Badge>
              )}
              {e.metrics.completedCycles !== undefined && e.metrics.completedCycles > 0 && (
                <Badge tone="neutral">{e.metrics.completedCycles}×</Badge>
              )}
              {e.metrics.coverageCompleted !== undefined && (e.metrics.coverageTotal ?? 0) > 0 && (
                <Badge tone="neutral">
                  {labels.bestCoverage} {e.metrics.coverageCompleted}/{e.metrics.coverageTotal}
                </Badge>
              )}
              {hasVariants && e.subtitle && !e.metrics.detail?.includes(e.subtitle) && (
                <span className={styles.detailText}>{e.subtitle}</span>
              )}
              {e.metrics.detail && <span className={styles.detailText}>{e.metrics.detail}</span>}
            </div>
          );
        },
      },
    ];

    if (onDeleteEntry) {
      cols.push({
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
      });
    }
    return cols;
  }, [dateTimeFmt, labels, onDeleteEntry, summary]);

  return (
    <Card className={styles.panel}>
      <div className={styles.topBar}>
        <div className={styles.titleBlock}>
          <div className={styles.badges}>
            <Badge tone="accent">{sourceLabel}</Badge>
            <Badge tone="neutral">{categoryLabel}</Badge>
          </div>
          <h2 ref={headingRef} tabIndex={-1} className={styles.title}>{summary.title}</h2>
          {summary.subtitle && <p className={styles.subtitle}>{summary.subtitle}</p>}
        </div>

        <div className={styles.actions}>
          <Button variant="ghost" size="sm" icon="arrow_back" onClick={onBack}>
            {labels.back}
          </Button>
          {onPracticeNow && (
            <Button variant="primary" size="sm" icon="play_arrow" onClick={onPracticeNow}>
              {labels.practiceNow}
            </Button>
          )}
        </div>
      </div>

      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>{labels.totalTime}</span>
          <span className={`${styles.kpiValue} mono-tabular`}>
            {formatLoggedDuration(summary.totalDurationSec)}
          </span>
          <span className={`${styles.kpiSub} mono-tabular`}>
            ~{formatLoggedDuration(summary.avgDurationSec)} {labels.perRun}
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>{labels.runs}</span>
          <span className={`${styles.kpiValue} mono-tabular`}>{summary.runCount}</span>
          {summary.totalCycles > 0 && (
            <span className={`${styles.kpiSub} mono-tabular`}>
              {summary.totalCycles} {labels.cycles}
            </span>
          )}
        </div>

        {summary.bestBpm !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.bestBpm}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>{summary.bestBpm} BPM</span>
            {summary.targetBpm !== null && (
              <span className={`${styles.kpiSub} mono-tabular`}>
                {labels.goal} {summary.targetBpm} BPM
              </span>
            )}
          </div>
        )}

        {summary.maxSpeedPct !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.maxSpeed}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>{summary.maxSpeedPct}%</span>
            {summary.latestSpeedPct !== null && (
              <span className={`${styles.kpiSub} mono-tabular`}>
                {labels.latest} {summary.latestSpeedPct}%
              </span>
            )}
          </div>
        )}

        {summary.avgAccuracyPct !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.avgAccuracy}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>{Math.round(summary.avgAccuracyPct)}%</span>
            {summary.bestAccuracyPct !== null && (
              <span className={`${styles.kpiSub} mono-tabular`}>
                {labels.best} {Math.round(summary.bestAccuracyPct)}%
              </span>
            )}
          </div>
        )}

        {summary.bestStreak !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.bestStreak}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>{summary.bestStreak}</span>
          </div>
        )}

        {summary.avgTimingOffsetMs !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.avgTiming}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>
              {summary.avgTimingOffsetMs >= 0 ? '+' : ''}
              {summary.avgTimingOffsetMs.toFixed(1)} ms
            </span>
            {summary.avgTimingStdDevMs !== null && (
              <span className={`${styles.kpiSub} mono-tabular`}>
                {labels.timingSpread} ±{summary.avgTimingStdDevMs.toFixed(1)} ms
              </span>
            )}
          </div>
        )}

        {summary.avgTightHitPct !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.tightHits}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>
              {Math.round(summary.avgTightHitPct)}%
            </span>
          </div>
        )}

        {summary.avgPitchErrorCents !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.avgPitch}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>
              ±{summary.avgPitchErrorCents.toFixed(1)}¢
            </span>
            {summary.avgSignedPitchErrorCents !== null && (
              <span className={`${styles.kpiSub} mono-tabular`}>
                {summary.avgSignedPitchErrorCents >= 0 ? '+' : ''}
                {summary.avgSignedPitchErrorCents.toFixed(1)}¢
              </span>
            )}
          </div>
        )}

        {summary.avgLegatoPurityPct !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.legatoPurity}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>
              {Math.round(summary.avgLegatoPurityPct)}%
            </span>
          </div>
        )}

        {summary.peakNotesPerSec !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.peakNps}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>
              {summary.peakNotesPerSec.toFixed(1)} n/s
            </span>
          </div>
        )}

        {summary.bestCoveragePct !== null && (
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>{labels.bestCoverage}</span>
            <span className={`${styles.kpiValue} mono-tabular`}>{summary.bestCoveragePct}%</span>
          </div>
        )}
      </div>

      {itemHotspots.length > 0 && (
        <div className={styles.hotspotSection}>
          <h3 className={styles.subHeading}>{labels.hotspotsTitle}</h3>
          <div className={styles.hotspotChips}>
            {itemHotspots.map((spot) => (
              <span key={spot.target} className={`${styles.hotspotChip} mono-tabular`}>
                <span>{spot.target}</span>
                <span className={styles.hotspotChipCount}>
                  {spot.count} {labels.missesUnit}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {rhythmProgression && labels.rhythmProgression && (
        <RhythmProgressionCard
          progression={rhythmProgression}
          labels={labels.rhythmProgression}
        />
      )}

      <div>
        <h3 className={styles.subHeading}>{labels.trendTitle}</h3>
        <DrilldownTrendChart entries={summary.entries} locale={locale} labels={labels.trendMetrics} />
      </div>

      {itemFrontier.points.length >= 2 && (
        <SpeedAccuracyChart
          frontier={itemFrontier}
          locale={locale}
          labels={labels.speedAccuracyLabels}
          embedded
        />
      )}

      <div>
        <h3 className={styles.subHeading}>
          {labels.runHistory} ({newestFirstEntries.length})
        </h3>
        <SortableStatsTable
          caption={`${summary.title} ${labels.runHistory}`}
          rows={newestFirstEntries}
          getRowKey={(e) => e.id}
          columns={columns}
          defaultSortId="date"
          defaultSortDir="descending"
          locale={locale}
        />
      </div>
    </Card>
  );
}
