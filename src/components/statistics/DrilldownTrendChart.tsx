import { useMemo, useState } from 'react';
import {
  buildBeatSuccessBpmSeries,
  formatBeatSuccessPointSummary,
} from '../../domain/beatSuccessTrend';
import type { PracticeActivityEntry } from '../../domain/practiceActivity';
import { useI18n } from '../../i18n/useI18n';
import { BeatSuccessBpmChart } from './BeatSuccessBpmChart';
import styles from './DrilldownTrendChart.module.css';

export interface DrilldownTrendLabels {
  readonly beatSuccessBpm: string;
  readonly onGrid: string;
  readonly tightShort: string;
  readonly accuracy: string;
  readonly bpm: string;
  readonly speed: string;
  readonly timing: string;
  readonly timingSpread: string;
  readonly tightHits: string;
  readonly pitch: string;
  readonly legatoPurity: string;
  readonly nps: string;
  readonly coverage: string;
  readonly duration: string;
  readonly minUnit: string;
}

type SingleMetricId = keyof Omit<
  DrilldownTrendLabels,
  'minUnit' | 'beatSuccessBpm' | 'onGrid' | 'tightShort'
>;
type TrendMetricId = 'beatSuccessBpm' | SingleMetricId;

interface TrendMetricDef {
  readonly id: SingleMetricId;
  readonly unit: string;
  readonly read: (e: PracticeActivityEntry) => number | null;
  readonly referenceValue?: (entries: readonly PracticeActivityEntry[]) => number | null;
  readonly formatValue: (v: number, labels: DrilldownTrendLabels) => string;
}

const METRIC_DEFS: readonly TrendMetricDef[] = [
  {
    id: 'accuracy',
    unit: '%',
    read: (e) => e.metrics.accuracyPct ?? null,
    referenceValue: () => 90,
    formatValue: (v) => `${Math.round(v)}%`,
  },
  {
    id: 'bpm',
    unit: 'BPM',
    read: (e) => e.metrics.peakBpm ?? e.metrics.bpm ?? null,
    referenceValue: (entries) => {
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if (entries[i]!.metrics.targetBpm) return entries[i]!.metrics.targetBpm!;
      }
      return null;
    },
    formatValue: (v) => `${Math.round(v)} BPM`,
  },
  {
    id: 'speed',
    unit: '%',
    read: (e) => e.metrics.speedPct ?? null,
    referenceValue: () => 100,
    formatValue: (v) => `${Math.round(v)}%`,
  },
  {
    id: 'timing',
    unit: 'ms',
    read: (e) => e.metrics.avgTimingOffsetMs ?? null,
    referenceValue: () => 0,
    formatValue: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)} ms`,
  },
  {
    id: 'timingSpread',
    unit: 'ms',
    read: (e) => e.metrics.timingStdDevMs ?? null,
    referenceValue: () => 15,
    formatValue: (v) => `±${v.toFixed(1)} ms`,
  },
  {
    id: 'tightHits',
    unit: '%',
    read: (e) => e.metrics.tightHitPct ?? null,
    referenceValue: () => 80,
    formatValue: (v) => `${Math.round(v)}%`,
  },
  {
    id: 'pitch',
    unit: '¢',
    read: (e) => e.metrics.avgPitchErrorCents ?? null,
    referenceValue: () => 10,
    formatValue: (v) => `±${v.toFixed(1)}¢`,
  },
  {
    id: 'legatoPurity',
    unit: '%',
    read: (e) => e.metrics.legatoPurityPct ?? null,
    referenceValue: () => 90,
    formatValue: (v) => `${Math.round(v)}%`,
  },
  {
    id: 'nps',
    unit: 'n/s',
    read: (e) => e.metrics.peakNotesPerSec ?? null,
    formatValue: (v) => `${v.toFixed(1)} n/s`,
  },
  {
    id: 'coverage',
    unit: '%',
    read: (e) =>
      e.metrics.coverageCompleted !== undefined && (e.metrics.coverageTotal ?? 0) > 0
        ? Math.min(100, Math.round((e.metrics.coverageCompleted / e.metrics.coverageTotal!) * 100))
        : null,
    referenceValue: () => 100,
    formatValue: (v) => `${Math.round(v)}%`,
  },
  {
    id: 'duration',
    unit: 'min',
    read: (e) => Math.round((e.durationSec / 60) * 10) / 10,
    formatValue: (v, l) => `${v.toFixed(1)} ${l.minUnit}`,
  },
];

interface DrilldownTrendChartProps {
  readonly entries: readonly PracticeActivityEntry[];
  readonly locale: string;
  readonly labels: DrilldownTrendLabels;
}

const CHART_W = 580;
const CHART_H = 190;
const PAD_LEFT = 46;
const PAD_RIGHT = 14;
const PAD_TOP = 16;
const PAD_BOTTOM = 26;
const PLOT_W = CHART_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_H - PAD_TOP - PAD_BOTTOM;

function computeSingleDomain(
  metricId: SingleMetricId,
  rawValues: readonly number[],
): { minVal: number; maxVal: number } {
  let minVal = Math.min(...rawValues);
  let maxVal = Math.max(...rawValues);
  if (
    metricId === 'accuracy' ||
    metricId === 'tightHits' ||
    metricId === 'legatoPurity' ||
    metricId === 'coverage'
  ) {
    return { minVal: Math.min(minVal, 40), maxVal: 100 };
  }
  if (minVal === maxVal) {
    return { minVal: Math.max(0, minVal - 10), maxVal: maxVal + 10 };
  }
  const pad = (maxVal - minVal) * 0.12;
  minVal = metricId === 'timing' ? minVal - pad : Math.max(0, minVal - pad);
  maxVal = maxVal + pad;
  return { minVal, maxVal };
}

export function DrilldownTrendChart({ entries, locale, labels }: DrilldownTrendChartProps) {
  const { t } = useI18n();
  const beatSeries = useMemo(() => buildBeatSuccessBpmSeries(entries), [entries]);

  const availablePills = useMemo<readonly TrendMetricId[]>(() => {
    const singleIds = METRIC_DEFS.filter((def) =>
      def.id === 'duration' ? entries.length > 0 : entries.some((e) => def.read(e) !== null),
    ).map((def) => def.id);
    return beatSeries.points.length > 0 ? ['beatSuccessBpm', ...singleIds] : singleIds;
  }, [beatSeries.points.length, entries]);

  const [selectedMetricId, setSelectedMetricId] = useState<TrendMetricId | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const activeMetricId =
    selectedMetricId && availablePills.includes(selectedMetricId)
      ? selectedMetricId
      : availablePills[0] ?? null;

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }),
    [locale],
  );

  const beatDateLabels = useMemo(
    () => beatSeries.points.map((pt) => dateFmt.format(new Date(pt.iso))),
    [beatSeries.points, dateFmt],
  );

  const singleMetric = useMemo(
    () => METRIC_DEFS.find((m) => m.id === activeMetricId) ?? null,
    [activeMetricId],
  );

  const singlePoints = useMemo(() => {
    if (!singleMetric) return [];
    const list: Array<{ label: string; value: number; iso: string }> = [];
    for (const e of entries) {
      const val = singleMetric.read(e);
      if (val === null) continue;
      list.push({
        label: dateFmt.format(new Date(e.endedAtIso)),
        value: val,
        iso: e.endedAtIso,
      });
    }
    return list;
  }, [singleMetric, entries, dateFmt]);

  if (!activeMetricId) return null;

  const isDualMode = activeMetricId === 'beatSuccessBpm';
  if (isDualMode && beatSeries.points.length === 0) return null;
  if (!isDualMode && (!singleMetric || singlePoints.length === 0)) return null;

  const pillRow = (
    <div className={styles.pills} role="group" aria-label={t('stats.trendMetricAria')}>
      {availablePills.map((id) => (
        <button
          key={id}
          type="button"
          className={`${styles.pill} ${id === activeMetricId ? styles.pillActive : ''}`}
          aria-pressed={id === activeMetricId}
          onClick={() => {
            setSelectedMetricId(id);
            setHoveredIdx(null);
          }}
        >
          {labels[id]}
        </button>
      ))}
    </div>
  );

  if (isDualMode) {
    const dualIdx =
      hoveredIdx !== null && hoveredIdx < beatSeries.points.length
        ? hoveredIdx
        : beatSeries.points.length - 1;
    const activeBeatPt = beatSeries.points[dualIdx]!;
    const activeBeatDate = beatDateLabels[dualIdx] ?? '';
    return (
      <div className={styles.wrap}>
        <div className={styles.header}>
          {pillRow}
          <div className={`${styles.readout} mono-tabular`} aria-live="polite">
            <span className={styles.readoutVal}>
              {formatBeatSuccessPointSummary(
                activeBeatPt,
                activeBeatDate,
                labels.onGrid,
                labels.tightShort,
              )}
            </span>
          </div>
        </div>

        <BeatSuccessBpmChart
          series={beatSeries}
          dateLabels={beatDateLabels}
          activeIndex={dualIdx}
          ariaLabel={labels.beatSuccessBpm}
          onGridLabel={labels.onGrid}
          bpmLabel={labels.bpm}
          tightShortLabel={labels.tightShort}
          onSelectIndex={setHoveredIdx}
        />
      </div>
    );
  }

  const activeMetric = singleMetric!;
  const refVal = activeMetric.referenceValue?.(entries) ?? null;
  const rawValues = singlePoints.map((p) => p.value);
  if (refVal !== null) rawValues.push(refVal);
  const { minVal, maxVal } = computeSingleDomain(activeMetric.id, rawValues);

  const toX = (idx: number) =>
    singlePoints.length === 1
      ? PAD_LEFT + PLOT_W / 2
      : PAD_LEFT + (idx / (singlePoints.length - 1)) * PLOT_W;
  const toY = (val: number) =>
    PAD_TOP + PLOT_H - ((val - minVal) / Math.max(0.0001, maxVal - minVal)) * PLOT_H;

  const coords = singlePoints.map((p, idx) => ({ ...p, x: toX(idx), y: toY(p.value) }));
  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaD =
    coords.length > 1
      ? `${lineD} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(PAD_TOP + PLOT_H).toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${(PAD_TOP + PLOT_H).toFixed(1)} Z`
      : '';
  const activePoint =
    hoveredIdx !== null ? coords[hoveredIdx] ?? coords[coords.length - 1]! : coords[coords.length - 1]!;
  const refY = refVal !== null ? toY(refVal) : null;

  return (
    <div className={styles.wrap}>
      <div className={styles.header}>
        {pillRow}
        <div className={`${styles.readout} mono-tabular`} aria-live="polite">
          {activePoint.label} ·{' '}
          <span className={styles.readoutVal}>
            {activeMetric.formatValue(activePoint.value, labels)}
          </span>
        </div>
      </div>

      <svg
        className={styles.svg}
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        role="group"
        aria-label={labels[activeMetric.id]}
      >
        {[0, 0.5, 1].map((ratio) => {
          const val = minVal + (maxVal - minVal) * ratio;
          const y = PAD_TOP + PLOT_H * (1 - ratio);
          return (
            <g key={ratio}>
              <line x1={PAD_LEFT} x2={CHART_W - PAD_RIGHT} y1={y} y2={y} className={styles.gridLine} />
              <text x={PAD_LEFT - 6} y={y + 3} textAnchor="end" className={styles.axisText}>
                {Math.round(val)}
              </text>
            </g>
          );
        })}

        {refY !== null && refY >= PAD_TOP && refY <= PAD_TOP + PLOT_H && (
          <line x1={PAD_LEFT} x2={CHART_W - PAD_RIGHT} y1={refY} y2={refY} className={styles.refLine} />
        )}

        {areaD && <path d={areaD} className={styles.areaPath} />}
        {coords.length > 1 && <path d={lineD} className={styles.linePath} />}

        {coords.map((pt, idx) => {
          const isActive = pt === activePoint;
          const showLabel =
            idx === 0 || idx === coords.length - 1 || idx === Math.floor(coords.length / 2);
          return (
            <g key={`${pt.iso}-${idx}`}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isActive ? 5 : 3.5}
                className={isActive ? styles.dotActive : styles.dot}
                role="img"
                tabIndex={0}
                aria-label={`${pt.label}: ${activeMetric.formatValue(pt.value, labels)}`}
                onMouseEnter={() => setHoveredIdx(idx)}
                onFocus={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx(idx)}
              />
              {showLabel && (
                <text x={pt.x} y={CHART_H - 6} textAnchor="middle" className={styles.axisText}>
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
