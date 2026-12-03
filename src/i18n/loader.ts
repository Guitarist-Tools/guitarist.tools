import type { LocaleCode } from './catalog';
import { en, type TranslationDictionary, type TranslationKey } from './locales/en';

export type InterpolationVars = Readonly<Record<string, string | number>>;

const dictionaryCache = new Map<LocaleCode, TranslationDictionary>([['en', en]]);
const inFlightLoads = new Map<LocaleCode, Promise<TranslationDictionary>>();

/**
 * Explicit Vite code-split dynamic import table.
 * Each non-English locale compiles into its own async JS chunk and is NEVER downloaded,
 * parsed, or allocated unless the user explicitly selects that language.
 */
const LOCALE_LOADERS: Readonly<Record<Exclude<LocaleCode, 'en'>, () => Promise<TranslationDictionary>>> = {
  es: () => import('./locales/es').then((m) => m.es),
  zh: () => import('./locales/zh').then((m) => m.zh),
  hi: () => import('./locales/hi').then((m) => m.hi),
  pt: () => import('./locales/pt').then((m) => m.pt),
  fr: () => import('./locales/fr').then((m) => m.fr),
  de: () => import('./locales/de').then((m) => m.de),
  ja: () => import('./locales/ja').then((m) => m.ja),
  ko: () => import('./locales/ko').then((m) => m.ko),
  ru: () => import('./locales/ru').then((m) => m.ru),
  bg: () => import('./locales/bg').then((m) => m.bg),
};

export function getCachedDictionary(locale: LocaleCode): TranslationDictionary | undefined {
  return dictionaryCache.get(locale);
}

/**
 * Lazily loads and caches a single locale dictionary on demand.
 * English resolves synchronously from memory with zero network or dynamic-import cost.
 */
export function loadLocaleDictionary(locale: LocaleCode): Promise<TranslationDictionary> {
  const cached = dictionaryCache.get(locale);
  if (cached) return Promise.resolve(cached);

  const pending = inFlightLoads.get(locale);
  if (pending) return pending;

  const loader = LOCALE_LOADERS[locale as Exclude<LocaleCode, 'en'>];
  const promise = loader()
    .then((dict) => {
      dictionaryCache.set(locale, dict);
      inFlightLoads.delete(locale);
      return dict;
    })
    .catch((err) => {
      inFlightLoads.delete(locale);
      throw err;
    });

  inFlightLoads.set(locale, promise);
  return promise;
}

/**
 * Zero-allocation fast-path O(1) translator.
 * When `vars` is omitted, returns the raw string directly from the dictionary map.
 */
export function translateFromDict(
  dict: TranslationDictionary,
  key: TranslationKey,
  vars?: InterpolationVars,
): string {
  const template = dict[key] ?? en[key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}
