import { mergeStudies, normalizeStudies, type StudyLibrary } from '../domain/studies';

const DATABASE = 'guitarist_tools_studies_v1';
const STORE = 'revisions';
const FALLBACK = 'guitarist_tools_studies_fallback_v1';

let connection: IDBDatabase | undefined;

function resetConnection(target?: IDBDatabase) {
  if (!target || connection === target) {
    connection = undefined;
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'revision' });
    request.onblocked = () => reject(new Error('IndexedDB open blocked by another tab'));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => resetConnection(db);
      db.onversionchange = () => {
        db.close();
        resetConnection(db);
      };
      resolve(db);
    };
  });
}

async function runWithDatabase<T>(operation: (db: IDBDatabase) => Promise<T>): Promise<T> {
  try {
    const db = (connection ??= await openDatabase());
    return await operation(db);
  } catch {
    resetConnection();
    const db = (connection = await openDatabase());
    try {
      return await operation(db);
    } catch (retryError) {
      resetConnection(db);
      throw retryError;
    }
  }
}

// A blocked database may leave the browser with only the revisions authored
// offline. Only an explicit reset or backup restore can supersede the database.
function readFallback() {
  try {
    const raw = localStorage.getItem(FALLBACK);
    if (!raw) return;
    const pending = JSON.parse(raw);
    const rows = Array.isArray(pending) ? pending : pending?.studies;
    if (!Array.isArray(rows)) return;
    const studies = normalizeStudies(rows);
    return { studies, replace: pending.replace === true && studies.length === rows.length };
  } catch {
    // Browsers can disable localStorage independently of IndexedDB.
  }
}

/** Keep immutable revisions in separate records so new saves don't rewrite older scores. */
export async function loadWebStudies(): Promise<StudyLibrary> {
  const fallback = readFallback();
  let stored: StudyLibrary;
  try {
    const rows = await runWithDatabase(
      (db) =>
        new Promise<unknown>((resolve, reject) => {
          const request = db.transaction(STORE).objectStore(STORE).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        }),
    );
    stored = normalizeStudies(rows);
  } catch {
    return fallback?.studies ?? [];
  }
  if (!fallback) return stored;
  const recovered = fallback.replace ? fallback.studies : mergeStudies(stored, fallback.studies);
  // A read-only database can still supply revisions. If recovery writes fail,
  // keep the existing fallback and make the combined library available now.
  try { await saveWebStudies(recovered, stored, fallback.replace); } catch { /* retry on next load */ }
  return recovered;
}

export async function saveWebStudies(studies: StudyLibrary, previous: StudyLibrary, replace: boolean) {
  const pending = readFallback();
  if (!replace && pending) {
    // An earlier write may have failed during this same session.
    studies = mergeStudies(studies, pending.studies);
    replace = pending.replace;
    previous = [];
  }
  try {
    await runWithDatabase(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const known = new Set(previous.map(({ revision }) => revision));
          const transaction = db.transaction(STORE, 'readwrite');
          const store = transaction.objectStore(STORE);
          if (replace) store.clear();
          for (const record of studies) {
            if (replace || !known.has(record.revision)) store.put(record);
          }
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        }),
    );
  } catch {
    // Fallback only for browsers that block IndexedDB or reject writes.
    localStorage.setItem(FALLBACK, JSON.stringify({ studies, replace }));
    return;
  }
  try { localStorage.removeItem(FALLBACK); } catch { /* IndexedDB succeeded. */ }
}
