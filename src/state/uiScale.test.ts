import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampUiScale,
  DEFAULT_UI_SCALE,
  formatUiScalePercent,
  getUiScaleSnapshot,
  hydrateUiScale,
  MAX_UI_SCALE,
  MIN_UI_SCALE,
  pauseUiScaleHudTimer,
  resetUiScale,
  resetUiScaleStoreForTests,
  resolveUiZoomShortcut,
  resumeUiScaleHudTimer,
  setUiScale,
  setWheelZoomEnabled,
  stepUiScale,
  zoomInUiScale,
  zoomOutUiScale,
} from './uiScale';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

function makeKeyEvent(
  overrides: Partial<
    Pick<
      KeyboardEvent,
      'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'defaultPrevented' | 'isComposing'
    >
  >,
): KeyboardEvent {
  return {
    key: '',
    code: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    isComposing: false,
    ...overrides,
  } as KeyboardEvent;
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

function installMockWindow(desktopEnabled: boolean): Storage {
  const storage = createMemoryStorage();
  const mockWin: Record<string, unknown> = {
    localStorage: storage,
    setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
  };
  if (desktopEnabled) {
    mockWin.__TAURI_INTERNALS__ = { invoke: invokeMock };
    mockWin.isTauri = true;
  }
  vi.stubGlobal('window', mockWin);
  return storage;
}

describe('uiScale math and shortcut resolution', () => {
  it('clamps and snaps arbitrary scale values to 5% increments within 75%–150%', () => {
    expect(clampUiScale(Number.NaN)).toBe(DEFAULT_UI_SCALE);
    expect(clampUiScale(Number.POSITIVE_INFINITY)).toBe(DEFAULT_UI_SCALE);
    expect(clampUiScale(0.2)).toBe(MIN_UI_SCALE);
    expect(clampUiScale(2.8)).toBe(MAX_UI_SCALE);
    expect(clampUiScale(1.14)).toBe(1.15);
    expect(clampUiScale(0.92)).toBe(0.9);
    expect(clampUiScale(1.25)).toBe(1.25);
  });

  it('steps cleanly and formats percentages', () => {
    expect(stepUiScale(1.0, 1)).toBe(1.05);
    expect(stepUiScale(1.0, -1)).toBe(0.95);
    expect(stepUiScale(MAX_UI_SCALE, 1)).toBe(MAX_UI_SCALE);
    expect(stepUiScale(MIN_UI_SCALE, -1)).toBe(MIN_UI_SCALE);
    expect(formatUiScalePercent(1.15)).toBe('115%');
    expect(formatUiScalePercent(0.8)).toBe('80%');
  });

  it('resolves Cmd/Ctrl zoom shortcuts including Shift+= and numpad keys while ignoring bare keys', () => {
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '=', ctrlKey: true }))).toBe('in');
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '+', shiftKey: true, metaKey: true }))).toBe('in');
    expect(resolveUiZoomShortcut(makeKeyEvent({ code: 'NumpadAdd', ctrlKey: true }))).toBe('in');
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '-', metaKey: true }))).toBe('out');
    expect(resolveUiZoomShortcut(makeKeyEvent({ code: 'NumpadSubtract', ctrlKey: true }))).toBe('out');
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '0', ctrlKey: true }))).toBe('reset');
    expect(resolveUiZoomShortcut(makeKeyEvent({ code: 'Numpad0', metaKey: true }))).toBe('reset');

    // Bare keys (used by Song Studio timeline zoom) must never match.
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '+' }))).toBeNull();
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '-' }))).toBeNull();
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '0' }))).toBeNull();
    // Alt-modified or Shift+0 must be ignored.
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '=', ctrlKey: true, altKey: true }))).toBeNull();
    expect(resolveUiZoomShortcut(makeKeyEvent({ key: '0', ctrlKey: true, shiftKey: true }))).toBeNull();
  });
});

async function flushAsync(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

describe('uiScale desktop store and Tauri IPC sync', () => {
  let storage: Storage;

  beforeEach(async () => {
    await import('@tauri-apps/api/core');
    invokeMock.mockReset();
    storage = installMockWindow(true);
    resetUiScaleStoreForTests();
  });

  afterEach(() => {
    resetUiScaleStoreForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('reports unsupported in web browser runtime and avoids Tauri IPC', async () => {
    installMockWindow(false);
    resetUiScaleStoreForTests();

    expect(getUiScaleSnapshot().isSupported).toBe(false);
    await hydrateUiScale();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('hydrates persisted preferences from Rust backend on desktop startup', async () => {
    invokeMock.mockResolvedValueOnce({ uiScale: 1.25, wheelZoomEnabled: false });

    await hydrateUiScale();

    expect(invokeMock).toHaveBeenCalledWith('get_ui_scale_prefs');
    expect(getUiScaleSnapshot().scale).toBe(1.25);
    expect(getUiScaleSnapshot().wheelZoomEnabled).toBe(false);
    expect(storage.getItem('gt:ui-scale')).toBe('1.25');
    expect(storage.getItem('gt:ui-wheel-zoom')).toBe('false');
  });

  it('ignores stale hydration responses if the user already changed scale', async () => {
    let resolveHydrate!: (value: { uiScale: number; wheelZoomEnabled: boolean }) => void;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'get_ui_scale_prefs') {
        return new Promise((resolve) => {
          resolveHydrate = resolve;
        });
      }
      return Promise.resolve({ uiScale: 1.15, wheelZoomEnabled: true });
    });

    const hydrationPromise = hydrateUiScale();
    setUiScale(1.15);
    await vi.waitFor(() => {
      expect(typeof resolveHydrate).toBe('function');
    });
    resolveHydrate({ uiScale: 0.85, wheelZoomEnabled: false });
    await hydrationPromise;

    expect(getUiScaleSnapshot().scale).toBe(1.15);
    expect(getUiScaleSnapshot().wheelZoomEnabled).toBe(true);
  });

  it('flashes HUD on zoom shortcuts, auto-dismisses it, and syncs latest prefs via IPC', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    invokeMock.mockResolvedValue({ uiScale: 1.05, wheelZoomEnabled: true });

    zoomInUiScale();
    expect(getUiScaleSnapshot().scale).toBe(1.05);
    expect(getUiScaleSnapshot().hudVisible).toBe(true);

    await flushAsync();
    expect(invokeMock).toHaveBeenCalledWith('set_ui_scale_prefs', {
      uiScale: 1.05,
      wheelZoomEnabled: true,
    });

    await vi.advanceTimersByTimeAsync(1800);
    expect(getUiScaleSnapshot().hudVisible).toBe(false);

    zoomOutUiScale();
    expect(getUiScaleSnapshot().scale).toBe(1.0);
    expect(getUiScaleSnapshot().hudVisible).toBe(true);

    pauseUiScaleHudTimer();
    await vi.advanceTimersByTimeAsync(2500);
    expect(getUiScaleSnapshot().hudVisible).toBe(true);
    resumeUiScaleHudTimer();
    await vi.advanceTimersByTimeAsync(1800);
    expect(getUiScaleSnapshot().hudVisible).toBe(false);

    setWheelZoomEnabled(false);
    expect(getUiScaleSnapshot().wheelZoomEnabled).toBe(false);

    resetUiScale({ showHud: false });
    expect(getUiScaleSnapshot().scale).toBe(1.0);
  });
});
