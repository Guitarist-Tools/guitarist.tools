import type { TabBar, TabColumn, TabNote } from './tabModel';
import { computeBarColumnGeometry, type TabTieNeighbors } from './tabSheetLayout';

export interface BendGraphic {
  readonly key: string;
  readonly curves: readonly string[];
  readonly tipX: number;
  readonly tipY: number;
  readonly arrowPath: string;
  readonly releaseCurve?: string;
  readonly releaseArrowPath?: string;
  readonly label: string;
  readonly labelY: number;
}

export interface HarmonicTagGraphic {
  readonly key: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

export interface LegatoGraphic {
  readonly key: string;
  readonly slurPath: string;
  readonly label: 'H' | 'P';
  readonly labelX: number;
  readonly labelY: number;
}

export interface VibratoGraphic {
  readonly key: string;
  readonly wavePath: string;
}

export interface SlideGraphic {
  readonly key: string;
  readonly kind: 'connect' | 'in' | 'out';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface TieArcGraphic {
  readonly key: string;
  readonly path: string;
}

export interface HeadroomBadgeGraphic {
  readonly key: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly kind: 'harmonic' | 'tap' | 'trill' | 'whammy' | 'fade' | 'chord' | 'dynamic' | 'annotation';
}

export interface BrushArrowGraphic {
  readonly key: string;
  readonly x: number;
  readonly y1: number;
  readonly y2: number;
  readonly direction: 'down' | 'up';
  readonly wavy: boolean;
}

export interface TremoloSlashGraphic {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly count: 1 | 2 | 3;
}

export interface BarArticulationGeometry {
  readonly bends: readonly BendGraphic[];
  readonly legatos: readonly LegatoGraphic[];
  readonly vibratos: readonly VibratoGraphic[];
  readonly slides: readonly SlideGraphic[];
  readonly ties: readonly TieArcGraphic[];
  readonly harmonics: readonly HarmonicTagGraphic[];
  readonly badges: readonly HeadroomBadgeGraphic[];
  readonly brushes: readonly BrushArrowGraphic[];
  readonly tremoloSlashes: readonly TremoloSlashGraphic[];
}

/** Formats a fret numeral with dead-note (`X`), natural harmonic (`<12>`), ghost (`(12)`), or tie (`(12)`) notation. */
export function formatNoteFretGlyph(note: TabNote): string {
  if (note.dead) return 'X';
  if (note.harmonic === 'natural') return `<${note.fret}>`;
  if (note.tied || note.ghost) return `(${note.fret})`;
  return String(note.fret);
}

/** Formats bend semitones into concise engraved guitar notation (`½`, `1`, `1½`, `2`). */
export function formatBendPitchLabel(bendSemitones?: number): string {
  const semi = bendSemitones && Number.isFinite(bendSemitones) && bendSemitones > 0 ? bendSemitones : 2;
  if (Math.abs(semi - 0.5) < 0.05) return '¼';
  if (Math.abs(semi - 1) < 0.05) return '½';
  if (Math.abs(semi - 1.5) < 0.05) return '¾';
  if (Math.abs(semi - 2) < 0.05) return '1';
  if (Math.abs(semi - 3) < 0.05) return '1½';
  if (Math.abs(semi - 4) < 0.05) return '2';
  const wholeSteps = semi / 2;
  return Number.isInteger(wholeSteps) ? String(wholeSteps) : wholeSteps.toFixed(1);
}

/** Returns true if a bar contains score-level markings (chords, annotations, dynamics, hairpins). */
export function barHasScoreBadges(bar: TabBar): boolean {
  for (let i = 0; i < bar.columns.length; i += 1) {
    const col = bar.columns[i]!;
    if (col.chordName || col.annotation || col.dynamic || col.hairpin) return true;
  }
  return false;
}

/** Returns true if a bar contains TAB-anchored above-string articulations (bends, vibrato, H/P, harmonics, tap/trill/whammy/fade). */
export function barHasTabArticulations(bar: TabBar): boolean {
  for (let i = 0; i < bar.columns.length; i += 1) {
    const notes = bar.columns[i]!.notes;
    for (let j = 0; j < notes.length; j += 1) {
      const n = notes[j]!;
      const tech = n.technique;
      if (
        tech === 'b' ||
        tech === 'v' ||
        tech === 'h' ||
        tech === 'p' ||
        n.tapped ||
        n.whammy ||
        n.trillFret !== undefined ||
        n.fade ||
        (n.harmonic && n.harmonic !== 'natural')
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Returns true if a bar contains any above-staff articulation or expression marker. */
export function barHasHeadroomArticulations(bar: TabBar): boolean {
  return barHasScoreBadges(bar) || barHasTabArticulations(bar);
}

function estimateFretHalfWidth(note: TabNote, zoom: number): number {
  if (note.tied) return (note.fret >= 10 ? 9.5 : 7) * zoom;
  return (note.fret >= 10 ? 7.2 : 4.5) * zoom;
}

function findNextNoteOnString(
  columns: readonly TabColumn[],
  fromStep: number,
  stringIndex: number,
  nextBarFirstCol?: TabColumn,
): { step: number; note: TabNote; crossBar: boolean } | null {
  for (let s = fromStep + 1; s < columns.length; s += 1) {
    const match = columns[s]!.notes.find((n) => n.stringIndex === stringIndex);
    if (match) return { step: s, note: match, crossBar: false };
  }
  if (nextBarFirstCol) {
    const match = nextBarFirstCol.notes.find((n) => n.stringIndex === stringIndex);
    if (match) return { step: columns.length, note: match, crossBar: true };
  }
  return null;
}

function hasInterveningOtherStringNote(
  columns: readonly TabColumn[],
  fromStep: number,
  toStepExclusive: number,
  stringIndex: number,
): boolean {
  const limit = Math.min(columns.length, toStepExclusive);
  for (let s = fromStep + 1; s < limit; s += 1) {
    if (columns[s]!.notes.some((n) => n.stringIndex !== stringIndex)) {
      return true;
    }
  }
  return false;
}

function buildZigzagWavePath(
  xStart: number,
  xEnd: number,
  centerY: number,
  zoom: number,
  wide = false,
): string {
  const toothW = (wide ? 5.2 : 4.6) * zoom;
  const amp = (wide ? 3.8 : 2.4) * zoom;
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

function buildTieArcPath(
  x1: number,
  x2: number,
  stringY: number,
  curveBelow: boolean,
  zoom: number,
): string {
  const span = Math.max(4, x2 - x1);
  const edgeOffset = 4.4 * zoom;
  const lift = Math.min(10.5 * zoom, Math.max(4.8 * zoom, span * 0.16));
  const yEdge = curveBelow ? stringY + edgeOffset : stringY - edgeOffset;
  const yCtrl = curveBelow ? yEdge + lift : yEdge - lift;
  const midX = (x1 + x2) / 2;
  return `M ${x1.toFixed(1)} ${yEdge.toFixed(1)} Q ${midX.toFixed(1)} ${yCtrl.toFixed(1)} ${x2.toFixed(1)} ${yEdge.toFixed(1)}`;
}

/** Split a single quadratic at the barline. At a line break, draw a half arc
 * with a horizontal tangent at the open end. */
function buildCrossBarTiePath(
  barline: number,
  left: number,
  right: number,
  stringY: number,
  curveBelow: boolean,
  side: 'in' | 'out',
  rowHeight: number,
  zoom: number,
): string {
  const span = left + right;
  const t = left / span;
  const sign = curveBelow ? 1 : -1;
  const edge = stringY + sign * 4.4 * zoom;
  const lift = sign * Math.min(rowHeight * 0.54, Math.max(4.8 * zoom, span * 0.16));
  const join = edge + 2 * t * (1 - t) * lift;
  const incoming = side === 'in';
  const control = edge + (incoming ? 1 - t : t) * lift;
  const x1 = incoming ? barline : barline - left;
  const x2 = incoming ? barline + right : barline;
  return `M ${x1.toFixed(2)} ${(incoming ? join : edge).toFixed(2)} Q ${((x1 + x2) / 2).toFixed(2)} ${control.toFixed(2)} ${x2.toFixed(2)} ${(incoming ? edge : join).toFixed(2)}`;
}

interface BarlineLayout extends TabTieNeighbors {
  readonly horizontalPaddingPx: number;
  readonly leadingPaddingPx?: number;
  /** True preceding bar (across system wraps) or `null` on Bar 0; `undefined` preserves legacy standalone calls. */
  readonly prevBar?: TabBar | null;
}

function tieSpan(note: TabNote, distance: number, zoom: number) {
  // Clear the fret (including parentheses), but keep a visible arc on dense grids.
  return distance - Math.min(distance * 0.6, estimateFretHalfWidth(note, zoom) + zoom);
}

/** Only the last event on this string can sustain into the next bar. */
function outgoingTieSpan(
  bar: TabBar,
  centers: readonly number[],
  barline: number,
  target: TabNote,
  zoom: number,
): number | undefined {
  for (let step = bar.columns.length - 1; step >= 0; step--) {
    const col = bar.columns[step]!;
    if (col.restDurationSteps) return;
    const start = col.notes.find(note => note.stringIndex === target.stringIndex);
    if (!start) continue;
    if (start.dead || start.fret !== target.fret) return;
    return tieSpan(start, barline - centers[step]!, zoom);
  }
}

/**
 * Computes exact 1:1 pixel-space SVG articulation & sustain tie descriptors anchored
 * to a measure's string coordinates and extending cleanly into the headroom band above string 0.
 */
export function computeBarArticulationGeometry(
  bar: TabBar,
  staffInnerWidthPx: number,
  rowHeightPx: number,
  zoom = 1,
  nextBarFirstCol?: TabColumn,
  layout?: BarlineLayout,
): BarArticulationGeometry {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const steps = Math.max(1, bar.columns.length);
  const colGeom = computeBarColumnGeometry(bar.columns, staffInnerWidthPx);
  const avgStepW = staffInnerWidthPx / steps;

  const colCenterX = (step: number) => colGeom.centers[step] ?? (step + 0.5) * avgStepW;
  const colWidthAt = (step: number) => colGeom.widths[step] ?? avgStepW;
  const stringCenterY = (stringIndex: number) => (stringIndex + 0.5) * rowHeightPx;

  const bends: BendGraphic[] = [];
  const legatos: LegatoGraphic[] = [];
  const vibratos: VibratoGraphic[] = [];
  const slides: SlideGraphic[] = [];
  const ties: TieArcGraphic[] = [];
  const harmonics: HarmonicTagGraphic[] = [];
  const badges: HeadroomBadgeGraphic[] = [];
  const brushes: BrushArrowGraphic[] = [];
  const tremoloSlashes: TremoloSlashGraphic[] = [];

  function addBarlineTies(side: 'in' | 'out', target?: TabColumn) {
    if (!target || target.stepInBar !== 0) return;
    const held = target.notes.filter(note => note.tied && !note.dead);
    if (!held.length) return;
    const incoming = side === 'in';
    if (incoming && layout?.prevBar === null) return;
    const padding = layout?.horizontalPaddingPx ?? 0;
    const leadPad = layout?.leadingPaddingPx ?? 0;
    const adjacent = incoming ? layout?.tieSourceBar : layout?.tieTargetBar;
    const width = incoming ? layout?.tieSourceWidthPx : layout?.tieTargetWidthPx;
    const adjacentWidth = width === undefined ? staffInnerWidthPx : Math.max(40, width - 2 * padding);
    const adjacentCenters = adjacent && computeBarColumnGeometry(adjacent.columns, adjacentWidth).centers;
    const wrappedPrev = incoming && !adjacent && layout?.prevBar ? layout.prevBar : undefined;
    const wrappedPrevCenters =
      wrappedPrev && computeBarColumnGeometry(wrappedPrev.columns, staffInnerWidthPx).centers;
    const source = incoming ? adjacent : bar;
    const sourceWidth = incoming ? adjacentWidth : staffInnerWidthPx;
    const sourceCenters = incoming ? adjacentCenters : colGeom.centers;
    const targetCenter = incoming ? colCenterX(0) : adjacentCenters?.[0];
    const barline = incoming ? -(padding + leadPad) : staffInnerWidthPx + padding;
    // Both measures must choose the same side even if other voices enter or leave.
    const lowest = held.length > 1 ? Math.max(...held.map(note => note.stringIndex)) : -1;
    for (const note of held) {
      const left = source && sourceCenters
        ? outgoingTieSpan(source, sourceCenters, sourceWidth + padding, note, safeZoom)
        : undefined;
      if (incoming && source && left === undefined) continue;
      if (
        incoming &&
        wrappedPrev &&
        wrappedPrevCenters &&
        outgoingTieSpan(wrappedPrev, wrappedPrevCenters, staffInnerWidthPx + padding, note, safeZoom) ===
          undefined
      ) {
        continue;
      }
      const right =
        targetCenter === undefined
          ? undefined
          : tieSpan(note, targetCenter + padding + (incoming ? leadPad : 0), safeZoom);
      const localSpan = incoming ? right : left;
      if (localSpan === undefined) continue;
      ties.push({
        key: `tie-${side}-${target.id}-s${note.stringIndex}`,
        path: buildCrossBarTiePath(barline, left ?? localSpan, right ?? localSpan, stringCenterY(note.stringIndex),
          note.stringIndex === lowest, side, rowHeightPx, safeZoom),
      });
    }
  }
  addBarlineTies('in', bar.columns[0]);
  addBarlineTies('out', nextBarFirstCol);

  for (let step = 0; step < bar.columns.length; step += 1) {
    const col = bar.columns[step]!;
    const cx = Math.max(10 * safeZoom, Math.min(staffInnerWidthPx - 10 * safeZoom, colCenterX(step)));

    // Column-level chord symbol, annotation, dynamic, or hairpin badges in headroom
    if (col.chordName) {
      badges.push({
        key: `chord-${col.id}`,
        label: col.chordName,
        x: cx,
        y: -17 * safeZoom,
        kind: 'chord',
      });
    }
    if (col.annotation) {
      badges.push({
        key: `ann-${col.id}`,
        label: col.annotation.slice(0, 18),
        x: cx,
        y: (col.chordName ? -26 : -17) * safeZoom,
        kind: 'annotation',
      });
    }
    if (col.dynamic) {
      badges.push({
        key: `dyn-${col.id}`,
        label: col.dynamic,
        x: cx,
        y: -7.5 * safeZoom,
        kind: 'dynamic',
      });
    }

    if (col.notes.length === 0) continue;

    // Brush / Arpeggio / Rasgueado arrow beside chord column
    if (col.brush && col.notes.length >= 2) {
      const minStr = Math.min(...col.notes.map((n) => n.stringIndex));
      const maxStr = Math.max(...col.notes.map((n) => n.stringIndex));
      const brushX = Math.max(2, colCenterX(step) - 10 * safeZoom);
      brushes.push({
        key: `brush-${col.id}`,
        x: brushX,
        y1: stringCenterY(minStr) - 3 * safeZoom,
        y2: stringCenterY(maxStr) + 3 * safeZoom,
        direction: col.brush === 'brush-up' || col.brush === 'arpeggio-up' ? 'up' : 'down',
        wavy: col.brush === 'arpeggio-down' || col.brush === 'arpeggio-up' || col.brush === 'rasgueado',
      });
    }

    // 1. Bends (group simultaneous double-stop bends in the same column onto one arrowhead)
    const bendNotes = col.notes.filter((n) => n.technique === 'b');
    if (bendNotes.length > 0) {
      const widestHalf = Math.max(...bendNotes.map((n) => estimateFretHalfWidth(n, safeZoom)));
      const nextColHasNotes = step + 1 < bar.columns.length && bar.columns[step + 1]!.notes.length > 0;
      const nextColHasTied =
        nextColHasNotes &&
        bendNotes.some((bn) =>
          bar.columns[step + 1]!.notes.some((nn) => nn.stringIndex === bn.stringIndex && nn.tied),
        );
      const stepW = colWidthAt(step);
      const startX = colCenterX(step) + widestHalf + 1.2 * safeZoom;
      const sweepX = nextColHasTied
        ? Math.max(colCenterX(step + 1) - startX + 3 * safeZoom, 18 * safeZoom)
        : nextColHasNotes
          ? Math.max(5.5 * safeZoom, Math.min(stepW * 0.45, 9 * safeZoom))
          : Math.max(10 * safeZoom, Math.min(stepW * 0.82, 16 * safeZoom));
      const tipX = Math.min(staffInnerWidthPx - 5 * safeZoom, startX + sweepX);
      const tipY = -15.5 * safeZoom;
      const arrowBaseY = tipY + 6.5 * safeZoom;
      const arrowHalfW = 3.5 * safeZoom;

      const style = bendNotes[0]!.bendStyle ?? 'bend';
      const isPreBend = style === 'pre-bend' || style === 'pre-bend-release';
      const curves = bendNotes.map((n) => {
        const y0 = stringCenterY(n.stringIndex);
        if (isPreBend) {
          const preX = Math.max(3, colCenterX(step) - widestHalf - 2.5 * safeZoom);
          return `M ${preX.toFixed(1)} ${y0.toFixed(1)} L ${preX.toFixed(1)} ${(arrowBaseY - 1).toFixed(1)}`;
        }
        const ctrlY = y0 - (y0 - arrowBaseY) * 0.48;
        return `M ${startX.toFixed(1)} ${y0.toFixed(1)} C ${tipX.toFixed(1)} ${y0.toFixed(1)}, ${tipX.toFixed(1)} ${ctrlY.toFixed(1)}, ${tipX.toFixed(1)} ${(arrowBaseY - 1).toFixed(1)}`;
      });

      const effectiveTipX = isPreBend
        ? Math.max(3, colCenterX(step) - widestHalf - 2.5 * safeZoom)
        : tipX;

      const arrowPath = `M ${effectiveTipX.toFixed(1)} ${tipY.toFixed(1)} L ${(effectiveTipX - arrowHalfW).toFixed(1)} ${arrowBaseY.toFixed(1)} L ${(effectiveTipX + arrowHalfW).toFixed(1)} ${arrowBaseY.toFixed(1)} Z`;

      let releaseCurve: string | undefined;
      let releaseArrowPath: string | undefined;
      if (style === 'bend-release' || style === 'pre-bend-release') {
        const relStartX = style === 'pre-bend-release' ? startX : effectiveTipX + 1.5 * safeZoom;
        const relStartY = tipY + 1.5 * safeZoom;
        const relEndX = Math.min(
          staffInnerWidthPx - 3.5 * safeZoom,
          relStartX + Math.max(10 * safeZoom, colWidthAt(step) * 0.72),
        );
        const relEndY = stringCenterY(bendNotes[0]!.stringIndex) - 2 * safeZoom;
        releaseCurve = `M ${relStartX.toFixed(1)} ${relStartY.toFixed(1)} C ${relEndX.toFixed(1)} ${relStartY.toFixed(1)}, ${relEndX.toFixed(1)} ${(relStartY + (relEndY - relStartY) * 0.5).toFixed(1)}, ${relEndX.toFixed(1)} ${(relEndY - 3 * safeZoom).toFixed(1)}`;
        releaseArrowPath = `M ${relEndX.toFixed(1)} ${(relEndY + 2.5 * safeZoom).toFixed(1)} L ${(relEndX - 3 * safeZoom).toFixed(1)} ${(relEndY - 3.2 * safeZoom).toFixed(1)} L ${(relEndX + 3 * safeZoom).toFixed(1)} ${(relEndY - 3.2 * safeZoom).toFixed(1)} Z`;
      }

      bends.push({
        key: `bend-${col.id}`,
        curves,
        tipX: effectiveTipX,
        tipY,
        arrowPath,
        releaseCurve,
        releaseArrowPath,
        label: style === 'hold' ? `${formatBendPitchLabel(bendNotes[0]!.bendSemitones)} hold` : formatBendPitchLabel(bendNotes[0]!.bendSemitones),
        labelY: tipY - 3 * safeZoom,
      });
    }

    // Harmonics (`P.H.`, `A.H.`, `T.H.`, `S.H.`) & GP8 headroom tags (`T`, `tr`, `w/bar`, fade)
    const nonNaturalHarmonic = col.notes.find((n) => n.harmonic && n.harmonic !== 'natural')?.harmonic;
    const hasHeadroomConflict =
      col.notes.some((n) => n.technique === 'h' || n.technique === 'p' || n.technique === 'v') ||
      (step > 0 &&
        bar.columns[step - 1]!.notes.some((n) => n.technique === 'h' || n.technique === 'p'));
    if (nonNaturalHarmonic) {
      const hLabel =
        nonNaturalHarmonic === 'pinch'
          ? 'P.H.'
          : nonNaturalHarmonic === 'artificial'
            ? 'A.H.'
            : nonNaturalHarmonic === 'tapped'
              ? 'T.H.'
              : 'S.H.';
      harmonics.push({
        key: `harm-${col.id}`,
        label: hLabel,
        x: cx,
        y: (hasHeadroomConflict ? -18 : -8.5) * safeZoom,
      });
    }

    if (col.notes.some((n) => n.tapped)) {
      badges.push({
        key: `tap-${col.id}`,
        label: 'T',
        x: cx,
        y: (hasHeadroomConflict ? -18 : -8.5) * safeZoom,
        kind: 'tap',
      });
    }
    const trillNote = col.notes.find((n) => n.trillFret !== undefined);
    if (trillNote) {
      badges.push({
        key: `trill-${col.id}`,
        label: `tr(${trillNote.trillFret})`,
        x: cx,
        y: -15 * safeZoom,
        kind: 'trill',
      });
    }
    const whammyNote = col.notes.find((n) => n.whammy);
    if (whammyNote?.whammy) {
      const wLabel =
        whammyNote.whammy === 'dive'
          ? 'w/bar ↘'
          : whammyNote.whammy === 'dip'
            ? 'w/bar ∨'
            : whammyNote.whammy === 'pre-dive'
              ? 'w/bar ↗'
              : 'flutter';
      badges.push({
        key: `whammy-${col.id}`,
        label: wLabel,
        x: cx,
        y: -16 * safeZoom,
        kind: 'whammy',
      });
    }
    const fadeNote = col.notes.find((n) => n.fade);
    if (fadeNote?.fade) {
      badges.push({
        key: `fade-${col.id}`,
        label: fadeNote.fade === 'in' ? '<' : fadeNote.fade === 'out' ? '>' : '<>',
        x: cx,
        y: -8.5 * safeZoom,
        kind: 'fade',
      });
    }
    const tremNote = col.notes.find((n) => n.tremoloPick);
    if (tremNote?.tremoloPick) {
      tremoloSlashes.push({
        key: `trem-${col.id}`,
        x: colCenterX(step),
        y: stringCenterY(tremNote.stringIndex) + 6 * safeZoom,
        count: tremNote.tremoloPick === '1/32' ? 3 : tremNote.tremoloPick === '1/16' ? 2 : 1,
      });
    }

    // 2. Vibrato (bold sawtooth ribbon spanning note sustain in headroom; wide vibrato is deeper)
    const vibNote = col.notes.find((n) => n.technique === 'v');
    if (vibNote) {
      const durSteps = Math.max(1, vibNote.durationSteps ?? 1);
      const prevColHasLegato =
        step > 0 &&
        bar.columns[step - 1]!.notes.some((n) => n.technique === 'h' || n.technique === 'p');
      const xStart = prevColHasLegato
        ? colCenterX(step) + 1.5 * safeZoom
        : Math.max(2, colCenterX(step) - colWidthAt(step) * 0.25);
      const lastDurStep = Math.min(steps - 1, step + durSteps - 1);
      const naturalEnd = colCenterX(lastDurStep) + colWidthAt(lastDurStep) * 0.42;
      const minEnd = xStart + 26 * safeZoom;
      const xEnd = Math.min(staffInnerWidthPx - 2, Math.max(naturalEnd, minEnd));
      const clampedStart = Math.max(2, Math.min(xStart, xEnd - 16 * safeZoom));
      vibratos.push({
        key: `vib-${col.id}`,
        wavePath: buildZigzagWavePath(
          clampedStart,
          xEnd,
          -11.5 * safeZoom,
          safeZoom,
          vibNote.vibratoKind === 'wide',
        ),
      });
    }

    // 3. Legato (H / P) slur arcs + bold headroom label
    const legatoNotes = col.notes.filter((n) => n.technique === 'h' || n.technique === 'p');
    for (const note of legatoNotes) {
      const target = findNextNoteOnString(bar.columns, step, note.stringIndex, nextBarFirstCol);
      // A slur belongs to its source. Never invent a destination beyond the score.
      if (!target) continue;
      const inset = rowHeightPx >= 20 ? Math.min(7, colWidthAt(step) * .23) : 1.5 * safeZoom;
      const x1 = colCenterX(step) + inset;
      const x2 = target.crossBar ? staffInnerWidthPx - 1 : colCenterX(target.step) - inset;
      const clearance = rowHeightPx >= 20 ? Math.max(5.2 * safeZoom, rowHeightPx * .43) : 5.2 * safeZoom;
      const yBase = stringCenterY(note.stringIndex) - clearance;
      const midX = (x1 + x2) / 2;
      const lift = Math.min(9.5 * safeZoom, Math.max(5.5 * safeZoom, (x2 - x1) * 0.26));
      const slurPath = `M ${x1.toFixed(1)} ${yBase.toFixed(1)} Q ${midX.toFixed(1)} ${(yBase - lift).toFixed(1)} ${x2.toFixed(1)} ${yBase.toFixed(1)}`;

      legatos.push({
        key: `leg-${col.id}-s${note.stringIndex}`,
        slurPath,
        label: note.technique === 'h' ? 'H' : 'P',
        labelX: midX,
        labelY: -8.5 * safeZoom,
      });
    }

    // 4. Slides: honor explicit GP8 `slideKind` or auto-infer connected / slide-in / slide-out
    const slideNotes = col.notes.filter((n) => n.technique === 's');
    for (const note of slideNotes) {
      const target = findNextNoteOnString(bar.columns, step, note.stringIndex, nextBarFirstCol);
      const durSteps = Math.max(1, note.durationSteps ?? 1);
      const yCenter = stringCenterY(note.stringIndex);
      const dy = 3.2 * safeZoom;
      const explicitKind = note.slideKind;

      const isConnectedSlide =
        (explicitKind === 'shift' || explicitKind === 'legato' || !explicitKind) &&
        target !== null &&
        target.note.fret !== note.fret &&
        !target.note.tied &&
        target.step <= step + durSteps + 1 &&
        !hasInterveningOtherStringNote(bar.columns, step, target.step, note.stringIndex);

      if (explicitKind === 'in-below' || explicitKind === 'in-above') {
        const endX = colCenterX(step) - estimateFretHalfWidth(note, safeZoom) - 1.2 * safeZoom;
        const startX = Math.max(0.5, endX - 8.5 * safeZoom);
        slides.push({
          key: `slide-${col.id}-s${note.stringIndex}`,
          kind: 'in',
          x1: startX,
          y1: explicitKind === 'in-above' ? yCenter - dy : yCenter + dy,
          x2: endX,
          y2: explicitKind === 'in-above' ? yCenter + dy * 0.65 : yCenter - dy * 0.65,
        });
      } else if (explicitKind === 'out-down' || explicitKind === 'out-up') {
        const startX = colCenterX(step) + estimateFretHalfWidth(note, safeZoom) + 1.5 * safeZoom;
        const endX = Math.min(staffInnerWidthPx - 1.5, startX + 8.5 * safeZoom);
        slides.push({
          key: `slide-${col.id}-s${note.stringIndex}`,
          kind: 'out',
          x1: startX,
          y1: explicitKind === 'out-up' ? yCenter + dy * 0.7 : yCenter - dy * 0.7,
          x2: endX,
          y2: explicitKind === 'out-up' ? yCenter - dy : yCenter + dy,
        });
      } else if (isConnectedSlide && target) {
        const startPad = (note.fret >= 10 || note.tied ? 5.8 : 3.8) * safeZoom;
        const endPad = (target.note.fret >= 10 || target.note.tied ? 5.8 : 3.8) * safeZoom;
        const rawX1 = colCenterX(step) + startPad;
        const rawX2 = target.crossBar
          ? staffInnerWidthPx - 1
          : colCenterX(target.step) - endPad;
        const midX = (rawX1 + rawX2) / 2;
        const halfSpan = Math.max(2.8 * safeZoom, (rawX2 - rawX1) / 2);
        const ascending = target.note.fret > note.fret;

        slides.push({
          key: `slide-${col.id}-s${note.stringIndex}`,
          kind: 'connect',
          x1: midX - halfSpan,
          y1: ascending ? yCenter + dy : yCenter - dy,
          x2: midX + halfSpan,
          y2: ascending ? yCenter - dy : yCenter + dy,
        });
        // Legato slide also gets a connecting slur arc
        if (explicitKind === 'legato') {
          const yBase = yCenter - 5.2 * safeZoom;
          const lift = Math.min(8 * safeZoom, Math.max(4.5 * safeZoom, halfSpan * 0.5));
          ties.push({
            key: `legslide-${col.id}-s${note.stringIndex}`,
            path: `M ${(midX - halfSpan).toFixed(1)} ${yBase.toFixed(1)} Q ${midX.toFixed(1)} ${(yBase - lift).toFixed(1)} ${(midX + halfSpan).toFixed(1)} ${yBase.toFixed(1)}`,
          });
        }
      } else if (step + durSteps >= steps && step > 0) {
        const startX = colCenterX(step) + estimateFretHalfWidth(note, safeZoom) + 1.5 * safeZoom;
        const endX = Math.min(staffInnerWidthPx - 1.5, startX + 8.5 * safeZoom);
        slides.push({
          key: `slide-${col.id}-s${note.stringIndex}`,
          kind: 'out',
          x1: startX,
          y1: yCenter - dy * 0.7,
          x2: endX,
          y2: yCenter + dy,
        });
      } else {
        const endX = colCenterX(step) - estimateFretHalfWidth(note, safeZoom) - 1.2 * safeZoom;
        const startX = Math.max(0.5, endX - 8.5 * safeZoom);
        slides.push({
          key: `slide-${col.id}-s${note.stringIndex}`,
          kind: 'in',
          x1: startX,
          y1: yCenter + dy,
          x2: endX,
          y2: yCenter - dy * 0.65,
        });
      }
    }

    // 5. Intra-bar ties
    const chordStrings = col.notes.map((n) => n.stringIndex);
    const maxChordStr = chordStrings.length > 1 ? Math.max(...chordStrings) : -1;

    for (const note of col.notes) {
      const stringY = stringCenterY(note.stringIndex);
      const halfW = estimateFretHalfWidth(note, safeZoom);
      const curveBelow = chordStrings.length > 1 && note.stringIndex === maxChordStr;

      const nextSameStr = findNextNoteOnString(bar.columns, step, note.stringIndex);
      if (nextSameStr && nextSameStr.note.tied && nextSameStr.note.fret === note.fret) {
        const isAdjacentStep = nextSameStr.step === step + 1;
        const xStart = isAdjacentStep
          ? colCenterX(step) + 1.5 * safeZoom
          : colCenterX(step) + halfW * 0.55;
        const nextHalfW = estimateFretHalfWidth(nextSameStr.note, safeZoom);
        const xEnd = isAdjacentStep
          ? Math.max(xStart + 6 * safeZoom, colCenterX(nextSameStr.step) - 1.5 * safeZoom)
          : Math.max(xStart + 5 * safeZoom, colCenterX(nextSameStr.step) - nextHalfW * 0.55);
        ties.push({
          key: `tie-mid-${col.id}-s${note.stringIndex}`,
          path: buildTieArcPath(xStart, xEnd, stringY, curveBelow, safeZoom),
        });
      }
    }
  }

  return { bends, legatos, vibratos, slides, ties, harmonics, badges, brushes, tremoloSlashes };
}
