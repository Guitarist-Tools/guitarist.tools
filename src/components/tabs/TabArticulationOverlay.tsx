import { memo, useMemo } from 'react';
import type { TabBar, TabColumn } from '../../domain/tabModel';
import type { TabTieNeighbors } from '../../domain/tabSheetLayout';
import { computeBarArticulationGeometry } from '../../domain/tabArticulationGeometry';

const SCORE_BADGE_KINDS = new Set(['chord', 'annotation', 'dynamic']);

export interface TabArticulationOverlayProps extends TabTieNeighbors {
  bar: TabBar;
  prevBar?: TabBar | null;
  nextBarFirstCol?: TabColumn;
  measureWidthPx: number;
  horizontalPaddingPx: number;
  leadingPaddingPx?: number;
  trailingPaddingPx?: number;
  rowHeightPx: number;
  stringCount: number;
  zoom?: number;
  className?: string;
  labelsOnly?: boolean;
  labelOffsetPx?: number;
}

/**
 * Crisp 1:1 pixel-space SVG engraving overlay for guitar bends (sweeping J-arrows + pitch labels),
 * legato slurs (`H` / `P`), bold sawtooth vibrato waves, and diagonal slide lines.
 */
export const TabArticulationOverlay = memo(function TabArticulationOverlay({
  bar,
  prevBar,
  tieSourceBar,
  tieSourceWidthPx,
  tieSourceLeadPadPx,
  tieTargetBar,
  tieTargetWidthPx,
  tieTargetLeadPadPx,
  nextBarFirstCol,
  measureWidthPx,
  horizontalPaddingPx,
  leadingPaddingPx = 0,
  trailingPaddingPx = 0,
  rowHeightPx,
  stringCount,
  zoom = 1,
  className,
  labelsOnly = false,
  labelOffsetPx = 0,
}: TabArticulationOverlayProps) {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const staffInnerW = Math.max(40, measureWidthPx - horizontalPaddingPx * 2 - leadingPaddingPx - trailingPaddingPx);
  const staffH = stringCount * rowHeightPx;

  const geom = useMemo(
    () =>
      computeBarArticulationGeometry(bar, staffInnerW, rowHeightPx, safeZoom, nextBarFirstCol, {
        horizontalPaddingPx,
        leadingPaddingPx,
        trailingPaddingPx,
        prevBar,
        tieSourceBar,
        tieSourceWidthPx,
        tieSourceLeadPadPx,
        tieTargetBar,
        tieTargetWidthPx,
        tieTargetLeadPadPx,
      }),
    [bar, prevBar, nextBarFirstCol, rowHeightPx, safeZoom, staffInnerW, horizontalPaddingPx,
      leadingPaddingPx, trailingPaddingPx, tieSourceBar, tieSourceWidthPx, tieSourceLeadPadPx,
      tieTargetBar, tieTargetWidthPx, tieTargetLeadPadPx],
  );

  const visibleBadges = labelsOnly
    ? geom.badges.filter((b) => SCORE_BADGE_KINDS.has(b.kind))
    : geom.badges;

  if (
    labelsOnly
      ? visibleBadges.length === 0
      : geom.bends.length === 0 &&
        geom.legatos.length === 0 &&
        geom.vibratos.length === 0 &&
        geom.slides.length === 0 &&
        geom.ties.length === 0 &&
        geom.harmonics.length === 0 &&
        visibleBadges.length === 0 &&
        geom.brushes.length === 0 &&
        geom.tremoloSlashes.length === 0
  ) {
    return null;
  }

  const strokeW = 1.3 * safeZoom;
  const tieStrokeW = 1.2 * safeZoom;
  const vibStrokeW = 1.55 * safeZoom;
  const labelFontSize = 9.5 * safeZoom;
  const haloWidth = 3.2 * safeZoom;

  return (
    <svg
      className={className}
      viewBox={`${-(horizontalPaddingPx + leadingPaddingPx)} 0 ${measureWidthPx} ${staffH}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {/* Sustain / Tie arcs (intra-bar and cross-barline) */}
      {!labelsOnly && geom.ties.map((tie) => (
        <path
          key={tie.key}
          d={tie.path}
          fill="none"
          stroke="currentColor"
          strokeWidth={tieStrokeW}
          strokeLinecap="round"
          opacity={0.88}
        />
      ))}

      {/* Sweeping bend arrows with solid arrowheads & pitch labels */}
      {!labelsOnly && geom.bends.map((bend) => (
        <g key={bend.key}>
          {bend.curves.map((d, idx) => (
            <path
              key={idx}
              d={d}
              fill="none"
              stroke="currentColor"
              strokeWidth={strokeW}
              strokeLinecap="round"
              opacity={0.92}
            />
          ))}
          <path d={bend.arrowPath} fill="currentColor" />
          {bend.releaseCurve && (
            <path
              d={bend.releaseCurve}
              fill="none"
              stroke="currentColor"
              strokeWidth={strokeW}
              strokeLinecap="round"
              opacity={0.92}
            />
          )}
          {bend.releaseArrowPath && <path d={bend.releaseArrowPath} fill="currentColor" />}
          <text
            x={bend.tipX}
            y={bend.labelY}
            textAnchor="middle"
            fontSize={labelFontSize}
            fontWeight={700}
            fill="currentColor"
            stroke="var(--tab-paper)"
            strokeWidth={haloWidth}
            strokeLinejoin="round"
            paintOrder="stroke fill"
          >
            {bend.label}
          </text>
        </g>
      ))}

      {/* Pinch harmonic markers (`P.H.`) */}
      {!labelsOnly && geom.harmonics.map((h) => (
        <text
          key={h.key}
          x={h.x}
          y={h.y}
          textAnchor="middle"
          fontSize={labelFontSize * 0.88}
          fontWeight={700}
          fill="currentColor"
          stroke="var(--tab-paper)"
          strokeWidth={haloWidth}
          strokeLinejoin="round"
          paintOrder="stroke fill"
        >
          {h.label}
        </text>
      ))}

      {/* Prominent sawtooth vibrato waves */}
      {!labelsOnly && geom.vibratos.map((vib) => (
        <path
          key={vib.key}
          d={vib.wavePath}
          fill="none"
          stroke="currentColor"
          strokeWidth={vibStrokeW}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.86}
        />
      ))}

      {/* Legato hammer-on / pull-off slur arcs + bold H/P markers */}
      {!labelsOnly && geom.legatos.map((leg) => (
        <g key={leg.key}>
          <path
            d={leg.slurPath}
            fill="none"
            stroke="currentColor"
            strokeWidth={strokeW}
            strokeLinecap="round"
            opacity={0.88}
          />
          <text
            x={leg.labelX}
            y={leg.labelY}
            textAnchor="middle"
            fontSize={labelFontSize}
            fontWeight={700}
            fill="currentColor"
            stroke="var(--tab-paper)"
            strokeWidth={haloWidth}
            strokeLinejoin="round"
            paintOrder="stroke fill"
          >
            {leg.label}
          </text>
        </g>
      ))}

      {/* Diagonal slide connectors */}
      {!labelsOnly && geom.slides.map((slide) => (
        <line
          key={slide.key}
          x1={slide.x1}
          y1={slide.y1}
          x2={slide.x2}
          y2={slide.y2}
          stroke="currentColor"
          strokeWidth={strokeW}
          strokeLinecap="round"
        />
      ))}

      {/* GP8 expression badges (chords, dynamics, tap, trill, whammy, fades, annotations) */}
      {visibleBadges.map((b) => {
        const isScoreBadge = SCORE_BADGE_KINDS.has(b.kind);
        const shiftPx = isScoreBadge ? labelOffsetPx : 0;
        const staffNudge =
          isScoreBadge && (labelsOnly || labelOffsetPx > 0)
            ? (b.kind === 'annotation' ? 7 : b.kind === 'chord' ? 8.5 : 10) * safeZoom
            : 0;
        return (
          <text
            key={b.key}
            x={b.x}
            y={b.y - shiftPx + staffNudge}
            textAnchor="middle"
            fontSize={
              b.kind === 'chord'
                ? 12.5 * safeZoom
                : b.kind === 'dynamic'
                  ? labelFontSize * 0.92
                  : labelFontSize * 0.82
            }
            fontStyle={b.kind === 'dynamic' || b.kind === 'trill' || b.kind === 'annotation' ? 'italic' : 'normal'}
            fontWeight={b.kind === 'chord' || b.kind === 'dynamic' || b.kind === 'tap' ? 800 : 700}
            fill="currentColor"
            stroke="var(--tab-paper)"
            strokeWidth={haloWidth}
            strokeLinejoin="round"
            paintOrder="stroke fill"
            opacity={b.kind === 'annotation' ? 0.78 : 0.95}
          >
            {b.label}
          </text>
        );
      })}

      {/* Brush / Arpeggio arrows beside chords */}
      {!labelsOnly && geom.brushes.map((br) => {
        const arrowTipY = br.direction === 'down' ? br.y2 : br.y1;
        const arrowBackY = br.direction === 'down' ? br.y2 - 4 * safeZoom : br.y1 + 4 * safeZoom;
        return (
          <g key={br.key} opacity={0.85}>
            <line
              x1={br.x}
              y1={br.y1}
              x2={br.x}
              y2={br.y2}
              stroke="currentColor"
              strokeWidth={1.2 * safeZoom}
              strokeDasharray={br.wavy ? `${2 * safeZoom} ${1.4 * safeZoom}` : undefined}
            />
            <path
              d={`M ${br.x.toFixed(1)} ${arrowTipY.toFixed(1)} L ${(br.x - 2.6 * safeZoom).toFixed(1)} ${arrowBackY.toFixed(1)} L ${(br.x + 2.6 * safeZoom).toFixed(1)} ${arrowBackY.toFixed(1)} Z`}
              fill="currentColor"
            />
          </g>
        );
      })}

      {/* Tremolo picking slashes */}
      {!labelsOnly && geom.tremoloSlashes.map((tr) => (
        <g key={tr.key}>
          {Array.from({ length: tr.count }, (_, idx) => {
            const dy = idx * 2.5 * safeZoom;
            return (
              <line
                key={idx}
                x1={tr.x - 4 * safeZoom}
                y1={tr.y + dy + 1.4 * safeZoom}
                x2={tr.x + 4 * safeZoom}
                y2={tr.y + dy - 1.4 * safeZoom}
                stroke="currentColor"
                strokeWidth={1.3 * safeZoom}
                strokeLinecap="round"
              />
            );
          })}
        </g>
      ))}
    </svg>
  );
});
