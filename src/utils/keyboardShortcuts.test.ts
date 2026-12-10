import { afterEach, describe, expect, it, vi } from 'vitest';
import { blocksAppShortcut, hasOpenModalDialog } from './keyboardShortcuts';

class FakeElement {
  private readonly selectorMatches: ReadonlySet<string>;
  constructor(matches: string[] = []) {
    this.selectorMatches = new Set(matches);
  }
  closest(selector: string): FakeElement | null {
    const parts = selector.split(',').map((s) => s.trim());
    return parts.some((part) => this.selectorMatches.has(part)) ? this : null;
  }
}

class FakeHTMLElement extends FakeElement {
  public readonly isContentEditable: boolean;
  constructor(matches: string[] = [], isContentEditable = false) {
    super(matches);
    this.isContentEditable = isContentEditable;
  }
}

function stubDom(openModal: boolean) {
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('HTMLElement', FakeHTMLElement);
  vi.stubGlobal('document', {
    querySelector: (selector: string) =>
      openModal && selector.includes('dialog[open]') ? new FakeElement() : null,
  });
}

function makeKeyEvent(overrides: Partial<{
  defaultPrevented: boolean;
  isComposing: boolean;
  target: unknown;
}> = {}): KeyboardEvent {
  return {
    defaultPrevented: false,
    isComposing: false,
    target: new FakeHTMLElement(),
    ...overrides,
  } as unknown as KeyboardEvent;
}

describe('keyboardShortcuts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('detects open modal dialogs via native dialog[open] or aria-modal', () => {
    stubDom(false);
    expect(hasOpenModalDialog()).toBe(false);
    stubDom(true);
    expect(hasOpenModalDialog()).toBe(true);
  });

  it('blocks shortcuts for prevented/composing events, editable fields, popovers, and open modals', () => {
    stubDom(false);
    expect(blocksAppShortcut(makeKeyEvent())).toBe(false);
    expect(blocksAppShortcut(makeKeyEvent({ defaultPrevented: true }))).toBe(true);
    expect(blocksAppShortcut(makeKeyEvent({ isComposing: true }))).toBe(true);
    expect(blocksAppShortcut(makeKeyEvent({ target: new FakeHTMLElement(['input']) }))).toBe(true);
    expect(blocksAppShortcut(makeKeyEvent({ target: new FakeHTMLElement(['textarea']) }))).toBe(true);
    expect(blocksAppShortcut(makeKeyEvent({ target: new FakeHTMLElement(['select']) }))).toBe(true);
    expect(blocksAppShortcut(makeKeyEvent({ target: new FakeHTMLElement(['[role="textbox"]']) }))).toBe(true);
    expect(blocksAppShortcut(makeKeyEvent({ target: new FakeHTMLElement(['[popover="auto"]']) }))).toBe(true);
    expect(blocksAppShortcut(makeKeyEvent({ target: new FakeHTMLElement([], true) }))).toBe(true);

    // Even if focus drops to document.body (non-editable target), an open modal dialog blocks shortcuts.
    stubDom(true);
    expect(blocksAppShortcut(makeKeyEvent({ target: new FakeHTMLElement() }))).toBe(true);
    expect(blocksAppShortcut(makeKeyEvent({ target: null }))).toBe(true);
  });
});
