import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAGENTA_MRT3_MODEL_ID } from '../audio/localModelsApi';
import { createInitialPracticeData } from '../state/storage';
import type { JamEngineStatus, JamMetricsEvent } from '../jam/types';
import jamCssSource from './JamPage.module.css?raw';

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
  idCounter: 0,
  stateCommits: 0,
  contextOverrides: new Map<unknown, () => unknown>(),
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetHookRuntime() {
  for (const eff of hookRuntime.effects) eff.cleanup?.();
  hookRuntime.slots = [];
  hookRuntime.index = 0;
  hookRuntime.effects = [];
  hookRuntime.effectIndex = 0;
  hookRuntime.idCounter = 0;
  hookRuntime.stateCommits = 0;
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

function collectElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  out: Array<ReactElement<Record<string, unknown>>> = [],
): Array<ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, out);
    return out;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  const children = el.props?.children;
  if (children !== undefined) collectElements(children as ReactNode, predicate, out);
  return out;
}

const memoWrapped = vi.hoisted(() => new WeakSet<object>());

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const readContext = (ctx: { _currentValue?: unknown }) => {
    const override = hookRuntime.contextOverrides.get(ctx);
    return override ? override() : ctx._currentValue;
  };
  return {
    ...actual,
    memo: <T extends object>(c: T) => {
      memoWrapped.add(c);
      return c;
    },
    useRef: <T,>(init: T) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = { current: init };
      }
      return hookRuntime.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookRuntime.slots[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, resolved)) {
          hookRuntime.slots[idx] = resolved;
          hookRuntime.stateCommits += 1;
        }
      };
      return [hookRuntime.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = hookRuntime.index++;
      const prev = hookRuntime.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        hookRuntime.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = hookRuntime.index++;
      const prev = hookRuntime.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        hookRuntime.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookRuntime.effectIndex++;
      const existing = hookRuntime.effects[idx];
      if (!existing) {
        hookRuntime.effects[idx] = { deps, fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
    useSyncExternalStore: <T,>(sub: (cb: () => void) => () => void, getSnap: () => T) => {
      const idx = hookRuntime.effectIndex++;
      const existing = hookRuntime.effects[idx];
      if (!existing) {
        hookRuntime.effects[idx] = { deps: [sub], fn: () => sub(() => {}) };
      }
      return getSnap();
    },
    useId: () => `:jam-${hookRuntime.idCounter++}:`,
    useContext: readContext,
  };
});

vi.mock('react-router-dom', () => ({
  Navigate: () => null,
  useNavigate: () => vi.fn(),
}));

vi.mock('../i18n/useI18n', () => ({
  useI18n: () => ({ locale: 'en', t: (k: string) => k }),
}));

vi.mock('../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => ({
    isTrackExtractionAvailable: true,
    isMobileNativeApp: false,
  }),
}));

vi.mock('../audio/localModelsApi', async () => {
  const actual = await vi.importActual<typeof import('../audio/localModelsApi')>('../audio/localModelsApi');
  return {
    ...actual,
    downloadLocalModel: vi.fn(),
    subscribeModelDownloadProgress: vi.fn(async () => () => {}),
  };
});

vi.mock('../audio/nativeRhythmBridge', () => ({
  hydrateNativeAudioPrefsFromDesktop: vi.fn(async () => null),
  listNativeAudioDevices: vi.fn(async () => null),
  loadNativeAudioPrefs: () => ({
    inputDevice: null,
    outputDevice: null,
    channelMode: 'auto',
    monitorEnabled: false,
    monitorGain: 1,
  }),
  saveNativeAudioPrefs: vi.fn(),
}));

let metricsHandler: ((ev: JamMetricsEvent) => void) | null = null;
const mockEngineStatus: JamEngineStatus = {
  supported: true,
  platformNote: null,
  pythonReady: true,
  modelInstalled: true,
  modelBytes: 1_000_000,
  running: true,
  warmingUp: false,
  workerWarm: true,
  isSettingUp: false,
  chipName: 'Apple M4',
  recommendedModelId: MAGENTA_MRT3_MODEL_ID,
  installedModels: [MAGENTA_MRT3_MODEL_ID],
  activeModelId: MAGENTA_MRT3_MODEL_ID,
  realtimeRecommended: true,
  realtimeRecommendedQ4: true,
  error: null,
  activeRole: 'bass+drums',
  activePrompt: 'Funk groove',
};

vi.mock('../jam/jamApi', () => ({
  getJamEngineStatus: vi.fn(async () => mockEngineStatus),
  loadJamSettings: () => ({
    inputGainDb: 0,
    dryMonitorLevel: 0.5,
    accompanimentLevel: 0.8,
    prompt: 'Funk groove',
    role: 'band',
    temperature: 1,
    topK: 40,
    cfgMusiccoca: 2,
    cfgAudio: 1,
    cfgRole: 2,
  }),
  resetJamContext: vi.fn(async () => undefined),
  saveJamSettings: vi.fn(),
  setupJamEngine: vi.fn(),
  startJamSession: vi.fn(async () => mockEngineStatus),
  stopJamSession: vi.fn(async () => undefined),
  subscribeJamMetrics: vi.fn(async (cb: (ev: JamMetricsEvent) => void) => {
    metricsHandler = cb;
    return () => {
      metricsHandler = null;
    };
  }),
  subscribeJamSetupLogs: vi.fn(async () => () => {}),
  updateJamParams: vi.fn(async () => undefined),
}));

import JamPage from './JamPage';
import { JamControlsPanel } from '../components/jam/JamControlsPanel';
import { JamMeterStrip, type JamMetricsListener } from '../components/jam/JamMeterStrip';
import { PracticeContext, type PracticeContextValue } from '../state/practiceContext';

describe('AUD-055: JamPage 25 Hz metrics isolation & scaleX compositor fills', () => {
  beforeEach(() => {
    resetHookRuntime();
    metricsHandler = null;
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    const baseData = createInitialPracticeData();
    baseData.experimentalAiJam = true;
    hookRuntime.contextOverrides.set(PracticeContext, () => ({
      data: baseData,
      setExperimentalAiJam: vi.fn(),
      setExperimentalAiJamModel: vi.fn(),
    } as unknown as PracticeContextValue));
  });

  afterEach(() => {
    resetHookRuntime();
    hookRuntime.contextOverrides.clear();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('isolates 25 Hz jam:metrics frames inside JamMeterStrip with 0 DesktopJamStudio/JamControlsPanel re-renders and uses scaleX', async () => {
    expect(memoWrapped.has(JamControlsPanel as unknown as object)).toBe(true);
    expect(memoWrapped.has(JamMeterStrip as unknown as object)).toBe(true);
    expect(jamCssSource).toMatch(/\.meterFillInput[\s\S]*transform-origin:\s*left/);
    expect(jamCssSource).toMatch(/\.meterFillOutput[\s\S]*transform-origin:\s*left/);

    // Render JamPage -> unwrap DesktopJamStudio in a clean hook slot table
    const wrapperEl = JamPage() as ReactElement<Record<string, unknown>>;
    const DesktopJamStudio = wrapperEl.type as (p: Record<string, unknown>) => ReactNode;
    resetHookRuntime();

    renderComponent(DesktopJamStudio, wrapperEl.props);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const treeRunning = renderComponent(DesktopJamStudio, wrapperEl.props);
    expect(metricsHandler).not.toBeNull();

    const controlsEl = collectElements(treeRunning, (el) => el.type === JamControlsPanel)[0]!;
    const meterStripEl = controlsEl.props.meterStrip as ReactElement<{
      running: boolean;
      getMetrics: () => JamMetricsEvent | null;
      subscribeMetrics: (listener: JamMetricsListener) => () => void;
    }>;
    expect(meterStripEl.type).toBe(JamMeterStrip);
    expect(meterStripEl.props.running).toBe(true);

    // Subscribe as JamMeterStrip would, then fire 25 live jam:metrics events
    const received: Array<JamMetricsEvent | null> = [];
    const unsub = meterStripEl.props.subscribeMetrics((ev) => received.push(ev));
    const commitsBeforeStream = hookRuntime.stateCommits;

    for (let i = 0; i < 25; i += 1) {
      metricsHandler!({
        stage: 'running',
        inputRmsDb: -30 + i * 0.5,
        outputRmsDb: -24 + i * 0.4,
        stepMs: 18.4,
        rtf: 0.46,
        framesGenerated: i + 1,
        bufferedFrames: 4,
        underruns: 0,
        message: null,
      });
    }

    // 0 React state commits in DesktopJamStudio -> 0 re-renders of DesktopJamStudio & JamControlsPanel!
    expect(hookRuntime.stateCommits).toBe(commitsBeforeStream);
    expect(received).toHaveLength(25);
    expect(meterStripEl.props.getMetrics()?.inputRmsDb).toBeCloseTo(-18, 2);

    // Render JamMeterStrip directly and verify compositor scaleX styles (and no width inline styles)
    resetHookRuntime();
    const stripTree = renderComponent(JamMeterStrip, meterStripEl.props);
    const fillDivs = collectElements(
      stripTree,
      (el) =>
        el.type === 'div' &&
        typeof el.props.className === 'string' &&
        (el.props.className.includes('meterFillInput') || el.props.className.includes('meterFillOutput')),
    );
    expect(fillDivs).toHaveLength(2);
    for (const fill of fillDivs) {
      const style = fill.props.style as Record<string, string>;
      expect(style.transform).toMatch(/^scaleX\([0-9.]+\)$/);
      expect(style.width).toBeUndefined();
    }

    unsub();
  });
});
