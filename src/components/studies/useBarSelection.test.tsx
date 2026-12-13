import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusEvent, KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import type { StudyRange } from '../../domain/studyTimeline';
import { computeAvailableScoreSpace } from './compactTabLayout';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const runtime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetRuntime() {
  for (const eff of runtime.effects) eff.cleanup?.();
  runtime.slots = [];
  runtime.index = 0;
  runtime.effects = [];
  runtime.effectIndex = 0;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useRef: <T,>(init: T) => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) runtime.slots[idx] = { current: init };
      return runtime.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) {
        runtime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = runtime.slots[idx] as T;
        runtime.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [runtime.slots[idx] as T, setState] as const;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) => {
      const idx = runtime.index++;
      const prev = runtime.slots[idx] as { fn: T; deps: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        runtime.slots[idx] = { fn, deps };
      }
      return (runtime.slots[idx] as { fn: T }).fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = runtime.effectIndex++;
      const prev = runtime.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        runtime.effects[idx] = { deps, fn, cleanup: undefined };
      }
    },
  };
});

import {
  AUTO_SCROLL_MAX_DT_SEC,
  AUTO_SCROLL_PX_PER_SEC,
  TOUCH_ANCHOR_TIMEOUT_MS,
  computeEdgeScrollDelta,
  resolveKeyboardBarTarget,
  useBarSelection,
  type UseBarSelectionOptions,
} from './useBarSelection';

class FakeElement {
  dataset: Record<string, string> = {};
  focused = false;
  captureThrows = false;
  capturedIds = new Set<number>();
  focus = vi.fn(() => {
    this.focused = true;
  });
  closest(selector: string) {
    return selector === '[data-bar-index]' && this.dataset.barIndex !== undefined ? this : null;
  }
  setPointerCapture(id: number) {
    if (this.captureThrows) throw new DOMException('Invalid pointer', 'NotFoundError');
    this.capturedIds.add(id);
  }
  hasPointerCapture(id: number) {
    return this.capturedIds.has(id);
  }
  releasePointerCapture(id: number) {
    this.capturedIds.delete(id);
  }
}

class FakeSheet {
  scrollTop = 100;
  scrollLeft = 0;
  bars = new Map<number, FakeElement>();
  rect = { top: 0, bottom: 200, left: 0, right: 400, width: 400, height: 200 } as DOMRect;
  captureThrows = false;
  capturedIds = new Set<number>();

  constructor(barCount: number) {
    for (let i = 0; i < barCount; i++) {
      const el = new FakeElement();
      el.dataset.barIndex = String(i);
      this.bars.set(i, el);
    }
  }

  contains(el: unknown) {
    for (const bar of this.bars.values()) {
      if (bar === el) return true;
    }
    return false;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  querySelector(selector: string) {
    const match = selector.match(/\[data-bar-index="(\d+)"\]/);
    return match ? (this.bars.get(Number(match[1])) ?? null) : null;
  }

  setPointerCapture(id: number) {
    if (this.captureThrows) throw new DOMException('Invalid pointer', 'NotFoundError');
    this.capturedIds.add(id);
  }

  hasPointerCapture(id: number) {
    return this.capturedIds.has(id);
  }

  releasePointerCapture(id: number) {
    this.capturedIds.delete(id);
  }
}

const invokeBarSelection = useBarSelection;

function renderBarSelection(options: UseBarSelectionOptions) {
  runtime.index = 0;
  runtime.effectIndex = 0;
  const result = invokeBarSelection(options);
  for (const eff of runtime.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return result;
}

describe('useBarSelection', () => {
  const originalElement = globalThis.Element;
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;

  beforeEach(() => {
    vi.useFakeTimers();
    resetRuntime();
    (globalThis as unknown as { Element: unknown }).Element = FakeElement;
    (globalThis as unknown as { window: unknown }).window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
    (globalThis as unknown as { document: unknown }).document = {
      elementFromPoint: vi.fn(() => null),
    };
    globalThis.requestAnimationFrame = vi.fn(() => 1);
    globalThis.cancelAnimationFrame = vi.fn();
  });

  afterEach(() => {
    resetRuntime();
    vi.useRealTimers();
    (globalThis as unknown as { Element: unknown }).Element = originalElement;
    (globalThis as unknown as { document: unknown }).document = originalDocument;
    (globalThis as unknown as { window: unknown }).window = originalWindow;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
  });

  it('guards throwing setPointerCapture and resets ignoreClick after drag without trailing click', () => {
    const fakeSheet = new FakeSheet(8);
    fakeSheet.bars.get(2)!.captureThrows = true;
    const onRange = vi.fn<(r: StudyRange) => void>();
    const sheetRef = { current: fakeSheet as unknown as HTMLDivElement };
    const options: UseBarSelectionOptions = { sheet: sheetRef, barCount: 8, onRange };

    let hook = renderBarSelection(options);
    (document.elementFromPoint as ReturnType<typeof vi.fn>).mockReturnValue(fakeSheet.bars.get(4));

    // Start mouse pointerdown on bar 2 (setPointerCapture throws, must not crash;
    // isDragging stays false until pointer actually moves into another bar)
    hook.containerProps.onPointerDown({
      button: 0,
      isPrimary: true,
      pointerId: 7,
      pointerType: 'mouse',
      shiftKey: false,
      clientX: 50,
      clientY: 50,
      target: fakeSheet.bars.get(2),
      currentTarget: fakeSheet,
    } as unknown as PointerEvent<HTMLDivElement>);

    hook = renderBarSelection(options);
    expect(hook.isDragging).toBe(false);

    // Move to bar 4 -> drag activates
    hook.containerProps.onPointerMove({
      pointerId: 7,
      clientX: 120,
      clientY: 50,
    } as unknown as PointerEvent<HTMLDivElement>);

    hook = renderBarSelection(options);
    expect(hook.isDragging).toBe(true);

    // Release without any trailing browser click event
    hook.containerProps.onPointerUp({
      type: 'pointerup',
      pointerId: 7,
      currentTarget: fakeSheet,
    } as unknown as PointerEvent<HTMLDivElement>);

    expect(onRange).toHaveBeenCalledTimes(1);
    expect(onRange).toHaveBeenLastCalledWith({ from: 2, to: 4 });

    // Advance macrotask timer so ignoreClick resets even when no trailing click fires
    vi.runAllTimers();
    hook = renderBarSelection({ ...options, range: { from: 2, to: 4 } });
    expect(hook.isDragging).toBe(false);

    // Subsequent normal click on bar 1 must NOT be swallowed
    hook.containerProps.onClick({
      detail: 1,
      shiftKey: false,
      nativeEvent: { pointerType: 'mouse' },
      target: fakeSheet.bars.get(1),
    } as unknown as MouseEvent<HTMLDivElement>);

    expect(onRange).toHaveBeenCalledTimes(2);
    expect(onRange).toHaveBeenLastCalledWith({ from: 1, to: 1 });
  });

  it('clears touchPointer on pointercancel/scroll and clears touchAnchor on playback, external edits, and timeout', () => {
    const fakeSheet = new FakeSheet(10);
    const onRange = vi.fn<(r: StudyRange) => void>();
    const sheetRef = { current: fakeSheet as unknown as HTMLDivElement };

    // 1. pointercancel and scroll reset touchPointer so a subsequent WebView mouse click is not treated as touch
    let hook = renderBarSelection({ sheet: sheetRef, barCount: 10, onRange });
    hook.containerProps.onPointerDown({
      button: 0,
      isPrimary: true,
      pointerId: 1,
      pointerType: 'touch',
      target: fakeSheet.bars.get(3),
      currentTarget: fakeSheet,
    } as unknown as PointerEvent<HTMLDivElement>);
    hook.containerProps.onPointerCancel({
      type: 'pointercancel',
      pointerId: 1,
      currentTarget: fakeSheet,
    } as unknown as PointerEvent<HTMLDivElement>);
    hook.containerProps.onScroll();

    // Plain click without pointerType must now be treated as non-touch (does NOT arm touchAnchor)
    hook.containerProps.onClick({
      detail: 1,
      shiftKey: false,
      nativeEvent: {},
      target: fakeSheet.bars.get(3),
    } as unknown as MouseEvent<HTMLDivElement>);
    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 3, to: 3 }, onRange });
    expect(hook.touchAnchor).toBeUndefined();

    // 2. Touch tap arms touchAnchor, then playback start clears it
    hook.containerProps.onClick({
      detail: 1,
      shiftKey: false,
      nativeEvent: { pointerType: 'touch' },
      target: fakeSheet.bars.get(6),
    } as unknown as MouseEvent<HTMLDivElement>);
    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 6, to: 6 }, isPlaying: false, onRange });
    expect(hook.touchAnchor).toBe(6);

    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 6, to: 6 }, isPlaying: true, onRange });
    expect(hook.touchAnchor).toBeUndefined();
    // Stopping playback must NOT resurrect the stale touch anchor (M1)
    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 6, to: 6 }, isPlaying: false, onRange });
    expect(hook.touchAnchor).toBeUndefined();

    // 3. Touch tap arms touchAnchor, then external From/To edit clears it and round-trip does NOT resurrect it (M1)
    hook.containerProps.onClick({
      detail: 1,
      shiftKey: false,
      nativeEvent: { pointerType: 'touch' },
      target: fakeSheet.bars.get(4),
    } as unknown as MouseEvent<HTMLDivElement>);
    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 4, to: 4 }, isPlaying: false, onRange });
    expect(hook.touchAnchor).toBe(4);

    // External To edit changes range from {4,4} to {4,8}
    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 4, to: 8 }, isPlaying: false, onRange });
    expect(hook.touchAnchor).toBeUndefined();
    // External round-trip back to {4,4} must NOT resurrect touchAnchor
    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 4, to: 4 }, isPlaying: false, onRange });
    expect(hook.touchAnchor).toBeUndefined();

    // 4. Touch tap expires after TOUCH_ANCHOR_TIMEOUT_MS so later taps start fresh
    hook.containerProps.onClick({
      detail: 1,
      shiftKey: false,
      nativeEvent: { pointerType: 'touch' },
      target: fakeSheet.bars.get(7),
    } as unknown as MouseEvent<HTMLDivElement>);
    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 7, to: 7 }, onRange });
    expect(hook.touchAnchor).toBe(7);

    vi.advanceTimersByTime(TOUCH_ANCHOR_TIMEOUT_MS + 1);
    hook = renderBarSelection({ sheet: sheetRef, barCount: 10, range: { from: 7, to: 7 }, onRange });
    expect(hook.touchAnchor).toBeUndefined();

    // Tapping bar 2 after expiry selects only bar 2, not 2..7
    hook.containerProps.onClick({
      detail: 1,
      shiftKey: false,
      nativeEvent: { pointerType: 'touch' },
      target: fakeSheet.bars.get(2),
    } as unknown as MouseEvent<HTMLDivElement>);
    expect(onRange).toHaveBeenLastCalledWith({ from: 2, to: 2 });
  });

  it('normalizes drag edge auto-scroll by delta time and supports keyboard range navigation', () => {
    const fakeSheet = new FakeSheet(6);
    const onRange = vi.fn<(r: StudyRange) => void>();
    const sheetRef = { current: fakeSheet as unknown as HTMLDivElement };

    // Delta-time scroll math: 120Hz frame (8.33ms) scrolls half as much per frame as 60Hz (16.67ms)
    const rect = { top: 0, bottom: 200, left: 0, right: 400 };
    const step60 = (1 / 60) * AUTO_SCROLL_PX_PER_SEC;
    const step120 = (1 / 120) * AUTO_SCROLL_PX_PER_SEC;
    expect(computeEdgeScrollDelta(rect, 100, 195, step60).dy).toBeCloseTo(12, 4);
    expect(computeEdgeScrollDelta(rect, 100, 195, step120).dy).toBeCloseTo(6, 4);
    expect(computeEdgeScrollDelta(rect, 100, 5, step60).dy).toBeCloseTo(-12, 4);

    // RAF callback clamps dt <= AUTO_SCROLL_MAX_DT_SEC
    let rafCb: FrameRequestCallback | undefined;
    globalThis.requestAnimationFrame = vi.fn(cb => {
      rafCb = cb;
      return 1;
    });
    const perfSpy = vi.spyOn(performance, 'now').mockReturnValue(1000);
    let hook = renderBarSelection({ sheet: sheetRef, barCount: 6, onRange });
    hook.containerProps.onPointerDown({
      button: 0,
      isPrimary: true,
      pointerId: 3,
      pointerType: 'mouse',
      shiftKey: false,
      clientX: 100,
      clientY: 100,
      target: fakeSheet.bars.get(1),
      currentTarget: fakeSheet,
    } as unknown as PointerEvent<HTMLDivElement>);
    hook.containerProps.onPointerMove({
      pointerId: 3,
      clientX: 100,
      clientY: 195,
    } as unknown as PointerEvent<HTMLDivElement>);
    expect(rafCb).toBeDefined();
    const startScroll = fakeSheet.scrollTop;
    // Simulate a 500ms frame hiccup -> clamped to AUTO_SCROLL_MAX_DT_SEC
    rafCb!(1500);
    expect(fakeSheet.scrollTop - startScroll).toBeCloseTo(
      AUTO_SCROLL_MAX_DT_SEC * AUTO_SCROLL_PX_PER_SEC,
      4,
    );
    perfSpy.mockRestore();

    // Keyboard roving focus and Shift+Arrow range navigation
    hook = renderBarSelection({ sheet: sheetRef, barCount: 6, onRange });
    const preventDefault = vi.fn();
    hook.containerProps.onFocus({ target: fakeSheet.bars.get(2) } as unknown as FocusEvent<HTMLDivElement>);
    hook.containerProps.onKeyDown({
      key: 'ArrowRight',
      shiftKey: false,
      target: fakeSheet.bars.get(2),
      preventDefault,
    } as unknown as KeyboardEvent<HTMLDivElement>);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(fakeSheet.bars.get(3)!.focus).toHaveBeenCalledTimes(1);
    hook = renderBarSelection({ sheet: sheetRef, barCount: 6, onRange });
    expect(hook.focusedBar).toBe(3);

    // Shift+ArrowRight extends range from bar 3 to bar 4
    hook.containerProps.onKeyDown({
      key: 'ArrowRight',
      shiftKey: true,
      target: fakeSheet.bars.get(3),
      preventDefault,
    } as unknown as KeyboardEvent<HTMLDivElement>);
    expect(onRange).toHaveBeenLastCalledWith({ from: 3, to: 4 });

    // Shift+ArrowLeft contracts back to bar 3
    hook.containerProps.onKeyDown({
      key: 'ArrowLeft',
      shiftKey: true,
      target: fakeSheet.bars.get(4),
      preventDefault,
    } as unknown as KeyboardEvent<HTMLDivElement>);
    expect(onRange).toHaveBeenLastCalledWith({ from: 3, to: 3 });
  });

  it('syncs roving focusedBar on external range edits and navigates vertically across packed systems', () => {
    const fakeSheet = new FakeSheet(10);
    const onRange = vi.fn<(r: StudyRange) => void>();
    const sheetRef = { current: fakeSheet as unknown as HTMLDivElement };
    const systemStarts = [0, 4, 8];

    // Pure system navigation math (L1)
    expect(resolveKeyboardBarTarget('ArrowDown', 1, 10, systemStarts)).toBe(5);
    expect(resolveKeyboardBarTarget('ArrowDown', 7, 10, systemStarts)).toBe(9); // clamped to shorter last system
    expect(resolveKeyboardBarTarget('ArrowUp', 5, 10, systemStarts)).toBe(1);
    expect(resolveKeyboardBarTarget('ArrowUp', 2, 10, systemStarts)).toBe(2);

    // External range edit syncs focusedBar to range.from (M6)
    let hook = renderBarSelection({ sheet: sheetRef, barCount: 10, systemStarts, onRange });
    expect(hook.focusedBar).toBe(0);
    hook = renderBarSelection({
      sheet: sheetRef,
      barCount: 10,
      systemStarts,
      range: { from: 5, to: 9 },
      onRange,
    });
    expect(hook.focusedBar).toBe(5);

    // ArrowDown moves focus from bar 5 (row 1, col 1) to bar 9 (row 2, col 1)
    const preventDefault = vi.fn();
    hook.containerProps.onKeyDown({
      key: 'ArrowDown',
      shiftKey: false,
      target: fakeSheet.bars.get(5),
      preventDefault,
    } as unknown as KeyboardEvent<HTMLDivElement>);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(fakeSheet.bars.get(9)!.focus).toHaveBeenCalledTimes(1);

    // Shift+ArrowUp selects bars 5..9 vertically
    hook.containerProps.onKeyDown({
      key: 'ArrowUp',
      shiftKey: true,
      target: fakeSheet.bars.get(9),
      preventDefault,
    } as unknown as KeyboardEvent<HTMLDivElement>);
    expect(onRange).toHaveBeenLastCalledWith({ from: 5, to: 9 });

    // Clearing range externally resets focusedBar to 0
    hook = renderBarSelection({
      sheet: sheetRef,
      barCount: 10,
      systemStarts,
      range: undefined,
      onRange,
    });
    expect(hook.focusedBar).toBe(0);
  });

  it('supports single-bar onSelect mode (used by Transcription Workspace) without range selection', () => {
    const fakeSheet = new FakeSheet(4);
    const onSelect = vi.fn<(bar: number) => void>();
    const sheetRef = { current: fakeSheet as unknown as HTMLDivElement };
    const hook = renderBarSelection({ sheet: sheetRef, barCount: 4, onSelect });

    expect(hook.isBarSelected(2)).toBeUndefined();
    hook.containerProps.onClick({
      detail: 1,
      shiftKey: false,
      nativeEvent: { pointerType: 'mouse' },
      target: fakeSheet.bars.get(2),
    } as unknown as MouseEvent<HTMLDivElement>);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(2);
  });
});

describe('computeAvailableScoreSpace', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalGetComputedStyle = globalThis.getComputedStyle;

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = originalWindow;
    (globalThis as unknown as { document: unknown }).document = originalDocument;
    (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = originalGetComputedStyle;
  });

  it('stays scroll-independent when window.scrollY changes', () => {
    const docEl = { tagName: 'HTML' };
    const body = { tagName: 'BODY', parentElement: docEl };
    let scrollY = 0;
    const sheet = {
      parentElement: body,
      closest: () => null,
      getBoundingClientRect: () => ({ top: 200 - scrollY, bottom: 500 - scrollY, height: 300 }),
    };

    (globalThis as unknown as { document: unknown }).document = {
      documentElement: docEl,
      body,
    };
    (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = () => ({
      overflowY: 'visible',
      maxHeight: 'none',
      scrollPaddingBottom: '12px',
      paddingBottom: '0px',
      borderBottomWidth: '0px',
    });
    (globalThis as unknown as { window: unknown }).window = {
      innerHeight: 820,
      visualViewport: { height: 820 },
      get scrollY() {
        return scrollY;
      },
    };

    const atTop = computeAvailableScoreSpace(sheet as unknown as HTMLElement);
    scrollY = 260;
    const scrolled = computeAvailableScoreSpace(sheet as unknown as HTMLElement);

    expect(atTop).toEqual({ spacePx: 606, contained: false });
    expect(scrolled).toEqual(atTop);
  });

  it('bounds CompactTab cleanly inside a ModalDialog regardless of modalBody scrollTop', () => {
    const docEl = { tagName: 'HTML' };
    const body = { tagName: 'BODY', parentElement: docEl };
    const footer = {
      nextElementSibling: null,
      getBoundingClientRect: () => ({ height: 56 }),
    };
    let modalScrollTop = 0;
    const dialog = {
      tagName: 'DIALOG',
      parentElement: body,
      contains: (el: unknown) => el === modalBody,
      getBoundingClientRect: () => ({ top: 60, bottom: 760, height: 700 }),
    };
    const modalBody = {
      tagName: 'DIV',
      parentElement: dialog,
      nextElementSibling: footer,
      get scrollTop() {
        return modalScrollTop;
      },
      getBoundingClientRect: () => ({ top: 112, bottom: 704, height: 592 }),
    };
    const sheet = {
      parentElement: modalBody,
      closest: (sel: string) => (sel === 'dialog' ? dialog : null),
      getBoundingClientRect: () => ({ top: 280 - modalScrollTop, height: 300 }),
    };

    (globalThis as unknown as { document: unknown }).document = {
      documentElement: docEl,
      body,
    };
    (globalThis as unknown as { window: unknown }).window = {
      innerHeight: 820,
      visualViewport: { height: 820 },
      scrollY: 0,
    };
    (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = (el: unknown) => {
      if (el === dialog) {
        return {
          overflowY: 'hidden',
          maxHeight: '700px',
          borderBottomWidth: '1px',
          paddingBottom: '0px',
        };
      }
      if (el === modalBody) {
        return {
          overflowY: 'auto',
          maxHeight: 'none',
          borderBottomWidth: '0px',
          paddingBottom: '16px',
        };
      }
      return { overflowY: 'visible', maxHeight: 'none', paddingBottom: '0px', borderBottomWidth: '0px' };
    };

    const initial = computeAvailableScoreSpace(sheet as unknown as HTMLElement);
    modalScrollTop = 140;
    const scrolled = computeAvailableScoreSpace(sheet as unknown as HTMLElement);

    // 700 - (280 - 60) - 56 - 16 - 1 - 4 = 403
    expect(initial).toEqual({ spacePx: 403, contained: true });
    expect(scrolled).toEqual(initial);
  });
});
