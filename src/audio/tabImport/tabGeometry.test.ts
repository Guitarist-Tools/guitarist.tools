import { describe, expect, it } from 'vitest';
import { generateTabPdf } from '../../domain/pdf/tabPdfGenerator';
import { structuredBarsToTabBars } from '../../domain/tabModel';
import { getTuningConfigByPresetId } from '../../domain/tuning';
import { detectTabSystemsInRgba, getStringGuideStyles } from '../tabImageAnnotator';
import { parsePdfTabLocally } from './localPdfTabEngine';
import { detectAllStaffSystemsInGray } from './rasterTabGeometry';
import { extractBarsFromGrayscaleSystem } from './rasterTabOmr';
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

  it.each([5, 9])('does not extract a smaller staff from an unsupported or ambiguous %i-line group', count => {
    const { width, height, gray, rgba } = rasterStaff(count);
    expect(detectTabSystemsInRgba(rgba, width, height)).toEqual([]);
    expect(detectAllStaffSystemsInGray(gray, width, height)).toEqual([]);
  });

  it('uses tuning-specific labels and omits misleading OMR when the string count conflicts', () => {
    const guides = getStringGuideStyles(getTuningConfigByPresetId('8-drop-e')!);
    expect(guides.map(s => s.label)).toEqual(['1:e', '2:B', '3:G', '4:D', '5:A', '6:E', '7:B', '8:E']);
    const { width, height, rgba } = rasterStaff(8);
    const canvas = {
      width, height,
      getContext: () => ({ getImageData: () => ({ data: rgba }) }),
      toDataURL: () => 'data:image/png;base64,original',
    } as unknown as HTMLCanvasElement;
    const chunks = buildAnnotatedChunksFromCanvas(canvas, 1, 2, 'p.1', getTuningConfigByPresetId('6-standard')!);
    expect(chunks[0]?.base64Png).toBe('original');
    expect(chunks[0]?.omrContext).toBeUndefined();
  });
});
