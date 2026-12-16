import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTabLibrary, setFretAtCursor } from '../domain/tabBuilder';
import { newTranscription } from '../domain/transcription';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { readDesktopDocument, writeDesktopDocument } from './desktopStorage';
import {
  __resetTabLibraryCacheForTests,
  cancelPendingTabLibraryPersist,
  flushTabLibraryToDisk,
  loadTabLibrary,
  persistTabLibraryChange,
  reloadTabLibraryFromDisk,
  resetAndReloadTabLibraryFromDisk,
  saveTabLibrary,
  verifyTranscriptionAudio,
} from './tabLibraryDb';

const writeCalls: Array<{ payload: string; resolve: () => void }> = [];

vi.mock('../audio/nativeRhythmBridge', () => ({
  isTauriRuntime: () => true,
}));

vi.mock('./desktopStorage', () => ({
  readDesktopDocument: vi.fn(async () => null),
  writeDesktopDocument: vi.fn(
    (_key: string, jsonContent: string) =>
      new Promise<void>((resolve) => {
        writeCalls.push({ payload: jsonContent, resolve });
      }),
  ),
}));

describe('tabLibraryDb async sync ordering', () => {
  beforeEach(() => {
    writeCalls.length = 0;
    const fakeWindow = new EventTarget() as unknown as Window & typeof globalThis;
    vi.stubGlobal('window', fakeWindow);
    __resetTabLibraryCacheForTests();
  });

  afterEach(() => {
    while (writeCalls.length > 0) {
      writeCalls.shift()?.resolve();
    }
    __resetTabLibraryCacheForTests();
    vi.unstubAllGlobals();
  });

  it('publishes only confirmed desktop writes and allows a failed request to retry', async () => {
    const base = await resetAndReloadTabLibraryFromDisk();
    const update = (state: typeof base) => ({ ...state, tabs: state.tabs.slice(1) });
    const event = vi.fn();
    window.addEventListener('gt:tab-library-updated', event);
    vi.mocked(writeDesktopDocument).mockRejectedValueOnce(new Error('disk full'));
    await expect(persistTabLibraryChange(update)).rejects.toThrow('Failed to save');
    expect(await loadTabLibrary()).toBe(base);
    expect(event).not.toHaveBeenCalled();

    const retry = persistTabLibraryChange(update);
    const duplicate = persistTabLibraryChange(state => state);
    await vi.waitFor(() => expect(writeCalls).toHaveLength(1));
    expect(await loadTabLibrary()).toBe(base);
    writeCalls.shift()!.resolve();
    const saved = await retry;
    expect(saved).toEqual(update(base));
    expect(await duplicate).toBe(saved);
    expect(await loadTabLibrary()).toBe(saved);
    expect(event).toHaveBeenCalledTimes(1);
    expect(writeCalls).toHaveLength(0);
  });

  it('rebases a pending external edit on a concurrent UI change without losing either', async () => {
    const base = await resetAndReloadTabLibraryFromDisk();
    const change = persistTabLibraryChange(state => ({ ...state, tabs: state.tabs.slice(1) }));
    await vi.waitFor(() => expect(writeCalls).toHaveLength(1));
    const ui = { ...base, folders: base.folders.slice(1) };
    const save = saveTabLibrary(ui);
    expect(writeCalls).toHaveLength(1);
    writeCalls.shift()!.resolve();
    await vi.waitFor(() => expect(writeCalls).toHaveLength(1));
    const final = writeCalls.shift()!;
    final.resolve();
    const merged = { ...ui, tabs: base.tabs.slice(1) };
    expect(JSON.parse(final.payload)).toEqual(merged);
    await save;
    expect(await change).toEqual(merged);
    expect(await loadTabLibrary()).toEqual(merged);
    expect(writeCalls).toHaveLength(0);
  });

  it('runs update once when memoryCache is unchanged while beforeCommit guards post-I/O races', async () => {
    const base = await resetAndReloadTabLibraryFromDisk();
    const update = vi.fn((state: typeof base) => ({ ...state, tabs: state.tabs.slice(1) }));
    const beforeCommit = vi.fn();
    const change = persistTabLibraryChange(update, beforeCommit);
    await vi.waitFor(() => expect(writeCalls).toHaveLength(1));
    writeCalls.shift()!.resolve();
    const saved = await change;
    expect(saved).toEqual({ ...base, tabs: base.tabs.slice(1) });
    expect(update).toHaveBeenCalledTimes(1);
    expect(beforeCommit).toHaveBeenCalledTimes(1);
    expect(beforeCommit).toHaveBeenCalledWith(base);
  });

  it('restores the saved snapshot if a draft opens during the desktop write', async () => {
    const base = await resetAndReloadTabLibraryFromDisk();
    let editing = false;
    const update = vi.fn((state: typeof base) => {
      if (editing) throw new Error('draft opened');
      return { ...state, tabs: state.tabs.slice(1) };
    });
    const beforeCommit = vi.fn(() => {
      if (editing) throw new Error('draft opened');
    });
    const change = persistTabLibraryChange(update, beforeCommit);
    await vi.waitFor(() => expect(writeCalls).toHaveLength(1));
    editing = true;
    writeCalls.shift()!.resolve();
    await vi.waitFor(() => expect(writeCalls).toHaveLength(1));
    const rollback = writeCalls.shift()!;
    rollback.resolve();
    await expect(change).rejects.toThrow('draft opened');
    expect(update).toHaveBeenCalledTimes(1);
    expect(beforeCommit).toHaveBeenCalledTimes(1);
    expect(JSON.parse(rollback.payload)).toEqual(base);
    expect(await loadTabLibrary()).toBe(base);
  });

  it.each([
    '{"version":1,"folders":[],"tabs":[null]}',
    '{"version":1,"folders":[],"tabs":[{"id":"x"}]}',
    '{"version":1,"folders":[{"name":"f"}],"tabs":[]}',
  ])('fails closed when tab-library.json contains corrupt entries (%s)', async (corruptJson) => {
    const read = vi.mocked(readDesktopDocument);
    read.mockResolvedValueOnce(corruptJson);
    await expect(loadTabLibrary(true)).rejects.toThrow('Could not read');
    read.mockResolvedValueOnce(corruptJson);
    await resetAndReloadTabLibraryFromDisk();
    await expect(loadTabLibrary(true)).rejects.toThrow('Could not read');
    await expect(persistTabLibraryChange(state => ({ ...state, tabs: [] }))).rejects.toThrow('Could not read');
    expect(writeCalls).toHaveLength(0);
  });

  it('never replaces an unreadable desktop library with defaults on an external write', async () => {
    vi.mocked(readDesktopDocument).mockResolvedValueOnce('invalid');
    await expect(persistTabLibraryChange(state => state)).rejects.toThrow('Could not read');
    expect(writeCalls).toHaveLength(0);
  });

  it('keeps cached defaults read-only for tools after switching to a damaged library', async () => {
    const read = vi.mocked(readDesktopDocument);
    read.mockResolvedValueOnce('{"version":1,"tabs":{}}');
    const fallback = await resetAndReloadTabLibraryFromDisk();
    expect(await loadTabLibrary()).toBe(fallback);
    await expect(loadTabLibrary(true)).rejects.toThrow('Could not read');
    await expect(persistTabLibraryChange(state => ({ ...state, tabs: [] }))).rejects.toThrow('Could not read');
    await flushTabLibraryToDisk();
    expect(writeCalls).toHaveLength(0);

    const recovered = { ...createDefaultTabLibrary(), tabs: [] };
    read.mockResolvedValueOnce(JSON.stringify(recovered));
    await reloadTabLibraryFromDisk();
    expect(await persistTabLibraryChange(state => state)).toEqual(recovered);
  });

  it('does not promote a fallback on I/O failure and accepts a successful backup restore', async () => {
    vi.mocked(readDesktopDocument).mockRejectedValueOnce(new Error('disk offline'));
    await loadTabLibrary();
    await expect(persistTabLibraryChange(state => ({ ...state, tabs: [] }))).rejects.toThrow('Could not read');
    expect(writeCalls).toHaveLength(0);

    const backup = createDefaultTabLibrary();
    const saving = saveTabLibrary(backup);
    writeCalls.shift()!.resolve();
    await saving;
    expect(await loadTabLibrary(true)).toBe(backup);
  });

  it('keeps a fret edit made during a sync reload even when the other device listened later', async () => {
    const base = createDefaultTabLibrary();
    const project = newTranscription({kind:'wav', id:'wav-a', name:'A'}, 10, 'guitar', DEFAULT_GUITAR_TUNING_CONFIG);
    const newer = {...project, editedAt:'2026-12-12', updatedAt:'2026-12-12'};
    newer.passages = structuredClone(project.passages);
    newer.passages[0]!.tab.bars = setFretAtCursor(newer.passages[0]!.tab.bars,
      {barIndex:0, stepInBar:0, stringIndex:1}, 7, '1/8');
    const replay = {...project, editedAt:'2026-12-11', updatedAt:'2026-12-13', position:2};
    const other = {...project, id:'transcription-b'};
    vi.mocked(readDesktopDocument).mockResolvedValueOnce(JSON.stringify({...base, transcriptions:[replay,other]}));
    const reload = reloadTabLibraryFromDisk();
    const edit = saveTabLibrary({...base, transcriptions:[newer]});
    writeCalls.shift()!.resolve();
    await vi.waitFor(() => expect(writeCalls).toHaveLength(1));
    const merged = writeCalls.shift()!;
    merged.resolve();
    await Promise.all([edit, reload]);
    expect(JSON.parse(merged.payload).transcriptions).toEqual([newer, other]);
    expect((await loadTabLibrary()).transcriptions).toEqual([newer, other]);
  });

  it('only releases a replaced recording after durable readback and checking other references', async () => {
    const project = newTranscription({kind:'wav', id:'clip', name:'Solo'}, 10, 'guitar', DEFAULT_GUITAR_TUNING_CONFIG);
    const prior = {...project, source:{kind:'wav' as const, id:'full', name:'Song'}};
    const base = {...createDefaultTabLibrary(),transcriptions:[project]};
    const persist = saveTabLibrary(base);
    writeCalls.shift()!.resolve();
    await persist;
    const verify = () => verifyTranscriptionAudio(project.id, 'clip', 'full');
    const read = vi.mocked(readDesktopDocument);
    read.mockResolvedValueOnce(JSON.stringify({...base,transcriptions:[prior]}));
    expect(await verify()).toBe(false);
    read.mockResolvedValueOnce(JSON.stringify({...base,transcriptions:[project,{...prior,id:'other'}]}));
    expect(await verify()).toBe(false);
    read.mockResolvedValueOnce(JSON.stringify(base));
    expect(await verify()).toBe(true);
  });

  it('requires a durable tombstone and no live WAV references before deletion', async () => {
    const project = newTranscription({kind:'wav', id:'wav-a', name:'A'}, 10, 'guitar', DEFAULT_GUITAR_TUNING_CONFIG);
    const removed = {id:project.id, updatedAt:project.updatedAt, deleted:true as const};
    const other = {...project, id:'transcription-b'};
    const base = {...createDefaultTabLibrary(), transcriptions:[removed]};
    const persist = saveTabLibrary(base);
    writeCalls.shift()!.resolve();
    await persist;
    const read = vi.mocked(readDesktopDocument);
    const verify = () => verifyTranscriptionAudio(project.id, null, 'wav-a');
    for (const transcriptions of [[], [project], [removed,other]]) {
      read.mockResolvedValueOnce(JSON.stringify({...base,transcriptions}));
      expect(await verify()).toBe(false);
    }
    read.mockResolvedValueOnce(JSON.stringify(base));
    expect(await verify()).toBe(true);
    const reuse = saveTabLibrary({...base,transcriptions:[removed,other]});
    writeCalls.shift()!.resolve();
    await reuse;
    read.mockResolvedValueOnce(JSON.stringify(base));
    expect(await verify()).toBe(false);
  });

  it('never reverts UI state to a stale fret (1 -> 15 -> 1 -> 15) when rapid saves overlap', async () => {
    const base = createDefaultTabLibrary();
    const target = base.tabs[0]!;
    const cursor = { barIndex: 0, stepInBar: 0, stringIndex: 1 };

    const stateAfter1 = {
      ...base,
      tabs: base.tabs.map((t) =>
        t.id === target.id ? { ...t, bars: setFretAtCursor(t.bars, cursor, 1, '1/8') } : t,
      ),
    };
    const stateAfter15 = {
      ...base,
      tabs: base.tabs.map((t) =>
        t.id === target.id ? { ...t, bars: setFretAtCursor(t.bars, cursor, 15, '1/8') } : t,
      ),
    };

    const observedFrets: number[] = [];
    const listener = (ev: Event) => {
      const detail = (ev as CustomEvent<{ state: typeof base; revision: number }>).detail;
      const fret = detail.state.tabs[0]?.bars[0]?.columns[0]?.notes.find(
        (n) => n.stringIndex === 1,
      )?.fret;
      if (typeof fret === 'number') observedFrets.push(fret);
    };
    window.addEventListener('gt:tab-library-updated', listener);

    // Fire first save ("1") and second save ("15") before the first disk write finishes
    const p1 = saveTabLibrary(stateAfter1);
    const p2 = saveTabLibrary(stateAfter15);

    // Only one disk write should be in flight at a time (serialized queue)
    expect(writeCalls).toHaveLength(1);
    // Complete first disk write ("1") — must NOT re-broadcast stale fret 1!
    writeCalls.shift()!.resolve();
    await new Promise((r) => setTimeout(r, 0));

    // Queue should now flush the latest state ("15")
    expect(writeCalls).toHaveLength(1);
    const persistedLatest = JSON.parse(writeCalls[0]!.payload) as typeof base;
    expect(
      persistedLatest.tabs[0]?.bars[0]?.columns[0]?.notes.find((n) => n.stringIndex === 1)?.fret,
    ).toBe(15);
    writeCalls.shift()!.resolve();
    await Promise.all([p1, p2]);

    window.removeEventListener('gt:tab-library-updated', listener);

    // Strict monotonic sequence: 1 -> 15, NEVER 1 -> 15 -> 1 -> 15!
    expect(observedFrets).toEqual([1, 15]);
    const loaded = await loadTabLibrary();
    expect(
      loaded.tabs[0]?.bars[0]?.columns[0]?.notes.find((n) => n.stringIndex === 1)?.fret,
    ).toBe(15);
  });

  it('resetAndReloadTabLibraryFromDisk replaces stale memory from new folder without writing back to disk', async () => {
    const oldFolderLib = {
      ...createDefaultTabLibrary(),
      tabs: [
        {
          id: 'old-tab',
          title: 'Old Folder Tab',
          artist: '',
          folderId: null,
          bpm: 120,
          timeSignature: '4/4' as const,
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          bars: [],
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
    };
    const persistOld = saveTabLibrary(oldFolderLib);
    writeCalls.shift()!.resolve();
    await persistOld;
    expect(writeCalls).toHaveLength(0);

    const newFolderLib = {
      ...createDefaultTabLibrary(),
      tabs: [
        {
          id: 'new-tab',
          title: 'Target Folder Tab',
          artist: '',
          folderId: null,
          bpm: 140,
          timeSignature: '4/4' as const,
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          bars: [],
          createdAt: '2026-12-10T00:00:00Z',
          updatedAt: '2026-12-10T00:00:00Z',
        },
      ],
    };
    vi.mocked(readDesktopDocument).mockResolvedValueOnce(JSON.stringify(newFolderLib));

    const reloaded = await resetAndReloadTabLibraryFromDisk();
    expect(reloaded.tabs.map((t) => t.id)).toEqual(['new-tab']);
    expect((await loadTabLibrary()).tabs.map((t) => t.id)).toEqual(['new-tab']);
    // Switching folders must NOT write stale memory over the new folder
    expect(writeCalls).toHaveLength(0);
  });

  it('cancelPendingTabLibraryPersist awaits an in-flight write and aborts queued follow-up writes', async () => {
    const base = createDefaultTabLibrary();
    const first = {
      ...base,
      tabs: [
        {
          id: 'tab-1',
          title: 'First',
          artist: '',
          folderId: null,
          bpm: 120,
          timeSignature: '4/4' as const,
          tuning: DEFAULT_GUITAR_TUNING_CONFIG,
          bars: [],
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
    };
    const second = {
      ...first,
      tabs: [{ ...first.tabs[0]!, title: 'Second' }],
    };

    const p1 = saveTabLibrary(first);
    const p2 = saveTabLibrary(second);
    const pendingEdit = vi.fn(() => first);
    const edit = persistTabLibraryChange(pendingEdit);
    await Promise.resolve();
    expect(writeCalls).toHaveLength(1);

    let cancelResolved = false;
    const cancelPromise = cancelPendingTabLibraryPersist().then(() => {
      cancelResolved = true;
    });
    await Promise.resolve();
    // Must still be waiting for the in-flight write to finish before switching directories
    expect(cancelResolved).toBe(false);

    // Completing the first in-flight write unblocks cancel and must NOT start a second write!
    writeCalls.shift()!.resolve();
    await Promise.all([p1, p2, cancelPromise]);
    await expect(edit).rejects.toThrow('Desktop storage changed');
    expect(pendingEdit).not.toHaveBeenCalled();
    expect(cancelResolved).toBe(true);
    expect(writeCalls).toHaveLength(0);
  });
});
