import { useSyncExternalStore } from 'react';
import type { AccentPreference, ThemePreference } from '../domain/types';

type AppearanceApi = Window['gtAppearance'];

const FALLBACK_PRESETS = {
  light: { scheme: 'light', accent: 'indigo' },
  dark: { scheme: 'dark', accent: 'indigo' },
  studio: { scheme: 'dark', accent: 'teal' },
  walnut: { scheme: 'dark', accent: 'copper' },
  manuscript: { scheme: 'light', accent: 'blue' },
} as const;

let fallbackSnapshot: ReturnType<AppearanceApi['getSnapshot']> = {
  preference: 'system',
  accent: 'default',
  resolvedScheme: 'dark',
  systemPrefersDark: true,
};

const fallbackAppearance: AppearanceApi = {
  getPreset(value: ThemePreference) {
    return FALLBACK_PRESETS[value === 'system' ? 'dark' : value];
  },
  getSnapshot: () => fallbackSnapshot,
  setPreference(preference: ThemePreference) {
    const preset = fallbackAppearance.getPreset(preference);
    fallbackSnapshot = { ...fallbackSnapshot, preference, resolvedScheme: preset.scheme };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('gt:theme-changed', { detail: preference }));
    }
  },
  setAccent(accent: AccentPreference) {
    fallbackSnapshot = { ...fallbackSnapshot, accent };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('gt:theme-changed', { detail: fallbackSnapshot.preference }));
    }
  },
};

export function getAppearance(): AppearanceApi {
  return typeof window !== 'undefined' && window.gtAppearance
    ? window.gtAppearance
    : fallbackAppearance;
}

function subscribe(notify: () => void) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('gt:theme-changed', notify);
  return () => window.removeEventListener('gt:theme-changed', notify);
}

export function useTheme() {
  const { getSnapshot, setPreference, setAccent } = getAppearance();
  const appearance = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { ...appearance, setPreference, setAccent };
}
