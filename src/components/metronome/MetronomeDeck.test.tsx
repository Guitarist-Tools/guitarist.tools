import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../i18n/locales/en';

type EffectEntry = { deps?: readonly unknown[]; fn: () => void | (() => void); cleanup?: () => void };
type ElementLike = { type: unknown; props: { children?: unknown; [key: string]: unknown } };

const rt = { slots: [] as unknown[], index: 0, effects: [] as EffectEntry[], effectIndex: 0 };
const stateWrites: Array<{ slot: number; value: unknown }> = [];

const depsChanged = (prev?: readonly unknown[], next?: readonly unknown[]) =>
  !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));

function resetRuntime() {
  rt.slots = [];
  rt.index = 0;
  rt.effects = [];
  rt.effectIndex = 0;
  stateWrites.length = 0;
}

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

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  rt.index = 0;
  rt.effectIndex = 0;
  const tree = Component(props);
  for (const eff of rt.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return tree;
}

function unmountCurrentComponent() {
  for (const eff of rt.effects) eff.cleanup?.();
  resetRuntime();
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useRef: <T,>(init: T) => {
      const idx = rt.index++;
      if (!(idx in rt.slots)) rt.slots[idx] = { current: init };
      return rt.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = rt.index++;
      if (!(idx in rt.slots)) {
        rt.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const value =
          typeof next === 'function' ? (next as (prev: T) => T)(rt.slots[idx] as T) : next;
        rt.slots[idx] = value;
        stateWrites.push({ slot: idx, value });
      };
      return [rt.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = rt.index++;
      const prev = rt.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        rt.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = rt.index++;
      const prev = rt.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        rt.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = rt.effectIndex++;
      const existing = rt.effects[idx];
      if (!existing) {
        rt.effects[idx] = { fn, deps };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        rt.effects[idx] = { fn, deps };
      }
    },
  };
});

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: keyof typeof en, params?: Record<string, string | number>) => {
      let msg: string = en[key] ?? key;
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          msg = msg.replaceAll(`{${k}}`, String(v));
        }
      }
      return msg;
    },
  }),
}));

vi.mock('../layout/shortcutHelpContext', () => ({
  useScreenShortcuts: vi.fn(),
}));

vi.mock('./MetronomeTempoControls', () => ({
  MetronomeTempoControls: () => null,
}));

vi.mock('./StudioPulseEditor', () => ({
  StudioPulseEditor: () => null,
}));

vi.mock('../ui/Primitives', () => ({
  Button: ({ children, ...rest }: Record<string, unknown>) => ({
    type: 'button',
    props: { ...rest, children },
  }),
  Card: ({ children, ...rest }: Record<string, unknown>) => ({
    type: 'div',
    props: { ...rest, children },
  }),
}));

vi.mock('../../audio/metronome', () => ({
  MetronomeEngine: class {
    isPlaying = false;
    onTick: unknown = null;
    onStop: unknown = null;
    setStudioPattern = vi.fn();
    setTempo = vi.fn();
    setSubdivision = vi.fn();
    setSoundType = vi.fn();
    setBeatsPerBar = vi.fn();
    start = vi.fn();
    stop = vi.fn();
  },
}));

import { MetronomeDeck } from './MetronomeDeck';

describe('MetronomeDeck justLoggedTimerRef cleanup (AUD-039)', () => {
  const clearTimeoutSpy = vi.fn((id: number) => globalThis.clearTimeout(id));
  const setTimeoutSpy = vi.fn((cb: () => void, ms?: number) => globalThis.setTimeout(cb, ms) as unknown as number);

  beforeEach(() => {
    resetRuntime();
    vi.useFakeTimers();
    clearTimeoutSpy.mockClear();
    setTimeoutSpy.mockClear();
    vi.stubGlobal('window', {
      setTimeout: setTimeoutSpy,
      clearTimeout: clearTimeoutSpy,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    unmountCurrentComponent();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('clears prior timeout on re-click and clears pending timeout on unmount without post-unmount state updates', () => {
    const onLogBpm = vi.fn();
    const props = {
      bpm: 120,
      subdivision: 2 as const,
      soundType: 'woodblock' as const,
      onBpmChange: vi.fn(),
      onSubdivisionChange: vi.fn(),
      onSoundChange: vi.fn(),
      onLogBpm,
      enableSpaceShortcut: false,
    };

    const tree = renderComponent(MetronomeDeck, props);
    const logButton = collectElements(tree).find(
      (el) => el.props.icon === 'bookmark_add' && typeof el.props.onClick === 'function',
    );
    expect(logButton).toBeDefined();

    // First click schedules 1600ms timeout
    (logButton!.props.onClick as () => void)();
    expect(onLogBpm).toHaveBeenCalledTimes(1);
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    const firstTimerId = setTimeoutSpy.mock.results[0]!.value;

    // Second click clears the first timeout before scheduling a replacement
    (logButton!.props.onClick as () => void)();
    expect(clearTimeoutSpy).toHaveBeenCalledWith(firstTimerId);
    expect(setTimeoutSpy).toHaveBeenCalledTimes(2);
    const secondTimerId = setTimeoutSpy.mock.results[1]!.value;

    // Unmount clears the pending timeout so advancing timers causes zero post-unmount state writes
    unmountCurrentComponent();
    expect(clearTimeoutSpy).toHaveBeenCalledWith(secondTimerId);

    vi.advanceTimersByTime(2000);
    expect(stateWrites).toHaveLength(0);
  });
});
