import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppUpdatesStore } from './useAppUpdates';
import { UPDATE_SNOOZE_DURATION_MS } from '../utils/appUpdates';
import type {
  DesktopUpdateInstallResult,
  DesktopUpdateProgressEvent,
} from '../utils/desktopUpdater';

function installMockLocalStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => store.clear(),
    },
  });
}

describe('AppUpdatesStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs desktop updater check, streams download progress, transitions to ready, and relaunches', async () => {
    installMockLocalStorage();
    let emitProgress: ((event: DesktopUpdateProgressEvent) => void) | null = null;
    let resolveInstall: (() => void) | null = null;
    const checkMock = vi.fn(async () => ({
      canAutoUpdate: true,
      unavailableReason: null,
      updateAvailable: true,
      currentVersion: '2.24.0',
      version: '2.25.0',
      date: '2026-12-13T00:00:00Z',
      body: 'In-app updater support',
    }));
    const relaunchMock = vi.fn(async () => {});

    const store = createAppUpdatesStore({
      getCurrentVersion: () => '2.24.0',
      isDesktopEnv: () => true,
      readPreviewOverride: () => null,
      checkDesktopUpdate: checkMock,
      installDesktopUpdate: vi.fn((onProgress) => {
        emitProgress = onProgress;
        return new Promise<DesktopUpdateInstallResult>((resolve) => {
          resolveInstall = () => resolve({ version: '2.25.0', requiresRestart: true });
        });
      }),
      relaunchDesktopApp: relaunchMock,
      fetchLatestRelease: vi.fn(async () => null),
      now: () => 1_700_000_000_000,
    });

    await store.checkNow();
    expect(store.getSnapshot().status).toBe('available');
    expect(store.getSnapshot().canAutoUpdate).toBe(true);
    expect(store.getSnapshot().availableRelease?.tagName).toBe('v2.25.0');
    expect(store.isBannerVisible(true)).toBe(true);

    const downloadPromise = store.downloadAndInstall();
    // Concurrent download and checkNow calls are ignored while downloading
    const duplicatePromise = store.downloadAndInstall();
    await store.checkNow();
    expect(checkMock).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().installPhase).toBe('downloading');

    emitProgress!({ event: 'started', contentLength: 1000 });
    expect(store.getSnapshot().progress).toEqual({
      downloadedBytes: 0,
      totalBytes: 1000,
      percent: 0,
    });

    emitProgress!({
      event: 'progress',
      chunkLength: 450,
      downloadedBytes: 450,
      contentLength: 1000,
    });
    expect(store.getSnapshot().progress).toEqual({
      downloadedBytes: 450,
      totalBytes: 1000,
      percent: 45,
    });

    emitProgress!({ event: 'finished', downloadedBytes: 1000 });
    expect(store.getSnapshot().installPhase).toBe('installing');
    expect(store.getSnapshot().progress?.percent).toBe(100);

    resolveInstall!();
    await Promise.all([downloadPromise, duplicatePromise]);
    expect(store.getSnapshot().installPhase).toBe('ready');
    expect(store.isBannerVisible(true)).toBe(true);

    // checkNow is also guarded in ready state so an installed update isn't overwritten
    await store.checkNow();
    expect(checkMock).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().installPhase).toBe('ready');

    await store.relaunch();
    expect(relaunchMock).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().installPhase).toBe('relaunching');
  });

  it('tracks relaunch errors distinctly so retry() re-invokes relaunch without re-downloading', async () => {
    installMockLocalStorage();
    const installMock = vi.fn(async () => ({ version: '2.25.0', requiresRestart: true }));
    let failRelaunch = true;
    const relaunchMock = vi.fn(async () => {
      if (failRelaunch) throw new Error('UAC prompt canceled');
    });

    const store = createAppUpdatesStore({
      getCurrentVersion: () => '2.24.0',
      isDesktopEnv: () => true,
      readPreviewOverride: () => null,
      checkDesktopUpdate: vi.fn(async () => ({
        canAutoUpdate: true,
        unavailableReason: null,
        updateAvailable: true,
        currentVersion: '2.24.0',
        version: '2.25.0',
        date: null,
        body: null,
      })),
      installDesktopUpdate: installMock,
      relaunchDesktopApp: relaunchMock,
      fetchLatestRelease: vi.fn(async () => null),
      now: () => 1_700_000_000_000,
    });

    await store.checkNow();
    await store.downloadAndInstall();
    expect(installMock).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().installPhase).toBe('ready');

    await store.relaunch();
    expect(store.getSnapshot().installPhase).toBe('error');
    expect(store.getSnapshot().errorOrigin).toBe('relaunch');
    expect(store.getSnapshot().installError).toContain('UAC prompt canceled');

    // Retrying calls relaunch() directly without re-downloading!
    failRelaunch = false;
    await store.retry();
    expect(installMock).toHaveBeenCalledTimes(1);
    expect(relaunchMock).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().installPhase).toBe('relaunching');
  });

  it('handles Remind Me Later snooze expiry, newer-version un-snoozing, permanent dismiss, and Check Now reset', async () => {
    installMockLocalStorage();
    let clock = 1_700_000_000_000;
    let remoteVersion = '2.25.0';

    const store = createAppUpdatesStore({
      getCurrentVersion: () => '2.24.0',
      isDesktopEnv: () => true,
      readPreviewOverride: () => null,
      checkDesktopUpdate: vi.fn(async () => ({
        canAutoUpdate: true,
        unavailableReason: null,
        updateAvailable: true,
        currentVersion: '2.24.0',
        version: remoteVersion,
        date: null,
        body: null,
      })),
      installDesktopUpdate: vi.fn(),
      relaunchDesktopApp: vi.fn(),
      fetchLatestRelease: vi.fn(async () => null),
      now: () => clock,
    });

    await store.checkNow();
    expect(store.isBannerVisible(true)).toBe(true);

    // Snoozing hides 2.25.0 for 24h
    store.remindMeLater();
    expect(store.isBannerVisible(true)).toBe(false);

    // A newer version (2.26.0) immediately un-snoozes the banner even within 24h
    remoteVersion = '2.26.0';
    await store.checkNow();
    expect(store.getSnapshot().availableRelease?.version).toBe('2.26.0');
    expect(store.isBannerVisible(true)).toBe(true);

    // Snooze 2.26.0 and verify expiry after 24h
    store.remindMeLater();
    expect(store.isBannerVisible(true)).toBe(false);
    clock += UPDATE_SNOOZE_DURATION_MS + 1;
    expect(store.isBannerVisible(true)).toBe(true);

    // Snooze again, then manual Check Now clears snooze immediately
    store.remindMeLater();
    expect(store.isBannerVisible(true)).toBe(false);
    await store.checkNow({ clearDismissed: true });
    expect(store.isBannerVisible(true)).toBe(true);

    // Permanent dismissal hides banner even beyond 24h until cleared
    store.dismissAvailable();
    clock += UPDATE_SNOOZE_DURATION_MS * 10;
    expect(store.isBannerVisible(true)).toBe(false);
  });

  it('clears inFlightCheck on disable and resets stale error state when a newer check resolves up-to-date', async () => {
    installMockLocalStorage();
    let resolveFirst: (() => void) | null = null;
    let checkCalls = 0;

    const store = createAppUpdatesStore({
      getCurrentVersion: () => '2.24.0',
      isDesktopEnv: () => true,
      readPreviewOverride: () => null,
      checkDesktopUpdate: vi.fn(async () => {
        checkCalls += 1;
        if (checkCalls === 1) {
          await new Promise<void>((r) => {
            resolveFirst = r;
          });
        }
        return {
          canAutoUpdate: true,
          unavailableReason: null,
          updateAvailable: checkCalls === 2,
          currentVersion: '2.24.0',
          version: checkCalls === 2 ? '2.25.0' : null,
          date: null,
          body: null,
        };
      }),
      installDesktopUpdate: vi.fn(async () => {
        throw {}; // Non-Error empty rejection -> installError should be null (L4)
      }),
      relaunchDesktopApp: vi.fn(),
      fetchLatestRelease: vi.fn(async () => null),
      now: () => 1_700_000_000_000,
    });

    // Start first check, disable auto-updates mid-flight -> clears inFlightCheck
    const firstPromise = store.checkNow();
    store.clearAvailableWhenDisabled();

    // Immediately starting a new check must not await the canceled first promise!
    await store.checkNow();
    expect(checkCalls).toBe(2);
    expect(store.getSnapshot().status).toBe('available');
    resolveFirst!();
    await firstPromise;
    expect(store.getSnapshot().status).toBe('available');

    // Trigger empty error -> installError is null (no hardcoded English string)
    await store.downloadAndInstall();
    expect(store.getSnapshot().installPhase).toBe('error');
    expect(store.getSnapshot().installError).toBeNull();
    expect(store.getSnapshot().errorOrigin).toBe('install');

    // Subsequent check resolves up-to-date -> resets stale install error cleanly to idle
    await store.checkNow();
    expect(store.getSnapshot().status).toBe('up-to-date');
    expect(store.getSnapshot().installPhase).toBe('idle');
    expect(store.getSnapshot().errorOrigin).toBeNull();
  });

  it('falls back to GitHub Releases for non-updatable packaging and missing latest.json', async () => {
    installMockLocalStorage();

    const portableStore = createAppUpdatesStore({
      getCurrentVersion: () => '2.24.0',
      isDesktopEnv: () => true,
      readPreviewOverride: () => null,
      checkDesktopUpdate: vi.fn(async () => ({
        canAutoUpdate: false,
        unavailableReason: 'portable',
        updateAvailable: false,
        currentVersion: '2.24.0',
        version: null,
        date: null,
        body: null,
      })),
      installDesktopUpdate: vi.fn(),
      relaunchDesktopApp: vi.fn(),
      fetchLatestRelease: vi.fn(async () => ({
        version: '2.25.0',
        tagName: 'v2.25.0',
        releaseUrl: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.25.0',
        publishedAt: null,
      })),
      now: () => 1_700_000_000_000,
    });

    await portableStore.checkNow();
    expect(portableStore.getSnapshot().status).toBe('available');
    expect(portableStore.getSnapshot().canAutoUpdate).toBe(false);
    expect(portableStore.getSnapshot().unavailableReason).toBe('portable');

    const missingManifestStore = createAppUpdatesStore({
      getCurrentVersion: () => '2.24.0',
      isDesktopEnv: () => true,
      readPreviewOverride: () => null,
      checkDesktopUpdate: vi.fn(async () => {
        throw new Error('404 Not Found');
      }),
      installDesktopUpdate: vi.fn(),
      relaunchDesktopApp: vi.fn(),
      fetchLatestRelease: vi.fn(async () => ({
        version: '2.25.0',
        tagName: 'v2.25.0',
        releaseUrl: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.25.0',
        publishedAt: null,
      })),
      now: () => 1_700_000_000_000,
    });

    await missingManifestStore.checkNow();
    expect(missingManifestStore.getSnapshot().status).toBe('available');
    expect(missingManifestStore.getSnapshot().canAutoUpdate).toBe(false);
    expect(missingManifestStore.getSnapshot().unavailableReason).toBe('manifest_unavailable');
  });
});
