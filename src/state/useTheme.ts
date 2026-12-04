import { useCallback, useEffect, useState } from 'react';
import type { ThemePreference } from '../domain/types';

const THEME_KEY = 'color-scheme';
const THEME_EVENT = 'gt:theme-changed';

function readStoredTheme(): ThemePreference {
  try {
    const val = window.localStorage.getItem(THEME_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // Ignore storage failures.
  }
  return 'system';
}

function syncMetaColorScheme(pref: ThemePreference): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = pref === 'system' ? 'light dark' : pref;
  }
}

/** Tri-state theme hook synced directly with `<meta name="color-scheme">` and cross-tab storage. */
export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => readStoredTheme());
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches,
  );

  useEffect(() => {
    syncMetaColorScheme(preference);
  }, [preference]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);

    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_KEY) {
        const next = readStoredTheme();
        setPreferenceState(next);
        syncMetaColorScheme(next);
      }
    };
    const onThemeEvent = (e: Event) => {
      const next = (e as CustomEvent<ThemePreference>).detail ?? readStoredTheme();
      setPreferenceState(next);
      syncMetaColorScheme(next);
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(THEME_EVENT, onThemeEvent);

    return () => {
      mq.removeEventListener('change', onChange);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(THEME_EVENT, onThemeEvent);
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    syncMetaColorScheme(next);
    try {
      if (next === 'system') {
        window.localStorage.removeItem(THEME_KEY);
      } else {
        window.localStorage.setItem(THEME_KEY, next);
      }
    } catch {
      // Theme still applies to current session even if storage is blocked.
    }
    window.dispatchEvent(new CustomEvent<ThemePreference>(THEME_EVENT, { detail: next }));
  }, []);

  const resolvedScheme: 'light' | 'dark' =
    preference === 'system' ? (systemPrefersDark ? 'dark' : 'light') : preference;

  return { preference, resolvedScheme, systemPrefersDark, setPreference };
}
