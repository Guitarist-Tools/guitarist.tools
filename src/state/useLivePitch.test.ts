import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TunerAudioFrameListener, TunerOnsetListener, TunerSnapshot } from '../audio/tunerEngine';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const hookState = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
  renderCount: 0,
  setStateCount: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetHookState() {
  for (const eff of hookState.effects) {
    eff.cleanup?.();
  }
  hookState.slots = [];
  hookState.index = 0;
  hookState.effects = [];
  hookState.effectIndex = 0;
  hookState.renderCount = 0;
  hookState.setStateCount = 0;
}

const mockPitchListeners = new Set<() => void>();
const mockOnsetListeners = new Set<TunerOnsetListener>();
const mockFrameListeners = new Set<TunerAudioFrameListener>();
let currentSnapshot: TunerSnapshot;

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useRef: <T,>(init: T) => {
      const idx = hookState.index++;
      if (!(idx in hookState.slots)) {
        hookState.slots[idx] = { current: init };
      }
      return hookState.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = hookState.index++;
      if (!(idx in hookState.slots)) {
        hookState.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookState.slots[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, resolved)) {
          hookState.slots[idx] = resolved;
          hookState.setStateCount += 1;
        }
      };
      return [hookState.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = hookState.index++;
      const prev = hookState.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        hookState.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = hookState.index++;
      const prev = hookState.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        hookState.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookState.effectIndex++;
      const existing = hookState.effects[idx];
      if (!existing) {
        hookState.effects[idx] = { deps, fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
    useContext: () => undefined,
  };
});

vi.mock('../audio/audioContext', () => ({
  getSharedAudioContext: vi.fn(),
  unlockSharedAudioContext: vi.fn().mockResolvedValue(undefined),
}));

let mockIsTauri = false;
let mockNativeCallbacks: {
  onFrame?: (f: { peak: number }) => void;
  onAttack?: (a: { strength: number }) => void;
  onPitch?: (p: { midiNote: number; frequency: number; cents: number } | null) => void;
} = {};

vi.mock('../audio/nativeRhythmBridge', () => ({
  clampMonitorGain: (g: number) => Math.max(0, Math.min(2, g)),
  hydrateNativeAudioPrefsFromDesktop: vi.fn().mockResolvedValue(undefined),
  isTauriRuntime: () => mockIsTauri,
  listNativeAudioDevices: vi.fn().mockResolvedValue({
    driverBackend: 'CoreAudio',
    inputs: [{ name: 'Fractal AM4', channels: 4, isDefault: true }],
    outputs: [],
  }),
  loadNativeAudioPrefs: () => ({
    inputDevice: 'Fractal AM4',
    outputDevice: null,
    channelMode: 'auto',
    monitorEnabled: false,
    monitorGain: 1,
  }),
  saveNativeAudioPrefs: vi.fn(),
  startNativeAudioEngine: vi.fn().mockResolvedValue({
    hal: {
      inputDeviceName: 'Fractal AM4',
      inputTotalMs: 4,
      bufferFrames: 64,
      driverBackend: 'CoreAudio',
    },
    monitorEnabled: false,
    monitorGain: 1,
  }),
  stopNativeAudioEngine: vi.fn().mockResolvedValue(undefined),
  subscribeNativeAudioEvents: vi.fn(async (cbs) => {
    mockNativeCallbacks = cbs;
    return () => {
      mockNativeCallbacks = {};
    };
  }),
  subscribeNativeAudioPrefs: vi.fn(() => () => undefined),
  updateNativeAudioParams: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../audio/tunerEngine', () => ({
  tunerEngine: {
    subscribe: (fn: () => void) => {
      mockPitchListeners.add(fn);
      return () => mockPitchListeners.delete(fn);
    },
    subscribeOnset: (fn: TunerOnsetListener) => {
      mockOnsetListeners.add(fn);
      return () => mockOnsetListeners.delete(fn);
    },
    subscribeAudioFrame: (fn: TunerAudioFrameListener) => {
      mockFrameListeners.add(fn);
      return () => mockFrameListeners.delete(fn);
    },
    acquire: () => () => undefined,
    getSnapshot: () => currentSnapshot,
    setDspConfig: vi.fn(),
    connect: vi.fn().mockResolvedValue(undefined),
    selectDevice: vi.fn(),
    setChannelMode: vi.fn(),
  },
}));

import { useLivePitch, type LivePitchCallbacks, type LivePitchState } from './useLivePitch';

function runLivePitchHarness(enabled: boolean, callbacks?: LivePitchCallbacks): LivePitchState {
  function LivePitchTestComponent() {
    return useLivePitch(enabled, callbacks);
  }
  hookState.index = 0;
  hookState.effectIndex = 0;
  hookState.renderCount += 1;
  const result = LivePitchTestComponent();
  for (const eff of hookState.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return result;
}

describe('useLivePitch performance optimizations (AUD-PERF-005)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHookState();
    mockIsTauri = false;
    mockNativeCallbacks = {};
    mockPitchListeners.clear();
    mockOnsetListeners.clear();
    mockFrameListeners.clear();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    currentSnapshot = {
      status: 'connected',
      error: null,
      devices: [
        { deviceId: 'usb-1', label: 'Scarlett 2i2' } as MediaDeviceInfo,
        { deviceId: 'mic-2', label: 'Built-in Mic' } as MediaDeviceInfo,
      ],
      selectedDeviceId: 'usb-1',
      activeDeviceLabel: 'Scarlett 2i2',
      detectedChannelCount: 2,
      channelMode: 'auto',
      inputLevel: 0,
      pitch: null,
    };
  });

  afterEach(() => {
    resetHookState();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('subscribeOnly: true delivers all callbacks while triggering zero React state updates on pitch/level frames', () => {
    const onPitchSample = vi.fn();
    const onPickOnset = vi.fn();
    const onAudioFrame = vi.fn();

    runLivePitchHarness(true, {
      subscribeOnly: true,
      onPitchSample,
      onPickOnset,
      onAudioFrame,
    });
    const baselineStateCommits = hookState.setStateCount;

    for (let i = 0; i < 25; i += 1) {
      currentSnapshot = {
        ...currentSnapshot,
        inputLevel: 0.2 + i * 0.02,
        pitch: { midiNote: 64 + (i % 5), frequency: 329.6 + i * 2, cents: (i % 7) - 3 },
      };
      mockPitchListeners.forEach((fn) => fn());
      mockOnsetListeners.forEach((fn) => fn(1000 + i * 16, 0.4));
      mockFrameListeners.forEach((fn) => fn(new Float32Array([0.1, -0.1]), 48_000, 1000 + i * 16));
    }

    expect(onPitchSample).toHaveBeenCalledTimes(25);
    expect(onPickOnset).toHaveBeenCalledTimes(25);
    expect(onAudioFrame).toHaveBeenCalledTimes(25);
    // Zero extra React state updates for pitch/level churn in subscribeOnly mode
    expect(hookState.setStateCount).toBe(baselineStateCommits);
  });

  it('memoizes devices and channelOptions references across unchanged signatures', () => {
    runLivePitchHarness(true);
    const first = runLivePitchHarness(true);
    const initialDevices = first.devices;
    const initialChannels = first.channelOptions;
    expect(initialDevices).toHaveLength(2);
    expect(initialChannels.length).toBeGreaterThan(0);

    // Emit pitch snapshot with cloned arrays carrying identical signatures
    vi.advanceTimersByTime(60);
    currentSnapshot = {
      ...currentSnapshot,
      devices: [
        { deviceId: 'usb-1', label: 'Scarlett 2i2' } as MediaDeviceInfo,
        { deviceId: 'mic-2', label: 'Built-in Mic' } as MediaDeviceInfo,
      ],
      detectedChannelCount: 2,
      pitch: { midiNote: 69, frequency: 440, cents: 0 },
    };
    mockPitchListeners.forEach((fn) => fn());

    const afterPitch = runLivePitchHarness(true);
    expect(afterPitch.devices).toBe(initialDevices);
    expect(afterPitch.channelOptions).toBe(initialChannels);

    // Changing device list or channel count issues fresh arrays
    vi.advanceTimersByTime(60);
    currentSnapshot = {
      ...currentSnapshot,
      devices: [{ deviceId: 'usb-9', label: 'Fractal AM4' } as MediaDeviceInfo],
      detectedChannelCount: 4,
    };
    mockPitchListeners.forEach((fn) => fn());

    const afterHardwareChange = runLivePitchHarness(true);
    expect(afterHardwareChange.devices).not.toBe(initialDevices);
    expect(afterHardwareChange.devices[0]?.label).toBe('Fractal AM4');
    expect(afterHardwareChange.channelOptions).not.toBe(initialChannels);
  });

  it('throttles UI snapshot setState updates to >= 50ms (~20Hz) while invoking onPitchSample every frame', () => {
    const onPitchSample = vi.fn();
    runLivePitchHarness(true, { onPitchSample });
    const afterConnectCommits = hookState.setStateCount;

    // Move past initial connection's leading-edge timestamp before emitting live pitch frames
    vi.advanceTimersByTime(60);

    // Frame 1 (leading edge at t=60ms): commits immediately
    currentSnapshot = {
      ...currentSnapshot,
      pitch: { midiNote: 64, frequency: 329.6, cents: 1 },
    };
    mockPitchListeners.forEach((fn) => fn());
    expect(hookState.setStateCount).toBe(afterConnectCommits + 1);

    // Frames 2..11 inside 40ms window: throttled (no React commits yet), callbacks still run
    for (let i = 1; i <= 10; i += 1) {
      vi.advanceTimersByTime(4);
      currentSnapshot = {
        ...currentSnapshot,
        pitch: { midiNote: 64, frequency: 329.6 + i, cents: 1 + i },
      };
      mockPitchListeners.forEach((fn) => fn());
    }
    expect(onPitchSample).toHaveBeenCalledTimes(11);
    expect(hookState.setStateCount).toBe(afterConnectCommits + 1);

    // Advancing past 50ms flushes the trailing throttled UI snapshot
    vi.advanceTimersByTime(15);
    expect(hookState.setStateCount).toBe(afterConnectCommits + 2);
    const flushed = runLivePitchHarness(true, { onPitchSample });
    expect(flushed.frequency).toBeCloseTo(339.6, 1);
  });

  it('native Tauri onPitch trailing-edge timer flushes last suppressed pitch and clears on null', async () => {
    mockIsTauri = true;
    runLivePitchHarness(true);
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }
    expect(mockNativeCallbacks.onPitch).toBeTypeOf('function');

    const baselineCommits = hookState.setStateCount;
    // Leading frame at t=0 commits immediately
    mockNativeCallbacks.onPitch!({ midiNote: 64, frequency: 329.6, cents: 0 });
    expect(hookState.setStateCount).toBe(baselineCommits + 1);

    // Subsequent frame at +12ms is throttled, then trailing-edge flushes after >= 50ms
    vi.advanceTimersByTime(12);
    mockNativeCallbacks.onPitch!({ midiNote: 67, frequency: 392.0, cents: 2 });
    expect(hookState.setStateCount).toBe(baselineCommits + 1);
    expect(runLivePitchHarness(true).noteName).toBe('E4');

    vi.advanceTimersByTime(42);
    expect(hookState.setStateCount).toBe(baselineCommits + 2);
    expect(runLivePitchHarness(true).noteName).toBe('G4');

    // Trailing timer scheduled during throttle is cancelled immediately if onPitch(null) arrives
    vi.advanceTimersByTime(10);
    mockNativeCallbacks.onPitch!({ midiNote: 69, frequency: 440.0, cents: 0 });
    expect(runLivePitchHarness(true).noteName).toBe('G4');

    vi.advanceTimersByTime(5);
    mockNativeCallbacks.onPitch!(null);
    expect(runLivePitchHarness(true).noteName).toBeNull();

    // Advancing past 50ms must NOT revive cancelled A4 trailing update
    vi.advanceTimersByTime(80);
    expect(runLivePitchHarness(true).noteName).toBeNull();
  });

  it('AUD-024: subscribeOnly delivers 20 Hz readout broadcasts via subscribeReadout with 0 parent state commits', () => {
    const first = runLivePitchHarness(true, { subscribeOnly: true });
    const received: Array<{ noteName: string | null; frequency: number; inputLevel: number }> = [];
    const unsub = first.subscribeReadout((r) => received.push(r));
    const baselineCommits = hookState.setStateCount;

    vi.advanceTimersByTime(60);
    currentSnapshot = {
      ...currentSnapshot,
      inputLevel: 0.42,
      pitch: { midiNote: 69, frequency: 440.1, cents: 0.4 },
    };
    mockPitchListeners.forEach((fn) => fn());

    vi.advanceTimersByTime(60);
    currentSnapshot = {
      ...currentSnapshot,
      inputLevel: 0.55,
      pitch: { midiNote: 69, frequency: 440.6, cents: 2.1 },
    };
    mockPitchListeners.forEach((fn) => fn());

    expect(hookState.setStateCount).toBe(baselineCommits);
    expect(received.length).toBeGreaterThanOrEqual(2);
    expect(first.getReadout().noteName).toBe('A4');
    expect(first.getReadout().frequency).toBeCloseTo(440.6, 1);
    expect(first.getReadout().inputLevel).toBeCloseTo(0.55, 2);

    unsub();
  });

  it('preserves Rig Builder iRig USB headphone output instead of stale MacBook Pro Speakers when starting CAGED Heatmap pitch listening', async () => {
    const bridge = await import('../audio/nativeRhythmBridge');
    vi.mocked(bridge.hydrateNativeAudioPrefsFromDesktop).mockResolvedValueOnce({
      inputDevice: null,
      outputDevice: 'MacBook Pro Speakers',
      channelMode: 'auto',
      monitorEnabled: false,
      monitorGain: 1,
    });
    vi.mocked(bridge.listNativeAudioDevices).mockResolvedValueOnce({
      driverBackend: 'CoreAudio',
      inputs: [
        { name: 'iRig USB', channels: 1, isDefault: true, isAudioInterface: true, isFractal: false },
      ],
      outputs: [
        { name: 'iRig USB', channels: 2, isDefault: true, isAudioInterface: true, isFractal: false },
        { name: 'MacBook Pro Speakers', channels: 2, isDefault: false, isAudioInterface: false, isFractal: false },
      ],
      recommendedInput: 'iRig USB',
      recommendedOutput: 'iRig USB',
    });
    vi.mocked(bridge.startNativeAudioEngine).mockClear();
    vi.mocked(bridge.saveNativeAudioPrefs).mockClear();

    const store = new Map<string, string>([
      ['gt_live_rig_input_device', 'iRig USB'],
      ['gt_live_rig_output_device', 'iRig USB'],
    ]);
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      value: {
        ...prevWindow,
        localStorage: {
          getItem: (key: string) => store.get(key) ?? null,
          setItem: (key: string, val: string) => store.set(key, val),
          removeItem: (key: string) => store.delete(key),
        },
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
      configurable: true,
      writable: true,
    });

    try {
      mockIsTauri = true;
      runLivePitchHarness(true, { subscribeOnly: true });
      for (let i = 0; i < 8; i += 1) {
        await Promise.resolve();
      }

      expect(bridge.startNativeAudioEngine).toHaveBeenCalledWith(
        expect.objectContaining({
          inputDevice: 'iRig USB',
          outputDevice: 'iRig USB',
        }),
      );
      expect(bridge.saveNativeAudioPrefs).toHaveBeenCalledWith({
        inputDevice: 'iRig USB',
        outputDevice: 'iRig USB',
      });
    } finally {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  });
});
