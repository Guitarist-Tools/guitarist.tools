import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const runtime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetRuntime() {
  for (const eff of runtime.effects) eff.cleanup?.();
  runtime.slots = [];
  runtime.index = 0;
  runtime.effects = [];
  runtime.effectIndex = 0;
}

function renderAndFlush(fn: () => ReactNode): ReactNode {
  runtime.index = 0;
  runtime.effectIndex = 0;
  const out = fn();
  for (const eff of runtime.effects) {
    if (eff.cleanup === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return out;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useContext: () => undefined,
    useId: () => 'tuner-test-id',
    useRef: <T,>(init: T) => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) runtime.slots[idx] = { current: init };
      return runtime.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) {
        runtime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = runtime.slots[idx] as T;
        runtime.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [runtime.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = runtime.index++;
      const prev = runtime.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        runtime.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = runtime.index++;
      const prev = runtime.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        runtime.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = runtime.effectIndex++;
      const existing = runtime.effects[idx];
      if (!existing) {
        runtime.effects[idx] = { deps, fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
  };
});

let mockPitch = {
  isConnecting: false,
  isListening: true,
  midiNote: 40, // E2
  noteName: 'E2',
  frequency: 82.4,
  cents: 0,
  inputLevel: 0.4,
  driverLabel: null,
  inputLatencyMs: 0,
  error: null,
  devices: [],
  selectedDeviceId: 'default',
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
  getReadout: () => ({ midiNote: 40, noteName: 'E2', frequency: 82.4, cents: 0, inputLevel: 0.4 }),
  subscribeReadout: () => () => undefined,
};

vi.mock('../../state/useLivePitch', () => ({
  primeLivePitchAudioContext: vi.fn(),
  useLivePitch: (enabled: boolean) => ({ ...mockPitch, isListening: enabled }),
}));

import { ChromaticTuner } from './ChromaticTuner';
import { createInitialPracticeData } from '../../state/storage';
import { en } from '../../i18n/locales/en';
import * as useI18nMod from '../../i18n/useI18n';
import * as usePracticeMod from '../../state/store';
import type { PracticeContextValue } from '../../state/practiceContext';

describe('ChromaticTuner cooldown dwell live-region scheduling', () => {
  const globalRecord = globalThis as Record<string, unknown>;
  const origWindow = globalRecord.window;

  beforeEach(() => {
    vi.useFakeTimers();
    resetRuntime();
    globalRecord.window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    vi.spyOn(useI18nMod, 'useI18n').mockReturnValue({
      locale: 'en',
      isLoadingLocale: false,
      setLocale: vi.fn(),
      t: (key) => en[key] ?? key,
    });
    vi.spyOn(usePracticeMod, 'usePractice').mockReturnValue({
      data: createInitialPracticeData(),
    } as unknown as PracticeContextValue);
  });

  afterEach(() => {
    resetRuntime();
    vi.useRealTimers();
    if (origWindow === undefined) delete globalRecord.window;
    else globalRecord.window = origWindow;
  });

  it('schedules remaining cooldown dwell when a note locks in tune right after connection transition', () => {
    // Frame 1: smoothed starts null while connection toggles on; lastSpokenAt = Date.now() (0ms elapsed).
    mockPitch = { ...mockPitch, midiNote: 40, cents: 0, frequency: 82.4, isListening: true };
    const startBtnTree = renderAndFlush(() => ChromaticTuner({}));
    const findStart = (node: ReactNode): ((() => void) | null) => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) {
        for (const c of node) {
          const hit = findStart(c);
          if (hit) return hit;
        }
        return null;
      }
      const el = node as { props?: { children?: ReactNode; onClick?: () => void } };
      if (typeof el.props?.onClick === 'function' && JSON.stringify(el.props.children).includes('Start Tuner')) {
        return el.props.onClick;
      }
      return findStart(el.props?.children);
    };
    const clickStart = findStart(startBtnTree);
    expect(clickStart).not.toBeNull();
    clickStart!();

    // First connected render schedules RAF loop and records connection speech time.
    renderAndFlush(() => ChromaticTuner({}));
    const rafMock = (globalRecord.window as { requestAnimationFrame: ReturnType<typeof vi.fn> })
      .requestAnimationFrame;
    const rafCb = rafMock.mock.calls[0]?.[0] as (() => void) | undefined;
    expect(rafCb).toBeDefined();

    // Advance 300ms (< 900ms cooldown) and tick RAF -> E2 @ 0 cents settles in tune.
    vi.advanceTimersByTime(300);
    rafCb!();
    renderAndFlush(() => ChromaticTuner({}));

    // After 250ms more (550ms elapsed < 900ms), remaining cooldown dwell has NOT fired yet.
    vi.advanceTimersByTime(250);
    let tree = renderAndFlush(() => ChromaticTuner({}));
    expect(JSON.stringify(tree)).not.toContain('E2 — In Tune');

    // After another 450ms (1000ms total >= 900ms), cooldown-adjusted timer fires cleanly!
    vi.advanceTimersByTime(450);
    tree = renderAndFlush(() => ChromaticTuner({}));
    expect(JSON.stringify(tree)).toContain('E2 — In Tune');
  });
});
