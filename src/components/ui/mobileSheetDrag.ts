export interface SheetTouchMoveGuardInput {
  readonly startedOnBackdrop: boolean;
  readonly startedOnDragChrome: boolean;
  readonly isDraggingSheet: boolean;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly scrollTop: number;
  readonly deltaY: number;
}

export const MAX_UPWARD_PULL_PX = 22;
const UPWARD_PULL_RESISTANCE = 0.24;

/**
 * Translates raw vertical drag distance into sheet offset:
 * - Downward (`rawDeltaY >= 0`): tracks the finger 1:1 to dismiss.
 * - Upward (`rawDeltaY < 0`): applies subtle elastic resistance so the sheet feels
 *   responsive in both directions without tearing away from the bottom edge.
 */
export function computeSheetDragOffset(rawDeltaY: number): number {
  if (!Number.isFinite(rawDeltaY)) return 0;
  if (rawDeltaY >= 0) return rawDeltaY;
  return -Math.min(MAX_UPWARD_PULL_PX, Math.abs(rawDeltaY) * UPWARD_PULL_RESISTANCE);
}

/**
 * Decides whether releasing a dragged bottom sheet should dismiss it or spring back open.
 */
export function shouldDismissSheetDrag(
  offsetY: number,
  velocityPxPerMs: number,
  panelHeight: number,
): boolean {
  if (offsetY <= 0) return false;
  const safeHeight = Math.max(160, panelHeight);
  const distanceThreshold = Math.min(110, Math.max(64, safeHeight * 0.25));
  if (offsetY >= distanceThreshold) return true;
  return offsetY >= 32 && velocityPxPerMs >= 0.45;
}

/**
 * Returns true when `touchmove` inside a modal bottom sheet must call `preventDefault()` so
 * iOS Safari / WKWebView does not chain the gesture to scroll the page underneath the sheet.
 */
export function shouldBlockSheetTouchMove(input: SheetTouchMoveGuardInput): boolean {
  const {
    startedOnBackdrop,
    startedOnDragChrome,
    isDraggingSheet,
    scrollHeight,
    clientHeight,
    scrollTop,
    deltaY,
  } = input;

  if (startedOnBackdrop || startedOnDragChrome || isDraggingSheet) {
    return true;
  }

  const canScrollBody = scrollHeight > clientHeight + 1;
  if (!canScrollBody) {
    return true;
  }

  // Pulling down at the top edge or pushing up past the bottom edge must not scroll the page behind.
  if (scrollTop <= 0 && deltaY > 0) {
    return true;
  }
  if (scrollTop + clientHeight >= scrollHeight - 1 && deltaY < 0) {
    return true;
  }

  return false;
}
