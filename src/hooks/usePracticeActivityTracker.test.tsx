import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  discardedRef: { current: false },
  upsertPracticeActivity: vi.fn(),
  refs: [] as Array<{ current: unknown }>,
  refIdx: 0,
  cleanups: [] as Array<() => void>,
  effects: [] as Array<() => void | (() => void)>,
  windowListeners: new Map<string, Set<() => void>>(),
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useContext: (ctx: unknown) => {
      if (ctx === SessionDiscardContextRef.value) return state.discardedRef;
      return undefined;
    },
    useRef: (init: unknown) => {
      if (!state.refs[state.refIdx]) {
        state.refs[state.refIdx] = { current: init };
      }
      return state.refs[state.refIdx++];
    },
    useEffect: (fn: () => void | (() => void)) => {
      state.effects.push(fn);
    },
  };
});

vi.mock('../state/store', () => ({
  usePracticeActions: () => ({
    upsertPracticeActivity: state.upsertPracticeActivity,
  }),
}));

const SessionDiscardContextRef = vi.hoisted(() => ({ value: null as unknown }));

import { SessionDiscardContext, usePracticeActivityTracker } from './usePracticeActivityTracker';

SessionDiscardContextRef.value = SessionDiscardContext;

describe('usePracticeActivityTracker SessionDiscardContext', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T12:00:00.000Z'));
    state.discardedRef.current = false;
    state.upsertPracticeActivity.mockClear();
    state.refs = [];
    state.refIdx = 0;
    state.cleanups = [];
    state.effects = [];
    state.windowListeners.clear();
    vi.stubGlobal('window', {
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      addEventListener: (name: string, fn: () => void) => {
        const set = state.windowListeners.get(name) ?? new Set();
        set.add(fn);
        state.windowListeners.set(name, set);
      },
      removeEventListener: (name: string, fn: () => void) => {
        state.windowListeners.get(name)?.delete(fn);
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('suppresses unmount and pagehide flush when SessionDiscardContext ref is true', () => {
    usePracticeActivityTracker({
      isActive: true,
      spec: {
        source: 'tab',
        category: 'tabs',
        itemId: 'tab-1',
        title: 'Test Tab',
        workoutId: 'wk-1',
      },
      getMetrics: () => ({ bpm: 90 }),
    });

    for (const eff of state.effects) {
      const cleanup = eff();
      if (typeof cleanup === 'function') state.cleanups.push(cleanup);
    }

    vi.advanceTimersByTime(10_000);
    state.discardedRef.current = true;
    for (const fn of state.windowListeners.get('pagehide') ?? []) fn();
    for (const cleanup of state.cleanups) cleanup();

    expect(state.upsertPracticeActivity).not.toHaveBeenCalled();
  });
});
