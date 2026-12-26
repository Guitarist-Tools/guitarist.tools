/**
 * Scrolls `target` into view strictly along the inline (horizontal) axis of `container`
 * without invoking `Element.scrollIntoView()`, which on iOS WKWebView / Safari can also
 * scroll the outer document (`window.scrollX` / `window.scrollY`) and shift the layout.
 */
export function scrollElementIntoHorizontalContainer(
  container: HTMLElement | null,
  target: HTMLElement | null,
  paddingPx = 12,
): void {
  if (!container || !target) return;
  const maxScrollLeft = container.scrollWidth - container.clientWidth;
  if (maxScrollLeft <= 1) return;

  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  if (containerRect.width <= 0 || targetRect.width <= 0) return;

  const pad = Math.max(0, Math.min(paddingPx, containerRect.width / 4));
  const visibleLeft = containerRect.left + pad;
  const visibleRight = containerRect.right - pad;

  let delta = 0;
  if (targetRect.left < visibleLeft) {
    delta = targetRect.left - visibleLeft;
  } else if (targetRect.right > visibleRight) {
    delta = targetRect.right - visibleRight;
  }

  if (Math.abs(delta) < 1) return;

  const nextLeft = container.scrollLeft + delta;
  if (typeof container.scrollTo === 'function') {
    try {
      container.scrollTo({ left: nextLeft, behavior: 'instant' });
      return;
    } catch {
      // Fall through to direct scrollLeft assignment in older WebKit / jsdom environments.
    }
  }
  container.scrollLeft = nextLeft;
}
