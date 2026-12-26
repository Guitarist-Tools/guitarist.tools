import { useEffect } from 'react';

const MAX_UNZOOMED_SCALE = 1.01;
const OVERFLOW_TOLERANCE_PX = 1;
const SETTLE_DELAY_MS = 120;

/**
 * Resets stray horizontal root-viewport scroll (`window.scrollX`) when the document does not
 * actually overflow horizontally and the user is not pinch-zoomed. Guards against iOS
 * WKWebView / Safari leaving the page shifted left with a blank right gutter after orientation
 * changes, keyboard dismissal, app resume, or horizontal scroll-strip interactions.
 */
export function resetHorizontalViewportDriftIfUnzoomed(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const scrollX = window.scrollX ?? window.pageXOffset ?? 0;
  if (Math.abs(scrollX) < 1) return false;

  const visualScale = window.visualViewport?.scale ?? 1;
  if (visualScale > MAX_UNZOOMED_SCALE) return false;

  const docEl = document.documentElement;
  if (!docEl) return false;
  // Prefer `clientWidth` over `innerWidth` so classic vertical scrollbars on desktop
  // never mask genuine horizontal overflow (`clientWidth < scrollWidth <= innerWidth`).
  const viewportWidth = docEl.clientWidth || window.innerWidth;
  if (viewportWidth <= 0 || docEl.scrollWidth > viewportWidth + OVERFLOW_TOLERANCE_PX) {
    return false;
  }

  const scrollY = window.scrollY ?? window.pageYOffset ?? 0;
  if (typeof window.scrollTo === 'function') {
    try {
      window.scrollTo({ top: scrollY, left: 0, behavior: 'instant' });
    } catch {
      window.scrollTo(0, scrollY);
    }
  }
  return true;
}

/**
 * Keeps the root document pinned to `scrollX = 0` across lifecycle transitions where iOS
 * WKWebView's `UIScrollView` (especially with `bounces = false`) can retain a stale horizontal
 * offset even after layout width settles to the viewport width.
 */
export function useResetHorizontalViewportDrift(dependencyKey: string): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    let rafId: number | null = null;
    let settleTimer: number | null = null;
    const visualViewport = window.visualViewport;

    const scheduleCheck = (withSettle: boolean) => {
      resetHorizontalViewportDriftIfUnzoomed();
      if (typeof window.requestAnimationFrame === 'function') {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          resetHorizontalViewportDriftIfUnzoomed();
        });
      }
      if (withSettle && typeof window.setTimeout === 'function') {
        if (settleTimer !== null) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => {
          settleTimer = null;
          resetHorizontalViewportDriftIfUnzoomed();
        }, SETTLE_DELAY_MS);
      }
    };

    const onScroll = () => {
      resetHorizontalViewportDriftIfUnzoomed();
    };
    const onResize = () => scheduleCheck(true);
    const onFocusOut = () => scheduleCheck(true);
    const onVisibilityChange = () => {
      if (!document.hidden) scheduleCheck(true);
    };

    const hasWindowEvents =
      typeof window.addEventListener === 'function' &&
      typeof window.removeEventListener === 'function';
    const hasDocumentEvents =
      typeof document.addEventListener === 'function' &&
      typeof document.removeEventListener === 'function';

    if (hasWindowEvents) {
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onResize, { passive: true });
      window.addEventListener('orientationchange', onResize, { passive: true });
      window.addEventListener('focusout', onFocusOut, { passive: true });
    }
    visualViewport?.addEventListener?.('resize', onResize);
    if (hasDocumentEvents) {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      if (settleTimer !== null && typeof window.clearTimeout === 'function') {
        window.clearTimeout(settleTimer);
      }
      if (hasWindowEvents) {
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onResize);
        window.removeEventListener('orientationchange', onResize);
        window.removeEventListener('focusout', onFocusOut);
      }
      visualViewport?.removeEventListener?.('resize', onResize);
      if (hasDocumentEvents) {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    resetHorizontalViewportDriftIfUnzoomed();
    if (typeof window.requestAnimationFrame !== 'function') return;
    const rafId = window.requestAnimationFrame(() => {
      resetHorizontalViewportDriftIfUnzoomed();
    });
    return () => {
      if (typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [dependencyKey]);
}
