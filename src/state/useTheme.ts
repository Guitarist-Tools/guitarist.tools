import { useSyncExternalStore } from 'react';
import type { FretMarkerStyle, ThemePreference } from '../domain/types';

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
  fretMarkers: 'dots',
  resolvedScheme: 'dark',
  systemPrefersDark: true,
};

function updateFallback(changes: Partial<typeof fallbackSnapshot>) {
  if ('fretMarkers' in changes && fallbackSnapshot.fretMarkers === changes.fretMarkers) return;
  fallbackSnapshot = { ...fallbackSnapshot, ...changes };
  if (typeof window === 'undefined') return;
  if ('fretMarkers' in changes) {
    window.dispatchEvent(new Event('gt:fret-markers-changed'));
  } else {
    window.dispatchEvent(new CustomEvent('gt:theme-changed', { detail: fallbackSnapshot.preference }));
  }
}

const fallbackAppearance: AppearanceApi = {
  getPreset(value: ThemePreference) {
    return FALLBACK_PRESETS[value === 'system' ? 'dark' : value];
  },
  getSnapshot: () => fallbackSnapshot,
  setPreference(preference) {
    const preset = fallbackAppearance.getPreset(preference);
    updateFallback({ preference, resolvedScheme: preset.scheme });
  },
  setAccent: (accent) => updateFallback({ accent }),
  setFretMarkers: (fretMarkers) => updateFallback({ fretMarkers }),
};

export function getAppearance(): AppearanceApi {
  return typeof window !== 'undefined' && window.gtAppearance
    ? window.gtAppearance
    : fallbackAppearance;
}

function subscribeTheme(notify: () => void) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('gt:theme-changed', notify);
  return () => window.removeEventListener('gt:theme-changed', notify);
}

function subscribeFretMarkers(notify: () => void) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('gt:fret-markers-changed', notify);
  return () => window.removeEventListener('gt:fret-markers-changed', notify);
}

function getFretMarkersSnapshot(): FretMarkerStyle {
  return getAppearance().getSnapshot().fretMarkers;
}

/** Subscribes to theme and accent changes without re-rendering on fretboard marker updates. */
export function useTheme() {
  const { getSnapshot, setPreference, setAccent } = getAppearance();
  const { preference, accent, resolvedScheme, systemPrefersDark } = useSyncExternalStore(
    subscribeTheme,
    getSnapshot,
    getSnapshot,
  );
  return { preference, accent, resolvedScheme, systemPrefersDark, setPreference, setAccent };
}

/** Subscribes only to fretboard marker preference changes, skipping theme and accent redraws. */
export function useFretMarkers(): FretMarkerStyle {
  return useSyncExternalStore(subscribeFretMarkers, getFretMarkersSnapshot, getFretMarkersSnapshot);
}
