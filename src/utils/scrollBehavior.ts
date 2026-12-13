/**
 * Resolves the preferred DOM scroll behavior while honoring `@media (prefers-reduced-motion: reduce)`.
 */
export function getPreferredScrollBehavior(): ScrollBehavior {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return 'auto';
    }
  }
  return 'smooth';
}
