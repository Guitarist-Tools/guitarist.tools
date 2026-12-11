import type { BpmLogEntry } from '../../domain/types';
import { useI18n } from '../../i18n/useI18n';

/** Lightweight SVG sparkline visualizing BPM progression history for an exercise. */
export function BpmSparkline({
  entries,
  targetBpm,
}: {
  entries: readonly BpmLogEntry[];
  targetBpm?: number;
}) {
  const { t } = useI18n();
  if (entries.length < 2) return null;
  const recent = entries.slice(-12);
  const values = recent.map((e) => e.bpm);
  const minVal = Math.min(...values, targetBpm ?? Infinity) - 5;
  const maxVal = Math.max(...values, targetBpm ?? 0) + 5;
  const span = Math.max(10, maxVal - minVal);

  const width = 160;
  const height = 38;
  const points = recent
    .map((entry, idx) => {
      const x = (idx / (recent.length - 1)) * (width - 8) + 4;
      const y = height - 4 - ((entry.bpm - minVal) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const targetY =
    targetBpm !== undefined ? height - 4 - ((targetBpm - minVal) / span) * (height - 8) : null;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-label={t('ui.bpmTrend', { from: recent[0]!.bpm, to: recent[recent.length - 1]!.bpm })}
      style={{ overflow: 'visible' }}
    >
      {targetY !== null && (
        <line
          x1={0}
          y1={targetY}
          x2={width}
          y2={targetY}
          stroke="var(--status-success)"
          strokeDasharray="3 3"
          strokeOpacity={0.65}
          strokeWidth={1}
        />
      )}
      <polyline
        fill="none"
        stroke="var(--accent-primary)"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}
