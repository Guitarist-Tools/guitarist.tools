import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: 'release', listener: () => void) => void;
}

/** Keeps the mobile/tablet screen awake during active guitar practice sessions. */
export function useWakeLock() {
  const isSupported =
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    Boolean((navigator as { wakeLock?: unknown }).wakeLock);
  const [isActive, setIsActive] = useState(false);
  const wantActiveRef = useRef(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const acquireSeqRef = useRef(0);

  const acquire = useCallback(async () => {
    if (!isSupported) return;
    const seq = ++acquireSeqRef.current;
    try {
      const nav = navigator as unknown as {
        wakeLock: { request: (t: 'screen') => Promise<WakeLockSentinelLike> };
      };
      const sentinel = await nav.wakeLock.request('screen');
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
      if (seq === acquireSeqRef.current) {
        setIsActive(false);
      }
    }
  }, [isSupported]);

  const release = useCallback(async () => {
    wantActiveRef.current = false;
    acquireSeqRef.current += 1;
    const current = sentinelRef.current;
    sentinelRef.current = null;
    setIsActive(false);
    if (current) {
      await current.release().catch(() => {});
    }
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
      if (
        document.visibilityState === 'visible' &&
        wantActiveRef.current &&
        (!sentinelRef.current || sentinelRef.current.released)
      ) {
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
