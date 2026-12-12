import { normalizeStudies, type StudyLibrary } from '../domain/studies';

const DATABASE = 'guitarist_tools_studies_v1';
const STORE = 'revisions';
const FALLBACK = 'guitarist_tools_studies_fallback_v1';

let connection: IDBDatabase | undefined;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'revision' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

/** Keep immutable revisions in separate records so new saves don't rewrite older scores. */
export async function loadWebStudies(): Promise<StudyLibrary> {
  let fallback: StudyLibrary | undefined;
  try {
    const raw = localStorage.getItem(FALLBACK);
    if (raw) fallback = normalizeStudies(JSON.parse(raw));
  } catch {
    // Browsers can disable localStorage independently of IndexedDB.
  }
  try {
    connection ??= await openDatabase();
    const request = connection.transaction(STORE).objectStore(STORE).getAll();
    const rows = await new Promise<unknown>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (fallback) {
      await saveWebStudies(fallback, [], true);
      return fallback;
    }
    return normalizeStudies(rows);
  } catch {
    return fallback ?? [];
  }
}

export async function saveWebStudies(studies: StudyLibrary, previous: StudyLibrary, replace: boolean) {
  try {
    const db = connection ??= await openDatabase();
    const known = new Set(previous.map(({ revision }) => revision));
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    if (replace) store.clear();
    for (const record of studies) {
      if (replace || !known.has(record.revision)) store.put(record);
    }
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    // Fallback only for browsers that block IndexedDB or reject writes.
    localStorage.setItem(FALLBACK, JSON.stringify(studies));
    return;
  }
  try { localStorage.removeItem(FALLBACK); } catch { /* IndexedDB succeeded. */ }
}
