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
const MIN_STRINGS = 4;
const MAX_STRINGS = 8;
const MAX_STEPS_PER_BAR = 64;
const MAX_FRET = 24;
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

function validNote(note: PdfTabParseResult['bars'][number]['columns'][number]['notes'][number], maxStrings: number): boolean {
  return Number.isInteger(note?.stringIndex) &&
    note.stringIndex >= 0 &&
    note.stringIndex < maxStrings &&
    Number.isInteger(note.fret) &&
    note.fret >= 0 &&
    note.fret <= MAX_FRET &&
    Number.isFinite(note.midiNote);
}

function validStrip(strip: PdfTabParseResult): boolean {
  const tuning = strip?.tuning;
  if (tuning && (!Array.isArray(tuning.midiNotes) || tuning.midiNotes.length !== tuning.stringCount ||
    !tuning.midiNotes.every(Number.isInteger) || tuning.stringCount < MIN_STRINGS || tuning.stringCount > MAX_STRINGS)) {
    return false;
  }
  const maxStrings = tuning?.stringCount ?? MAX_STRINGS;
  return (strip?.method === 'openai' || strip?.method === 'gemini-ai') &&
    [strip.title, strip.artist, strip.model].every(field => field === undefined || typeof field === 'string') &&
    (strip.bpm === undefined || Number.isFinite(strip.bpm)) &&
    typeof strip.ascii === 'string' && Array.isArray(strip.bars) && strip.bars.length > 0 &&
    strip.bars.every(bar => Array.isArray(bar?.columns) && bar.columns.length === bar.stepsPerBar &&
      bar.stepsPerBar > 0 && bar.stepsPerBar <= MAX_STEPS_PER_BAR &&
      bar.columns.every(col => Array.isArray(col?.notes) && col.notes.every(note => validNote(note, maxStrings))));
}

function decode(row?: Snapshot): StripCheckpoint | undefined {
  if (!row || typeof row.data !== 'string' || !Number.isFinite(row.savedAt) || row.savedAt <= Date.now() - WEEK) {
    return undefined;
  }
  try {
    const checkpoint = JSON.parse(row.data) as StripCheckpoint;
    if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) return undefined;
    const { labels, completed, failures } = checkpoint;
    if (!Array.isArray(labels) || labels.length < 2 || !labels.every(label => typeof label === 'string')) return;
    const validIndex = (index: string) => /^\d+$/.test(index) && Object.hasOwn(labels, index);
    if (!completed || typeof completed !== 'object' || Array.isArray(completed) ||
      !Object.entries(completed).every(([index, strip]) => validIndex(index) && validStrip(strip))) return;
    if (!failures || typeof failures !== 'object' || Array.isArray(failures) ||
      !Object.entries(failures).every(([index, reason]) =>
        validIndex(index) && !Object.hasOwn(completed, index) && typeof reason === 'string')) return;
    if (Object.keys(completed).length === 0 && Object.keys(failures).length === 0) return undefined;
    return checkpoint;
  } catch {
    return undefined;
  }
}

function pruneFallback(now: number, keepKey?: string): void {
  for (const [id, saved] of fallback) {
    if (id === keepKey) continue;
    if (!Number.isFinite(saved.savedAt) || saved.savedAt <= now - WEEK) {
      fallback.delete(id);
    }
  }
  for (const id of fallback.keys()) {
    if (fallback.size <= LIMIT) break;
    if (id === keepKey) continue;
    fallback.delete(id);
  }
}

// Prune by timestamp without loading other scores into memory. Wait for commit, including quota checks.
async function withStore<T>(operation: (store: IDBObjectStore) => IDBRequest<T>, keepKey?: string): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('guitarist_tools_tab_imports', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE).createIndex('savedAt', 'savedAt');
    open.onerror = () => reject(open.error ?? new Error('Tab import storage could not be opened.'));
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
      const now = Date.now();
      const cursor = store.index('savedAt').openKeyCursor(null, 'prev');
      let kept = keepKey === undefined ? 0 : 1;
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        if (keepKey !== undefined && item.primaryKey === keepKey) {
          item.continue();
          return;
        }
        const ts = typeof item.key === 'number' ? item.key : Number.NaN;
        if (!Number.isFinite(ts) || ts <= now - WEEK || ++kept > LIMIT) store.delete(item.primaryKey);
        item.continue();
      };
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error('Tab import storage transaction aborted.'));
    });
  } finally {
    db.close();
  }
}

// Finish in-flight writes before discard or reset, including when IndexedDB fails.
let pending: Promise<void> = Promise.resolve();
function inOrder<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation, operation);
  pending = result.then(() => undefined, () => undefined);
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
      await withStore(store => store.put(row, key), key);
      return true;
    } catch {
      fallback.set(key, row);
      pruneFallback(Date.now(), key);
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
    if (typeof indexedDB === 'undefined') return;
    await withStore(store => store.clear());
  });
}
