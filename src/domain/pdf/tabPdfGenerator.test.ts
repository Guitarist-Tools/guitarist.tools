import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createBlankTabDocument, createDefaultTabLibrary, setFretAtCursor } from '../tabBuilder';
import { addTrackToDocument, updateActiveTrackBars } from '../tabTracks';
import { createStarterTabSongs, structuredBarsToTabBars, type StructuredBarInput } from '../tabModel';
import { DEFAULT_BASS_TUNING_CONFIG, getTuningConfigByPresetId } from '../tuning';
import { generateTabPdf } from './tabPdfGenerator';
import {
  buildPdfFilename,
  customTabToPdfDocument,
  DEFAULT_GUITAR_TUNING,
  uploadedSongToPdfDocument,
} from './types';

function buildMultiPageMetalFixtureBars(totalBars = 96) {
  const raw: StructuredBarInput[] = [];
  for (let i = 0; i < totalBars; i++) {
    const isTempoSwitch = i === 48;
    const section = i === 0 ? 'Intro 1' : isTempoSwitch ? 'Pre-Solo' : undefined;
    const bpm = i === 0 ? 140 : isTempoSwitch ? 208 : undefined;
    if (i % 2 === 0) {
      raw.push({
        barNumber: i + 1,
        section,
        bpm,
        steps: 16,
        notes: [
          { s: 5, f: 0, t: 0, d: 2, k: 'pm' },
          { s: 5, f: 0, t: 2, d: 2, k: 'pm' },
          { s: 3, f: 7, t: 4, d: 1, k: 'h' },
          { s: 3, f: 8, t: 5, d: 1, k: 'p' },
          { s: 3, f: 7, t: 6, d: 2 },
          { s: 3, f: 7, t: 8, d: 2, tie: true },
          { s: 5, f: 0, t: 10, d: 2, k: 'pm' },
          { s: 4, f: 7, t: 12, d: 4 },
        ],
      });
    } else {
      raw.push({
        barNumber: i + 1,
        section,
        bpm,
        steps: 8,
        notes: [
          { s: 4, f: 7, t: 0, d: 1, tie: true },
          { s: 5, f: 0, t: 1, d: 1, k: 'pm' },
          { s: 5, f: 8, t: 2, d: 1, k: 'pm' },
          { s: 5, f: 7, t: 3, d: 1, k: 'pm' },
          { s: 4, f: 5, t: 4, d: 4 },
        ],
      });
    }
  }
  return structuredBarsToTabBars(raw);
}

function buildMeterAndBendFixtureBars() {
  const raw: StructuredBarInput[] = [
    {
      barNumber: 5,
      section: 'Intro',
      bpm: 120,
      steps: 16,
      notes: [
        { s: 1, f: 12, t: 0, d: 2 },
        { s: 2, f: 15, t: 0, d: 2, k: 'b' },
        { s: 1, f: 10, t: 6, d: 2 },
        { s: 2, f: 13, t: 6, d: 2, k: 'b' },
      ],
    },
    {
      barNumber: 6,
      beats: 5,
      steps: 20,
      notes: [
        { s: 2, f: 8, t: 0, d: 4 },
        { s: 3, f: 10, t: 0, d: 4, k: 'b' },
        { s: 1, f: 10, t: 8, d: 12, tie: true },
      ],
    },
    {
      barNumber: 7,
      section: 'Interlude',
      bpm: 180,
      steps: 8,
      notes: [
        { s: 4, f: 7, t: 0, d: 2 },
        { s: 5, f: 0, t: 2, d: 2, k: 'pm' },
        { s: 4, f: 9, t: 4, d: 4 },
      ],
    },
    {
      barNumber: 8,
      section: 'Outro',
      steps: 8,
      notes: [
        { s: 6, f: 3, t: 0, d: 8 },
        { s: 5, f: 5, t: 0, d: 8 },
      ],
    },
  ];
  return structuredBarsToTabBars(raw);
}

async function extractPdfPagesText(bytes: Uint8Array): Promise<string[]> {
  const loadingTask = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  const doc = await loadingTask.promise;
  const pages: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    pages.push(text);
    page.cleanup();
  }
  await loadingTask.destroy();
  return pages;
}

describe('tabPdfGenerator', () => {
  it('should sanitize song and track names into safe PDF filenames', () => {
    expect(buildPdfFilename('Seek And Destroy', 'Rhythm Guitar')).toBe(
      'Seek-And-Destroy-Rhythm-Guitar.pdf',
    );
    expect(buildPdfFilename('Gallop Riff', 'Gallop Riff')).toBe('Gallop-Riff.pdf');
    expect(buildPdfFilename('Motörhead: Ace / Spades?')).toBe('Motorhead-Ace-Spades.pdf');
  });

  it('should render multi-page metal tab with metadata, sections, techniques, tempo changes, and guitarist.tools footers', async () => {
    const bars = buildMultiPageMetalFixtureBars(96);
    const { bytes, pageCount } = generateTabPdf({
      title: 'Thrash Study',
      artist: 'Test Artist',
      tuning: DEFAULT_GUITAR_TUNING,
      bpm: 140,
      tracks: [
        {
          name: 'Rhythm Guitar',
          role: 'rhythm',
          bpm: 140,
          bars,
        },
      ],
    });

    const asciiHead = new TextDecoder('latin1').decode(bytes.subarray(0, 8));
    expect(asciiHead).toBe('%PDF-1.4');
    expect(pageCount).toBeGreaterThanOrEqual(2);

    const pageTexts = await extractPdfPagesText(bytes);
    expect(pageTexts).toHaveLength(pageCount);

    const firstPage = pageTexts[0]!;
    expect(firstPage).toContain('Thrash Study');
    expect(firstPage).toContain('Test Artist');
    expect(firstPage).toContain(`Rhythm Guitar · ${bars.length} bars · 140 BPM`);
    expect(firstPage).toContain('Tuning: Standard E (E A D G B E)');
    expect(firstPage).toContain('Intro 1');
    expect(firstPage).toContain('P.M.');
    expect(firstPage).toContain('(7)');
    // BPM and bar count should appear only once in the header (no duplicate track banner)
    expect(firstPage.match(/140 BPM/g)).toHaveLength(1);
    expect(firstPage.match(new RegExp(`${bars.length} bars`, 'g'))).toHaveLength(1);

    const allText = pageTexts.join('\n');
    expect(allText).toContain('= 208');
    expect(allText).toContain('H');
    expect(allText).toContain('P');

    for (let i = 0; i < pageTexts.length; i++) {
      expect(pageTexts[i]).toContain('Exported from');
      expect(pageTexts[i]).toContain('guitarist.tools');
      expect(pageTexts[i]).toContain(`Page ${i + 1} of ${pageCount}`);
    }

    const rawPdf = new TextDecoder('latin1').decode(bytes);
    expect(rawPdf).toContain('/URI (https://guitarist.tools)');
  });

  it('should render mid-song time signature changes (5/4), unison bends, and tempo changes cleanly', async () => {
    const bars = buildMeterAndBendFixtureBars();
    const { bytes, pageCount } = generateTabPdf({
      title: 'Gallop Study',
      artist: 'Test Artist',
      bpm: 120,
      tracks: [{ name: 'Lead Guitar', role: 'lead', bpm: 120, bars }],
    });

    const pageTexts = await extractPdfPagesText(bytes);
    expect(pageTexts).toHaveLength(pageCount);
    const fullText = pageTexts.join('\n');
    expect(fullText).toContain('Gallop Study');
    expect(fullText).toContain('Test Artist');
    expect(fullText).toContain('= 180');
    expect(fullText).toContain('full');
    expect(fullText).toContain('Interlude');
    expect(fullText).toContain('Outro');
  });

  it('should render multi-track uploaded songs with banners for every track', async () => {
    const starterSong = createStarterTabSongs()[0]!;
    const doc = uploadedSongToPdfDocument(starterSong);
    const { bytes } = generateTabPdf(doc);

    const pageTexts = await extractPdfPagesText(bytes);
    const fullText = pageTexts.join('\n');
    expect(fullText).toContain('Iron Gallop Study (Demo)');
    expect(fullText).toContain('Track 1: Rhythm Guitar');
    expect(fullText).toContain('Track 2: Lead Harmony');
    expect(fullText).toContain('2 tracks');
    expect(fullText).toContain('guitarist.tools');
  });

  it('should export Tab Builder custom documents and raw ASCII fallback with coaching cues', async () => {
    const library = createDefaultTabLibrary();
    const customDoc = customTabToPdfDocument(library.tabs[0]!);
    const customPdf = generateTabPdf(customDoc);
    const customTexts = await extractPdfPagesText(customPdf.bytes);
    expect(customTexts[0]).toContain(library.tabs[0]!.title);
    expect(customTexts[0]).toContain('Exported from');
    expect(customTexts[0]).toContain('guitarist.tools');

    const asciiPdf = generateTabPdf({
      title: 'Warmup ASCII Study',
      subtitle: 'Raw ASCII fallback',
      bpm: 110,
      notes: ['Keep picking hand relaxed near the bridge.', 'Use strict alternate picking.'],
      tracks: [
        {
          name: 'ASCII Track',
          bpm: 110,
          bars: [],
          rawAscii: 'e|---7-10-7---|\nB|-8--------8-|',
        },
      ],
    });
    const asciiTexts = await extractPdfPagesText(asciiPdf.bytes);
    expect(asciiTexts[0]).toContain('Practice Notes & Coaching Cues');
    expect(asciiTexts[0]).toContain('Keep picking hand relaxed near the bridge.');
    expect(asciiTexts[0]).toContain('e|---7-10-7---|');
    expect(asciiTexts[0]).toContain('guitarist.tools');
  });

  it('should render 8-string tablature with custom tuning header and all 8 strings in PDF', async () => {
    const eightStandard = getTuningConfigByPresetId('8-standard')!;
    const bars = structuredBarsToTabBars(
      [
        {
          barNumber: 1,
          section: 'Intro Riff',
          steps: 8,
          notes: [
            { s: 8, f: 0, t: 0, d: 2, k: 'pm' },
            { s: 7, f: 2, t: 2, d: 2 },
            { s: 8, f: 3, t: 4, d: 4 },
          ],
        },
      ],
      eightStandard,
    );

    const { bytes } = generateTabPdf({
      title: 'Meshuggah Groove',
      artist: '8-String Study',
      bpm: 115,
      guitarTuning: eightStandard,
      tracks: [{ name: 'Rhythm Guitar', role: 'rhythm', bpm: 115, guitarTuning: eightStandard, bars }],
    });

    const texts = await extractPdfPagesText(bytes);
    expect(texts[0]).toContain('Meshuggah Groove');
    expect(texts[0]).toContain('8-String Standard F# (F# B E A D G B E)');
    expect(texts[0]).toContain('Intro Riff');
    expect(texts[0]).toContain('Exported from guitarist.tools');
  });

  it('should render 4-string bass tablature and multi-track Guitar + Bass Tab Builder PDFs cleanly', async () => {
    const bassBars = structuredBarsToTabBars(
      [
        {
          barNumber: 1,
          section: 'Bass Groove',
          steps: 8,
          notes: [
            { s: 4, f: 0, t: 0, d: 2 },
            { s: 3, f: 3, t: 2, d: 2 },
            { s: 2, f: 5, t: 4, d: 2 },
            { s: 1, f: 5, t: 6, d: 2 },
          ],
        },
      ],
      DEFAULT_BASS_TUNING_CONFIG,
    );

    const { bytes, pageCount } = generateTabPdf({
      title: 'Funk Pocket',
      artist: 'Bass Lab',
      bpm: 108,
      guitarTuning: DEFAULT_BASS_TUNING_CONFIG,
      tracks: [
        {
          name: 'Bass',
          role: 'bass',
          bpm: 108,
          guitarTuning: DEFAULT_BASS_TUNING_CONFIG,
          bars: bassBars,
        },
      ],
    });
    expect(pageCount).toBe(1);
    const bassTexts = await extractPdfPagesText(bytes);
    expect(bassTexts[0]).toContain('Funk Pocket');
    expect(bassTexts[0]).toContain('4-String Bass Standard E (E A D G)');
    expect(bassTexts[0]).toContain('Bass Groove');

    // Multi-track Tab Builder document with both Guitar and Bass tracks
    let multiDoc = createBlankTabDocument('Band Arrangement', 'Studio', 124);
    multiDoc = updateActiveTrackBars(
      multiDoc,
      setFretAtCursor(multiDoc.bars, { barIndex: 0, stepInBar: 0, stringIndex: 5 }, 0, '1/4'),
    );
    multiDoc = addTrackToDocument(multiDoc, 'Electric Bass', 'bass');
    multiDoc = updateActiveTrackBars(
      multiDoc,
      setFretAtCursor(
        multiDoc.bars,
        { barIndex: 0, stepInBar: 0, stringIndex: 3 },
        0,
        '1/4',
        DEFAULT_BASS_TUNING_CONFIG,
      ),
    );
    const multiPdfDoc = customTabToPdfDocument(multiDoc);
    expect(multiPdfDoc.tracks).toHaveLength(2);
    expect(multiPdfDoc.tracks[1]!.guitarTuning?.stringCount).toBe(4);
    expect(multiPdfDoc.tracks[1]!.bars[0]!.columns[0]!.notes[0]!.midiNote).toBe(28);
    const multiPdf = generateTabPdf(multiPdfDoc);
    const multiTexts = await extractPdfPagesText(multiPdf.bytes);
    expect(multiTexts.join('\n')).toContain('Track 2: Electric Bass');
  });
});
