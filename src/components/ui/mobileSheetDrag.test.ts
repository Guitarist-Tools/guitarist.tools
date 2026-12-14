import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeSheetDragOffset,
  MAX_UPWARD_PULL_PX,
  shouldBlockSheetTouchMove,
  shouldDismissSheetDrag,
} from './mobileSheetDrag';

describe('mobileSheetDrag physics & scroll-lock helpers', () => {
  it('tracks downward drag 1:1 and applies bounded elastic resistance when pulling upward', () => {
    expect(computeSheetDragOffset(0)).toBe(0);
    expect(computeSheetDragOffset(75)).toBe(75);
    expect(computeSheetDragOffset(-40)).toBeCloseTo(-9.6, 5);
    // Clamped so upward pull never exposes a gap past the bottom apron
    expect(computeSheetDragOffset(-300)).toBe(-MAX_UPWARD_PULL_PX);
  });

  it('reserves enough top headroom and bottom apron in MobileActionSheet.module.css for full upward pull', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'MobileActionSheet.module.css'), 'utf8');
    const headroomMatch = css.match(/--sheet-pull-headroom:\s*(\d+)px/);
    const apronMatch = css.match(/--sheet-bottom-apron:\s*(\d+)px/);

    expect(headroomMatch).not.toBeNull();
    expect(apronMatch).not.toBeNull();
    expect(Number(headroomMatch![1])).toBeGreaterThan(MAX_UPWARD_PULL_PX);
    expect(Number(apronMatch![1])).toBeGreaterThan(MAX_UPWARD_PULL_PX);
  });

  it('dismisses on sufficient downward distance or fast flick, and snaps back otherwise', () => {
    expect(shouldDismissSheetDrag(0, 0, 360)).toBe(false);
    expect(shouldDismissSheetDrag(-12, 0.8, 360)).toBe(false);
    expect(shouldDismissSheetDrag(40, 0.1, 360)).toBe(false);
    // Distance threshold (25% of 360 = 90px)
    expect(shouldDismissSheetDrag(92, 0.05, 360)).toBe(true);
    // Fast downward flick (>= 32px and >= 0.45 px/ms)
    expect(shouldDismissSheetDrag(38, 0.6, 360)).toBe(true);
    // Tall sheet caps distance threshold at 110px
    expect(shouldDismissSheetDrag(112, 0.05, 700)).toBe(true);
  });

  it('blocks background page scroll-through on backdrop, drag chrome, non-scrollable body, and scroll edges', () => {
    // Backdrop drag always blocked
    expect(
      shouldBlockSheetTouchMove({
        startedOnBackdrop: true,
        startedOnDragChrome: false,
        isDraggingSheet: false,
        scrollHeight: 500,
        clientHeight: 300,
        scrollTop: 50,
        deltaY: 20,
      }),
    ).toBe(true);

    // Handle/header drag chrome always blocked
    expect(
      shouldBlockSheetTouchMove({
        startedOnBackdrop: false,
        startedOnDragChrome: true,
        isDraggingSheet: false,
        scrollHeight: 500,
        clientHeight: 300,
        scrollTop: 50,
        deltaY: 15,
      }),
    ).toBe(true);

    // Short non-overflowing sheet body always blocked so iOS cannot scroll the page behind it
    expect(
      shouldBlockSheetTouchMove({
        startedOnBackdrop: false,
        startedOnDragChrome: false,
        isDraggingSheet: false,
        scrollHeight: 280,
        clientHeight: 280,
        scrollTop: 0,
        deltaY: -20,
      }),
    ).toBe(true);

    // Overflowing body scrolling inside its bounds is allowed
    expect(
      shouldBlockSheetTouchMove({
        startedOnBackdrop: false,
        startedOnDragChrome: false,
        isDraggingSheet: false,
        scrollHeight: 600,
        clientHeight: 300,
        scrollTop: 100,
        deltaY: -20,
      }),
    ).toBe(false);

    // Overflowing body at top edge pulling down is blocked (hands off to sheet drag)
    expect(
      shouldBlockSheetTouchMove({
        startedOnBackdrop: false,
        startedOnDragChrome: false,
        isDraggingSheet: false,
        scrollHeight: 600,
        clientHeight: 300,
        scrollTop: 0,
        deltaY: 15,
      }),
    ).toBe(true);

    // Overflowing body at bottom edge pushing up is blocked (no scroll chaining)
    expect(
      shouldBlockSheetTouchMove({
        startedOnBackdrop: false,
        startedOnDragChrome: false,
        isDraggingSheet: false,
        scrollHeight: 600,
        clientHeight: 300,
        scrollTop: 300,
        deltaY: -15,
      }),
    ).toBe(true);
  });
});
