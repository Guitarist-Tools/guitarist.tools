import { isTauriRuntime } from '../audio/nativeRhythmBridge';

export type DesktopDocumentKey = 'practice' | 'tab-library' | 'audio-prefs';

export interface DesktopStorageInfo {
  readonly dataDir: string;
  readonly defaultDataDir: string;
  readonly isCustomDir: boolean;
  readonly isPortable?: boolean;
  readonly tracksDir: string;
  readonly modelsCacheDir: string;
  readonly practiceBytes: number;
  readonly tabLibraryBytes: number;
  readonly tracksBytes: number;
  readonly tracksJobCount: number;
  readonly modelsBytes: number;
  readonly totalBytes: number;
}

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

/** Returns null in web mode; otherwise inspects the portable Desktop data folder on disk. */
export async function getDesktopStorageInfo(): Promise<DesktopStorageInfo | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<DesktopStorageInfo>('get_desktop_storage_info');
}

/** Reads a JSON document from the Desktop data folder (`practice.json`, `tab-library.json`, etc.). */
export async function readDesktopDocument(docKey: DesktopDocumentKey): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<string | null>('read_desktop_document', { docKey });
}

/** Atomically writes a pretty-printed JSON document into the Desktop data folder. */
export async function writeDesktopDocument(docKey: DesktopDocumentKey, jsonContent: string): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke('write_desktop_document', { docKey, jsonContent });
}

/** Switches the Desktop data folder (e.g. to iCloud Drive, Dropbox, or Documents) with optional migration. */
export async function setDesktopDataDir(
  newDir: string | null,
  migrateExisting: boolean,
): Promise<DesktopStorageInfo> {
  const invoke = await getInvoke();
  return invoke<DesktopStorageInfo>('set_desktop_data_dir', { newDir, migrateExisting });
}

/** Reveals the Desktop data directory (or a specific track stems folder) in Finder / Explorer / file manager. */
export async function revealDesktopDataDir(subpath?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke('reveal_desktop_data_dir', { subpath: subpath ?? null });
}

/** Formats byte counts into compact human-readable storage sizes. */
export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}
