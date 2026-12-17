import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalModelStatus, ModelDownloadProgress } from './localModelsApi';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mocks = {
  isTauri: true,
  invoke: vi.fn(),
  listen: vi.fn(),
};

vi.mock('./nativeRhythmBridge', () => ({
  isTauriRuntime: () => mocks.isTauri,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => mocks.listen(...args),
}));

const SAMPLE_MODEL: LocalModelStatus = {
  id: 'htdemucs_6s',
  name: 'Demucs 6-stem',
  category: 'core-separation',
  description: 'Fast 6-stem separation',
  approxSizeMb: 326,
  recommended: true,
  supported: true,
  platformNote: null,
  installed: true,
  installedBytes: 342_000_000,
};

describe('localModelsApi', () => {
  let api: typeof import('./localModelsApi');
  let eventHandlers: Array<(ev: { payload: ModelDownloadProgress }) => void>;
  let unlistenSpies: Array<ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    mocks.isTauri = true;
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {
        invoke: (...args: unknown[]) => mocks.invoke(...args),
      },
    });
    eventHandlers = [];
    unlistenSpies = [];
    mocks.listen.mockImplementation(
      async (_eventName: string, cb: (ev: { payload: ModelDownloadProgress }) => void) => {
        eventHandlers.push(cb);
        const unlisten = vi.fn();
        unlistenSpies.push(unlisten);
        return unlisten;
      },
    );
    await import('@tauri-apps/api/core');
    await import('@tauri-apps/api/event');
    api = await import('./localModelsApi');
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns null from listLocalModels outside Tauri and invokes command on Desktop', async () => {
    mocks.isTauri = false;
    expect(await api.listLocalModels()).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalled();

    mocks.isTauri = true;
    const summary = {
      ffmpegBundled: true,
      modelsCacheDir: '/cache',
      totalInstalledBytes: 342_000_000,
      models: [SAMPLE_MODEL],
    };
    mocks.invoke.mockResolvedValueOnce(summary);
    expect(await api.listLocalModels()).toEqual(summary);
    expect(mocks.invoke).toHaveBeenCalledWith('list_local_models');
  });

  it('deduplicates same-kind operations and rejects conflicting concurrent operations with typed error', async () => {
    const dl = deferred<LocalModelStatus>();
    mocks.invoke.mockReturnValueOnce(dl.promise);

    const first = api.downloadLocalModel('htdemucs_6s');
    const second = api.downloadLocalModel('htdemucs_6s');
    expect(second).toBe(first);

    await vi.waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledTimes(1);
    });

    let conflictErr: unknown;
    try {
      await api.deleteLocalModel('htdemucs_6s');
    } catch (err) {
      conflictErr = err;
    }
    expect(api.isModelOperationInProgressError(conflictErr)).toBe(true);
    expect(conflictErr).toBeInstanceOf(api.ModelOperationInProgressError);
    if (api.isModelOperationInProgressError(conflictErr)) {
      expect(conflictErr.code).toBe('model_operation_in_progress');
      expect(conflictErr.modelId).toBe('htdemucs_6s');
      expect(conflictErr.activeKind).toBe('download');
    }

    dl.resolve(SAMPLE_MODEL);
    expect(await first).toEqual(SAMPLE_MODEL);
    await vi.waitFor(() => {
      expect(unlistenSpies.every((spy) => spy.mock.calls.length === 1)).toBe(true);
    });
  });

  it('lazily subscribes to download progress, ignores unrelated models, clears on settlement, and cleans up listener', async () => {
    vi.doMock('react', () => ({
      useSyncExternalStore: <T,>(_sub: (cb: () => void) => () => void, getSnap: () => T) => getSnap(),
    }));
    vi.resetModules();
    await import('@tauri-apps/api/core');
    await import('@tauri-apps/api/event');
    api = await import('./localModelsApi');

    expect(mocks.listen).not.toHaveBeenCalled();
    expect(api.useModelCompletedRevision()).toBe(0);

    const dl = deferred<LocalModelStatus>();
    mocks.invoke.mockReturnValueOnce(dl.promise);

    const op = api.downloadLocalModel('htdemucs_6s');
    // Starting an operation does NOT bump completedRevision
    expect(api.useModelCompletedRevision()).toBe(0);
    expect(api.useModelOperations().get('htdemucs_6s')?.kind).toBe('download');

    await vi.waitFor(() => {
      expect(mocks.listen).toHaveBeenCalledTimes(1);
      expect(eventHandlers.length).toBe(1);
    });
    expect(mocks.listen).toHaveBeenCalledWith('models:download-progress', expect.any(Function));

    // Unrelated model progress should be ignored
    eventHandlers[0]!({
      payload: { id: 'other_model', status: 'Downloading', completed: 50, total: 100, percent: 50 },
    });
    expect(api.useModelDownloadProgress().size).toBe(0);

    // Active downloading model progress is captured
    const progressEv: ModelDownloadProgress = {
      id: 'htdemucs_6s',
      status: 'Downloading weights…',
      completed: 150_000_000,
      total: 300_000_000,
      percent: 50,
    };
    eventHandlers[0]!({ payload: progressEv });
    expect(api.useModelDownloadProgress().get('htdemucs_6s')).toEqual(progressEv);

    // Settling clears operation + progress, unsubscribes listener, and increments completedRevision
    dl.resolve(SAMPLE_MODEL);
    await op;
    expect(api.useModelOperations().size).toBe(0);
    expect(api.useModelDownloadProgress().size).toBe(0);
    expect(api.useModelCompletedRevision()).toBe(1);
    expect(unlistenSpies[0]).toHaveBeenCalledTimes(1);
    vi.doUnmock('react');
  });

  it('clears progress, increments completedRevision, and notifies failure subscribers when download fails', async () => {
    vi.doMock('react', () => ({
      useSyncExternalStore: <T,>(_sub: (cb: () => void) => () => void, getSnap: () => T) => getSnap(),
    }));
    vi.resetModules();
    await import('@tauri-apps/api/core');
    await import('@tauri-apps/api/event');
    api = await import('./localModelsApi');

    const failures: Array<import('./localModelsApi').ModelOperationFailure> = [];
    const unsubscribeFailure = api.subscribeModelOperationFailure((f) => failures.push(f));

    const dl = deferred<LocalModelStatus>();
    mocks.invoke.mockReturnValueOnce(dl.promise);

    const op = api.downloadLocalModel('htdemucs_6s');
    await vi.waitFor(() => {
      expect(eventHandlers.length).toBe(1);
    });

    eventHandlers[0]!({
      payload: { id: 'htdemucs_6s', status: 'Downloading…', completed: 10, total: 100, percent: 10 },
    });
    expect(api.useModelDownloadProgress().get('htdemucs_6s')?.percent).toBe(10);

    const boom = new Error('Network reset');
    dl.reject(boom);
    await expect(op).rejects.toThrow('Network reset');

    expect(api.useModelOperations().size).toBe(0);
    expect(api.useModelDownloadProgress().size).toBe(0);
    expect(api.useModelCompletedRevision()).toBe(1);
    expect(unlistenSpies[0]).toHaveBeenCalledTimes(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      modelId: 'htdemucs_6s',
      kind: 'download',
      error: boom,
      promise: op,
    });

    unsubscribeFailure();
    vi.doUnmock('react');
  });

  it('immediately unlistens if an operation finishes before listen() resolves, and survives listen() rejection', async () => {
    const listenDeferred = deferred<() => void>();
    mocks.listen.mockReturnValueOnce(listenDeferred.promise);
    const dl = deferred<LocalModelStatus>();
    mocks.invoke.mockReturnValueOnce(dl.promise);

    const op = api.downloadLocalModel('htdemucs_6s');
    dl.resolve(SAMPLE_MODEL);
    await op;

    const lateUnlisten = vi.fn();
    listenDeferred.resolve(lateUnlisten);
    await vi.waitFor(() => {
      expect(lateUnlisten).toHaveBeenCalledTimes(1);
    });

    // Also verify listen() rejection does not fail the download
    mocks.listen.mockRejectedValueOnce(new Error('IPC unavailable'));
    mocks.invoke.mockResolvedValueOnce(SAMPLE_MODEL);
    expect(await api.downloadLocalModel('htdemucs_6s')).toEqual(SAMPLE_MODEL);
  });
});
