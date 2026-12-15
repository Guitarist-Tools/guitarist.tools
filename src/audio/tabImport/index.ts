/**
 * Unified Tab Importer entry point:
 *   Tier 0 — Native Guitar Pro (.gp / .gpx) & MusicXML (.musicxml / .xml) (100% lossless, <30 ms)
 *   Tier 1 — Native Vector PDF (Guitar Pro / MuseScore / LilyPond / guitarist.tools, >99% F1, <200 ms)
 *   Tier 2 — Gemini Vision + Local OMR-as-Context (Ultimate Guitar, raster/scanned PDFs & tab images/screenshots)
 */
import type { InstrumentFamily } from '../../domain/modes/types';
import type { GuitarTuningConfig } from '../../domain/tuning';
import {
  importTabImage,
  importTabPdf,
  type PdfImportProgress,
  type PdfTabParseResult,
} from '../pdfTabImporter';
import { parseGuitarProFile } from './guitarProParser';
import { parseMusicXmlTab, type ImportedTabTrack } from './musicXmlParser';

export type { ImportedTabTrack } from './musicXmlParser';

export interface UnifiedTabImportResult extends PdfTabParseResult {
  readonly tuning?: GuitarTuningConfig;
  readonly instrument?: InstrumentFamily;
  readonly tracks?: readonly ImportedTabTrack[];
  readonly meanConfidence?: number;
  readonly lowConfidenceCount?: number;
}

export const SUPPORTED_TAB_FILE_ACCEPT =
  '.pdf,.png,.jpg,.jpeg,.webp,.gp,.gpx,.musicxml,.xml,application/pdf,image/png,image/jpeg,image/webp,application/xml,text/xml';

export function isSupportedTabFileName(fileName: string): boolean {
  return /\.(pdf|png|jpe?g|webp|gp|gpx|musicxml|xml)$/i.test(fileName.trim());
}

export function isTabImageFile(file: Pick<File, 'name' | 'type'>): boolean {
  return (
    file.type === 'image/png' ||
    file.type === 'image/jpeg' ||
    file.type === 'image/webp' ||
    /\.(png|jpe?g|webp)$/i.test(file.name.trim())
  );
}

/** Imports a guitar or bass tab from `.gp`/`.gpx`, `.musicxml`/`.xml`, `.pdf`, or tab images (`.png`/`.jpg`/`.webp`). */
export async function importTabFromFile(
  file: File,
  geminiApiKey?: string,
  onProgress?: (progress: PdfImportProgress) => void,
  preferredInstrument?: InstrumentFamily,
  tuning?: GuitarTuningConfig,
): Promise<UnifiedTabImportResult> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.gp') || lower.endsWith('.gpx')) {
    onProgress?.({ phase: 'parsing', message: 'Parsing Guitar Pro archive…', logs: ['Tier 0: Reading Guitar Pro (.gp/.gpx) archive'] });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parsed = await parseGuitarProFile(bytes, { preferredInstrument });
    const trackSummary =
      parsed.tracks.length > 1 ? ` across ${parsed.tracks.length} tracks` : '';
    onProgress?.({
      phase: 'done',
      message: `Imported ${parsed.bars.length} lossless bars${trackSummary} from Guitar Pro`,
      barsDetected: parsed.bars.length,
      logs: [`Success: parsed ${parsed.bars.length} bars${trackSummary} from Guitar Pro`],
    });
    return {
      title: parsed.title || file.name.replace(/\.gpx?$/i, ''),
      artist: parsed.artist,
      bpm: parsed.bpm,
      tuning: parsed.tuning,
      instrument: parsed.instrument,
      tracks: parsed.tracks,
      ascii: parsed.ascii,
      bars: parsed.bars,
      method: 'local-guitarpro',
      meanConfidence: 1.0,
      lowConfidenceCount: 0,
    };
  }

  if (lower.endsWith('.musicxml') || lower.endsWith('.xml')) {
    onProgress?.({ phase: 'parsing', message: 'Parsing MusicXML score…', logs: ['Tier 0: Reading MusicXML score'] });
    const xml = await file.text();
    const parsed = parseMusicXmlTab(xml, { preferredInstrument });
    const trackSummary =
      parsed.tracks.length > 1 ? ` across ${parsed.tracks.length} tracks` : '';
    onProgress?.({
      phase: 'done',
      message: `Imported ${parsed.bars.length} lossless bars${trackSummary} from MusicXML`,
      barsDetected: parsed.bars.length,
      logs: [`Success: parsed ${parsed.bars.length} bars${trackSummary} from MusicXML`],
    });
    return {
      title: parsed.title || file.name.replace(/\.(musicxml|xml)$/i, ''),
      artist: parsed.artist,
      bpm: parsed.bpm,
      tuning: parsed.tuning,
      instrument: parsed.instrument,
      tracks: parsed.tracks,
      ascii: parsed.ascii,
      bars: parsed.bars,
      method: 'local-musicxml',
      meanConfidence: 1.0,
      lowConfidenceCount: 0,
    };
  }

  if (isTabImageFile(file)) {
    return importTabImage(file, geminiApiKey, onProgress, tuning);
  }

  return importTabPdf(file, geminiApiKey, onProgress, tuning);
}
