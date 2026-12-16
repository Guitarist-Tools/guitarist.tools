import { inferTuningInstrument, type GuitarTuningConfig } from '../../domain/tuning';
import type { PdfTabParseResult } from '../pdfTabImporter';

export interface StripCheckpoint {
  labels: string[];
  completed: Record<number, PdfTabParseResult>;
  failures: Record<number, string>;
}

export const MAX_INLINE_PDF_BYTES = 18 * 1024 * 1024;
const SCHEMA_VERSION = 1;
const STORE = 'imports';
const LIMIT = 3;
const WEEK = 7 * 24 * 60 * 60 * 1000;
interface Snapshot { savedAt: number; data: string }
const fallback = new Map<string, Snapshot>();

/** Version the strip layout and parsing contract. Provider changes are valid retries. */
export async function stripCheckpointKey(file: File, tuning: GuitarTuningConfig, staffPage = 1): Promise<string> {
  if (file.size > MAX_INLINE_PDF_BYTES) throw new RangeError('PDF exceeds the AI import limit.');
  const context = JSON.stringify([SCHEMA_VERSION, tuning.stringCount, tuning.midiNotes, inferTuningInstrument(tuning), staffPage]);
  const bytes = await new Blob([context, file]).arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function validStrip(strip: PdfTabParseResult): boolean {
  const tuning = strip?.tuning;
  if (tuning && (!Array.isArray(tuning.midiNotes) || tuning.midiNotes.length !== tuning.stringCount ||
    !tuning.midiNotes.every(Number.isInteger) || tuning.stringCount < 4 || tuning.stringCount > 8)) return false;
  return (strip?.method === 'openai' || strip?.method === 'gemini-ai') &&
    [strip.title, strip.artist, strip.model].every(field => field === undefined || typeof field === 'string') &&
    (strip.bpm === undefined || Number.isFinite(strip.bpm)) &&
    typeof strip.ascii === 'string' && Array.isArray(strip.bars) && strip.bars.length > 0 &&
    strip.bars.every(bar => Array.isArray(bar?.columns) && bar.columns.length === bar.stepsPerBar &&
      bar.stepsPerBar > 0 && bar.stepsPerBar <= 64 && bar.columns.every(col =>
        Array.isArray(col?.notes) && col.notes.every(note =>
          Number.isInteger(note?.stringIndex) && note.stringIndex >= 0 &&
          note.stringIndex < (tuning?.stringCount ?? 8) && Number.isInteger(note.fret) &&
          Number.isFinite(note.midiNote))));
}

function decode(row?: Snapshot): StripCheckpoint | undefined {
  if (!row || !Number.isFinite(row.savedAt) || row.savedAt <= Date.now() - WEEK) return;
  try {
    const checkpoint = JSON.parse(row.data) as StripCheckpoint;
    const { labels, completed, failures } = checkpoint;
    if (!Array.isArray(labels) || labels.length < 2 || !labels.every(label => typeof label === 'string')) return;
    const validIndex = (index: string) => /^\d+$/.test(index) && Object.hasOwn(labels, index);
    if (!completed || typeof completed !== 'object' || Array.isArray(completed) ||
      !Object.entries(completed).every(([index, strip]) => validIndex(index) && validStrip(strip))) return;
    if (!failures || typeof failures !== 'object' || Array.isArray(failures) ||
      !Object.entries(failures).every(([index, reason]) =>
        validIndex(index) && !Object.hasOwn(completed, index) && typeof reason === 'string')) return;
    return checkpoint;
  } catch {
    return undefined;
  }
}

// Prune by timestamp without loading other scores into memory. Wait for commit, including quota checks.
async function withStore<T>(operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('guitarist_tools_tab_imports', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE).createIndex('savedAt', 'savedAt');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
    open.onblocked = () => {
      open.onsuccess = () => open.result.close();
      reject(new Error('Tab import storage is blocked.'));
    };
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = operation(store);
      const cursor = store.index('savedAt').openKeyCursor(null, 'prev');
      let kept = 0;
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        if (Number(item.key) <= Date.now() - WEEK || ++kept > LIMIT) store.delete(item.primaryKey);
        item.continue();
      };
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Finish in-flight writes before discard or reset, including when IndexedDB fails.
let pending: Promise<unknown> = Promise.resolve();
function inOrder<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation, operation);
  pending = result;
  return result;
}

/** Query after loading an existing checkpoint to distinguish session-only recovery. */
export function isStripCheckpointPersistent(key: string): boolean {
  return !fallback.has(key);
}

export async function loadStripCheckpoint(key: string): Promise<StripCheckpoint | undefined> {
  return inOrder(async () => {
    const row = fallback.get(key) ?? await withStore<Snapshot | undefined>(store => store.get(key)).catch(() => undefined);
    const checkpoint = decode(row);
    if (row && !checkpoint) {
      fallback.delete(key);
      await withStore(store => store.delete(key)).catch(() => undefined);
    }
    return checkpoint;
  });
}

export async function saveStripCheckpoint(key: string, checkpoint: StripCheckpoint): Promise<boolean> {
  // Freeze a copy before the next strip mutates the running result. Never retain request data.
  const { labels, failures } = checkpoint;
  const completed = Object.fromEntries(Object.entries(checkpoint.completed).map(([index, strip]) => {
    const { title, artist, bpm, tuning, ascii, bars, method, model } = strip;
    return [index, { title, artist, bpm, tuning, ascii, bars, method, model }];
  }));
  const row = { savedAt: Date.now(), data: JSON.stringify({ labels, completed, failures }) };
  return inOrder(async () => {
    fallback.delete(key);
    try {
      await withStore(store => store.put(row, key));
      return true;
    } catch {
      fallback.set(key, row);
      for (const [id, saved] of fallback) {
        if (saved.savedAt <= Date.now() - WEEK || fallback.size > LIMIT) fallback.delete(id);
      }
      return false;
    }
  });
}

export async function clearStripCheckpoint(key: string): Promise<void> {
  return inOrder(async () => {
    fallback.delete(key);
    await withStore(store => store.delete(key)).catch(() => undefined);
  });
}

export async function clearAllStripCheckpoints(): Promise<void> {
  return inOrder(async () => {
    fallback.clear();
    await withStore(store => store.clear()).catch(() => undefined);
  });
}
