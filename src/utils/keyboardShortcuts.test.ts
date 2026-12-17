import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  blocksAppShortcut,
  desktopHistoryDelta,
  desktopHistoryShortcuts,
  hasOpenModalDialog,
  isPlaybackSpace,
} from './keyboardShortcuts';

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
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  defaultPrevented: boolean;
  isComposing: boolean;
  target: unknown;
}> = {}): KeyboardEvent {
  return {
    key: ' ',
    code: 'Space',
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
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

  it('reserves only plain Space outside of controls and dialogs for playback', () => {
    stubDom(false);
    expect(isPlaybackSpace(makeKeyEvent())).toBe(true);
    for (const override of [
      { code: 'Enter' }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true },
      { isComposing: true }, { defaultPrevented: true },
    ]) {
      expect(isPlaybackSpace(makeKeyEvent(override))).toBe(false);
    }
    for (const selector of ['input', 'button', 'summary', 'a[href]', '[role="radio"]', '[role="switch"]', '[role="slider"]']) {
      expect(isPlaybackSpace(makeKeyEvent({ target: new FakeHTMLElement([selector]) }))).toBe(false);
    }
    stubDom(true);
    expect(isPlaybackSpace(makeKeyEvent())).toBe(false);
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

  it('resolves desktop history shortcuts by platform and active mixer scope', () => {
    expect(desktopHistoryShortcuts(false, true)).toEqual({
      back: { key: '[', title: '⌘[' },
      forward: { key: ']', title: '⌘]' },
    });
    expect(desktopHistoryShortcuts(true, true)).toEqual({
      back: { key: '[', title: '⌘[' },
      forward: { key: ']', title: '⌘]' },
    });
    expect(desktopHistoryShortcuts(false, false)).toEqual({
      back: { key: 'ArrowLeft', title: 'Alt+←' },
      forward: { key: 'ArrowRight', title: 'Alt+→' },
    });
    expect(desktopHistoryShortcuts(true, false)).toBeNull();
  });

  it('computes desktop history deltas across macOS, Windows/Linux, non-US layouts, and BrowserBack/Forward', () => {
    // Dedicated browser hardware keys work on all platforms, even when StemMixer is active.
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'BrowserBack' }), true, false)).toBe(-1);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'BrowserForward' }), true, true)).toBe(1);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'BrowserBack', ctrlKey: true }), false, false)).toBe(0);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'BrowserBack', shiftKey: true }), false, false)).toBe(0);

    // macOS supports Cmd+[ / Cmd+] and Cmd+ArrowLeft / Cmd+ArrowRight (for non-US layouts).
    expect(desktopHistoryDelta(makeKeyEvent({ key: '[', metaKey: true }), true, true)).toBe(-1);
    expect(desktopHistoryDelta(makeKeyEvent({ key: ']', metaKey: true }), true, true)).toBe(1);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'ArrowLeft', metaKey: true }), true, true)).toBe(-1);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'ArrowRight', metaKey: true }), true, true)).toBe(1);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'ArrowLeft', altKey: true }), false, true)).toBe(0);
    expect(desktopHistoryDelta(makeKeyEvent({ key: '[', metaKey: true, altKey: true }), false, true)).toBe(0);

    // Windows / Linux use Alt+ArrowLeft / Alt+ArrowRight unless StemMixer is active.
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'ArrowLeft', altKey: true }), false, false)).toBe(-1);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'ArrowRight', altKey: true }), false, false)).toBe(1);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'ArrowLeft', altKey: true }), true, false)).toBe(0);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'ArrowRight', altKey: true }), true, false)).toBe(0);
    expect(desktopHistoryDelta(makeKeyEvent({ key: '[', metaKey: true }), false, false)).toBe(0);
    expect(desktopHistoryDelta(makeKeyEvent({ key: 'ArrowLeft', altKey: true, metaKey: true }), false, false)).toBe(0);
  });
});
