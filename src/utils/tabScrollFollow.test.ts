import { describe, expect, it } from 'vitest';
import {
  computeLookaheadScrollTop,
  findEffectiveVerticalScroller,
  measureWindowTabReadingBand,
} from './tabScrollFollow';

describe('computeLookaheadScrollTop', () => {
  it('scrolls active system to top of reading band when the next system is cut off at the bottom', () => {
    // iPhone reading band: 144..744 (600px tall). Active bar 26 sits at 580..720,
    // bar 27 sits at 726..866 (cut off below 744).
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 580,
      activeBottom: 720,
      nextBottom: 866,
      hasNextSystem: true,
      currentScrollTop: 1200,
      requireLookahead: true,
    });

    // Moves bar 26 to 144px so bars 27, 28, 29 appear completely below it.
    expect(target).toBe(1200 + (580 - 144));
  });

  it('does not scroll when both active system and next system are already fully visible', () => {
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 296,
      activeBottom: 436,
      nextBottom: 582,
      hasNextSystem: true,
      currentScrollTop: 800,
      requireLookahead: true,
    });

    expect(target).toBeNull();
  });

  it('estimates next system height when hasNextSystem is true but next DOM row is not yet mounted', () => {
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 580,
      activeBottom: 720,
      nextBottom: null,
      hasNextSystem: true,
      currentScrollTop: 1200,
      requireLookahead: true,
    });

    expect(target).toBe(1200 + (580 - 144));
  });

  it('does not scroll when editing a visible lower system with requireLookahead = false', () => {
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 580,
      activeBottom: 720,
      nextBottom: 866,
      hasNextSystem: true,
      currentScrollTop: 1200,
      requireLookahead: false,
    });

    expect(target).toBeNull();
  });

  it('scrolls cleanly without oscillating on short landscape viewports where 2 systems exceed viewport height', () => {
    // Landscape phone reading band: 80..300 (220px tall), each system 150px tall.
    // First when activeTop is below top -> scrolls activeTop up to 80px.
    const first = computeLookaheadScrollTop({
      viewportTop: 80,
      viewportBottom: 300,
      activeTop: 140,
      activeBottom: 290,
      nextBottom: 446,
      hasNextSystem: true,
      currentScrollTop: 500,
      requireLookahead: true,
    });
    expect(first).toBe(560);

    // Once activeTop is already at 80px -> returns null (zero oscillation).
    const settled = computeLookaheadScrollTop({
      viewportTop: 80,
      viewportBottom: 300,
      activeTop: 80,
      activeBottom: 230,
      nextBottom: 386,
      hasNextSystem: true,
      currentScrollTop: 560,
      requireLookahead: true,
    });
    expect(settled).toBeNull();
  });

  it('does not trigger lookahead scroll on the final system when it is already visible', () => {
    const target = computeLookaheadScrollTop({
      viewportTop: 144,
      viewportBottom: 744,
      activeTop: 580,
      activeBottom: 720,
      nextBottom: null,
      hasNextSystem: false,
      currentScrollTop: 2400,
      requireLookahead: true,
    });

    expect(target).toBeNull();
  });
});

describe('measureWindowTabReadingBand', () => {
  it('clears a visible sticky study toolbar and skips hidden keep-alive toolbars', () => {
    const hiddenHost = {
      getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }),
    } as unknown as HTMLElement;
    const visibleHost = {
      getBoundingClientRect: () => ({ top: 59, bottom: 148, height: 89 }),
    } as unknown as HTMLElement;
    const studyWrapper = {
      parentElement: null,
      querySelectorAll: (selector: string) =>
        selector === '[data-study-sticky-host="true"]' ? [hiddenHost, visibleHost] : [],
    } as unknown as HTMLElement;
    const scoreCard = {
      parentElement: studyWrapper,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    const viewport = {
      parentElement: scoreCard,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    const surface = {
      parentElement: viewport,
    } as unknown as HTMLElement;

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { innerHeight: 852 },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        querySelector: (selector: string) =>
          selector === 'nav[data-mobile-nav="true"]'
            ? { getBoundingClientRect: () => ({ top: 778, bottom: 852, height: 74 }) }
            : null,
        querySelectorAll: () => [],
      },
    });
    try {
      const band = measureWindowTabReadingBand(surface);
      expect(band.topClearance).toBe(160);
      expect(band.bottomEdge).toBe(762);
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDocument });
    }
  });
});

describe('findEffectiveVerticalScroller', () => {
  function runWithComputedStyle(
    stylesByEl: Map<HTMLElement, Partial<CSSStyleDeclaration>>,
    fn: () => void,
  ) {
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        getComputedStyle: (el: HTMLElement) => ({
          overflowY: 'visible',
          maxHeight: 'none',
          ...stylesByEl.get(el),
        }),
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { body: {}, documentElement: {} },
    });
    try {
      fn();
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDocument });
    }
  }

  it('skips data-scroll-flow="page" viewports and returns null for full-page exercise tabs', () => {
    const scoreCard = { parentElement: null, dataset: {}, scrollHeight: 1200, clientHeight: 1200 } as unknown as HTMLElement;
    const viewport = {
      parentElement: scoreCard,
      dataset: { tabScrollViewport: 'true', scrollFlow: 'page' },
      scrollHeight: 1200,
      clientHeight: 1200,
    } as unknown as HTMLElement;
    const root = { parentElement: viewport, dataset: {} } as unknown as HTMLElement;

    const styles = new Map<HTMLElement, Partial<CSSStyleDeclaration>>([
      [viewport, { overflowY: 'auto', maxHeight: 'none' }],
      [scoreCard, { overflowY: 'hidden', maxHeight: 'none' }],
    ]);
    runWithComputedStyle(styles, () => {
      expect(findEffectiveVerticalScroller(root)).toBeNull();
    });
  });

  it('detects a closed ModalDialog data-contained="true" viewport even with 0x0 pre-showModal geometry', () => {
    const modalViewport = {
      parentElement: null,
      dataset: { tabScrollViewport: 'true', contained: 'true' },
      scrollHeight: 0,
      clientHeight: 0,
    } as unknown as HTMLElement;
    const root = { parentElement: modalViewport, dataset: {} } as unknown as HTMLElement;

    const styles = new Map<HTMLElement, Partial<CSSStyleDeclaration>>([
      [modalViewport, { overflowY: 'auto', maxHeight: 'none' }],
    ]);
    runWithComputedStyle(styles, () => {
      expect(findEffectiveVerticalScroller(root)).toBe(modalViewport);
    });
  });

  it('returns desktop StudyEditor .preview when maxHeight is constrained and null on mobile when unconstrained', () => {
    const previewAside = {
      parentElement: null,
      dataset: {},
      scrollHeight: 600,
      clientHeight: 600,
    } as unknown as HTMLElement;
    const viewport = {
      parentElement: previewAside,
      dataset: { tabScrollViewport: 'true', scrollFlow: 'page' },
      scrollHeight: 600,
      clientHeight: 600,
    } as unknown as HTMLElement;
    const root = { parentElement: viewport, dataset: {} } as unknown as HTMLElement;

    // Desktop: .preview has finite max-height and overflow: auto
    runWithComputedStyle(
      new Map([
        [viewport, { overflowY: 'auto', maxHeight: 'none' }],
        [previewAside, { overflowY: 'auto', maxHeight: '760px' }],
      ]),
      () => {
        expect(findEffectiveVerticalScroller(root)).toBe(previewAside);
      },
    );

    // Mobile: .preview has max-block-size: none and no vertical overflow
    runWithComputedStyle(
      new Map([
        [viewport, { overflowY: 'auto', maxHeight: 'none' }],
        [previewAside, { overflowY: 'auto', maxHeight: 'none' }],
      ]),
      () => {
        expect(findEffectiveVerticalScroller(root)).toBeNull();
      },
    );
  });
});
