import type { LocaleCode } from '../catalog';
import type { LandingDictionary } from './en';

type LandingLoader = () => Promise<LandingDictionary>;

/**
 * Lazy-loaded per-locale landing page dictionaries.
 * Vite splits each non-English locale into a tiny async chunk (~2-3 KB)
 * that is never downloaded for default English visitors.
 */
const LANDING_LOADERS: Readonly<Record<Exclude<LocaleCode, 'en'>, LandingLoader>> = {
  es: () => import('./es').then((m) => m.landingEs),
  zh: () => import('./zh').then((m) => m.landingZh),
  hi: () => import('./hi').then((m) => m.landingHi),
  pt: () => import('./pt').then((m) => m.landingPt),
  fr: () => import('./fr').then((m) => m.landingFr),
  de: () => import('./de').then((m) => m.landingDe),
  ja: () => import('./ja').then((m) => m.landingJa),
  ko: () => import('./ko').then((m) => m.landingKo),
  ru: () => import('./ru').then((m) => m.landingRu),
  bg: () => import('./bg').then((m) => m.landingBg),
};

const cache = new Map<Exclude<LocaleCode, 'en'>, LandingDictionary>();

export async function loadLandingDictionary(
  locale: Exclude<LocaleCode, 'en'>,
): Promise<LandingDictionary> {
  const hit = cache.get(locale);
  if (hit) return hit;
  const dict = await LANDING_LOADERS[locale]();
  cache.set(locale, dict);
  return dict;
}
