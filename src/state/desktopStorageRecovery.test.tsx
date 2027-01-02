import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChordSequence } from '../domain/chordSequence';
import { createBlankRoutine, createStudyBlock } from '../domain/linkedWorkouts';
import { deleteStudy, newStudy, reviseStudy } from '../domain/studies';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { createInitialPracticeData, loadPracticeData } from './storage';
import type { PracticeContextValue } from './practiceContext';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const hookRuntime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
  contextOverrides: new Map<unknown, () => unknown>(),
  onStateChange: null as (() => void) | null,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetHookRuntime() {
  for (const eff of hookRuntime.effects) {
    eff.cleanup?.();
  }
  hookRuntime.slots = [];
  hookRuntime.index = 0;
  hookRuntime.effects = [];
  hookRuntime.effectIndex = 0;
  hookRuntime.contextOverrides.clear();
  hookRuntime.onStateChange = null;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  hookRuntime.index = 0;
  hookRuntime.effectIndex = 0;
  const tree = Component(props);
  for (const eff of hookRuntime.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return tree;
}

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) return el;
  if (el.props?.children !== undefined) {
    return findElement(el.props.children as ReactNode, predicate);
  }
  return null;
}

function findAllElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  out: Array<ReactElement<Record<string, unknown>>> = [],
): Array<ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findAllElements(child, predicate, out);
    return out;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  if (el.props?.children !== undefined) {
    findAllElements(el.props.children as ReactNode, predicate, out);
  }
  return out;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const nextSlot = () => hookRuntime.index++;
  const runEffect = (fn: () => void | (() => void), deps?: readonly unknown[]) => {
    const idx = hookRuntime.effectIndex++;
    const existing = hookRuntime.effects[idx];
    if (!existing || depsChanged(existing.deps, deps)) {
      existing?.cleanup?.();
      hookRuntime.effects[idx] = { deps, fn, cleanup: undefined };
    }
  };
  return {
    ...actual,
    useId: () => `mock-id-${nextSlot()}`,
    useState: <T,>(initial: T | (() => T)) => {
      const idx = nextSlot();
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookRuntime.slots[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, resolved)) {
          hookRuntime.slots[idx] = resolved;
          hookRuntime.onStateChange?.();
        }
      };
      return [hookRuntime.slots[idx] as T, setState] as const;
    },
    useRef: <T,>(initial: T) => {
      const idx = nextSlot();
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = { current: initial };
      }
      return hookRuntime.slots[idx] as { current: T };
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = nextSlot();
      const entry = hookRuntime.slots[idx] as { deps?: readonly unknown[]; value: T } | undefined;
      if (!entry || depsChanged(entry.deps, deps)) {
        const value = factory();
        hookRuntime.slots[idx] = { deps, value };
        return value;
      }
      return entry.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = nextSlot();
      const entry = hookRuntime.slots[idx] as { deps?: readonly unknown[]; value: T } | undefined;
      if (!entry || depsChanged(entry.deps, deps)) {
        hookRuntime.slots[idx] = { deps, value: fn };
        return fn;
      }
      return entry.value;
    },
    useEffect: runEffect,
    useLayoutEffect: runEffect,
    useContext: <T,>(ctx: React.Context<T>) => {
      const override = hookRuntime.contextOverrides.get(ctx);
      if (override) return override() as T;
      return actual.useContext(ctx);
    },
  };
});

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    flushSync: <R,>(fn: () => R): R => fn(),
  };
});

const desktopStorageMocks = vi.hoisted(() => ({
  getDesktopStorageInfo: vi.fn(),
  readDesktopDocument: vi.fn(),
  writeDesktopDocument: vi.fn(),
  setDesktopDataDir: vi.fn(),
  revealDesktopDataDir: vi.fn(),
}));

const tabLibraryMocks = vi.hoisted(() => ({
  flushTabLibraryToDisk: vi.fn(async () => {}),
  cancelPendingTabLibraryPersist: vi.fn(async () => {}),
  resetAndReloadTabLibraryFromDisk: vi.fn(async () => ({
    version: 1 as const,
    folders: [],
    tabs: [],
  })),
  migrateLegacyTabSongsIntoLibrary: vi.fn(async () => 0),
}));

const toastMocks = vi.hoisted(() => ({
  showAppToast: vi.fn(),
}));

const syncApiMocks = vi.hoisted(() => ({
  getDeviceSyncStatus: vi.fn(async () => ({
    serverRunning: false,
    serverHost: null,
    serverPort: null,
    pairingPin: null,
    pairingUri: null,
    deviceName: 'Mac',
    pairedClients: [],
    pairedHost: '192.168.1.50:47832',
    pairedDeviceName: 'Studio Mac',
    isPaired: true,
    syncInstrumentPreferences: false,
    lastSyncIso: null,
    syncedTracksApiUrl: null,
    syncedSongCount: 0,
  })),
  startDevicePairingServer: vi.fn(),
  stopDevicePairingServer: vi.fn(),
  forgetPairedClients: vi.fn(),
  pairWithDesktop: vi.fn(),
  discoverLanPeers: vi.fn(async () => []),
  unpairDesktop: vi.fn(),
  setSyncInstrumentPreferences: vi.fn(),
  syncProgressTwoWay: vi.fn(),
  getNormalizedPairedPeers: vi.fn((status: { pairedPeers?: unknown[]; isPaired?: boolean; pairedHost?: string | null; pairedDeviceName?: string | null; lastSyncIso?: string | null } | null) => {
    if (!status) return [];
    if (Array.isArray(status.pairedPeers) && status.pairedPeers.length > 0) return status.pairedPeers;
    if (status.isPaired && status.pairedHost) {
      return [{ id: status.pairedHost, deviceName: status.pairedDeviceName ?? status.pairedHost, host: status.pairedHost, lastSyncIso: status.lastSyncIso ?? null }];
    }
    return [];
  }),
  listRemoteSongs: vi.fn(async () => []),
  listRemoteRigs: vi.fn(async () => []),
  downloadRemoteSong: vi.fn(),
  deleteSyncedSong: vi.fn(),
  downloadRemoteRig: vi.fn(),
  subscribeSongSyncProgress: vi.fn(async () => () => {}),
  subscribeSyncDataUpdated: vi.fn(async () => () => {}),
  subscribeSyncStatusUpdated: vi.fn(async () => () => {}),
  collectRoutineSongIds: vi.fn(() => new Set<string>()),
  computeLocalSyncSnapshot: vi.fn(() => ({
    routineCount: 1,
    routineExerciseCount: 5,
    statsCount: 0,
    bpmRecordCount: 0,
    graduatedStageCount: 0,
  })),
  formatSyncSummary: vi.fn(() => 'Synced'),
}));

const runtimeCapMocks = vi.hoisted(() => ({
  isDesktopApp: true,
  isMobileNativeApp: false,
}));

vi.mock('../audio/nativeRhythmBridge', () => ({
  isTauriRuntime: () => true,
}));

vi.mock('../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => ({
    isDesktopApp: runtimeCapMocks.isDesktopApp,
    isMobileNativeApp: runtimeCapMocks.isMobileNativeApp,
    audioBackend: 'native',
    isTabUploadAvailable: true,
    isTrackExtractionAvailable: true,
    isTone3000Available: true,
    inputShortLabel: 'Interface',
  }),
}));

vi.mock('./desktopStorage', () => ({
  ...desktopStorageMocks,
  formatStorageBytes: (n: number) => `${n} B`,
}));

vi.mock('./tabLibraryDb', () => tabLibraryMocks);

vi.mock('../sync/syncEvents', () => ({
  SYNC_RELOAD_EVENT: 'gt:device-sync-reload',
  subscribeSyncDataUpdated: vi.fn(async () => () => {}),
}));

vi.mock('../sync/syncApi', () => syncApiMocks);

vi.mock('../sync/rigAssetSync', () => ({
  hydrateDiskRigAssetsToIndexedDb: vi.fn(async () => 0),
  mirrorAllIndexedDbRigAssetsToDisk: vi.fn(async () => 0),
}));

vi.mock('../audio/rigPresetsBridge', () => ({
  listDesktopUserPresets: vi.fn(async () => []),
}));

vi.mock('../recordings/mobileRecordingApi', () => ({
  listMobileRecordings: vi.fn(async () => []),
  revealDesktopRecording: vi.fn(async () => {}),
  subscribeDesktopRecordingsUpdated: vi.fn(async () => () => {}),
}));

vi.mock('../i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string) => key,
  }),
}));

vi.mock('../components/ui/AppToast', () => toastMocks);

import { ExerciseNotesStoreContext, PracticeContext, type ExerciseNotesStore } from './practiceContext';
import { PracticeProvider } from './store';
import { SYNC_RELOAD_EVENT } from '../sync/syncEvents';
import { flushPracticeToDisk, registerPracticeDiskFlusher } from './practiceFlush';
import { TabImportContext } from '../components/tabs/tabImportContext';
import { DesktopStorageCard } from '../components/settings/DesktopStorageCard';
import { DeviceSyncCard } from '../components/settings/DeviceSyncCard';
import { DeviceSyncTrigger } from '../components/settings/DeviceSyncTrigger';

function installFakeBrowserGlobals() {
  const storage = new Map<string, string>();
  const fakeWindow = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, String(v));
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
      clear: () => storage.clear(),
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  });
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeWindow.document);
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

function currentPractice() {
  const tree = renderComponent(PracticeProvider, { children: null });
  const provider = findElement(tree, el => el.type === PracticeContext.Provider);
  if (!provider) throw new Error('Practice data is not ready');
  return provider.props.value as PracticeContextValue;
}

function currentNotesStore() {
  const tree = renderComponent(PracticeProvider, { children: null });
  const provider = findElement(tree, el => el.type === ExerciseNotesStoreContext.Provider);
  if (!provider) throw new Error('Exercise notes store is not ready');
  return provider.props.value as ExerciseNotesStore;
}

describe('Batch 7 Desktop storage reload, corruption recovery & sync guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHookRuntime();
    installFakeBrowserGlobals();
    runtimeCapMocks.isDesktopApp = true;
    runtimeCapMocks.isMobileNativeApp = false;
    desktopStorageMocks.writeDesktopDocument.mockResolvedValue(undefined);
    desktopStorageMocks.readDesktopDocument.mockResolvedValue(null);
  });

  afterEach(() => {
    resetHookRuntime();
    vi.unstubAllGlobals();
  });

  it('saves named tunings independently of the active tuning and removes them on reset', async () => {
    renderComponent(PracticeProvider, { children: null });
    await flushMicrotasks();
    const ctx = currentPractice();
    const tuning = { stringCount: 7, presetId: 'custom', midiNotes: [58, 54, 49, 44, 39, 34, 29] } as const;
    const entry = { id: 'tuning-seven', name: 'Low F', tuning };
    ctx.setSavedTunings([entry]);
    const saved = currentPractice();
    expect(saved.data.guitarTuning).toBe(ctx.data.guitarTuning);
    expect(saved.data.savedTunings).toEqual([{ ...entry, updatedAtIso: expect.any(String) }]);
    await flushPracticeToDisk();
    expect(loadPracticeData().savedTunings).toEqual(saved.data.savedTunings);

    saved.setGuitarTuning(tuning);
    saved.setSavedTunings([]);
    expect(currentPractice().data.guitarTuning).toEqual(tuning);
    expect(currentPractice().data.savedTunings).toEqual([]);
    expect(currentPractice().data.deletedSavedTuningIds?.[entry.id]).toBeDefined();
    ctx.setSavedTunings([entry]);
    ctx.resetStatisticsOnly();
    expect(currentPractice().data.savedTunings).toEqual([{ ...entry, updatedAtIso: expect.any(String) }]);
    expect(currentPractice().data.deletedSavedTuningIds).toBeUndefined();
    ctx.resetAllData();
    expect(currentPractice().data.savedTunings).toEqual([]);
  });

  it('scrubs keys on desktop hydration, backup replacement, external edits and sync reload', async () => {
    const legacy = { ...createInitialPracticeData(), geminiApiKey: 'legacy', openaiApiKey: ['secret'] };
    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify(legacy));
    renderComponent(PracticeProvider, { children: null });
    await flushMicrotasks();
    const ctx = currentPractice();
    expect(ctx.data).not.toHaveProperty('geminiApiKey');
    expect(ctx.data).not.toHaveProperty('openaiApiKey');
    ctx.replaceAllData({ ...legacy, activeStageId: 'stage-2' });
    expect(currentPractice().data.activeStageId).toBe('stage-2');
    await flushPracticeToDisk();
    const committed = await ctx.persistPracticeChange(state => ({
      ...state, studies: [], geminiApiKey: true, activeStageId: 'stage-3',
    }));
    expect(committed).not.toHaveProperty('geminiApiKey');
    expect(desktopStorageMocks.writeDesktopDocument).toHaveBeenCalled();
    for (const [, json] of desktopStorageMocks.writeDesktopDocument.mock.calls) {
      expect(JSON.parse(json)).not.toHaveProperty('geminiApiKey');
      expect(JSON.parse(json)).not.toHaveProperty('openaiApiKey');
    }

    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify({ ...legacy, activeStageId: 'stage-4' }));
    window.dispatchEvent(new Event(SYNC_RELOAD_EVENT));
    await flushMicrotasks(12);
    const reloaded = currentPractice().data;
    expect(reloaded.activeStageId).toBe('stage-4');
    expect(reloaded).not.toHaveProperty('geminiApiKey');
    expect(reloaded).not.toHaveProperty('openaiApiKey');
    expect(window.localStorage.getItem('guitarist_tools_v2_data')).not.toMatch(/geminiApiKey|openaiApiKey/);
  });

  it('pauses autosave on corrupt practice.json on Tauri and unlocks disk writes on replaceAllData and resetAllData', async () => {
    desktopStorageMocks.readDesktopDocument.mockRejectedValueOnce(new Error('Invalid practice.json'));

    let latestCtx: PracticeContextValue | null = null;
    const renderProvider = () => {
      const tree = renderComponent(PracticeProvider, { children: null });
      const ctxEl = findElement(tree, (el) => el.type === PracticeContext.Provider);
      latestCtx = (ctxEl?.props.value as PracticeContextValue | undefined) ?? null;
    };

    renderProvider();
    await flushMicrotasks();
    renderProvider();

    expect(latestCtx).not.toBeNull();
    expect(latestCtx!.webAutosavePaused).toBe(true);

    // Flushing while paused must NOT overwrite corrupt disk file
    await flushPracticeToDisk();
    expect(desktopStorageMocks.writeDesktopDocument).not.toHaveBeenCalled();

    // Explicit backup restore unlocks disk writes and clears webAutosavePaused
    const restored = {
      ...createInitialPracticeData(),
      activeStageId: 'stage-restored',
    };
    latestCtx!.replaceAllData(restored);
    renderProvider();
    await flushMicrotasks();

    expect(latestCtx!.webAutosavePaused).toBe(false);
    expect(latestCtx!.data.activeStageId).toBe('stage-restored');
    expect(desktopStorageMocks.writeDesktopDocument).toHaveBeenCalledWith(
      'practice',
      expect.stringContaining('"activeStageId":"stage-restored"'),
    );
    // Must include studies array so a corrupt studies.json is also overwritten
    const firstWritten = JSON.parse(
      String(desktopStorageMocks.writeDesktopDocument.mock.calls[0]?.[1] ?? '{}'),
    );
    expect(Array.isArray(firstWritten.studies)).toBe(true);

    // Re-enter corrupt state via reloadFromDesktopStorage, then verify resetAllData also unlocks
    desktopStorageMocks.writeDesktopDocument.mockClear();
    desktopStorageMocks.readDesktopDocument.mockRejectedValueOnce(new Error('Invalid studies.json'));
    await latestCtx!.reloadFromDesktopStorage();
    renderProvider();
    expect(latestCtx!.webAutosavePaused).toBe(true);

    latestCtx!.resetAllData();
    renderProvider();
    await flushMicrotasks();
    expect(latestCtx!.webAutosavePaused).toBe(false);
    expect(desktopStorageMocks.writeDesktopDocument).toHaveBeenCalledTimes(1);
  });

  it('performs zero localStorage or desktop practice.json writes from setExerciseNote when webAutosavePaused is true', async () => {
    vi.useFakeTimers();
    installFakeBrowserGlobals();
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      desktopStorageMocks.readDesktopDocument.mockRejectedValueOnce(new Error('Invalid practice.json'));
      renderComponent(PracticeProvider, { children: null });
      await flushMicrotasks();

      const ctxBefore = currentPractice();
      expect(ctxBefore.webAutosavePaused).toBe(true);
      setItemSpy.mockClear();
      desktopStorageMocks.writeDesktopDocument.mockClear();

      ctxBefore.setExerciseNote('legato', 'Draft note while paused');
      expect(currentNotesStore().getSnapshot()).toContainEqual(
        expect.objectContaining({ id: 'legato', value: 'Draft note while paused' }),
      );
      expect(currentPractice()).toBe(ctxBefore);

      await vi.advanceTimersByTimeAsync(2000);
      window.dispatchEvent(new Event('pagehide'));
      await flushPracticeToDisk();

      expect(setItemSpy).not.toHaveBeenCalled();
      expect(desktopStorageMocks.writeDesktopDocument).not.toHaveBeenCalled();
    } finally {
      warning.mockRestore();
      vi.useRealTimers();
    }
  });

  it('publishes reader edits and resets immediately but coalesces a speed drag until release', async () => {
    vi.useFakeTimers();
    installFakeBrowserGlobals();
    try {
      renderComponent(PracticeProvider, { children: null });
      await flushMicrotasks();
      const { setTabPractice } = currentPractice();
      const writes = desktopStorageMocks.writeDesktopDocument.mock.calls;
      const saved = () => JSON.parse(writes.at(-1)![1]).tabPracticeById.reader.settings;
      setTabPractice('reader', { click: false });
      currentPractice();
      await flushMicrotasks();
      expect(saved()).toEqual({ click: false });
      // Reselecting a preset must not force the next slider update to write early.
      setTabPractice('reader', { click: false });
      currentPractice();
      for (const speed of [95, 90, 85]) {
        setTabPractice('reader', { click: false, speed }, true);
        currentPractice();
        await vi.advanceTimersByTimeAsync(30);
      }
      expect(writes).toHaveLength(1);
      await flushPracticeToDisk();
      expect(saved()).toEqual({ click: false, speed: 85 });
      setTabPractice('reader', null);
      currentPractice();
      await flushMicrotasks();
      expect(saved()).toBeNull();
      await vi.advanceTimersByTimeAsync(1500);
      expect(writes).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes instrument edits immediately and keeps edits made during a sync reload', async () => {
    renderComponent(PracticeProvider, { children: null });
    await flushMicrotasks();
    const ctx = currentPractice();
    ctx.setFretCountOverride(22);
    currentPractice();
    await flushMicrotasks();
    const writes = desktopStorageMocks.writeDesktopDocument.mock.calls;
    expect(JSON.parse(writes.at(-1)![1]).fretCountOverride).toBe(22);

    const tuning = { stringCount: 7, presetId: 'custom', midiNotes: [58, 54, 49, 44, 39, 34, 29] } as const;
    const remote = { ...ctx.data, activeStageId: 'stage-2', fretCountOverride: 22 };
    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify(remote));
    window.dispatchEvent(new Event(SYNC_RELOAD_EVENT));
    ctx.setPracticeProfile('advanced');
    ctx.setLeftHandedMode(true);
    ctx.setGuitarTuning(tuning);
    ctx.setFretCountOverride(undefined);
    currentPractice();
    await flushMicrotasks();
    const { data } = currentPractice();
    expect(data).toMatchObject({
      workspaceMode: { instrument: 'guitar', profile: 'advanced' },
      leftHandedMode: true, guitarTuning: tuning, activeStageId: 'stage-2',
    });
    expect(data.fretCountOverride).toBeUndefined();
    await flushPracticeToDisk();
    const saved = JSON.parse(writes.at(-1)![1]);
    expect(saved.guitarTuning).toEqual(tuning);
    expect(saved).not.toHaveProperty('fretCountOverride');

    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify(remote));
    window.dispatchEvent(new Event(SYNC_RELOAD_EVENT));
    await flushMicrotasks();
    expect(currentPractice().data.guitarTuning).toEqual(remote.guitarTuning);
  });

  it('keeps tab practice edits made during sync and accepts newer remote settings and resets', async () => {
    renderComponent(PracticeProvider, { children: null });
    await flushMicrotasks();
    const { setTabPractice, data: initial } = currentPractice();
    expect(initial.tabPracticeById).toBeUndefined();
    setTabPractice('a', { click: false });
    setTabPractice('b', { backing: false });
    currentPractice();

    const remote = {
      a: { updatedAtIso: '2000-01-01T00:00:00.000Z', settings: { speed: 50 } },
      b: { updatedAtIso: '2099-01-01T00:00:00.000Z', settings: null },
      c: { updatedAtIso: '2099-01-01T00:00:00.000Z', settings: { countIn: 2 } },
    };
    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify({ ...initial, tabPracticeById: remote }));
    window.dispatchEvent(new Event(SYNC_RELOAD_EVENT));
    setTabPractice('a', { click: false, speed: 90 });
    const pending = currentPractice().data.tabPracticeById?.a;
    await flushMicrotasks();
    const { data } = currentPractice();
    expect(data.tabPracticeById).toEqual({ ...remote, a: pending });
    expect(pending?.settings).toEqual({ click: false, speed: 90 });
    await flushPracticeToDisk();
    const saved = desktopStorageMocks.writeDesktopDocument.mock.calls.at(-1)!;
    expect(saved[0]).toBe('practice');
    expect(JSON.parse(saved[1]).tabPracticeById).toEqual(data.tabPracticeById);
    expect(loadPracticeData().tabPracticeById).toEqual(data.tabPracticeById);
  });

  it('debounces typing and keeps local exercise notes entered during a sync reload', async () => {
    vi.useFakeTimers();
    installFakeBrowserGlobals();
    try {
      renderComponent(PracticeProvider, { children: null });
      await flushMicrotasks();
      const { setExerciseNote } = currentPractice();
      setExerciseNote('legato', '80');
      currentPractice();

      const remote = { id: 'bending', value: 'Check pitch', updatedAtIso: '2026-01-05T00:00:00.000Z' };
      desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify({
        ...createInitialPracticeData(), exerciseNotes: [remote],
      }));
      window.dispatchEvent(new Event(SYNC_RELOAD_EVENT));
      setExerciseNote('legato', '80 bpm\n');
      currentPractice();
      await flushMicrotasks();
      const { data } = currentPractice();
      expect(data.exerciseNotes).toContainEqual(remote);
      expect(data.exerciseNotes).toContainEqual(expect.objectContaining({ id: 'legato', value: '80 bpm\n' }));
      expect(desktopStorageMocks.writeDesktopDocument).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1000);
      expect(desktopStorageMocks.writeDesktopDocument).toHaveBeenCalledTimes(1);
      const saved = JSON.parse(desktopStorageMocks.writeDesktopDocument.mock.calls[0]![1]);
      expect(saved.exerciseNotes).toEqual(data.exerciseNotes);
      expect(saved).not.toHaveProperty('studies');
      expect(loadPracticeData().exerciseNotes).toEqual(data.exerciseNotes);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a stale session save and refreshes a Builder draft after an exercise edit', async () => {
    const base = { ...newStudy('guitar'), title: 'Warmup' };
    const initial = reviseStudy(base);
    if (initial.value?.kind !== 'study') throw new Error('Missing exercise');
    const workout = { ...createBlankRoutine('guitar', 'Morning'), blocks: [createStudyBlock(initial.value)] };
    const newer = reviseStudy({ ...initial.value, bpm: 106 }, [initial]);
    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify({
      ...createInitialPracticeData(), studies: [newer, initial], customWorkouts: [workout],
    }));
    renderComponent(PracticeProvider, { children: null });
    await flushMicrotasks();
    const { upsertCustomWorkout, saveStudies } = currentPractice();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const stale = reviseStudy({ ...initial.value, click: false }, [newer, initial]);
      expect(await saveStudies([stale], undefined, initial.revision)).toBe(false);
      expect(desktopStorageMocks.writeDesktopDocument).not.toHaveBeenCalled();
      expect(currentPractice().data.studies?.[0]?.revision).toBe(newer.revision);
    } finally {
      warning.mockRestore();
    }
    upsertCustomWorkout({ ...workout, blocks: [{ ...workout.blocks[0]!, durationMin: 9 }] });
    expect(currentPractice().data.customWorkouts[0]?.blocks[0]).toMatchObject({
      durationMin: 9, defaultBpm: 106, widget: { revision: newer.revision, tempoMode: 'exercise' },
    });
  });

  it('clears a personal note only when a custom study deletion succeeds, and retains it for built-in resets', async () => {
    const custom = reviseStudy({ ...newStudy('guitar'), title: 'Triplets' });
    const builtin = reviseStudy({ ...newStudy('guitar', 'study-guitar-comping'), title: 'My comping' });
    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify({
      ...createInitialPracticeData(), studies: [custom, builtin],
    }));
    renderComponent(PracticeProvider, { children: null });
    await flushMicrotasks();
    const { setExerciseNote, saveStudies } = currentPractice();
    setExerciseNote(custom.id, 'Bar 3');
    setExerciseNote(builtin.id, 'Slow');
    const { data } = currentPractice();
    const purge = { action: 'purge', id: custom.id } as const;
    const deletion = deleteStudy(custom.id, data.studies);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      desktopStorageMocks.writeDesktopDocument.mockRejectedValueOnce(new Error('Disk full'));
      expect(await saveStudies([deletion], purge)).toBe(false);
      expect(currentPractice().data).toBe(data);
      expect(await saveStudies([{ ...deletion, updatedAtIso: '2000-01-01T00:00:00Z' }], purge)).toBe(false);
      expect(currentPractice().data).toBe(data);
    } finally {
      warning.mockRestore();
    }

    expect(await saveStudies([deletion], purge)).toBe(true);
    const afterDelete = currentPractice().data;
    expect(afterDelete.exerciseNotes).toContainEqual(expect.objectContaining({ id: custom.id, value: null }));
    expect(afterDelete.exerciseNotes).toContainEqual(expect.objectContaining({ id: builtin.id, value: 'Slow' }));
    setExerciseNote(custom.id, 'Stale workout');
    expect(currentPractice().data).toBe(afterDelete);
    expect(await saveStudies([deleteStudy(builtin.id, afterDelete.studies)])).toBe(true);
    expect(currentPractice().data.exerciseNotes).toBe(afterDelete.exerciseNotes);
    expect(loadPracticeData().exerciseNotes).toEqual(afterDelete.exerciseNotes);
  });

  it('reloadFromDesktopStorage hydrates target folder practice.json without clobbering it and saveChordSequence stamps updatedAt', async () => {
    const folderA = {
      ...createInitialPracticeData(),
      activeStageId: 'stage-folder-a',
    };
    const folderB = {
      ...createInitialPracticeData(),
      activeStageId: 'stage-folder-b',
      bpmLogs: [
        {
          id: 'bpm-b-1',
          exerciseId: 'gallop-sync',
          bpm: 175,
          subdivision: 4 as const,
          dateIso: '2026-12-10T10:00:00.000Z',
        },
      ],
    };
    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify(folderA));

    let latestCtx: PracticeContextValue | null = null;
    const renderProvider = () => {
      const tree = renderComponent(PracticeProvider, { children: null });
      const ctxEl = findElement(tree, (el) => el.type === PracticeContext.Provider);
      latestCtx = (ctxEl?.props.value as PracticeContextValue | undefined) ?? null;
    };

    renderProvider();
    await flushMicrotasks();
    renderProvider();
    expect(latestCtx!.data.activeStageId).toBe('stage-folder-a');

    // Switch to folder B: reloadFromDesktopStorage reads folder B cleanly and must NOT write back stale folder A
    desktopStorageMocks.writeDesktopDocument.mockClear();
    desktopStorageMocks.readDesktopDocument.mockResolvedValueOnce(JSON.stringify(folderB));
    await latestCtx!.reloadFromDesktopStorage();
    renderProvider();
    await flushMicrotasks();

    expect(latestCtx!.data.activeStageId).toBe('stage-folder-b');
    expect(latestCtx!.data.bpmLogs.map((b) => b.id)).toEqual(['bpm-b-1']);
    expect(desktopStorageMocks.writeDesktopDocument).not.toHaveBeenCalled();

    // Saving a chord sequence stamps updatedAt ISO timestamp and flushes immediately
    const seq: ChordSequence = {
      id: 'seq-1',
      name: 'Turnaround',
      key: null,
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
      chords: [],
    };
    latestCtx!.saveChordSequence(seq);
    renderProvider();
    await flushMicrotasks();

    const saved = latestCtx!.data.chordSequences.find((s) => s.id === 'seq-1');
    expect(saved?.updatedAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(saved!.updatedAt!))).toBe(false);
    expect(desktopStorageMocks.writeDesktopDocument).toHaveBeenCalledTimes(1);
  });

  it('DesktopStorageCard flushes before migrating when migrateExisting=true and reloads without clobbering when migrateExisting=false', async () => {
    const callOrder: string[] = [];
    const reloadMock = vi.fn(async () => {
      callOrder.push('reloadFromDesktopStorage');
    });
    const unregister = registerPracticeDiskFlusher(async () => {
      callOrder.push('flushPracticeToDisk');
    });
    tabLibraryMocks.flushTabLibraryToDisk.mockImplementation(async () => {
      callOrder.push('flushTabLibraryToDisk');
    });
    tabLibraryMocks.resetAndReloadTabLibraryFromDisk.mockImplementation(async () => {
      callOrder.push('resetAndReloadTabLibraryFromDisk');
      return { version: 1 as const, folders: [], tabs: [] };
    });
    desktopStorageMocks.getDesktopStorageInfo.mockResolvedValue({
      dataDir: '/Users/test/FolderA',
      defaultDataDir: '/Users/test/Default',
      isCustomDir: false,
      tracksDir: '/Users/test/FolderA/tracks',
      modelsCacheDir: '/Users/test/FolderA/models_cache',
      practiceBytes: 100,
      tabLibraryBytes: 100,
      tracksBytes: 0,
      tracksJobCount: 0,
      modelsBytes: 0,
      totalBytes: 200,
    });
    desktopStorageMocks.setDesktopDataDir.mockImplementation(async (dir: string | null, migrate: boolean) => {
      callOrder.push(`setDesktopDataDir:${dir}:${migrate}`);
      return {
        dataDir: dir ?? '/Users/test/Default',
        defaultDataDir: '/Users/test/Default',
        isCustomDir: dir !== null,
        tracksDir: `${dir ?? '/Users/test/Default'}/tracks`,
        modelsCacheDir: `${dir ?? '/Users/test/Default'}/models_cache`,
        practiceBytes: 100,
        tabLibraryBytes: 100,
        tracksBytes: 0,
        tracksJobCount: 0,
        modelsBytes: 0,
        totalBytes: 200,
      };
    });

    hookRuntime.contextOverrides.set(PracticeContext, () => ({
      data: createInitialPracticeData(),
      desktopReady: true,
      webAutosavePaused: false,
      reloadFromDesktopStorage: reloadMock,
    }));

    const resetImport = vi.fn();
    hookRuntime.contextOverrides.set(TabImportContext, () => ({ reset: resetImport }));
    renderComponent(DesktopStorageCard, {});
    await flushMicrotasks();
    let tree = renderComponent(DesktopStorageCard, {});

    // 1. Switch with migrateExisting=true (default) -> flush BEFORE setDesktopDataDir, then reload
    const pathInput = findElement(tree, (el) => el.type === 'input' && el.props.type === 'text')!;
    (pathInput.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '/Users/test/FolderB' },
    });
    tree = renderComponent(DesktopStorageCard, {});

    const applyBtn = findAllElements(tree, (el) => typeof el.props.onClick === 'function').find(
      (el) => el.props.children === 'settings.storage.apply',
    )!;
    (applyBtn.props.onClick as () => void)();
    await flushMicrotasks(12);

    expect(resetImport).toHaveBeenCalledTimes(1);
    expect(callOrder.indexOf('flushPracticeToDisk')).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf('flushPracticeToDisk')).toBeLessThan(
      callOrder.indexOf('setDesktopDataDir:/Users/test/FolderB:true'),
    );
    expect(callOrder.indexOf('setDesktopDataDir:/Users/test/FolderB:true')).toBeLessThan(
      callOrder.indexOf('reloadFromDesktopStorage'),
    );
    expect(callOrder).toContain('resetAndReloadTabLibraryFromDisk');

    // 2. Switch with migrateExisting=false -> NO flush before setDesktopDataDir, reloads target cleanly
    callOrder.length = 0;
    tree = renderComponent(DesktopStorageCard, {});
    const migrateCheckbox = findElement(
      tree,
      (el) => el.type === 'input' && el.props.type === 'checkbox',
    )!;
    (migrateCheckbox.props.onChange as (e: { target: { checked: boolean } }) => void)({
      target: { checked: false },
    });
    tree = renderComponent(DesktopStorageCard, {});
    const applyBtn2 = findAllElements(tree, (el) => typeof el.props.onClick === 'function').find(
      (el) => el.props.children === 'settings.storage.apply',
    )!;
    (applyBtn2.props.onClick as () => void)();
    await flushMicrotasks(12);

    expect(resetImport).toHaveBeenCalledTimes(2);
    expect(callOrder).not.toContain('flushPracticeToDisk');
    expect(callOrder[0]).toBe('setDesktopDataDir:/Users/test/FolderB:false');
    expect(callOrder).toContain('reloadFromDesktopStorage');
    expect(callOrder).toContain('resetAndReloadTabLibraryFromDisk');

    unregister();
  });

  it('DeviceSyncCard refuses host start and two-way sync push when webAutosavePaused is true', async () => {
    runtimeCapMocks.isDesktopApp = true;
    runtimeCapMocks.isMobileNativeApp = true;
    hookRuntime.contextOverrides.set(PracticeContext, () => ({
      data: createInitialPracticeData(),
      desktopReady: true,
      webAutosavePaused: true,
      reloadFromDesktopStorage: vi.fn(),
    }));

    renderComponent(DeviceSyncCard, { forceMobileClientPreview: true });
    await flushMicrotasks();
    let tree = renderComponent(DeviceSyncCard, { forceMobileClientPreview: true });

    const pairedSection = findElement(
      tree,
      (el) => typeof el.props.onSyncPeer === 'function',
    )!;
    expect(pairedSection).toBeTruthy();

    await (pairedSection.props.onSyncPeer as (peerId: string) => Promise<void>)('192.168.1.50:47832');
    tree = renderComponent(DeviceSyncCard, { forceMobileClientPreview: true });

    expect(syncApiMocks.syncProgressTwoWay).not.toHaveBeenCalled();
    expect(desktopStorageMocks.writeDesktopDocument).not.toHaveBeenCalled();
    const alertEl = findElement(tree, (el) => el.props.role === 'alert');
    expect(alertEl?.props.children).toBe('practice.autosavePaused');
  });

  it('DeviceSyncTrigger blocks quick sync with danger toast when webAutosavePaused is true and uses flushPracticeToDisk otherwise', async () => {
    runtimeCapMocks.isDesktopApp = true;
    runtimeCapMocks.isMobileNativeApp = true;
    syncApiMocks.syncProgressTwoWay.mockResolvedValue({
      summary: {},
      pushedSummary: undefined,
      syncedAtIso: '2026-12-10T12:00:00.000Z',
    });

    const flushMock = vi.fn(async () => {});
    const unregister = registerPracticeDiskFlusher(flushMock);

    // Case 1: webAutosavePaused = true -> danger toast, zero disk writes, zero LAN push
    hookRuntime.contextOverrides.set(PracticeContext, () => ({
      data: createInitialPracticeData(),
      desktopReady: true,
      webAutosavePaused: true,
      reloadFromDesktopStorage: vi.fn(),
    }));

    renderComponent(DeviceSyncTrigger, {});
    await flushMicrotasks();
    const pausedTree = renderComponent(DeviceSyncTrigger, {});
    const triggerBtnPaused = findAllElements(
      pausedTree,
      (el) => typeof el.props.onClick === 'function',
    )[0]!;
    (triggerBtnPaused.props.onClick as () => void)();
    await flushMicrotasks(8);

    expect(toastMocks.showAppToast).toHaveBeenCalledWith({
      tone: 'danger',
      message: 'practice.autosavePaused',
    });
    expect(flushMock).not.toHaveBeenCalled();
    expect(desktopStorageMocks.writeDesktopDocument).not.toHaveBeenCalled();
    expect(syncApiMocks.syncProgressTwoWay).not.toHaveBeenCalled();

    // Case 2: webAutosavePaused = false -> uses flushPracticeToDisk() and runs syncProgressTwoWay()
    vi.clearAllMocks();
    resetHookRuntime();
    hookRuntime.contextOverrides.set(PracticeContext, () => ({
      data: createInitialPracticeData(),
      desktopReady: true,
      webAutosavePaused: false,
      reloadFromDesktopStorage: vi.fn(),
    }));

    renderComponent(DeviceSyncTrigger, {});
    await flushMicrotasks();
    const readyTree = renderComponent(DeviceSyncTrigger, {});
    const triggerBtnReady = findAllElements(
      readyTree,
      (el) => typeof el.props.onClick === 'function',
    )[0]!;
    (triggerBtnReady.props.onClick as () => void)();
    await flushMicrotasks(10);

    expect(flushMock).toHaveBeenCalledTimes(1);
    expect(desktopStorageMocks.writeDesktopDocument).not.toHaveBeenCalled();
    expect(syncApiMocks.syncProgressTwoWay).toHaveBeenCalledTimes(1);

    unregister();
  });
});
