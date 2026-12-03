import '../styles/index.css';
import './landing.css';
import {
  DEFAULT_LOCALE,
  normalizeLocale,
  readStoredLocale,
  writeStoredLocale,
  type LocaleCode,
} from '../i18n/catalog';
import type { LandingDictionary, LandingTranslationKey } from '../i18n/landing/en';
import { loadLandingDictionary } from '../i18n/landing/loader';

const THEME_KEY = 'color-scheme';
const YOUTUBE_ID = 'UYn9fmuRc7U';

interface ShowcaseMeta {
  readonly titleKey: LandingTranslationKey;
  readonly badgeKey: LandingTranslationKey;
  readonly defaultTitle: string;
  readonly defaultBadge: string;
  readonly darkSrc: string;
  readonly lightSrc: string;
  readonly alt: string;
}

const SHOWCASE_SCREENS: Record<string, ShowcaseMeta> = {
  songs: {
    titleKey: 'showcase.titleSongs',
    badgeKey: 'showcase.badgeDesktop',
    defaultTitle: 'guitarist.tools — Songs Studio',
    defaultBadge: 'Desktop release',
    darkSrc: './screenshots/songs-dark.webp',
    lightSrc: './screenshots/songs-light.webp',
    alt: 'guitarist.tools Songs Studio showing multi-stem waveforms, loop controls, and the Smart Metronome bar',
  },
  tabs: {
    titleKey: 'showcase.titleTabs',
    badgeKey: 'showcase.badgeWebDesktop',
    defaultTitle: 'guitarist.tools — Tabs Library & Editor',
    defaultBadge: 'Web & Desktop',
    darkSrc: './screenshots/tabs-dark.webp',
    lightSrc: './screenshots/tabs-light.webp',
    alt: 'guitarist.tools Tab Editor showing labeled studio toolbar bands, guitar tablature with bends and vibrato, and rig playback selector',
  },
  rigs: {
    titleKey: 'showcase.titleRigs',
    badgeKey: 'showcase.badgeWebDesktop',
    defaultTitle: 'guitarist.tools — Rig Builder',
    defaultBadge: 'Web & Desktop',
    darkSrc: './screenshots/rig-dark.webp',
    lightSrc: './screenshots/rig-light.webp',
    alt: 'guitarist.tools Rig Builder showing an EVH 5150 III Neural Amp Modeler head, Mesa 4x12 cabinet IR, reverb, and Tube Screamer pedalboard',
  },
};

let activeShowcaseId = 'songs';
let activeLandingDict: LandingDictionary | null = null;
let englishHtmlSnapshot: Map<HTMLElement, string> | null = null;
let englishDocTitle: string | null = null;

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

  if (toggle) {
    toggle.setAttribute('aria-label', `Switch to ${nextLabel} mode`);
    toggle.setAttribute('title', `Switch to ${nextLabel} mode`);
  }
  if (icon) icon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
  if (label) {
    label.textContent =
      theme === 'dark'
        ? (activeLandingDict?.['nav.themeLight'] ?? 'Light')
        : (activeLandingDict?.['nav.themeDark'] ?? 'Dark');
  }

  document.querySelectorAll<HTMLImageElement>('img[data-dark][data-light]').forEach((img) => {
    const targetSrc = theme === 'dark' ? img.dataset.dark : img.dataset.light;
    if (targetSrc && img.getAttribute('src') !== targetSrc) {
      img.setAttribute('src', targetSrc);
    }
  });
}

function syncActiveShowcaseHeader(): void {
  const meta = SHOWCASE_SCREENS[activeShowcaseId];
  if (!meta) return;
  const titleEl = document.getElementById('hero-shot-title');
  const badgeEl = document.getElementById('hero-shot-badge');
  if (titleEl) {
    titleEl.textContent = activeLandingDict?.[meta.titleKey] ?? meta.defaultTitle;
  }
  if (badgeEl) {
    badgeEl.textContent = activeLandingDict?.[meta.badgeKey] ?? meta.defaultBadge;
  }
}

function captureEnglishSnapshotOnce(): void {
  if (englishHtmlSnapshot) return;
  englishDocTitle = document.title;
  englishHtmlSnapshot = new Map();
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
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
      const key = el.dataset.i18n as LandingTranslationKey | undefined;
      if (key && key in dict) {
        el.textContent = dict[key];
      }
    });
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
  const imgEl = document.getElementById('hero-shot-img') as HTMLImageElement | null;
  if (tabs.length === 0 || !imgEl) return;

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const id = tab.dataset.showcaseTab;
      if (!id || !(id in SHOWCASE_SCREENS)) return;
      activeShowcaseId = id;
      const meta = SHOWCASE_SCREENS[id]!;
      const theme = getResolvedTheme();

      for (const candidate of tabs) {
        const isActive = candidate === tab;
        candidate.setAttribute('aria-selected', String(isActive));
        candidate.classList.toggle('showcase-tab-active', isActive);
      }

      syncActiveShowcaseHeader();
      imgEl.dataset.dark = meta.darkSrc;
      imgEl.dataset.light = meta.lightSrc;
      imgEl.alt = meta.alt;
      imgEl.setAttribute('src', theme === 'dark' ? meta.darkSrc : meta.lightSrc);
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

initThemeToggle();
initShowcaseTabs();
initYouTubeFacade();
initLanguageSwitcher();
