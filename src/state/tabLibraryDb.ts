import { useCallback, useEffect, useRef, useState } from 'react';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import {
  createDefaultTabLibrary,
  type CustomTabDocument,
  type TabFolder,
  type TabLibraryState,
} from '../domain/tabBuilder';
import {
  ensureSongsFolder,
  migrateUploadedTabSongsToLibrary,
} from '../domain/tabLibraryMigration';
import type { UploadedTabSong } from '../domain/tabModel';
import type { TranscriptionRecord } from '../domain/transcription';
import { readDesktopDocument, writeDesktopDocument } from './desktopStorage';
import { SYNC_RELOAD_EVENT, subscribeSyncDataUpdated } from '../sync/syncEvents';

const DB_NAME = 'guitarist_tools_tab_library_v1';
const STORE_NAME = 'library';
const RECORD_KEY = 'root';
const FALLBACK_STORAGE_KEY = 'guitarist_tools_tab_library_fallback_v1';
const PENDING_PROJECTS_KEY = 'guitarist_tools_pending_transcriptions_v1';
const SYNC_EVENT = 'gt:tab-library-updated';
const PERSIST_DEBOUNCE_MS = 240;
const MAX_LOCAL_FALLBACK_BYTES = 1_500_000;

interface TabLibrarySyncDetail {
  state: TabLibraryState;
  revision: number;
}

let memoryCache: TabLibraryState | null = null;
// A failed desktop read can leave a usable fallback in memory. Never base an MCP write on it.
let desktopReadFailed = false;
let latestRevision = 0;
let persistTimer: number | null = null;
let persistInFlight: Promise<void> | null = null;
let lastPersistedRevision = 0;
let persistGeneration = 0;
let persistedProjects: TabLibraryState['transcriptions'];

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function isValidFolderEntry(val: unknown): boolean {
  return isRecord(val) && typeof val.id === 'string' && typeof val.name === 'string';
}

function isValidTabEntry(val: unknown): boolean {
  return isRecord(val) && typeof val.id === 'string' && Array.isArray(val.bars);
}

function isValidLibraryState(val: unknown): val is TabLibraryState {
  if (!isRecord(val)) return false;
  return (
    val.version === 1
    && Array.isArray(val.folders)
    && val.folders.every(isValidFolderEntry)
    && Array.isArray(val.tabs)
    && val.tabs.every(isValidTabEntry)
  );
}

async function readDesktopLibrary(strict = false): Promise<TabLibraryState | null> {
  try {
    const raw = await readDesktopDocument('tab-library');
    desktopReadFailed = false;
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidLibraryState(parsed)) {
      throw new Error('Invalid tab library.');
    }
    return parsed;
  } catch {
    desktopReadFailed = true;
    if (strict) throw new Error('Could not read the desktop tab library.');
    return null;
  }
}

function openLibraryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLocalFallback(): TabLibraryState | null {
  try {
    const raw = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidLibraryState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalFallback(serialized: string): void {
  if (serialized.length > MAX_LOCAL_FALLBACK_BYTES) return;
  try {
    window.localStorage.setItem(FALLBACK_STORAGE_KEY, serialized);
  } catch {
    // Ignore quota/private-mode errors
  }
}

function broadcastSync(state: TabLibraryState, revision: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<TabLibrarySyncDetail>(SYNC_EVENT, { detail: { state, revision } }),
  );
}

async function persistSnapshotToStorage(state: TabLibraryState): Promise<void> {
  const serialized = JSON.stringify(state);
  writeLocalFallback(serialized);

  if (isTauriRuntime()) {
    await writeDesktopDocument('tab-library', serialized).then(() => {
      desktopReadFailed = false;
    }).catch(() => {});
  }
  await writeIndexedDb(state);
}

async function writeIndexedDb(state: TabLibraryState) {
  const db = await openLibraryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(state, RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  db.close();
}

/**
 * Serializes all async disk/IndexedDB writes so older keystrokes can never overwrite newer
 * edits, and always flushes the latest `memoryCache` if mutations arrived mid-write.
 */
async function flushPersistQueue(change?: () => Promise<TabLibraryState>) {
  if (persistTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  const generationAtStart = persistGeneration;
  while (persistInFlight) {
    await persistInFlight;
    if (!change || generationAtStart !== persistGeneration) return;
  }

  const result = change?.();
  persistInFlight = (async () => {
    // The external caller receives its own failure. Drain any queued UI edits either way.
    if (result) await result.catch(() => {});
    while (
      memoryCache &&
      lastPersistedRevision < latestRevision &&
      persistGeneration === generationAtStart
    ) {
      const targetRev = latestRevision;
      const targetState = memoryCache;
      await persistSnapshotToStorage(targetState);
      if (persistGeneration !== generationAtStart) break;
      if (targetRev > lastPersistedRevision) persistedProjects = targetState.transcriptions;
      lastPersistedRevision = Math.max(lastPersistedRevision, targetRev);
    }
  })();

  try {
    await persistInFlight;
    return result;
  } finally {
    persistInFlight = null;
  }
}

function getLatestTimestamp(state: TabLibraryState): string {
  let maxTs = '';
  if (Array.isArray(state.transcriptions)) {
    for (const item of state.transcriptions) {
      if (typeof item?.updatedAt === 'string' && item.updatedAt > maxTs) maxTs = item.updatedAt;
    }
  }
  for (const tab of state.tabs) {
    if (tab.updatedAt && tab.updatedAt > maxTs) maxTs = tab.updatedAt;
  }
  for (const folder of state.folders) {
    if (folder.updatedAt && folder.updatedAt > maxTs) maxTs = folder.updatedAt;
  }
  return maxTs;
}

function flushOnPageHide(): void {
  if (!memoryCache || lastPersistedRevision >= latestRevision) return;
  writeLocalFallback(JSON.stringify(memoryCache));
  // A queued write cannot start until the previous transaction finishes. On
  // reload, native disk may still be stale and a large library may not fit the
  // web fallback. Keep just the changed projects for this tab's next load.
  try {
    const saved = new Set(persistedProjects);
    const pending = memoryCache.transcriptions?.filter(row => !saved.has(row));
    if (pending?.length) window.sessionStorage.setItem(PENDING_PROJECTS_KEY, JSON.stringify(pending));
  } catch {
    // Storage can be unavailable or full.
  }
  void flushPersistQueue();
}

function scheduleDebouncedPersist(): void {
  if (typeof window === 'undefined') {
    void flushPersistQueue();
    return;
  }
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
  }
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    void flushPersistQueue();
  }, PERSIST_DEBOUNCE_MS);
}

/** Synchronously applies a library state transition and schedules serialized async persistence. */
function applyLibraryTransition(
  updater: (prev: TabLibraryState) => TabLibraryState,
  immediatePersist: boolean,
): TabLibraryState {
  const base = memoryCache ?? createDefaultTabLibrary();
  const next = updater(base);
  latestRevision += 1;
  memoryCache = next;
  broadcastSync(next, latestRevision);
  if (immediatePersist) {
    void flushPersistQueue();
  } else {
    scheduleDebouncedPersist();
  }
  return next;
}

/** Resets module cache & revision state (for unit tests only). */
export function __resetTabLibraryCacheForTests(): void {
  if (persistTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  memoryCache = null;
  desktopReadFailed = false;
  latestRevision = 0;
  lastPersistedRevision = 0;
  persistGeneration = 0;
  persistedProjects = undefined;
  persistInFlight = null;
}

/** Same ordering as the desktop merge. Playback cannot replace a newer edit. */
function keepPendingTranscriptions(disk: TabLibraryState, pending: TabLibraryState['transcriptions']): TabLibraryState {
  if (!Array.isArray(pending) || !pending.length) return disk;
  const rows = new Map((Array.isArray(disk.transcriptions) ? disk.transcriptions : [])
    .filter(row => row?.id).map(row => [row.id, row]));
  const edited = (row: TranscriptionRecord) => 'editedAt' in row ? row.editedAt : row.updatedAt;
  let changed = false;
  for (const row of pending) {
    if (!row?.id) continue;
    const other = rows.get(row.id);
    if (!other || edited(row) > edited(other)
      || (edited(row) === edited(other) && row.updatedAt > other.updatedAt)) {
      rows.set(row.id, row);
      changed = true;
    }
  }
  return changed ? {...disk, transcriptions: [...rows.values()]} : disk;
}

/**
 * Cancels any scheduled debounced tab-library write timer, invalidates any queued follow-up
 * persist iterations, and awaits an already in-flight disk write so switching data directories
 * can never race with a pending write from the previous folder.
 */
export async function cancelPendingTabLibraryPersist(): Promise<void> {
  persistGeneration += 1;
  if (persistTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (persistInFlight) {
    await persistInFlight;
  }
}

/**
 * Cleanly replaces the in-memory & web-cached tab library with the newly active Desktop
 * data directory's `tab-library.json` (or an empty default library if absent) without merging
 * stale in-memory state from the previous folder or writing back to disk.
 */
export async function resetAndReloadTabLibraryFromDisk(): Promise<TabLibraryState> {
  await cancelPendingTabLibraryPersist();
  let next: TabLibraryState = createDefaultTabLibrary();
  if (isTauriRuntime()) {
    desktopReadFailed = true;
    const parsed = await readDesktopLibrary();
    if (parsed) next = ensureSongsFolder(parsed).library;
  }
  memoryCache = next;
  persistedProjects = next.transcriptions;
  latestRevision += 1;
  const revision = latestRevision;
  lastPersistedRevision = latestRevision;
  writeLocalFallback(JSON.stringify(next));
  const db = await openLibraryDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(next, RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  }
  if (revision === latestRevision) broadcastSync(next, revision);
  return next;
}

/** Forces a fresh reload of `tab-library.json` from native disk after two-way device sync. */
export async function reloadTabLibraryFromDisk(): Promise<TabLibraryState | null> {
  if (!isTauriRuntime()) return null;
  const persistedBeforeRead = lastPersistedRevision;
  if (persistInFlight) {
    await persistInFlight;
  }
  try {
    const parsed = await readDesktopLibrary();
    if (!parsed) return null;
    const ensured = ensureSongsFolder(parsed);
    // An incoming sync can arrive during the debounce after a fret edit.
    if (memoryCache && latestRevision > persistedBeforeRead) {
      const next = keepPendingTranscriptions(ensured.library, memoryCache.transcriptions);
      if (next !== ensured.library) {
        await saveTabLibrary(next);
        return next;
      }
    }
    memoryCache = ensured.library;
    persistedProjects = ensured.library.transcriptions;
    latestRevision += 1;
    const revision = latestRevision;
    lastPersistedRevision = latestRevision;
    writeLocalFallback(JSON.stringify(ensured.library));
    const db = await openLibraryDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(ensured.library, RECORD_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
      db.close();
    }
    if (revision === latestRevision) broadcastSync(ensured.library, revision);
    return memoryCache;
  } catch {
    return null;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushOnPageHide);
  window.addEventListener(SYNC_RELOAD_EVENT, () => {
    void reloadTabLibraryFromDisk();
  });
  if (isTauriRuntime()) {
    void subscribeSyncDataUpdated(() => {
      void reloadTabLibraryFromDisk();
    });
  }
}

function recoverProjects(library: TabLibraryState): TabLibraryState {
  persistedProjects = library.transcriptions;
  try {
    const raw = window.sessionStorage.getItem(PENDING_PROJECTS_KEY);
    if (!raw) return library;
    window.sessionStorage.removeItem(PENDING_PROJECTS_KEY);
    return keepPendingTranscriptions(library, JSON.parse(raw));
  } catch {
    return library;
  }
}

/** Loads the nested folder & tabs collection from Desktop disk (or IndexedDB + localStorage on web). */
export async function loadTabLibrary(strict = false): Promise<TabLibraryState> {
  if (memoryCache) {
    if (strict && desktopReadFailed) throw new Error('Could not read the desktop tab library.');
    return memoryCache;
  }

  const revAtStart = latestRevision;

  if (isTauriRuntime()) {
    const parsed = await readDesktopLibrary(strict);
    if (parsed) {
      if (latestRevision !== revAtStart && memoryCache) return memoryCache;
      const recovered = recoverProjects(parsed);
      const ensured = ensureSongsFolder(recovered);
      memoryCache = ensured.library;
      if (ensured.changed || recovered !== parsed) {
        await saveTabLibrary(ensured.library);
      }
      return memoryCache;
    }
  }

  const db = await openLibraryDb();
  if (db) {
    const fromIdb = await new Promise<TabLibraryState | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => resolve(isValidLibraryState(req.result) ? req.result : null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    db.close();
    if (fromIdb) {
      if (latestRevision !== revAtStart && memoryCache) return memoryCache;
      const fromLocal = readLocalFallback();
      const chosen =
        fromLocal && getLatestTimestamp(fromLocal) > getLatestTimestamp(fromIdb)
          ? fromLocal
          : fromIdb;
      const recovered = recoverProjects(chosen);
      const ensured = ensureSongsFolder(recovered);
      memoryCache = ensured.library;
      if (!desktopReadFailed && (ensured.changed || recovered !== fromIdb || isTauriRuntime())) {
        await saveTabLibrary(ensured.library);
      }
      return ensured.library;
    }
  }

  if (latestRevision !== revAtStart && memoryCache) return memoryCache;
  const fromLocal = readLocalFallback();
  const base = fromLocal ?? createDefaultTabLibrary();
  const resolved = ensureSongsFolder(recoverProjects(base)).library;
  if (desktopReadFailed) memoryCache = resolved;
  else await saveTabLibrary(resolved);
  return resolved;
}

/** Immediately updates in-memory state, broadcasts synchronously, and flushes serialized storage. */
export async function saveTabLibrary(state: TabLibraryState): Promise<void> {
  latestRevision += 1;
  memoryCache = state;
  broadcastSync(state, latestRevision);
  await flushPersistQueue();
}

/** A desktop tool must not publish a change until its write succeeds. The updater
 * may run again to rebase onto intervening UI edits; `beforeCommit` re-checks
 * external preconditions (such as unsaved editor drafts) right before committing. */
export async function persistTabLibraryChange(
  update: (state: TabLibraryState) => TabLibraryState,
  beforeCommit?: (snapshot: TabLibraryState) => void,
): Promise<TabLibraryState> {
  if (!isTauriRuntime()) throw new Error('Desktop storage is unavailable.');
  const generation = persistGeneration;
  await loadTabLibrary(true);
  if (generation !== persistGeneration) throw new Error('Desktop storage changed.');
  const committed = await flushPersistQueue(async () => {
    while (memoryCache && generation === persistGeneration) {
      if (desktopReadFailed) throw new Error('Could not read the desktop tab library.');
      const snapshot = memoryCache;
      const next = update(snapshot);
      if (next === snapshot) return snapshot;
      const serialized = JSON.stringify(next);
      try {
        await writeDesktopDocument('tab-library', serialized);
      } catch {
        throw new Error('Failed to save the desktop tab library.');
      }
      if (generation !== persistGeneration) break;

      // Mark the current snapshot pending so the queue restores it on conflict.
      // Opening a draft during I/O can veto the change without touching the cache.
      latestRevision += 1;
      if (snapshot !== memoryCache) continue;
      beforeCommit?.(snapshot);
      memoryCache = next;
      lastPersistedRevision = latestRevision;
      persistedProjects = next.transcriptions;
      broadcastSync(next, latestRevision);
      writeLocalFallback(serialized);
      await writeIndexedDb(next);
      return next;
    }
    throw new Error('Desktop storage changed. Read the tab library again.');
  });
  if (!committed) throw new Error('Desktop storage changed. Read the tab library again.');
  return committed;
}

/** Verify a saved clip or deletion (null) and check both copies for remaining WAV references. */
export async function verifyTranscriptionAudio(projectId: string, recordingId: string | null, previousId?: string) {
  await flushPersistQueue();
  let saved: unknown;
  if (isTauriRuntime()) {
    saved = JSON.parse(await readDesktopDocument('tab-library') ?? 'null');
  } else {
    const db = await openLibraryDb();
    if (!db) return false;
    try {
      saved = await new Promise<unknown>((resolve, reject) => {
        const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  }
  return [saved, memoryCache].every(state => {
    if (!isValidLibraryState(state) || !Array.isArray(state.transcriptions)) return false;
    const rows = state.transcriptions;
    const project = rows.find(row => row?.id === projectId);
    if (!project) return false;
    const matches = recordingId === null ? 'deleted' in project && project.deleted === true
      : !('deleted' in project) && project.source?.kind === 'wav' && project.source.id === recordingId;
    return matches && !rows.some(row => row && !('deleted' in row)
      && row.source?.kind === 'wav' && row.source.id === previousId);
  });
}

/** Ensures the latest Tab Builder library (including custom tabs linked to routines) is flushed to native disk before sync. */
export async function flushTabLibraryToDisk(): Promise<void> {
  if (!isTauriRuntime() || desktopReadFailed) return;
  if (memoryCache) {
    await flushPersistQueue();
    await writeDesktopDocument('tab-library', JSON.stringify(memoryCache)).catch(() => {});
    return;
  }
  const loaded = await loadTabLibrary(true).catch(() => null);
  if (loaded) {
    await writeDesktopDocument('tab-library', JSON.stringify(loaded)).catch(() => {});
  }
}

/** Migrates any legacy `practice.json` `tabSongs` into the unified `Songs` directory on disk & IDB. */
export async function migrateLegacyTabSongsIntoLibrary(
  legacySongs: readonly UploadedTabSong[],
): Promise<number> {
  if (legacySongs.length === 0) return 0;
  const current = await loadTabLibrary();
  const { library: next, migratedCount } = migrateUploadedTabSongsToLibrary(current, legacySongs);
  if (migratedCount > 0 || next !== current) {
    await saveTabLibrary(next);
  }
  return migratedCount;
}

/** React hook providing zero-flicker, serialized persistence CRUD for folders and tabs across views. */
export function useTabLibrary() {
  const [library, setLibrary] = useState<TabLibraryState>(() => memoryCache ?? createDefaultTabLibrary());
  const [isLoaded, setIsLoaded] = useState<boolean>(memoryCache !== null);
  const appliedRevRef = useRef<number>(latestRevision);

  useEffect(() => {
    let active = true;
    void loadTabLibrary().then((loaded) => {
      if (!active) return;
      if (latestRevision >= appliedRevRef.current) {
        appliedRevRef.current = latestRevision;
        setLibrary(loaded);
      }
      setIsLoaded(true);
    });

    const onSync = (ev: Event) => {
      const detail = (ev as CustomEvent<TabLibrarySyncDetail>).detail;
      if (!active || !detail?.state) return;
      if (detail.revision < appliedRevRef.current) return;
      appliedRevRef.current = detail.revision;
      setLibrary(detail.state);
    };
    window.addEventListener(SYNC_EVENT, onSync);
    return () => {
      active = false;
      window.removeEventListener(SYNC_EVENT, onSync);
    };
  }, []);

  const commit = useCallback(
    (updater: (prev: TabLibraryState) => TabLibraryState, immediate = false) => {
      const next = applyLibraryTransition(updater, immediate);
      appliedRevRef.current = latestRevision;
      setLibrary(next);
    },
    [],
  );

  const upsertTab = useCallback(
    (doc: CustomTabDocument) => {
      const stamped: CustomTabDocument = { ...doc, updatedAt: new Date().toISOString() };
      commit((prev) => {
        const exists = prev.tabs.some((t) => t.id === stamped.id);
        return {
          ...prev,
          tabs: exists
            ? prev.tabs.map((t) => (t.id === stamped.id ? stamped : t))
            : [stamped, ...prev.tabs],
        };
      }, true);
      return stamped;
    },
    [commit],
  );

  const deleteTab = useCallback(
    (tabId: string) => {
      commit((prev) => ({ ...prev, tabs: prev.tabs.filter((t) => t.id !== tabId) }), true);
    },
    [commit],
  );

  const upsertFolder = useCallback(
    (folder: TabFolder) => {
      const stamped: TabFolder = { ...folder, updatedAt: new Date().toISOString() };
      commit((prev) => {
        const exists = prev.folders.some((f) => f.id === stamped.id);
        return {
          ...prev,
          folders: exists
            ? prev.folders.map((f) => (f.id === stamped.id ? stamped : f))
            : [...prev.folders, stamped],
        };
      }, true);
    },
    [commit],
  );

  return {
    library,
    isLoaded,
    commit,
    upsertTab,
    deleteTab,
    upsertFolder,
  };
}
