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
    const relaunchMock = vi.fn(async () => {});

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
        date: '2026-12-13T00:00:00Z',
        body: 'In-app updater support',
      })),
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
    // Second concurrent call is ignored while downloading
    const duplicatePromise = store.downloadAndInstall();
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

    await store.relaunch();
    expect(relaunchMock).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().installPhase).toBe('relaunching');
  });

  it('handles Remind Me Later snooze expiry, permanent dismiss, and manual Check Now reset', async () => {
    installMockLocalStorage();
    let clock = 1_700_000_000_000;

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
      installDesktopUpdate: vi.fn(),
      relaunchDesktopApp: vi.fn(),
      fetchLatestRelease: vi.fn(async () => null),
      now: () => clock,
    });

    await store.checkNow();
    expect(store.isBannerVisible(true)).toBe(true);

    // Snoozing hides banner for 24h
    store.remindMeLater();
    expect(store.isBannerVisible(true)).toBe(false);

    // After 24h elapses, banner becomes visible again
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

  it('recovers from download errors with retry and falls back cleanly for non-updatable packaging', async () => {
    installMockLocalStorage();
    let shouldFail = true;

    const autoStore = createAppUpdatesStore({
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
      installDesktopUpdate: vi.fn(async () => {
        if (shouldFail) throw new Error('Signature verification failed');
        return { version: '2.25.0', requiresRestart: true };
      }),
      relaunchDesktopApp: vi.fn(),
      fetchLatestRelease: vi.fn(async () => null),
      now: () => 1_700_000_000_000,
    });

    await autoStore.checkNow();
    await autoStore.downloadAndInstall();
    expect(autoStore.getSnapshot().installPhase).toBe('error');
    expect(autoStore.getSnapshot().installError).toContain('Signature verification failed');

    shouldFail = false;
    await autoStore.downloadAndInstall();
    expect(autoStore.getSnapshot().installPhase).toBe('ready');
    expect(autoStore.getSnapshot().installError).toBeNull();

    // Non-auto-updatable desktop package (portable ZIP / .deb / missing latest.json) falls back to GitHub Releases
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
    expect(portableStore.getSnapshot().availableRelease?.tagName).toBe('v2.25.0');
  });

  it('falls back to GitHub Releases when Tauri latest.json check fails', async () => {
    installMockLocalStorage();
    const store = createAppUpdatesStore({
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

    await store.checkNow();
    expect(store.getSnapshot().status).toBe('available');
    expect(store.getSnapshot().canAutoUpdate).toBe(false);
    expect(store.getSnapshot().unavailableReason).toBe('manifest_unavailable');
  });
});
