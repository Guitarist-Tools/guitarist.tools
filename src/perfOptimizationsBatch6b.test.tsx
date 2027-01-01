import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cursor } from './audio/studyPlayer';
import type { Study } from './domain/studies';
import type { Workout } from './domain/types';
import { attachProportionalStage } from './landing/landingMockShell';
import { createInitialPracticeData } from './state/storage';
import { makeMetronome, newStudy } from './domain/studies';
import { DEFAULT_GUITAR_TUNING_CONFIG } from './domain/tuning';
import type { TabBar } from './domain/tabModel';
import type { RecordingTake } from './recordings/mobileRecordingTypes';
import workoutSnapshotsSource from './domain/workoutSnapshots.ts?raw';
import tabBuilderEditorSource from './components/tabBuilder/TabBuilderEditor.tsx?raw';
import tabPlayerSource from './components/tabs/TabPlayer.tsx?raw';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

type HookSlotTrace = {
  value: unknown;
  attempts: number;
  commits: number;
};

const hookRuntime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
  idCounter: 0,
  stateTraces: new Map<number, HookSlotTrace>(),
  contextOverrides: new Map<unknown, () => unknown>(),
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
  hookRuntime.idCounter = 0;
  hookRuntime.stateTraces.clear();
}

function renderComponent<P>(
  Component: (props: P) => ReactNode,
  props: P,
  onAfterTree?: (tree: ReactNode) => void,
): ReactNode {
  hookRuntime.index = 0;
  hookRuntime.effectIndex = 0;
  const tree = Component(props);
  onAfterTree?.(tree);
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
  const children = el.props?.children;
  if (children !== undefined) {
    return findElement(children as ReactNode, predicate);
  }
  return null;
}

function getElementText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getElementText).join('');
  if (typeof node === 'object') {
    const el = node as ReactElement<Record<string, unknown>>;
    return getElementText(el.props?.children as ReactNode);
  }
  return '';
}

function assignJsxRef(refVal: unknown, target: unknown): void {
  if (typeof refVal === 'function') {
    (refVal as (n: unknown) => void)(target);
  } else if (refVal && typeof refVal === 'object' && 'current' in refVal) {
    (refVal as { current: unknown }).current = target;
  }
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const readContext = (ctx: { _currentValue?: unknown }) => {
    const override = hookRuntime.contextOverrides.get(ctx);
    return override ? override() : ctx._currentValue;
  };
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    startTransition: (fn: () => void) => fn(),
    useSyncExternalStore: <T,>(_sub: unknown, getSnapshot: () => T) => getSnapshot(),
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
        const initialVal = typeof init === 'function' ? (init as () => T)() : init;
        hookRuntime.slots[idx] = initialVal;
        hookRuntime.stateTraces.set(idx, { value: initialVal, attempts: 0, commits: 0 });
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookRuntime.slots[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        const trace = hookRuntime.stateTraces.get(idx)!;
        trace.attempts += 1;
        if (!Object.is(prev, resolved)) {
          hookRuntime.slots[idx] = resolved;
          trace.value = resolved;
          trace.commits += 1;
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
    useLayoutEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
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
    useId: () => `:b6b-${hookRuntime.idCounter++}:`,
    useContext: readContext,
    useImperativeHandle: <T,>(ref: { current: T } | undefined, init: () => T) => {
      if (ref) ref.current = init();
    },
    useEffectEvent: <T,>(fn: T) => fn,
    use: (usable: unknown) => {
      if (usable && typeof usable === 'object' && '_currentValue' in usable) {
        return readContext(usable as { _currentValue?: unknown });
      }
      throw new Error('Unsupported use() target in unit harness');
    },
  };
});

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom');
  return {
    ...actual,
    flushSync: (fn: () => void) => fn(),
  };
});

let mockPitchState = {
  isConnecting: false,
  isListening: true,
  midiNote: null as number | null,
  noteName: null as string | null,
  frequency: 0,
  cents: 0,
  inputLevel: 0,
  driverLabel: null as string | null,
  inputLatencyMs: 20,
  error: null as string | null,
  devices: [],
  selectedDeviceId: '',
  channelMode: 'auto',
  channelOptions: [],
  canMonitor: false,
  monitorEnabled: false,
  monitorGain: 1,
  selectDevice: vi.fn(),
  setChannelMode: vi.fn(),
  setMonitorEnabled: vi.fn(),
  setMonitorGain: vi.fn(),
  retry: vi.fn(),
};

vi.mock('./state/useLivePitch', () => ({
  primeLivePitchAudioContext: vi.fn(),
  useLivePitch: vi.fn(() => mockPitchState),
}));

vi.mock('./audio/nativeRhythmBridge', () => ({
  isTauriRuntime: () => false,
  subscribeNativeAudioPrefs: vi.fn(() => () => undefined),
  clampMonitorGain: (g: number) => g,
}));

vi.mock('./audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => ({ inputShortLabel: 'Mic', isMobileNativeApp: false }),
}));

vi.mock('./audio/bassSynth', () => ({
  playTunerReferenceTone: vi.fn(),
}));

const playStudyMock = vi.fn();
vi.mock('./audio/studyPlayer', () => ({
  playStudy: (...args: unknown[]) => playStudyMock(...args),
}));

const scheduleCycleMock = vi.fn();
vi.mock('./audio/callResponseSynth', () => ({
  scheduleCallResponseCycle: (...args: unknown[]) => scheduleCycleMock(...args),
  triggerCallGuitarChug: vi.fn(),
}));

let mockAudioNowSec = 0;
vi.mock('./audio/audioContext', () => ({
  getSharedAudioContext: () => ({
    state: 'running',
    get currentTime() {
      return mockAudioNowSec;
    },
    outputLatency: 0.1,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('./hooks/useHarmonicAnalysis', () => ({
  useHarmonicAnalysis: () => ({
    summary: undefined,
    read: () => undefined,
    reset: vi.fn(),
    chord: vi.fn(),
    stop: vi.fn(),
    error: null,
    isListening: false,
  }),
}));

vi.mock('./sync/pairingQr', () => ({
  decodeQrFromCanvas: vi.fn().mockResolvedValue(null),
  parsePairingQrPayload: vi.fn(() => null),
}));

vi.mock('./state/studyLibraryDb', () => ({
  loadWebStudies: vi.fn().mockResolvedValue([]),
  saveWebStudies: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./hooks/useIsPhone', () => ({
  useIsPhone: () => false,
  useIsPhoneLandscape: () => false,
}));

vi.mock('./i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: string) => key,
  }),
}));

vi.mock('./hooks/useRadioGroupKeyboard', () => ({
  useRadioGroupKeyboard: () => undefined,
}));

const trimRecordingMock = vi.fn();
vi.mock('./recordings/mobileRecordingApi', () => ({
  deleteMobileRecording: vi.fn(),
  exportMobileRecording: vi.fn(),
  shareMobileRecording: vi.fn(),
  subscribeRecordingSyncProgress: vi.fn().mockResolvedValue(() => undefined),
  syncMobileRecordingToComputer: vi.fn(),
  trimMobileRecording: (...args: unknown[]) => trimRecordingMock(...args),
  updateMobileRecording: vi.fn().mockResolvedValue({}),
}));

vi.mock('./components/ui/AppToast', () => ({
  showAppToast: vi.fn(),
}));

import { ChromaticTuner } from './components/tuner/ChromaticTuner';
import { QrPairScannerSheet } from './components/settings/QrPairScannerSheet';
import { CallResponseDrill } from './components/rhythm/CallResponseDrill';
import { StudyPlayer } from './components/studies/StudyPlayer';
import { TakeWaveformCropper } from './components/recordings/TakeWaveformCropper';
import { MobileTakesSheet } from './components/recordings/MobileTakesSheet';
import { BendCurveCard } from './components/bending/BendCurveCard';
import { TabBuilderCanvas } from './components/tabBuilder/TabBuilderCanvas';
import { TabBuilderMeasure } from './components/tabBuilder/TabBuilderMeasure';
import type { BendCurveSnapshot } from './domain/bendCurve';
import { getBendIntervalSpec, type BendPrompt } from './domain/bending';
import { refreshLinkedWorkouts } from './domain/workoutSnapshots';
import { usePracticeActivityTracker } from './hooks/usePracticeActivityTracker';
import {
  PracticeActionsContext,
  PracticeContext,
  PracticeInstrumentContext,
  type PracticeContextValue,
} from './state/practiceContext';
import { PracticeProvider, usePracticeActions } from './state/store';

describe('Batch 6b Frontend Performance Regression Tests', () => {
  let docHidden = false;
  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let nextRafId = 1;
  let docListeners = new Map<string, Set<(ev?: unknown) => void>>();
  let winListeners = new Map<string, Set<(ev?: unknown) => void>>();
  let storageMap = new Map<string, string>();
  let storageSetItemSpy: ReturnType<typeof vi.fn>;
  let idleSpy: ReturnType<typeof vi.fn>;
  let cancelIdleSpy: ReturnType<typeof vi.fn>;
  let queuedIdleCallbacks: Array<{ id: number; cb: IdleRequestCallback }> = [];
  let nextIdleId = 1;
  let activeIntervals: Array<{ id: number; fn: () => void }> = [];

  beforeEach(() => {
    vi.useFakeTimers();
    resetHookRuntime();
    docHidden = false;
    rafQueue = [];
    nextRafId = 1;
    mockAudioNowSec = 0;
    docListeners = new Map();
    winListeners = new Map();
    storageMap = new Map();
    queuedIdleCallbacks = [];
    nextIdleId = 1;
    activeIntervals = [];

    storageSetItemSpy = vi.fn((k: string, v: string) => {
      storageMap.set(k, v);
    });
    idleSpy = vi.fn((cb: IdleRequestCallback) => {
      const id = nextIdleId++;
      queuedIdleCallbacks.push({ id, cb });
      return id;
    });
    cancelIdleSpy = vi.fn((id: number) => {
      queuedIdleCallbacks = queuedIdleCallbacks.filter((item) => item.id !== id);
    });

    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: storageSetItemSpy,
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
    });

    vi.stubGlobal('window', {
      localStorage: globalThis.localStorage,
      innerWidth: 1280,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: vi.fn((fn: () => void) => {
        const id = activeIntervals.length + 1;
        activeIntervals.push({ id, fn });
        return id;
      }),
      clearInterval: vi.fn((id: number) => {
        activeIntervals = activeIntervals.filter((it) => it.id !== id);
      }),
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafQueue.push({ id, cb });
        return id;
      }),
      cancelAnimationFrame: vi.fn((id: number) => {
        rafQueue = rafQueue.filter((item) => item.id !== id);
      }),
      requestIdleCallback: idleSpy,
      cancelIdleCallback: cancelIdleSpy,
      addEventListener: vi.fn((ev: string, fn: (ev?: unknown) => void) => {
        let set = winListeners.get(ev);
        if (!set) {
          set = new Set();
          winListeners.set(ev, set);
        }
        set.add(fn);
      }),
      removeEventListener: vi.fn((ev: string, fn: (ev?: unknown) => void) => {
        winListeners.get(ev)?.delete(fn);
      }),
      dispatchEvent: (ev: { type: string }) => {
        winListeners.get(ev.type)?.forEach((fn) => fn(ev));
        return true;
      },
    });

    vi.stubGlobal('document', {
      get hidden() {
        return docHidden;
      },
      addEventListener: vi.fn((ev: string, fn: (ev?: unknown) => void) => {
        let set = docListeners.get(ev);
        if (!set) {
          set = new Set();
          docListeners.set(ev, set);
        }
        set.add(fn);
      }),
      removeEventListener: vi.fn((ev: string, fn: (ev?: unknown) => void) => {
        docListeners.get(ev)?.delete(fn);
      }),
    });

    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });

    const baseData = createInitialPracticeData();
    const fakeCtx: PracticeContextValue = {
      data: baseData,
      desktopReady: true,
      updateExercisePrefs: vi.fn(),
      setWorkspaceInstrument: vi.fn(),
      setPracticeProfile: vi.fn(),
      setMetronomeSound: vi.fn(),
      setMetronomeSubdivision: vi.fn(),
      rememberExerciseSubdivision: vi.fn(),
      setGuitarTuning: vi.fn(),
      setSavedTunings: vi.fn(),
      setFretCountOverride: vi.fn(),
      setHandSpan: vi.fn(),
      setCountInEnabled: vi.fn(),
      updateTrackStudioPrefs: vi.fn(),
      saveTrackMixPreset: vi.fn(),
      saveSongPracticeMap: vi.fn(),
      clearTrackMixPresets: vi.fn(),
      setStageBlockOverride: vi.fn(),
      rememberExerciseBpm: vi.fn(),
      logBpm: vi.fn(),
      recordSession: vi.fn(),
      upsertPracticeActivity: vi.fn(),
      deletePracticeActivity: vi.fn(),
      discardPracticeActivities: vi.fn(),
      updateSongProgress: vi.fn(),
      upsertPracticeRoadmap: vi.fn(),
      deletePracticeRoadmap: vi.fn(),
      setActiveRoadmap: vi.fn(),
      upsertSongSectionPlan: vi.fn(),
      deleteSongSectionPlan: vi.fn(),
      upsertCustomWorkout: vi.fn(),
      deleteCustomWorkout: vi.fn(),
      toggleRoutinePin: vi.fn(),
      setActiveTodayWorkout: vi.fn(),
      applyVoiceRoutine: vi.fn(),
      upsertTabSong: vi.fn(),
      deleteTabSong: vi.fn(),
      setTabPractice: vi.fn(),
      organize: vi.fn(),
      saveStudies: vi.fn(),
      saveExerciseDefinition: vi.fn(),
      setExerciseNote: vi.fn(),
      removeExerciseDefinition: vi.fn(),
      setExerciseHidden: vi.fn(),
      saveChordSequence: vi.fn(),
      deleteChordSequence: vi.fn(),
      setPedalboard: vi.fn(),
      selectRigPreset: vi.fn(),
      setGlobalRigEnabled: vi.fn(),
      setGlobalRigBypassed: vi.fn(),
      saveRigPreset: vi.fn(),
      deleteRigPreset: vi.fn(),
      setLanguage: vi.fn(),
      setCheckForUpdates: vi.fn(),
      setLeftHandedMode: vi.fn(),
      setExperimentalAiJam: vi.fn(),
      setExperimentalAiJamModel: vi.fn(),
      replaceAllData: vi.fn(),
      resetStatisticsOnly: vi.fn(),
      resetAllData: vi.fn(),
      reloadFromDesktopStorage: vi.fn(),
      setActiveStage: vi.fn(),
      graduateStage: vi.fn(),
      setActiveSong: vi.fn(),
      setRoutineLength: vi.fn(),
      persistPracticeChange: vi.fn(),
    };
    hookRuntime.contextOverrides.set(PracticeContext, () => fakeCtx);
    hookRuntime.contextOverrides.set(PracticeActionsContext, () => fakeCtx);
    hookRuntime.contextOverrides.set(PracticeInstrumentContext, () => 'guitar');

    mockPitchState = {
      ...mockPitchState,
      isConnecting: false,
      isListening: true,
      midiNote: null,
      frequency: 0,
      cents: 0,
    };
  });

  afterEach(() => {
    resetHookRuntime();
    hookRuntime.contextOverrides.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('AUD-PERF-005: ChromaticTuner parks RAF loop at settled idle, respects document.hidden, and wakes on pitch arrival', () => {
    docHidden = true;
    renderComponent(ChromaticTuner, {});
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    // Unmount and mount visible in settled idle state -> executes 0 continuous loop frames
    resetHookRuntime();
    docHidden = false;
    renderComponent(ChromaticTuner, {});
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    // Pitch arrives -> wakes smoothing RAF loop
    mockPitchState = {
      ...mockPitchState,
      midiNote: 69,
      frequency: 440,
      cents: 12,
    };
    renderComponent(ChromaticTuner, {});
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    // Run 1 tick while pitch is active -> continues scheduling next smoothing frame
    const activeTick = rafQueue.shift()!.cb;
    activeTick(16);
    expect(rafQueue).toHaveLength(1);

    // Hiding tab cancels pending RAF
    docHidden = true;
    docListeners.get('visibilitychange')?.forEach((fn) => fn());
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect(rafQueue).toHaveLength(0);

    // Unhiding tab wakes RAF again while signal is held/present
    docHidden = false;
    docListeners.get('visibilitychange')?.forEach((fn) => fn());
    expect(rafQueue).toHaveLength(1);
  });

  it('AUD-PERF-014: QrPairScannerSheet only assigns canvas.width/height when video frame dimensions change', async () => {
    let canvasW = 0;
    let canvasH = 0;
    const widthSetSpy = vi.fn((v: number) => {
      canvasW = v;
    });
    const heightSetSpy = vi.fn((v: number) => {
      canvasH = v;
    });
    const fakeCanvas = {
      getContext: vi.fn(() => ({ drawImage: vi.fn() })),
    } as unknown as HTMLCanvasElement;
    Object.defineProperty(fakeCanvas, 'width', {
      get: () => canvasW,
      set: widthSetSpy,
    });
    Object.defineProperty(fakeCanvas, 'height', {
      get: () => canvasH,
      set: heightSetSpy,
    });

    const fakeVideo = {
      readyState: 4,
      videoWidth: 1280,
      videoHeight: 720,
      srcObject: null as unknown,
      play: vi.fn().mockResolvedValue(undefined),
    };

    const fakeTrack = { stop: vi.fn() };
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [fakeTrack],
        }),
      },
    });

    renderComponent(QrPairScannerSheet, {
      open: true,
      onScanned: vi.fn(),
      onClose: vi.fn(),
    });

    // Populate canvasRef (slot index 1) and videoRef (slot index 0) created inside QrPairScannerSheet
    const videoRef = hookRuntime.slots.find(
      (s) => s && typeof s === 'object' && 'current' in (s as object),
    ) as { current: unknown } | undefined;
    const refSlots = hookRuntime.slots.filter(
      (s) => s && typeof s === 'object' && 'current' in (s as object),
    ) as Array<{ current: unknown }>;
    expect(videoRef).toBeDefined();
    refSlots[0]!.current = fakeVideo;
    refSlots[1]!.current = fakeCanvas;

    await vi.waitFor(() => {
      expect(activeIntervals).toHaveLength(1);
    });

    // Tick 5 frames at constant 1280x720 -> canvas dims set ONLY on frame 1 (640x360)
    for (let i = 0; i < 5; i += 1) {
      activeIntervals[0]!.fn();
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(canvasW).toBe(640);
    expect(canvasH).toBe(360);
    expect(widthSetSpy).toHaveBeenCalledTimes(1);
    expect(heightSetSpy).toHaveBeenCalledTimes(1);

    // Resolution changes to 640x480 -> updates once, then remains stable on subsequent tick
    fakeVideo.videoWidth = 640;
    fakeVideo.videoHeight = 480;
    activeIntervals[0]!.fn();
    await Promise.resolve();
    await Promise.resolve();
    activeIntervals[0]!.fn();
    await Promise.resolve();
    await Promise.resolve();

    expect(canvasW).toBe(640);
    expect(canvasH).toBe(480);
    expect(widthSetSpy).toHaveBeenCalledTimes(1); // 640 === 640 unchanged!
    expect(heightSetSpy).toHaveBeenCalledTimes(2); // 360 -> 480 changed once!
  });

  it('AUD-PERF-011: PracticeProvider keeps PracticeActionsContext reference stable across state updates and flushes synchronously on pagehide', async () => {
    hookRuntime.contextOverrides.clear();
    renderComponent(PracticeProvider, { children: null });
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }

    const tree1 = renderComponent(PracticeProvider, { children: null });
    const actionsEl1 = findElement(tree1, (el) => el.type === PracticeActionsContext.Provider)!;
    const ctxEl1 = findElement(tree1, (el) => el.type === PracticeContext.Provider)!;
    const actionsBefore = actionsEl1.props.value as ReturnType<typeof usePracticeActions>;
    const ctxBefore = ctxEl1.props.value as PracticeContextValue;
    expect(ctxBefore.desktopReady).toBe(true);

    // Mutate activity state via action -> re-render PracticeProvider
    actionsBefore.upsertPracticeActivity({
      id: 'act-1',
      source: 'exercise',
      category: 'rhythm',
      itemId: 'gallop-sync',
      title: 'Gallop Sync',
      startedAtIso: '2026-12-12T00:00:00.000Z',
      endedAtIso: '2026-12-12T00:00:45.000Z',
      durationSec: 45,
      metrics: { bpm: 120 },
    });
    const tree2 = renderComponent(PracticeProvider, { children: null });
    const actionsEl2 = findElement(tree2, (el) => el.type === PracticeActionsContext.Provider)!;
    const ctxEl2 = findElement(tree2, (el) => el.type === PracticeContext.Provider)!;
    const actionsAfter = actionsEl2.props.value as ReturnType<typeof usePracticeActions>;
    const ctxAfter = ctxEl2.props.value as PracticeContextValue;

    expect(ctxAfter.data.practiceActivities).toHaveLength(1);
    expect(ctxAfter).not.toBe(ctxBefore);
    // Strict referential identity guarantees action-only consumers do not re-render!
    expect(Object.is(actionsAfter, actionsBefore)).toBe(true);

    // Action-only hooks (usePracticeActions + usePracticeActivityTracker) never read PracticeContext
    resetHookRuntime();
    hookRuntime.contextOverrides.set(PracticeActionsContext, () => actionsAfter);
    hookRuntime.contextOverrides.set(PracticeInstrumentContext, () => 'guitar');
    hookRuntime.contextOverrides.set(PracticeContext, () => {
      throw new Error('Must not subscribe to PracticeContext');
    });
    let actionsFromHook: unknown;
    renderComponent(
      () => {
        actionsFromHook = usePracticeActions();
        return null;
      },
      {},
    );
    expect(actionsFromHook).toBe(actionsAfter);
    expect(() =>
      renderComponent(
        () => {
          usePracticeActivityTracker({
            isActive: false,
            spec: null,
            getMetrics: () => ({}),
          });
          return null;
        },
        {},
      ),
    ).not.toThrow();

    // Non-critical autosave debounces 250ms -> requestIdleCallback, then pagehide flushes synchronously!
    resetHookRuntime();
    hookRuntime.contextOverrides.clear();
    renderComponent(PracticeProvider, { children: null });
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
    const treeReady = renderComponent(PracticeProvider, { children: null });
    const actionsReady = findElement(
      treeReady,
      (el) => el.type === PracticeActionsContext.Provider,
    )!.props.value as ReturnType<typeof usePracticeActions>;

    storageSetItemSpy.mockClear();
    idleSpy.mockClear();
    cancelIdleSpy.mockClear();

    actionsReady.rememberExerciseBpm('gallop-sync', 142);
    renderComponent(PracticeProvider, { children: null });

    expect(storageSetItemSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(idleSpy).toHaveBeenCalledTimes(1);
    expect(storageSetItemSpy).not.toHaveBeenCalled();

    // pagehide fires before browser idle callback executes -> cancels idle + flushes immediately
    window.dispatchEvent(new Event('pagehide'));
    expect(cancelIdleSpy).toHaveBeenCalledTimes(1);
    expect(storageSetItemSpy).toHaveBeenCalledWith(
      'guitarist_tools_v2_data',
      expect.stringContaining('142'),
    );
  });

  it('AUD-PERF-010: CallResponseDrill skips duplicate beat/slot updates across high-frequency RAF ticks', () => {
    scheduleCycleMock.mockReturnValue({
      countInStartAudio: 0,
      callStartAudio: 2.0,
      responseStartAudio: 4.0,
      responseEndAudio: 6.0,
      sixteenthSec: 0.125, // quarter beatSec = 0.5s
      pulses: [],
      setClick: vi.fn(),
      cancel: vi.fn(),
    });

    const tree = renderComponent(CallResponseDrill, {});
    const startBtn = findElement(
      tree,
      (el) => typeof el.props?.onClick === 'function' && String(el.props.children).includes('callResp.start'),
    );
    expect(startBtn).not.toBeNull();

    // Snap state trace counts before starting
    const snapCommits = () =>
      Array.from(hookRuntime.stateTraces.values()).reduce((sum, t) => sum + t.commits, 0);
    const snapAttempts = () =>
      Array.from(hookRuntime.stateTraces.values()).reduce((sum, t) => sum + t.attempts, 0);

    (startBtn!.props.onClick as (event: { detail: number }) => void)({ detail: 0 });
    renderComponent(CallResponseDrill, {});

    // Run 6 RAF frames all within beat 1 (t = 0.05..0.30, beatSec = 0.50)
    const beforeBeatCommits = snapCommits();
    const beforeBeatAttempts = snapAttempts();
    for (let i = 0; i < 6; i += 1) {
      mockAudioNowSec = 0.05 + i * 0.05;
      const tick = rafQueue.shift()!.cb;
      tick(i * 16);
    }
    // Phase ('count-in') + beat (1) each commit ONLY ONCE, and guard skips duplicate calls before setState!
    expect(snapCommits() - beforeBeatCommits).toBe(2);
    expect(snapAttempts() - beforeBeatAttempts).toBe(2);

    // The render head crosses beat two 100 ms before it reaches the device.
    const beforeBeat2Commits = snapCommits();
    mockAudioNowSec = 0.55;
    rafQueue.shift()!.cb(100);
    expect(snapCommits() - beforeBeat2Commits).toBe(0);
    for (let i = 0; i < 4; i += 1) {
      mockAudioNowSec = 0.65 + i * 0.05;
      const tick = rafQueue.shift()!.cb;
      tick(116 + i * 16);
    }
    expect(snapCommits() - beforeBeat2Commits).toBe(1);

    // Advance into call phase slot 3 and run 5 ticks inside slot 3 -> commits only phase, beat=0, slot=3 once
    const beforeCallCommits = snapCommits();
    for (let i = 0; i < 5; i += 1) {
      mockAudioNowSec = 2.1 + 3 * 0.125 + i * 0.01;
      const tick = rafQueue.shift()!.cb;
      tick(200 + i * 16);
    }
    expect(snapCommits() - beforeCallCommits).toBe(3);
  });

  it('AUD-PERF-006: StudyPlayer skips redundant cursor state commits when frame coordinates are unchanged', () => {
    let emittedFrameCb: ((frame: Cursor) => void) | null = null;
    playStudyMock.mockImplementation(
      (_study: Study, _range: unknown, _data: unknown, onFrame: (frame: Cursor) => void) => {
        emittedFrameCb = onFrame;
        return { pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), setMix: vi.fn() };
      },
    );

    const study: Study = {
      ...newStudy('guitar'),
      metronome: makeMetronome('guitar', 'Click', 'synth'),
      id: 'study-perf-1',
      title: 'Test Study',
      views: ['grid'],
    };

    // This harness renders one component at a time. Nonempty studies mount a keyed transport.
    const player = renderComponent(StudyPlayer, { study }) as ReactElement<{ study: Study }>;
    const tree = renderComponent(player.type as typeof StudyPlayer, player.props);
    const toolbar = findElement(
      tree,
      (el) => typeof el.props?.onPlayPause === 'function',
    );
    expect(toolbar).not.toBeNull();

    (toolbar!.props.onPlayPause as () => void)();
    expect(emittedFrameCb).not.toBeNull();

    const totalCommits = () =>
      Array.from(hookRuntime.stateTraces.values()).reduce((sum, t) => sum + t.commits, 0);

    const sharedNotes = [64];
    const sharedTimeline = {
      bars: [{ index: 0, meter: { beats: 4, unit: 4, groups: [2, 2] } }],
      frames: [],
      chords: [],
      scale: { collection: { pitchClasses: [0], noteNameByPc: new Map() }, settings: {} },
      response: false,
    } as unknown as Cursor['timeline'];

    const baseline = totalCommits();
    const frameA: Cursor = {
      timeline: sharedTimeline,
      pass: 0,
      bar: 0,
      step: 0,
      pulse: 0,
      beat: 0,
      chord: 0,
      notes: sharedNotes,
    };

    // Emit initial frame + 10 cloned identical frames -> commits ONLY ONCE!
    emittedFrameCb!(frameA);
    for (let i = 0; i < 10; i += 1) {
      emittedFrameCb!({ ...frameA });
    }
    expect(totalCommits() - baseline).toBe(1);

    // Advancing step triggers 1 commit
    emittedFrameCb!({ ...frameA, step: 1 });
    expect(totalCommits() - baseline).toBe(2);

    // A subdivision advances the pulse display even when the underlying step stays put.
    emittedFrameCb!({ ...frameA, step: 1, metronomeTick: 6 });
    emittedFrameCb!({ ...frameA, step: 1, metronomeTick: 6 });
    expect(totalCommits() - baseline).toBe(3);
  });

  it('AUD-PERF-010: TakeWaveformCropper subscribePlayhead drives DOM playhead styles imperatively without re-rendering', () => {
    let listener: ((sec: number) => void) | null = null;
    const subscribePlayhead = vi.fn((cb: (sec: number) => void) => {
      listener = cb;
      return () => {
        listener = null;
      };
    });

    const barClasses = Array.from({ length: 4 }, () => new Set<string>());
    const fakeBarsRow = {
      children: barClasses.map((set) => ({
        classList: {
          toggle: (cls: string, force: boolean) => {
            if (force) set.add(cls);
            else set.delete(cls);
          },
        },
      })),
    };
    const fakePlayhead = { style: { left: '0%' } };

    renderComponent(TakeWaveformCropper, {
      peaks: [0.2, 0.5, 0.8, 0.4],
      durationSec: 10,
      playheadSec: 0,
      isPlaying: true,
      subscribePlayhead,
      trimStart: 1,
      trimEnd: 8,
      markers: [],
      onSeek: vi.fn(),
      onTrimChange: vi.fn(),
    });

    const refSlots = hookRuntime.slots.filter(
      (s) => s && typeof s === 'object' && 'current' in (s as object),
    ) as Array<{ current: unknown }>;
    // trackRef(0), barsRowRef(1), playheadRef(2)
    refSlots[1]!.current = fakeBarsRow;
    refSlots[2]!.current = fakePlayhead;

    expect(listener).not.toBeNull();
    const beforeCommits = Array.from(hookRuntime.stateTraces.values()).reduce(
      (sum, t) => sum + t.commits,
      0,
    );

    listener!(5.0);
    expect(fakePlayhead.style.left).toBe('50.000%');
    // Zero React state updates triggered on high-frequency playhead advance!
    const afterCommits = Array.from(hookRuntime.stateTraces.values()).reduce(
      (sum, t) => sum + t.commits,
      0,
    );
    expect(afterCommits).toBe(beforeCommits);
  });

  it('AUD-PERF-007: workoutSnapshots drops static locales/en import and retains exact default English exercise labels', () => {
    expect(workoutSnapshotsSource).not.toMatch(/import\s+(?!type\b)[^;]*locales\/en/);

    const data = createInitialPracticeData();
    const linkedWorkouts: Workout[] = [
      {
        id: 'w-linked',
        name: 'Linked Routine',
        description: 'Test',
        updatedAt: '2026-12-12T00:00:00.000Z',
        blocks: [
          {
            id: 'b-1',
            title: 'Stale',
            subtitle: '',
            category: 'gallop',
            mode: 'timer',
            cues: [],
            durationMin: 5,
            defaultBpm: 120,
            subdivision: 1,
            beatsPerBar: 4,
            exerciseId: 'gallop-sync',
            libraryExerciseId: 'gallop-sync',
            widget: { type: 'gallop' as const, patternId: 'gallop' as const, bpm: 120 },
          },
          {
            id: 'b-2',
            title: 'Stale',
            subtitle: '',
            category: 'bends',
            mode: 'timer',
            cues: [],
            durationMin: 5,
            defaultBpm: 100,
            subdivision: 1,
            beatsPerBar: 4,
            exerciseId: 'bending',
            libraryExerciseId: 'bending',
            widget: { type: 'timer' as const },
          },
          {
            id: 'b-3',
            title: 'Stale',
            subtitle: '',
            category: 'scale-caged',
            mode: 'timer',
            cues: [],
            durationMin: 5,
            defaultBpm: 100,
            subdivision: 1,
            beatsPerBar: 4,
            exerciseId: 'bass-patterns',
            libraryExerciseId: 'bass-patterns',
            widget: { type: 'timer' as const },
          },
        ],
      },
    ];
    const refreshed = refreshLinkedWorkouts(linkedWorkouts, data.exerciseLibrary, 'en');
    const titles = new Set(refreshed.flatMap((w) => w.blocks.map((b) => b.title)));
    expect(titles.has('Gallop & Rhythm Sync')).toBe(true);
    expect(titles.has('Bend Intonation')).toBe(true);
    expect(titles.has('Bass Patterns')).toBe(true);

    const translated = refreshLinkedWorkouts(
      linkedWorkouts,
      data.exerciseLibrary,
      'en',
      (key) => `LOC:${key}`,
    );
    const translatedTitles = new Set(
      translated.flatMap((w) => w.blocks.map((b) => b.title)),
    );
    expect(translatedTitles.has('LOC:exercises.tab.gallopSync')).toBe(true);
    expect(translatedTitles.has('LOC:exercises.tab.bassPatterns')).toBe(true);
  });

  it('AUD-PERF-012: attachProportionalStage batches all DOM layout reads before style/attribute writes', () => {
    const ops: string[] = [];
    let currentWidth = '';
    let currentTransform = '';
    let currentHeight = '';
    let currentScaled = '';
    const listeners = new Map<string, Set<() => void>>();

    class FakeResizeObserver {
      public observe = vi.fn();
      public disconnect = vi.fn();
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);

    const fakeViewport = {
      style: {
        setProperty: vi.fn((k: string) => ops.push(`write:minH:${k}`)),
        removeProperty: vi.fn((k: string) => ops.push(`write:rmMinH:${k}`)),
      },
    };
    const host = {
      dataset: {} as Record<string, string>,
      get clientWidth() {
        ops.push('read:clientWidth');
        return 600;
      },
      closest: vi.fn(() => fakeViewport),
      style: {},
      addEventListener: vi.fn((ev: string, fn: () => void) => {
        let s = listeners.get(ev);
        if (!s) {
          s = new Set();
          listeners.set(ev, s);
        }
        s.add(fn);
      }),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(host.style, 'height', {
      get: () => currentHeight,
      set: (v: string) => {
        ops.push('write:hostHeight');
        currentHeight = v;
      },
    });
    Object.defineProperty(host.dataset, 'scaled', {
      get: () => currentScaled,
      set: (v: string) => {
        ops.push('write:datasetScaled');
        currentScaled = v;
      },
    });
    host.dataset.heroMock = 'songs';

    const stage = {
      get offsetHeight() {
        ops.push('read:offsetHeight');
        return 700;
      },
      style: {},
    };
    Object.defineProperty(stage.style, 'width', {
      get: () => currentWidth,
      set: (v: string) => {
        ops.push('write:stageWidth');
        currentWidth = v;
      },
    });
    Object.defineProperty(stage.style, 'transform', {
      get: () => currentTransform,
      set: (v: string) => {
        ops.push('write:stageTransform');
        currentTransform = v;
      },
    });

    const cleanup = attachProportionalStage(
      host as unknown as HTMLElement,
      stage as unknown as HTMLElement,
      1140,
    );

    const firstWriteIdx = ops.findIndex((op) => op.startsWith('write:'));
    const lastReadIdx = ops.reduce((acc, op, i) => (op.startsWith('read:') ? i : acc), -1);
    expect(firstWriteIdx).toBeGreaterThan(-1);
    expect(lastReadIdx).toBeLessThan(firstWriteIdx);
    cleanup();
  });

  it('AUD-PERF-010 (review): MobileTakesSheet async onPause never clobbers Apply Trim (0), track switch (trimStart), or trim-stop (trimEnd)', async () => {
    const baseTake: RecordingTake = {
      id: 'take-1',
      title: 'Riff Idea',
      createdAtIso: '2026-12-12T00:00:00.000Z',
      source: 'rig_jam',
      captureMode: 'rig_di',
      songId: null,
      songTitle: null,
      songArtist: null,
      songStartSec: null,
      playbackRate: null,
      rigName: 'Modern Metal',
      bpm: 120,
      durationSec: 10,
      sampleRate: 48_000,
      totalBytes: 960_000,
      starred: false,
      hasWet: true,
      hasDryDi: true,
      hasMix: true,
      wetPeaks: [0.2, 0.5, 0.8],
      mixPeaks: [0.3, 0.6, 0.9],
      markers: [],
      droppedFrames: 0,
      clipped: false,
      syncedToDesktop: false,
      syncedAtIso: null,
      sourceDeviceName: null,
    };
    trimRecordingMock.mockResolvedValue({
      ...baseTake,
      durationSec: 6,
      totalBytes: 576_000,
    });

    const tree1 = renderComponent(MobileTakesSheet, {
      open: true,
      take: baseTake,
      apiBaseUrl: 'http://127.0.0.1:4321',
      onClose: vi.fn(),
    });
    const audioEl1 = findElement(tree1, (el) => el.type === 'audio')!;
    const refSlots = hookRuntime.slots.filter(
      (s) => s && typeof s === 'object' && 'current' in (s as object),
    ) as Array<{ current: unknown }>;
    const pauseSpy = vi.fn();
    // Slot 0 = audioRef
    refSlots[0]!.current = { currentTime: 3.4, readyState: 4, pause: pauseSpy };

    const getCropper = (root: ReactNode) =>
      findElement(root, (el) => el.type === TakeWaveformCropper)!;

    // 1. Seek to 3.4s, then trim handles -> playhead is non-zero; Apply Trim resets playhead to 0
    (getCropper(tree1).props.onSeek as (s: number) => void)(3.4);
    const applyTrimBtn = findElement(
      tree1,
      (el) =>
        el.type === 'button' &&
        typeof el.props?.onClick === 'function' &&
        getElementText(el).includes('recordings.applyTrim'),
    )!;
    expect(applyTrimBtn).not.toBeNull();
    await (applyTrimBtn.props.onClick as () => Promise<void>)();
    expect(pauseSpy).toHaveBeenCalled();

    const treeAfterTrim = renderComponent(MobileTakesSheet, {
      open: true,
      take: baseTake,
      apiBaseUrl: 'http://127.0.0.1:4321',
      onClose: vi.fn(),
    });
    expect(getCropper(treeAfterTrim).props.playheadSec).toBe(0);

    // Async DOM pause fires slightly later carrying pre-reload currentTime (3.4s) -> must NOT clobber 0!
    (audioEl1.props.onPause as (e: { currentTarget: { currentTime: number } }) => void)({
      currentTarget: { currentTime: 3.4 },
    });
    const treeAfterAsyncPause = renderComponent(MobileTakesSheet, {
      open: true,
      take: baseTake,
      apiBaseUrl: 'http://127.0.0.1:4321',
      onClose: vi.fn(),
    });
    expect(getCropper(treeAfterAsyncPause).props.playheadSec).toBe(0);

    // 2. Adjust trimStart to 1.5s, switch track -> playhead publishes 1.5s; async pause @ 4.2s must NOT overwrite 1.5s
    (getCropper(treeAfterAsyncPause).props.onTrimChange as (s: number, e: number) => void)(1.5, 8);
    const treeTrimmed = renderComponent(MobileTakesSheet, {
      open: true,
      take: baseTake,
      apiBaseUrl: 'http://127.0.0.1:4321',
      onClose: vi.fn(),
    });
    const dryTabBtn = findElement(
      treeTrimmed,
      (el) => el.props?.role === 'tab' && el.props.children === 'recordings.track.dryDi',
    )!;
    (dryTabBtn.props.onClick as () => void)();
    const treeSwitched = renderComponent(MobileTakesSheet, {
      open: true,
      take: baseTake,
      apiBaseUrl: 'http://127.0.0.1:4321',
      onClose: vi.fn(),
    });
    expect(getCropper(treeSwitched).props.playheadSec).toBe(1.5);
    (audioEl1.props.onPause as (e: { currentTarget: { currentTime: number } }) => void)({
      currentTarget: { currentTime: 4.2 },
    });
    const treeAfterTrackPause = renderComponent(MobileTakesSheet, {
      open: true,
      take: baseTake,
      apiBaseUrl: 'http://127.0.0.1:4321',
      onClose: vi.fn(),
    });
    expect(getCropper(treeAfterTrackPause).props.playheadSec).toBe(1.5);

    // 3. onTimeUpdate trim-stop snaps currentTarget.currentTime = trimEnd and async onPause preserves trimEnd
    const audioTarget = { currentTime: 7.98, pause: vi.fn() };
    (
      findElement(treeAfterTrackPause, (el) => el.type === 'audio')!.props.onTimeUpdate as (e: {
        currentTarget: typeof audioTarget;
      }) => void
    )({ currentTarget: audioTarget });
    expect(audioTarget.pause).toHaveBeenCalledTimes(1);
    expect(audioTarget.currentTime).toBe(8);
    const treeAfterStop = renderComponent(MobileTakesSheet, {
      open: true,
      take: baseTake,
      apiBaseUrl: 'http://127.0.0.1:4321',
      onClose: vi.fn(),
    });
    expect(getCropper(treeAfterStop).props.playheadSec).toBe(8);
  });

  it('AUD-PERF-005 (review): BendCurveCard omits JSX playhead x1/x2 during active tracking, and TabBuilderEditor/TabPlayer keep live pitch readouts enabled', () => {
    expect(tabBuilderEditorSource).not.toContain('subscribeOnly: true');
    expect(tabPlayerSource).not.toContain('subscribeOnly: true');

    const prompt: BendPrompt = {
      id: 'bend-p1',
      mode: 'regular',
      interval: getBendIntervalSpec('full'),
      bendStringIndex: 2,
      bendStringLabel: 'G',
      bendFret: 7,
      baseMidi: 62,
      baseNoteName: 'D4',
      targetMidiExact: 64,
      targetNoteName: 'E4',
      targetCents: 200,
    };

    const baseCurveSnap: BendCurveSnapshot = {
      status: 'tracking',
      progress: 0.42,
      centsAboveBase: 100,
      targetCentsNow: 100,
      errorCents: 0,
      inCorridor: true,
      accuracyPct: 95,
      rmsErrorCents: 4,
      avgSignedErrorCents: 0,
      passed: false,
      justCompleted: false,
      samples: [],
    };

    const trackingTree = renderComponent(BendCurveCard, {
      prompt,
      shapeId: 'bend-release',
      durationMs: 3000,
      toleranceCents: 20,
      snapshot: baseCurveSnap,
      subscribePlayhead: vi.fn(() => () => undefined),
      isListening: true,
      announcement: '',
      onShapeChange: vi.fn(),
      onDurationChange: vi.fn(),
      onArmOrReset: vi.fn(),
    });
    const trackingLine = findElement(
      trackingTree,
      (el) => el.type === 'line' && typeof el.props?.className === 'string' && el.props.className.includes('playheadLine'),
    );
    expect(trackingLine).not.toBeNull();
    expect(trackingLine!.props.x1).toBeUndefined();
    expect(trackingLine!.props.x2).toBeUndefined();

    // Settled state ('complete') still binds explicit x1/x2 cleanly
    const completeTree = renderComponent(BendCurveCard, {
      prompt,
      shapeId: 'bend-release',
      durationMs: 3000,
      toleranceCents: 20,
      snapshot: {
        ...baseCurveSnap,
        status: 'complete',
        progress: 1,
        passed: true,
      },
      subscribePlayhead: vi.fn(() => () => undefined),
      isListening: true,
      announcement: '',
      onShapeChange: vi.fn(),
      onDurationChange: vi.fn(),
      onArmOrReset: vi.fn(),
    });
    const completeLine = findElement(
      completeTree,
      (el) => el.type === 'line' && typeof el.props?.className === 'string' && el.props.className.includes('playheadLine'),
    );
    expect(completeLine!.props.x1).toBeTypeOf('number');
    expect(completeLine!.props.x2).toBeTypeOf('number');
  });

  it('AUD-PERF-006 (review): TabBuilderCanvas does not reset virtual window on unchanged cursor, pins offscreen jumps with scrollIntoView, and pins playhead on playback start', () => {
    const bars150: TabBar[] = Array.from({ length: 150 }, (_, barIndex) => ({
      index: barIndex,
      barNumber: barIndex + 1,
      stepsPerBar: 16,
      beats: 4,
      beatType: 4,
      columns: Array.from({ length: 16 }, (__, stepInBar) => ({
        id: `c-${barIndex}-${stepInBar}`,
        barIndex,
        stepInBar,
        notes: [],
      })),
    }));

    const scrollIntoViewSpy = vi.fn();
    let surfaceTopPx = 0;
    const fakeSurface = {
      clientWidth: 1000,
      parentElement: null,
      getBoundingClientRect: () => ({ top: surfaceTopPx, bottom: surfaceTopPx + 3000, left: 0, right: 1000 }),
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    const makeSystemNode = (sysIdx: number) => ({
      getBoundingClientRect: () => ({ top: sysIdx * 110 + surfaceTopPx, bottom: (sysIdx + 1) * 110 + surfaceTopPx }),
      scrollIntoView: scrollIntoViewSpy,
    });

    vi.stubGlobal('window', {
      ...globalThis.window,
      innerHeight: 720,
      getComputedStyle: () => ({ overflowY: 'visible' }),
    });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));

    let playListener: ((pos: { bar: number; step: number } | null) => void) | null = null;
    let currentPlayCursor = { bar: 139, step: 0 };
    const subscribePlayCursor = (fn: (pos: { bar: number; step: number } | null) => void) => {
      playListener = fn;
      fn(currentPlayCursor);
      return () => {
        playListener = null;
      };
    };

    const baseProps = {
      id: 'tab-canvas-150',
      bars: bars150,
      baseBpm: 120,
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
      cursor: { barIndex: 0, stepInBar: 0, stringIndex: 0 },
      selection: null,
      playCursor: null,
      subscribePlayCursor,
      isPlaying: false,
      barValidations: [],
      editingLabelBarIndex: null,
      editingTempoBarIndex: null,
      onSelectCell: vi.fn(),
      onSelectionChange: vi.fn(),
      onSeekPlayCursor: vi.fn(),
      onEditBarLabel: vi.fn(),
      onCommitBarLabel: vi.fn(),
      onCancelBarLabel: vi.fn(),
      onEditBarTempo: vi.fn(),
      onCommitBarTempo: vi.fn(),
      onCancelBarTempo: vi.fn(),
      onBarContextMenu: vi.fn(),
      onInspectBarValidation: vi.fn(),
      onKeyDown: vi.fn(),
    };

    const attachDomRefs = (tree: ReactNode) => {
      const rootEl = findElement(tree, (el) => el.props?.id === 'tab-canvas-150')!;
      assignJsxRef(rootEl.props?.ref, fakeSurface);

      const walkSystems = (node: ReactNode) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(walkSystems);
          return;
        }
        const el = node as ReactElement<Record<string, unknown>>;
        if (typeof el.props?.['data-system-index'] === 'number') {
          const sysIdx = el.props['data-system-index'] as number;
          assignJsxRef(el.props.ref, makeSystemNode(sysIdx));
        }
        if (el.props?.children) walkSystems(el.props.children as ReactNode);
      };
      walkSystems(tree);
    };

    const getMountedSysIndices = (tree: ReactNode): number[] => {
      const out: number[] = [];
      const walk = (node: ReactNode) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        const el = node as ReactElement<Record<string, unknown>>;
        if (typeof el.props?.['data-system-index'] === 'number') {
          out.push(el.props['data-system-index'] as number);
        }
        if (el.props?.children) walk(el.props.children as ReactNode);
      };
      walk(tree);
      return out;
    };

    const hasMountedBar = (tree: ReactNode, barIdx: number): boolean =>
      findElement(
        tree,
        (el) =>
          el.type === TabBuilderMeasure &&
          (el.props.bar as { index?: number } | undefined)?.index === barIdx,
      ) !== null;

    // Mount initial tree with React-like ref attachment BEFORE effects
    renderComponent(TabBuilderCanvas, baseProps, attachDomRefs);
    const tSettled = renderComponent(TabBuilderCanvas, baseProps, attachDomRefs);
    const initialSystems = getMountedSysIndices(tSettled);
    expect(initialSystems[0]).toBe(0);
    expect(hasMountedBar(tSettled, 0)).toBe(true);
    expect(hasMountedBar(tSettled, 139)).toBe(false);

    // Simulate user scrolled down to ~1800px while cursor stayed on bar 0 -> scroll mounts lower window
    surfaceTopPx = -1800;
    winListeners.get('scroll')?.forEach((fn) => fn());
    rafQueue.shift()!.cb(16);
    const tScrolled = renderComponent(TabBuilderCanvas, baseProps, attachDomRefs);
    const scrolledSystems = getMountedSysIndices(tScrolled);
    expect(scrolledSystems[0]).toBeGreaterThan(5);

    // Recomputing virtualLayout (new bars ref) with UNCHANGED cursor (0:0) must NOT snap back to system 0!
    const tSameCursor = renderComponent(
      TabBuilderCanvas,
      {
        ...baseProps,
        bars: [...bars150],
      },
      attachDomRefs,
    );
    expect(getMountedSysIndices(tSameCursor)[0]).toBeGreaterThan(5);

    // Jumping edit cursor to Bar 140 (index 139) MUST pin Bar 140's system and scrollIntoView!
    renderComponent(
      TabBuilderCanvas,
      {
        ...baseProps,
        cursor: { barIndex: 139, stepInBar: 0, stringIndex: 0 },
      },
      attachDomRefs,
    );
    const tJumpMounted = renderComponent(
      TabBuilderCanvas,
      {
        ...baseProps,
        cursor: { barIndex: 139, stepInBar: 0, stringIndex: 0 },
      },
      attachDomRefs,
    );
    expect(hasMountedBar(tJumpMounted, 139)).toBe(true);
    expect(scrollIntoViewSpy).toHaveBeenCalled();

    // Jump cursor back to Bar 0 (top), keep playCursor offscreen at Bar 140, and start playback -> pins Bar 140!
    scrollIntoViewSpy.mockClear();
    surfaceTopPx = 0;
    renderComponent(
      TabBuilderCanvas,
      {
        ...baseProps,
        cursor: { barIndex: 0, stepInBar: 0, stringIndex: 0 },
      },
      attachDomRefs,
    );
    const tTopSettled = renderComponent(
      TabBuilderCanvas,
      {
        ...baseProps,
        cursor: { barIndex: 0, stepInBar: 0, stringIndex: 0 },
      },
      attachDomRefs,
    );
    expect(getMountedSysIndices(tTopSettled)[0]).toBe(0);
    expect(hasMountedBar(tTopSettled, 139)).toBe(false);

    // Start playing from offscreen bar 139!
    currentPlayCursor = { bar: 139, step: 0 };
    renderComponent(
      TabBuilderCanvas,
      {
        ...baseProps,
        isPlaying: true,
        cursor: { barIndex: 0, stepInBar: 0, stringIndex: 0 },
      },
      attachDomRefs,
    );
    const tPlayingMounted = renderComponent(
      TabBuilderCanvas,
      {
        ...baseProps,
        isPlaying: true,
        cursor: { barIndex: 0, stepInBar: 0, stringIndex: 0 },
      },
      attachDomRefs,
    );
    expect(hasMountedBar(tPlayingMounted, 139)).toBe(true);
    expect(scrollIntoViewSpy).toHaveBeenCalled();
    expect(playListener).not.toBeNull();
  });
});
