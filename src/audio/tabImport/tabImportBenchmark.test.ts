import { resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { PdfPageCanvas, serializePdfDocument } from '../../domain/pdf/pdfWriter';
import { groupBarsIntoSystems } from '../../domain/pdf/tabRhythmLayout';
import { renderTabSystem } from '../../domain/pdf/tabSystemRenderer';
import { displacedRiff } from '../../domain/studyPatterns';
import { structuredBarsToTabBars, type TabBar } from '../../domain/tabModel';
import { getTuningConfigByPresetId, type GuitarTuningConfig } from '../../domain/tuning';
import { transcribeVisionStripChunks } from '../pdfTabImporter';
import { parsePdfTabLocally } from './localPdfTabEngine';
import { postTabAi } from './tabAiTransport';
import { buildAnnotatedChunksFromCanvas } from './visionContextBuilder';

// Preserve the production requests, streaming parsers, stitching and bar conversion.
vi.mock('./tabAiTransport', async importOriginal => ({
  ...await importOriginal<typeof import('./tabAiTransport')>(),
  postTabAi: vi.fn(),
}));

const seven = getTuningConfigByPresetId('7-drop-a')!;
const eight = getTuningConfigByPresetId('8-f-standard')!;
const fixtures = [
  {
    tuning: seven,
    bars: structuredBarsToTabBars([
      { steps: 16, notes: [
        { s: 7, f: 0, t: 0, d: 2, k: 'pm' }, { s: 7, f: 0, t: 2, d: 2, k: 'pm' },
        { s: 7, f: 3, t: 4, d: 4 }, { s: 6, f: 3, t: 4, d: 4 },
        { s: 5, f: 5, t: 8, d: 1, k: 'h' }, { s: 5, f: 7, t: 9, d: 1, k: 'p' },
        { s: 5, f: 5, t: 10, d: 2 }, { s: 7, f: 5, t: 12, d: 4 },
      ] },
      { steps: 8, notes: [
        { s: 7, f: 5, t: 0, d: 2, tie: true }, { s: 7, f: 0, t: 2, d: 1, k: 'pm' },
        { s: 6, f: 7, t: 3, d: 1 }, { s: 7, f: 0, t: 4, d: 4 }, { s: 6, f: 0, t: 4, d: 4 },
      ] },
    ], seven),
  },
  { tuning: eight, bars: displacedRiff(eight) },
];

function fixturePdf(bars: TabBar[], tuning: GuitarTuningConfig) {
  const page = new PdfPageCanvas();
  let y = 36;
  for (const system of groupBarsIntoSystems(bars, 540, tuning.stringCount)) {
    const nextY = renderTabSystem(page, system, 36, y);
    // The regular exporter omits accents and partial rests. Engrave the missing
    // sixteenth rests and accents in the 17-step study so every target is visible.
    if (tuning === eight) {
      let left = 36 + system.clefWidth;
      for (const { bar, width } of system.bars) {
        for (const col of bar.columns) {
          const x = left + 6 + (col.stepInBar + 0.5) * (width - 12) / bar.stepsPerBar;
          if (col.notes.some(n => n.accent)) {
            page.drawText('>', x, y + 8, { font: 'F2', size: 8, align: 'center' });
          }
          if (col.restDurationSteps === 1) {
            page.drawRect(x - 3.7, y + 26.5, 7, 18.5, { fill: [1, 1, 1] });
            page.drawLine(x + 2, y + 28, x - 1.5, y + 44, { width: 0.9 });
            for (const dy of [0, 6]) {
              const tip = x + 2 - dy * 0.215;
              page.drawQuadCurve(tip, y + 28 + dy, tip - 2, y + 31 + dy, tip - 3.1, y + 28 + dy, { width: 1 });
              page.drawRect(tip - 3.7, y + 27 + dy, 1.7, 1.7, { fill: [0, 0, 0] });
            }
          }
        }
        left += width;
      }
    }
    y = nextY + 28;
  }
  return serializePdfDocument([page], { title: tuning.presetId, creator: 'guitarist.tools', producer: 'benchmark' });
}

async function renderStrips({ bars, tuning }: typeof fixtures[number]) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: fixturePdf(bars, tuning),
    standardFontDataUrl: resolve(import.meta.dirname, '../../../node_modules/pdfjs-dist/standard_fonts') + sep,
  });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 2.4 });
    const factory = doc.canvasFactory as { create(w: number, h: number): { canvas: HTMLCanvasElement } };
    const { canvas } = factory.create(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
    vi.stubGlobal('document', { createElement: () => factory.create(1, 1).canvas });
    return buildAnnotatedChunksFromCanvas(canvas, 1, 2, 'p.1', tuning);
  } finally {
    vi.unstubAllGlobals();
    await task.destroy();
  }
}

function measure(bar: TabBar) {
  const fraction = (steps: number) => steps / bar.stepsPerBar;
  const notes = bar.columns.flatMap(col =>
    [...col.notes].sort((a, b) => a.stringIndex - b.stringIndex).map(n => ({
      n, onset: fraction(col.stepInBar),
      technique: n.technique ?? (col.isPalmMuted ? 'pm' : undefined),
    })),
  );
  const rests: number[][] = [];
  for (const col of bar.columns) {
    if (!col.restDurationSteps) continue;
    const start = fraction(col.stepInBar);
    const end = fraction(col.stepInBar + col.restDurationSteps);
    const previous = rests.at(-1);
    if (previous && previous[1] === start) previous[1] = end;
    else rests.push([start, end]);
  }
  return {
    meter: [bar.beats ?? 4, bar.beatType ?? 4],
    pitch: notes.map(({ n }) => n.midiNote),
    string: notes.map(({ n }) => n.stringIndex + 1),
    fret: notes.map(({ n }) => n.fret),
    onset: notes.map(({ onset }) => onset),
    duration: notes.map(({ n }) => n.durationSteps && fraction(n.durationSteps)),
    ties: notes.filter(({ n }) => n.tied).map(({ n, onset }) => [onset, n.stringIndex]),
    rests,
    articulations: notes.map(({ n, technique }) => [
      technique, !!n.accent, !!n.dead, !!n.ghost, !!n.letRing, n.harmonic,
      n.bendSemitones, n.bendStyle, !!n.dotted, n.tuplet,
    ]),
  };
}

function score(reference: TabBar[], actual: TabBar[]) {
  const expected = reference.map(measure);
  const observed = actual.map(measure);
  const total = Math.max(expected.length, observed.length);
  const fields = Object.keys(expected[0]!) as Array<keyof ReturnType<typeof measure>>;
  const ratio = (matches: number) => `${matches}/${total}`;
  return {
    expected: expected.length, imported: observed.length,
    exact: ratio(expected.filter((bar, i) => isDeepStrictEqual(bar, observed[i])).length),
    ...Object.fromEntries(fields.map(key => [
      key, ratio(expected.filter((bar, i) => isDeepStrictEqual(bar[key], observed[i]?.[key])).length),
    ])),
  };
}

function referenceJson(bars: TabBar[]) {
  return JSON.stringify({ bars: bars.map(bar => ({
    steps: bar.stepsPerBar,
    notes: bar.columns.flatMap(c => c.notes.map(n => ({
      s: n.stringIndex + 1, f: n.fret, t: c.stepInBar, d: n.durationSteps, tie: n.tied,
      k: n.technique ?? (c.isPalmMuted ? 'pm' : undefined), accent: n.accent,
    }))),
    rests: bar.columns.filter(c => c.restDurationSteps).map(c => ({ t: c.stepInBar, d: c.restDurationSteps })),
  })) });
}

describe('tab import benchmark', () => {
  it('compares local vector extraction with the original bars without making requests', async () => {
    vi.mocked(postTabAi).mockClear();
    const rows = [];
    for (const { bars, tuning } of fixtures) {
      const local = await parsePdfTabLocally(fixturePdf(bars, tuning), undefined, undefined, {
        tuning, vectorOnly: true,
      });
      expect(local?.method).toBe('local-vector-pdf');
      expect(local).not.toHaveProperty('meanConfidence');
      expect(local).not.toHaveProperty('glyphConfidence');
      expect(local?.vectorDiagnostics?.timing).toBe('spacing');
      const metrics = score(bars, local!.bars);
      expect(metrics.exact, tuning.presetId).toBe([bars.length, bars.length].join('/'));
      rows.push({
        fixture: tuning.presetId, timing: local!.vectorDiagnostics!.timing,
        reviewBars: local!.vectorDiagnostics!.irregularGridBars.join(','),
        reviewPages: local!.vectorDiagnostics!.uncertainLayoutPages.join(','),
        ...metrics,
      });
    }
    expect(postTabAi).not.toHaveBeenCalled();
    if (process.env.TAB_IMPORT_REPORT === '1' || process.env.TAB_IMPORT_LIVE_BENCHMARK === '1') console.table(rows);
  });

  it.each(fixtures)('scores $tuning.presetId reference streams for both adapters offline', async fixture => {
    const strips = await renderStrips(fixture);
    expect(strips.map(s => s.label)).toEqual(fixture.tuning === seven
      ? ['p.1 sys 1–1'] : ['p.1 sys 1–2', 'p.1 sys 3–3']);
    expect(strips.every(s => s.base64Png.startsWith('iVBOR'))).toBe(true);
    for (const provider of ['gemini', 'openai'] as const) {
      let index = 0;
      vi.mocked(postTabAi).mockImplementation(async (name, _model, payload, send) => {
        expect(name).toBe(provider);
        expect(JSON.stringify(payload).includes(strips[index]!.base64Png)).toBe(true);
        // The 17-step score prints three bars per system and two systems per strip.
        const text = referenceJson(fixture.bars.slice(index * 6, (index + 1) * 6));
        index++;
        const events = name === 'openai' ? [
          { type: 'response.output_text.delta', delta: text },
          { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 20 } } },
        ] : [{
          candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20 },
        }];
        for (const event of events) send(`data: ${JSON.stringify(event)}\n\n`);
        return 200;
      });
      const { stitched, usage } = await transcribeVisionStripChunks(strips, fixture.tuning, provider, () => {});
      const count = fixture.bars.length;
      expect(score(fixture.bars, stitched.bars).exact).toBe(`${count}/${count}`);
      expect(usage).toEqual({ input: 10 * strips.length, output: 20 * strips.length });
    }
  }, 15_000);

  it('scores equivalent grids and chord order identically, flagging incorrect notes, timing and markings', () => {
    const bars = structuredBarsToTabBars([{
      steps: 8, notes: [{ s: 6, f: 1, t: 2, d: 2 }, { s: 7, f: 1, t: 2, d: 2, tie: true }],
      rests: [{ t: 0, d: 2 }],
    }], seven);
    const copy = structuredBarsToTabBars([{
      steps: 16, notes: [{ s: 7, f: 1, t: 4, d: 4, tie: true }, { s: 6, f: 1, t: 4, d: 4 }],
      rests: [{ t: 0, d: 2 }, { t: 2, d: 2 }],
    }], seven);
    expect(score(bars, copy).exact).toBe('1/1');
    expect(score(bars, [...copy, ...copy]).exact).toBe('1/2');
    const cols = copy[0]!.columns;
    cols[0]!.restDurationSteps = 1;
    cols[4]!.stepInBar = 5;
    Object.assign(cols[4]!.notes[0]!, {
      stringIndex: 0, fret: 3, midiNote: 67, durationSteps: 1, tied: false, accent: true,
    });
    expect(score(bars, copy)).toMatchObject({
      exact: '0/1', pitch: '0/1', string: '0/1', fret: '0/1', onset: '0/1',
      duration: '0/1', ties: '0/1', rests: '0/1', articulations: '0/1',
    });
  });

  it.runIf(process.env.TAB_IMPORT_LIVE_BENCHMARK === '1' && !process.env.CI)(
    'compares paid provider calls on identical generated strips', async () => {
      const openai = process.env.OPENAI_API_KEY?.trim();
      const gemini = process.env.GEMINI_API_KEY?.trim();
      if (!openai || !gemini) throw new Error('Set OPENAI_API_KEY and GEMINI_API_KEY to compare providers.');
      vi.mocked(postTabAi).mockImplementation(async (provider, model, payload, onChunk, signal) => {
        const headers = new Headers({ 'Content-Type': 'application/json' });
        if (provider === 'openai') headers.set('Authorization', `Bearer ${openai}`);
        else headers.set('x-goog-api-key', gemini);
        const url = provider === 'openai' ? 'https://api.openai.com/v1/responses'
          : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
        const response = await fetch(url, {
          method: 'POST', headers, body: JSON.stringify(payload), redirect: 'error', signal,
        });
        if (response.ok && response.body) {
          const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              onChunk(value);
            }
          } finally {
            await reader.cancel();
          }
        }
        return response.status;
      });

      const rows = [];
      const failed = [];
      for (const fixture of fixtures) {
        const strips = await renderStrips(fixture);
        for (const provider of ['gemini', 'openai'] as const) {
          const start = performance.now();
          try {
            const { stitched, usage } = await transcribeVisionStripChunks(
              strips, fixture.tuning, provider, () => {}, AbortSignal.timeout(180_000),
            );
            rows.push({
              provider, fixture: fixture.tuning.presetId, model: stitched.model,
              ms: Math.round(performance.now() - start), input: usage.input, output: usage.output,
              ...score(fixture.bars, stitched.bars),
            });
          } catch {
            failed.push(`${provider} / ${fixture.tuning.presetId}`);
          }
        }
      }
      console.table(rows);
      expect(failed, 'Failed provider transcriptions').toEqual([]);
    }, 750_000,
  );
});
