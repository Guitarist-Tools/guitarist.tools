import { describe, expect, it } from 'vitest';
import {
  computeComfortScrollDelta,
  computeViewportClearanceMaxHeight,
  isBottomAnchoredMobileNav,
} from './useViewportClearanceMaxHeight';

describe('useViewportClearanceMaxHeight geometry helpers', () => {
  it('classifies portrait bottom bar as bottom-anchored and landscape left rail as non-bottom', () => {
    expect(
      isBottomAnchoredMobileNav({ top: 769, bottom: 852, width: 393, height: 83 }, 852),
    ).toBe(true);

    // Phone landscape left rail (56x393 at top: 0)
    expect(
      isBottomAnchoredMobileNav({ top: 0, bottom: 393, width: 56, height: 393 }, 393),
    ).toBe(false);

    // Hidden / zero-size nav
    expect(
      isBottomAnchoredMobileNav({ top: 852, bottom: 852, width: 0, height: 0 }, 852),
    ).toBe(false);
    expect(isBottomAnchoredMobileNav(null, 852)).toBe(false);
  });

  it('caps portrait mobile drawer strictly above nav[data-mobile-nav] when GlobalRigBar & headers push it down', () => {
    // Reproduces iPhone 16 Pro (393x852) with Dynamic Island, GlobalRigBar, and TabBuilder header at scrollY=0
    const maxHeight = computeViewportClearanceMaxHeight({
      elementTop: 382,
      viewportBottom: 852,
      viewportHeight: 852,
      mobileNavRect: { top: 769, bottom: 852, width: 393, height: 83 },
      trailingChromePx: 8,
      safeBottomPx: 0,
      gapPx: 12,
    });

    expect(maxHeight).toBe(367);
    // Drawer bottom (382 + 367 = 749) + trailing surface chrome (8) = 757 <= 769 (nav top)
    expect(382 + maxHeight! + 8).toBeLessThanOrEqual(769);
  });

  it('caps portrait drawer cleanly on short phones (iPhone SE 375x667)', () => {
    const maxHeight = computeViewportClearanceMaxHeight({
      elementTop: 312,
      viewportBottom: 667,
      viewportHeight: 667,
      mobileNavRect: { top: 603, bottom: 667, width: 375, height: 64 },
      trailingChromePx: 8,
      gapPx: 12,
    });

    expect(maxHeight).toBe(271);
    expect(312 + maxHeight! + 8).toBeLessThanOrEqual(603);
  });

  it('respects --safe-bottom instead of left-side mobileBar in phone landscape', () => {
    const maxHeight = computeViewportClearanceMaxHeight({
      elementTop: 190,
      viewportBottom: 393,
      viewportHeight: 393,
      mobileNavRect: { top: 0, bottom: 393, width: 56, height: 393 },
      trailingChromePx: 8,
      safeBottomPx: 21,
      gapPx: 12,
    });

    expect(maxHeight).toBe(162);
    expect(190 + maxHeight! + 8).toBeLessThanOrEqual(393 - 21);
  });

  it('preserves fractional space so remeasuring at the scroll limit does not shrink the page', () => {
    expect(computeViewportClearanceMaxHeight({
      elementTop: 172.625,
      viewportBottom: 393,
      viewportHeight: 393,
      mobileNavRect: null,
      safeBottomPx: 21,
      trailingChromePx: 8,
    })).toBe(179.375);
  });

  it('uses visualViewport bottom when soft keyboard shrinks viewport below nav top', () => {
    const maxHeight = computeViewportClearanceMaxHeight({
      elementTop: 220,
      viewportBottom: 510,
      viewportHeight: 852,
      mobileNavRect: { top: 769, bottom: 852, width: 393, height: 83 },
      trailingChromePx: 8,
      gapPx: 12,
    });

    expect(maxHeight).toBe(270);
    expect(220 + maxHeight! + 8).toBeLessThanOrEqual(510);
  });

  it('bounds against enclosing top-layer <dialog> instead of underlying mobileNav', () => {
    const maxHeight = computeViewportClearanceMaxHeight({
      elementTop: 180,
      viewportBottom: 852,
      viewportHeight: 852,
      mobileNavRect: { top: 769, bottom: 852, width: 393, height: 83 },
      dialogRect: { bottom: 810 },
      trailingChromePx: 8,
      safeBottomPx: 34,
      gapPx: 12,
    });

    // min(852 - 34 = 818, 810) - 180 - 8 - 12 = 610
    expect(maxHeight).toBe(610);
  });

  it('returns null when element is already past the bottom boundary', () => {
    expect(
      computeViewportClearanceMaxHeight({
        elementTop: 780,
        viewportBottom: 852,
        viewportHeight: 852,
        mobileNavRect: { top: 769, bottom: 852, width: 393, height: 83 },
      }),
    ).toBeNull();
  });

  it('computes comfort scroll nudge only when cramped and sticky host can still move up', () => {
    // A short landscape viewport can place the first result below the safe area.
    expect(computeComfortScrollDelta({
      availableHeightPx: null, minComfortHeightPx: 180, stickyHostTopPx: 176, stickyTopOffsetPx: 0,
    })).toBe(176);

    // Plenty of room on iPhone portrait -> zero scroll jump
    expect(
      computeComfortScrollDelta({
        availableHeightPx: 367,
        minComfortHeightPx: 180,
        stickyHostTopPx: 256,
        stickyTopOffsetPx: 63,
      }),
    ).toBe(0);

    // Cramped landscape (144px < 180px) with room to scroll host up -> nudges by 36px
    expect(
      computeComfortScrollDelta({
        availableHeightPx: 144,
        minComfortHeightPx: 180,
        stickyHostTopPx: 120,
        stickyTopOffsetPx: 24,
      }),
    ).toBe(36);

    // Already stuck at sticky top -> zero nudge
    expect(
      computeComfortScrollDelta({
        availableHeightPx: 144,
        minComfortHeightPx: 180,
        stickyHostTopPx: 24,
        stickyTopOffsetPx: 24,
      }),
    ).toBe(0);
  });
});
