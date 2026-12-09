import { useMemo, useState } from 'react';
import type { SpeedAccuracyFrontier } from '../../domain/exerciseAnalytics';
import { Badge, Card } from '../ui/Primitives';
import styles from './SpeedAccuracyChart.module.css';

export interface SpeedAccuracyLabels {
  readonly title: string;
  readonly subtitle: string;
  readonly cleanCeiling: string;
  readonly breakdownBpm: string;
  readonly cleanZoneLabel: string;
  readonly emptyHint: string;
  readonly legendOlder: string;
  readonly legendRecent: string;
}

interface SpeedAccuracyChartProps {
  readonly frontier: SpeedAccuracyFrontier;
  readonly locale: string;
  readonly labels: SpeedAccuracyLabels;
  readonly embedded?: boolean;
  readonly onSelectItem?: (itemId: string) => void;
}

const CHART_W = 580;
const CHART_H = 215;
const PAD_LEFT = 44;
const PAD_RIGHT = 28;
const PAD_TOP = 18;
const PAD_BOTTOM = 30;
const PLOT_W = CHART_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_H - PAD_TOP - PAD_BOTTOM;

export function SpeedAccuracyChart({
  frontier,
  locale,
  labels,
  embedded = false,
  onSelectItem,
}: SpeedAccuracyChartProps) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }),
    [locale],
  );

  const { minX, maxX, coords, cleanCeilingX, breakdownX, cleanThresholdY } = useMemo(() => {
    const pts = frontier.points;
    const rawMin = pts.length > 0 ? frontier.minBpm : 60;
    const rawMax = pts.length > 0 ? frontier.maxBpm : 160;
    const span = Math.max(20, rawMax - rawMin);
    const pad = Math.round(span * 0.12);
    const lo = Math.max(0, rawMin - pad);
    const hi = Math.max(lo + 10, rawMax + pad);

    const toX = (bpm: number) => PAD_LEFT + ((bpm - lo) / Math.max(1, hi - lo)) * PLOT_W;
    const toY = (acc: number) => PAD_TOP + PLOT_H - (Math.max(0, Math.min(100, acc)) / 100) * PLOT_H;

    return {
      minX: lo,
      maxX: hi,
      coords: pts.map((p) => ({
        ...p,
        x: toX(p.bpm),
        y: toY(p.accuracyPct),
        dateLabel: dateFmt.format(new Date(p.dateIso)),
      })),
      cleanCeilingX: frontier.cleanCeilingBpm !== null ? toX(frontier.cleanCeilingBpm) : null,
      breakdownX: frontier.breakdownBpm !== null ? toX(frontier.breakdownBpm) : null,
      cleanThresholdY: toY(85),
    };
  }, [dateFmt, frontier]);

  const activePoint =
    activeIdx !== null
      ? coords[activeIdx] ?? coords[coords.length - 1] ?? null
      : coords[coords.length - 1] ?? null;

  const content = (
    <div className={styles.wrap}>
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>{labels.title}</h2>
          <p className={styles.subtitle}>{labels.subtitle}</p>
        </div>
        <div className={styles.kpis}>
          {frontier.cleanCeilingBpm !== null && (
            <Badge tone="success">
              {labels.cleanCeiling}: {frontier.cleanCeilingBpm} BPM
            </Badge>
          )}
          {frontier.breakdownBpm !== null && (
            <Badge tone="danger">
              {labels.breakdownBpm}: {frontier.breakdownBpm} BPM
            </Badge>
          )}
        </div>
      </div>

      {coords.length === 0 ? (
        <p className={styles.emptyHint}>{labels.emptyHint}</p>
      ) : (
        <>
          <div className={styles.metaBar}>
            <div className={styles.legend}>
              <span className={styles.legendItem}>
                <span className={styles.swatchClean} aria-hidden="true" />
                <span>{labels.cleanZoneLabel}</span>
              </span>
              <span className={styles.legendItem}>
                <span className={styles.dotOlder} aria-hidden="true" />
                <span>{labels.legendOlder}</span>
                <span aria-hidden="true">→</span>
                <span className={styles.dotRecent} aria-hidden="true" />
                <span>{labels.legendRecent}</span>
              </span>
            </div>

            {activePoint && (
              <div className={`${styles.readout} mono-tabular`} aria-live="polite">
                <strong>{activePoint.title}</strong> · {activePoint.dateLabel} · {activePoint.bpm} BPM ·{' '}
                {Math.round(activePoint.accuracyPct)}%
                {activePoint.timingOffsetMs !== undefined &&
                  ` · ${activePoint.timingOffsetMs >= 0 ? '+' : ''}${Math.round(activePoint.timingOffsetMs)}ms`}
              </div>
            )}
          </div>

          <figure className={styles.figure}>
            <svg
              className={styles.svg}
              viewBox={`0 0 ${CHART_W} ${CHART_H}`}
              role="group"
              aria-label={`${labels.title}: ${coords.length} runs plotted across ${frontier.minBpm} to ${frontier.maxBpm} BPM`}
            >
              {/* Clean mastery zone (>= 85% accuracy) */}
              <rect
                x={PAD_LEFT}
                y={PAD_TOP}
                width={PLOT_W}
                height={Math.max(0, cleanThresholdY - PAD_TOP)}
                className={styles.cleanZoneRect}
              />

              {/* Horizontal grid lines */}
              {[0, 25, 50, 75, 85, 100].map((pct) => {
                const y = PAD_TOP + PLOT_H - (pct / 100) * PLOT_H;
                const isCleanLine = pct === 85;
                return (
                  <g key={pct}>
                    <line
                      x1={PAD_LEFT}
                      x2={CHART_W - PAD_RIGHT}
                      y1={y}
                      y2={y}
                      className={isCleanLine ? styles.cleanThresholdLine : styles.gridLine}
                    />
                    {pct !== 85 && (
                      <text x={PAD_LEFT - 6} y={y + 3} textAnchor="end" className={styles.axisText}>
                        {pct}%
                      </text>
                    )}
                  </g>
                );
              })}

              {/* X-axis BPM ticks */}
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const bpm = Math.round(minX + (maxX - minX) * ratio);
                const x = PAD_LEFT + PLOT_W * ratio;
                return (
                  <text key={ratio} x={x} y={CHART_H - 8} textAnchor="middle" className={styles.axisText}>
                    {bpm} BPM
                  </text>
                );
              })}

              {/* Clean ceiling & breakdown vertical guides */}
              {cleanCeilingX !== null && (
                <line
                  x1={cleanCeilingX}
                  x2={cleanCeilingX}
                  y1={PAD_TOP}
                  y2={PAD_TOP + PLOT_H}
                  className={styles.ceilingLine}
                />
              )}
              {breakdownX !== null && (
                <line
                  x1={breakdownX}
                  x2={breakdownX}
                  y1={PAD_TOP}
                  y2={PAD_TOP + PLOT_H}
                  className={styles.breakdownLine}
                />
              )}

              {/* Scatter points */}
              {coords.map((pt, idx) => {
                const isActive = pt === activePoint;
                const isClean = pt.accuracyPct >= 85;
                const isBreakdown = pt.accuracyPct < 75;
                const toneClass = isClean
                  ? styles.ptClean
                  : isBreakdown
                    ? styles.ptBreakdown
                    : styles.ptMid;
                return (
                  <circle
                    key={pt.id}
                    cx={pt.x}
                    cy={pt.y}
                    r={isActive ? 6 : 4.2}
                    fillOpacity={isActive ? 1 : pt.recencyWeight}
                    className={`${styles.point} ${toneClass} ${isActive ? styles.pointActive : ''}`}
                    tabIndex={0}
                    role={onSelectItem ? 'button' : 'img'}
                    aria-label={`${pt.title}, ${pt.dateLabel}: ${pt.bpm} BPM, ${Math.round(pt.accuracyPct)}%`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onFocus={() => setActiveIdx(idx)}
                    onClick={() => onSelectItem?.(pt.itemId)}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && onSelectItem) {
                        e.preventDefault();
                        onSelectItem(pt.itemId);
                      }
                    }}
                  />
                );
              })}
            </svg>
          </figure>
        </>
      )}
    </div>
  );

  return embedded ? content : <Card>{content}</Card>;
}
