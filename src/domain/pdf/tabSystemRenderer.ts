import type { TabBar } from '../tabModel';
import { measurePdfTextWidth, type PdfColor, type PdfPageCanvas } from './pdfWriter';
import {
  computeMeasureArticulations,
  computeTieArcs,
  type ArticulationItem,
  type LaidOutBar,
  type LaidOutSystem,
} from './tabRhythmLayout';
import { drawMeasureRhythmAndPalmMute, RHYTHM_ROW_HEIGHT } from './tabRhythmRenderer';

const STRING_SPACING = 7.4;
const HEADER_ROW_HEIGHT = 12;
const ARTICULATION_ROW_HEIGHT = 18;
const PM_ROW_HEIGHT = 10;
const SYSTEM_BOTTOM_GAP = 14;
const BAR_INNER_PAD_X = 6;
const TIME_SIG_INSET = 16;

const INK_DARK: PdfColor = [0.09, 0.09, 0.11];
const INK_MUTED: PdfColor = [0.36, 0.38, 0.43];
const STAFF_LINE_COLOR: PdfColor = [0.46, 0.48, 0.52];
const BARLINE_COLOR: PdfColor = [0.22, 0.24, 0.28];
const WHITE: PdfColor = [1, 1, 1];

function getStaffHeight(stringCount: number): number {
  return STRING_SPACING * Math.max(1, stringCount - 1);
}

/** Calculates the exact vertical height (in PDF points) required to render `system`. */
export function measureSystemHeight(system: LaidOutSystem): number {
  const headerH = system.hasSectionOrTempo ? HEADER_ROW_HEIGHT + 4 : HEADER_ROW_HEIGHT;
  const artH = system.hasArticulations ? ARTICULATION_ROW_HEIGHT : 0;
  const pmH = system.hasPalmMute ? PM_ROW_HEIGHT : 0;
  return headerH + artH + getStaffHeight(system.stringCount) + RHYTHM_ROW_HEIGHT + pmH + SYSTEM_BOTTOM_GAP;
}

/** Renders one complete engraved 4-, 5-, 6-, 7-, or 8-string TAB system onto `canvas` starting at `topY`. */
export function renderTabSystem(
  canvas: PdfPageCanvas,
  system: LaidOutSystem,
  leftX: number,
  topY: number,
): number {
  const headerH = system.hasSectionOrTempo ? HEADER_ROW_HEIGHT + 4 : HEADER_ROW_HEIGHT;
  const artH = system.hasArticulations ? ARTICULATION_ROW_HEIGHT : 0;
  const staffH = getStaffHeight(system.stringCount);
  const staffTopY = topY + headerH + artH;
  const staffBottomY = staffTopY + staffH;
  const totalWidth = system.clefWidth + system.bars.reduce((sum, b) => sum + b.width, 0);

  drawStaffLinesAndClef(canvas, system, leftX, staffTopY, staffH, totalWidth);

  let barX = leftX + system.clefWidth;
  for (const laidOut of system.bars) {
    renderMeasure(canvas, laidOut, system.stringCount, barX, topY, headerH, staffTopY, staffBottomY);
    barX += laidOut.width;
  }

  return topY + measureSystemHeight(system);
}

function drawStaffLinesAndClef(
  canvas: PdfPageCanvas,
  system: LaidOutSystem,
  leftX: number,
  staffTopY: number,
  staffH: number,
  totalWidth: number,
): void {
  const staffBottomY = staffTopY + staffH;

  for (let s = 0; s < system.stringCount; s++) {
    const y = staffTopY + s * STRING_SPACING;
    canvas.drawLine(leftX, y, leftX + totalWidth, y, { width: 0.55, color: STAFF_LINE_COLOR });
  }

  // Left outer barline spanning strictly from string 1 to the lowest string
  canvas.drawLine(leftX, staffTopY, leftX, staffBottomY, { width: 1.15, color: BARLINE_COLOR });

  // Vertical T / A / B clef scaled cleanly across any 4/5/6/7/8-string staff without overlap
  const tabX = leftX + 9.5;
  const centerY = staffTopY + staffH / 2;
  const tabFontSize = Math.min(9.2, Math.max(6.0, staffH * 0.27));
  const letterGap = Math.min(13, Math.max(tabFontSize * 1.02, staffH * 0.29));
  const baselineOffset = tabFontSize * 0.35;
  const padY = Math.min(2, staffH * 0.06);
  canvas.drawRect(tabX - 4.5, staffTopY + padY, 9, Math.max(4, staffH - padY * 2), { fill: WHITE });
  const tabLetters = ['T', 'A', 'B'] as const;
  const letterYs = [
    centerY - letterGap + baselineOffset,
    centerY + baselineOffset,
    centerY + letterGap + baselineOffset,
  ];
  for (let i = 0; i < 3; i++) {
    canvas.drawText(tabLetters[i]!, tabX, letterYs[i]!, {
      font: 'F2',
      size: tabFontSize,
      color: INK_DARK,
      align: 'center',
    });
  }

  if (system.systemIndex === 0) {
    const initialBeats = system.bars[0]?.bar.beats ?? 4;
    const initialBeatType = system.bars[0]?.bar.beatType ?? 4;
    drawTimeSignature(canvas, leftX + 24, staffTopY, staffH, initialBeats, initialBeatType);
  }
}

function drawTimeSignature(
  canvas: PdfPageCanvas,
  centerX: number,
  staffTopY: number,
  staffH: number,
  beats: number,
  beatType = 4,
): void {
  const midY = staffTopY + staffH / 2;
  const tsFontSize = Math.min(14, Math.max(9.2, staffH * 0.42));
  const boxH = Math.min(29, Math.max(16, staffH - 2));
  const numW = Math.max(
    measurePdfTextWidth(String(beats), 'F5', tsFontSize),
    measurePdfTextWidth(String(beatType), 'F5', tsFontSize),
  );
  const boxW = Math.max(11, numW + 2.5);
  const topBaseline = midY - Math.max(0.8, tsFontSize * 0.09);
  const bottomBaseline = midY + tsFontSize * 0.92;
  canvas.drawRect(centerX - boxW / 2, midY - boxH / 2, boxW, boxH, { fill: WHITE });
  canvas.drawText(String(beats), centerX, topBaseline, {
    font: 'F5',
    size: tsFontSize,
    color: INK_DARK,
    align: 'center',
  });
  canvas.drawText(String(beatType), centerX, bottomBaseline, {
    font: 'F5',
    size: tsFontSize,
    color: INK_DARK,
    align: 'center',
  });
}

function renderMeasure(
  canvas: PdfPageCanvas,
  laidOut: LaidOutBar,
  stringCount: number,
  barX: number,
  topY: number,
  headerH: number,
  staffTopY: number,
  staffBottomY: number,
): void {
  const { bar, width, showTimeSignature, isLastBarOfTrack, nextBarFirstCol } = laidOut;
  const barRightX = barX + width;

  drawMeasureHeader(canvas, bar, barX, topY + headerH - 3);
  if (showTimeSignature) {
    drawTimeSignature(
      canvas,
      barX + 9,
      staffTopY,
      staffBottomY - staffTopY,
      bar.beats ?? 4,
      bar.beatType ?? 4,
    );
  }

  const contentLeft = barX + BAR_INNER_PAD_X + (showTimeSignature ? TIME_SIG_INSET : 0);
  const contentWidth = Math.max(12, width - BAR_INNER_PAD_X * 2 - (showTimeSignature ? TIME_SIG_INSET : 0));
  const stepWidth = contentWidth / Math.max(1, bar.columns.length);
  const stepX = (step: number) => contentLeft + (step + 0.5) * stepWidth;

  drawTieArcs(canvas, bar, nextBarFirstCol, stringCount, barX, barRightX, staffTopY, stepX);
  drawArticulations(canvas, computeMeasureArticulations(bar), staffTopY, stepX, stepWidth);
  drawFretNumbers(canvas, bar, stringCount, staffTopY, stepX, stepWidth);
  drawMeasureRhythmAndPalmMute(
    canvas,
    bar,
    barX,
    width,
    staffTopY,
    staffBottomY,
    STRING_SPACING,
    stepX,
    stepWidth,
  );
  drawRightBarline(canvas, barRightX, staffTopY, staffBottomY, isLastBarOfTrack);
}

function drawMeasureHeader(canvas: PdfPageCanvas, bar: TabBar, barX: number, baselineY: number): void {
  const measureNum = String(bar.barNumber ?? bar.index + 1);
  canvas.drawText(measureNum, barX + 1, baselineY, {
    font: 'F3',
    size: 6.8,
    color: INK_MUTED,
  });

  let cursorX = barX + measurePdfTextWidth(measureNum, 'F3', 6.8) + 4.5;
  if (bar.section) {
    canvas.drawText(bar.section, cursorX, baselineY, {
      font: 'F1',
      size: 7.0,
      color: INK_MUTED,
    });
    cursorX += measurePdfTextWidth(bar.section, 'F1', 7.0) + 5;
  }

  if (bar.bpm) {
    canvas.drawQuarterNoteGlyph(cursorX, baselineY, 0.7, INK_MUTED);
    canvas.drawText(`= ${bar.bpm}`, cursorX + 6.4, baselineY, {
      font: 'F1',
      size: 7.0,
      color: INK_MUTED,
    });
  }
}

function drawRightBarline(
  canvas: PdfPageCanvas,
  barRightX: number,
  staffTopY: number,
  staffBottomY: number,
  isFinal: boolean,
): void {
  if (!isFinal) {
    canvas.drawLine(barRightX, staffTopY, barRightX, staffBottomY, { width: 0.75, color: BARLINE_COLOR });
    return;
  }
  canvas.drawLine(barRightX - 3.2, staffTopY, barRightX - 3.2, staffBottomY, {
    width: 0.75,
    color: BARLINE_COLOR,
  });
  canvas.drawLine(barRightX - 0.8, staffTopY, barRightX - 0.8, staffBottomY, {
    width: 2.2,
    color: INK_DARK,
  });
}

function drawFretNumbers(
  canvas: PdfPageCanvas,
  bar: TabBar,
  stringCount: number,
  staffTopY: number,
  stepX: (step: number) => number,
  stepWidth: number,
): void {
  const isCompactGrid = stepWidth < 11.5;
  for (let i = 0; i < bar.columns.length; i++) {
    const col = bar.columns[i]!;
    if (col.notes.length === 0) continue;
    const x = stepX(i);

    for (const note of col.notes) {
      if (note.stringIndex < 0 || note.stringIndex >= stringCount) continue;
      const lineY = staffTopY + note.stringIndex * STRING_SPACING;
      const label = note.tied ? `(${note.fret})` : String(note.fret);
      const baseSize = note.tied ? (isCompactGrid ? 5.8 : 6.8) : isCompactGrid ? 6.8 : 7.6;
      const textW = measurePdfTextWidth(label, 'F2', baseSize);
      const padX = isCompactGrid ? 0.55 : 1.1;
      canvas.drawRect(x - textW / 2 - padX, lineY - 3.2, textW + padX * 2, 6.4, { fill: WHITE });
      canvas.drawText(label, x, lineY + 2.3, {
        font: 'F2',
        size: baseSize,
        color: note.tied ? INK_MUTED : INK_DARK,
        align: 'center',
      });

      if (!note.tied && note.technique === 's') {
        const sx = x + textW / 2 + 1.5;
        canvas.drawLine(sx, lineY + 2.6, sx + 4.2, lineY - 2.6, { width: 0.85, color: INK_DARK });
      }
    }
  }
}

function drawTieArcs(
  canvas: PdfPageCanvas,
  bar: TabBar,
  nextBarFirstCol: TabBar['columns'][number] | undefined,
  stringCount: number,
  barX: number,
  barRightX: number,
  staffTopY: number,
  stepX: (step: number) => number,
): void {
  const arcs = computeTieArcs(bar, nextBarFirstCol, stringCount);
  for (const arc of arcs) {
    const y = staffTopY + arc.stringIndex * STRING_SPACING - 2.6;
    if (arc.kind === 'incoming') {
      const x2 = stepX(0) - 3.5;
      if (x2 > barX + 2) {
        canvas.drawQuadCurve(barX + 1, y - 0.8, (barX + x2) / 2, y - 4.4, x2, y, {
          width: 0.75,
          color: INK_MUTED,
        });
      }
    } else if (arc.kind === 'outgoing') {
      const x1 = stepX(arc.startStep) + 3.5;
      if (barRightX - x1 > 2) {
        canvas.drawQuadCurve(x1, y, (x1 + barRightX) / 2, y - 4.4, barRightX - 1, y - 0.8, {
          width: 0.75,
          color: INK_MUTED,
        });
      }
    } else {
      const rawX1 = stepX(arc.startStep);
      const rawX2 = stepX(arc.endStep);
      const inset = Math.min(3.5, Math.max(0.8, (rawX2 - rawX1) * 0.24));
      const x1 = rawX1 + inset;
      const x2 = rawX2 - inset;
      if (x2 > x1 + 1) {
        canvas.drawQuadCurve(x1, y, (x1 + x2) / 2, y - 4.6, x2, y, {
          width: 0.75,
          color: INK_MUTED,
        });
      }
    }
  }
}

function drawArticulations(
  canvas: PdfPageCanvas,
  items: readonly ArticulationItem[],
  staffTopY: number,
  stepX: (step: number) => number,
  stepWidth: number,
): void {
  const baseY = staffTopY - 3;
  for (const item of items) {
    const x = stepX(item.step);
    if (item.kind === 'bend') {
      canvas.drawQuadCurve(x + 1, baseY, x + 5.5, baseY - 1.5, x + 5.5, baseY - 8.5, {
        width: 0.85,
        color: INK_DARK,
      });
      canvas.drawPolyline(
        [
          [x + 3.5, baseY - 6.3],
          [x + 5.5, baseY - 9.2],
          [x + 7.5, baseY - 6.3],
        ],
        { width: 0.85, color: INK_DARK },
      );
      canvas.drawText('full', x + 5.5, baseY - 10.2, {
        font: 'F3',
        size: 5.4,
        color: INK_MUTED,
        align: 'center',
      });
    } else if (item.kind === 'vibrato') {
      const span = Math.max(8, Math.min(stepWidth * 0.9, 18));
      const startX = x - span / 2;
      const pts: Array<[number, number]> = [];
      const peaks = 6;
      for (let k = 0; k <= peaks; k++) {
        pts.push([startX + (span * k) / peaks, baseY - 4 + (k % 2 === 0 ? 1.5 : -1.5)]);
      }
      canvas.drawPolyline(pts, { width: 0.75, color: INK_DARK });
    } else {
      const label = item.kind === 'hammer' ? 'H' : 'P';
      if (item.endStep !== undefined) {
        const x2 = stepX(item.endStep);
        const midX = (x + x2) / 2;
        canvas.drawQuadCurve(x, baseY - 1.5, midX, baseY - 6.5, x2, baseY - 1.5, {
          width: 0.7,
          color: INK_MUTED,
        });
        canvas.drawText(label, midX, baseY - 5.5, {
          font: 'F2',
          size: 6.0,
          color: INK_DARK,
          align: 'center',
        });
      } else {
        canvas.drawText(label, x, baseY - 2.5, {
          font: 'F2',
          size: 6.2,
          color: INK_DARK,
          align: 'center',
        });
      }
    }
  }
}
