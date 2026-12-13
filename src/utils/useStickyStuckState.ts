import { useEffect, useState, type RefObject } from 'react';

function getScrollParent(node: Element | null): Element | null {
  if (!node || node === document.body || node === document.documentElement) {
    return null;
  }
  if (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow !== 'visible' && overflow !== 'clip') {
      return node;
    }
  }
  return getScrollParent(node.parentElement);
}

/**
 * Progressive fallback for CSS `@container scroll-state(stuck: top)` on engines
 * without scroll-state container queries (e.g. Safari / macOS WKWebView & Firefox).
 */
export function useStickyStuckState(stickyHostRef: RefObject<HTMLElement | null>): boolean {
  const [isStuck, setIsStuck] = useState(false);

  useEffect(() => {
    const host = stickyHostRef.current;
    if (!host || typeof IntersectionObserver === 'undefined') return;

    const supportsScrollState =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('container-type: scroll-state');
    if (supportsScrollState) return;

    const root = getScrollParent(host.parentElement);
    let observer: IntersectionObserver | null = null;
    let activeOffset = Number.NaN;

    const observeWithCurrentOffset = () => {
      const topOffset = Math.max(0, Math.round(parseFloat(getComputedStyle(host).top) || 0));
      if (observer && topOffset === activeOffset) return;
      observer?.disconnect();
      activeOffset = topOffset;
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry) return;
          const stuckThreshold = entry.rootBounds ? entry.rootBounds.top : topOffset + 1;
          setIsStuck(entry.intersectionRatio < 1 && entry.boundingClientRect.top <= stuckThreshold);
        },
        {
          root,
          threshold: [1],
          rootMargin: `-${topOffset + 1}px 0px 0px 0px`,
        },
      );
      observer.observe(host);
    };

    observeWithCurrentOffset();
    window.addEventListener('resize', observeWithCurrentOffset, { passive: true });
    return () => {
      window.removeEventListener('resize', observeWithCurrentOffset);
      observer?.disconnect();
    };
  }, [stickyHostRef]);

  return isStuck;
}
