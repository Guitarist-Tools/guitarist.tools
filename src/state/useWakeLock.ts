import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
}

/** Keeps the mobile/tablet screen awake during active guitar practice sessions. */
export function useWakeLock() {
  const isSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [isActive, setIsActive] = useState(false);
  const wantActiveRef = useRef(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  const acquire = useCallback(async () => {
    if (!isSupported) return;
    try {
      const nav = navigator as unknown as { wakeLock: { request: (t: 'screen') => Promise<WakeLockSentinelLike> } };
      const sentinel = await nav.wakeLock.request('screen');
      if (!wantActiveRef.current) {
        try {
          await sentinel.release();
        } catch {
          // Already released.
        }
        return;
      }
      sentinelRef.current = sentinel;
      setIsActive(true);
      sentinel.addEventListener('release', () => {
        sentinelRef.current = null;
        setIsActive(false);
      });
    } catch {
      setIsActive(false);
    }
  }, [isSupported]);

  const release = useCallback(async () => {
    wantActiveRef.current = false;
    if (sentinelRef.current) {
      try {
        await sentinelRef.current.release();
      } catch {
        // Already released.
      }
      sentinelRef.current = null;
    }
    setIsActive(false);
  }, []);

  const toggle = useCallback(() => {
    if (wantActiveRef.current) {
      void release();
      return;
    }
    wantActiveRef.current = true;
    void acquire();
  }, [acquire, release]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && wantActiveRef.current && !sentinelRef.current) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      void release();
    };
  }, [acquire, release]);

  return { isSupported, isActive, toggle, release };
}
