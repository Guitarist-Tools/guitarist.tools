import { afterEach, describe, expect, it, vi } from 'vitest';
import { initHeaderMenu, initScrollFadeHints } from './landingChrome';

interface FakeNode {
  attrs: Map<string, string>;
  classes: Set<string>;
  listeners: Map<string, Set<(event: unknown) => void>>;
  focused: boolean;
  popoverOpen: boolean;
  hidePopoverCalls: number;
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | null;
  hasAttribute: (k: string) => boolean;
  removeAttribute: (k: string) => void;
  addEventListener: (type: string, cb: (event: unknown) => void) => void;
  removeEventListener: (type: string, cb: (event: unknown) => void) => void;
  dispatch: (type: string, event?: unknown) => void;
  contains: (node: unknown) => boolean;
  matches: (selector: string) => boolean;
  hidePopover: () => void;
  focus: () => void;
  classList: {
    toggle: (token: string, force?: boolean) => boolean;
    contains: (token: string) => boolean;
    remove: (token: string) => void;
  };
}

function createFakeNode(): FakeNode {
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();

  const node: FakeNode = {
    attrs,
    classes,
    listeners,
    focused: false,
    popoverOpen: false,
    hidePopoverCalls: 0,
    setAttribute(k, v) {
      attrs.set(k, v);
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    addEventListener(type, cb) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener(type, cb) {
      listeners.get(type)?.delete(cb);
    },
    dispatch(type, event = {}) {
      for (const cb of listeners.get(type) ?? []) cb(event);
    },
    contains(target) {
      return target === node;
    },
    matches(selector) {
      return selector === ':popover-open' && node.popoverOpen;
    },
    hidePopover() {
      node.hidePopoverCalls += 1;
      node.popoverOpen = false;
      node.dispatch('toggle', { newState: 'closed' });
    },
    focus() {
      node.focused = true;
    },
    classList: {
      toggle(token, force) {
        const next = force ?? !classes.has(token);
        if (next) classes.add(token);
        else classes.delete(token);
        return next;
      },
      contains(token) {
        return classes.has(token);
      },
      remove(token) {
        classes.delete(token);
      },
    },
  };
  return node;
}

function setupHeaderHarness(initialCompact: boolean, nativePopover = false): {
  panel: FakeNode;
  toggleBtn: FakeNode;
  doc: FakeNode;
  setCompact: (compact: boolean) => void;
} {
  const panel = createFakeNode();
  const toggleBtn = createFakeNode();
  const doc = createFakeNode();
  let matches = initialCompact;
  const mqListeners = new Set<() => void>();

  if (nativePopover) {
    class FakeHTMLElement {}
    Object.defineProperty(FakeHTMLElement.prototype, 'popover', {
      value: null,
      writable: true,
      configurable: true,
    });
    vi.stubGlobal('HTMLElement', FakeHTMLElement);
  } else {
    vi.stubGlobal('HTMLElement', undefined);
  }

  vi.stubGlobal('document', {
    getElementById: (id: string) => {
      if (id === 'header-menu-panel') return panel;
      if (id === 'header-menu-toggle') return toggleBtn;
      return null;
    },
    addEventListener: doc.addEventListener,
    removeEventListener: doc.removeEventListener,
  });

  vi.stubGlobal('window', {
    matchMedia: () => ({
      get matches() {
        return matches;
      },
      addEventListener: (_: string, cb: () => void) => mqListeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => mqListeners.delete(cb),
    }),
  });

  return {
    panel,
    toggleBtn,
    doc,
    setCompact(next: boolean) {
      matches = next;
      for (const cb of mqListeners) cb();
    },
  };
}

describe('initHeaderMenu', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('toggles fallback open state, outside click, Escape key, and anchor auto-close on narrow viewports', () => {
    const { panel, toggleBtn, doc, setCompact } = setupHeaderHarness(true, false);
    const cleanup = initHeaderMenu();

    toggleBtn.dispatch('click');
    expect(panel.classList.contains('is-open')).toBe(true);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(toggleBtn.getAttribute('aria-label')).toBe('Close menu');

    // Inside click keeps fallback panel open; outside click closes it
    doc.dispatch('click', { target: panel });
    expect(panel.classList.contains('is-open')).toBe(true);
    doc.dispatch('click', { target: {} });
    expect(panel.classList.contains('is-open')).toBe(false);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    // Anchor click auto-closes panel
    toggleBtn.dispatch('click');
    panel.dispatch('click', {
      target: { closest: (sel: string) => (sel === 'a[href^="#"]' ? {} : null) },
    });
    expect(panel.classList.contains('is-open')).toBe(false);

    // Escape closes and returns focus to toggle button
    toggleBtn.dispatch('click');
    doc.dispatch('keydown', { key: 'Escape' });
    expect(panel.classList.contains('is-open')).toBe(false);
    expect(toggleBtn.focused).toBe(true);

    // Resize to desktop clears open state
    toggleBtn.dispatch('click');
    setCompact(false);
    expect(panel.classList.contains('is-open')).toBe(false);
    expect(panel.hasAttribute('popover')).toBe(false);

    cleanup();
  });

  it('manages native popover attribute, toggle state sync, anchor hidePopover, and resize cleanup', () => {
    const { panel, toggleBtn, setCompact } = setupHeaderHarness(true, true);
    const cleanup = initHeaderMenu();

    expect(panel.getAttribute('popover')).toBe('auto');
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    panel.popoverOpen = true;
    panel.dispatch('toggle', { newState: 'open' });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(toggleBtn.getAttribute('aria-label')).toBe('Close menu');

    // In-page anchor click invokes native hidePopover()
    panel.dispatch('click', {
      target: { closest: (sel: string) => (sel === 'a[href^="#"]' ? {} : null) },
    });
    expect(panel.hidePopoverCalls).toBe(1);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    // Re-open then resize to desktop: hides popover and removes attribute
    panel.popoverOpen = true;
    panel.dispatch('toggle', { newState: 'open' });
    setCompact(false);
    expect(panel.hidePopoverCalls).toBe(2);
    expect(panel.hasAttribute('popover')).toBe(false);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    // Resize back to compact re-applies popover="auto"
    setCompact(true);
    expect(panel.getAttribute('popover')).toBe('auto');

    cleanup();
  });

  it('keeps panel inline without popover attribute on desktop viewports', () => {
    const { panel, toggleBtn } = setupHeaderHarness(false, true);
    const cleanup = initHeaderMenu();

    expect(panel.hasAttribute('popover')).toBe(false);
    expect(panel.classList.contains('is-open')).toBe(false);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');

    cleanup();
  });
});

describe('initScrollFadeHints', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('skips IntersectionObserver when scroll-driven animations are supported', () => {
    const observe = vi.fn();
    vi.stubGlobal('CSS', { supports: () => true });
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn(() => ({ observe, disconnect: vi.fn() })),
    );

    const scroller = {
      firstElementChild: {},
      lastElementChild: {},
      classList: { toggle: vi.fn() },
    } as unknown as HTMLElement;

    const cleanup = initScrollFadeHints(scroller);
    expect(observe).not.toHaveBeenCalled();
    cleanup();
  });

  it('toggles more-start and more-end classes and disconnects on cleanup when unsupported', () => {
    const first = {};
    const last = {};
    const toggles: Array<[string, boolean]> = [];
    const disconnect = vi.fn();
    const callbacks: Array<(entries: Array<{ target: unknown; intersectionRatio: number }>) => void> =
      [];

    vi.stubGlobal('CSS', { supports: () => false });
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn((cb: (entries: Array<{ target: unknown; intersectionRatio: number }>) => void) => {
        callbacks.push(cb);
        return { observe: vi.fn(), disconnect };
      }),
    );

    const scroller = {
      firstElementChild: first,
      lastElementChild: last,
      classList: {
        toggle: (token: string, force: boolean) => {
          toggles.push([token, force]);
          return force;
        },
      },
    } as unknown as HTMLElement;

    const cleanup = initScrollFadeHints(scroller);
    expect(callbacks).toHaveLength(1);
    callbacks[0]!([
      { target: first, intersectionRatio: 0.5 },
      { target: last, intersectionRatio: 1 },
    ]);
    expect(toggles).toEqual([
      ['more-start', true],
      ['more-end', false],
    ]);

    cleanup();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
