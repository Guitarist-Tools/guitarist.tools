import { afterEach, describe, expect, it, vi } from 'vitest';

const activeSubscriptions: Array<{
  unsubscribe: () => void;
  getSnapshot: () => unknown;
  notified: number;
}> = [];

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useSyncExternalStore: <T,>(
      subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ): T => {
      const entry = { unsubscribe: () => {}, getSnapshot, notified: 0 };
      entry.unsubscribe = subscribe(() => {
        entry.notified += 1;
      });
      activeSubscriptions.push(entry);
      return getSnapshot();
    },
  };
});

import { getAppearance, useFretMarkers, useTheme } from './useTheme';

function resetFallbackAppearance() {
  const api = getAppearance();
  api.setPreference('system');
  api.setAccent('default');
  api.setFretMarkers('dots');
}

describe('getAppearance fallback and marker subscriptions', () => {
  afterEach(() => {
    for (const sub of activeSubscriptions.splice(0)) {
      sub.unsubscribe();
    }
    vi.unstubAllGlobals();
    resetFallbackAppearance();
  });

  it('provides a safe in-memory fallback when window.gtAppearance is unavailable', () => {
    const api = getAppearance();
    expect(api.getPreset('manuscript')).toEqual({ scheme: 'light', accent: 'blue' });
    expect(api.getPreset('walnut')).toEqual({ scheme: 'dark', accent: 'copper' });

    api.setPreference('studio');
    api.setAccent('teal');
    api.setFretMarkers('triangles');
    expect(api.getSnapshot()).toMatchObject({
      preference: 'studio',
      accent: 'teal',
      fretMarkers: 'triangles',
      resolvedScheme: 'dark',
    });
  });

  it('dispatches gt:fret-markers-changed without firing gt:theme-changed and skips no-op updates', () => {
    const fakeWindow = new EventTarget();
    vi.stubGlobal('window', fakeWindow);

    const onTheme = vi.fn();
    const onMarkers = vi.fn();
    fakeWindow.addEventListener('gt:theme-changed', onTheme);
    fakeWindow.addEventListener('gt:fret-markers-changed', onMarkers);

    const api = getAppearance();
    api.setFretMarkers('bars');
    expect(onMarkers).toHaveBeenCalledTimes(1);
    expect(onTheme).not.toHaveBeenCalled();

    // Setting the same style again is a no-op.
    api.setFretMarkers('bars');
    expect(onMarkers).toHaveBeenCalledTimes(1);
    expect(onTheme).not.toHaveBeenCalled();

    api.setPreference('studio');
    api.setAccent('copper');
    expect(onTheme).toHaveBeenCalledTimes(2);
    expect(onMarkers).toHaveBeenCalledTimes(1);
  });

  it('updates useFretMarkers only on marker changes and keeps useTheme isolated from marker events', () => {
    const fakeWindow = new EventTarget();
    vi.stubGlobal('window', fakeWindow);

    const initialMarkers = useFretMarkers();
    const markerSub = activeSubscriptions[0];
    const initialTheme = useTheme();
    const themeSub = activeSubscriptions[1];

    expect(initialMarkers).toBe('dots');
    expect(initialTheme.preference).toBe('system');

    const api = getAppearance();
    api.setFretMarkers('sideDots');
    expect(markerSub?.notified).toBe(1);
    expect(markerSub?.getSnapshot()).toBe('sideDots');
    expect(themeSub?.notified).toBe(0);

    api.setPreference('walnut');
    api.setAccent('blue');
    expect(themeSub?.notified).toBe(2);
    expect(markerSub?.notified).toBe(1);
    expect(markerSub?.getSnapshot()).toBe('sideDots');
  });
});
