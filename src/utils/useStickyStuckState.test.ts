import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookRuntime = {
  state: false,
  effects: [] as Array<() => void | (() => void)>,
};

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      hookRuntime.state = Boolean(typeof initial === 'function' ? (initial as () => T)() : initial);
      const setState = (next: T | ((prev: T) => T)) => {
        const resolved =
          typeof next === 'function' ? (next as (prev: T) => T)(hookRuntime.state as unknown as T) : next;
        hookRuntime.state = Boolean(resolved);
      };
      return [hookRuntime.state as unknown as T, setState] as const;
    },
    useEffect: (fn: () => void | (() => void)) => {
      hookRuntime.effects.push(fn);
    },
  };
});

import { useStickyStuckState } from './useStickyStuckState';

interface ObserverRecord {
  readonly callback: IntersectionObserverCallback;
  readonly options?: IntersectionObserverInit;
  readonly disconnect: ReturnType<typeof vi.fn>;
  readonly observe: ReturnType<typeof vi.fn>;
}

describe('useStickyStuckState', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origIO = globalThis.IntersectionObserver;
  const origGetComputedStyle = globalThis.getComputedStyle;
  const origCSS = globalThis.CSS;

  let observers: ObserverRecord[];
  let resizeListeners: Set<EventListenerOrEventListenerObject>;
  let currentTopPx: string;

  beforeEach(() => {
    hookRuntime.state = false;
    hookRuntime.effects = [];
    observers = [];
    resizeListeners = new Set();
    currentTopPx = '63px';

    class MockIntersectionObserver {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
      takeRecords = vi.fn(() => []);
      root = null;
      rootMargin = '';
      thresholds: number[] = [];
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.rootMargin = options?.rootMargin ?? '';
        observers.push({ callback, options, disconnect: this.disconnect, observe: this.observe });
      }
    }

    (globalThis as Record<string, unknown>).document = {
      body: {},
      documentElement: {},
    };
    (globalThis as Record<string, unknown>).window = {
      addEventListener: vi.fn((event: string, listener: EventListenerOrEventListenerObject) => {
        if (event === 'resize') resizeListeners.add(listener);
      }),
      removeEventListener: vi.fn((event: string, listener: EventListenerOrEventListenerObject) => {
        if (event === 'resize') resizeListeners.delete(listener);
      }),
    };
    (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;
    (globalThis as Record<string, unknown>).getComputedStyle = vi.fn(() => ({
      top: currentTopPx,
      overflowY: 'visible',
    }));
    (globalThis as Record<string, unknown>).CSS = { supports: () => false };
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).document = origDocument;
    (globalThis as Record<string, unknown>).IntersectionObserver = origIO;
    (globalThis as Record<string, unknown>).getComputedStyle = origGetComputedStyle;
    (globalThis as Record<string, unknown>).CSS = origCSS;
  });

  it('uses entry.rootBounds.top without double-counting topOffset and cleans up on resize/unmount', () => {
    const host = { parentElement: null } as unknown as HTMLElement;
    useStickyStuckState({ current: host });

    expect(hookRuntime.effects).toHaveLength(1);
    const cleanup = hookRuntime.effects[0]!();

    expect(observers).toHaveLength(1);
    expect(observers[0]!.options?.rootMargin).toBe('-64px 0px 0px 0px');
    expect(observers[0]!.observe).toHaveBeenCalledWith(host);
    expect(resizeListeners.size).toBe(1);

    // rootBounds.top is already inset by rootMargin (-64px -> top: 64).
    // A bar at y=80 (below 64) must NOT be considered stuck (would fail if rootTop + topOffset + 1 = 128).
    observers[0]!.callback(
      [
        {
          intersectionRatio: 0.9,
          rootBounds: { top: 64 } as DOMRectReadOnly,
          boundingClientRect: { top: 80 } as DOMRectReadOnly,
        } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
    expect(hookRuntime.state).toBe(false);

    // A bar pinned at y=63 (<= rootBounds.top 64) IS stuck.
    observers[0]!.callback(
      [
        {
          intersectionRatio: 0.9,
          rootBounds: { top: 64 } as DOMRectReadOnly,
          boundingClientRect: { top: 63 } as DOMRectReadOnly,
        } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
    expect(hookRuntime.state).toBe(true);

    // Orientation / resize change updates top offset -> disconnects previous observer and re-observes.
    currentTopPx = '4px';
    for (const listener of resizeListeners) {
      if (typeof listener === 'function') listener(new Event('resize'));
    }
    expect(observers[0]!.disconnect).toHaveBeenCalledTimes(1);
    expect(observers).toHaveLength(2);
    expect(observers[1]!.options?.rootMargin).toBe('-5px 0px 0px 0px');

    // Unmount disconnects active observer and removes resize listener.
    if (typeof cleanup === 'function') cleanup();
    expect(observers[1]!.disconnect).toHaveBeenCalledTimes(1);
    expect(resizeListeners.size).toBe(0);
  });
});
