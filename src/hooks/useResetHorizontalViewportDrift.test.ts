import { afterEach, describe, expect, it, vi } from 'vitest';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const hookRt = { effects: [] as EffectEntry[], index: 0 };

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  return next.some((value, i) => !Object.is(value, prev[i]));
}

vi.mock('react', () => ({
  useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
    const idx = hookRt.index++;
    const existing = hookRt.effects[idx];
    if (!existing) {
      hookRt.effects[idx] = { fn, deps };
      return;
    }
    if (depsChanged(existing.deps, deps)) {
      existing.cleanup?.();
      hookRt.effects[idx] = { fn, deps };
    }
  },
}));

import {
  resetHorizontalViewportDriftIfUnzoomed,
  useResetHorizontalViewportDrift,
} from './useResetHorizontalViewportDrift';

function TestDriftHost(dependencyKey: string) {
  useResetHorizontalViewportDrift(dependencyKey);
}

function runHook(dependencyKey: string) {
  hookRt.index = 0;
  TestDriftHost(dependencyKey);
  for (const eff of hookRt.effects) {
    if (eff.cleanup === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
}

function unmountHook() {
  for (const eff of hookRt.effects) {
    eff.cleanup?.();
  }
  hookRt.effects = [];
  hookRt.index = 0;
}

describe('resetHorizontalViewportDriftIfUnzoomed', () => {
  afterEach(() => {
    unmountHook();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubViewport(opts: {
    scrollX: number;
    scrollY?: number;
    innerWidth: number;
    clientWidth?: number;
    scrollWidth: number;
    scale?: number;
    throwOnOptions?: boolean;
  }) {
    const scrollTo = vi.fn((arg1: unknown) => {
      if (opts.throwOnOptions && typeof arg1 === 'object' && arg1 !== null) {
        throw new TypeError('unsupported ScrollToOptions');
      }
    });
    vi.stubGlobal('window', {
      scrollX: opts.scrollX,
      scrollY: opts.scrollY ?? 48,
      innerWidth: opts.innerWidth,
      visualViewport: { scale: opts.scale ?? 1 },
      scrollTo,
    });
    vi.stubGlobal('document', {
      documentElement: {
        scrollWidth: opts.scrollWidth,
        clientWidth: opts.clientWidth ?? opts.innerWidth,
      },
    });
    return scrollTo;
  }

  it('snaps stray horizontal scroll back to 0 while preserving scrollY when unzoomed and non-overflowing', () => {
    const scrollTo = stubViewport({
      scrollX: 165,
      scrollY: 72,
      innerWidth: 402,
      scrollWidth: 402,
      scale: 1,
    });

    expect(resetHorizontalViewportDriftIfUnzoomed()).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith({ top: 72, left: 0, behavior: 'instant' });
  });

  it('is a no-op when scrollX is already 0', () => {
    const scrollTo = stubViewport({
      scrollX: 0,
      scrollY: 32,
      innerWidth: 402,
      scrollWidth: 402,
    });

    expect(resetHorizontalViewportDriftIfUnzoomed()).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('falls back to numeric window.scrollTo(0, scrollY) if ScrollToOptions throws', () => {
    const scrollTo = stubViewport({
      scrollX: 80,
      scrollY: 96,
      innerWidth: 393,
      scrollWidth: 393,
      throwOnOptions: true,
    });

    expect(resetHorizontalViewportDriftIfUnzoomed()).toBe(true);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith(0, 96);
  });

  it('does not interfere when user is pinch-zoomed', () => {
    const scrollTo = stubViewport({
      scrollX: 120,
      scrollY: 40,
      innerWidth: 402,
      scrollWidth: 402,
      scale: 1.5,
    });

    expect(resetHorizontalViewportDriftIfUnzoomed()).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('does not clip away genuine horizontal document overflow', () => {
    const scrollTo = stubViewport({
      scrollX: 120,
      scrollY: 40,
      innerWidth: 402,
      scrollWidth: 640,
      scale: 1,
    });

    expect(resetHorizontalViewportDriftIfUnzoomed()).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('uses clientWidth rather than innerWidth so classic vertical scrollbars do not mask genuine overflow', () => {
    const scrollTo = stubViewport({
      scrollX: 10,
      scrollY: 20,
      innerWidth: 1200,
      clientWidth: 1185,
      scrollWidth: 1195,
      scale: 1,
    });

    expect(resetHorizontalViewportDriftIfUnzoomed()).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('useResetHorizontalViewportDrift lifecycle', () => {
  afterEach(() => {
    unmountHook();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubEventEnvironment() {
    const winListeners = new Map<string, Set<() => void>>();
    const vvListeners = new Map<string, Set<() => void>>();
    const docListeners = new Map<string, Set<() => void>>();
    const rafCallbacks = new Map<number, () => void>();
    const timerCallbacks = new Map<number, () => void>();
    let nextRafId = 1;
    let nextTimerId = 1;

    const state = {
      scrollX: 0,
      scrollY: 50,
      hidden: false,
    };

    const scrollTo = vi.fn(() => {
      state.scrollX = 0;
    });

    const addTo = (map: Map<string, Set<() => void>>, type: string, cb: () => void) => {
      let set = map.get(type);
      if (!set) {
        set = new Set();
        map.set(type, set);
      }
      set.add(cb);
    };
    const removeFrom = (map: Map<string, Set<() => void>>, type: string, cb: () => void) => {
      map.get(type)?.delete(cb);
    };

    const winAdd = vi.fn((type: string, cb: () => void) => addTo(winListeners, type, cb));
    const winRemove = vi.fn((type: string, cb: () => void) => removeFrom(winListeners, type, cb));
    const vvAdd = vi.fn((type: string, cb: () => void) => addTo(vvListeners, type, cb));
    const vvRemove = vi.fn((type: string, cb: () => void) => removeFrom(vvListeners, type, cb));
    const docAdd = vi.fn((type: string, cb: () => void) => addTo(docListeners, type, cb));
    const docRemove = vi.fn((type: string, cb: () => void) => removeFrom(docListeners, type, cb));

    const requestAnimationFrame = vi.fn((cb: () => void) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    const cancelAnimationFrame = vi.fn((id: number) => {
      rafCallbacks.delete(id);
    });
    const setTimeoutSpy = vi.fn((cb: () => void) => {
      const id = nextTimerId++;
      timerCallbacks.set(id, cb);
      return id;
    });
    const clearTimeoutSpy = vi.fn((id: number) => {
      timerCallbacks.delete(id);
    });

    const visualViewport = {
      scale: 1,
      addEventListener: vvAdd,
      removeEventListener: vvRemove,
    };

    vi.stubGlobal('window', {
      get scrollX() {
        return state.scrollX;
      },
      get scrollY() {
        return state.scrollY;
      },
      innerWidth: 402,
      visualViewport,
      scrollTo,
      addEventListener: winAdd,
      removeEventListener: winRemove,
      requestAnimationFrame,
      cancelAnimationFrame,
      setTimeout: setTimeoutSpy,
      clearTimeout: clearTimeoutSpy,
    });
    vi.stubGlobal('document', {
      get hidden() {
        return state.hidden;
      },
      documentElement: {
        scrollWidth: 402,
        clientWidth: 402,
      },
      addEventListener: docAdd,
      removeEventListener: docRemove,
    });

    return {
      state,
      scrollTo,
      winListeners,
      vvListeners,
      docListeners,
      winAdd,
      winRemove,
      vvAdd,
      vvRemove,
      docAdd,
      docRemove,
      rafCallbacks,
      timerCallbacks,
      cancelAnimationFrame,
      clearTimeoutSpy,
      emitWindow: (type: string) => winListeners.get(type)?.forEach((cb) => cb()),
      emitVisualViewport: (type: string) => vvListeners.get(type)?.forEach((cb) => cb()),
      emitDocument: (type: string) => docListeners.get(type)?.forEach((cb) => cb()),
      flushRafs: () => {
        const entries = Array.from(rafCallbacks.entries());
        rafCallbacks.clear();
        entries.forEach(([, cb]) => cb());
      },
      flushTimers: () => {
        const entries = Array.from(timerCallbacks.entries());
        timerCallbacks.clear();
        entries.forEach(([, cb]) => cb());
      },
    };
  }

  it('registers all listeners once, handles events/timers/visibility gating, keeps listeners across route changes, and cleans up on unmount', () => {
    const env = stubEventEnvironment();
    runHook('/session/w1?step=1');

    expect(env.winAdd).toHaveBeenCalledTimes(4);
    expect(env.vvAdd).toHaveBeenCalledTimes(1);
    expect(env.docAdd).toHaveBeenCalledTimes(1);

    // Route query update should re-check drift without tearing down global listeners
    env.state.scrollX = 90;
    runHook('/session/w1?step=2');
    expect(env.scrollTo).toHaveBeenCalledWith({ top: 50, left: 0, behavior: 'instant' });
    expect(env.winRemove).not.toHaveBeenCalled();
    expect(env.winAdd).toHaveBeenCalledTimes(4);
    env.scrollTo.mockClear();

    // Scroll event snaps immediately
    env.state.scrollX = 140;
    env.emitWindow('scroll');
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    env.scrollTo.mockClear();

    // Orientation / resize / focusout / visualViewport schedule immediate, rAF, and settle timer checks
    env.state.scrollX = 165;
    env.emitWindow('orientationchange');
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    env.state.scrollX = 80;
    env.flushRafs();
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    env.state.scrollX = 40;
    env.flushTimers();
    expect(env.scrollTo).toHaveBeenCalledTimes(3);
    env.scrollTo.mockClear();

    // visualViewport resize and focusout also trigger recovery
    env.state.scrollX = 50;
    env.emitVisualViewport('resize');
    expect(env.scrollTo).toHaveBeenCalledTimes(1);
    env.state.scrollX = 55;
    env.emitWindow('focusout');
    expect(env.scrollTo).toHaveBeenCalledTimes(2);
    env.scrollTo.mockClear();

    // visibilitychange is ignored while hidden, runs when visible again
    env.state.hidden = true;
    env.state.scrollX = 60;
    env.emitDocument('visibilitychange');
    expect(env.scrollTo).not.toHaveBeenCalled();

    env.state.hidden = false;
    env.emitDocument('visibilitychange');
    expect(env.scrollTo).toHaveBeenCalledTimes(1);

    // Unmount removes all listeners and cancels any pending rAF / settle timer
    expect(env.rafCallbacks.size).toBeGreaterThan(0);
    expect(env.timerCallbacks.size).toBeGreaterThan(0);
    unmountHook();

    expect(env.winRemove).toHaveBeenCalledTimes(4);
    expect(env.vvRemove).toHaveBeenCalledTimes(1);
    expect(env.docRemove).toHaveBeenCalledTimes(1);
    expect(env.cancelAnimationFrame).toHaveBeenCalled();
    expect(env.clearTimeoutSpy).toHaveBeenCalled();
    expect(env.rafCallbacks.size).toBe(0);
    expect(env.timerCallbacks.size).toBe(0);
  });
});
