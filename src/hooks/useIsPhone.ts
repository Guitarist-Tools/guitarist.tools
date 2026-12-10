import { useSyncExternalStore } from 'react';

const PHONE_MEDIA_QUERY = '(max-width: 640px)';

function getPhoneSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(PHONE_MEDIA_QUERY).matches;
}

function subscribePhoneQuery(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia(PHONE_MEDIA_QUERY);
  mq.addEventListener('change', onStoreChange);
  return () => mq.removeEventListener('change', onStoreChange);
}

/**
 * Tracks whether the current viewport matches a phone-sized screen (`<= 640px`).
 * Keeps desktop & tablet layouts unchanged while enabling progressive disclosure on phones.
 */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhoneQuery, getPhoneSnapshot, () => false);
}
