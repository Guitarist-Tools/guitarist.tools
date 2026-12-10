import type { ToolsPanelId } from './exercisePrefs';

export const SCALE_EXPLORER_NAV_TO = '/tools?tool=fretboard';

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
 * Determines whether a sidebar navigation item should be marked active (`aria-current="page"`).
 * When the dedicated Scale Explorer shortcut (`/tools?tool=fretboard`) is exposed in the sidebar,
 * `/tools?tool=fretboard` and `/tools` are strictly mutually exclusive so both links are never
 * highlighted simultaneously.
 */
export function isSidebarNavItemActive(
  itemTo: string,
  pathname: string,
  search: string,
  exposeScaleExplorer: boolean,
  end = false,
): boolean {
  const toolParam = parseToolParam(new URLSearchParams(search).get('tool'));
  const onScaleExplorerQuery = pathname === '/tools' && toolParam === 'fretboard';

  if (itemTo === SCALE_EXPLORER_NAV_TO) {
    return exposeScaleExplorer && onScaleExplorerQuery;
  }

  if (itemTo === '/tools') {
    if (pathname !== '/tools') return false;
    return !(exposeScaleExplorer && onScaleExplorerQuery);
  }

  if (end) {
    return pathname === itemTo;
  }
  return pathname === itemTo || pathname.startsWith(`${itemTo}/`);
}

/**
 * Checks whether a navigation link targets the exact current pathname + search location,
 * avoiding spurious dirty-navigation guard prompts when clicking the already-active link.
 */
export function isSameNavTarget(targetTo: string, pathname: string, search: string): boolean {
  return `${pathname}${search}` === targetTo;
}
