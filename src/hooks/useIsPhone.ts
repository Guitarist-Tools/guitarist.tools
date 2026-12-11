import { useSyncExternalStore } from 'react';

const PHONE_MEDIA_QUERY =
  '(max-width: 640px), ((max-height: 500px) and (max-width: 960px) and (orientation: landscape))';

const PHONE_LANDSCAPE_MEDIA_QUERY =
  '(max-height: 500px) and (max-width: 960px) and (orientation: landscape)';

function readMediaMatch(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(query).matches;
}

function subscribeMediaQuery(query: string, onStoreChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia(query);
  mq.addEventListener('change', onStoreChange);
  return () => mq.removeEventListener('change', onStoreChange);
}

const getPhoneSnapshot = () => readMediaMatch(PHONE_MEDIA_QUERY);
const subscribePhoneQuery = (cb: () => void) => subscribeMediaQuery(PHONE_MEDIA_QUERY, cb);

const getLandscapeSnapshot = () => readMediaMatch(PHONE_LANDSCAPE_MEDIA_QUERY);
const subscribeLandscapeQuery = (cb: () => void) =>
  subscribeMediaQuery(PHONE_LANDSCAPE_MEDIA_QUERY, cb);

/**
 * Tracks whether the viewport matches a phone in either portrait (`<= 640px`) or
 * landscape (`<= 500px` height & `<= 960px` width). Keeps desktop & tablet layouts unchanged.
 */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhoneQuery, getPhoneSnapshot, () => false);
}

/**
 * Tracks whether the viewport is a phone held in landscape orientation
 * (e.g. iPhone on a music stand at `852×393`).
 */
export function useIsPhoneLandscape(): boolean {
  return useSyncExternalStore(subscribeLandscapeQuery, getLandscapeSnapshot, () => false);
}
