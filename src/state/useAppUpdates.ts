import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  fetchLatestRelease,
  getCurrentAppVersion,
  getDismissedUpdateVersion,
  INITIAL_CHECK_DELAY_MS,
  isNewerVersion,
  readPreviewUpdateOverride,
  setDismissedUpdateVersion,
  UPDATE_CHECK_INTERVAL_MS,
  type AppReleaseInfo,
} from '../utils/appUpdates';
import { usePractice } from './store';

export type UpdateCheckStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'error';

export interface AppUpdatesSnapshot {
  readonly currentVersion: string;
  readonly status: UpdateCheckStatus;
  readonly availableRelease: AppReleaseInfo | null;
  readonly dismissedVersion: string | null;
  readonly lastCheckedAt: number | null;
}

class AppUpdatesStore {
  private snapshot: AppUpdatesSnapshot;
  private readonly listeners = new Set<() => void>();
  private inFlight: Promise<AppReleaseInfo | null> | null = null;
  private generation = 0;

  constructor() {
    const preview = readPreviewUpdateOverride();
    const currentVersion = getCurrentAppVersion();
    const isPreviewNewer = preview !== null && isNewerVersion(preview.version, currentVersion);
    this.snapshot = {
      currentVersion,
      status: isPreviewNewer ? 'available' : 'idle',
      availableRelease: isPreviewNewer ? preview : null,
      dismissedVersion: isPreviewNewer ? null : getDismissedUpdateVersion(),
      lastCheckedAt: null,
    };
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): AppUpdatesSnapshot => this.snapshot;

  public async checkNow(options?: { readonly clearDismissed?: boolean }): Promise<void> {
    if (readPreviewUpdateOverride()) return;
    if (options?.clearDismissed && this.snapshot.dismissedVersion !== null) {
      setDismissedUpdateVersion(null);
      this.update({ dismissedVersion: null });
    }
    if (this.inFlight) {
      await this.inFlight;
      return;
    }

    const runGen = ++this.generation;
    this.update({ status: 'checking' });

    const pending = fetchLatestRelease();
    this.inFlight = pending;
    const latest = await pending;
    this.inFlight = null;

    if (runGen !== this.generation) return;

    const checkedAt = Date.now();
    if (!latest) {
      this.update({ status: 'error', lastCheckedAt: checkedAt });
      return;
    }

    if (isNewerVersion(latest.version, this.snapshot.currentVersion)) {
      this.update({
        status: 'available',
        availableRelease: latest,
        lastCheckedAt: checkedAt,
      });
      return;
    }

    this.update({
      status: 'up-to-date',
      availableRelease: null,
      lastCheckedAt: checkedAt,
    });
  }

  public dismissAvailable(): void {
    const target = this.snapshot.availableRelease?.version;
    if (!target) return;
    setDismissedUpdateVersion(target);
    this.update({ dismissedVersion: target });
  }

  public clearAvailableWhenDisabled(): void {
    if (readPreviewUpdateOverride()) return;
    this.generation += 1;
    if (!this.snapshot.availableRelease && this.snapshot.status === 'idle') return;
    this.update({ status: 'idle', availableRelease: null });
  }

  private update(patch: Partial<AppUpdatesSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const appUpdatesStore = new AppUpdatesStore();

/**
 * Coordinates automatic update checks on app launch, every 2 hours, and when waking from sleep,
 * while respecting the user's `checkForUpdates` toggle in Settings.
 */
export function useAppUpdateScheduler(): void {
  const { data } = usePractice();
  const isEnabled = data.checkForUpdates !== false;

  useEffect(() => {
    if (!isEnabled) {
      appUpdatesStore.clearAvailableWhenDisabled();
      return;
    }

    const initialTimer = globalThis.setTimeout(() => {
      const last = appUpdatesStore.getSnapshot().lastCheckedAt;
      if (last === null || Date.now() - last >= UPDATE_CHECK_INTERVAL_MS) {
        void appUpdatesStore.checkNow();
      }
    }, INITIAL_CHECK_DELAY_MS);

    const intervalId = globalThis.setInterval(() => {
      void appUpdatesStore.checkNow();
    }, UPDATE_CHECK_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const last = appUpdatesStore.getSnapshot().lastCheckedAt;
      if (last === null || Date.now() - last >= UPDATE_CHECK_INTERVAL_MS) {
        void appUpdatesStore.checkNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      globalThis.clearTimeout(initialTimer);
      globalThis.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isEnabled]);
}

/** Exposes reactive update state & actions for both the top UpdateBanner and Settings card. */
export function useAppUpdates() {
  const { data, setCheckForUpdates } = usePractice();
  const snapshot = useSyncExternalStore(appUpdatesStore.subscribe, appUpdatesStore.getSnapshot);
  const isAutoCheckEnabled = data.checkForUpdates !== false;

  const isBannerVisible =
    isAutoCheckEnabled &&
    snapshot.availableRelease !== null &&
    snapshot.dismissedVersion !== snapshot.availableRelease.version;

  const checkForUpdatesNow = useCallback(async () => {
    await appUpdatesStore.checkNow({ clearDismissed: true });
  }, []);

  const dismissBanner = useCallback(() => {
    appUpdatesStore.dismissAvailable();
  }, []);

  return {
    ...snapshot,
    isAutoCheckEnabled,
    isBannerVisible,
    setAutoCheckEnabled: setCheckForUpdates,
    checkForUpdatesNow,
    dismissBanner,
  };
}
