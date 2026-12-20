import {
  formatBeatSuccessPointSummary,
  type BeatSuccessBpmSeries,
} from '../../domain/beatSuccessTrend';
import styles from './DrilldownTrendChart.module.css';

interface BeatSuccessBpmChartProps {
  readonly series: BeatSuccessBpmSeries;
  readonly dateLabels: readonly string[];
  readonly activeIndex: number;
  readonly ariaLabel: string;
  readonly onGridLabel: string;
  readonly bpmLabel: string;
  readonly tightShortLabel: string;
  readonly onSelectIndex: (idx: number) => void;
}

const CHART_W = 580;
const CHART_H = 205;
const PAD_LEFT = 44;
const PAD_RIGHT = 52;
const PAD_TOP = 18;
const PAD_BOTTOM = 28;
const PLOT_W = CHART_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_H - PAD_TOP - PAD_BOTTOM;
const CLEAN_TARGET_PCT = 85;

function buildPath(coords: ReadonlyArray<{ x: number; y: number }>): string {
  return coords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
}

function buildDiamondPoints(cx: number, cy: number, radius: number): string {
  return [
    `${cx.toFixed(1)},${(cy - radius).toFixed(1)}`,
    `${(cx + radius).toFixed(1)},${cy.toFixed(1)}`,
    `${cx.toFixed(1)},${(cy + radius).toFixed(1)}`,
    `${(cx - radius).toFixed(1)},${cy.toFixed(1)}`,
  ].join(' ');
}

export function BeatSuccessBpmChart({
  series,
  dateLabels,
  activeIndex,
  ariaLabel,
  onGridLabel,
  bpmLabel,
  tightShortLabel,
  onSelectIndex,
}: BeatSuccessBpmChartProps) {
  const { points, minBpm, maxBpm, minAccuracyPct, maxAccuracyPct } = series;
  if (points.length === 0) return null;

  const toX = (idx: number) =>
    points.length === 1 ? PAD_LEFT + PLOT_W / 2 : PAD_LEFT + (idx / (points.length - 1)) * PLOT_W;
  const toAccY = (acc: number) =>
    PAD_TOP +
    PLOT_H -
    ((acc - minAccuracyPct) / Math.max(1, maxAccuracyPct - minAccuracyPct)) * PLOT_H;
  const toBpmY = (bpm: number) =>
    PAD_TOP + PLOT_H - ((bpm - minBpm) / Math.max(1, maxBpm - minBpm)) * PLOT_H;

  const plotted = points.map((pt, idx) => ({
    pt,
    dateLabel: dateLabels[idx] ?? '',
    x: toX(idx),
    accY: toAccY(pt.accuracyPct),
    bpmY: toBpmY(pt.bpm),
  }));

  const accLineD = buildPath(plotted.map((p) => ({ x: p.x, y: p.accY })));
  const accAreaD =
    plotted.length > 1
      ? `${accLineD} L ${plotted[plotted.length - 1]!.x.toFixed(1)} ${(PAD_TOP + PLOT_H).toFixed(1)} L ${plotted[0]!.x.toFixed(1)} ${(PAD_TOP + PLOT_H).toFixed(1)} Z`
      : '';
  const bpmLineD = buildPath(plotted.map((p) => ({ x: p.x, y: p.bpmY })));
  const cleanGuideY = toAccY(CLEAN_TARGET_PCT);
  const clampedActiveIdx = Math.max(0, Math.min(plotted.length - 1, activeIndex));
  const activeItem = plotted[clampedActiveIdx]!;

  return (
    <div className={styles.dualWrap}>
      <div className={styles.dualLegend}>
        <span className={styles.legendItem}>
          <span className={styles.swatchSuccess} aria-hidden="true" />
          <span>{onGridLabel} (%)</span>
        </span>
        <span className={styles.legendItem}>
          <span className={styles.swatchBpm} aria-hidden="true" />
          <span>{bpmLabel}</span>
        </span>
        {series.netBpmChange !== null && series.netBpmChange !== 0 && (
          <span className={`${styles.netBpmPill} mono-tabular`}>
            {series.netBpmChange > 0 ? '+' : ''}
            {series.netBpmChange} {bpmLabel}
          </span>
        )}
      </div>

      <svg className={styles.svg} viewBox={`0 0 ${CHART_W} ${CHART_H}`} role="group" aria-label={ariaLabel}>
        {[0, 0.5, 1].map((ratio) => {
          const accTick = Math.round(minAccuracyPct + (maxAccuracyPct - minAccuracyPct) * ratio);
          const bpmTick = Math.round(minBpm + (maxBpm - minBpm) * ratio);
          const y = PAD_TOP + PLOT_H * (1 - ratio);
          return (
            <g key={ratio}>
              <line x1={PAD_LEFT} x2={CHART_W - PAD_RIGHT} y1={y} y2={y} className={styles.gridLine} />
              <text x={PAD_LEFT - 6} y={y + 3} textAnchor="end" className={styles.axisText}>
                {accTick}%
              </text>
              <text x={CHART_W - PAD_RIGHT + 6} y={y + 3} textAnchor="start" className={styles.axisText}>
                {bpmTick}
              </text>
            </g>
          );
        })}

        {cleanGuideY >= PAD_TOP && cleanGuideY <= PAD_TOP + PLOT_H && (
          <line
            x1={PAD_LEFT}
            x2={CHART_W - PAD_RIGHT}
            y1={cleanGuideY}
            y2={cleanGuideY}
            className={styles.refLine}
          />
        )}

        <line
          x1={activeItem.x}
          x2={activeItem.x}
          y1={PAD_TOP}
          y2={PAD_TOP + PLOT_H}
          className={styles.guideLine}
        />

        {accAreaD && <path d={accAreaD} className={styles.successAreaPath} />}
        {plotted.length > 1 && <path d={accLineD} className={styles.successLinePath} />}
        {plotted.length > 1 && <path d={bpmLineD} className={styles.bpmLinePath} />}

        <g aria-hidden="true">
          {plotted.map((item, idx) => {
            const colHalfW =
              plotted.length === 1
                ? PLOT_W / 2
                : Math.min(28, PLOT_W / (2 * (plotted.length - 1)));
            const hitLeft = Math.max(PAD_LEFT, item.x - colHalfW);
            const hitRight = Math.min(PAD_LEFT + PLOT_W, item.x + colHalfW);
            return (
              <rect
                key={`hit-${item.pt.id}-${idx}`}
                x={hitLeft}
                y={PAD_TOP}
                width={Math.max(0.5, hitRight - hitLeft)}
                height={PLOT_H}
                fill="transparent"
                className={styles.hitArea}
                onMouseEnter={() => onSelectIndex(idx)}
                onClick={() => onSelectIndex(idx)}
              />
            );
          })}
        </g>

        <g aria-hidden="true">
          {plotted.map((item, idx) => {
            const isActive = idx === clampedActiveIdx;
            return (
              <polygon
                key={`bpm-${item.pt.id}-${idx}`}
                points={buildDiamondPoints(item.x, item.bpmY, isActive ? 5.5 : 4)}
                className={isActive ? styles.bpmMarkerActive : styles.bpmMarker}
                onMouseEnter={() => onSelectIndex(idx)}
                onClick={() => onSelectIndex(idx)}
              />
            );
          })}
        </g>

        {plotted.map((item, idx) => {
          const isActive = idx === clampedActiveIdx;
          const summaryText = formatBeatSuccessPointSummary(
            item.pt,
            item.dateLabel,
            onGridLabel,
            tightShortLabel,
          );
          return (
            <circle
              key={`acc-${item.pt.id}-${idx}`}
              cx={item.x}
              cy={item.accY}
              r={isActive ? 5 : 3.5}
              className={isActive ? styles.successDotActive : styles.successDot}
              role="img"
              tabIndex={0}
              aria-label={summaryText}
              onMouseEnter={() => onSelectIndex(idx)}
              onFocus={() => onSelectIndex(idx)}
              onClick={() => onSelectIndex(idx)}
            />
          );
        })}

        {plotted.map((item, idx) => {
          const showLabel =
            idx === 0 || idx === plotted.length - 1 || idx === Math.floor(plotted.length / 2);
          if (!showLabel) return null;
          return (
            <text
              key={`lbl-${item.pt.id}-${idx}`}
              x={item.x}
              y={CHART_H - 6}
              textAnchor="middle"
              className={styles.axisText}
            >
              {item.dateLabel}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
