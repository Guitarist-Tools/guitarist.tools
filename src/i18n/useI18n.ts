import { createContext, useContext } from 'react';
import type { LocaleCode } from './catalog';
import type { InterpolationVars } from './loader';
import type { TranslationKey } from './locales/en';

export type TranslateFn = (key: TranslationKey, vars?: InterpolationVars) => string;

export interface I18nContextValue {
  readonly locale: LocaleCode;
  readonly isLoadingLocale: boolean;
  readonly setLocale: (next: LocaleCode) => void;
  readonly t: TranslateFn;
}

export const I18nContext = createContext<I18nContextValue | null>(null);

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside <I18nProvider>.');
  }
  return ctx;
}
