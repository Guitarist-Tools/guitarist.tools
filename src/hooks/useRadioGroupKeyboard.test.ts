import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  getRadioTabIndex,
  handleRadioGroupKeyDown,
  resolveRadioGroupNextIndex,
} from './useRadioGroupKeyboard';

describe('useRadioGroupKeyboard', () => {
  it('assigns roving tabIndex=0 only to the checked radio or index 0 when none is checked', () => {
    expect(getRadioTabIndex(false, 0, true)).toBe(-1);
    expect(getRadioTabIndex(true, 1, true)).toBe(0);
    expect(getRadioTabIndex(false, 2, true)).toBe(-1);

    expect(getRadioTabIndex(false, 0, false)).toBe(0);
    expect(getRadioTabIndex(false, 1, false)).toBe(-1);
  });

  it('wraps arrow, Home, and End navigation cleanly across radio bounds', () => {
    expect(resolveRadioGroupNextIndex('ArrowRight', 2, 3)).toBe(0);
    expect(resolveRadioGroupNextIndex('ArrowDown', 0, 3)).toBe(1);
    expect(resolveRadioGroupNextIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(resolveRadioGroupNextIndex('ArrowUp', 1, 3)).toBe(0);
    expect(resolveRadioGroupNextIndex('Home', 2, 3)).toBe(0);
    expect(resolveRadioGroupNextIndex('End', 0, 3)).toBe(2);
    expect(resolveRadioGroupNextIndex('Tab', 0, 3)).toBeNull();
  });

  it('moves focus and triggers click on the next enabled radio while skipping disabled items', () => {
    const focusA = vi.fn();
    const clickA = vi.fn();
    const focusC = vi.fn();
    const clickC = vi.fn();

    const radioA = {
      hasAttribute: () => false,
      getAttribute: () => null,
      focus: focusA,
      click: clickA,
      closest: (sel: string) => (sel === '[role="radio"]' ? radioA : null),
    };
    const radioBDisabled = {
      hasAttribute: (attr: string) => attr === 'disabled',
      getAttribute: () => null,
      focus: vi.fn(),
      click: vi.fn(),
    };
    const radioC = {
      hasAttribute: () => false,
      getAttribute: () => null,
      focus: focusC,
      click: clickC,
      closest: (sel: string) => (sel === '[role="radio"]' ? radioC : null),
    };

    const group = {
      contains: () => true,
      querySelectorAll: () => [radioA, radioBDisabled, radioC],
    };

    const preventDefault = vi.fn();
    handleRadioGroupKeyDown({
      key: 'ArrowRight',
      target: radioA,
      currentTarget: group,
      preventDefault,
    } as unknown as KeyboardEvent<HTMLElement>);

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(focusC).toHaveBeenCalledWith({ preventScroll: true });
    expect(clickC).toHaveBeenCalledOnce();

    // Wrapping backward from C lands back on A
    handleRadioGroupKeyDown({
      key: 'ArrowLeft',
      target: radioC,
      currentTarget: group,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent<HTMLElement>);

    expect(focusA).toHaveBeenCalledWith({ preventScroll: true });
    expect(clickA).toHaveBeenCalledOnce();
  });
});
