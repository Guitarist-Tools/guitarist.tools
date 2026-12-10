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
