import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlockContextTriggerController } from './useBlockContextTrigger';

function makePointer(overrides: Partial<Parameters<ReturnType<typeof createBlockContextTriggerController>['onPointerDown']>[0]> = {}) {
  return {
    pointerType: 'touch',
    button: 0,
    ctrlKey: false,
    clientX: 120,
    clientY: 240,
    target: null,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...overrides,
  };
}

function makeRectTarget() {
  return {
    getBoundingClientRect: () => ({ left: 100, top: 200, width: 80, height: 120 }),
  };
}

describe('createBlockContextTriggerController', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('defers touch long-press menu opening until pointerup and suppresses the immediate synthetic click', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    const ctrl = createBlockContextTriggerController({ onOpen });

    ctrl.onPointerDown(makePointer({ pointerType: 'touch', clientX: 120, clientY: 240 }));
    vi.advanceTimersByTime(500);
    expect(onOpen).not.toHaveBeenCalled();

    ctrl.onPointerUp(makePointer({ pointerType: 'touch', clientX: 120, clientY: 240 }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(120, 240);

    // Immediate synthetic click following touch long-press is consumed once.
    expect(ctrl.consumeLongPressClick()).toBe(true);
    expect(ctrl.consumeLongPressClick()).toBe(false);
  });

  it('cancels touch long-press when finger moves past scroll threshold', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    const ctrl = createBlockContextTriggerController({ onOpen });

    ctrl.onPointerDown(makePointer({ clientX: 100, clientY: 100 }));
    ctrl.onPointerMove({ clientX: 100, clientY: 120 });
    vi.advanceTimersByTime(600);
    ctrl.onPointerUp(makePointer({ clientX: 100, clientY: 120 }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('does not leave a stale latch if synthetic click never fires after long-press', () => {
    vi.useFakeTimers();
    const onOpen = vi.fn();
    const ctrl = createBlockContextTriggerController({ onOpen });

    // Case 1: keyboard interaction clears suppression immediately.
    ctrl.onPointerDown(makePointer());
    vi.advanceTimersByTime(500);
    ctrl.onPointerUp(makePointer());
    ctrl.onKeyDown({ key: 'Enter', shiftKey: false, currentTarget: makeRectTarget(), preventDefault: vi.fn() });
    expect(ctrl.consumeLongPressClick()).toBe(false);

    // Case 2: non-touch pointerdown clears suppression immediately.
    ctrl.onPointerDown(makePointer());
    vi.advanceTimersByTime(500);
    ctrl.onPointerUp(makePointer());
    ctrl.onPointerDown(makePointer({ pointerType: 'mouse', button: 0 }));
    expect(ctrl.consumeLongPressClick()).toBe(false);

    // Case 3: suppression expires automatically after the short click window.
    ctrl.onPointerDown(makePointer());
    vi.advanceTimersByTime(500);
    ctrl.onPointerUp(makePointer());
    vi.advanceTimersByTime(500);
    expect(ctrl.consumeLongPressClick()).toBe(false);
  });

  it('opens on macOS Ctrl+click release even when Ctrl is released before mouseup', () => {
    const onOpen = vi.fn();
    const ctrl = createBlockContextTriggerController({ onOpen });

    ctrl.onPointerDown(makePointer({ pointerType: 'mouse', button: 0, ctrlKey: true, clientX: 80, clientY: 90 }));
    ctrl.onContextMenu({
      buttons: 1,
      ctrlKey: true,
      clientX: 80,
      clientY: 90,
      currentTarget: makeRectTarget(),
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    expect(onOpen).not.toHaveBeenCalled();

    ctrl.onPointerUp(makePointer({ pointerType: 'mouse', button: 0, ctrlKey: false, clientX: 80, clientY: 90 }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(80, 90);
  });

  it('opens centered on Shift+F10 and ContextMenu keys', () => {
    const onOpen = vi.fn();
    const ctrl = createBlockContextTriggerController({ onOpen });
    const preventDefault = vi.fn();

    ctrl.onKeyDown({ key: 'F10', shiftKey: true, currentTarget: makeRectTarget(), preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith(140, 260);

    ctrl.onKeyDown({ key: 'ContextMenu', shiftKey: false, currentTarget: makeRectTarget(), preventDefault });
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenLastCalledWith(140, 260);
  });
});
