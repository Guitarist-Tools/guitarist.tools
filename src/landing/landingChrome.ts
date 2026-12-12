import type { LandingDictionary, LandingTranslationKey } from '../i18n/landing/en';

export type LandingTextResolver = (key: LandingTranslationKey, fallback: string) => string;

/** Synchronizes the header theme toggle icon, localized label, and tooltip with the active scheme. */
export function syncThemeToggleUi(resolveText: LandingTextResolver): void {
  const theme = window.gtAppearance.getSnapshot().resolvedScheme;
  const toggle = document.getElementById('theme-toggle');
  const icon = document.getElementById('theme-toggle-icon');
  const label = document.getElementById('theme-toggle-label');
  const nextScheme = theme === 'dark' ? 'light' : 'dark';
  const visibleLabel =
    theme === 'dark'
      ? resolveText('nav.themeLight', 'Light')
      : resolveText('nav.themeDark', 'Dark');

  if (toggle) {
    toggle.setAttribute('title', `Switch to ${nextScheme} mode`);
  }
  if (icon) {
    icon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
  }
  if (label) {
    label.textContent = visibleLabel;
  }
}

/** Captures the initial English HTML of static `[data-i18n]` nodes for lossless revert to English. */
export function captureEnglishI18nSnapshot(): Map<HTMLElement, string> {
  const snapshot = new Map<HTMLElement, string>();
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    if (el.dataset.i18nDynamic === 'true') return;
    snapshot.set(el, el.innerHTML);
  });
  return snapshot;
}

/** Restores static `[data-i18n]` nodes from a previously captured English snapshot. */
export function restoreEnglishI18nSnapshot(
  snapshot: ReadonlyMap<HTMLElement, string> | null,
): void {
  if (!snapshot) return;
  snapshot.forEach((html, el) => {
    el.innerHTML = html;
  });
}

/** Applies translated text from a landing dictionary to all static `[data-i18n]` nodes. */
export function applyDictionaryToI18nNodes(dict: LandingDictionary): void {
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    if (el.dataset.i18nDynamic === 'true') return;
    const key = el.dataset.i18n as LandingTranslationKey | undefined;
    if (key && key in dict) {
      el.textContent = dict[key];
    }
  });
}
