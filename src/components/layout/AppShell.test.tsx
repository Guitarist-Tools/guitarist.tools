import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import { NavigationGuardProvider } from '../../state/navigationGuard';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { createInitialPracticeData } from '../../state/storage';
import { ShortcutHelpContext } from './shortcutHelpContext';

const mockGetRuntimeCapabilities = vi.fn();

vi.mock('../../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => mockGetRuntimeCapabilities(),
}));

vi.mock('../../state/useAppUpdates', () => ({
  useAppUpdateScheduler: vi.fn(),
  useAppUpdates: () => ({
    currentVersion: '2.32.0',
    updateChannel: 'stable',
    status: 'idle',
    availableRelease: null,
    canAutoUpdate: false,
    unavailableReason: null,
    dismissedVersion: null,
    snoozedUpdate: null,
    lastCheckedAt: null,
    installPhase: 'idle',
    progress: null,
    installError: null,
    errorOrigin: null,
    isAutoCheckEnabled: false,
    isBannerVisible: false,
    setAutoCheckEnabled: vi.fn(),
    setUpdateChannel: vi.fn(),
    checkForUpdatesNow: vi.fn(),
    remindMeLater: vi.fn(),
    dismissBanner: vi.fn(),
    downloadAndInstallUpdate: vi.fn(),
    restartToUpdate: vi.fn(),
    retryUpdate: vi.fn(),
  }),
}));

vi.mock('../../utils/analytics', () => ({
  trackWebPageView: vi.fn(),
}));

import { AppShell } from './AppShell';

function makePracticeCtx(): PracticeContextValue {
  const data = { ...createInitialPracticeData(), experimentalAiJam: true };
  return {
    data,
    webAutosavePaused: false,
    setGlobalRigEnabled: vi.fn(),
  } as unknown as PracticeContextValue;
}

function renderAppShellHtml(initialEntry: string): string {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [initialEntry] },
      createElement(
        PracticeContext.Provider,
        { value: makePracticeCtx() },
        createElement(
          I18nProvider,
          null,
          createElement(
            NavigationGuardProvider,
            null,
            createElement(
              ShortcutHelpContext.Provider,
              { value: { open: vi.fn(), register: () => () => {}, hasScope: () => false } },
              createElement(AppShell, { children: createElement('div', null, 'Body') }),
            ),
          ),
        ),
      ),
    ),
  );
}

function extractMobileNavMarkup(html: string): string {
  const match = html.match(/<nav\b[^>]*data-mobile-nav="true"[\s\S]*?<\/nav>/);
  return match?.[0] ?? '';
}

function extractAnchorMarkup(containerHtml: string, hrefEnding: string): string {
  const anchors = containerHtml.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
  return anchors.find((a) => a.includes(`href="${hrefEnding}"`)) ?? '';
}

describe('AppShell phone navigation and Studio Desktop badges (AUD-011)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRuntimeCapabilities.mockReturnValue({
      isDesktopApp: false,
      isMobileNativeApp: false,
      isTrackExtractionAvailable: false,
    });
  });

  it('marks only Tools with aria-current="page" in phone nav on /tools', () => {
    const html = renderAppShellHtml('/tools');
    const mobileNav = extractMobileNavMarkup(html);
    expect(mobileNav).not.toBe('');

    const currentMatches = mobileNav.match(/aria-current="page"/g) ?? [];
    expect(currentMatches).toHaveLength(1);

    const toolsLink = extractAnchorMarkup(mobileNav, '/tools');
    const tunerLink = extractAnchorMarkup(mobileNav, '/tools?tool=tuner');
    expect(toolsLink).toContain('aria-current="page"');
    expect(toolsLink).toContain('mobileLinkActive');
    expect(tunerLink).not.toContain('aria-current="page"');
    expect(tunerLink).not.toContain('mobileLinkActive');

    const mobileHeader = html.match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0] ?? '';
    const headerTunerLink = extractAnchorMarkup(mobileHeader, '/tools?tool=tuner');
    expect(headerTunerLink).not.toContain('aria-current="page"');
    expect(headerTunerLink).not.toContain('mobileLinkActive');
  });

  it('marks only Tuner with aria-current="page" in phone nav on /tools?tool=tuner', () => {
    const html = renderAppShellHtml('/tools?tool=tuner');
    const mobileNav = extractMobileNavMarkup(html);
    expect(mobileNav).not.toBe('');

    const currentMatches = mobileNav.match(/aria-current="page"/g) ?? [];
    expect(currentMatches).toHaveLength(1);

    const toolsLink = extractAnchorMarkup(mobileNav, '/tools');
    const tunerLink = extractAnchorMarkup(mobileNav, '/tools?tool=tuner');
    expect(tunerLink).toContain('aria-current="page"');
    expect(tunerLink).toContain('mobileLinkActive');
    expect(toolsLink).not.toContain('aria-current="page"');
    expect(toolsLink).not.toContain('mobileLinkActive');
  });

  it('shows the Desktop badge for AI Jam in web mode and omits it in desktop app mode', () => {
    const webHtml = renderAppShellHtml('/');
    const webJamLink = extractAnchorMarkup(webHtml, '/jam');
    expect(webJamLink).toContain('Desktop');

    mockGetRuntimeCapabilities.mockReturnValue({
      isDesktopApp: true,
      isMobileNativeApp: false,
      isTrackExtractionAvailable: true,
    });
    const desktopHtml = renderAppShellHtml('/');
    const desktopJamLink = extractAnchorMarkup(desktopHtml, '/jam');
    expect(desktopJamLink).not.toContain('Desktop');
  });
});
