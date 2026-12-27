import { metronomeFrame, metronomeWeight } from '../components/metronome/metronomeIcon';
import type { LocaleCode } from '../i18n/catalog';
import type { LandingTranslationKey } from '../i18n/landing/en';

export const metronomeIconHtml = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="${metronomeFrame}" /><path d="${metronomeWeight}" stroke-width="3" />
</svg>`;

export type MockKind =
  | 'songs'
  | 'tabs'
  | 'rigs'
  | 'tools'
  | 'tuner'
  | 'analytics'
  | 'scales-compact';
export type LandingInstrument = 'guitar' | 'bass';
export type TextResolver = (key: LandingTranslationKey, fallback: string) => string;

interface SidebarNavItem {
  readonly id: string;
  readonly icon: string;
  readonly key: LandingTranslationKey;
  readonly fallback: string;
}

const PRACTICE_NAV: readonly SidebarNavItem[] = [
  { id: 'today', icon: 'play_circle', key: 'mock.nav.today', fallback: 'Today' },
  { id: 'exercises', icon: 'graphic_eq', key: 'mock.nav.exercises', fallback: 'Exercises' },
  { id: 'builder', icon: 'tune', key: 'mock.nav.builder', fallback: 'Builder' },
  { id: 'tabs', icon: 'queue_music', key: 'mock.nav.tabs', fallback: 'Tabs' },
  { id: 'stats', icon: 'bar_chart', key: 'mock.nav.stats', fallback: 'Statistics' },
];

const STUDIO_NAV: readonly SidebarNavItem[] = [
  { id: 'rigs', icon: 'equalizer', key: 'mock.nav.rig', fallback: 'Rig Builder' },
  { id: 'songs', icon: 'album', key: 'mock.nav.songs', fallback: 'Songs' },
  { id: 'tools', icon: 'straighten', key: 'mock.nav.tools', fallback: 'Tools' },
  { id: 'settings', icon: 'settings', key: 'mock.nav.settings', fallback: 'Settings' },
];

let currentTextResolver: TextResolver = (_key, fallback) => fallback;
let currentLocale: LocaleCode = 'en';
const localeSyncListeners = new Set<(locale: LocaleCode, resolver: TextResolver) => void>();

export function resolveMockText(key: LandingTranslationKey, fallback: string): string {
  return currentTextResolver(key, fallback);
}

export function getActiveMockLocale(): LocaleCode {
  return currentLocale;
}

export function subscribeMockLocale(
  listener: (locale: LocaleCode, resolver: TextResolver) => void,
): () => void {
  localeSyncListeners.add(listener);
  return () => {
    localeSyncListeners.delete(listener);
  };
}

export function notifyMockLocaleChanged(locale: LocaleCode, resolver: TextResolver): void {
  currentLocale = locale;
  currentTextResolver = resolver;
  localeSyncListeners.forEach((fn) => fn(locale, resolver));
}

function renderNavGroup(items: readonly SidebarNavItem[], activeId: MockKind): string {
  return items
    .map((item) => {
      const isActive = item.id === activeId;
      return `
        <li class="gm-side-link${isActive ? ' gm-side-link-active' : ''}">
          <span class="material-symbols-outlined" aria-hidden="true">${item.icon}</span>
          <span data-i18n="${item.key}">${item.fallback}</span>
        </li>
      `;
    })
    .join('');
}

/** Renders the exact AppShell sidebar (brand, Quick jump... ⌘K, Practice & Studio groups) stretching 100% height. */
export function renderAppSidebarHtml(activeId: MockKind): string {
  const navActiveId: MockKind = activeId === 'tuner' ? 'tools' : activeId;
  return `
    <aside class="gm-sidebar" aria-hidden="true">
      <div class="gm-side-brand">
        <img src="./favicon.svg" alt="" width="24" height="24" />
        <span class="gm-side-brand-text">guitarist<span class="gm-side-brand-tld">.tools</span></span>
      </div>

      <div class="gm-quick-jump">
        <span class="material-symbols-outlined" aria-hidden="true">search</span>
        <span class="gm-quick-jump-label" data-i18n="mock.nav.quickJump">Quick jump...</span>
        <kbd class="gm-quick-jump-kbd">⌘K</kbd>
      </div>

      <div class="gm-nav-group">
        <div class="gm-nav-group-label" data-i18n="mock.nav.groupPractice">Practice</div>
        <ul class="gm-nav-list">${renderNavGroup(PRACTICE_NAV, navActiveId)}</ul>
      </div>

      <div class="gm-nav-group">
        <div class="gm-nav-group-label" data-i18n="mock.nav.groupStudio">Studio</div>
        <ul class="gm-nav-list">${renderNavGroup(STUDIO_NAV, navActiveId)}</ul>
      </div>
    </aside>
  `;
}

/**
 * Keeps a full-fidelity desktop app mock (`designWidthPx`) proportionally scaled inside narrower
 * desktop feature cards so every panel, waveform, tab bar, pedalboard rail, and the full-height
 * sidebar remain 100% aligned with the real desktop app without awkward reflows or bottom gaps.
 * On narrow mobile phones (<= 680px), disables scaling and uses native responsive flow instead.
 */
export function attachProportionalStage(
  host: HTMLElement,
  stage: HTMLElement,
  designWidthPx = 1140,
): () => void {
  let rafId = 0;
  let lastWidth = '';
  let lastTransform = '';
  let lastHostHeight = '';
  let lastHeroMinH: string | null | undefined;
  let lastScaled = '';

  const applySync = () => {
    rafId = 0;
    // Batch all DOM layout reads before issuing any style/attribute writes to avoid forced reflows
    const hostW = host.clientWidth;
    if (hostW <= 0) return;

    const viewportW = window.innerWidth;
    const stageNaturalH = stage.offsetHeight;
    const heroViewport =
      host.dataset.heroMock === 'songs' ? host.closest<HTMLElement>('.shot-viewport') : null;

    const setHeroMinH = (nextPx: string | null) => {
      if (!heroViewport || lastHeroMinH === nextPx) return;
      lastHeroMinH = nextPx;
      if (nextPx === null) {
        heroViewport.style.removeProperty('--gm-shell-min-h');
      } else {
        heroViewport.style.setProperty('--gm-shell-min-h', nextPx);
      }
    };

    const setStageStyle = (nextWidth: string, nextTransform: string) => {
      if (lastWidth !== nextWidth) {
        stage.style.width = nextWidth;
        lastWidth = nextWidth;
      }
      if (lastTransform !== nextTransform) {
        stage.style.transform = nextTransform;
        lastTransform = nextTransform;
      }
    };

    const setHostHeight = (nextHeight: string) => {
      if (lastHostHeight !== nextHeight) {
        host.style.height = nextHeight;
        lastHostHeight = nextHeight;
      }
    };

    const setScaledAttr = (next: 'true' | 'false') => {
      if (lastScaled !== next) {
        host.dataset.scaled = next;
        lastScaled = next;
      }
    };

    if (viewportW <= 768) {
      setHeroMinH(null);
      setStageStyle('100%', '');
      setHostHeight('');
      setScaledAttr('false');
      return;
    }

    const scale = Math.min(1, hostW / designWidthPx);
    if (scale >= 0.995) {
      setStageStyle('100%', '');
      setHostHeight('');
      if (stageNaturalH > 0) {
        setHeroMinH(`${stageNaturalH}px`);
      }
      setScaledAttr('false');
      return;
    }

    setStageStyle(`${designWidthPx}px`, `scale(${scale.toFixed(5)})`);
    if (stageNaturalH > 0) {
      setHeroMinH(`${stageNaturalH}px`);
      setHostHeight(`${Math.ceil(stageNaturalH * scale)}px`);
    }
    setScaledAttr('true');
  };

  const scheduleSync = () => {
    if (rafId !== 0) return;
    rafId = requestAnimationFrame(applySync);
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleSync) : null;
  ro?.observe(host);
  ro?.observe(stage);
  window.addEventListener('resize', scheduleSync);
  host.addEventListener('gm:sync-stage', applySync);
  applySync();

  return () => {
    if (rafId !== 0) cancelAnimationFrame(rafId);
    ro?.disconnect();
    window.removeEventListener('resize', scheduleSync);
    host.removeEventListener('gm:sync-stage', applySync);
  };
}
