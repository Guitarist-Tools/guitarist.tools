import { useSyncExternalStore } from 'react';

function subscribe(notify: () => void) {
  window.addEventListener('gt:theme-changed', notify);
  return () => window.removeEventListener('gt:theme-changed', notify);
}

export function useTheme() {
  const { getSnapshot, setPreference, setAccent } = window.gtAppearance;
  const appearance = useSyncExternalStore(subscribe, getSnapshot);
  return { ...appearance, setPreference, setAccent };
}
