export type LocaleCode =
  | 'en'
  | 'es'
  | 'zh'
  | 'hi'
  | 'pt'
  | 'fr'
  | 'de'
  | 'ja'
  | 'ko'
  | 'ru'
  | 'bg';

export interface LanguageOption {
  readonly code: LocaleCode;
  /** Endonym displayed in the language's own script (e.g. "Български", "日本語"). */
  readonly nativeName: string;
  /** English name shown alongside the endonym in Settings for discoverability. */
  readonly englishName: string;
  /** Short 2-letter badge code for compact controls (e.g. landing page header). */
  readonly shortCode: string;
}

export const DEFAULT_LOCALE: LocaleCode = 'en';

export const LOCALE_STORAGE_KEY = 'gt_language';
export const PENDING_LOCALE_STORAGE_KEY = 'gt_language_pending';

/**
 * 10 most popular global languages plus Bulgarian (11 total).
 * English is always the default when no user choice has been saved.
 */
export const SUPPORTED_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en', nativeName: 'English', englishName: 'English', shortCode: 'EN' },
  { code: 'es', nativeName: 'Español', englishName: 'Spanish', shortCode: 'ES' },
  { code: 'zh', nativeName: '简体中文', englishName: 'Chinese (Simplified)', shortCode: 'ZH' },
  { code: 'hi', nativeName: 'हिन्दी', englishName: 'Hindi', shortCode: 'HI' },
  { code: 'pt', nativeName: 'Português', englishName: 'Portuguese', shortCode: 'PT' },
  { code: 'fr', nativeName: 'Français', englishName: 'French', shortCode: 'FR' },
  { code: 'de', nativeName: 'Deutsch', englishName: 'German', shortCode: 'DE' },
  { code: 'ja', nativeName: '日本語', englishName: 'Japanese', shortCode: 'JA' },
  { code: 'ko', nativeName: '한국어', englishName: 'Korean', shortCode: 'KO' },
  { code: 'ru', nativeName: 'Русский', englishName: 'Russian', shortCode: 'RU' },
  { code: 'bg', nativeName: 'Български', englishName: 'Bulgarian', shortCode: 'BG' },
];

const SUPPORTED_LOCALE_SET: ReadonlySet<string> = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

export function isSupportedLocale(value: unknown): value is LocaleCode {
  return typeof value === 'string' && SUPPORTED_LOCALE_SET.has(value);
}

export function normalizeLocale(value: unknown): LocaleCode {
  if (typeof value !== 'string') return DEFAULT_LOCALE;
  const trimmed = value.trim().toLowerCase();
  if (SUPPORTED_LOCALE_SET.has(trimmed)) return trimmed as LocaleCode;
  const base = trimmed.split('-')[0] ?? '';
  if (SUPPORTED_LOCALE_SET.has(base)) return base as LocaleCode;
  return DEFAULT_LOCALE;
}

export function getLanguageOption(code: LocaleCode): LanguageOption {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0]!;
}

export function readStoredLocale(): LocaleCode {
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isSupportedLocale(raw) ? raw : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function writeStoredLocale(locale: LocaleCode): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore private browsing / quota storage failures.
  }
}

export function readPendingLocale(): LocaleCode | null {
  try {
    const raw = window.localStorage.getItem(PENDING_LOCALE_STORAGE_KEY);
    return isSupportedLocale(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writePendingLocale(locale: LocaleCode): void {
  try {
    window.localStorage.setItem(PENDING_LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore private browsing / quota storage failures.
  }
}

export function clearPendingLocale(): void {
  try {
    window.localStorage.removeItem(PENDING_LOCALE_STORAGE_KEY);
  } catch {
    // Ignore private browsing / quota storage failures.
  }
}
