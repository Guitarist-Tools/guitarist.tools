import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTabLibrary, setFretAtCursor } from '../domain/tabBuilder';
import { newTranscription } from '../domain/transcription';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { readDesktopDocument } from './desktopStorage';
import {
  __resetTabLibraryCacheForTests,
  loadTabLibrary,
  reloadTabLibraryFromDisk,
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
});
