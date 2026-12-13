import { isTauriRuntime } from '../../audio/nativeRhythmBridge';
import { showAppToast } from '../../components/ui/AppToast';
import { downloadBlobFile } from '../../utils/blobDownload';
import { generateTabPdf } from './tabPdfGenerator';
import { buildPdfFilename, type TabPdfDocument } from './types';

export interface TabPdfExportResult {
  readonly filename: string;
  readonly pageCount: number;
  readonly savedPath?: string;
}

const OBJECT_URL_REVOKE_DELAY_MS = 10_000;

/**
 * Generates a vector PDF for any guitar tab document and saves/downloads it cleanly
 * on both Web browsers (Blob download) and the Tauri Desktop app (OS Downloads folder).
 */
export async function exportTabDocumentToPdf(
  doc: TabPdfDocument,
  customFilename?: string,
): Promise<TabPdfExportResult> {
  const { bytes, pageCount } = generateTabPdf(doc);
  const singleTrackName = doc.tracks.length === 1 ? doc.tracks[0]?.name : undefined;
  const filename = customFilename ?? buildPdfFilename(doc.title, singleTrackName);

  if (isTauriRuntime()) {
    const nativePath = await trySavePdfInTauri(filename, bytes);
    if (nativePath) {
      showAppToast({
        tone: 'success',
        message: `Exported ${filename} (${pageCount} ${pageCount === 1 ? 'page' : 'pages'})`,
      });
      return { filename, pageCount, savedPath: nativePath };
    }
  }

  triggerBrowserPdfDownload(filename, bytes);
  showAppToast({
    tone: 'success',
    message: `Exported ${filename} (${pageCount} ${pageCount === 1 ? 'page' : 'pages'})`,
  });
  return { filename, pageCount };
}

async function trySavePdfInTauri(filename: string, bytes: Uint8Array): Promise<string | null> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<string>('save_exported_pdf', {
      filename,
      bytes: Array.from(bytes),
    });
  } catch (err) {
    console.warn('Native PDF save unavailable; falling back to browser download.', err);
    return null;
  }
}

function triggerBrowserPdfDownload(filename: string, bytes: Uint8Array): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  downloadBlobFile(new Blob([copy], { type: 'application/pdf' }), filename, OBJECT_URL_REVOKE_DELAY_MS);
}
