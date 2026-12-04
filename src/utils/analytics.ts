import { isTauriRuntime } from '../audio/nativeRhythmBridge';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * Formats an SPA HashRouter path into a clean canonical `/app/...` path for Google Analytics / GTM.
 */
export function formatWebAppPagePath(pathname: string, search = ''): string {
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const normalized = cleanPath === '/' ? '/app/' : `/app${cleanPath}`;
  return search ? `${normalized}${search}` : normalized;
}

/**
 * Emits a virtual SPA `page_view` event to Google Tag Manager / Google Analytics on web deployments.
 * No-ops inside the offline Tauri desktop app or non-browser test environments.
 */
export function trackWebPageView(pathname: string, search: string, title: string): void {
  if (typeof window === 'undefined' || isTauriRuntime()) return;
  if (window.location.protocol === 'tauri:' || window.location.hostname === 'tauri.localhost') {
    return;
  }

  const pagePath = formatWebAppPagePath(pathname, search);
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({
    event: 'page_view',
    page_path: pagePath,
    page_title: title,
    page_location: window.location.href,
  });
}
