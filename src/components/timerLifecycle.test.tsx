import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialPracticeData } from '../state/storage';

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
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetHookRuntime() {
  hookRuntime.slots = [];
  hookRuntime.index = 0;
  hookRuntime.effects = [];
  hookRuntime.effectIndex = 0;
  hookRuntime.idCounter = 0;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  hookRuntime.index = 0;
  hookRuntime.effectIndex = 0;
  const tree = Component(props);
  for (const eff of hookRuntime.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      // Newly queued or changed effect runs after render
      const maybeCleanup = eff.fn();
      eff.cleanup = typeof maybeCleanup === 'function' ? maybeCleanup : () => undefined;
    }
  }
  return tree;
}

function unmountCurrentComponent() {
  for (const eff of hookRuntime.effects) {
    eff.cleanup?.();
  }
  resetHookRuntime();
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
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
        hookRuntime.slots[idx] =
          typeof next === 'function' ? (next as (prev: T) => T)(hookRuntime.slots[idx] as T) : next;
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
    useEffectEvent: <T,>(fn: T) => fn,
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
    useId: () => `:t${hookRuntime.idCounter++}:`,
    useContext: () => undefined,
    useSyncExternalStore: <T,>(_sub: unknown, getSnap: () => T) => getSnap(),
  };
});

const mockMetronomeInstances: Array<{
  isPlaying: boolean;
  onStep: ((info: {
    ticksPerBeat: number;
    tick: number;
    barIndex: number;
    audioTime: number;
    barStartAudioTime: number;
    barDurationSec: number;
  }) => void) | null;
  onTick: ((info: {
    isAccent: boolean;
    isBeat: boolean;
    isSubdivision: boolean;
    beatIndex: number;
  }) => void) | null;
  onStop: (() => void) | null;
  start: () => number;
  stop: () => void;
  setTempo: (bpm: number) => void;
  setSoundType: (s: unknown) => void;
  setSubdivision: (s: unknown) => void;
  setStudioPattern: (pattern: unknown) => void;
  getCurrentAudioTime: () => number;
  halfNoteClick: boolean;
  tempo: number;
}> = [];

vi.mock('../audio/metronome', () => ({
  MetronomeEngine: class MockMetronomeEngine {
    public isPlaying = false;
    public tempo = 120;
    public halfNoteClick = false;
    public onStep = null;
    public onTick = null;
    public onStop: (() => void) | null = null;
    constructor(opts: { tempo?: number } = {}) {
      this.tempo = opts.tempo ?? 120;
      mockMetronomeInstances.push(this);
    }
    public start = vi.fn(() => {
      this.isPlaying = true;
      return 1.0;
    });
    public stop = vi.fn(() => {
      const was = this.isPlaying;
      this.isPlaying = false;
      if (was) this.onStop?.();
    });
    public setTempo = vi.fn((bpm: number) => {
      this.tempo = bpm;
    });
    public setSoundType = vi.fn();
    public setSubdivision = vi.fn();
    public setStudioPattern = vi.fn();
    public getCurrentAudioTime = vi.fn(() => 1.0);
    public getOutputAudioTime = vi.fn(() => 0.9);
  },
  stopAllWebMetronomes: vi.fn(),
}));

vi.mock('../audio/audioContext', () => ({
  getSharedAudioContext: vi.fn(() => ({
    get currentTime() { return 1 + performance.now() / 1000; },
    outputLatency: 0.1,
    state: 'running',
    destination: {},
    createGain: () => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }),
  })),
}));

vi.mock('../audio/clickSynth', () => ({ triggerMetronomeClick: vi.fn() }));

vi.mock('../audio/guideToneBacking', () => ({
  scheduleGuideChord: vi.fn(),
}));

vi.mock('../state/useLivePitch', () => ({
  primeLivePitchAudioContext: vi.fn(),
  useLivePitch: vi.fn(() => ({
    isListening: true,
    isConnecting: false,
    noteName: null,
    error: null,
    retry: vi.fn(),
  })),
}));

vi.mock('../state/useWorkspaceMode', () => ({
  useWorkspaceMode: vi.fn(() => ({ effectiveFretCount: 22, instrument: 'guitar' })),
}));

vi.mock('../hooks/usePracticeActivityTracker', () => ({
  ExerciseIdentity: { _currentValue: undefined },
  usePracticeActivityTracker: vi.fn(),
}));

vi.mock('../hooks/useIsPhone', () => ({
  useIsPhone: vi.fn(() => false),
}));

vi.mock('../hooks/useRadioGroupKeyboard', () => ({
  useRadioGroupKeyboard: vi.fn(() => ({
    onKeyDown: vi.fn(),
    getTabIndex: (_selected: boolean, idx: number) => (idx === 0 ? 0 : -1),
  })),
}));

vi.mock('../components/layout/shortcutHelpContext', () => ({
  useScreenShortcuts: vi.fn(),
}));

vi.mock('../i18n/useI18n', () => ({
  useI18n: vi.fn(() => ({ t: (key: string) => key })),
}));

const mockLogBpm = vi.fn();
const updateExercisePrefs = vi.fn();
vi.mock('../state/store', () => ({
  usePractice: vi.fn(() => ({
    data: createInitialPracticeData(),
    logBpm: mockLogBpm,
    rememberExerciseBpm: vi.fn(),
    setMetronomeSound: vi.fn(),
    setMetronomeSubdivision: vi.fn(),
    updateExercisePrefs,
  })),
}));

vi.mock('../audio/rhythmInput', () => {
  const snapshot = {
    status: 'idle' as const,
    error: null,
    devices: [],
    selectedDeviceId: '',
    threshold: 0.045,
    latencyMs: 25,
    detectedChannelCount: 1,
    channelMode: 'auto' as const,
    engineMode: 'idle' as const,
    hardwareLatencyMs: 0,
    sampleRate: 48000,
  };
  return {
    rhythmInput: {
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
      setMinDebounceSec: vi.fn(),
      setOnsetProfile: vi.fn(),
      onFrame: () => () => undefined,
      onAttack: () => () => undefined,
      disconnect: vi.fn(),
    },
  };
});

vi.mock('../audio/nativeRhythmBridge', () => ({
  isTauriRuntime: () => false,
  clampMonitorGain: (v: number) => v,
  hydrateNativeAudioPrefsFromDesktop: vi.fn().mockResolvedValue(null),
  listNativeAudioDevices: vi.fn().mockResolvedValue({
    inputs: [],
    outputs: [],
    recommendedInput: null,
    recommendedOutput: null,
  }),
  loadNativeAudioPrefs: vi.fn(() => ({
    inputDevice: '',
    outputDevice: '',
    channelMode: 'auto',
    monitorEnabled: false,
    monitorGain: 1,
  })),
  runNativeLoopbackTest: vi.fn(),
  saveNativeAudioPrefs: vi.fn(),
  setNativeMetronomeRunning: vi.fn().mockResolvedValue(undefined),
  startNativeAudioEngine: vi.fn().mockResolvedValue(null),
  startRhythmDiagnostics: vi.fn().mockResolvedValue(undefined),
  stopNativeAudioEngine: vi.fn().mockResolvedValue(undefined),
  stopRhythmDiagnostics: vi.fn().mockResolvedValue({}),
  subscribeNativeAudioEvents: vi.fn().mockResolvedValue(() => undefined),
  subscribeNativeAudioPrefs: vi.fn(() => () => undefined),
  updateNativeAudioParams: vi.fn().mockResolvedValue(undefined),
}));

import { startNativeAudioEngine } from '../audio/nativeRhythmBridge';
import { DEFAULT_GUIDE_TONES } from '../domain/guideTones';
import { GuideToneSession } from '../domain/guideTonesPractice';
import { OpenChordProgressionsDrill } from './chords/OpenChordProgressionsDrill';
import { StrummingPatternsDrill } from './chords/StrummingPatternsDrill';
import chordStyles from './chords/OpenChordProgressionsDrill.module.css';
import { GuideTones } from './exercises/GuideTones';
import { MobileRecordingDock } from './recordings/MobileRecordingDock';
import { NativeCoreAudioSync } from './rhythm/NativeCoreAudioSync';
import { RhythmSyncMonitor } from './rhythm/RhythmSyncMonitor';

type ElementLike = {
  type: unknown;
  props: {
    children?: unknown;
    onClick?: () => void;
    [key: string]: unknown;
  };
};

function collectElements(node: unknown, out: ElementLike[] = []): ElementLike[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, out);
    return out;
  }
  const el = node as ElementLike;
  if (el.props) {
    out.push(el);
    collectElements(el.props.children, out);
  }
  return out;
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    return textOf((node as ElementLike).props.children);
  }
  return '';
}

describe('Component timer lifecycle & cleanup regressions (AUD-MEM-005)', () => {
  beforeEach(() => {
    resetHookRuntime();
    mockMetronomeInstances.length = 0;
    mockLogBpm.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    unmountCurrentComponent();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it.each([
    { drill: OpenChordProgressionsDrill, active: chordStyles.beatDotActive },
    { drill: StrummingPatternsDrill, active: chordStyles.strumSlotActive },
  ])('highlights $active when the scheduled click reaches the device', ({ drill, active }) => {
    const view = () => collectElements(renderComponent(drill, {}));
    const highlighted = () => view().some(el => String(el.props.className).split(' ').includes(active!));
    view().find(el => textOf(el.props.children) === 'common.start')!.props.onClick!();
    view();
    // 60 ms lookahead and 100 ms output delay.
    vi.advanceTimersByTime(120);
    expect(highlighted()).toBe(false);
    vi.advanceTimersByTime(50);
    expect(highlighted()).toBe(true);
    unmountCurrentComponent();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('GuideTones clears closeTimer on rapid re-triggers, stop, and unmount with zero leaked timers', () => {
    const begin = vi.spyOn(GuideToneSession.prototype, 'begin');
    const tree = renderComponent(GuideTones, { settings: DEFAULT_GUIDE_TONES });
    const startBtn = collectElements(tree).find(
      (el) => typeof el.props.onClick === 'function' && textOf(el.props.children).includes('common.start'),
    );
    expect(startBtn).toBeDefined();
    startBtn!.props.onClick!();

    const engine = mockMetronomeInstances[0]!;
    expect(engine).toBeDefined();

    // Rapid bar downbeats overwrite closeTimer cleanly without stacking timers
    for (let bar = 1; bar <= 4; bar += 1) {
      engine.onStep?.({
        ticksPerBeat: 12,
        tick: 0,
        barIndex: bar,
        audioTime: 1 + bar,
        barStartAudioTime: 1 + bar,
        barDurationSec: 2,
      });
      engine.onTick?.({ isAccent: true, isBeat: true, isSubdivision: false, beatIndex: 0 });
    }
    expect(begin).toHaveBeenNthCalledWith(1, expect.anything(), expect.closeTo(1100));
    begin.mockRestore();
    expect(vi.getTimerCount()).toBe(1);

    // Stopping clears the pending closeTimer immediately
    engine.stop();
    expect(vi.getTimerCount()).toBe(0);

    // Re-start and unmount while closeTimer is armed -> zero leaked timers
    startBtn!.props.onClick!();
    const engine2 = mockMetronomeInstances[1]!;
    engine2.onStep?.({
      ticksPerBeat: 12,
      tick: 0,
      barIndex: 1,
      audioTime: 2,
      barStartAudioTime: 2,
      barDurationSec: 2,
    });
    engine2.onTick?.({ isAccent: true, isBeat: true, isSubdivision: false, beatIndex: 0 });
    expect(vi.getTimerCount()).toBe(1);

    unmountCurrentComponent();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('RhythmSyncMonitor clears justLogged and step timers on rapid clicks and unmount', () => {
    const tree = renderComponent(RhythmSyncMonitor, {});
    const logBtn = collectElements(tree).find(
      (el) =>
        typeof el.props.onClick === 'function' &&
        textOf(el.props.children).includes('metronome.logBpm'),
    );
    expect(logBtn).toBeDefined();

    // Rapid re-triggers must keep only 1 active justLogged timer
    logBtn!.props.onClick!();
    logBtn!.props.onClick!();
    logBtn!.props.onClick!();
    expect(vi.getTimerCount()).toBe(1);

    // Scheduling audio-step UI timers + stopping clears them cleanly
    const engine = mockMetronomeInstances[0]!;
    engine.start();
    engine.onStep?.({
      ticksPerBeat: 12,
      tick: 0,
      barIndex: 0,
      audioTime: 2.0,
      barStartAudioTime: 1.0,
      barDurationSec: 2.0,
    });
    // The render head reaches the step at 1000 ms, the device at 1100 ms.
    vi.advanceTimersByTime(1050);
    expect(vi.getTimerCount()).toBe(2);

    unmountCurrentComponent();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('NativeCoreAudioSync clears justLogged timer on rapid clicks and unmount', () => {
    const tree = renderComponent(NativeCoreAudioSync, {});
    const logBtn = collectElements(tree).find(
      (el) =>
        typeof el.props.onClick === 'function' &&
        textOf(el.props.children).includes('metronome.logBpm'),
    );
    expect(logBtn).toBeDefined();

    logBtn!.props.onClick!();
    logBtn!.props.onClick!();
    logBtn!.props.onClick!();
    expect(vi.getTimerCount()).toBe(1);

    unmountCurrentComponent();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('NativeCoreAudioSync syncs onPlayingChange on start/stop/unmount and omits per-exercise diagnostics UI', async () => {
    vi.mocked(startNativeAudioEngine).mockResolvedValueOnce({
      running: true,
      metronomePlaying: false,
      hal: null,
    } as never);
    const onPlayingChange = vi.fn();
    let setTransport: ((playing: boolean) => void) | null = null;
    const onRegisterTransport = (fn: ((playing: boolean) => void) | null) => {
      setTransport = fn;
    };

    renderComponent(NativeCoreAudioSync, { onPlayingChange, onRegisterTransport });
    // Flush mount device discovery + startCoreAudio microtasks
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }

    const treeAfterStart = renderComponent(NativeCoreAudioSync, {
      onPlayingChange,
      onRegisterTransport,
    });
    const elements = collectElements(treeAfterStart);

    // Record Diagnostics button must not be rendered
    const diagBtn = elements.find(
      (el) =>
        typeof el.props.onClick === 'function' &&
        textOf(el.props.children).includes('rhythm.captureDebug'),
    );
    expect(diagBtn).toBeUndefined();

    // Start metronome -> starts exercise timer; Stop -> pauses exercise timer
    const startBtn = elements.find(
      (el) =>
        typeof el.props.onClick === 'function' &&
        textOf(el.props.children).includes('common.start'),
    );
    expect(startBtn).toBeDefined();
    expect(startBtn!.props.disabled).toBe(false);

    onPlayingChange.mockClear();
    startBtn!.props.onClick!();
    expect(onPlayingChange).toHaveBeenCalledWith(true);

    const treePlaying = renderComponent(NativeCoreAudioSync, {
      onPlayingChange,
      onRegisterTransport,
    });
    const stopBtn = collectElements(treePlaying).find(
      (el) =>
        typeof el.props.onClick === 'function' &&
        textOf(el.props.children).includes('common.stop'),
    );
    expect(stopBtn).toBeDefined();
    stopBtn!.props.onClick!();
    expect(onPlayingChange).toHaveBeenCalledWith(false);

    // Reverse direction: Timer Start / Pause invokes registered transport setter to start & stop metronome
    expect(setTransport).not.toBeNull();
    setTransport!(true);
    const treeFromTimerStart = renderComponent(NativeCoreAudioSync, {
      onPlayingChange,
      onRegisterTransport,
    });
    expect(
      collectElements(treeFromTimerStart).find(
        (el) =>
          typeof el.props.onClick === 'function' &&
          textOf(el.props.children).includes('common.stop'),
      ),
    ).toBeDefined();

    setTransport!(false);
    const treeFromTimerPause = renderComponent(NativeCoreAudioSync, {
      onPlayingChange,
      onRegisterTransport,
    });
    expect(
      collectElements(treeFromTimerPause).find(
        (el) =>
          typeof el.props.onClick === 'function' &&
          textOf(el.props.children).includes('common.start'),
      ),
    ).toBeDefined();

    // Log BPM timer clears cleanly on unmount
    const logBtn = collectElements(treePlaying).find(
      (el) =>
        typeof el.props.onClick === 'function' &&
        textOf(el.props.children).includes('metronome.logBpm'),
    );
    expect(logBtn).toBeDefined();
    logBtn!.props.onClick!();
    expect(vi.getTimerCount()).toBe(1);

    unmountCurrentComponent();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('MobileRecordingDock clears discard confirm timer on confirm, rapid re-arm, and unmount', () => {
    const onDiscard = vi.fn();
    const props = {
      elapsedSec: 12,
      isStopping: false,
      onMarkRiff: vi.fn(),
      onDiscard,
      onStopAndSave: vi.fn(),
      onRetry: vi.fn(),
    };

    const getDiscardBtn = () =>
      collectElements(renderComponent(MobileRecordingDock, props)).find(
        (el) => el.type === 'button' && textOf(el.props.children).includes('recordings.discard'),
      )!;

    // First tap arms confirm timeout
    getDiscardBtn().props.onClick!();
    expect(onDiscard).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    // Unmount before 3.2s elapses must leave 0 leaked timers
    unmountCurrentComponent();
    expect(vi.getTimerCount()).toBe(0);

    // Arm again and confirm on second tap -> clears timer immediately
    getDiscardBtn().props.onClick!();
    expect(vi.getTimerCount()).toBe(1);
    const confirmBtn = collectElements(renderComponent(MobileRecordingDock, props)).find(
      (el) =>
        el.type === 'button' && textOf(el.props.children).includes('recordings.confirmQuestion'),
    )!;
    confirmBtn.props.onClick!();
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
