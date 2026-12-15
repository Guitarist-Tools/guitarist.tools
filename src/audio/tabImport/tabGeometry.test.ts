import { describe, expect, it, vi } from 'vitest';
import { PdfPageCanvas, serializePdfDocument } from '../../domain/pdf/pdfWriter';
import { generateTabPdf } from '../../domain/pdf/tabPdfGenerator';
import { structuredBarsToTabBars } from '../../domain/tabModel';
import { getTuningConfigByPresetId } from '../../domain/tuning';
import { importTabPdf, previewVectorPdf } from '../pdfTabImporter';
import * as geometry from './rasterTabGeometry';
import { detectTabSystemsInRgba, getStringGuideStyles } from '../tabImageAnnotator';
import { parsePdfTabLocally } from './localPdfTabEngine';
import { detectAllStaffSystemsInGray } from './rasterTabGeometry';
import { extractBarsFromGrayscaleSystem } from './rasterTabOmr';
import { extractVectorLinesFromOps } from './vectorPdfPaths';
import { measureHeader } from './vectorPdfRhythm';
import { buildAnnotatedChunksFromCanvas, formatLocalOmrDraft } from './visionContextBuilder';

function vectorPdf(id: string, printed?: string) {
  const tuning = getTuningConfigByPresetId(id)!;
  const n = tuning.stringCount;
  const bars = structuredBarsToTabBars([{
    steps: 8,
    notes: [
      { s: n, f: 0, t: 0, d: 2 }, { s: n - 1, f: 2, t: 0, d: 2 },
      { s: 1, f: 3, t: 2, d: 2 }, { s: 2, f: 4, t: 4, d: 4 },
    ],
  }], tuning);
  const { bytes } = generateTabPdf({
    title: 'Low chord', artist: 'Study', bpm: 120, guitarTuning: tuning, tuning: printed,
    tracks: [{ name: 'Rhythm', bpm: 120, guitarTuning: tuning, bars }],
  });
  return { bytes, tuning };
}

describe('vector TAB geometry', () => {
  it.each(['4-bass-drop-d', '5-bass-standard', '6-drop-c', '7-drop-a', '8-f-standard'])(
    'reimports %s with both bottom notes and no false frets from the meter', async id => {
      const { bytes, tuning } = vectorPdf(id);
      const result = await parsePdfTabLocally(bytes, undefined, undefined, { vectorOnly: true });
      const n = tuning.stringCount;
      expect(result?.tuning).toEqual(tuning);
      expect(result?.ascii.split('\n')).toHaveLength(n);
      expect(result?.bars).toHaveLength(1);
      expect(result?.vectorDiagnostics?.timing).toBe('spacing');
      expect(result!.bars[0]!.columns.flatMap(c => c.notes.map(n => [c.stepInBar, n.durationSteps])))
        .toEqual([[0, 2], [0, 2], [2, 2], [4, 4]]);
      const notes = result!.bars[0]!.columns.flatMap(c => c.notes);
      expect(notes.map(note => [note.stringIndex + 1, note.fret, note.midiNote])).toEqual([
        [n, 0, tuning.midiNotes[n - 1]], [n - 1, 2, tuning.midiNotes[n - 2]! + 2],
        [1, 3, tuning.midiNotes[0]! + 3], [2, 4, tuning.midiNotes[1]! + 4],
      ]);
    },
  );

  it.each(['5-bass-standard', '7-standard', '8-standard'])(
    'recognizes %s from the staff and frets alone', async id => {
      const { bytes, tuning } = vectorPdf(id, 'unspecified');
      const result = await parsePdfTabLocally(bytes, undefined, undefined, { vectorOnly: true });
      expect(result?.tuning).toEqual(tuning);
    },
  );

  it('honors a selected tuning and declines a conflicting count rather than losing notes', async () => {
    const { bytes } = vectorPdf('8-f-standard');
    const tuning = getTuningConfigByPresetId('8-drop-e')!;
    const result = await parsePdfTabLocally(bytes, undefined, undefined, { tuning, vectorOnly: true });
    const notes = result!.bars.flatMap(b => b.columns.flatMap(c => c.notes));
    expect(notes.find(n => n.stringIndex === 7)?.midiNote).toBe(28);
    expect(result!.ascii.split('\n').at(-1)).toMatch(/^E\s*\|/);
    expect(await parsePdfTabLocally(bytes, undefined, undefined, {
      tuning: getTuningConfigByPresetId('6-standard')!, vectorOnly: true,
    })).toBeNull();
  });

  it('ignores paired 5-line notation staves in dual-staff 6-string guitar and 5-string bass vector PDFs', async () => {
    // Dual-staff 6-string guitar: 5-line treble notation with 2 fingering digits above 6-line TAB
    const guitarPage = new PdfPageCanvas();
    guitarPage.drawText('Tuning: Standard E', 20, 40, { font: 'F1', size: 11 });
    for (let i = 0; i < 5; i++) guitarPage.drawLine(50, 80 + i * 6, 550, 80 + i * 6, { width: 0.5 });
    guitarPage.drawText('1', 140, 82, { font: 'F2', size: 6 });
    guitarPage.drawText('3', 260, 88, { font: 'F2', size: 6 });
    for (let i = 0; i < 6; i++) guitarPage.drawLine(50, 150 + i * 7, 550, 150 + i * 7, { width: 0.6 });
    guitarPage.drawLine(50, 150, 50, 185, { width: 0.8 });
    guitarPage.drawLine(550, 150, 550, 185, { width: 0.8 });
    guitarPage.drawText('0', 100, 187, { font: 'F2', size: 7 });
    guitarPage.drawText('2', 160, 180, { font: 'F2', size: 7 });
    guitarPage.drawText('3', 220, 173, { font: 'F2', size: 7 });
    guitarPage.drawText('5', 280, 166, { font: 'F2', size: 7 });
    guitarPage.drawText('7', 340, 159, { font: 'F2', size: 7 });
    guitarPage.drawText('8', 400, 152, { font: 'F2', size: 7 });

    const guitarBytes = new Uint8Array(
      serializePdfDocument([guitarPage], { title: 'Dual Guitar', creator: 'Test', producer: 'Test' }),
    );
    const guitarResult = await parsePdfTabLocally(guitarBytes, undefined, undefined, { vectorOnly: true });
    expect(guitarResult?.tuning).toEqual(getTuningConfigByPresetId('6-standard'));
    expect(guitarResult?.bars).toHaveLength(1);
    expect(guitarResult?.bars[0]!.columns.flatMap((c) => c.notes)).toHaveLength(6);

    // Dual-staff 5-string bass: 5-line bass notation with stacked 4/4 time sig above 5-line bass TAB
    const bassPage = new PdfPageCanvas();
    bassPage.drawText('Tuning: 5-String Bass Standard B', 20, 40, { font: 'F1', size: 11 });
    for (let i = 0; i < 5; i++) bassPage.drawLine(50, 80 + i * 6, 550, 80 + i * 6, { width: 0.5 });
    bassPage.drawText('4', 70, 86, { font: 'F2', size: 7 });
    bassPage.drawText('4', 70, 98, { font: 'F2', size: 7 });
    for (let i = 0; i < 5; i++) bassPage.drawLine(50, 150 + i * 8, 550, 150 + i * 8, { width: 0.6 });
    bassPage.drawLine(50, 150, 50, 182, { width: 0.8 });
    bassPage.drawLine(550, 150, 550, 182, { width: 0.8 });
    bassPage.drawText('0', 120, 184, { font: 'F2', size: 7 });
    bassPage.drawText('3', 220, 176, { font: 'F2', size: 7 });
    bassPage.drawText('5', 320, 168, { font: 'F2', size: 7 });

    const bassBytes = new Uint8Array(
      serializePdfDocument([bassPage], { title: 'Dual Bass', creator: 'Test', producer: 'Test' }),
    );
    const bassResult = await parsePdfTabLocally(bassBytes, undefined, undefined, {
      tuning: getTuningConfigByPresetId('5-bass-standard')!,
      vectorOnly: true,
    });
    expect(bassResult?.tuning).toEqual(getTuningConfigByPresetId('5-bass-standard'));
    expect(bassResult?.bars).toHaveLength(1);
    expect(bassResult?.bars[0]!.columns.flatMap((c) => c.notes)).toHaveLength(3);
  });

  it('reuses a local preview for the same file and string count, including null previews, and re-tunes synchronously', async () => {
    const { bytes, tuning } = vectorPdf('8-f-standard');
    const file = new File([new Uint8Array(bytes)], 'score.pdf', { type: 'application/pdf' });
    const read = vi.spyOn(file, 'arrayBuffer');
    const vectorPreview = await previewVectorPdf(file, tuning, new AbortController().signal);
    const result = await importTabPdf(file, { tuning, vectorPreview, provider: 'openai' });
    expect(result).toBe(vectorPreview.result);
    expect(result.method).toBe('local-vector-pdf');
    expect(result).not.toHaveProperty('meanConfidence');
    expect(result).not.toHaveProperty('lowConfidenceCount');
    expect(read).toHaveBeenCalledTimes(1);

    // Same string count (8 -> 8): re-tunes MIDI and ASCII synchronously without re-parsing the PDF.
    const manual = getTuningConfigByPresetId('8-drop-e')!;
    const adjusted = await importTabPdf(file, { tuning: manual, vectorPreview });
    expect(adjusted.tuning).toEqual(manual);
    expect(adjusted.bars[0]!.columns[0]!.notes.find(n => n.stringIndex === 7)?.midiNote).toBe(28);
    expect(adjusted.ascii.split('\n').at(-1)).toMatch(/^E\s*\|/);
    expect(read).toHaveBeenCalledTimes(1);

    // Different string count invalidates the cached preview and re-parses.
    const six = getTuningConfigByPresetId('6-standard')!;
    await expect(importTabPdf(file, { tuning: six, vectorPreview })).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(3);

    // Cached null preview skips re-running vector extraction and goes straight to local text fallback.
    const blankBytes = serializePdfDocument([new PdfPageCanvas()], { title: 'Empty', creator: 'T', producer: 'T' });
    const blankFile = new File([new Uint8Array(blankBytes)], 'empty.pdf', { type: 'application/pdf' });
    const blankRead = vi.spyOn(blankFile, 'arrayBuffer');
    await expect(importTabPdf(blankFile, {
      tuning: six, vectorPreview: { file: blankFile, tuning: six, result: null },
    })).rejects.toThrow(/API key/i);
    expect(blankRead).toHaveBeenCalledTimes(1);

    const second = new File([new Uint8Array(bytes)], file.name);
    expect(await importTabPdf(second, { tuning, vectorPreview })).not.toBe(result);
    await expect(importTabPdf(file, { tuning, vectorPreview, signal: AbortSignal.abort() }))
      .rejects.toMatchObject({ name: 'AbortError' });
    await expect(previewVectorPdf(file, tuning, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('handles bottom-up TAB clefs, tight beat-1 notes, narrow-bar clamping, and opening power chords', async () => {
    const page = new PdfPageCanvas();
    for (let s = 0; s < 6; s++) page.drawLine(50, 100 + s * 8, 370, 100 + s * 8, { width: 0.6 });
    page.drawLine(50, 100, 50, 140, { width: 0.8 });
    page.drawLine(370, 100, 370, 140, { width: 0.8 });
    // Bottom-up TAB clef emission order (B, A, T) plus beat-1 note placed closely after clef.
    page.drawText('B', 56, 134, { font: 'F2', size: 8 });
    page.drawText('A', 56, 122, { font: 'F2', size: 8 });
    page.drawText('T', 56, 110, { font: 'F2', size: 8 });
    // Tall fret font (10pt > 1.2 * 8pt gap) with opening stacked power chord (5 over 4).
    const frets: Array<[string, number, number]> = [
      ['5', 66, 134], ['4', 66, 142], ['7', 130, 134], ['5', 130, 142],
      ['8', 194, 134], ['7', 258, 134], ['5', 322, 134],
    ];
    for (const [f, x, y] of frets) page.drawText(f, x, y, { font: 'F2', size: 10 });
    const bytes = serializePdfDocument([page], { title: 'Clef & Power Chord', creator: 'T', producer: 'T' });
    const result = await parsePdfTabLocally(bytes, undefined, undefined, { vectorOnly: true });
    const notes = result!.bars[0]!.columns.flatMap(c => c.notes.map(n => [n.stringIndex + 1, n.fret]));
    expect(notes).toEqual([[5, 5], [6, 4], [5, 7], [6, 5], [5, 8], [5, 7], [5, 5]]);

    // Narrow bar with time signature clamps left strictly below bx1 while excluding meter tokens.
    const staffYs = [140, 132, 124, 116, 108, 100];
    const upper = { str: '4', x: 58, y: 126, w: 6, h: 12 };
    const lower = { str: '4', x: 58, y: 112, w: 6, h: 12 };
    const header = measureHeader([upper, lower], staffYs, 8, 50, 70, { beats: 4, beatType: 4 }, 7);
    expect(header.left).toBe(50);
    expect(header.meter).toEqual({ beats: 4, beatType: 4 });
    expect(header.headerTokens.has(upper)).toBe(true);
    expect(header.headerTokens.has(lower)).toBe(true);
  });

  it('expands 1-element/RTL dashed strokes, barline-crossing P.M. dashes, and ignores standalone white masks', async () => {
    const ops = {
      constructPath: 1, moveTo: 2, lineTo: 3, rectangle: 4, transform: 5, save: 6, restore: 7,
      setFillRGBColor: 8, setDash: 9, fill: 10, eoFill: 11, stroke: 12,
    };
    const lines = extractVectorLinesFromOps(
      [ops.setDash, ops.constructPath, ops.setFillRGBColor, ops.rectangle, ops.fill, ops.rectangle, ops.stroke],
      [
        [[4], 0],
        [[ops.moveTo, ops.lineTo], [200, 100, 160, 100]],
        ['#ffffff'],
        [50, 100, 1.5, 40], [],
        [90, 100, 1.5, 40], [],
      ],
      ops,
    );
    const dashes = lines.filter(l => l.y0 === 100 && l.y1 === 100);
    expect(dashes).toHaveLength(5);
    expect(dashes[0]).toEqual({ x0: 160, y0: 100, x1: 164, y1: 100 });
    expect(lines.filter(l => l.x0 === l.x1)).toHaveLength(1);
    expect(lines.find(l => l.x0 === l.x1)?.x0).toBeCloseTo(90.75);

    // Barline-crossing P.M. dash extends past bx1 into the next bar margin and still marks the last note.
    const page = new PdfPageCanvas();
    for (let s = 0; s < 6; s++) page.drawLine(50, 100 + s * 8, 250, 100 + s * 8, { width: 0.6 });
    for (const bx of [50, 170, 250]) page.drawLine(bx, 100, bx, 140, { width: 0.8 });
    page.drawText('P.M.', 72, 92, { font: 'F1', size: 7 });
    for (const x of [95, 115, 135, 155, 168]) page.drawLine(x, 89, x + 8, 89, { width: 0.6 });
    for (const x of [80, 120, 160]) page.drawText('0', x, 142, { font: 'F2', size: 7 });
    page.drawText('2', 210, 142, { font: 'F2', size: 7 });
    const bytes = serializePdfDocument([page], { title: 'Cross Bar PM', creator: 'T', producer: 'T' });
    const result = await parsePdfTabLocally(bytes, undefined, undefined, { vectorOnly: true });
    expect(result!.bars[0]!.columns.flatMap(c => c.notes.map(n => n.technique))).toEqual(['pm', 'pm', 'pm']);
  });

  it('distinguishes clef masks from a real silent measure at the start of a continuation', async () => {
    const tuning = getTuningConfigByPresetId('8-drop-e')!;
    const meters = [
      [5, 4, 10], [6, 8, 12], [7, 8, 14], [4, 4, 8], [4, 4, 8],
      [4, 4, 8], [4, 4, 8], [4, 4, 8], [4, 4, 8],
    ] as const;
    const bars = structuredBarsToTabBars(meters.map(([beats, beatType, steps], i) => ({
      beats, beatType, steps,
      notes: i === 7 ? [] : [0, 2, 4, 6].map((t, f) => ({
        s: f === 3 ? 2 : 8, f, t, d: f === 3 ? steps - t : 2,
      })),
    })), tuning);
    const { bytes } = generateTabPdf({
      title: 'Changing meter', guitarTuning: tuning, tracks: [{ bpm: 96, guitarTuning: tuning, bars }],
    });
    const result = await parsePdfTabLocally(bytes, undefined, undefined, { vectorOnly: true });
    const events = (score: typeof bars) => score.map(bar => [
      bar.beats ?? 4, bar.beatType ?? 4,
      ...bar.columns.flatMap(c => c.notes.map(n => [
        n.fret, c.stepInBar / bar.stepsPerBar, n.durationSteps! / bar.stepsPerBar, n.technique,
      ])),
    ]);
    expect(events(result!.bars)).toEqual(events(bars));
    expect(result?.vectorDiagnostics).toEqual({
      timing: 'spacing', irregularGridBars: [8], uncertainLayoutPages: [],
    });
  });

  it('reports pages without staves or barlines and measures with unevenly spaced glyphs', async () => {
    const page = new PdfPageCanvas();
    for (let s = 0; s < 6; s++) page.drawLine(40, 80 + s * 8, 380, 80 + s * 8, { width: 1 });
    for (const x of [61, 92, 137, 160, 208, 290, 349]) {
      page.drawText('3', x, 122, { font: 'F2', size: 7 });
    }
    const bytes = serializePdfDocument([new PdfPageCanvas(), page], {
      title: 'No boundaries', creator: 'Artist', producer: 'Test',
    });
    const result = await parsePdfTabLocally(bytes, undefined, undefined, { vectorOnly: true });
    expect(result?.bars).toHaveLength(1);
    expect(result?.vectorDiagnostics).toEqual({
      timing: 'spacing', irregularGridBars: [1], uncertainLayoutPages: [1, 2],
    });
  });
});

// Draw two open frets and a double beam at the bottom of a scalable staff.
function rasterStaff(count: number) {
  const width = 460;
  const height = 450;
  const ys = Array.from({ length: count }, (_, i) => 50 + i * 28);
  const gray = new Uint8Array(width * height).fill(255);
  for (const y of ys) gray.fill(130, y * width + 20, y * width + width - 20);
  for (const y of ys.slice(-2)) {
    for (let row = -11; row < 11; row++) {
      for (let x = -8; x < 8; x++) {
        const radius = Math.hypot((x + 0.5) / 6, (row + 0.5) / 9);
        gray[(y + row) * width + 200 + x] = radius >= 0.55 && radius <= 1.05 ? 0 : 255;
      }
    }
  }
  const bottom = ys.at(-1)!;
  for (const y of [bottom + 43, bottom + 55]) {
    for (let j = 0; j < 4; j++) gray.fill(0, (y + j) * width + 175, (y + j) * width + 225);
  }
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < gray.length; i++) rgba.fill(gray[i]!, i * 4, i * 4 + 3);
  return { width, height, gray, rgba, ys };
}

describe('raster TAB geometry', () => {
  it.each([4, 5, 6, 7, 8] as const)('keeps all %i lines, the bottom chord and its beams', count => {
    const { width, height, gray, rgba, ys } = rasterStaff(count);
    const hint = count === 5 ? 5 : undefined;
    const [system] = detectTabSystemsInRgba(rgba, width, height, hint);
    expect(system?.lineYs).toEqual(ys);
    expect(system?.cropBottomY).toBeGreaterThan(ys.at(-1)! + 60);
    const result = extractBarsFromGrayscaleSystem(gray, width, height, 1, hint);
    expect(result.bars[0]?.steps).toBe(16);
    expect(formatLocalOmrDraft(result.bars)).toBe(`Bar 1: ${count - 1}:0+${count}:0`);
  });

  it('counts only classified glyphs in the scan confidence sample', () => {
    const { width, height, gray } = rasterStaff(6);
    const measured = extractBarsFromGrayscaleSystem(gray, width, height);
    expect(measured.glyphCount).toBe(2);
    expect(measured.confidenceSum).toBeGreaterThan(0);
    const parens = vi.spyOn(geometry, 'isSingleStringParen').mockReturnValue(true);
    try {
      const unmeasured = extractBarsFromGrayscaleSystem(gray, width, height);
      expect(parens).toHaveBeenCalled();
      expect(unmeasured).toMatchObject({ glyphCount: 0, confidenceSum: 0, lowConfidenceCount: 0 });
    } finally {
      parens.mockRestore();
    }
  });

  it.each([5, 9])('does not extract a smaller staff from an unsupported or ambiguous %i-line group', count => {
    const { width, height, gray, rgba } = rasterStaff(count);
    expect(detectTabSystemsInRgba(rgba, width, height)).toEqual([]);
    expect(detectAllStaffSystemsInGray(gray, width, height)).toEqual([]);
  });

  it('uses tuning-specific labels, avoids duplicate light-mode readbacks, and omits misleading OMR on conflicts', () => {
    const guides = getStringGuideStyles(getTuningConfigByPresetId('8-drop-e')!);
    expect(guides.map(s => s.label)).toEqual(['1:e', '2:B', '3:G', '4:D', '5:A', '6:E', '7:B', '8:E']);
    const { width, height, rgba } = rasterStaff(8);
    const getImageData = vi.fn(() => ({ data: rgba }));
    const canvas = {
      width, height,
      getContext: () => ({ getImageData }),
      toDataURL: () => 'data:image/png;base64,original',
    } as unknown as HTMLCanvasElement;
    const chunks = buildAnnotatedChunksFromCanvas(canvas, 1, 2, 'p.1', getTuningConfigByPresetId('6-standard')!);
    expect(getImageData).toHaveBeenCalledOnce();
    expect(chunks[0]?.base64Png).toBe('original');
    expect(chunks[0]?.omrContext).toBeUndefined();
  });

  it('releases inverted dark-mode and annotated intermediate canvases after building chunks', () => {
    const { width, height, rgba } = rasterStaff(6);
    const darkRgba = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      darkRgba[i] = 255 - rgba[i]!;
      darkRgba[i + 1] = 255 - rgba[i + 1]!;
      darkRgba[i + 2] = 255 - rgba[i + 2]!;
      darkRgba[i + 3] = 255;
    }
    const created: Array<{ width: number; height: number }> = [];
    vi.stubGlobal('document', {
      createElement: () => {
        let pixels: Uint8ClampedArray = darkRgba.slice();
        const el = {
          width: 0,
          height: 0,
          getContext: () => ({
            drawImage: vi.fn(),
            fillRect: vi.fn(),
            fillText: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            stroke: vi.fn(),
            getImageData: () => ({ data: pixels }),
            putImageData: (img: { data: Uint8ClampedArray }) => { pixels = img.data; },
          }),
          toDataURL: () => 'data:image/png;base64,Y2h1bms=',
        };
        created.push(el);
        return el;
      },
    });
    try {
      const rawCanvas = {
        width, height,
        getContext: () => ({ getImageData: () => ({ data: darkRgba }) }),
      } as unknown as HTMLCanvasElement;
      const chunks = buildAnnotatedChunksFromCanvas(rawCanvas, 1, 2, 'p.1', getTuningConfigByPresetId('6-standard')!);
      expect(chunks).toHaveLength(1);
      expect(created.length).toBeGreaterThanOrEqual(2);
      for (const tempCanvas of created) {
        expect(tempCanvas.width).toBe(0);
        expect(tempCanvas.height).toBe(0);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('drops tighter 5-line notation staves when paired with wider 5-line bass TAB staves', () => {
    const width = 460;
    const height = 450;
    const gray = new Uint8Array(width * height).fill(255);
    // 5-line notation staff (gap = 12)
    for (let i = 0; i < 5; i++) gray.fill(130, (40 + i * 12) * width + 20, (40 + i * 12) * width + width - 20);
    // 5-line bass TAB staff (gap = 24)
    const tabYs = Array.from({ length: 5 }, (_, i) => 170 + i * 24);
    for (const y of tabYs) gray.fill(130, y * width + 20, y * width + width - 20);
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < gray.length; i++) rgba.fill(gray[i]!, i * 4, i * 4 + 3);

    const graySystems = detectAllStaffSystemsInGray(gray, width, height, 5);
    expect(graySystems).toHaveLength(1);
    expect(graySystems[0]?.staffYs).toEqual(tabYs);

    const rgbaSystems = detectTabSystemsInRgba(rgba, width, height, 5);
    expect(rgbaSystems).toHaveLength(1);
    expect(rgbaSystems[0]?.lineYs).toEqual(tabYs);
  });
});
