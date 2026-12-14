import type { FretMarkerStyle } from '../../domain/types';

const MARKED_FRETS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
const DEFAULT_DOUBLE_Y = ['33%', '67%'] as const;

interface FretMarkerProps {
  fret: number;
  variant: FretMarkerStyle;
  leftHanded?: boolean;
  className?: string;
  x?: number;
  y?: number;
  width?: number | string;
  height?: number | string;
  dotRadius?: number | string;
  sideY?: number;
  doubleY?: readonly [string, string];
}

/** One fret, behind the strings. Only the elongated inlays stretch with the neck. */
export function FretMarker({
  fret,
  variant,
  leftHanded,
  className,
  x,
  y,
  width = '100%',
  height = '100%',
  dotRadius = 3.5,
  sideY = 4,
  doubleY = DEFAULT_DOUBLE_Y,
}: FretMarkerProps) {
  if (variant === 'none' || !MARKED_FRETS.has(fret)) return null;
  const double = fret === 12 || fret === 24;
  const stretch = variant === 'bars' || variant === 'triangles';

  // Nested SVGs use the height attribute (reset via `svg svg`); standalone SVGs override the CSS reset.
  return (
    <svg
      aria-hidden="true"
      pointerEvents="none"
      data-fret-marker={fret}
      data-marker-style={variant}
      className={className}
      x={x}
      y={y}
      width={width}
      height={height}
      style={typeof height === 'string' ? { blockSize: height } : undefined}
      overflow="visible"
      viewBox={stretch ? '0 0 100 100' : undefined}
      preserveAspectRatio="none"
      fill="var(--fretboard-inlay)"
    >
      {variant === 'dots' && (double ? (
        <>
          <circle cx="50%" cy={doubleY[0]} r={dotRadius} />
          <circle cx="50%" cy={doubleY[1]} r={dotRadius} />
        </>
      ) : <circle cx="50%" cy="50%" r={dotRadius} />)}
      {variant === 'sideDots' && (double ? (
        <>
          <circle cx="50%" cy={sideY} r={3} transform="translate(-5)" />
          <circle cx="50%" cy={sideY} r={3} transform="translate(5)" />
        </>
      ) : <circle cx="50%" cy={sideY} r={3} />)}
      {variant === 'bars' && (
        <g style={{ opacity: 'var(--fretboard-bar-opacity)' }}>
          <rect x={double ? 14 : 22} y={7} width={double ? 28 : 56} height={86} rx={3} ry={1.5} />
          {double && <rect x={58} y={7} width={28} height={86} rx={3} ry={1.5} />}
        </g>
      )}
      {variant === 'triangles' && (
        <g
          style={{ opacity: 'var(--fretboard-triangle-opacity)' }}
          transform={leftHanded ? 'translate(100) scale(-1 1)' : undefined}
        >
          <path d={double ? 'M 14 47 H 86 V 7 Z' : 'M 14 93 H 86 V 7 Z'} />
          {double && <path d="M 14 93 H 86 V 53 Z" />}
        </g>
      )}
    </svg>
  );
}
