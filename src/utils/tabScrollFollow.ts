export interface LookaheadScrollInput {
  /** Top edge of the unobstructed visible reading viewport (px). */
  readonly viewportTop: number;
  /** Bottom edge of the unobstructed visible reading viewport (px). */
  readonly viewportBottom: number;
  /** Top edge of the active/playing system row (same coordinate space). */
  readonly activeTop: number;
  /** Bottom edge of the active/playing system row (same coordinate space). */
  readonly activeBottom: number;
  /** Bottom edge of the next system row if mounted, or `null` if unknown/none. */
  readonly nextBottom: number | null;
  /** True when another system row exists after the active system row. */
  readonly hasNextSystem: boolean;
  /** Current scroll offset (`scroller.scrollTop` or `window.scrollY`). */
  readonly currentScrollTop: number;
  /** When true (playback follow), ensures the next system row is also visible below active. */
  readonly requireLookahead: boolean;
  /** Estimated gap between consecutive systems when `nextBottom` is unavailable. */
  readonly estimatedGapPx?: number;
}

const ALIGN_TOLERANCE_PX = 12;

/**
 * Computes the target vertical scroll offset needed so the active tab system is unobstructed
 * and—during playback (`requireLookahead = true`)—the upcoming system after it is also visible
 * for reading ahead. Returns `null` when the viewport already satisfies visibility + lookahead.
 */
export function computeLookaheadScrollTop(input: LookaheadScrollInput): number | null {
  const {
    viewportTop,
    viewportBottom,
    activeTop,
    activeBottom,
    nextBottom,
    hasNextSystem,
    currentScrollTop,
    requireLookahead,
    estimatedGapPx = 8,
  } = input;

  const availableHeight = Math.max(1, viewportBottom - viewportTop);
  const activeHeight = Math.max(1, activeBottom - activeTop);

  // Active system clipped above the reading area -> bring cleanly to top of reading area.
  if (activeTop < viewportTop - 1) {
    return Math.max(0, currentScrollTop + (activeTop - viewportTop));
  }

  // Active system itself clipped below the reading area -> bring cleanly to top of reading area.
  if (activeBottom > viewportBottom + 1) {
    return Math.max(0, currentScrollTop + (activeTop - viewportTop));
  }

  // During playback, keep the upcoming system visible below the active system so the player
  // can always read ahead before the cursor advances to the next line.
  if (requireLookahead && hasNextSystem) {
    const rawNextBottom = nextBottom ?? activeBottom + activeHeight + estimatedGapPx;
    const desiredBottom =
      rawNextBottom - activeTop <= availableHeight
        ? rawNextBottom
        : Math.min(rawNextBottom, activeBottom + Math.max(48, Math.floor(availableHeight * 0.4)));

    if (desiredBottom > viewportBottom + 1 && activeTop > viewportTop + ALIGN_TOLERANCE_PX) {
      return Math.max(0, currentScrollTop + (activeTop - viewportTop));
    }
  }

  return null;
}

export interface WindowClearance {
  readonly topClearance: number;
  readonly bottomEdge: number;
}

/**
 * Resolves the nearest ancestor vertical scroll container for a tab sheet, or `null` when the
 * sheet flows naturally in full-page `window` scroll (e.g. `data-scroll-flow="page"` on
 * Exercise Tabs / Tab Reader / mobile StudyEditor preview).
 *
 * Also recognizes declared/height-bounded containers (`data-contained="true"`,
 * `data-tab-scroll-viewport="true"`, or a finite `max-block-size`/`max-height`) before layout or
 * `dialog.showModal()` completes so virtualization always binds to the right scroll target.
 */
export function findEffectiveVerticalScroller(root: HTMLElement | null): HTMLElement | null {
  if (!root || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return null;
  }
  const body = typeof document !== 'undefined' ? document.body : null;
  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  let curr = root.parentElement;
  while (curr && curr !== body && curr !== docEl) {
    if (curr.dataset?.scrollFlow !== 'page') {
      const cs = window.getComputedStyle(curr);
      if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') {
        const isExplicitScroller =
          curr.dataset?.contained === 'true' ||
          curr.dataset?.tabScrollViewport === 'true' ||
          (Boolean(cs.maxHeight) && cs.maxHeight !== 'none');
        if (curr.scrollHeight > curr.clientHeight + 1 || isExplicitScroller) {
          return curr;
        }
      }
    }
    curr = curr.parentElement;
  }
  return null;
}

/**
 * Measures the unobstructed vertical reading band on `window` below any sticky tab toolbar
 * and above any fixed mobile bottom navigation bar.
 */
export function measureWindowTabReadingBand(surface: HTMLElement | null): WindowClearance {
  const vh = (typeof window !== 'undefined' ? window.innerHeight : 720) || 720;
  // TabBuilderCanvas lives inside `.canvasCard`, while `[data-mobile-tab-toolbar="true"]` is a
  // sibling of `.canvasCard` under `.editor`, so search parent, grandparent, then document.
  const doc = typeof document !== 'undefined' ? document : null;
  const searchRoots: (ParentNode | null | undefined)[] = [
    surface?.parentElement,
    surface?.parentElement?.parentElement,
    surface?.parentElement?.parentElement?.parentElement,
    doc,
  ];
  let mobileHost: HTMLElement | null = null;
  let stickyToolbar: HTMLElement | null = null;
  const pickVisible = (root: ParentNode, selector: string): HTMLElement | null => {
    if (typeof root.querySelectorAll === 'function') {
      const nodes = root.querySelectorAll<HTMLElement>(selector);
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i]!;
        if (node.getBoundingClientRect().height > 0) return node;
      }
      return null;
    }
    if (typeof root.querySelector === 'function') {
      const node = root.querySelector<HTMLElement>(selector);
      return node && node.getBoundingClientRect().height > 0 ? node : null;
    }
    return null;
  };
  for (const root of searchRoots) {
    if (!root) continue;
    mobileHost = pickVisible(root, '[data-mobile-tab-toolbar="true"]');
    const studyHost = pickVisible(root, '[data-study-sticky-host="true"]');
    stickyToolbar =
      mobileHost?.querySelector<HTMLElement>('[data-mobile-tab-toolbar-header="true"]') ??
      mobileHost?.querySelector<HTMLElement>('[role="toolbar"]') ??
      studyHost ??
      pickVisible(root, '[data-tab-player-controls="true"]') ??
      (root !== doc ? pickVisible(root, '[role="toolbar"]') : null);
    if (stickyToolbar) break;
  }

  const stickyRect = stickyToolbar?.getBoundingClientRect();
  let stickyBottom =
    stickyRect && stickyRect.height > 0 && stickyRect.bottom > 0 ? stickyRect.bottom : 0;
  if (mobileHost && stickyBottom > 0) {
    const surfaceEl = mobileHost.querySelector<HTMLElement>('[data-mobile-tab-toolbar-surface="true"]');
    if (surfaceEl && typeof getComputedStyle === 'function') {
      const cs = getComputedStyle(surfaceEl);
      const padBottom = parseFloat(cs.paddingBottom) || 0;
      const borderBottom = parseFloat(cs.borderBottomWidth) || 0;
      stickyBottom += padBottom + borderBottom;
    }
    const statusRow = mobileHost.querySelector<HTMLElement>('[data-mobile-tab-toolbar-status="true"]');
    const statusRect = statusRow?.getBoundingClientRect();
    if (statusRect && statusRect.height > 0) {
      stickyBottom += statusRect.height;
    }
  }
  const topClearance =
    stickyBottom > 0 ? Math.min(Math.ceil(stickyBottom) + 12, Math.floor(vh * 0.45)) : 110;

  const mobileNav =
    typeof document !== 'undefined' && typeof document.querySelector === 'function'
      ? document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]')
      : null;
  const navRect = mobileNav?.getBoundingClientRect();
  const bottomEdge =
    navRect && navRect.height > 0 && navRect.top > vh * 0.5 ? navRect.top - 16 : vh - 16;

  return { topClearance, bottomEdge };
}

export interface ScrollSystemLookaheadOptions {
  readonly nextNode?: HTMLElement | null;
  readonly hasNextSystem?: boolean;
  readonly requireLookahead?: boolean;
  readonly behavior?: ScrollBehavior;
  readonly scroller?: HTMLElement | null;
}

/**
 * Scrolls either an inner vertical scroll container or `window` so `node` is unobstructed and
 * (when `requireLookahead` is true) the next tab system below it is visible to read ahead.
 */
export function scrollTabSystemWithLookahead(
  node: HTMLElement,
  surface: HTMLElement | null,
  options: ScrollSystemLookaheadOptions = {},
): void {
  const {
    nextNode = null,
    hasNextSystem = Boolean(nextNode),
    requireLookahead = true,
    behavior = 'instant',
    scroller = null,
  } = options;

  const rect = node.getBoundingClientRect();
  const nextRect = nextNode ? nextNode.getBoundingClientRect() : null;
  const nextBottom =
    nextRect && nextRect.height > 0 && nextRect.bottom > rect.bottom ? nextRect.bottom : null;

  if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
    const sRect = scroller.getBoundingClientRect();
    const targetTop = computeLookaheadScrollTop({
      viewportTop: sRect.top + 8,
      viewportBottom: sRect.bottom - 12,
      activeTop: rect.top,
      activeBottom: rect.bottom,
      nextBottom,
      hasNextSystem,
      currentScrollTop: scroller.scrollTop,
      requireLookahead,
    });
    if (targetTop !== null && Math.abs(targetTop - scroller.scrollTop) >= 2) {
      if (typeof scroller.scrollTo === 'function') {
        scroller.scrollTo({ top: targetTop, behavior });
      } else {
        scroller.scrollTop = targetTop;
      }
    }
    return;
  }

  const { topClearance, bottomEdge } = measureWindowTabReadingBand(surface);
  const currentScrollY = typeof window !== 'undefined' ? (window.scrollY ?? 0) : 0;
  const targetScrollY = computeLookaheadScrollTop({
    viewportTop: topClearance,
    viewportBottom: bottomEdge,
    activeTop: rect.top,
    activeBottom: rect.bottom,
    nextBottom,
    hasNextSystem,
    currentScrollTop: currentScrollY,
    requireLookahead,
  });

  if (targetScrollY !== null && Math.abs(targetScrollY - currentScrollY) >= 2) {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: targetScrollY, behavior });
    } else if (typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior, block: requireLookahead ? 'start' : 'nearest' });
    }
  }
}
