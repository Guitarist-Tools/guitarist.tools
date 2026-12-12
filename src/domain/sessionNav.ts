/**
 * Checks whether React Router's history state indicates at least one prior entry inside
 * this SPA so exiting a session never navigates backward out of the app.
 */
export function shouldExitSessionViaHistory(historyState: unknown): boolean {
  if (!historyState || typeof historyState !== 'object') return false;
  const idx = (historyState as { idx?: unknown }).idx;
  return typeof idx === 'number' && idx > 0;
}
