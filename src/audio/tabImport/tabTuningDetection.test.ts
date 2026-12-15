import { afterEach, describe, expect, it, vi } from 'vitest';
import { PdfPageCanvas, serializePdfDocument } from '../../domain/pdf/pdfWriter';
import { barsToAsciiTab, parseAsciiTabToBars, structuredBarsToTabBars } from '../../domain/tabModel';
import { ALL_TUNING_PRESETS, formatTuningSummary, getTuningConfigByPresetId } from '../../domain/tuning';
import { extractPdfHeaderMeta, joinPdfTextItemsByLine, parseTuningLineFromText } from './pdfXObjectExtractor';
import { createPdfLoadingTask } from './localPdfTabEngine';
import { detectTabTuning, renderTabTuningCrop } from './tabTuningDetection';
import * as detection from './tabTuningDetection';
import * as provider from './tabAiProvider';
import { readTabHeader } from './tabAiTuning';
import * as vision from './visionContextBuilder';

describe('printed tuning evidence', () => {
  it('reads the app’s own PDF header for every guitar and bass preset', () => {
    for (const preset of ALL_TUNING_PRESETS) {
      const original = getTuningConfigByPresetId(preset.id)!;
      const header = 'Tuning: ' + formatTuningSummary(original) + ' · Time: 4/4';
      expect(parseTuningLineFromText(header), header).toEqual(original);
    }
  });

  it.each([
    ['F B♭ E♭ A♭ D♭ G♭ B♭ E♭', '8-f-standard'],
    ['Tuning: B♭-E♭-A♭-D♭-G♭-B♭-E♭', '7-bb-standard'],
    ['Tuning: C♯ G♯ C♯ F♯ A♯ D♯', '6-drop-db'],
    ['Tuning: Standard E', '6-standard'],
    ['Tuning: E Standard', '6-standard'],
    ['Tuning: 8-string E Standard', '8-e-standard'],
    ['Tuning: F Standard', '8-f-standard'],
    ['Tuning: 7-string Drop A', '7-drop-a'],
    ['Tuning: DADGAD', '6-dadgad'],
    ['Tuning: high to low: EBGDAE', '6-standard'],
    ['Tuning: Standard E · Intro: C G D A', '6-standard'],
    ['Tuning: high to low: E B G D A E B F#', '8-standard'],
    ['Tuning: G2 D2 A1 E1 B0', '5-bass-standard'],
    ['Tuning: B0 E1 A1 D2 G2 C3', '6-bass-standard'],
  ])('normalizes %s in physical string order', (header, preset) => {
    expect(parseTuningLineFromText(header)).toEqual(getTuningConfigByPresetId(preset));
  });

  it('honors explicit Guitar and Bass keywords regardless of active workspace instrument', () => {
    expect(parseTuningLineFromText('Tuning: Guitar Standard E', 'bass')).toEqual(getTuningConfigByPresetId('6-standard'));
    expect(parseTuningLineFromText('Tuning: Guitar Drop D', 'bass')).toEqual(getTuningConfigByPresetId('6-drop-d'));
    expect(parseTuningLineFromText('Tuning: Standard E', 'bass')).toEqual(getTuningConfigByPresetId('4-bass-standard'));
    expect(parseTuningLineFromText('Tuning: E Standard', 'bass')).toEqual(getTuningConfigByPresetId('4-bass-standard'));
    expect(parseTuningLineFromText('Tuning: Bass Drop D', 'guitar')).toEqual(getTuningConfigByPresetId('4-bass-drop-d'));
  });

  it('preserves unusual explicit octaves rather than forcing a similar preset', () => {
    expect(parseTuningLineFromText('Tuning: E1 A2 D3 G3 B3 E4')).toEqual({
      presetId: 'custom', stringCount: 6, midiNotes: [64, 59, 55, 50, 45, 28],
    });
  });

  it.each([
    'Meshuggah – 8-string study',
    'FADE TO BLACK',
    'DEAD SKIN MASK',
    'FACE DOWN',
    'FACADE',
    'BEAD',
    'Intro (A D E A)',
    'Tuning: B E A',
    'Tuning: C F Bb Eb Ab Db Gb Bb Eb',
    'Tuning: E A D G B E##',
    'Tuning: E A D G B End',
    'Tuning: B0 E A D G',
    'Tuning: A0 D1 G1 C7',
    'Tuning: E A D G B E | Tuning: D A D G B E',
  ])('does not assume a tuning from %s', text => {
    expect(parseTuningLineFromText(text)).toBeUndefined();
  });

  it('joins PDF text items across Y breaks so named tuning headers stay separate from frets below', async () => {
    const joined = joinPdfTextItemsByLine([
      { str: 'Tuning: 7-string Drop A', transform: [1, 0, 0, 1, 20, 740] },
      { str: '0', transform: [1, 0, 0, 1, 120, 620] },
      { str: '6', transform: [1, 0, 0, 1, 220, 610] },
    ]);
    expect(joined).toBe('Tuning: 7-string Drop A · 0 · 6');
    expect(parseTuningLineFromText(joined)).toEqual(getTuningConfigByPresetId('7-drop-a'));

    const bytes = serializePdfDocument([staff(7, 'Tuning: 7-string Drop A')], { title: 'Drop A', creator: 'Test', producer: 'Test' });
    const { loadingTask } = await createPdfLoadingTask(new Uint8Array(bytes));
    try {
      const meta = await extractPdfHeaderMeta(await loadingTask.promise);
      expect(meta.tuning).toEqual(getTuningConfigByPresetId('7-drop-a'));
    } finally {
      await loadingTask.destroy();
    }
  });

  it('keeps both D strings in Drop D through ASCII conversion', () => {
    const tuning = getTuningConfigByPresetId('6-drop-d')!;
    const bars = structuredBarsToTabBars([{ steps: 8, notes: [{ s: 4, t: 0, f: 0 }, { s: 6, t: 0, f: 0 }] }], tuning);
    const notes = parseAsciiTabToBars(barsToAsciiTab(bars, tuning), tuning)[0]!.columns[0]!.notes;
    expect(notes.map(n => [n.stringIndex, n.midiNote])).toEqual([[3, 50], [5, 38]]);
  });
});

function asPdf(...pages: PdfPageCanvas[]) {
  const bytes = serializePdfDocument(pages, { title: 'Study', creator: 'Test', producer: 'Test' });
  return new File([new Uint8Array(bytes)], 'study.pdf', { type: 'application/pdf' });
}

function staff(count: number, header?: string) {
  const page = new PdfPageCanvas();
  if (header) page.drawText(header, 20, 50, { font: 'F1', size: 12 });
  for (let i = 0; i < count; i++) page.drawLine(50, 100 + i * 10, 550, 100 + i * 10, { width: 0.6 });
  page.drawText('0', 120, 102 + (count - 1) * 10, { font: 'F2', size: 8 });
  page.drawText('6', 220, 102 + (count - 2) * 10, { font: 'F2', size: 8 });
  return page;
}

describe('local file preflight', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('looks past a cover page and reports a count without inventing pitches or making an API call', async () => {
    const network = vi.spyOn(globalThis, 'fetch');
    expect(await detectTabTuning(asPdf(new PdfPageCanvas(), staff(8)), 'guitar'))
      .toEqual({ vector: true, stringCount: 8, source: 'staff', staffPage: 2, sourcePage: 2 });
    expect(network).not.toHaveBeenCalled();
  });

  it('combines matching header and staff, and flags mismatches with the observed line count', async () => {
    const header = 'Tuning: 8-String Standard F# (F# B E A D G B E)';
    expect(await detectTabTuning(asPdf(staff(8, header)), 'guitar')).toEqual({
      vector: true, stringCount: 8, source: 'header', sourcePage: 1, tuning: getTuningConfigByPresetId('8-standard'),
    });
    expect(await detectTabTuning(asPdf(staff(7, header)), 'guitar')).toEqual({
      vector: true, conflict: true, stringCount: 7, source: 'header', sourcePage: 1,
      candidate: getTuningConfigByPresetId('8-standard'),
    });
  });

  it('separates a named tuning from the fret numbers below it', async () => {
    expect(await detectTabTuning(asPdf(new PdfPageCanvas(), staff(7, 'Tuning: 7-string Drop A')), 'guitar')).toEqual({
      vector: true, stringCount: 7, staffPage: 2, source: 'header', sourcePage: 2,
      tuning: getTuningConfigByPresetId('7-drop-a'),
    });
  });

  it('distinguishes a tuning printed on the cover from the first playable page', async () => {
    const cover = new PdfPageCanvas();
    cover.drawText('Tuning: 7-string Drop A', 20, 50, { font: 'F1', size: 12 });
    expect(await detectTabTuning(asPdf(cover, staff(7)), 'guitar')).toEqual({
      vector: true, stringCount: 7, staffPage: 2, source: 'header', sourcePage: 1,
      tuning: getTuningConfigByPresetId('7-drop-a'),
    });
  });

  it('keeps the observed count but no candidate when two pages give different tunings', async () => {
    const cover = new PdfPageCanvas();
    cover.drawText('Tuning: D A D G B E', 20, 50, { font: 'F1', size: 12 });
    expect(await detectTabTuning(asPdf(cover, staff(6, 'Tuning: E A D G B E')), 'guitar')).toEqual({
      vector: true, conflict: true, stringCount: 6, staffPage: 2, source: 'staff', sourcePage: 2,
    });
  });

  it('requires fret evidence before treating five bare lines as bass TAB', async () => {
    const notation = new PdfPageCanvas();
    for (let i = 0; i < 5; i++) notation.drawLine(50, 100 + i * 10, 550, 100 + i * 10, { width: 0.6 });
    expect(await detectTabTuning(asPdf(notation), 'bass')).toEqual({});
    expect(await detectTabTuning(asPdf(staff(5)), 'guitar')).toEqual({ vector: true, stringCount: 5, source: 'staff', sourcePage: 1 });
  });

  it('distinguishes vertical open pitches from a horizontal tuning header', async () => {
    const page = new PdfPageCanvas();
    ['E4', 'B3', 'G3', 'D3', 'A2', 'D2'].forEach((pitch, i) => {
      page.drawText(pitch, 20, 100 + i * 12, { font: 'F4', size: 9 });
    });
    expect(await detectTabTuning(asPdf(new PdfPageCanvas(), page), 'guitar')).toEqual({
      stringCount: 6, source: 'labels', sourcePage: 2, tuning: getTuningConfigByPresetId('6-drop-d'),
    });
  });

  it('reads top-to-bottom labels from ASCII rows', async () => {
    const page = new PdfPageCanvas();
    ['G', 'D', 'A', 'E', 'B'].forEach((pitch, i) => {
      page.drawText(pitch + '|---0---|', 20, 100 + i * 12, { font: 'F4', size: 9 });
    });
    expect(await detectTabTuning(asPdf(page), 'bass')).toEqual({
      stringCount: 5, source: 'labels', sourcePage: 1, tuning: getTuningConfigByPresetId('5-bass-standard'),
    });
  });

  it('does not let a stray left-margin rehearsal mark consume string 1 of a 6-string guitar column', async () => {
    const page = new PdfPageCanvas();
    // Rehearsal mark 'A' sitting above string 1 at the same X, plus an interleaved 'B' at a shifted X.
    page.drawText('A', 20, 82, { font: 'F1', size: 10 });
    page.drawText('B', 46, 118, { font: 'F1', size: 10 });
    ['e', 'B', 'G', 'D', 'A', 'E'].forEach((pitch, i) => {
      page.drawText(pitch, 20, 100 + i * 12, { font: 'F4', size: 9 });
    });
    expect(await detectTabTuning(asPdf(page), 'guitar')).toEqual({
      stringCount: 6, source: 'labels', sourcePage: 1, tuning: getTuningConfigByPresetId('6-standard'),
    });
  });

  it('keeps right-aligned accidental string labels in the same vertical column', async () => {
    const page = new PdfPageCanvas();
    const labels: Array<[string, number]> = [
      ['Eb', 16], ['Bb', 16], ['Gb', 16], ['Db', 16], ['Ab', 16], ['Eb', 16],
    ];
    labels.forEach(([pitch, x], i) => {
      page.drawText(pitch, x, 100 + i * 12, { font: 'F4', size: 9 });
    });
    expect(await detectTabTuning(asPdf(page), 'guitar')).toEqual({
      stringCount: 6, source: 'labels', sourcePage: 1, tuning: getTuningConfigByPresetId('6-eb-standard'),
    });
  });

  it('honors cancellation before opening the file', async () => {
    const file = asPdf(staff(7));
    const bytes = vi.spyOn(file, 'arrayBuffer');
    await expect(detectTabTuning(file, 'guitar', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(bytes).not.toHaveBeenCalled();
  });

  it('counts a dark screenshot locally, encoding only the original first staff region on demand', async () => {
    const file = new File([], 'study.png');
    const pixels = new Uint8ClampedArray(400 * 360 * 4);
    for (const top of [40, 210]) {
      for (let i = 0; i < 7; i++) {
        const row = (top + i * 14) * 400;
        pixels.fill(255, (row + 20) * 4, (row + 380) * 4);
      }
    }
    const getImageData = () => ({ data: pixels.slice() });
    const raw = () => ({ width: 400, height: 360, getContext: () => ({ getImageData }) }) as unknown as HTMLCanvasElement;
    vi.spyOn(vision, 'renderTabImageToCanvas').mockResolvedValueOnce(raw()).mockResolvedValueOnce(raw());
    const drawImage = vi.fn();
    const crop = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: vi.fn(() => {
      expect(crop.height).toBeGreaterThan(124);
      expect(crop.height).toBeLessThan(210);
      return 'data:image/png;base64,cG5n';
    }) };
    vi.stubGlobal('document', { createElement: () => crop });
    expect(await detectTabTuning(file, 'guitar')).toEqual({ stringCount: 7, source: 'staff' });
    expect(crop.toDataURL).not.toHaveBeenCalled();
    expect(await renderTabTuningCrop(file)).toBe('cG5n');
    expect(drawImage).toHaveBeenCalledOnce();
    expect(crop.height).toBe(0);
  });
});

describe('AI tuning evidence', () => {
  afterEach(() => vi.restoreAllMocks());

  function reply(header: string, labels: string[] = []) {
    vi.spyOn(provider, 'streamTabAi').mockResolvedValueOnce({
      ok: true, status: 200, rawText: JSON.stringify({ header, labels }), usage: { input: 0, output: 0 },
    });
    return vi.spyOn(detection, 'renderTabTuningCrop').mockResolvedValueOnce('cG5n');
  }

  it('attributes labels to the page actually sent for recognition', async () => {
    const file = asPdf(new PdfPageCanvas(), staff(7));
    const signal = new AbortController().signal;
    const crop = reply('', ['E', 'B', 'G', 'D', 'A', 'E', 'A']);
    const local = { stringCount: 7, source: 'staff', sourcePage: 2, staffPage: 2 } as const;
    expect(await readTabHeader('openai', file, local, 'guitar', signal)).toEqual({
      ...local, source: 'labels', tuning: getTuningConfigByPresetId('7-drop-a'),
    });
    expect(crop).toHaveBeenCalledWith(file, signal, 2);
  });

  it('includes page one for a scanned PDF but no page for a screenshot', async () => {
    const signal = new AbortController().signal;
    const tuning = getTuningConfigByPresetId('6-drop-d');
    reply('Tuning: Drop D');
    expect(await readTabHeader('gemini', asPdf(staff(6)), {}, 'guitar', signal)).toEqual({
      stringCount: 6, tuning, source: 'header', sourcePage: 1,
    });
    reply('Tuning: Drop D');
    expect(await readTabHeader('openai', new File([], 'study.png'), {}, 'guitar', signal)).toStrictEqual({
      stringCount: 6, tuning, source: 'header',
    });
  });

  it('preserves local evidence if no tuning is read', async () => {
    const local = { stringCount: 7, source: 'staff', sourcePage: 1 } as const;
    reply('');
    expect(await readTabHeader('openai', asPdf(staff(7)), local, 'guitar', new AbortController().signal)).toBe(local);
  });

  it('does not offer one of several conflicting printed tunings', async () => {
    reply('Tuning: D A D G B E | Tuning: E A D G B E', ['E', 'B', 'G', 'D', 'A', 'D']);
    expect(await readTabHeader('openai', asPdf(staff(6)), {}, 'guitar', new AbortController().signal))
      .toEqual({ conflict: true });
  });
});
