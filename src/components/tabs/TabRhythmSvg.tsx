import { memo, useMemo } from 'react';
import type { TabBeatType, TabColumn } from '../../domain/tabModel';
import type { NoteDurationId } from '../../domain/tabBuilder';
import { computeBarRhythmGeometry } from '../../domain/tabRhythmGeometry';

const REST_PATHS: Record<NoteDurationId, string> = {
  '1/1': 'M -4 8 H 4 V 9 H 2.8 V 12 H -2.8 V 9 H -4 Z',
  '1/2': 'M -4 11 H -2.8 V 8 H 2.8 V 11 H 4 V 12 H -4 Z',
  '1/4': 'M -2 3 L 2.9 8 L 0.4 11 Q 3 13 2.5 15 Q 1 13.5 -0.5 14 Q -2.2 15.8 0.7 17.3 Q -3.5 16.6 -2.6 13.8 Q -2.2 12.6 -0.6 12 L -3 9.2 L -0.3 6 Z',
  '1/8': 'M 2.1 6.2 H 3.5 L 0.2 16 H -1.2 L 1.2 9.2 C -1.1 10.5 -3.6 9.3 -3.5 7.4 C -3.4 5.4 -0.5 5.5 -0.7 7.5 Q -1 9.1 2.1 6.2 Z',
  '1/16': 'M 2.6 4 H 4 L 0.2 17 H -1.2 L 0.2 12.1 C -2 13.4 -4.6 12.2 -4.5 10.3 C -4.4 8.3 -1.5 8.4 -1.7 10.4 Q -2 12 0.8 9.8 L 1.7 6.8 C -0.6 8.1 -3.1 6.9 -3 5 C -2.9 3 -0.1 3.1 -0.3 5.1 Q -0.5 6.7 2.6 4 Z',
  '1/32': 'M 3.1 2 H 4.5 L 0.2 18 H -1.2 L 0.1 13.2 C -2 14.5 -4.6 13.3 -4.5 11.4 C -4.4 9.4 -1.5 9.5 -1.7 11.5 Q -2 13 0.7 10.8 L 1.3 8.6 C -1 9.9 -3.5 8.7 -3.4 6.8 C -3.3 4.8 -0.4 4.9 -0.6 6.9 Q -0.9 8.4 1.9 6.2 L 2.3 4.7 C 0 6 -2.5 4.8 -2.4 2.9 C -2.3 0.9 0.6 1 0.4 3 Q 0.1 4.6 3.1 2 Z',
};

export interface TabRhythmSvgProps {
  columns: readonly TabColumn[];
  stepsPerBar: number;
  beats?: number;
  beatType?: TabBeatType;
  measureWidthPx: number;
  horizontalPaddingPx: number;
  leadingPaddingPx?: number;
  trailingPaddingPx?: number;
  stepOffset?: number;
  zoom?: number;
  showPickStrokes?: boolean;
  className?: string;
}

/**
 * Undistorted 1:1 pixel-space SVG rhythm notation renderer shared by both Tab Builder
 * and Tab Player, including stems, beams, flags, and explicit rests.
 */
export const TabRhythmSvg = memo(function TabRhythmSvg({
  columns,
  stepsPerBar,
  beats = 4,
  beatType = 4,
  measureWidthPx,
  horizontalPaddingPx,
  leadingPaddingPx = 0,
  trailingPaddingPx = 0,
  stepOffset = 0,
  zoom = 1,
  showPickStrokes = true,
  className,
}: TabRhythmSvgProps) {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const staffInnerW = Math.max(40, measureWidthPx - horizontalPaddingPx * 2 - leadingPaddingPx - trailingPaddingPx);
  const viewH = 22 * safeZoom;

  const geom = useMemo(
    () => computeBarRhythmGeometry(columns, stepsPerBar, beats, staffInnerW, safeZoom, beatType, stepOffset),
    [beats, beatType, columns, safeZoom, staffInnerW, stepOffset, stepsPerBar],
  );

  const stemW = 1.2 * safeZoom;
  const flagW = 1.35 * safeZoom;
  const dotR = 1.35 * safeZoom;
  const dotOffsetX = 4.2 * safeZoom;
  const dotY = 15.5 * safeZoom;

  return (
    <svg
      className={className}
      viewBox={`0 0 ${staffInnerW} ${viewH}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {geom.rests.map((rest) => (
        <g
          key={rest.key}
          data-rest-duration={rest.duration}
          transform={`translate(${rest.x} 0) scale(${safeZoom})`}
          fill="currentColor"
        >
          <path d={REST_PATHS[rest.duration]} />
          {rest.dotted && <circle cx={6} cy={10} r={1.4} />}
        </g>
      ))}

      {geom.stems.map((stem) => (
        <g key={stem.key}>
          <line
            data-rhythm-stem={stem.key}
            x1={stem.x}
            y1={stem.yTop}
            x2={stem.x}
            y2={stem.yBottom}
            stroke="currentColor"
            strokeWidth={stemW}
            strokeLinecap="round"
          />
          {(stem.isDotted || stem.isDoubleDotted) && (
            <circle cx={stem.x + dotOffsetX} cy={dotY} r={dotR} fill="currentColor" />
          )}
          {stem.isDoubleDotted && (
            <circle cx={stem.x + dotOffsetX + 3.6 * safeZoom} cy={dotY} r={dotR} fill="currentColor" />
          )}
          {stem.staccato && (
            <circle cx={stem.x} cy={stem.yBottom + 3.2 * safeZoom} r={dotR * 0.95} fill="currentColor" />
          )}
          {stem.heavyAccent && (
            <text
              x={stem.x}
              y={stem.yBottom + 8.5 * safeZoom}
              textAnchor="middle"
              fontSize={8.5 * safeZoom}
              fontWeight={800}
              fill="currentColor"
            >
              ^
            </text>
          )}
          {!stem.heavyAccent && stem.accent && (
            <text
              x={stem.x}
              y={stem.yBottom + 8 * safeZoom}
              textAnchor="middle"
              fontSize={8 * safeZoom}
              fontWeight={700}
              fill="currentColor"
            >
              &gt;
            </text>
          )}
          {showPickStrokes && stem.pickStroke && (
            <text
              x={stem.x}
              y={stem.yBottom + (stem.accent || stem.heavyAccent ? 15 : 8.5) * safeZoom}
              textAnchor="middle"
              fontSize={7.5 * safeZoom}
              fontWeight={700}
              fill="currentColor"
            >
              {stem.pickStroke === 'down' ? '⊓' : 'V'}
            </text>
          )}
        </g>
      ))}

      {geom.beams.map((beam) => (
        <line
          key={beam.key}
          x1={beam.x1}
          y1={beam.y}
          x2={beam.x2}
          y2={beam.y}
          stroke="currentColor"
          strokeWidth={beam.thickness}
          strokeLinecap="butt"
        />
      ))}

      {geom.flags.map((flag) => (
        <path
          key={flag.key}
          d={flag.path}
          fill="none"
          stroke="currentColor"
          strokeWidth={flagW}
          strokeLinecap="round"
        />
      ))}

      {geom.triplets.map((trip) => (
        <g key={trip.key}>
          <path
            d={`M ${trip.x1.toFixed(1)} ${(20.5 * safeZoom).toFixed(1)} L ${trip.x1.toFixed(1)} ${(23.5 * safeZoom).toFixed(1)} L ${(trip.midX - 4 * safeZoom).toFixed(1)} ${(23.5 * safeZoom).toFixed(1)} M ${(trip.midX + 4 * safeZoom).toFixed(1)} ${(23.5 * safeZoom).toFixed(1)} L ${trip.x2.toFixed(1)} ${(23.5 * safeZoom).toFixed(1)} L ${trip.x2.toFixed(1)} ${(20.5 * safeZoom).toFixed(1)}`}
            fill="none"
            stroke="currentColor"
            strokeWidth={0.95 * safeZoom}
          />
          <text
            x={trip.midX}
            y={26 * safeZoom}
            textAnchor="middle"
            fontSize={7.5 * safeZoom}
            fontStyle="italic"
            fontWeight={700}
            fill="currentColor"
          >
            {trip.label ?? '3'}
          </text>
        </g>
      ))}
    </svg>
  );
});
