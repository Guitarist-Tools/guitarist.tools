/**
 * Shared interactive entrypoint for dedicated /guitar/ and /bass/ exercise pages.
 * Runs in an isolated MPA bundle (0 kB added to main landing index.html).
 */
import {
  DEFAULT_LOCALE,
  normalizeLocale,
  readStoredLocale,
  writePendingLocale,
  writeStoredLocale,
  type LocaleCode,
} from '../i18n/catalog';
import { loadLandingDictionary } from '../i18n/landing/loader';
import type { LandingDictionary, LandingTranslationKey } from '../i18n/landing/en';
import { initBassPage } from './exercisesBass';
import { initGuitarPage } from './exercisesGuitar';
import {
  applyDictionaryToI18nNodes,
  captureEnglishI18nSnapshot,
  initHeaderMenu,
  restoreEnglishI18nSnapshot,
  syncThemeToggleUi,
} from './landingChrome';

let activeLandingDict: LandingDictionary | null = null;
let englishHtmlSnapshot: Map<HTMLElement, string> | null = null;
let englishDocTitle: string | null = null;

function resolveSharedText(key: LandingTranslationKey, fallback: string): string {
  return activeLandingDict?.[key] ?? fallback;
}

function syncThemeUi(): void {
  syncThemeToggleUi(resolveSharedText);
}

function syncHeaderControlsLocale(locale: LocaleCode, dict: LandingDictionary | null): void {
  const select = document.getElementById('lang-select') as HTMLSelectElement | null;
  if (select) {
    if (select.value !== locale) select.value = locale;
    select.setAttribute('aria-label', dict ? dict['nav.langAria'] : 'Select language');
  }
  const toggleBtn = document.getElementById('header-menu-toggle');
  if (toggleBtn) {
    const isOpen = toggleBtn.getAttribute('aria-expanded') === 'true';
    toggleBtn.setAttribute(
      'aria-label',
      isOpen
        ? resolveSharedText('nav.closeMenu', 'Close menu')
        : resolveSharedText('nav.openMenu', 'Open menu'),
    );
  }
}

function initThemeAndLocale(onLocaleApplied: () => void): void {
  syncThemeUi();
  window.addEventListener('gt:theme-changed', syncThemeUi);
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const { resolvedScheme } = window.gtAppearance.getSnapshot();
    window.gtAppearance.setPreference(resolvedScheme === 'dark' ? 'light' : 'dark');
  });

  const isBass = document.body.dataset.exercisePage === 'bass';
  const select = document.getElementById('lang-select') as HTMLSelectElement | null;

  const applySharedLocale = async (locale: LocaleCode): Promise<void> => {
    document.documentElement.lang = locale;
    if (locale === 'en') {
      activeLandingDict = null;
      restoreEnglishI18nSnapshot(englishHtmlSnapshot);
      if (englishDocTitle) document.title = englishDocTitle;
      syncHeaderControlsLocale('en', null);
      syncThemeUi();
      onLocaleApplied();
      return;
    }
    englishDocTitle ??= document.title;
    englishHtmlSnapshot ??= captureEnglishI18nSnapshot();
    try {
      const dict = await loadLandingDictionary(locale);
      if (readStoredLocale() !== locale) return;
      activeLandingDict = dict;
      document.title = dict[isBass ? 'bass.metaTitle' : 'guitar.metaTitle'];
      applyDictionaryToI18nNodes(dict);
      syncHeaderControlsLocale(locale, dict);
      syncThemeUi();
      onLocaleApplied();
    } catch {
      // Keep English fallback
    }
  };

  const initial = readStoredLocale();
  if (select) {
    select.value = initial;
    select.addEventListener('change', () => {
      const next = normalizeLocale(select.value);
      writeStoredLocale(next);
      writePendingLocale(next);
      void applySharedLocale(next);
    });
  }
  if (initial !== DEFAULT_LOCALE) void applySharedLocale(initial);
}

initHeaderMenu(resolveSharedText);
let refreshDynamicLocale = (): void => {};
if (document.body.dataset.exercisePage === 'guitar') {
  refreshDynamicLocale = initGuitarPage(resolveSharedText);
} else if (document.body.dataset.exercisePage === 'bass') {
  refreshDynamicLocale = initBassPage(resolveSharedText);
}
initThemeAndLocale(() => refreshDynamicLocale());
