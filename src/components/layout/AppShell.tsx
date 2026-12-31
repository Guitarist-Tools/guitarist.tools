import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';

import { resolveActiveRigId } from '../../domain/practiceNormalization';
import {
  SCALE_EXPLORER_NAV_TO,
  isNavItemActive,
  isSameNavTarget,
  isTunerRouteActive,
} from '../../domain/toolsNav';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { useNavigationGuard } from '../../state/navigationGuard';
import { readHistoryIdx } from '../../state/navigationGuardUtils';
import { usePractice } from '../../state/store';
import { useAppUpdateScheduler } from '../../state/useAppUpdates';
import { trackWebPageView } from '../../utils/analytics';
import { blocksAppShortcut, desktopHistoryDelta, hasOpenModalDialog, isMacKeyboard } from '../../utils/keyboardShortcuts';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { getPreferredScrollBehavior } from '../../utils/scrollBehavior';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useResetHorizontalViewportDrift } from '../../hooks/useResetHorizontalViewportDrift';
import { AppToastHost } from '../ui/AppToastHost';
import { showAppToast } from '../ui/AppToast';
import { MobileActionSheet, type MobileSheetAction } from '../ui/MobileActionSheet';
import { BrandLogoMark, BrandWordmark } from './BrandMark';
import { MobileImmersiveContext } from './mobileImmersiveContext';
import { SidebarTooltip } from './SidebarTooltip';
import { useHasShortcutScope, useOpenShortcutHelp } from './shortcutHelpContext';
import { TabImportProvider } from '../tabs/TabImportProvider';
import { UpdateBanner } from './UpdateBanner';
import styles from './AppShell.module.css';

const GlobalRigBridge = lazy(() => import('./GlobalRigBridge'));
const CommandPalette = lazyWithRetry(() => import('./CommandPalette'), 'quick-jump');
const DesktopUiScaleBridge = lazy(() => import('./DesktopUiScaleBridge'));

interface NavItem {
  to: string;
  labelKey: TranslationKey;
  icon: string;
  end?: boolean;
  desktopOnly?: boolean;
  experimentalFlag?: 'experimentalAiJam';
}

interface NavGroup {
  labelKey: TranslationKey;
  items: readonly NavItem[];
}

const NAV_GROUPS: readonly NavGroup[] = [
  {
    labelKey: 'nav.group.practice',
    items: [
      { to: '/', labelKey: 'nav.today', icon: 'play_circle', end: true },
      { to: '/exercises', labelKey: 'nav.exercises', icon: 'graphic_eq' },
      { to: '/workouts', labelKey: 'nav.builder', icon: 'tune' },
      { to: '/tabs', labelKey: 'nav.tabs', icon: 'queue_music' },
      { to: '/statistics', labelKey: 'nav.statistics', icon: 'bar_chart' },
    ],
  },
  {
    labelKey: 'nav.group.studio',
    items: [
      { to: SCALE_EXPLORER_NAV_TO, labelKey: 'nav.scaleExplorer', icon: 'piano' },
      { to: '/chords', labelKey: 'nav.chords', icon: 'grid_on' },
      { to: '/rig-builder', labelKey: 'nav.rigBuilder', icon: 'settings_input_component' },
      { to: '/track-extraction', labelKey: 'nav.songs', icon: 'album', desktopOnly: true },
      {
        to: '/jam',
        labelKey: 'nav.jam',
        icon: 'auto_awesome',
        desktopOnly: true,
        experimentalFlag: 'experimentalAiJam',
      },
      { to: '/tools', labelKey: 'nav.tools', icon: 'straighten' },
      { to: '/settings', labelKey: 'nav.settings', icon: 'settings' },
    ],
  },
];

const MOBILE_PRIMARY_TABS: readonly NavItem[] = [
  { to: '/', labelKey: 'nav.today', icon: 'play_circle', end: true },
  { to: '/exercises', labelKey: 'nav.exercises', icon: 'graphic_eq' },
  { to: '/track-extraction', labelKey: 'nav.songs', icon: 'album' },
  { to: '/tabs', labelKey: 'nav.tabs', icon: 'queue_music' },
];

const MOBILE_PRIMARY_TABS_WEB: readonly NavItem[] = [
  { to: '/', labelKey: 'nav.today', icon: 'play_circle', end: true },
  { to: '/exercises', labelKey: 'nav.exercises', icon: 'graphic_eq' },
  { to: '/tools', labelKey: 'nav.tools', icon: 'straighten' },
  { to: '/tabs', labelKey: 'nav.tabs', icon: 'queue_music' },
];

const MOBILE_MORE_LINKS: readonly NavItem[] = [
  { to: '/tools', labelKey: 'nav.tools', icon: 'straighten' },
  { to: SCALE_EXPLORER_NAV_TO, labelKey: 'nav.scaleExplorer', icon: 'piano' },
  { to: '/chords', labelKey: 'nav.chords', icon: 'grid_on' },
  { to: '/rig-builder', labelKey: 'nav.rigBuilder', icon: 'settings_input_component' },
  { to: '/workouts', labelKey: 'nav.builder', icon: 'tune' },
  { to: '/statistics', labelKey: 'nav.statistics', icon: 'bar_chart' },
  { to: '/settings', labelKey: 'nav.settings', icon: 'settings' },
];

const MOBILE_MORE_LINKS_WEB: readonly NavItem[] = [
  { to: '/track-extraction', labelKey: 'nav.songs', icon: 'album', desktopOnly: true },
  ...MOBILE_MORE_LINKS.slice(1),
];

const MOBILE_AI_JAM_LINK: NavItem = {
  to: '/jam',
  labelKey: 'nav.jam',
  icon: 'auto_awesome',
  desktopOnly: true,
};

const QUICK_JUMP_SHORTCUT = isMacKeyboard
  ? { label: '⌘K', accessibleLabel: 'Cmd+K' }
  : { label: 'Ctrl+K', accessibleLabel: 'Ctrl+K' };
const SIDEBAR_SHORTCUT = isMacKeyboard ? '⌘\\' : 'Ctrl+\\';
const SIDEBAR_COLLAPSED_KEY = 'guitarist_tools_sidebar_collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

const ROUTE_TITLES: ReadonlyArray<{ match: (path: string) => boolean; titleKey: TranslationKey }> = [
  { match: (p) => p === '/' || p === '/today', titleKey: 'route.today' },
  { match: (p) => p.startsWith('/exercises'), titleKey: 'route.exercises' },
  { match: (p) => p.startsWith('/workouts'), titleKey: 'route.workouts' },
  { match: (p) => p.startsWith('/session'), titleKey: 'route.session' },
  { match: (p) => p.startsWith('/tabs'), titleKey: 'route.tabs' },
  { match: (p) => p.startsWith('/statistics'), titleKey: 'route.statistics' },
  { match: (p) => p.startsWith('/rig-builder'), titleKey: 'route.rigBuilder' },
  { match: (p) => p.startsWith('/track-extraction'), titleKey: 'route.songs' },
  { match: (p) => p.startsWith('/jam'), titleKey: 'route.jam' },
  { match: (p) => p.startsWith('/tools'), titleKey: 'route.tools' },
  { match: (p) => p === SCALE_EXPLORER_NAV_TO, titleKey: 'route.scaleExplorer' },
  { match: (p) => p === '/chords', titleKey: 'route.chords' },
  { match: (p) => p.startsWith('/settings'), titleKey: 'route.settings' },
];

function TuningForkIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 3v7a3 3 0 0 0 6 0V3" />
      <path d="M12 13v8" />
      <circle cx="12" cy="21" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { data, setGlobalRigEnabled, setGlobalRigBypassed, webAutosavePaused } = usePractice();
  const { isDesktopApp, isMobileNativeApp, isTrackExtractionAvailable } = getRuntimeCapabilities();
  const location = useLocation();
  const navigate = useNavigate();
  const { hasDirtyGuard, guardAction } = useNavigationGuard();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [studioSheetOpen, setStudioSheetOpen] = useState(false);
  const [mobileImmersive, setMobileImmersive] = useState(false);
  const isPhone = useIsPhone();
  const openShortcutHelp = useOpenShortcutHelp();
  const hasShortcutScope = useHasShortcutScope();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const sidebarRef = useRef<HTMLElement>(null);
  useAppUpdateScheduler();

  const globalRigEnabled = data.globalRigEnabled === true;
  const globalRigBypassed = data.globalRigBypassed === true;
  const activeGlobalRigId =
    resolveActiveRigId(
      data.activeRigId,
      data.savedRigs,
      undefined,
      data.workspaceMode?.instrument ?? 'guitar',
    ) ?? null;
  const prevGlobalRigEnabledRef = useRef(globalRigEnabled);

  useEffect(() => {
    const wasEnabled = prevGlobalRigEnabledRef.current;
    prevGlobalRigEnabledRef.current = globalRigEnabled;
    if (wasEnabled && !globalRigEnabled) {
      void import('../../audio/liveSongRigController').then((m) => m.bypassGlobalLiveRig());
    }
  }, [globalRigEnabled]);

  const handleExternalGlobalRigStop = useCallback(() => {
    setGlobalRigBypassed?.(true);
  }, [setGlobalRigBypassed]);

  const handleToggleBypassGlobalRig = () => {
    const nextBypassed = !globalRigBypassed;
    setGlobalRigBypassed?.(nextBypassed);
    if (nextBypassed) {
      void import('../../audio/liveSongRigController').then((m) => m.bypassGlobalLiveRig());
    } else if (activeGlobalRigId) {
      void import('../../audio/liveSongRigController').then((m) =>
        m.activateGlobalLiveRig(activeGlobalRigId, data.pedalboard, { retryIfError: true }),
      );
    }
  };

  const handleRemoveGlobalRig = () => {
    setGlobalRigEnabled(false);
    void import('../../audio/liveSongRigController').then((m) => m.bypassGlobalLiveRig());
    showAppToast({ tone: 'info', message: t('rig.globalRemoved') });
    window.requestAnimationFrame(() => {
      document.getElementById('main-content')?.focus();
    });
  };

  const experimentalAiJam = data.experimentalAiJam === true;
  const showAiJamNav = !isMobileNativeApp && experimentalAiJam;
  const isWebOnlyMode = !isDesktopApp && !isMobileNativeApp;

  const immersiveContextValue = useMemo(
    () => ({ setImmersive: setMobileImmersive }),
    [],
  );

  const visibleNavGroups = useMemo(
    () =>
      showAiJamNav
        ? NAV_GROUPS
        : NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => i.to !== '/jam') })),
    [showAiJamNav],
  );

  const mobilePrimaryTabs = isWebOnlyMode ? MOBILE_PRIMARY_TABS_WEB : MOBILE_PRIMARY_TABS;
  const mobileMoreLinks = useMemo<readonly NavItem[]>(() => {
    const base = isWebOnlyMode ? MOBILE_MORE_LINKS_WEB : MOBILE_MORE_LINKS;
    return showAiJamNav
      ? [...base.slice(0, 4), MOBILE_AI_JAM_LINK, ...base.slice(4)]
      : base;
  }, [isWebOnlyMode, showAiJamNav]);

  const sidebarToggleLabel = t(sidebarCollapsed ? 'nav.expandSidebar' : 'nav.collapseSidebar');
  const isFretboardScreen = location.pathname === '/tools' || location.pathname === SCALE_EXPLORER_NAV_TO;
  const isFullWidthStudio =
    isFretboardScreen ||
    (location.pathname === '/exercises' && /[?&](tab|pattern|edit|duplicate)=/.test(location.search)) ||
    location.pathname === '/track-extraction' ||
    location.pathname.startsWith('/session/') ||
    location.pathname.startsWith('/tabs');

  // Keep document.title synchronized with the active SPA route & language (WCAG 2.4.2)
  // and emit SPA page_view events to Google Analytics / GTM on web deployments.
  useEffect(() => {
    const entry = ROUTE_TITLES.find((r) => r.match(location.pathname));
    const title = entry ? t(entry.titleKey) : t('route.defaultTitle');
    document.title = title;
    trackWebPageView(location.pathname, location.search, title);
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest('nav[data-mobile-nav="true"]')) {
      active.blur();
    }
  }, [location.pathname, location.search, t]);

  const prevPathnameRef = useRef(location.pathname);
  useResetHorizontalViewportDrift(`${location.pathname}${location.search}`);

  // Reset window scroll when navigating to a different route pathname, while preserving
  // scroll for same-route search-param changes or explicit fragment element targets.
  useEffect(() => {
    if (prevPathnameRef.current === location.pathname) return;
    prevPathnameRef.current = location.pathname;

    if (location.hash) {
      const targetId = location.hash.startsWith('#') ? location.hash.slice(1) : location.hash;
      if (targetId && document.getElementById(targetId)) {
        return;
      }
    }

    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      } catch {
        window.scrollTo(0, 0);
      }
    }
  }, [location.pathname, location.hash]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(sidebarCollapsed));
    } catch {
      // Keep the selected layout for this session when storage is unavailable.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (!isDesktopApp || isMobileNativeApp) return;
    const onHistoryKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.shiftKey) return;
      const delta = desktopHistoryDelta(event, hasShortcutScope('mixer'));
      if (!delta || blocksAppShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      // Stay within app history and let the popstate guard handle unsaved edits.
      const index = readHistoryIdx(window.history.state);
      if (!event.repeat && index !== null && index + delta >= 0) navigate(delta);
    };
    window.addEventListener('keydown', onHistoryKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onHistoryKeyDown, { capture: true });
  }, [hasShortcutScope, isDesktopApp, isMobileNativeApp, navigate]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey) return;
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.key === '\\' && sidebarRef.current?.offsetWidth && !blocksAppShortcut(event)) {
        event.preventDefault();
        setSidebarCollapsed((prev) => !prev);
      } else if (event.key.toLowerCase() === 'k') {
        if (!paletteOpen && hasOpenModalDialog()) return;
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen]);

  const handleGuardedNavClick = (event: ReactMouseEvent<HTMLAnchorElement>, targetTo: string) => {
    if (!hasDirtyGuard) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    if (isSameNavTarget(targetTo, location.pathname, location.search)) return;
    event.preventDefault();
    guardAction(() => navigate(targetTo));
  };

  // Disable the native browser/WebView right-click menu globally across the app.
  // Runs in the bubble phase so components with custom Popover contextual menus
  // (Tab Builder Drive, Tab Builder Measure Bars, Rig Builder Blocks) handle
  // pointerup / onContextMenu first before default suppression.
  useEffect(() => {
    const suppressNativeContextMenu = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener('contextmenu', suppressNativeContextMenu);
    return () => {
      window.removeEventListener('contextmenu', suppressNativeContextMenu);
    };
  }, []);

  const isTunerActive = isTunerRouteActive(location.pathname, location.search);
  const isOnMoreRoute = mobileMoreLinks.some((item) =>
    isNavItemActive(item.to, location.pathname, location.search, {
      end: item.end,
      excludeTunerQuery: true,
    }),
  );
  const studioSheetActions: MobileSheetAction[] = [
    {
      id: 'quick-jump',
      label: t('nav.quickJump'),
      icon: 'search',
      onSelect: () => setPaletteOpen(true),
    },
    ...mobileMoreLinks.map((item) => {
      const isActive = isNavItemActive(item.to, location.pathname, location.search, {
        end: item.end,
        excludeTunerQuery: true,
      });
      return {
        id: item.to,
        label: t(item.labelKey),
        badge: item.desktopOnly && isWebOnlyMode ? t('common.desktop') : undefined,
        icon: item.icon,
        active: isActive,
        ariaCurrent: isActive ? ('page' as const) : undefined,
        onSelect: () => {
          if (isSameNavTarget(item.to, location.pathname, location.search)) return;
          if (hasDirtyGuard) {
            guardAction(() => navigate(item.to));
          } else {
            navigate(item.to);
          }
        },
      };
    }),
  ];

  const handleSkipToContent = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    const main = document.getElementById('main-content');
    if (!main) return;
    main.focus({ preventScroll: true });
    main.scrollIntoView?.({ block: 'start', behavior: getPreferredScrollBehavior() });
  };

  return (
    <MobileImmersiveContext.Provider value={immersiveContextValue}>
      <div
        className={styles.shell}
        data-sidebar-collapsed={sidebarCollapsed}
        data-mobile-immersive={mobileImmersive || undefined}
      >
      <a href="#main-content" className="skip-link" onClick={handleSkipToContent}>
        {t('nav.skipToContent')}
      </a>

      <aside ref={sidebarRef} className={styles.sidebar} aria-label={t('nav.studioNavigation')}>
        {isDesktopApp ? (
          <div className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true">
              <BrandLogoMark size={30} />
            </span>
            {!sidebarCollapsed && <BrandWordmark />}
          </div>
        ) : (
          <a href="./" className={styles.brand} aria-label={t('nav.backToOverview')}>
            <span className={styles.brandMark} aria-hidden="true">
              <BrandLogoMark size={30} />
            </span>
            {!sidebarCollapsed && <BrandWordmark />}
          </a>
        )}

        <button
          type="button"
          className={styles.quickJumpBtn}
          onClick={() => setPaletteOpen(true)}
          aria-label={sidebarCollapsed ? t('nav.quickJump') : undefined}
          aria-keyshortcuts={isMacKeyboard ? 'Meta+K' : 'Control+K'}
          title={sidebarCollapsed ? undefined : `${t('nav.quickJump')} (${QUICK_JUMP_SHORTCUT.accessibleLabel})`}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            search
          </span>
          <span className={styles.quickJumpLabel}>{t('nav.quickJump')}</span>
          <span className="sr-only"> ({QUICK_JUMP_SHORTCUT.accessibleLabel})</span>
          <kbd className={styles.quickJumpKbd} aria-hidden="true">
            {QUICK_JUMP_SHORTCUT.label}
          </kbd>
        </button>

        <nav id="primary-sidebar-nav" className={styles.sideNav} aria-label={t('nav.primaryNav')}>
          {visibleNavGroups.map((group) => (
            <div key={group.labelKey} className={styles.navGroup}>
              <div className={styles.navGroupLabel}>{t(group.labelKey)}</div>
              <div className={styles.navGroupList}>
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    aria-label={sidebarCollapsed ? t(item.labelKey) : undefined}
                    onClick={(e) => handleGuardedNavClick(e, item.to)}
                    className={({ isActive }) => `${styles.sideLink} ${isActive ? styles.sideLinkActive : ''}`}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span className={styles.sideLinkLabel}>{t(item.labelKey)}</span>
                    {item.desktopOnly && !isTrackExtractionAvailable && !isMobileNativeApp && (
                      <span className={styles.desktopTag}>{t('common.desktop')}</span>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className={styles.sidebarActions}>
          <button
            type="button"
            className={styles.sideLink}
            onClick={openShortcutHelp}
            aria-label={sidebarCollapsed ? t('shortcuts.title') : undefined}
            aria-keyshortcuts="?"
            title={sidebarCollapsed ? undefined : `${t('shortcuts.title')} (?)`}
          >
            <span className="material-symbols-outlined" aria-hidden="true">keyboard</span>
            <span className={styles.sideLinkLabel}>{t('shortcuts.title')}</span>
            <kbd className={styles.quickJumpKbd} aria-hidden="true">?</kbd>
          </button>
          <button
            type="button"
            className={styles.sideLink}
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            aria-label={sidebarCollapsed ? sidebarToggleLabel : undefined}
            aria-expanded={!sidebarCollapsed}
            aria-controls="primary-sidebar-nav"
            aria-keyshortcuts={isMacKeyboard ? 'Meta+\\' : 'Control+\\'}
            title={sidebarCollapsed ? undefined : `${sidebarToggleLabel} (${SIDEBAR_SHORTCUT})`}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {sidebarCollapsed ? 'left_panel_open' : 'left_panel_close'}
            </span>
            <span className={styles.sideLinkLabel}>{sidebarToggleLabel}</span>
            <kbd className={styles.quickJumpKbd} aria-hidden="true">{SIDEBAR_SHORTCUT}</kbd>
          </button>
        </div>
        {sidebarCollapsed && <SidebarTooltip sidebarRef={sidebarRef} />}
      </aside>

      <div className={styles.mobileSafeTopShield} data-mobile-safe-top-shield="true" aria-hidden="true" />
      <div className={styles.contentColumn}>
        <header className={styles.mobileHeader}>
          <div className={styles.mobileBrand}>
            <span className={styles.brandMarkSm} aria-hidden="true">
              <BrandLogoMark size={26} />
            </span>
            <span className={styles.mobileWordmark}><BrandWordmark /></span>
          </div>
          <div className={styles.mobileHeaderActions}>
            <button
              type="button"
              className={styles.mobileSettingsBtn}
              aria-label={t('nav.quickJump')}
              title={
                isPhone
                  ? t('nav.quickJump')
                  : `${t('nav.quickJump')} (${QUICK_JUMP_SHORTCUT.accessibleLabel})`
              }
              onClick={() => setPaletteOpen(true)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">search</span>
            </button>
            <Link
              to="/tools?tool=tuner"
              onClick={(e) => handleGuardedNavClick(e, '/tools?tool=tuner')}
              className={`${styles.mobileSettingsBtn} ${isTunerActive ? styles.mobileLinkActive : ''}`}
              aria-current={isTunerActive ? 'page' : undefined}
              aria-label={t('tools.tuner')}
              title={t('tools.tuner')}
            >
              <TuningForkIcon />
            </Link>
            {!isPhone && (
              <button
                type="button"
                className={styles.mobileSettingsBtn}
                aria-label={t('shortcuts.title')}
                title={`${t('shortcuts.title')} (?)`}
                onClick={openShortcutHelp}
              >
                <span className="material-symbols-outlined" aria-hidden="true">keyboard</span>
              </button>
            )}
            <NavLink
              to="/settings"
              onClick={(e) => handleGuardedNavClick(e, '/settings')}
              className={({ isActive }) =>
                `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`
              }
              aria-label={t('nav.settings')}
              title={t('nav.settings')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">settings</span>
            </NavLink>
          </div>
        </header>

        {webAutosavePaused && (
          <div role="alert" className={styles.recoveryNotice}>{t('practice.autosavePaused')}</div>
        )}
        {!mobileImmersive && <UpdateBanner />}

        {globalRigEnabled && (() => {
          const showGlobalRigBar =
            !mobileImmersive &&
            !location.pathname.startsWith('/rig-builder') &&
            !(isPhone && location.pathname.startsWith('/track-extraction'));
          return (
            <Suspense
              fallback={
                showGlobalRigBar ? (
                  <div
                    data-global-rig-bar="true"
                    className={`${styles.globalRigBar} ${styles.globalRigBarNeutral} ${styles.globalRigBarPlaceholder}`}
                    aria-hidden="true"
                  />
                ) : null
              }
            >
              <GlobalRigBridge
                activeRigId={activeGlobalRigId}
                pedalboard={data.pedalboard}
                savedRigs={data.savedRigs}
                bypassed={globalRigBypassed}
                showStatusBar={showGlobalRigBar}
                skipBoardSync={location.pathname.startsWith('/rig-builder')}
                onToggleBypass={handleToggleBypassGlobalRig}
                onRemove={handleRemoveGlobalRig}
                onExternalStop={handleExternalGlobalRigStop}
                onOpenRigBuilder={(e) => handleGuardedNavClick(e, '/rig-builder')}
              />
            </Suspense>
          );
        })()}

        <TabImportProvider hideBanner={mobileImmersive}>
          <main
            id="main-content"
            tabIndex={-1}
            className={`${styles.main} ${isFullWidthStudio ? styles.mainFluid : ''} ${location.pathname === '/chords' ? styles.mainChords : ''}`}
          >
            <div className={`${styles.container} ${isFullWidthStudio ? styles.containerFluid : ''} ${isFretboardScreen ? styles.fretboardScreen : ''}`}>
              {children}
            </div>
          </main>
        </TabImportProvider>
      </div>

      <nav className={styles.mobileBar} data-mobile-nav="true" aria-label={t('nav.mobileNav')}>
        {mobilePrimaryTabs.map((item) => {
          const isActive = isNavItemActive(item.to, location.pathname, location.search, {
            end: item.end,
            excludeTunerQuery: true,
          });
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={(e) => handleGuardedNavClick(e, item.to)}
              className={`${styles.mobileLink} ${isActive ? styles.mobileLinkActive : ''}`}
              aria-current={isActive ? 'page' : undefined}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {item.icon}
              </span>
              <span className={styles.mobileLabel}>{t(item.labelKey)}</span>
            </Link>
          );
        })}
        <Link
          to="/tools?tool=tuner"
          onClick={(e) => handleGuardedNavClick(e, '/tools?tool=tuner')}
          className={`${styles.mobileLink} ${styles.landscapeOnlyLink} ${
            isTunerActive ? styles.mobileLinkActive : ''
          }`}
          aria-current={isTunerActive ? 'page' : undefined}
          aria-label={t('tools.tuner')}
        >
          <TuningForkIcon />
          <span className={styles.mobileLabel}>{t('tools.tuner')}</span>
        </Link>
        <button
          type="button"
          className={`${styles.mobileLink} ${styles.mobileBarBtn} ${isOnMoreRoute && !isTunerActive ? styles.mobileLinkActive : ''}`}
          aria-haspopup="dialog"
          aria-expanded={studioSheetOpen}
          onClick={() => setStudioSheetOpen(true)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            apps
          </span>
          <span className={styles.mobileLabel}>{t('nav.group.studio')}</span>
        </button>
      </nav>
      <MobileActionSheet
        open={studioSheetOpen}
        onClose={() => setStudioSheetOpen(false)}
        title={t('nav.group.studio')}
        actions={studioSheetActions}
      />
      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
        </Suspense>
      )}
      <AppToastHost />
      {isDesktopApp && !isMobileNativeApp && (
        <Suspense fallback={null}>
          <DesktopUiScaleBridge />
        </Suspense>
      )}
      </div>
    </MobileImmersiveContext.Provider>
  );
}
