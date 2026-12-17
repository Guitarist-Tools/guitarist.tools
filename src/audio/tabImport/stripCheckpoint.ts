import { inferTuningInstrument, normalizeGuitarTuning, sameTuning, type GuitarTuningConfig } from '../../domain/tuning';
import type { PdfTabParseResult } from '../pdfTabImporter';

export interface StripCheckpoint {
  labels: string[];
  completed: Record<number, PdfTabParseResult>;
  failures: Record<number, string>;
}

interface TuningProgress {
  tuning: GuitarTuningConfig;
  done: number;
  total: number;
}

export interface StripRecoveryLookup {
  key?: string;
  checkpoint?: StripCheckpoint;
  differentTuning?: TuningProgress;
  lookupFailed: boolean;
  persistent: boolean;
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

const UTF8_ENCODER = new TextEncoder();

async function readCheckedFileBytes(file: File): Promise<Uint8Array> {
  if (file.size > MAX_INLINE_PDF_BYTES) throw new RangeError('PDF exceeds the AI import limit.');
  return new Uint8Array(await file.arrayBuffer());
}

async function hashCheckpointBytes(
  fileBytes: Uint8Array,
  tuning: GuitarTuningConfig,
  staffPage = 1,
): Promise<string> {
  const context = JSON.stringify([
    SCHEMA_VERSION,
    tuning.stringCount,
    tuning.midiNotes,
    inferTuningInstrument(tuning),
    staffPage,
  ]);
  const prefix = UTF8_ENCODER.encode(context);
  const combined = new Uint8Array(prefix.byteLength + fileBytes.byteLength);
  combined.set(prefix, 0);
  combined.set(fileBytes, prefix.byteLength);
  const digest = await crypto.subtle.digest('SHA-256', combined);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/** Version the strip layout and parsing contract. Provider changes are valid retries. */
export async function stripCheckpointKey(file: File, tuning: GuitarTuningConfig, staffPage = 1): Promise<string> {
  const fileBytes = await readCheckedFileBytes(file);
  return hashCheckpointBytes(fileBytes, tuning, staffPage);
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

// Prune by timestamp. The optional visitor runs only for retained entries, after the primary request.
async function withStore<T>(
  operation: (store: IDBObjectStore) => IDBRequest<T>,
  keepKey?: string,
  visit?: (store: IDBObjectStore, key: string) => void,
): Promise<T> {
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
        const key = item.primaryKey;
        if (!Number.isFinite(ts) || ts <= now - WEEK || ++kept > LIMIT) {
          store.delete(key);
        } else if (typeof key === 'string') {
          visit?.(store, key);
        }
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

async function readCheckpoint(key: string, onMiss?: (key: string, row: Snapshot) => void) {
  const memory = decode(fallback.get(key));
  if (memory) return memory;
  fallback.delete(key);

  let checkpoint: StripCheckpoint | undefined;
  await withStore(store => {
    const read = store.get(key);
    read.onsuccess = () => {
      checkpoint = decode(read.result);
      if (read.result && !checkpoint) store.delete(key);
    };
    return read;
  }, undefined, (store, id) => {
    // On a miss, inspect other entries one at a time. Never collect full scores.
    if (!onMiss || checkpoint || id === key || fallback.has(id)) return;
    const read = store.get(id);
    read.onsuccess = () => onMiss(id, read.result);
  });
  return checkpoint;
}

export async function loadStripCheckpoint(key: string): Promise<StripCheckpoint | undefined> {
  return inOrder(() => readCheckpoint(key)).catch(() => undefined);
}

/** Suggest another tuning only when hashing this exact file with its pitches reproduces a saved key. */
export async function lookupStripRecovery(
  file: File, tuning: GuitarTuningConfig, staffPage?: number, signal?: AbortSignal,
): Promise<StripRecoveryLookup> {
  const result: StripRecoveryLookup = { persistent: false, lookupFailed: false };
  const candidates: (TuningProgress & { key: string; savedAt: number })[] = [];
  function consider(key: string, row: Snapshot) {
    if (signal?.aborted || !/^[a-f0-9]{64}$/.test(key)) return;
    const saved = decode(row);
    if (!saved) return;
    const strips = Object.values(saved.completed);
    const raw = strips.find(strip => strip.tuning)?.tuning;
    if (!raw || sameTuning(raw, tuning)) return;
    const candidate = normalizeGuitarTuning(raw);
    if (!sameTuning(raw, candidate) || strips.some(strip => strip.tuning && !sameTuning(strip.tuning, candidate))) return;
    candidates.push({ key, savedAt: row.savedAt, tuning: candidate, done: strips.length, total: saved.labels.length });
  }

  try {
    const fileBytes = await readCheckedFileBytes(file);
    if (signal?.aborted) return result;
    const key = await hashCheckpointBytes(fileBytes, tuning, staffPage);
    if (signal?.aborted) return result;
    result.key = key;
    result.checkpoint = await inOrder(() => readCheckpoint(key, consider)).catch(() => {
      result.lookupFailed = true;
      return undefined;
    });
    result.persistent = !result.lookupFailed && isStripCheckpointPersistent(key);
    if (result.checkpoint || signal?.aborted) return result;
    fallback.forEach((row, id) => consider(id, row));

    // A different PDF may use the same tuning. Hash once per set of pitches using the single read buffer.
    const keys = new Map<string, string>();
    for (const candidate of candidates.sort((a, b) => b.savedAt - a.savedAt)) {
      if (signal?.aborted) break;
      const { tuning: other, done, total } = candidate;
      const signature = JSON.stringify([inferTuningInstrument(other), other.midiNotes]);
      const digest = keys.get(signature) ?? await hashCheckpointBytes(fileBytes, other, staffPage);
      keys.set(signature, digest);
      if (candidate.key === digest) {
        result.differentTuning = { tuning: other, done, total };
        result.lookupFailed = false;
        break;
      }
    }
  } catch {
    result.lookupFailed = true;
  }
  return result;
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
