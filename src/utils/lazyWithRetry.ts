import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_GUARD_PREFIX = 'guitarist_tools_chunk_reload_';

/** Detects dynamic ESM / Vite optimize-dep / stale-deploy chunk fetch failures. */
export function isDynamicImportFetchError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return (
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /error loading dynamically imported module/i.test(message) ||
    /Loading chunk [\w-]+ failed/i.test(message) ||
    /Outdated Optimize Dep/i.test(message)
  );
}

export interface LazyRetryOptions {
  /** Stable route/module key used to prevent infinite reload loops. */
  key: string;
  /** Retry delay before re-attempting the dynamic import (ms). */
  retryDelayMs?: number;
  /** Optional custom reload hook (defaults to `window.location.reload`). */
  reload?: () => void;
  /** Optional custom storage (defaults to `window.sessionStorage`). */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

function getDefaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Loads a dynamically imported React page or panel module with resilience against transient
 * Vite `504 Outdated Optimize Dep` re-bundling or stale post-deploy chunk hashes.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function importWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  options: LazyRetryOptions,
): Promise<{ default: T }> {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const guardKey = `${RELOAD_GUARD_PREFIX}${options.key}`;
  const retryDelayMs = options.retryDelayMs ?? 120;

  try {
    const mod = await factory();
    storage?.removeItem(guardKey);
    return mod;
  } catch (firstErr) {
    if (!isDynamicImportFetchError(firstErr)) {
      throw firstErr;
    }

    // Retry once after a short tick so in-flight Vite dep optimization can finish cleanly.
    if (retryDelayMs > 0) {
      await sleep(retryDelayMs);
    }

    try {
      const mod = await factory();
      storage?.removeItem(guardKey);
      return mod;
    } catch (secondErr) {
      const alreadyReloaded = storage?.getItem(guardKey) === '1';
      if (!alreadyReloaded && isDynamicImportFetchError(secondErr)) {
        storage?.setItem(guardKey, '1');
        const triggerReload =
          options.reload ??
          (() => {
            if (typeof window !== 'undefined') {
              window.location.reload();
            }
          });
        triggerReload();
        // Keep Suspense fallback visible while the browser/WebView reloads instead of crashing the tree.
        return new Promise<{ default: T }>(() => {});
      }
      throw secondErr;
    }
  }
}

/** React.lazy wrapper with automatic chunk-fetch retry & self-healing reload guard. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  key: string,
): LazyExoticComponent<T> {
  return lazy(() => importWithRetry<T>(factory, { key }));
}
