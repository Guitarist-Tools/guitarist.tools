import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
}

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
        hookState.slots[idx] = resolved;
      };
      return [hookState.slots[idx] as T, setState] as const;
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
  };
});

import { useWakeLock } from './useWakeLock';

interface FakeSentinel {
  released: boolean;
  release: ReturnType<typeof vi.fn<() => Promise<void>>>;
  addEventListener: ReturnType<typeof vi.fn<(type: 'release', listener: () => void) => void>>;
  emitRelease: () => void;
}

function createFakeSentinel(): FakeSentinel {
  const listeners = new Set<() => void>();
  const sentinel: FakeSentinel = {
    released: false,
    release: vi.fn(async () => {
      sentinel.released = true;
    }),
    addEventListener: vi.fn((_type: 'release', listener: () => void) => {
      listeners.add(listener);
    }),
    emitRelease: () => {
      sentinel.released = true;
      for (const listener of listeners) {
        listener();
      }
    },
  };
  return sentinel;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

function runWakeLockHarness() {
  function WakeLockTestComponent() {
    return useWakeLock();
  }
  hookState.index = 0;
  hookState.effectIndex = 0;
  const result = WakeLockTestComponent();
  for (const eff of hookState.effects) {
    if (eff.cleanup === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return result;
}

describe('useWakeLock', () => {
  let visibilityListeners: Set<() => void>;
  let visibilityState: DocumentVisibilityState;
  let requestMock: ReturnType<typeof vi.fn<() => Promise<FakeSentinel>>>;

  beforeEach(() => {
    visibilityListeners = new Set();
    visibilityState = 'visible';
    requestMock = vi.fn();

    vi.stubGlobal('navigator', {
      wakeLock: {
        request: requestMock,
      },
    });
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: vi.fn((type: string, cb: () => void) => {
        if (type === 'visibilitychange') visibilityListeners.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        if (type === 'visibilitychange') visibilityListeners.delete(cb);
      }),
    });
  });

  afterEach(() => {
    resetHookState();
    vi.unstubAllGlobals();
  });

  it('releases the stale sentinel on ON -> OFF -> ON overlapping wakeLock requests', async () => {
    const firstReq = createDeferred<FakeSentinel>();
    const secondReq = createDeferred<FakeSentinel>();
    requestMock.mockReturnValueOnce(firstReq.promise).mockReturnValueOnce(secondReq.promise);

    const s1 = createFakeSentinel();
    const s2 = createFakeSentinel();

    const hook = runWakeLockHarness();
    // ON -> OFF -> ON while first request is still pending
    hook.toggle();
    hook.toggle();
    hook.toggle();

    expect(requestMock).toHaveBeenCalledTimes(2);

    // Resolve the stale first request before the second
    firstReq.resolve(s1);
    await flushMicrotasks();

    expect(s1.release).toHaveBeenCalledTimes(1);
    expect(s1.addEventListener).not.toHaveBeenCalled();

    // Resolve the latest request
    secondReq.resolve(s2);
    await flushMicrotasks();

    expect(s2.release).not.toHaveBeenCalled();
    expect(runWakeLockHarness().isActive).toBe(true);
  });

  it('releases the stale sentinel when visibilitychange overlaps a pending request (including reverse resolution)', async () => {
    const firstReq = createDeferred<FakeSentinel>();
    const secondReq = createDeferred<FakeSentinel>();
    requestMock.mockReturnValueOnce(firstReq.promise).mockReturnValueOnce(secondReq.promise);

    const s1 = createFakeSentinel();
    const s2 = createFakeSentinel();

    const hook = runWakeLockHarness();
    hook.toggle(); // Starts first request; sentinelRef is still null

    // Trigger visibilitychange while first request is pending
    visibilityState = 'visible';
    for (const cb of visibilityListeners) cb();

    expect(requestMock).toHaveBeenCalledTimes(2);

    // Resolve second (latest) request first, then stale first request
    secondReq.resolve(s2);
    await flushMicrotasks();
    expect(runWakeLockHarness().isActive).toBe(true);

    firstReq.resolve(s1);
    await flushMicrotasks();

    expect(s1.release).toHaveBeenCalledTimes(1);
    expect(s2.release).not.toHaveBeenCalled();
    expect(runWakeLockHarness().isActive).toBe(true);
  });

  it('ignores stale release events from a superseded sentinel so active state stays intact', async () => {
    const firstReq = createDeferred<FakeSentinel>();
    const secondReq = createDeferred<FakeSentinel>();
    requestMock.mockReturnValueOnce(firstReq.promise).mockReturnValueOnce(secondReq.promise);

    const s1 = createFakeSentinel();
    const s2 = createFakeSentinel();

    const hook = runWakeLockHarness();
    hook.toggle();
    firstReq.resolve(s1);
    await flushMicrotasks();
    expect(runWakeLockHarness().isActive).toBe(true);

    // Toggle OFF then ON to acquire s2
    hook.toggle();
    hook.toggle();
    secondReq.resolve(s2);
    await flushMicrotasks();

    expect(s1.release).toHaveBeenCalledTimes(1);
    expect(runWakeLockHarness().isActive).toBe(true);

    // Late/stale 'release' event dispatched by s1 must not clear s2 or flip isActive
    s1.emitRelease();
    expect(runWakeLockHarness().isActive).toBe(true);

    // Actual 'release' event from active s2 does flip isActive to false
    s2.emitRelease();
    expect(runWakeLockHarness().isActive).toBe(false);
  });

  it('releases active sentinel on unmount and immediately releases any sentinel resolving after unmount', async () => {
    const activeReq = createDeferred<FakeSentinel>();
    requestMock.mockReturnValueOnce(activeReq.promise);
    const activeSentinel = createFakeSentinel();

    const hook = runWakeLockHarness();
    hook.toggle();
    activeReq.resolve(activeSentinel);
    await flushMicrotasks();
    expect(runWakeLockHarness().isActive).toBe(true);

    // Unmount
    resetHookState();
    await flushMicrotasks();
    expect(activeSentinel.release).toHaveBeenCalledTimes(1);

    // Second mount: unmount while request is still pending
    const pendingReq = createDeferred<FakeSentinel>();
    requestMock.mockReturnValueOnce(pendingReq.promise);
    const pendingSentinel = createFakeSentinel();

    const hook2 = runWakeLockHarness();
    hook2.toggle();
    resetHookState();

    pendingReq.resolve(pendingSentinel);
    await flushMicrotasks();
    expect(pendingSentinel.release).toHaveBeenCalledTimes(1);
  });

  it('does not flip isActive to false if a superseded request rejects after a newer request succeeded', async () => {
    const firstReq = createDeferred<FakeSentinel>();
    const secondReq = createDeferred<FakeSentinel>();
    requestMock.mockReturnValueOnce(firstReq.promise).mockReturnValueOnce(secondReq.promise);

    const s2 = createFakeSentinel();

    const hook = runWakeLockHarness();
    hook.toggle(); // request 1
    hook.toggle(); // off
    hook.toggle(); // request 2

    secondReq.resolve(s2);
    await flushMicrotasks();
    expect(runWakeLockHarness().isActive).toBe(true);

    firstReq.reject(new Error('NotAllowedError'));
    await flushMicrotasks();
    expect(runWakeLockHarness().isActive).toBe(true);
    expect(s2.release).not.toHaveBeenCalled();
  });

  it('ignores already-released sentinels and re-acquires on visibilitychange when sentinel.released is true', async () => {
    const releasedSentinel = createFakeSentinel();
    releasedSentinel.released = true;
    const freshSentinel = createFakeSentinel();
    const reacquiredSentinel = createFakeSentinel();

    requestMock
      .mockResolvedValueOnce(releasedSentinel)
      .mockResolvedValueOnce(freshSentinel)
      .mockResolvedValueOnce(reacquiredSentinel);

    const hook = runWakeLockHarness();
    hook.toggle();
    await flushMicrotasks();

    // Already-released sentinel must not mark wake lock active
    expect(runWakeLockHarness().isActive).toBe(false);
    expect(releasedSentinel.addEventListener).not.toHaveBeenCalled();

    // Visibility return re-acquires fresh sentinel
    visibilityState = 'visible';
    for (const cb of visibilityListeners) cb();
    await flushMicrotasks();
    expect(runWakeLockHarness().isActive).toBe(true);

    // Simulate OS marking sentinel.released=true without firing event, then returning visible
    freshSentinel.released = true;
    for (const cb of visibilityListeners) cb();
    await flushMicrotasks();

    expect(requestMock).toHaveBeenCalledTimes(3);
    expect(runWakeLockHarness().isActive).toBe(true);
  });
});
