import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { NavigationGuardProvider } from '../../state/navigationGuard';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';

const mockUseAppUpdates = vi.fn();
const mockGetRuntimeCapabilities = vi.fn();

vi.mock('../../state/useAppUpdates', () => ({
  useAppUpdates: () => mockUseAppUpdates(),
}));

vi.mock('../../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => mockGetRuntimeCapabilities(),
}));

import { UpdateBanner } from './UpdateBanner';
import { UpdateBannerContent } from './UpdateBannerContent';

function makePracticeCtx(): PracticeContextValue {
  const data = createInitialPracticeData();
  return {
    data,
    syncState: 'idle',
    storageInfo: null,
    activeProfile: 'guitar',
    setActiveProfile: vi.fn(),
    addLog: vi.fn(),
    deleteLog: vi.fn(),
    restoreLog: vi.fn(),
    upsertWorkout: vi.fn(),
    deleteWorkout: vi.fn(),
    toggleFavoriteExercise: vi.fn(),
    upsertCustomExercise: vi.fn(),
    deleteCustomExercise: vi.fn(),
    setDailyGoal: vi.fn(),
    setCheckForUpdates: vi.fn(),
    setSoundEnabled: vi.fn(),
    setInstrumentConfig: vi.fn(),
    setExerciseSetting: vi.fn(),
    setOnboardingDone: vi.fn(),
    upsertStudy: vi.fn(),
    deleteStudy: vi.fn(),
    setActiveStudyId: vi.fn(),
    setPracticeData: vi.fn(),
    refreshStorageInfo: vi.fn(async () => {}),
    switchDesktopDataDir: vi.fn(async () => {}),
    revealDesktopDataDir: vi.fn(async () => {}),
  } as unknown as PracticeContextValue;
}

function renderBanner(): string {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(
        PracticeContext.Provider,
        { value: makePracticeCtx() },
        createElement(
          I18nProvider,
          null,
          createElement(NavigationGuardProvider, null, createElement(UpdateBannerContent)),
        ),
      ),
    ),
  );
}

const BASE_UPDATE_STATE = {
  currentVersion: '2.24.0',
  updateChannel: 'stable' as const,
  status: 'available' as const,
  availableRelease: {
    version: '2.25.0',
    tagName: 'v2.25.0',
    releaseUrl: 'https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.25.0',
    publishedAt: null,
  },
  canAutoUpdate: true,
  unavailableReason: null,
  dismissedVersion: null,
  snoozedUpdate: null,
  lastCheckedAt: 1_700_000_000_000,
  installPhase: 'idle' as const,
  progress: null,
  installError: null,
  errorOrigin: null,
  isAutoCheckEnabled: true,
  isBannerVisible: true,
  setAutoCheckEnabled: vi.fn(),
  setUpdateChannel: vi.fn(),
  checkForUpdatesNow: vi.fn(),
  remindMeLater: vi.fn(),
  dismissBanner: vi.fn(),
  downloadAndInstallUpdate: vi.fn(),
  restartToUpdate: vi.fn(),
  retryUpdate: vi.fn(),
};

describe('UpdateBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRuntimeCapabilities.mockReturnValue({
      isDesktopApp: true,
      isMobileNativeApp: false,
    });
    mockUseAppUpdates.mockReturnValue(BASE_UPDATE_STATE);
  });

  it('renders nothing in lazy UpdateBanner shell when banner is hidden', () => {
    mockUseAppUpdates.mockReturnValue({
      ...BASE_UPDATE_STATE,
      isBannerVisible: false,
    });
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          PracticeContext.Provider,
          { value: makePracticeCtx() },
          createElement(I18nProvider, null, createElement(UpdateBanner)),
        ),
      ),
    );
    expect(html).toBe('');
  });

  it('renders Download & Update and Remind Me Later without wrapping buttons in role="status"', () => {
    const html = renderBanner();
    expect(html).toContain('Download &amp; Update');
    expect(html).toContain('Remind Me Later');
    expect(html).toContain('v2.24.0 → v2.25.0');
    // Outer banner container must NOT carry role="status" around interactive buttons
    expect(html).not.toMatch(/data-update-banner="true"[^>]*role="status"/);
    expect(html).toContain('role="status" aria-live="polite"');
  });

  it('falls back to manual Download vX.Y.Z for non-auto-updatable desktop installs', () => {
    mockUseAppUpdates.mockReturnValue({
      ...BASE_UPDATE_STATE,
      canAutoUpdate: false,
      unavailableReason: 'portable',
    });
    const html = renderBanner();
    expect(html).toContain('Download v2.25.0');
    expect(html).not.toContain('Download &amp; Update');
  });

  it('renders determinate/indeterminate <progress>, installing aria-label, and Restart Now when ready', () => {
    mockUseAppUpdates.mockReturnValue({
      ...BASE_UPDATE_STATE,
      installPhase: 'downloading',
      progress: { downloadedBytes: 10_485_760, totalBytes: 20_971_520, percent: 50 },
    });
    const downloadingHtml = renderBanner();
    expect(downloadingHtml).toContain('<progress');
    expect(downloadingHtml).toContain('value="50"');
    expect(downloadingHtml).toContain('aria-label="Downloading update v2.25.0"');

    mockUseAppUpdates.mockReturnValue({
      ...BASE_UPDATE_STATE,
      installPhase: 'installing',
      progress: { downloadedBytes: 20_971_520, totalBytes: 20_971_520, percent: 100 },
    });
    const installingHtml = renderBanner();
    expect(installingHtml).toContain('aria-label="Installing v2.25.0…"');

    mockUseAppUpdates.mockReturnValue({
      ...BASE_UPDATE_STATE,
      installPhase: 'ready',
      progress: { downloadedBytes: 20_971_520, totalBytes: 20_971_520, percent: 100 },
    });
    const readyHtml = renderBanner();
    expect(readyHtml).toContain('Update ready');
    expect(readyHtml).toContain('Restart Now');
    expect(readyHtml).toContain('Later');
  });

  it('renders role="alert" with title tooltip, Retry, and Download manually on update error', () => {
    mockUseAppUpdates.mockReturnValue({
      ...BASE_UPDATE_STATE,
      installPhase: 'error',
      installError: 'Checksum mismatch',
      errorOrigin: 'install',
    });
    const html = renderBanner();
    expect(html).toContain('role="alert"');
    expect(html).toContain('title="Checksum mismatch"');
    expect(html).toContain('Retry');
    expect(html).toContain('Download manually');
  });

  it('preserves Web Reload + accessible Release Notes aria-label and Mobile Release Notes', () => {
    mockGetRuntimeCapabilities.mockReturnValue({
      isDesktopApp: false,
      isMobileNativeApp: false,
    });
    mockUseAppUpdates.mockReturnValue({ ...BASE_UPDATE_STATE, canAutoUpdate: false });
    const webHtml = renderBanner();
    expect(webHtml).toContain('Reload to update');
    expect(webHtml).toContain('aria-label="Release notes"');

    mockGetRuntimeCapabilities.mockReturnValue({
      isDesktopApp: false,
      isMobileNativeApp: true,
    });
    const mobileHtml = renderBanner();
    expect(mobileHtml).toContain('Release notes');
    expect(mobileHtml).not.toContain('Reload to update');
  });
});
