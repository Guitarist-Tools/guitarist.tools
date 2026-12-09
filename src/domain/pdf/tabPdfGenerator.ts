import {
  PDF_PAGE_HEIGHT,
  PDF_PAGE_WIDTH,
  PdfPageCanvas,
  measurePdfTextWidth,
  serializePdfDocument,
  wrapPdfText,
  type PdfColor,
} from './pdfWriter';
import { groupBarsIntoSystems } from './tabRhythmLayout';
import { measureSystemHeight, renderTabSystem } from './tabSystemRenderer';
import { formatTuningSummary, normalizeGuitarTuning } from '../tuning';
import {
  DEFAULT_GUITAR_TUNING,
  EXPORT_BRAND_DOMAIN,
  EXPORT_BRAND_URL,
  formatTrackRoleLabel,
  type TabPdfDocument,
  type TabPdfTrack,
} from './types';

const MARGIN_X = 36;
const CONTENT_WIDTH = PDF_PAGE_WIDTH - MARGIN_X * 2;
const TOP_MARGIN_FIRST_PAGE = 40;
const TOP_MARGIN_CONT_PAGE = 56;
const FOOTER_Y = PDF_PAGE_HEIGHT - 26;
const PAGE_CONTENT_BOTTOM = PDF_PAGE_HEIGHT - 46;

const INK_DARK: PdfColor = [0.09, 0.09, 0.11];
const INK_SECONDARY: PdfColor = [0.32, 0.34, 0.39];
const INK_MUTED: PdfColor = [0.48, 0.5, 0.55];
const RULE_COLOR: PdfColor = [0.84, 0.85, 0.88];
const ACCENT_LINK: PdfColor = [0.16, 0.35, 0.68];

export interface GeneratedTabPdf {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
}

/**
 * Generates an Ultimate Guitar / Guitar Pro–style vector PDF document from any tab in the app,
 * including title, artist, tuning, tempo, time signature, section headers, techniques, rhythm
 * stems/beams, palm mutes, optional coaching cues, running headers, and `guitarist.tools` footers.
 */
export function generateTabPdf(doc: TabPdfDocument): GeneratedTabPdf {
  const pages: PdfPageCanvas[] = [];
  const pageTracks: string[] = [];

  const startPage = (trackLabel: string): { page: PdfPageCanvas; cursorY: number } => {
    const page = new PdfPageCanvas();
    pages.push(page);
    pageTracks.push(trackLabel);
    const isFirst = pages.length === 1;
    return { page, cursorY: isFirst ? TOP_MARGIN_FIRST_PAGE : TOP_MARGIN_CONT_PAGE };
  };

  const firstTrackLabel = doc.tracks[0]?.name ?? '';
  let { page, cursorY } = startPage(firstTrackLabel);

  cursorY = renderTitleHeader(page, doc, cursorY);
  if (doc.notes && doc.notes.length > 0) {
    ({ page, cursorY } = renderNotesSection(doc.notes, page, cursorY, startPage, firstTrackLabel));
  }

  for (let tIdx = 0; tIdx < doc.tracks.length; tIdx++) {
    ({ page, cursorY } = renderSingleTrack(
      doc,
      doc.tracks[tIdx]!,
      tIdx,
      page,
      cursorY,
      startPage,
    ));
  }

  stampHeadersAndFooters(pages, pageTracks, doc);

  const bytes = serializePdfDocument(pages, {
    title: doc.title,
    author: doc.artist,
    creator: EXPORT_BRAND_DOMAIN,
    producer: `${EXPORT_BRAND_DOMAIN} Tab PDF Exporter`,
  });

  return { bytes, pageCount: pages.length };
}

function renderSingleTrack(
  doc: TabPdfDocument,
  track: TabPdfTrack,
  trackIndex: number,
  initialPage: PdfPageCanvas,
  initialY: number,
  startPage: (trackLabel: string) => { page: PdfPageCanvas; cursorY: number },
): { page: PdfPageCanvas; cursorY: number } {
  let page = initialPage;
  let cursorY = initialY;
  const trackLabel = track.name?.trim() || formatTrackRoleLabel(track.role);

  if (trackIndex > 0 && cursorY > PAGE_CONTENT_BOTTOM - 120) {
    ({ page, cursorY } = startPage(trackLabel));
  }

  if (doc.tracks.length > 1) {
    if (cursorY + 26 > PAGE_CONTENT_BOTTOM) {
      ({ page, cursorY } = startPage(trackLabel));
    }
    cursorY = renderTrackHeading(page, track, trackIndex, cursorY);
  }

  if (track.notes && track.notes.length > 0) {
    ({ page, cursorY } = renderNotesSection(track.notes, page, cursorY, startPage, trackLabel));
  }

  if (track.bars.length > 0) {
    const trackTuning = normalizeGuitarTuning(track.guitarTuning ?? doc.guitarTuning);
    const systems = groupBarsIntoSystems(track.bars, CONTENT_WIDTH, trackTuning.stringCount);
    for (const system of systems) {
      const neededH = measureSystemHeight(system);
      if (cursorY + neededH > PAGE_CONTENT_BOTTOM) {
        ({ page, cursorY } = startPage(trackLabel));
      }
      cursorY = renderTabSystem(page, system, MARGIN_X, cursorY);
    }
  } else if (track.rawAscii?.trim()) {
    ({ page, cursorY } = renderRawAsciiFallback(track.rawAscii, page, cursorY, startPage, trackLabel));
  } else {
    page.drawText('No notes recorded in this tab yet.', MARGIN_X, cursorY + 12, {
      font: 'F3',
      size: 9.5,
      color: INK_MUTED,
    });
    cursorY += 24;
  }

  return { page, cursorY: cursorY + 8 };
}

function buildHeaderSummaryLine(doc: TabPdfDocument): string {
  const bpm = doc.bpm ?? doc.tracks[0]?.bpm ?? 120;
  if (doc.tracks.length > 1) {
    return `${doc.tracks.length} tracks · ${bpm} BPM`;
  }
  const single = doc.tracks[0];
  const trackLabel = single?.name?.trim() || formatTrackRoleLabel(single?.role);
  const showTrackName =
    Boolean(trackLabel) && trackLabel.toLowerCase() !== doc.title.trim().toLowerCase();
  const barCount = single?.bars.length ?? 0;
  const barsLabel = barCount > 0 ? `${barCount} ${barCount === 1 ? 'bar' : 'bars'}` : '';
  return [showTrackName ? trackLabel : '', barsLabel, `${bpm} BPM`].filter(Boolean).join(' · ');
}

function renderTitleHeader(page: PdfPageCanvas, doc: TabPdfDocument, startY: number): number {
  let y = startY;
  const centerX = PDF_PAGE_WIDTH / 2;

  const titleLines = wrapPdfText(doc.title || 'Untitled Guitar Tab', 'F2', 20, CONTENT_WIDTH - 24);
  for (const line of titleLines) {
    page.drawText(line, centerX, y + 16, { font: 'F2', size: 20, color: INK_DARK, align: 'center' });
    y += 23;
  }

  if (doc.artist) {
    page.drawText(doc.artist, centerX, y + 8, { font: 'F1', size: 11.5, color: INK_SECONDARY, align: 'center' });
    y += 19;
  }
  if (doc.subtitle) {
    page.drawText(doc.subtitle, centerX, y + 3, { font: 'F3', size: 9.0, color: INK_MUTED, align: 'center' });
    y += 13;
  }

  page.drawText(buildHeaderSummaryLine(doc), centerX, y + 4, {
    font: 'F1',
    size: 9.2,
    color: INK_SECONDARY,
    align: 'center',
  });
  y += 16;

  page.drawLine(MARGIN_X, y, MARGIN_X + CONTENT_WIDTH, y, { width: 0.6, color: RULE_COLOR });
  y += 12;

  const tuning =
    doc.tuning ??
    doc.tracks[0]?.tuning ??
    (doc.guitarTuning ? formatTuningSummary(doc.guitarTuning) : DEFAULT_GUITAR_TUNING);
  const firstBeats = doc.tracks[0]?.bars[0]?.beats ?? 4;
  const firstBeatType = doc.tracks[0]?.bars[0]?.beatType ?? 4;
  page.drawText(`Tuning: ${tuning}  ·  Time: ${firstBeats}/${firstBeatType}`, MARGIN_X, y, {
    font: 'F1',
    size: 7.4,
    color: INK_MUTED,
  });
  y += 11;

  const legend =
    'Legend: H = Hammer-on · P = Pull-off · / = Slide · (n) = Tied Sustain · P.M. = Palm Mute · ~~~ = Vibrato';
  page.drawText(legend, MARGIN_X, y, { font: 'F1', size: 7.2, color: INK_MUTED });

  return y + 14;
}

function renderTrackHeading(
  page: PdfPageCanvas,
  track: TabPdfTrack,
  trackIndex: number,
  startY: number,
): number {
  const name = track.name?.trim() || formatTrackRoleLabel(track.role);
  const metaParts = [
    track.bars.length > 0 ? `${track.bars.length} ${track.bars.length === 1 ? 'bar' : 'bars'}` : '',
    `${track.bpm} BPM`,
  ].filter(Boolean);
  const heading = `Track ${trackIndex + 1}: ${name}${metaParts.length > 0 ? `  ·  ${metaParts.join(' · ')}` : ''}`;

  page.drawText(heading, MARGIN_X, startY + 10, {
    font: 'F1',
    size: 8.6,
    color: INK_SECONDARY,
  });
  page.drawLine(MARGIN_X, startY + 14, MARGIN_X + CONTENT_WIDTH, startY + 14, {
    width: 0.5,
    color: RULE_COLOR,
  });

  return startY + 22;
}

function renderNotesSection(
  notes: readonly string[],
  initialPage: PdfPageCanvas,
  initialY: number,
  startPage: (trackLabel: string) => { page: PdfPageCanvas; cursorY: number },
  trackLabel: string,
): { page: PdfPageCanvas; cursorY: number } {
  const cleaned = notes.map((n) => n.trim()).filter(Boolean);
  if (cleaned.length === 0) return { page: initialPage, cursorY: initialY };

  let page = initialPage;
  let y = initialY;
  const wrappedLines = cleaned.flatMap((item) =>
    wrapPdfText(`• ${item}`, 'F1', 8.2, CONTENT_WIDTH - 16),
  );

  if (y + 28 > PAGE_CONTENT_BOTTOM) {
    ({ page, cursorY: y } = startPage(trackLabel));
  }

  page.drawText('Practice Notes & Coaching Cues', MARGIN_X, y + 8, {
    font: 'F2',
    size: 8.4,
    color: INK_DARK,
  });
  y += 14;

  for (const line of wrappedLines) {
    if (y + 12 > PAGE_CONTENT_BOTTOM) {
      ({ page, cursorY: y } = startPage(trackLabel));
    }
    page.drawText(line, MARGIN_X + 6, y + 6, { font: 'F1', size: 8.2, color: INK_SECONDARY });
    y += 11;
  }

  return { page, cursorY: y + 10 };
}

function renderRawAsciiFallback(
  rawAscii: string,
  initialPage: PdfPageCanvas,
  initialY: number,
  startPage: (trackLabel: string) => { page: PdfPageCanvas; cursorY: number },
  trackLabel: string,
): { page: PdfPageCanvas; cursorY: number } {
  let page = initialPage;
  let y = initialY;
  const lines = rawAscii.replace(/\r\n/g, '\n').split('\n');

  for (const rawLine of lines) {
    if (y + 10 > PAGE_CONTENT_BOTTOM) {
      ({ page, cursorY: y } = startPage(trackLabel));
    }
    const clipped = rawLine.slice(0, 118);
    page.drawText(clipped, MARGIN_X, y + 8, { font: 'F4', size: 7.4, color: INK_DARK });
    y += 10;
  }

  return { page, cursorY: y + 8 };
}

function stampHeadersAndFooters(
  pages: readonly PdfPageCanvas[],
  pageTracks: readonly string[],
  doc: TabPdfDocument,
): void {
  const totalPages = pages.length;
  const headerTitle = doc.artist ? `${doc.title} — ${doc.artist}` : doc.title;

  for (let i = 0; i < totalPages; i++) {
    const page = pages[i]!;
    if (i > 0) {
      page.drawText(headerTitle, MARGIN_X, 28, { font: 'F2', size: 8.0, color: INK_SECONDARY });
      const trackLabel = pageTracks[i] ?? '';
      if (trackLabel && trackLabel.toLowerCase() !== doc.title.toLowerCase()) {
        page.drawText(trackLabel, MARGIN_X + CONTENT_WIDTH, 28, {
          font: 'F1',
          size: 8.0,
          color: INK_MUTED,
          align: 'right',
        });
      }
      page.drawLine(MARGIN_X, 34, MARGIN_X + CONTENT_WIDTH, 34, { width: 0.5, color: RULE_COLOR });
    }

    page.drawLine(MARGIN_X, FOOTER_Y - 12, MARGIN_X + CONTENT_WIDTH, FOOTER_Y - 12, {
      width: 0.5,
      color: RULE_COLOR,
    });

    const prefix = 'Exported from ';
    const prefixW = measurePdfTextWidth(prefix, 'F1', 8.0);
    const domainW = measurePdfTextWidth(EXPORT_BRAND_DOMAIN, 'F2', 8.0);
    page.drawText(prefix, MARGIN_X, FOOTER_Y, { font: 'F1', size: 8.0, color: INK_MUTED });
    page.drawText(EXPORT_BRAND_DOMAIN, MARGIN_X + prefixW, FOOTER_Y, {
      font: 'F2',
      size: 8.0,
      color: ACCENT_LINK,
    });
    page.addLinkAnnotation(MARGIN_X + prefixW, FOOTER_Y - 9, domainW + 2, 12, EXPORT_BRAND_URL);

    page.drawText(`Page ${i + 1} of ${totalPages}`, MARGIN_X + CONTENT_WIDTH, FOOTER_Y, {
      font: 'F1',
      size: 8.0,
      color: INK_MUTED,
      align: 'right',
    });
  }
}
