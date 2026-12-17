import type { ToolsPanelId } from './exercisePrefs';

export const SCALE_EXPLORER_NAV_TO = '/scale-explorer';

/**
 * Parses the `?tool=` query parameter on `/tools`, preserving legacy `?tool=caged`
 * and `?tool=scales` bookmarks.
 */
export function parseToolParam(raw: string | null): ToolsPanelId | null {
  if (!raw) return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'fretboard' || norm === 'caged' || norm === 'scales') return 'fretboard';
  if (norm === 'metronome') return 'metronome';
  if (norm === 'tuner') return 'tuner';
  return null;
}

/**
 * Checks whether a navigation link targets the exact current pathname + search location,
 * avoiding spurious dirty-navigation guard prompts when clicking the already-active link.
 */
export function isSameNavTarget(targetTo: string, pathname: string, search: string): boolean {
  return `${pathname}${search}` === targetTo;
}

/**
 * Returns true when `/tools` is active with `?tool=tuner` selected, so phone navigation
 * treats the dedicated Tuner tab as the sole active target instead of Tools.
 */
export function isTunerRouteActive(pathname: string, search: string): boolean {
  if (pathname !== '/tools') return false;
  return parseToolParam(new URLSearchParams(search).get('tool')) === 'tuner';
}

/**
 * Determines whether a navigation target matches the active route while distinguishing
 * `/tools?tool=tuner` from `/tools` when `excludeTunerQuery` is enabled.
 */
export function isNavItemActive(
  itemTo: string,
  pathname: string,
  search: string,
  options?: { readonly end?: boolean; readonly excludeTunerQuery?: boolean },
): boolean {
  if (itemTo.includes('?')) {
    if (itemTo === '/tools?tool=tuner') {
      return isTunerRouteActive(pathname, search);
    }
    return isSameNavTarget(itemTo, pathname, search);
  }
  const matchesPath = options?.end
    ? pathname === itemTo
    : pathname === itemTo || pathname.startsWith(`${itemTo}/`);
  if (!matchesPath) return false;
  if (options?.excludeTunerQuery && itemTo === '/tools') {
    return !isTunerRouteActive(pathname, search);
  }
  return true;
}
