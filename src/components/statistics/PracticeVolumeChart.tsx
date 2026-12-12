import { useMemo, useState } from 'react';
import { formatLoggedDuration } from '../../domain/routineStats';
import type { VolumeBucket } from '../../domain/statisticsAnalytics';
import { Card } from '../ui/Primitives';
import styles from './PracticeVolumeChart.module.css';

interface PracticeVolumeChartProps {
  readonly buckets: readonly VolumeBucket[];
  readonly title: string;
  readonly subtitle: string;
  readonly labels: {
    readonly workouts: string;
    readonly exercises: string;
    readonly tabs: string;
    readonly songs: string;
  };
}

const CHART_W = 560;
const CHART_H = 180;
const PAD_LEFT = 36;
const PAD_RIGHT = 10;
const PAD_TOP = 14;
const PAD_BOTTOM = 24;
const PLOT_W = CHART_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_H - PAD_TOP - PAD_BOTTOM;

export function PracticeVolumeChart({
  buckets,
  title,
  subtitle,
  labels,
}: PracticeVolumeChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const maxSec = useMemo(() => {
    const rawMax = buckets.reduce((m, b) => Math.max(m, b.totalSec), 0);
    return Math.max(600, Math.ceil(rawMax / 300) * 300); // round up to 5-min gridlines
  }, [buckets]);

  const activeBucket =
    hoveredIdx !== null
      ? buckets[hoveredIdx] ?? null
      : [...buckets].reverse().find((b) => b.totalSec > 0) ?? buckets[buckets.length - 1] ?? null;

  const slotW = buckets.length > 0 ? PLOT_W / buckets.length : PLOT_W;
  const barW = Math.max(4, Math.min(26, slotW * 0.66));
  const labelStride = Math.max(1, Math.ceil(buckets.length / 7));
  const lastIdx = buckets.length - 1;
  const minEndGap = labelStride > 1 ? Math.max(2, Math.ceil(labelStride * 0.6)) : 1;

  return (
    <Card className={styles.card}>
      <div className={styles.header}>
        <h2 className={styles.title}>{title}</h2>
        <p className={styles.subtitle}>{subtitle}</p>

        {activeBucket && (
          <div className={`${styles.readout} mono-tabular`} aria-live="polite">
            <span className={styles.readoutLabel}>{activeBucket.label}</span>
            <span>{activeBucket.totalSec > 0 ? formatLoggedDuration(activeBucket.totalSec) : '0m'}</span>
            {activeBucket.runCount > 0 && <span>· {activeBucket.runCount}×</span>}
          </div>
        )}
      </div>

      <div className={styles.svgWrap}>
        <svg
          className={styles.svg}
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          role="group"
          aria-label={title}
        >
          {[0, 0.5, 1].map((ratio) => {
            const y = PAD_TOP + PLOT_H * (1 - ratio);
            const mins = Math.round((maxSec * ratio) / 60);
            return (
              <g key={ratio}>
                <line
                  x1={PAD_LEFT}
                  x2={CHART_W - PAD_RIGHT}
                  y1={y}
                  y2={y}
                  className={styles.gridLine}
                />
                <text x={PAD_LEFT - 6} y={y + 3} textAnchor="end" className={styles.axisText}>
                  {mins}m
                </text>
              </g>
            );
          })}

          {buckets.map((bucket, idx) => {
            const xCenter = PAD_LEFT + idx * slotW + slotW / 2;
            const x = xCenter - barW / 2;
            const segments = [
              { sec: bucket.workoutSec, cls: styles.segWorkout },
              { sec: bucket.exerciseSec, cls: styles.segExercise },
              { sec: bucket.tabSec, cls: styles.segTab },
              { sec: bucket.songSec, cls: styles.segSong },
            ];
            let yCursor = PAD_TOP + PLOT_H;

            return (
              <g
                key={bucket.key}
                className={styles.barGroup}
                role="img"
                tabIndex={0}
                aria-label={`${bucket.label}: ${formatLoggedDuration(bucket.totalSec)}`}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onFocus={() => setHoveredIdx(idx)}
                onBlur={() => setHoveredIdx(null)}
              >
                <rect
                  x={PAD_LEFT + idx * slotW}
                  y={PAD_TOP}
                  width={slotW}
                  height={PLOT_H}
                  rx={3}
                  className={styles.barHit}
                />
                {segments.map((seg, sIdx) => {
                  if (seg.sec <= 0) return null;
                  const h = Math.max(2, (seg.sec / maxSec) * PLOT_H);
                  yCursor -= h;
                  return (
                    <rect
                      key={sIdx}
                      x={x}
                      y={yCursor}
                      width={barW}
                      height={h}
                      rx={2}
                      className={seg.cls}
                    />
                  );
                })}
                {(idx === lastIdx || (idx % labelStride === 0 && lastIdx - idx >= minEndGap)) && (
                  <text
                    x={xCenter}
                    y={CHART_H - 6}
                    textAnchor="middle"
                    className={styles.axisText}
                  >
                    {bucket.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className={styles.legend}>
        <span className={styles.legendItem}>
          <span className={`${styles.legendDot} ${styles.dotWorkout}`} />
          {labels.workouts}
        </span>
        <span className={styles.legendItem}>
          <span className={`${styles.legendDot} ${styles.dotExercise}`} />
          {labels.exercises}
        </span>
        <span className={styles.legendItem}>
          <span className={`${styles.legendDot} ${styles.dotTab}`} />
          {labels.tabs}
        </span>
        <span className={styles.legendItem}>
          <span className={`${styles.legendDot} ${styles.dotSong}`} />
          {labels.songs}
        </span>
      </div>
    </Card>
  );
}
