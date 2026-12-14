import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePractice } from '../state/store';
import {
  clearPendingLocale,
  DEFAULT_LOCALE,
  normalizeLocale,
  readPendingLocale,
  readStoredLocale,
  writeStoredLocale,
  type LocaleCode,
} from './catalog';
import {
  getCachedDictionary,
  loadLocaleDictionary,
  translateFromDict,
  type InterpolationVars,
} from './loader';
import { en, type TranslationDictionary, type TranslationKey } from './locales/en';
import { I18nContext, type I18nContextValue } from './useI18n';

/**
 * Lightweight, zero-overhead i18n provider.
 * - Defaults strictly to English (`en`) with synchronous zero-chunk boot.
 * - Lazily imports ONLY the active non-English locale chunk when selected.
 * - Persists choice to both `PracticeData.language` (Web + Desktop practice.json + JSON backups)
 *   and `localStorage['gt_language']` (shared with static landing page `index.html`).
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const { data, setLanguage } = usePractice();
  const [pendingLocale, setPendingLocale] = useState<LocaleCode | null>(() => readPendingLocale());
  const resolvedLocale: LocaleCode =
    pendingLocale ?? (data.language ? normalizeLocale(data.language) : readStoredLocale());

  const [loadedState, setLoadedState] = useState<{
    readonly locale: LocaleCode;
    readonly dict: TranslationDictionary;
  }>(() => ({
    locale: DEFAULT_LOCALE,
    dict: getCachedDictionary(resolvedLocale) ?? en,
  }));

  const [loadingTarget, setLoadingTarget] = useState<LocaleCode | null>(null);
  const requestSeqRef = useRef(0);

  // Keep <html lang="..."> and lightweight localStorage key in sync
  useEffect(() => {
    document.documentElement.lang = resolvedLocale;
    writeStoredLocale(resolvedLocale);
  }, [resolvedLocale]);

  // Consume explicit landing-page language switches once on mount so returning users
  // don't have their choice overwritten by a stale PracticeData.language.
  useEffect(() => {
    if (!pendingLocale) return;
    clearPendingLocale();
    if (data.language !== pendingLocale) {
      setLanguage(pendingLocale);
    }
    window.queueMicrotask(() => setPendingLocale(null));
  }, [data.language, pendingLocale, setLanguage]);

  // If the user picked a language on the landing page before opening the app, sync it into PracticeData once
  useEffect(() => {
    if (!pendingLocale && !data.language && resolvedLocale !== DEFAULT_LOCALE) {
      setLanguage(resolvedLocale);
    }
  }, [data.language, pendingLocale, resolvedLocale, setLanguage]);

  // Lazily load non-English locale chunk strictly on demand
  useEffect(() => {
    const cached = getCachedDictionary(resolvedLocale);
    if (cached) {
      window.queueMicrotask(() => {
        setLoadedState((prev) =>
          prev.locale === resolvedLocale && prev.dict === cached
            ? prev
            : { locale: resolvedLocale, dict: cached },
        );
        setLoadingTarget(null);
      });
      return;
    }

    const seq = ++requestSeqRef.current;
    window.queueMicrotask(() => setLoadingTarget(resolvedLocale));
    void loadLocaleDictionary(resolvedLocale)
      .then((dict) => {
        if (requestSeqRef.current !== seq) return;
        setLoadedState({ locale: resolvedLocale, dict });
        setLoadingTarget(null);
      })
      .catch(() => {
        if (requestSeqRef.current !== seq) return;
        setLoadedState({ locale: DEFAULT_LOCALE, dict: en });
        setLoadingTarget(null);
      });
  }, [resolvedLocale]);

  const setLocale = useCallback(
    (next: LocaleCode) => {
      const safe = normalizeLocale(next);
      clearPendingLocale();
      setPendingLocale(null);
      writeStoredLocale(safe);
      setLanguage(safe);
    },
    [setLanguage],
  );

  const activeDict = loadedState.dict;
  const isLoadingLocale = loadingTarget !== null && loadingTarget !== loadedState.locale;

  const t = useCallback(
    (key: TranslationKey, vars?: InterpolationVars) => translateFromDict(activeDict, key, vars),
    [activeDict],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale: resolvedLocale,
      isLoadingLocale,
      setLocale,
      t,
    }),
    [isLoadingLocale, resolvedLocale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
