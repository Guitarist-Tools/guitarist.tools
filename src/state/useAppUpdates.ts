import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { INITIAL_CHECK_DELAY_MS, UPDATE_CHECK_INTERVAL_MS } from '../utils/appUpdates';
import { createAppUpdatesStore } from './appUpdatesStore';
import { usePractice } from './store';

export {
  AppUpdatesStore,
  createAppUpdatesStore,
  type AppUpdatesDependencies,
  type AppUpdatesSnapshot,
  type UpdateCheckStatus,
  type UpdateDownloadProgress,
  type UpdateErrorOrigin,
  type UpdateInstallPhase,
} from './appUpdatesStore';

const appUpdatesStore = createAppUpdatesStore();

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
  const isBannerVisible = appUpdatesStore.isBannerVisible(isAutoCheckEnabled);

  const checkForUpdatesNow = useCallback(async () => {
    await appUpdatesStore.checkNow({ clearDismissed: true });
  }, []);

  const setUpdateChannel = useCallback((channel: 'stable' | 'beta') => {
    appUpdatesStore.setUpdateChannel(channel);
  }, []);

  const remindMeLater = useCallback(() => {
    appUpdatesStore.remindMeLater();
  }, []);

  const dismissBanner = useCallback(() => {
    appUpdatesStore.dismissAvailable();
  }, []);

  const downloadAndInstallUpdate = useCallback(async () => {
    await appUpdatesStore.downloadAndInstall();
  }, []);

  const restartToUpdate = useCallback(async () => {
    await appUpdatesStore.relaunch();
  }, []);

  const retryUpdate = useCallback(async () => {
    await appUpdatesStore.retry();
  }, []);

  return {
    ...snapshot,
    isAutoCheckEnabled,
    isBannerVisible,
    setAutoCheckEnabled: setCheckForUpdates,
    setUpdateChannel,
    checkForUpdatesNow,
    remindMeLater,
    dismissBanner,
    downloadAndInstallUpdate,
    restartToUpdate,
    retryUpdate,
  };
}
