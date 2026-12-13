import { createContext, useContext } from 'react';
import { DEFAULT_LOCALE, type LocaleCode } from './catalog';
import { translateFromDict, type InterpolationVars } from './loader';
import { en, type TranslationKey } from './locales/en';

export type TranslateFn = (key: TranslationKey, vars?: InterpolationVars) => string;

export interface I18nContextValue {
  readonly locale: LocaleCode;
  readonly isLoadingLocale: boolean;
  readonly setLocale: (next: LocaleCode) => void;
  readonly t: TranslateFn;
}

export const I18nContext = createContext<I18nContextValue | null>(null);

const FALLBACK_I18N: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  isLoadingLocale: false,
  setLocale: () => {},
  t: (key, vars) => translateFromDict(en, key, vars),
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext) ?? FALLBACK_I18N;
}
