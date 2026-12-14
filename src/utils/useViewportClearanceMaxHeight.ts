import { useEffect, useLayoutEffect, type RefObject } from 'react';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface MobileNavRectLike {
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface ViewportClearanceInput {
  /** Top edge of the scrollable element in viewport coordinates (px). */
  readonly elementTop: number;
  /** Visible viewport bottom edge (`visualViewport.offsetTop + visualViewport.height` or `window.innerHeight`). */
  readonly viewportBottom: number;
  /** Layout viewport height (`window.innerHeight`), used to distinguish bottom bars from side rails. */
  readonly viewportHeight: number;
  /** Bounding rect of the visible `nav[data-mobile-nav="true"]` element, or `null` if hidden/absent. */
  readonly mobileNavRect: MobileNavRectLike | null;
  /** Bounding rect of an enclosing top-layer `<dialog>`, or `null` when not inside a modal dialog. */
  readonly dialogRect?: { readonly bottom: number } | null;
  /** Height of card padding/border/siblings below the scroll element inside the same surface (px). */
  readonly trailingChromePx?: number;
  /** Computed `--safe-bottom` inset in px (applied when no bottom-anchored nav bar already covers it). */
  readonly safeBottomPx?: number;
  /** Visual clearance gap above the bottom nav bar or viewport edge (px). */
  readonly gapPx?: number;
}

export interface ComfortScrollInput {
  /** Unobstructed drawer height (px), or null when it starts below the usable viewport. */
  readonly availableHeightPx: number | null;
  /** Target minimum comfortable height when first opening the drawer (px). */
  readonly minComfortHeightPx: number;
  /** Current viewport `top` of the sticky host container (px). */
  readonly stickyHostTopPx: number;
  /** Sticky `inset-block-start` offset of the host container (px). */
  readonly stickyTopOffsetPx: number;
}

/**
 * Returns true when `nav[data-mobile-nav="true"]` is rendered as a bottom-anchored horizontal bar
 * (portrait mobile) rather than a left-side vertical rail (phone landscape) or hidden (desktop/immersive).
 */
export function isBottomAnchoredMobileNav(
  navRect: MobileNavRectLike | null,
  viewportHeight: number,
): boolean {
  if (!navRect) return false;
  return (
    navRect.height > 0 &&
    navRect.width > navRect.height &&
    navRect.top > viewportHeight * 0.5
  );
}

/**
 * Computes the exact maximum block-size (px) a scrollable drawer/dropdown may occupy without
 * extending behind the fixed mobile bottom navigation bar, visual viewport bottom, or safe-area inset.
 * Returns `null` when the element is already at or below the bottom boundary.
 */
export function computeViewportClearanceMaxHeight(input: ViewportClearanceInput): number | null {
  const {
    elementTop,
    viewportBottom,
    viewportHeight,
    mobileNavRect,
    dialogRect = null,
    trailingChromePx = 0,
    safeBottomPx = 0,
    gapPx = 12,
  } = input;

  const safeBottom = Math.max(0, safeBottomPx);
  const trailing = Math.max(0, trailingChromePx);
  const gap = Math.max(0, gapPx);

  let unobstructedBottom: number;
  if (dialogRect) {
    unobstructedBottom = Math.min(viewportBottom - safeBottom, dialogRect.bottom);
  } else if (isBottomAnchoredMobileNav(mobileNavRect, viewportHeight)) {
    // `.mobileBar` already includes `--safe-bottom` in its height down to the viewport bottom.
    unobstructedBottom = Math.min(viewportBottom, mobileNavRect!.top);
  } else {
    unobstructedBottom = viewportBottom - safeBottom;
  }

  // At the page's scroll limit, rounding down can shorten the page and
  // clamp scrollY on every measurement, progressively collapsing the drawer.
  const available = unobstructedBottom - elementTop - trailing - gap;
  if (!Number.isFinite(available) || available <= 0) {
    return null;
  }
  return available;
}

/**
 * Computes a small upward scroll adjustment (positive `window.scrollBy` Y delta) when opening a
 * sticky drawer on a cramped viewport (e.g. phone landscape with banners visible above it) so the
 * drawer immediately gets enough vertical room without overlapping the bottom edge.
 */
export function computeComfortScrollDelta(input: ComfortScrollInput): number {
  const { minComfortHeightPx, stickyHostTopPx, stickyTopOffsetPx } = input;
  const availableHeightPx = input.availableHeightPx ?? 0;
  if (availableHeightPx >= minComfortHeightPx) return 0;
  const maxShift = Math.max(0, stickyHostTopPx - stickyTopOffsetPx);
  if (maxShift <= 4) return 0;
  const delta = Math.ceil(Math.min(minComfortHeightPx - availableHeightPx, maxShift));
  return delta > 4 ? delta : 0;
}

function readVisibleMobileNavRect(el: HTMLElement): {
  nav: HTMLElement | null;
  rect: MobileNavRectLike | null;
} {
  if (typeof document === 'undefined' || el.closest('dialog')) {
    return { nav: null, rect: null };
  }
  const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
  if (!nav) return { nav: null, rect: null };
  if (typeof getComputedStyle === 'function' && getComputedStyle(nav).display === 'none') {
    return { nav, rect: null };
  }
  const rect = nav.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { nav, rect: null };
  }
  return { nav, rect };
}

function readLandscapeSafeBottomPx(isBottomNav: boolean): number {
  if (isBottomNav || typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return 0;
  }
  const raw = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  // In immersive portrait mode `html` may still carry `--nav-mobile-height` in scroll-padding-bottom;
  // real hardware bottom safe-area insets are bounded at <= 44px.
  return Math.min(raw, 44);
}

export interface UseViewportClearanceOptions {
  /** Only measure and subscribe while the drawer/dropdown is open. */
  readonly active: boolean;
  /** Scrollable element whose CSS custom property will be constrained. */
  readonly scrollContainerRef: RefObject<HTMLElement | null>;
  /** Optional enclosing card/surface whose bottom chrome sits beneath `scrollContainerRef`. */
  readonly surfaceRef?: RefObject<HTMLElement | null>;
  /** Optional sticky host element that may be nudged closer to its sticky top on cramped viewports. */
  readonly stickyHostRef?: RefObject<HTMLElement | null>;
  /** CSS custom property set on `scrollContainerRef` (defaults to `--mobile-drawer-max-block-size`). */
  readonly cssVarName?: string;
  /** Minimum visual gap kept above the bottom nav bar or viewport edge (px). */
  readonly gapPx?: number;
  /** Minimum comfortable height when opening on cramped viewports before nudging sticky host (px). */
  readonly minComfortHeightPx?: number;
  /** Key whose change triggers an immediate re-measure (e.g. active tab or status banner toggle). */
  readonly dependencyKey?: string;
}

/**
 * Dynamically constrains a sticky or anchored scrollable drawer's `max-block-size` CSS variable
 * to the unobstructed viewport height above `nav[data-mobile-nav="true"]` (or `--safe-bottom`),
 * preventing bottom controls from being trapped underneath the fixed mobile menu.
 */
export function useViewportClearanceMaxHeight({
  active,
  scrollContainerRef,
  surfaceRef,
  stickyHostRef,
  cssVarName = '--mobile-drawer-max-block-size',
  gapPx = 12,
  minComfortHeightPx = 180,
  dependencyKey = '',
}: UseViewportClearanceOptions): void {
  useIsomorphicLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!active || !el || typeof window === 'undefined') {
      el?.style.removeProperty(cssVarName);
      return;
    }

    let rafId = 0;
    let lastAppliedPx: number | null = null;
    let didInitialComfortNudge = false;

    const measure = (allowComfortNudge: boolean) => {
      const target = scrollContainerRef.current;
      if (!target) return;

      const elRect = target.getBoundingClientRect();
      const surface = surfaceRef?.current ?? null;
      const trailingChromePx =
        surface && surface.contains(target)
          ? Math.max(0, surface.getBoundingClientRect().bottom - elRect.bottom)
          : 0;

      const dialog = target.closest('dialog');
      const dialogRect = dialog ? dialog.getBoundingClientRect() : null;
      const { rect: mobileNavRect } = readVisibleMobileNavRect(target);

      const viewportHeight = window.innerHeight || 720;
      const vv = window.visualViewport;
      const viewportBottom = vv ? vv.offsetTop + vv.height : viewportHeight;
      const bottomNavActive = !dialogRect && isBottomAnchoredMobileNav(mobileNavRect, viewportHeight);
      const safeBottomPx = dialogRect ? 0 : readLandscapeSafeBottomPx(bottomNavActive);

      let available = computeViewportClearanceMaxHeight({
        elementTop: elRect.top,
        viewportBottom,
        viewportHeight,
        mobileNavRect,
        dialogRect,
        trailingChromePx,
        safeBottomPx,
        gapPx,
      });

      if (
        allowComfortNudge &&
        !didInitialComfortNudge &&
        !dialogRect &&
        elRect.width > 0 &&
        elRect.height > 0 &&
        (available === null || available < minComfortHeightPx)
      ) {
        didInitialComfortNudge = true;
        const host = stickyHostRef?.current ?? null;
        if (host && typeof window.scrollBy === 'function') {
          const stickyTopOffsetPx = Math.max(
            0,
            parseFloat(getComputedStyle(host).top) || 0,
          );
          const delta = computeComfortScrollDelta({
            availableHeightPx: available,
            minComfortHeightPx,
            stickyHostTopPx: host.getBoundingClientRect().top,
            stickyTopOffsetPx,
          });
          if (delta > 0) {
            window.scrollBy({ top: delta, behavior: 'instant' });
            const nextRect = target.getBoundingClientRect();
            const nextTrailing =
              surface && surface.contains(target)
                ? Math.max(0, surface.getBoundingClientRect().bottom - nextRect.bottom)
                : 0;
            const { rect: nextNavRect } = readVisibleMobileNavRect(target);
            available = computeViewportClearanceMaxHeight({
              elementTop: nextRect.top,
              viewportBottom,
              viewportHeight,
              mobileNavRect: nextNavRect,
              dialogRect: null,
              trailingChromePx: nextTrailing,
              safeBottomPx,
              gapPx,
            });
          }
        }
      }

      if (available === null) {
        if (lastAppliedPx !== null) {
          target.style.removeProperty(cssVarName);
          lastAppliedPx = null;
        }
        return;
      }

      if (lastAppliedPx !== available) {
        target.style.setProperty(cssVarName, `${available}px`);
        lastAppliedPx = available;
      }
    };

    const scheduleMeasure = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        measure(false);
      });
    };

    measure(true);

    window.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleMeasure, { passive: true });
    vv?.addEventListener('scroll', scheduleMeasure, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleMeasure);
      const { nav } = readVisibleMobileNavRect(el);
      if (nav) observer.observe(nav);
      if (surfaceRef?.current) observer.observe(surfaceRef.current);
      // A banner or rig bar can move a drawer without resizing it. In AppShell
      // that either shrinks the flexible main area or grows its column.
      const main = el.closest('main');
      if (main) observer.observe(main);
      if (main?.parentElement) observer.observe(main.parentElement);
    }

    return () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
      vv?.removeEventListener('resize', scheduleMeasure);
      vv?.removeEventListener('scroll', scheduleMeasure);
      observer?.disconnect();
      el.style.removeProperty(cssVarName);
    };
  }, [active, scrollContainerRef, surfaceRef, stickyHostRef, cssVarName, gapPx, minComfortHeightPx, dependencyKey]);
}
