import { useCallback, useEffect, useRef, useState } from 'react';
import { isIosPlatform } from '../audio/nativeBufferDefaults';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
}

export interface UseWakeLockOptions {
  /** Automatically acquire screen wake lock on mount (and re-acquire on visibility/gesture retry). */
  readonly defaultActive?: boolean;
}

const nativeWakeLockHolders = new Set<symbol>();
let nativeSyncChain: Promise<boolean> = Promise.resolve(false);
let lastSyncedNativeEnabled: boolean | null = null;

async function invokeNativeWakeLock(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return (await invoke<boolean>('set_screen_wake_lock', { enabled })) === true;
  } catch {
    return false;
  }
}

/**
 * Serializes native iOS `set_screen_wake_lock` IPC calls and reconciles the OS idle timer
 * against the live `nativeWakeLockHolders` set so out-of-order resolves never clobber newer locks.
 */
function syncNativeWakeLock(): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    const desired = nativeWakeLockHolders.size > 0;
    if (lastSyncedNativeEnabled === desired) {
      return desired;
    }
    const handled = await invokeNativeWakeLock(desired);
    if (handled) {
      lastSyncedNativeEnabled = desired;
    } else if (!desired) {
      lastSyncedNativeEnabled = false;
    }
    return handled;
  };
  nativeSyncChain = nativeSyncChain.then(run, run);
  return nativeSyncChain;
}

const IGNORED_RETRY_KEYS = new Set(['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta']);

function attachOneShotGestureRetry(onRetry: () => void): () => void {
  if (typeof document === 'undefined') return () => {};
  const trigger = () => {
    cleanup();
    onRetry();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const key = event?.key;
    if (key && IGNORED_RETRY_KEYS.has(key)) return;
    if (key === 'Enter' || key === ' ') {
      const target = event.target as { closest?: (sel: string) => unknown } | null;
      if (target?.closest?.('button, [role="button"]')) {
        // Let the synthesized button click hit `toggle()` directly or bubble to `onClick`.
        return;
      }
    }
    trigger();
  };
  const cleanup = () => {
    document.removeEventListener('click', trigger);
    document.removeEventListener('keydown', onKeyDown);
  };
  document.addEventListener('click', trigger);
  document.addEventListener('keydown', onKeyDown);
  return cleanup;
}

/** Keeps the mobile/tablet screen awake during active guitar practice sessions. */
export function useWakeLock(options?: UseWakeLockOptions) {
  const defaultActive = options?.defaultActive === true;
  const hasNativeWakeLock = isTauriRuntime() && isIosPlatform();
  const hasBrowserWakeLock =
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    Boolean((navigator as { wakeLock?: unknown }).wakeLock);
  const isSupported = hasNativeWakeLock || hasBrowserWakeLock;

  const [isActive, setIsActive] = useState(false);
  const holderIdRef = useRef<symbol>(Symbol('wake-lock'));
  const nativeActiveRef = useRef(false);
  const wantActiveRef = useRef(defaultActive && isSupported);
  const inFlightRef = useRef(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const acquireSeqRef = useRef(0);
  const retryCleanupRef = useRef<(() => void) | null>(null);
  const acquireRef = useRef<() => Promise<void>>(async () => {});

  const clearGestureRetry = useCallback(() => {
    retryCleanupRef.current?.();
    retryCleanupRef.current = null;
  }, []);

  const releaseNativeHolder = useCallback(() => {
    const hadRegistration = nativeWakeLockHolders.delete(holderIdRef.current);
    const wasActive = nativeActiveRef.current;
    nativeActiveRef.current = false;
    if (hadRegistration || wasActive) {
      void syncNativeWakeLock();
    }
  }, []);

  const acquire = useCallback(async () => {
    if (!isSupported) return;
    clearGestureRetry();
    const seq = ++acquireSeqRef.current;
    inFlightRef.current = true;

    if (hasNativeWakeLock) {
      nativeWakeLockHolders.add(holderIdRef.current);
      const handled = await syncNativeWakeLock();
      if (seq === acquireSeqRef.current) inFlightRef.current = false;
      if (!wantActiveRef.current || seq !== acquireSeqRef.current) {
        return;
      }
      if (handled) {
        nativeActiveRef.current = true;
        setIsActive(true);
        return;
      }
      nativeWakeLockHolders.delete(holderIdRef.current);
      void syncNativeWakeLock();
      if (!hasBrowserWakeLock) {
        setIsActive(false);
        return;
      }
    }

    try {
      const nav = navigator as unknown as {
        wakeLock: { request: (t: 'screen') => Promise<WakeLockSentinelLike> };
      };
      const sentinel = await nav.wakeLock.request('screen');
      if (seq === acquireSeqRef.current) inFlightRef.current = false;
      if (!wantActiveRef.current || seq !== acquireSeqRef.current) {
        await sentinel.release().catch(() => {});
        return;
      }
      const prevSentinel = sentinelRef.current;
      if (prevSentinel && prevSentinel !== sentinel) {
        sentinelRef.current = null;
        await prevSentinel.release().catch(() => {});
        if (!wantActiveRef.current || seq !== acquireSeqRef.current) {
          await sentinel.release().catch(() => {});
          return;
        }
      }
      if (sentinel.released) {
        setIsActive(false);
        return;
      }
      sentinelRef.current = sentinel;
      setIsActive(true);
      sentinel.addEventListener('release', () => {
        if (sentinelRef.current === sentinel) {
          sentinelRef.current = null;
          setIsActive(false);
        }
      });
    } catch {
      if (seq !== acquireSeqRef.current) return;
      inFlightRef.current = false;
      setIsActive(false);
      if (wantActiveRef.current) {
        retryCleanupRef.current = attachOneShotGestureRetry(() => {
          retryCleanupRef.current = null;
          if (
            wantActiveRef.current &&
            !inFlightRef.current &&
            !nativeActiveRef.current &&
            (!sentinelRef.current || sentinelRef.current.released) &&
            document.visibilityState === 'visible'
          ) {
            void acquireRef.current();
          }
        });
      }
    }
  }, [clearGestureRetry, hasBrowserWakeLock, hasNativeWakeLock, isSupported]);

  const release = useCallback(async () => {
    wantActiveRef.current = false;
    inFlightRef.current = false;
    acquireSeqRef.current += 1;
    clearGestureRetry();
    releaseNativeHolder();
    const current = sentinelRef.current;
    sentinelRef.current = null;
    setIsActive(false);
    if (current) {
      await current.release().catch(() => {});
    }
  }, [clearGestureRetry, releaseNativeHolder]);

  const toggle = useCallback(() => {
    const hasActiveLock =
      nativeActiveRef.current || Boolean(sentinelRef.current && !sentinelRef.current.released);
    if (hasActiveLock || inFlightRef.current) {
      void release();
      return;
    }
    wantActiveRef.current = true;
    void acquire();
  }, [acquire, release]);

  useEffect(() => {
    acquireRef.current = acquire;
  }, [acquire]);

  useEffect(() => {
    let cancelled = false;
    if (defaultActive && isSupported) {
      wantActiveRef.current = true;
      void Promise.resolve().then(() => {
        if (
          !cancelled &&
          wantActiveRef.current &&
          !inFlightRef.current &&
          !nativeActiveRef.current &&
          (!sentinelRef.current || sentinelRef.current.released) &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'visible'
        ) {
          void acquire();
        }
      });
    }
    const onVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        wantActiveRef.current &&
        !nativeActiveRef.current &&
        (!sentinelRef.current || sentinelRef.current.released)
      ) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void release();
    };
  }, [acquire, defaultActive, isSupported, release]);

  return { isSupported, isActive, toggle, release };
}
