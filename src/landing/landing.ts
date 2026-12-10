import {
  DEFAULT_LOCALE,
  normalizeLocale,
  readStoredLocale,
  writeStoredLocale,
  type LocaleCode,
} from '../i18n/catalog';
import type { LandingDictionary, LandingTranslationKey } from '../i18n/landing/en';
import { loadLandingDictionary } from '../i18n/landing/loader';
import {
  activateLiveRigMock,
  initAppMocks,
  setHeroLandingInstrument,
  stopLandingSongPlayback,
  stopLandingTabPlayback,
  syncMockDynamicTranslations,
} from './landingMocks';
import type { LandingInstrument } from './landingMockShell';
import { initJamShowcase, initSyncInspectorToggle } from './landingJamShowcase';

const THEME_KEY = 'color-scheme';
const YOUTUBE_ID = 'UYn9fmuRc7U';

interface ShowcaseMeta {
  readonly titleKey: LandingTranslationKey;
  readonly badgeKey: LandingTranslationKey;
  readonly defaultTitle: string;
  readonly defaultBadge: string;
}

const SHOWCASE_SCREENS: Record<string, ShowcaseMeta> = {
  songs: {
    titleKey: 'showcase.titleSongs',
    badgeKey: 'showcase.badgeDesktop',
    defaultTitle: 'guitarist.tools — Songs Studio',
    defaultBadge: 'Desktop release',
  },
  tabs: {
    titleKey: 'showcase.titleTabs',
    badgeKey: 'showcase.badgeWebDesktop',
    defaultTitle: 'guitarist.tools — Tabs Library & Editor',
    defaultBadge: 'Web & Desktop',
  },
  rigs: {
    titleKey: 'showcase.titleRigs',
    badgeKey: 'showcase.badgeWebDesktop',
    defaultTitle: 'guitarist.tools — Rig Builder',
    defaultBadge: 'Web & Desktop',
  },
  scales: {
    titleKey: 'showcase.titleScales',
    badgeKey: 'showcase.badgeWebDesktop',
    defaultTitle: 'guitarist.tools — Scale Explorer',
    defaultBadge: 'Web & Desktop',
  },
};

let activeShowcaseId = 'songs';
let activeHeroInstrument: LandingInstrument = 'guitar';
let activeLandingDict: LandingDictionary | null = null;
let englishHtmlSnapshot: Map<HTMLElement, string> | null = null;
let englishDocTitle: string | null = null;

function resolveLandingText(key: LandingTranslationKey, fallback: string): string {
  return activeLandingDict?.[key] ?? fallback;
}

function getResolvedTheme(): 'light' | 'dark' {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  const content = meta?.content;
  if (content === 'light' || content === 'dark') return content;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function syncThemeUI(theme: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = theme;

  const toggle = document.getElementById('theme-toggle');
  const icon = document.getElementById('theme-toggle-icon');
  const label = document.getElementById('theme-toggle-label');
  const nextLabel = theme === 'dark' ? 'light' : 'dark';
  const visibleLabel =
    theme === 'dark'
      ? resolveLandingText('nav.themeLight', 'Light')
      : resolveLandingText('nav.themeDark', 'Dark');

  if (toggle) {
    toggle.setAttribute('title', `Switch to ${nextLabel} mode`);
  }
  if (icon) icon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
  if (label) {
    label.textContent = visibleLabel;
  }
}

function syncActiveShowcaseHeader(): void {
  const meta = SHOWCASE_SCREENS[activeShowcaseId];
  if (!meta) return;
  const titleEl = document.getElementById('hero-shot-title');
  const badgeEl = document.getElementById('hero-shot-badge');
  if (titleEl) {
    const baseTitle = resolveLandingText(meta.titleKey, meta.defaultTitle);
    const instSuffix =
      activeHeroInstrument === 'bass'
        ? ` · ${resolveLandingText('showcase.instBass', 'Bass')}`
        : '';
    titleEl.textContent = `${baseTitle}${instSuffix}`;
  }
  if (badgeEl) {
    badgeEl.textContent = resolveLandingText(meta.badgeKey, meta.defaultBadge);
  }
}

function captureEnglishSnapshotOnce(): void {
  if (englishHtmlSnapshot) return;
  englishDocTitle = document.title;
  englishHtmlSnapshot = new Map();
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    if (el.dataset.i18nDynamic === 'true') return;
    englishHtmlSnapshot!.set(el, el.innerHTML);
  });
}

async function applyLandingLocale(locale: LocaleCode): Promise<void> {
  document.documentElement.lang = locale;
  const langSelect = document.getElementById('lang-select') as HTMLSelectElement | null;
  if (langSelect && langSelect.value !== locale) {
    langSelect.value = locale;
  }

  if (locale === 'en') {
    activeLandingDict = null;
    if (englishHtmlSnapshot) {
      englishHtmlSnapshot.forEach((html, el) => {
        el.innerHTML = html;
      });
    }
    if (englishDocTitle) {
      document.title = englishDocTitle;
    }
    if (langSelect) {
      langSelect.setAttribute('aria-label', 'Select language');
    }
    syncMockDynamicTranslations('en', resolveLandingText);
    syncThemeUI(getResolvedTheme());
    syncActiveShowcaseHeader();
    return;
  }

  captureEnglishSnapshotOnce();
  try {
    const dict = await loadLandingDictionary(locale);
    // Abort if user switched away while chunk was loading
    if (readStoredLocale() !== locale) return;
    activeLandingDict = dict;
    document.title = dict['meta.title'];
    if (langSelect) {
      langSelect.setAttribute('aria-label', dict['nav.langAria']);
    }
    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      if (el.dataset.i18nDynamic === 'true') return;
      const key = el.dataset.i18n as LandingTranslationKey | undefined;
      if (key && key in dict) {
        el.textContent = dict[key];
      }
    });
    syncMockDynamicTranslations(locale, resolveLandingText);
    syncThemeUI(getResolvedTheme());
    syncActiveShowcaseHeader();
  } catch {
    // Keep English fallback intact if offline or chunk failed
  }
}

function initLanguageSwitcher(): void {
  const initialLocale = readStoredLocale();
  const langSelect = document.getElementById('lang-select') as HTMLSelectElement | null;

  if (langSelect) {
    langSelect.value = initialLocale;
    langSelect.addEventListener('change', () => {
      const next = normalizeLocale(langSelect.value);
      writeStoredLocale(next);
      void applyLandingLocale(next);
    });
  }

  // Zero work & zero dynamic imports for default English visitors
  if (initialLocale !== DEFAULT_LOCALE) {
    void applyLandingLocale(initialLocale);
  }
}

function initThemeToggle(): void {
  syncThemeUI(getResolvedTheme());

  const toggle = document.getElementById('theme-toggle');
  toggle?.addEventListener('click', () => {
    const next: 'light' | 'dark' = getResolvedTheme() === 'dark' ? 'light' : 'dark';
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) meta.content = next;
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore storage errors in restricted contexts.
    }
    syncThemeUI(next);
  });

  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', () => {
    syncThemeUI(getResolvedTheme());
  });
}

function initShowcaseTabs(): void {
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-showcase-tab]'));
  const panels = Array.from(document.querySelectorAll<HTMLElement>('[data-hero-mock]'));
  if (tabs.length === 0 || panels.length === 0) return;

  const activateTab = (tab: HTMLButtonElement) => {
    const id = tab.dataset.showcaseTab;
    if (!id || !(id in SHOWCASE_SCREENS)) return;
    activeShowcaseId = id;

    for (const candidate of tabs) {
      const isActive = candidate === tab;
      candidate.setAttribute('aria-selected', String(isActive));
      candidate.tabIndex = isActive ? 0 : -1;
      candidate.classList.toggle('showcase-tab-active', isActive);
    }

    if (id !== 'tabs') {
      stopLandingTabPlayback();
    }
    if (id !== 'songs') {
      stopLandingSongPlayback();
    }
    document.dispatchEvent(new Event('gm:stop-jam-preview'));

    for (const panel of panels) {
      const isTarget = panel.dataset.heroMock === id;
      panel.hidden = !isTarget;
      if (isTarget) {
        panel.dispatchEvent(new Event('gm:sync-stage'));
      }
      // Strictly lazy-load the NAM audio engine ONLY when user opens the Tabs or Rigs showcase tab
      if (isTarget && (id === 'rigs' || id === 'tabs')) {
        activateLiveRigMock(panel);
      }
    }

    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    window.dispatchEvent(new Event('resize'));
    syncActiveShowcaseHeader();
  };

  for (const tab of tabs) {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', (e) => {
      const idx = tabs.indexOf(tab);
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        const nextTab = tabs[nextIdx];
        if (nextTab) {
          activateTab(nextTab);
          nextTab.focus();
        }
      }
    });
  }

  // Hero Guitar | Bass mode toggle (radiogroup with roving tabindex + arrow keys)
  const instBtns = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-hero-instrument]'),
  );
  const activateInstrument = (btn: HTMLButtonElement) => {
    const next = btn.dataset.heroInstrument as LandingInstrument | undefined;
    if (next !== 'guitar' && next !== 'bass') return;
    activeHeroInstrument = next;
    for (const candidate of instBtns) {
      const isActive = candidate === btn;
      candidate.setAttribute('aria-checked', String(isActive));
      candidate.tabIndex = isActive ? 0 : -1;
      candidate.classList.toggle('showcase-inst-active', isActive);
    }
    setHeroLandingInstrument(next);
    syncActiveShowcaseHeader();
    // Sync proportional stage height if Bass/Guitar tab staff height changed
    for (const panel of panels) {
      if (!panel.hidden) {
        panel.dispatchEvent(new Event('gm:sync-stage'));
      }
    }
  };

  for (const btn of instBtns) {
    btn.addEventListener('click', () => activateInstrument(btn));
    btn.addEventListener('keydown', (e) => {
      if (
        e.key === 'ArrowRight' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp'
      ) {
        e.preventDefault();
        const idx = instBtns.indexOf(btn);
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        const nextBtn = instBtns[(idx + step + instBtns.length) % instBtns.length];
        if (nextBtn) {
          activateInstrument(nextBtn);
          nextBtn.focus();
        }
      }
    });
  }
}

function initYouTubeFacade(): void {
  const posterBtn = document.getElementById('yt-poster-btn');
  const posterImg = document.getElementById('yt-poster-img') as HTMLImageElement | null;
  const frame = document.getElementById('yt-video-frame');

  posterImg?.addEventListener('error', () => {
    if (!posterImg.src.includes('hqdefault')) {
      posterImg.src = `https://i.ytimg.com/vi/${YOUTUBE_ID}/hqdefault.jpg`;
    }
  });

  posterBtn?.addEventListener('click', () => {
    if (!frame) return;
    const iframe = document.createElement('iframe');
    iframe.className = 'video-iframe';
    iframe.src = `https://www.youtube-nocookie.com/embed/${YOUTUBE_ID}?autoplay=1&rel=0`;
    iframe.title = 'guitarist.tools walkthrough video';
    iframe.allow =
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.allowFullscreen = true;
    frame.replaceChildren(iframe);
  });
}

// Mount interactive app mocks BEFORE language switcher so English snapshots cover mock labels too
initAppMocks();
initJamShowcase();
initSyncInspectorToggle();
initThemeToggle();
initShowcaseTabs();
initYouTubeFacade();
initLanguageSwitcher();
