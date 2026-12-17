import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as localModelsApi from '../../audio/localModelsApi';
import type {
  LocalModelStatus,
  ModelDownloadProgress,
  StandaloneEnvironmentSummary,
} from '../../audio/localModelsApi';
import { en } from '../../i18n/locales/en';
import type { JamEngineStatus } from '../../jam/types';
import type { TracksEngineStatus } from '../../tracks/types';
import { ModelManagerCard } from './ModelManagerCard';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e?: unknown) => void };
type Effect = { deps?: readonly unknown[]; fn: () => void | (() => void); cleanup?: () => void };
type El = { type: unknown; props: { children?: unknown; [k: string]: unknown } };

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const rt = { slots: [] as unknown[], index: 0, effects: [] as Effect[], effIdx: 0, id: 0, dirty: false };
const depsChanged = (a?: readonly unknown[], b?: readonly unknown[]) =>
  !a || !b || a.length !== b.length || b.some((v, i) => !Object.is(v, a[i]));

function unmountTree(): void {
  for (const eff of rt.effects) eff.cleanup?.();
  Object.assign(rt, { slots: [], index: 0, effects: [], effIdx: 0, id: 0, dirty: false });
}

function expand(node: unknown): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expand);
  const el = node as El;
  if (typeof el.type === 'function') return expand((el.type as (p: Record<string, unknown>) => ReactNode)(el.props));
  return el.props && 'children' in el.props ? { ...el, props: { ...el.props, children: expand(el.props.children) } } : el;
}

function renderRoot(Component: () => ReactNode): unknown {
  let tree: unknown;
  for (let pass = 0; pass < 8; pass += 1) {
    rt.dirty = false;
    rt.index = 0;
    rt.effIdx = 0;
    tree = expand(Component());
    for (const eff of rt.effects) {
      if (eff.cleanup === undefined || eff.deps === undefined) {
        const cleanup = eff.fn();
        eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
      }
    }
    if (!rt.dirty) break;
  }
  return tree;
}

function collect(node: unknown, out: El[] = []): El[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((c) => collect(c, out)); return out; }
  const el = node as El;
  if (el.props) { out.push(el); collect(el.props.children, out); }
  return out;
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  return Array.isArray(node) ? node.map(textOf).join('') : textOf((node as El).props?.children);
}

const findButton = (tree: unknown, label: string) =>
  collect(tree).find((el) => el.type === 'button' && textOf(el).trim().endsWith(label));

async function waitForRender(Component: () => ReactNode, assertFn: (tree: unknown) => void): Promise<unknown> {
  let latest: unknown;
  await vi.waitFor(() => {
    latest = renderRoot(Component);
    assertFn(latest);
  });
  return latest;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useId: () => {
      const i = rt.index++;
      if (!(i in rt.slots)) rt.slots[i] = `uid-${rt.id++}`;
      return rt.slots[i] as string;
    },
    useRef: <T,>(init: T) => {
      const i = rt.index++;
      if (!(i in rt.slots)) rt.slots[i] = { current: init };
      return rt.slots[i] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const i = rt.index++;
      if (!(i in rt.slots)) rt.slots[i] = typeof init === 'function' ? (init as () => T)() : init;
      const set = (next: T | ((p: T) => T)) => {
        const prev = rt.slots[i] as T;
        const val = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, val)) { rt.slots[i] = val; rt.dirty = true; }
      };
      return [rt.slots[i] as T, set] as const;
    },
    useReducer: <S, A>(reducer: (s: S, a: A) => S, init: S) => {
      const i = rt.index++;
      if (!(i in rt.slots)) rt.slots[i] = init;
      return [rt.slots[i] as S, (a: A) => {
        const next = reducer(rt.slots[i] as S, a);
        if (!Object.is(rt.slots[i], next)) { rt.slots[i] = next; rt.dirty = true; }
      }] as const;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const i = rt.effIdx++;
      const prev = rt.effects[i];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        rt.effects[i] = { deps, fn, cleanup: undefined };
      }
    },
    useSyncExternalStore: <T,>(sub: (cb: () => void) => () => void, get: () => T) => {
      const i = rt.effIdx++;
      if (!rt.effects[i]) rt.effects[i] = { deps: [sub], fn: () => sub(() => { rt.dirty = true; }) };
      return get();
    },
  };
});

const env = {
  experimentalAiJam: false,
  invoke: vi.fn(),
  listen: vi.fn(),
  getTracksEngineStatus: vi.fn(),
  setupTracksEngine: vi.fn(),
  getJamEngineStatus: vi.fn(),
  setupJamEngine: vi.fn(),
  subscribeJamSetupLogs: vi.fn(async (_cb: (line: string) => void) => () => {}),
  showAppToast: vi.fn(),
};

vi.mock('../../audio/nativeRhythmBridge', () => ({ isTauriRuntime: () => true }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => env.invoke(...a) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: (...a: unknown[]) => env.listen(...a) }));
vi.mock('../../tracks/tracksApi', () => ({
  getTracksEngineStatus: () => env.getTracksEngineStatus(),
  setupTracksEngine: () => env.setupTracksEngine(),
}));
vi.mock('../../jam/jamApi', () => ({
  getJamEngineStatus: () => env.getJamEngineStatus(),
  setupJamEngine: () => env.setupJamEngine(),
  subscribeJamSetupLogs: (cb: (line: string) => void) => env.subscribeJamSetupLogs(cb),
}));
vi.mock('../ui/AppToast', () => ({ showAppToast: (toast: unknown) => env.showAppToast(toast) }));
vi.mock('../../state/store', () => ({ usePractice: () => ({ data: { experimentalAiJam: env.experimentalAiJam } }) }));
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({
    t: (key: keyof typeof en, vars?: Record<string, string | number>) =>
      Object.entries(vars ?? {}).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), en[key] as string),
  }),
}));

const DEMUCS: LocalModelStatus = {
  id: 'htdemucs_6s', name: 'Demucs 6-stem', category: 'core-separation',
  description: 'Fast 6-stem separation', approxSizeMb: 326, recommended: true,
  supported: true, platformNote: null, installed: false, installedBytes: 0,
};

const makeSummary = (installed: boolean, ffmpegBundled = true): StandaloneEnvironmentSummary => ({
  ffmpegBundled,
  modelsCacheDir: '/Users/test/models_cache',
  totalInstalledBytes: installed ? 342_000_000 : 0,
  models: [{ ...DEMUCS, installed, installedBytes: installed ? 342_000_000 : 0 }],
});

const makeEngine = (patch: Partial<TracksEngineStatus> = {}): TracksEngineStatus => ({
  running: false, apiUrl: null, pythonReady: true, ffmpegReady: true, pythonPath: '/venv/python',
  engineDir: '/engine', storageDir: '/tracks', modelsCacheDir: '/models', isSettingUp: false, error: null,
  ...patch,
});

const makeJam = (patch: Partial<JamEngineStatus> = {}): JamEngineStatus => ({
  supported: true, platformNote: null, chipName: 'Apple M3 Pro', realtimeRecommended: true,
  realtimeRecommendedQ4: true, recommendedModelId: 'magenta_mrt3_q4', pythonReady: false,
  modelInstalled: false, modelBytes: 0, installedModels: [], activeModelId: null, running: false,
  warmingUp: false, workerWarm: false, isSettingUp: false, error: null, activeRole: null, activePrompt: null,
  ...patch,
});

describe('ModelManagerCard', () => {
  let progressHandlers: Array<(ev: { payload: ModelDownloadProgress }) => void>;

  beforeEach(() => {
    unmountTree();
    vi.clearAllMocks();
    env.invoke.mockReset();
    env.listen.mockReset();
    env.getTracksEngineStatus.mockReset();
    env.setupTracksEngine.mockReset();
    env.getJamEngineStatus.mockReset();
    env.setupJamEngine.mockReset();
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {
        invoke: (...a: unknown[]) => env.invoke(...a),
      },
    });
    env.experimentalAiJam = false;
    progressHandlers = [];
    env.listen.mockImplementation(async (name: string, cb: (ev: { payload: ModelDownloadProgress }) => void) => {
      if (name === 'models:download-progress') progressHandlers.push(cb);
      return vi.fn();
    });
    env.getTracksEngineStatus.mockResolvedValue(makeEngine());
    env.getJamEngineStatus.mockResolvedValue(makeJam());
  });

  afterEach(() => {
    unmountTree();
    vi.unstubAllGlobals();
  });

  it('renders inventory independently while engine check is pending, with accessible row links and badge titles', async () => {
    const engineDeferred = deferred<TracksEngineStatus>();
    env.getTracksEngineStatus.mockReturnValueOnce(engineDeferred.promise);
    env.invoke.mockResolvedValueOnce(makeSummary(true));

    expect(textOf(renderRoot(ModelManagerCard))).toContain('Checking…');
    const tree = await waitForRender(ModelManagerCard, (t) => {
      expect(textOf(t)).toContain('Installed · 326 MB');
    });

    expect(textOf(tree)).toContain('Stem separation and beat tracking · Checking…');
    const removeBtn = findButton(tree, 'Remove');
    expect(removeBtn?.props.disabled).toBe(false);
    const nameSpan = collect(tree).find((el) => el.props.id === removeBtn?.props['aria-describedby']);
    expect(textOf(nameSpan)).toBe('Demucs 6-stem');
    expect(collect(tree).some((el) => el.props.title === 'Stem separation and beat tracking · Checking…')).toBe(true);
    expect(findButton(tree, 'Refresh')?.props.disabled).toBe(true);

    engineDeferred.resolve(makeEngine());
    await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Reinstall separation engine')?.props.disabled).toBe(false);
      expect(findButton(t, 'Refresh')?.props.disabled).toBe(false);
    });
  });

  it('preserves loaded inventory and shows danger toast on transient refresh failure', async () => {
    env.invoke.mockResolvedValueOnce(makeSummary(true)).mockRejectedValueOnce(new Error('Disk busy'));

    const loaded = await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Refresh')?.props.disabled).toBe(false);
    });
    (findButton(loaded, 'Refresh')?.props.onClick as () => void)();
    renderRoot(ModelManagerCard);

    await vi.waitFor(() => {
      expect(env.showAppToast).toHaveBeenCalledWith({ tone: 'danger', message: en['settings.models.loadFailed'] });
    });
    const afterFail = renderRoot(ModelManagerCard);
    expect(textOf(afterFail)).toContain('Installed · 326 MB');
    expect(findButton(afterFail, 'Retry')).toBeUndefined();
  });

  it('renders localized alert and Retry on initial load failure and recovers on retry', async () => {
    const retrySummary = deferred<StandaloneEnvironmentSummary>();
    env.invoke.mockRejectedValueOnce(new Error('Read failed')).mockReturnValueOnce(retrySummary.promise);

    const failed = await waitForRender(ModelManagerCard, (t) => {
      expect(textOf(collect(t).find((el) => el.props.role === 'alert'))).toBe(en['settings.models.loadFailed']);
    });
    (findButton(failed, 'Retry')?.props.onClick as () => void)();
    expect(textOf(collect(renderRoot(ModelManagerCard)).find((el) => el.props.role === 'status'))).toBe('Checking…');

    retrySummary.resolve(makeSummary(true));
    await waitForRender(ModelManagerCard, (t) => {
      expect(textOf(t)).toContain('Installed · 326 MB');
    });
  });

  it('skips disk re-scan on download start, preserves live progress across remount, and refreshes on completion', async () => {
    const dlDeferred = deferred<LocalModelStatus>();
    let installed = false;
    let listCalls = 0;
    env.invoke.mockImplementation((cmd: string) => {
      if (cmd === 'list_local_models') { listCalls += 1; return Promise.resolve(makeSummary(installed)); }
      if (cmd === 'download_local_model') return dlDeferred.promise;
      return Promise.resolve(null);
    });

    const initial = await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Download')?.props.disabled).toBe(false);
    });
    expect(listCalls).toBe(1);

    (findButton(initial, 'Download')?.props.onClick as () => void)();
    const downloading = await waitForRender(ModelManagerCard, (t) => {
      expect(collect(t).some((el) => el.type === 'progress')).toBe(true);
      expect(progressHandlers.length).toBe(1);
    });
    expect(listCalls).toBe(1);
    expect(collect(downloading).filter((el) => el.props.role === 'status')).toHaveLength(0);

    progressHandlers[0]!({
      payload: { id: 'htdemucs_6s', status: 'Downloading…', completed: 140 * 1024 * 1024, total: 326 * 1024 * 1024, percent: 43 },
    });
    expect(textOf(renderRoot(ModelManagerCard))).toContain('140 MB / 326 MB · 43%');

    unmountTree();
    await waitForRender(ModelManagerCard, (t) => {
      expect(textOf(t)).toContain('140 MB / 326 MB · 43%');
      expect(textOf(t)).not.toContain('Connecting…');
      expect(findButton(t, 'Downloading…')?.props.disabled).toBe(true);
    });
    expect(listCalls).toBe(2);

    installed = true;
    dlDeferred.resolve({ ...DEMUCS, installed: true, installedBytes: 342_000_000 });
    await waitForRender(ModelManagerCard, (t) => {
      expect(textOf(t)).toContain('Installed · 326 MB');
      expect(findButton(t, 'Remove')?.props.disabled).toBe(false);
      expect(collect(t).some((el) => el.type === 'progress')).toBe(false);
    });
    expect(listCalls).toBe(3);
  });

  it('clears progress, re-enables buttons, and toasts when an external download fails', async () => {
    const dlDeferred = deferred<LocalModelStatus>();
    env.invoke.mockImplementation((cmd: string) =>
      cmd === 'list_local_models' ? Promise.resolve(makeSummary(false)) : dlDeferred.promise,
    );

    const externalOp = localModelsApi.downloadLocalModel('htdemucs_6s');
    await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Downloading…')?.props.disabled).toBe(true);
    });

    dlDeferred.reject(new Error('Connection lost'));
    await expect(externalOp).rejects.toThrow('Connection lost');
    await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Download')?.props.disabled).toBe(false);
      expect(collect(t).some((el) => el.type === 'progress')).toBe(false);
    });
    expect(env.showAppToast).toHaveBeenCalledWith({ tone: 'danger', message: 'Connection lost' });
  });

  it('maps concurrent ModelOperationInProgressError to localized toast message', async () => {
    const dlDeferred = deferred<LocalModelStatus>();
    env.invoke.mockImplementation((cmd: string) =>
      cmd === 'list_local_models' ? Promise.resolve(makeSummary(true)) : dlDeferred.promise,
    );
    const activeDl = localModelsApi.downloadLocalModel('htdemucs_6s');
    const tree = await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Remove')).toBeDefined();
    });
    (findButton(tree, 'Remove')?.props.onClick as () => void)();

    await vi.waitFor(() => {
      expect(env.showAppToast).toHaveBeenCalledWith({
        tone: 'danger',
        message: en['settings.models.operationInProgress'],
      });
    });
    dlDeferred.resolve({ ...DEMUCS, installed: true, installedBytes: 342_000_000 });
    await activeDl;
  });

  it('uses danger tone on failed engine, FFmpeg, and Jam status badges', async () => {
    env.experimentalAiJam = true;
    env.invoke.mockResolvedValueOnce(makeSummary(true, false));
    env.getTracksEngineStatus.mockRejectedValueOnce(new Error('Tracks failed'));
    env.getJamEngineStatus.mockRejectedValueOnce(new Error('Jam failed'));

    await waitForRender(ModelManagerCard, (t) => {
      const badges = collect(t).filter((el) => el.type === 'span' && typeof el.props.title === 'string');
      for (const title of ['FFmpeg · Error', 'Stem separation and beat tracking · Error', 'AI Jam · Error']) {
        expect(String(badges.find((b) => b.props.title === title)?.props.className)).toContain('tone_danger');
      }
    });
  });

  it('tracks runtime setup across remounts and respects engineStatus.isSettingUp', async () => {
    const setupDeferred = deferred<TracksEngineStatus>();
    env.invoke.mockResolvedValue(makeSummary(true));
    env.getTracksEngineStatus.mockResolvedValue(makeEngine({ pythonReady: false }));
    env.setupTracksEngine.mockReturnValueOnce(setupDeferred.promise);

    const initial = await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Install separation engine')?.props.disabled).toBe(false);
    });
    (findButton(initial, 'Install separation engine')?.props.onClick as () => void)();
    renderRoot(ModelManagerCard);

    unmountTree();
    await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Installing…')?.props.disabled).toBe(true);
      expect(findButton(t, 'Remove')?.props.disabled).toBe(true);
    });

    const ready = makeEngine({ pythonReady: true });
    env.getTracksEngineStatus.mockResolvedValue(ready);
    setupDeferred.resolve(ready);
    await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Reinstall separation engine')?.props.disabled).toBe(false);
    });

    unmountTree();
    env.getTracksEngineStatus.mockResolvedValueOnce(makeEngine({ pythonReady: false, isSettingUp: true }));
    await waitForRender(ModelManagerCard, (t) => {
      expect(findButton(t, 'Installing…')?.props.disabled).toBe(true);
      expect(collect(t).some((el) => el.type === 'progress')).toBe(true);
    });
  });

  it('resets Jam status to Checking when experimentalAiJam toggles off and back on after error', async () => {
    env.experimentalAiJam = true;
    env.invoke.mockResolvedValue(makeSummary(true));
    const retryJam = deferred<JamEngineStatus>();
    env.getJamEngineStatus.mockRejectedValueOnce(new Error('Jam down')).mockReturnValueOnce(retryJam.promise);

    await waitForRender(ModelManagerCard, (t) => {
      expect(textOf(t)).toContain('AI Jam · Error');
    });

    env.experimentalAiJam = false;
    expect(textOf(renderRoot(ModelManagerCard))).not.toContain('AI Jam ·');

    env.experimentalAiJam = true;
    expect(textOf(renderRoot(ModelManagerCard))).toContain('AI Jam · Checking…');

    retryJam.resolve(makeJam({ pythonReady: true }));
    await waitForRender(ModelManagerCard, (t) => {
      expect(textOf(t)).toContain('AI Jam · Ready');
    });
  });
});
