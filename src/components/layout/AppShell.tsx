import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { getRuntimeCapabilities } from '../../audio/runtimeCapabilities';
import {
  SCALE_EXPLORER_NAV_TO,
  isSameNavTarget,
  isSidebarNavItemActive,
} from '../../domain/toolsNav';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/locales/en';
import { useNavigationGuard } from '../../state/navigationGuard';
import { useAppUpdateScheduler } from '../../state/useAppUpdates';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { trackWebPageView } from '../../utils/analytics';
import { AppToastHost } from '../ui/AppToastHost';
import { BrandLogoMark, BrandWordmark } from './BrandMark';
import { CommandPalette } from './CommandPalette';
import { UpdateBanner } from './UpdateBanner';
import styles from './AppShell.module.css';

interface NavItem {
  to: string;
  labelKey: TranslationKey;
  icon: string;
  end?: boolean;
  desktopOnly?: boolean;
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
      { to: '/rig-builder', labelKey: 'nav.rigBuilder', icon: 'settings_input_component' },
      { to: '/track-extraction', labelKey: 'nav.songs', icon: 'album', desktopOnly: true },
      { to: '/tools', labelKey: 'nav.tools', icon: 'straighten' },
      { to: '/settings', labelKey: 'nav.settings', icon: 'settings' },
    ],
  },
];

const MOBILE_TABS: readonly NavItem[] = [...NAV_GROUPS[0]!.items];

const QUICK_JUMP_SHORTCUT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    ? { label: '⌘K', accessibleLabel: 'Cmd+K' }
    : { label: 'Ctrl+K', accessibleLabel: 'Ctrl+K' };

const ROUTE_TITLES: ReadonlyArray<{ match: (path: string) => boolean; titleKey: TranslationKey }> = [
  { match: (p) => p === '/' || p === '/today', titleKey: 'route.today' },
  { match: (p) => p.startsWith('/exercises'), titleKey: 'route.exercises' },
  { match: (p) => p.startsWith('/workouts'), titleKey: 'route.workouts' },
  { match: (p) => p.startsWith('/session'), titleKey: 'route.session' },
  { match: (p) => p.startsWith('/tabs'), titleKey: 'route.tabs' },
  { match: (p) => p.startsWith('/statistics'), titleKey: 'route.statistics' },
  { match: (p) => p.startsWith('/rig-builder'), titleKey: 'route.rigBuilder' },
  { match: (p) => p.startsWith('/track-extraction'), titleKey: 'route.songs' },
  { match: (p) => p.startsWith('/tools'), titleKey: 'route.tools' },
  { match: (p) => p.startsWith('/settings'), titleKey: 'route.settings' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { isDesktopApp } = getRuntimeCapabilities();
  const mode = useWorkspaceMode();
  const location = useLocation();
  const navigate = useNavigate();
  const { hasDirtyGuard, guardAction } = useNavigationGuard();
  const [paletteOpen, setPaletteOpen] = useState(false);
  useAppUpdateScheduler();

  const navGroups = useMemo<readonly NavGroup[]>(() => {
    if (!mode.profile.exposeScaleExplorerInSidebar) return NAV_GROUPS;
    const scaleExplorerItem: NavItem = {
      to: SCALE_EXPLORER_NAV_TO,
      labelKey: 'nav.scaleExplorer',
      icon: 'piano',
    };
    return [
      NAV_GROUPS[0]!,
      {
        ...NAV_GROUPS[1]!,
        items: [scaleExplorerItem, ...NAV_GROUPS[1]!.items],
      },
    ];
  }, [mode.profile.exposeScaleExplorerInSidebar]);
  const isFullWidthStudio =
    location.pathname === '/track-extraction' ||
    location.pathname.startsWith('/session/') ||
    location.pathname.startsWith('/tabs');

  // Keep document.title synchronized with the active SPA route & language (WCAG 2.4.2)
  // and emit SPA page_view events to Google Analytics / GTM on web deployments.
  useEffect(() => {
    const entry = ROUTE_TITLES.find((r) => r.match(location.pathname));
    const title = entry ? t(entry.titleKey) : 'guitarist.tools — Studio Precision Practice';
    document.title = title;
    trackWebPageView(location.pathname, location.search, title);
  }, [location.pathname, location.search, t]);

  // Global Cmd/Ctrl+K shortcut for Quick Command Palette
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  return (
    <div className={styles.shell}>
      <a href="#main-content" className="skip-link">
        {t('nav.skipToContent')}
      </a>

      <aside className={styles.sidebar}>
        {isDesktopApp ? (
          <div className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true">
              <BrandLogoMark size={30} />
            </span>
            <BrandWordmark />
          </div>
        ) : (
          <a href="./" className={styles.brand} aria-label="Back to guitarist.tools overview">
            <span className={styles.brandMark} aria-hidden="true">
              <BrandLogoMark size={30} />
            </span>
            <BrandWordmark />
          </a>
        )}

        <button
          type="button"
          className={styles.quickJumpBtn}
          onClick={() => setPaletteOpen(true)}
          title={`${t('nav.quickJump')} (${QUICK_JUMP_SHORTCUT.accessibleLabel})`}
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

        <nav className={styles.sideNav} aria-label="Primary">
          {navGroups.map((group) => (
            <div key={group.labelKey} className={styles.navGroup}>
              <div className={styles.navGroupLabel}>{t(group.labelKey)}</div>
              <div className={styles.navGroupList}>
                {group.items.map((item) => {
                  const isActive = isSidebarNavItemActive(
                    item.to,
                    location.pathname,
                    location.search,
                    mode.profile.exposeScaleExplorerInSidebar,
                    item.end,
                  );
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={(e) => handleGuardedNavClick(e, item.to)}
                      className={`${styles.sideLink} ${isActive ? styles.sideLinkActive : ''}`}
                    >
                      <span className="material-symbols-outlined" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span className={styles.sideLinkLabel}>{t(item.labelKey)}</span>
                      {item.desktopOnly && !isDesktopApp && (
                        <span className={styles.desktopTag}>{t('common.desktop')}</span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </aside>

      <div className={styles.contentColumn}>
        <header className={styles.mobileHeader}>
          <div className={styles.mobileBrand}>
            <span className={styles.brandMarkSm} aria-hidden="true">
              <BrandLogoMark size={26} />
            </span>
            <BrandWordmark />
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
            <NavLink
              to="/rig-builder"
              onClick={(e) => handleGuardedNavClick(e, '/rig-builder')}
              className={({ isActive }) =>
                `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`
              }
              aria-label={t('nav.rigBuilder')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                settings_input_component
              </span>
            </NavLink>
            <NavLink
              to="/tools"
              onClick={(e) => handleGuardedNavClick(e, '/tools')}
              className={({ isActive }) =>
                `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`
              }
              aria-label={t('tools.title')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                straighten
              </span>
            </NavLink>
            <NavLink
              to="/settings"
              onClick={(e) => handleGuardedNavClick(e, '/settings')}
              className={({ isActive }) =>
                `${styles.mobileSettingsBtn} ${isActive ? styles.mobileLinkActive : ''}`
              }
              aria-label={t('nav.settings')}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                settings
              </span>
            </NavLink>
          </div>
        </header>

        <UpdateBanner />

        <main id="main-content" className={`${styles.main} ${isFullWidthStudio ? styles.mainFluid : ''}`}>
          <div className={`${styles.container} ${isFullWidthStudio ? styles.containerFluid : ''}`}>
            {children}
          </div>
        </main>
      </div>

      <nav className={styles.mobileBar} aria-label="Mobile">
        {MOBILE_TABS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={(e) => handleGuardedNavClick(e, item.to)}
            className={({ isActive }) =>
              `${styles.mobileLink} ${isActive ? styles.mobileLinkActive : ''}`
            }
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {item.icon}
            </span>
            <span className={styles.mobileLabel}>{t(item.labelKey)}</span>
          </NavLink>
        ))}
      </nav>
      {paletteOpen && <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />}
      <AppToastHost />
    </div>
  );
}
