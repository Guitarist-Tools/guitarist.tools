import type { LandingDictionary, LandingTranslationKey } from '../i18n/landing/en';

export type LandingTextResolver = (key: LandingTranslationKey, fallback: string) => string;

const COMPACT_HEADER_QUERY = '(max-width: 1080px)';

function supportsPopoverApi(): boolean {
  return typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');
}

function isPanelOpen(panel: HTMLElement, usePopover: boolean): boolean {
  if (usePopover) {
    try {
      return panel.matches(':popover-open');
    } catch {
      return panel.classList.contains('is-open');
    }
  }
  return panel.classList.contains('is-open');
}

function syncMenuButtonState(
  button: HTMLButtonElement,
  isOpen: boolean,
  resolveText?: LandingTextResolver,
): void {
  button.setAttribute('aria-expanded', String(isOpen));
  const openLabel = resolveText?.('nav.openMenu', 'Open menu') ?? 'Open menu';
  const closeLabel = resolveText?.('nav.closeMenu', 'Close menu') ?? 'Close menu';
  button.setAttribute('aria-label', isOpen ? closeLabel : openLabel);
}

function closeHeaderPanel(
  panel: HTMLElement,
  toggleBtn: HTMLButtonElement,
  hasPopover: boolean,
  resolveText?: LandingTextResolver,
): void {
  if (hasPopover && panel.hasAttribute('popover')) {
    if (isPanelOpen(panel, true)) panel.hidePopover();
    return;
  }
  if (!panel.classList.contains('is-open')) return;
  panel.classList.remove('is-open');
  syncMenuButtonState(toggleBtn, false, resolveText);
}

/**
 * Wires the responsive single-row header menu panel.
 * Uses native `popover="auto"` below 980px (with a class fallback when unsupported)
 * and restores the same DOM tree inline on desktop viewports.
 */
export function initHeaderMenu(resolveText?: LandingTextResolver): () => void {
  const panel = document.getElementById('header-menu-panel');
  const toggleBtn = document.getElementById('header-menu-toggle') as HTMLButtonElement | null;
  if (!panel || !toggleBtn) return () => {};

  const hasPopover = supportsPopoverApi();
  const mq = window.matchMedia(COMPACT_HEADER_QUERY);
  const close = (): void => closeHeaderPanel(panel, toggleBtn, hasPopover, resolveText);

  const syncViewportMode = (): void => {
    if (mq.matches) {
      if (hasPopover && !panel.hasAttribute('popover')) panel.setAttribute('popover', 'auto');
      syncMenuButtonState(toggleBtn, isPanelOpen(panel, hasPopover), resolveText);
      return;
    }
    close();
    panel.removeAttribute('popover');
    panel.classList.remove('is-open');
    syncMenuButtonState(toggleBtn, false, resolveText);
  };

  const onPopoverToggle = (event: Event): void => {
    syncMenuButtonState(toggleBtn, (event as ToggleEvent).newState === 'open', resolveText);
  };
  const onFallbackClick = (): void => {
    if (hasPopover || !mq.matches) return;
    const nextOpen = !panel.classList.contains('is-open');
    panel.classList.toggle('is-open', nextOpen);
    syncMenuButtonState(toggleBtn, nextOpen, resolveText);
  };
  const onDocumentClick = (event: MouseEvent): void => {
    if (hasPopover || !panel.classList.contains('is-open')) return;
    const target = event.target as Node | null;
    if (target && !panel.contains(target) && !toggleBtn.contains(target)) close();
  };
  const onDocumentKeydown = (event: KeyboardEvent): void => {
    if (hasPopover || event.key !== 'Escape' || !panel.classList.contains('is-open')) return;
    close();
    toggleBtn.focus();
  };
  const onPanelLinkClick = (event: MouseEvent): void => {
    if (!mq.matches) return;
    if ((event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]')) close();
  };

  syncViewportMode();
  mq.addEventListener('change', syncViewportMode);
  panel.addEventListener('toggle', onPopoverToggle);
  panel.addEventListener('click', onPanelLinkClick);
  toggleBtn.addEventListener('click', onFallbackClick);
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);

  return () => {
    mq.removeEventListener('change', syncViewportMode);
    panel.removeEventListener('toggle', onPopoverToggle);
    panel.removeEventListener('click', onPanelLinkClick);
    toggleBtn.removeEventListener('click', onFallbackClick);
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('keydown', onDocumentKeydown);
  };
}

/**
 * Fallback scroll-edge fade observer for horizontal tab strips in browsers
 * without CSS scroll-driven animations (`animation-timeline: scroll()`).
 */
export function initScrollFadeHints(scroller: HTMLElement | null): () => void {
  if (!scroller) return () => {};
  if (typeof CSS !== 'undefined' && CSS.supports('animation-timeline', 'scroll()')) {
    return () => {};
  }
  const first = scroller.firstElementChild;
  const last = scroller.lastElementChild;
  if (!first || !last || typeof IntersectionObserver === 'undefined') return () => {};

  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, intersectionRatio } of entries) {
        const hasMore = intersectionRatio < 1;
        if (target === first) scroller.classList.toggle('more-start', hasMore);
        if (target === last) scroller.classList.toggle('more-end', hasMore);
      }
    },
    { root: scroller, threshold: 1, rootMargin: '1px' },
  );
  observer.observe(first);
  observer.observe(last);

  return () => observer.disconnect();
}

/** Synchronizes the header theme toggle icon, localized label, and tooltip with the active scheme. */
export function syncThemeToggleUi(resolveText: LandingTextResolver): void {
  const theme = window.gtAppearance.getSnapshot().resolvedScheme;
  const toggle = document.getElementById('theme-toggle');
  const icon = document.getElementById('theme-toggle-icon');
  const label = document.getElementById('theme-toggle-label');
  const visibleLabel =
    theme === 'dark'
      ? resolveText('nav.themeLight', 'Light')
      : resolveText('nav.themeDark', 'Dark');
  const titleText =
    theme === 'dark'
      ? resolveText('nav.switchToLight', 'Switch to light mode')
      : resolveText('nav.switchToDark', 'Switch to dark mode');

  if (toggle) {
    toggle.setAttribute('title', titleText);
  }
  if (icon) {
    icon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
  }
  if (label) {
    label.textContent = visibleLabel;
  }
}

/** Formats a landing template string containing `{name}` placeholders. */
export function formatLandingTemplate(
  template: string,
  vars: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

/** Captures the initial English HTML of static `[data-i18n]` nodes for lossless revert to English. */
export function captureEnglishI18nSnapshot(
  root: ParentNode = document,
  snapshot: Map<HTMLElement, string> = new Map<HTMLElement, string>(),
): Map<HTMLElement, string> {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    if (el.dataset.i18nDynamic === 'true') return;
    if (!snapshot.has(el)) {
      snapshot.set(el, el.innerHTML);
    }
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
export function applyDictionaryToI18nNodes(
  dict: LandingDictionary,
  root: ParentNode = document,
): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    if (el.dataset.i18nDynamic === 'true') return;
    const key = el.dataset.i18n as LandingTranslationKey | undefined;
    if (key && key in dict) {
      el.textContent = dict[key];
    }
  });
}
