import type {
  BendGraphic,
  HarmonicTagGraphic,
  HeadroomBadgeGraphic,
  LegatoGraphic,
  VibratoGraphic,
} from './tabArticulationGeometry';

export const HEADROOM_LANES = {
  legatoLabelY: -5.5,
  vibratoCenterY: -9.0,
  vibratoElevatedY: -17.0,
  bendTipY: -20.5,
  bendArrowHeight: 5.5,
  bendArrowHalfW: 3.0,
  bendLabelY: -23.5,
  lowerBadgeY: -5.5,
  upperBadgeY: -19.0,
  chordBadgeY: -21.0,
  chordElevatedY: -31.5,
} as const;

export interface RawVibratoSpan {
  readonly key: string;
  readonly xStart: number;
  readonly xEnd: number;
  readonly wide: boolean;
}

interface HorizontalRange {
  readonly left: number;
  readonly right: number;
}

function rangesOverlap(a: HorizontalRange, b: HorizontalRange): boolean {
  return a.left < b.right && a.right > b.left;
}

function estimateTextHalfWidth(label: string, zoom: number, factor = 3.2): number {
  return Math.max(4.5, label.length * factor) * zoom;
}

/** Builds a crisp sawtooth vibrato SVG path between `xStart` and `xEnd`. */
export function buildVibratoWavePath(
  xStart: number,
  xEnd: number,
  centerY: number,
  zoom: number,
  wide = false,
): string {
  const toothW = (wide ? 5.0 : 4.4) * zoom;
  const amp = (wide ? 3.2 : 2.0) * zoom;
  const span = Math.max(toothW * 3, xEnd - xStart);
  const teeth = Math.max(4, Math.round(span / toothW));
  const dx = span / teeth;

  let path = `M ${xStart.toFixed(1)} ${centerY.toFixed(1)}`;
  for (let i = 0; i < teeth; i += 1) {
    const xPeak = xStart + (i + 0.5) * dx;
    const xNext = xStart + (i + 1) * dx;
    const yPeak = i % 2 === 0 ? centerY - amp : centerY + amp;
    path += ` L ${xPeak.toFixed(1)} ${yPeak.toFixed(1)} L ${xNext.toFixed(1)} ${centerY.toFixed(1)}`;
  }
  return path;
}

/** Nudges `H`/`P` labels away from nearby vertical bend shafts so shafts never cross text. */
export function resolveLegatoLabelCollisions(
  legatos: readonly LegatoGraphic[],
  bends: readonly BendGraphic[],
  staffInnerWidthPx: number,
  zoom: number,
): LegatoGraphic[] {
  if (legatos.length === 0 || bends.length === 0) return [...legatos];
  const minClearance = 5.5 * zoom;
  const maxNudge = 4.0 * zoom;
  const minX = 4 * zoom;
  const maxX = Math.max(minX, staffInnerWidthPx - 4 * zoom);

  return legatos.map((leg) => {
    let labelX = leg.labelX;
    for (const bend of bends) {
      const delta = labelX - bend.tipX;
      if (Math.abs(delta) >= minClearance) continue;
      const dir = delta >= 0 ? 1 : -1;
      const shift = Math.min(maxNudge, minClearance - Math.abs(delta));
      labelX = Math.max(minX, Math.min(maxX, labelX + dir * shift));
    }
    if (labelX === leg.labelX) return leg;
    return { ...leg, labelX };
  });
}

/**
 * Trims vibrato spans away from adjacent `H`/`P` labels and neighboring vibratos,
 * elevating to Tier 2 if an interior legato label sits squarely inside the ribbon.
 */
export function resolveVibratoCollisions(
  rawVibratos: readonly RawVibratoSpan[],
  legatos: readonly LegatoGraphic[],
  staffInnerWidthPx: number,
  zoom: number,
): VibratoGraphic[] {
  if (rawVibratos.length === 0) return [];
  const labelPad = 7.5 * zoom;
  const vibGap = 4.5 * zoom;
  const preferredMinSpan = 12 * zoom;
  const tightMinSpan = 8 * zoom;

  return rawVibratos.map((vib, idx) => {
    let xStart = vib.xStart;
    let xEnd = vib.xEnd;
    const nextVib = rawVibratos[idx + 1];
    if (nextVib && xEnd > nextVib.xStart - vibGap) {
      xEnd = Math.max(xStart + preferredMinSpan, nextVib.xStart - vibGap);
    }

    let interiorConflict = false;
    let pushedStart = false;
    for (const leg of legatos) {
      const legLeft = leg.labelX - labelPad;
      const legRight = leg.labelX + labelPad;
      if (legRight <= xStart || legLeft >= xEnd) continue;
      if (leg.labelX <= xStart + labelPad * 1.4) {
        xStart = Math.max(xStart, legRight);
        pushedStart = true;
      } else if (leg.labelX >= xEnd - labelPad * 1.4) {
        xEnd = Math.min(xEnd, legLeft);
      } else {
        interiorConflict = true;
      }
    }

    const effectiveMinSpan = pushedStart ? tightMinSpan : preferredMinSpan;
    const clampedEnd = Math.min(staffInnerWidthPx - 2 * zoom, Math.max(xStart + effectiveMinSpan, xEnd));
    const clampedStart = pushedStart
      ? Math.max(2 * zoom, Math.min(xStart, clampedEnd - tightMinSpan))
      : Math.max(2 * zoom, Math.min(xStart, clampedEnd - preferredMinSpan));
    const centerY =
      (interiorConflict ? HEADROOM_LANES.vibratoElevatedY : HEADROOM_LANES.vibratoCenterY) * zoom;

    return {
      key: vib.key,
      wavePath: buildVibratoWavePath(clampedStart, clampedEnd, centerY, zoom, vib.wide),
    };
  });
}

/** Elevates chord/expression badges cleanly above overlapping bend pitch labels. */
export function resolveBadgeCollisions(
  badges: readonly HeadroomBadgeGraphic[],
  harmonics: readonly HarmonicTagGraphic[],
  bends: readonly BendGraphic[],
  zoom: number,
): { badges: HeadroomBadgeGraphic[]; harmonics: HarmonicTagGraphic[] } {
  if (bends.length === 0) {
    return { badges: [...badges], harmonics: [...harmonics] };
  }

  const bendRanges: HorizontalRange[] = bends.map((bend) => {
    const hw = estimateTextHalfWidth(bend.label, zoom, 3.8);
    return { left: bend.tipX - hw, right: bend.tipX + hw };
  });

  const overlapsBend = (x: number, label: string, factor = 3.2): boolean => {
    const hw = estimateTextHalfWidth(label, zoom, factor);
    const range = { left: x - hw, right: x + hw };
    return bendRanges.some((br) => rangesOverlap(range, br));
  };

  const resolvedBadges = badges.map((badge) => {
    if (badge.kind === 'chord' && overlapsBend(badge.x, badge.label, 3.85)) {
      return { ...badge, y: HEADROOM_LANES.chordElevatedY * zoom };
    }
    if (
      (badge.kind === 'tap' || badge.kind === 'trill' || badge.kind === 'whammy') &&
      badge.y < -12 * zoom &&
      overlapsBend(badge.x, badge.label)
    ) {
      return { ...badge, y: HEADROOM_LANES.chordElevatedY * zoom };
    }
    return badge;
  });

  const resolvedHarmonics = harmonics.map((harm) => {
    if (harm.y < -12 * zoom && overlapsBend(harm.x, harm.label)) {
      return { ...harm, y: HEADROOM_LANES.chordElevatedY * zoom };
    }
    return harm;
  });

  return { badges: resolvedBadges, harmonics: resolvedHarmonics };
}
