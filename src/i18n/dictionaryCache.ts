import type { LocaleCode } from './catalog';
import type { TranslationDictionary } from './locales/en';

const dictionaryCache = new Map<LocaleCode, TranslationDictionary>();

/** Returns an already-loaded translation dictionary without importing locale bundles. */
export function getCachedDictionary(locale: LocaleCode): TranslationDictionary | undefined {
  return dictionaryCache.get(locale);
}

/** Registers a loaded translation dictionary in the shared in-memory cache. */
export function setCachedDictionary(locale: LocaleCode, dict: TranslationDictionary): void {
  dictionaryCache.set(locale, dict);
}
