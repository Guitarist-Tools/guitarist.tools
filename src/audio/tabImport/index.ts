/** Native scores use their own parsers. Visual imports can use a local PDF reader or AI. */
import type { InstrumentFamily } from '../../domain/modes/types';
import type { GuitarTuningConfig } from '../../domain/tuning';
import {
  importTabImage,
  importTabPdf,
  type VisualImportOptions,
  type PdfTabParseResult,
} from '../pdfTabImporter';
import { parseGuitarProFile } from './guitarProParser';
import { parseMusicXmlTab, type ImportedTabTrack } from './musicXmlParser';

export type { ImportedTabTrack } from './musicXmlParser';

export interface UnifiedTabImportResult extends PdfTabParseResult {
  readonly tuning?: GuitarTuningConfig;
  readonly instrument?: InstrumentFamily;
  readonly tracks?: readonly ImportedTabTrack[];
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
  options: VisualImportOptions & { preferredInstrument?: InstrumentFamily } = {},
): Promise<UnifiedTabImportResult> {
  const { preferredInstrument, onProgress } = options;
  options.signal?.throwIfAborted();
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.gp') || lower.endsWith('.gpx')) {
    onProgress?.({ phase: 'parsing', message: 'Parsing Guitar Pro archive…', logs: ['Tier 0: Reading Guitar Pro (.gp/.gpx) archive'] });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parsed = await parseGuitarProFile(bytes, { preferredInstrument });
    const trackSummary =
      parsed.tracks.length > 1 ? ` across ${parsed.tracks.length} tracks` : '';
    onProgress?.({
      phase: 'done',
      message: `Imported ${parsed.bars.length} bars${trackSummary} from Guitar Pro`,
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
      message: `Imported ${parsed.bars.length} bars${trackSummary} from MusicXML`,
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
    };
  }

  if (isTabImageFile(file)) {
    return importTabImage(file, options);
  }

  return importTabPdf(file, options);
}
