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

import { AppUpdatesSettingsCard } from './AppUpdatesSettingsCard';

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

function renderCard(): string {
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
          createElement(NavigationGuardProvider, null, createElement(AppUpdatesSettingsCard)),
        ),
      ),
    ),
  );
}

const BASE_STATE = {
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

describe('AppUpdatesSettingsCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRuntimeCapabilities.mockReturnValue({
      isDesktopApp: true,
      isMobileNativeApp: false,
    });
    mockUseAppUpdates.mockReturnValue(BASE_STATE);
  });

  it('renders Download & Update and Release notes and suppresses duplicate available live region when banner is visible', () => {
    const htmlWithBanner = renderCard();
    expect(htmlWithBanner).toContain('Download &amp; Update');
    expect(htmlWithBanner).toContain('Release notes');
    expect(htmlWithBanner).toContain('v2.24.0');
    expect(htmlWithBanner).not.toContain('role="status"');

    // When banner is hidden (snoozed/dismissed), Settings announces available update directly
    mockUseAppUpdates.mockReturnValue({
      ...BASE_STATE,
      isBannerVisible: false,
    });
    const htmlWithoutBanner = renderCard();
    expect(htmlWithoutBanner).toContain('role="status" aria-live="polite"');

    // Up-to-date status always announces in Settings
    mockUseAppUpdates.mockReturnValue({
      ...BASE_STATE,
      status: 'up-to-date',
      availableRelease: null,
      isBannerVisible: false,
    });
    const upToDateHtml = renderCard();
    expect(upToDateHtml).toContain('role="status" aria-live="polite"');
    expect(upToDateHtml).toContain('v2.24.0 is up to date.');
  });

  it('disables Check now when ready and suppresses duplicate live regions when banner is visible', () => {
    mockUseAppUpdates.mockReturnValue({
      ...BASE_STATE,
      installPhase: 'ready',
      isBannerVisible: true,
    });
    const htmlWithBanner = renderCard();
    expect(htmlWithBanner).toContain('Restart Now');
    expect(htmlWithBanner).toMatch(/disabled=""[^>]*>.*?Check now/);
    expect(htmlWithBanner).not.toContain('role="status"');

    // When banner is hidden (snoozed), Settings announces ready state directly
    mockUseAppUpdates.mockReturnValue({
      ...BASE_STATE,
      installPhase: 'ready',
      isBannerVisible: false,
    });
    const htmlWithoutBanner = renderCard();
    expect(htmlWithoutBanner).toContain('role="status" aria-live="polite"');
  });

  it('suppresses duplicate role="alert" when banner is visible and shows installing progress label', () => {
    mockUseAppUpdates.mockReturnValue({
      ...BASE_STATE,
      installPhase: 'error',
      installError: 'Network reset',
      errorOrigin: 'install',
      isBannerVisible: true,
    });
    const errWithBanner = renderCard();
    expect(errWithBanner).toContain('Retry');
    expect(errWithBanner).toContain('Download manually');
    expect(errWithBanner).not.toContain('role="alert"');

    mockUseAppUpdates.mockReturnValue({
      ...BASE_STATE,
      installPhase: 'installing',
      progress: { downloadedBytes: 10_000, totalBytes: 10_000, percent: 100 },
    });
    const installingHtml = renderCard();
    expect(installingHtml).toContain('aria-label="Installing v2.25.0…"');
  });

  it('renders desktop release channel selector and beta badge, hiding them on web and mobile', () => {
    const desktopHtml = renderCard();
    expect(desktopHtml).toContain('role="radiogroup"');
    expect(desktopHtml).toContain('Stable');
    expect(desktopHtml).toContain('Beta');

    mockUseAppUpdates.mockReturnValue({
      ...BASE_STATE,
      updateChannel: 'beta',
      currentVersion: '2.41.0-beta.1',
    });
    const betaHtml = renderCard();
    expect(betaHtml).toContain('aria-checked="true"');
    expect(betaHtml).toContain('v2.41.0-beta.1');
    expect(betaHtml).toContain('Returning to Stable applies on the next stable release');

    mockGetRuntimeCapabilities.mockReturnValue({
      isDesktopApp: false,
      isMobileNativeApp: false,
    });
    expect(renderCard()).not.toContain('role="radiogroup"');

    mockGetRuntimeCapabilities.mockReturnValue({
      isDesktopApp: true,
      isMobileNativeApp: true,
    });
    expect(renderCard()).not.toContain('role="radiogroup"');
  });
});
