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

const invokeMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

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

function runWakeLockHarness(options?: { readonly defaultActive?: boolean }) {
  function WakeLockTestComponent() {
    return useWakeLock(options);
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
  let clickListeners: Set<() => void>;
  let keydownListeners: Set<() => void>;
  let visibilityState: DocumentVisibilityState;
  let requestMock: ReturnType<typeof vi.fn<() => Promise<FakeSentinel>>>;

  beforeEach(() => {
    visibilityListeners = new Set();
    clickListeners = new Set();
    keydownListeners = new Set();
    visibilityState = 'visible';
    requestMock = vi.fn();
    invokeMock.mockReset();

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
        if (type === 'click') clickListeners.add(cb);
        if (type === 'keydown') keydownListeners.add(cb);
      }),
      removeEventListener: vi.fn((type: string, cb: () => void) => {
        if (type === 'visibilitychange') visibilityListeners.delete(cb);
        if (type === 'click') clickListeners.delete(cb);
        if (type === 'keydown') keydownListeners.delete(cb);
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

  it('acquires wake lock automatically on mount when defaultActive is true and allows toggling off', async () => {
    const s1 = createFakeSentinel();
    const s2 = createFakeSentinel();
    requestMock.mockResolvedValueOnce(s1).mockResolvedValueOnce(s2);

    const hook = runWakeLockHarness({ defaultActive: true });
    await flushMicrotasks();

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);

    // User toggles OFF
    hook.toggle();
    await flushMicrotasks();
    expect(s1.release).toHaveBeenCalledTimes(1);
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(false);

    // Visibility return while toggled OFF does not re-acquire
    visibilityState = 'visible';
    for (const cb of visibilityListeners) cb();
    await flushMicrotasks();
    expect(requestMock).toHaveBeenCalledTimes(1);

    // User toggles back ON
    runWakeLockHarness({ defaultActive: true }).toggle();
    await flushMicrotasks();
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);
  });

  it('defers defaultActive acquisition when mounted hidden and acquires when visible', async () => {
    visibilityState = 'hidden';
    const s1 = createFakeSentinel();
    requestMock.mockResolvedValueOnce(s1);

    runWakeLockHarness({ defaultActive: true });
    await flushMicrotasks();
    expect(requestMock).not.toHaveBeenCalled();

    visibilityState = 'visible';
    for (const cb of visibilityListeners) cb();
    await flushMicrotasks();
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);
  });

  it('retries defaultActive acquisition on user gesture after initial rejection and lets first toggle click activate immediately', async () => {
    const s1 = createFakeSentinel();
    requestMock.mockRejectedValueOnce(new Error('NotAllowedError')).mockResolvedValueOnce(s1);

    runWakeLockHarness({ defaultActive: true });
    await flushMicrotasks();
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(false);
    expect(clickListeners.size).toBe(1);
    expect(keydownListeners.size).toBe(1);

    // Next user click anywhere retries acquisition and cleans up gesture listeners
    for (const cb of clickListeners) cb();
    await flushMicrotasks();
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);
    expect(clickListeners.size).toBe(0);
    expect(keydownListeners.size).toBe(0);

    // Fresh mount where initial request rejects, then user clicks Wake Lock toggle directly -> single click turns ON
    resetHookState();
    const s2 = createFakeSentinel();
    requestMock.mockRejectedValueOnce(new Error('NotAllowedError')).mockResolvedValueOnce(s2);
    const hook2 = runWakeLockHarness({ defaultActive: true });
    await flushMicrotasks();
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(false);

    hook2.toggle();
    await flushMicrotasks();
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);
    expect(clickListeners.size).toBe(0);
  });

  it('re-acquires cleanly across StrictMode effect cleanup and remount when defaultActive is true', async () => {
    const s1 = createFakeSentinel();
    requestMock.mockResolvedValueOnce(s1);

    runWakeLockHarness({ defaultActive: true });
    // Simulate StrictMode synchronous effect cleanup -> remount while refs persist
    for (const eff of hookState.effects) {
      eff.cleanup?.();
      eff.cleanup = undefined;
    }
    runWakeLockHarness({ defaultActive: true });
    await flushMicrotasks();

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(s1.release).not.toHaveBeenCalled();
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);
  });

  it('uses native iOS Tauri set_screen_wake_lock on mount when defaultActive is true and releases on toggle/unmount', async () => {
    invokeMock.mockResolvedValue(true);
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    const hook = runWakeLockHarness({ defaultActive: true });
    expect(hook.isSupported).toBe(true);

    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('set_screen_wake_lock', { enabled: true });
    });
    await flushMicrotasks();
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);

    // Toggle OFF releases native idle timer
    runWakeLockHarness({ defaultActive: true }).toggle();
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('set_screen_wake_lock', { enabled: false });
    });
    expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(false);

    // Toggle back ON, then unmount releases native idle timer
    runWakeLockHarness({ defaultActive: true }).toggle();
    await vi.waitFor(() => {
      expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);
    });
    invokeMock.mockClear();

    resetHookState();
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('set_screen_wake_lock', { enabled: false });
    });
  });

  it('serializes overlapping native iOS ON -> OFF -> ON toggles and preserves lock across multi-holder unmount', async () => {
    const firstNative = createDeferred<boolean>();
    invokeMock.mockReturnValueOnce(firstNative.promise).mockResolvedValue(true);
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    // Single holder ON -> OFF -> ON while first native IPC is still pending
    const hook = runWakeLockHarness();
    hook.toggle(); // ON #1
    hook.toggle(); // OFF
    hook.toggle(); // ON #2

    firstNative.resolve(true);
    await vi.waitFor(() => {
      expect(runWakeLockHarness().isActive).toBe(true);
    });
    await flushMicrotasks();

    // Must never send enabled: false while the latest holder wants the lock active
    expect(invokeMock).not.toHaveBeenCalledWith('set_screen_wake_lock', { enabled: false });

    // Simulate a second concurrent holder acquiring while Holder A unmounts
    const savedSlots = hookState.slots;
    const savedEffects = hookState.effects;
    hookState.slots = [];
    hookState.effects = [];
    const holderB = runWakeLockHarness({ defaultActive: true });
    await vi.waitFor(() => {
      expect(runWakeLockHarness({ defaultActive: true }).isActive).toBe(true);
    });

    // Unmount Holder A: Holder B still holds a lock so native enabled: false must NOT fire
    for (const eff of savedEffects) eff.cleanup?.();
    await flushMicrotasks();
    expect(invokeMock).not.toHaveBeenCalledWith('set_screen_wake_lock', { enabled: false });
    expect(holderB.isSupported).toBe(true);
    void savedSlots;

    // Unmount Holder B (last holder): now native enabled: false fires cleanly
    resetHookState();
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('set_screen_wake_lock', { enabled: false });
    });
  });

  it('does not fall through to navigator.wakeLock when native iOS returns false after unmount', async () => {
    const nativeReq = createDeferred<boolean>();
    invokeMock.mockReturnValueOnce(nativeReq.promise);
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
      wakeLock: { request: requestMock },
    });

    const hook = runWakeLockHarness();
    hook.toggle();
    // Unmount while native IPC is still in-flight
    resetHookState();
    nativeReq.resolve(false);
    await flushMicrotasks();

    expect(requestMock).not.toHaveBeenCalled();
  });
});
