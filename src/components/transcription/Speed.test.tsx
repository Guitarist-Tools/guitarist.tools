import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookRuntime = {
  slots: [] as unknown[],
  index: 0,
};

function resetHookRuntime(): void {
  hookRuntime.slots = [];
  hookRuntime.index = 0;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  hookRuntime.index = 0;
  return Component(props);
}

function findInputs(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  const results: ReactElement<Record<string, unknown>>[] = [];
  const visit = (current: ReactNode) => {
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    if (!isValidElement<Record<string, unknown>>(current)) return;
    if (current.type === 'input') results.push(current);
    if (current.props.children !== undefined) visit(current.props.children as ReactNode);
  };
  visit(node);
  return results;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useRef: <T,>(init: T) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = { current: init };
      }
      return hookRuntime.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookRuntime.slots[idx] =
          typeof next === 'function' ? (next as (prev: T) => T)(hookRuntime.slots[idx] as T) : next;
      };
      return [hookRuntime.slots[idx] as T, setState] as const;
    },
  };
});

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

import { Speed } from './Speed';

beforeEach(() => {
  resetHookRuntime();
});

afterEach(() => {
  resetHookRuntime();
  vi.resetAllMocks();
});

describe('Speed split draft and pointer guards', () => {
  it('keeps range slider value/aria-valuetext stable while typing intermediate digits in number input', () => {
    const change = vi.fn();
    const props = { speed: 1, change };
    let tree = renderComponent(Speed, props);

    const getControls = (node: ReactNode) => {
      const inputs = findInputs(node);
      return {
        range: inputs.find((el) => el.props.type === 'range')!,
        number: inputs.find((el) => el.props.type === 'number')!,
      };
    };

    // Type an intermediate digit ("3") into the numeric input
    (getControls(tree).number.props.onChange as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: '3' },
    });
    tree = renderComponent(Speed, props);

    const afterTyping = getControls(tree);
    expect(afterTyping.number.props.value).toBe('3');
    expect(afterTyping.range.props.value).toBe(100);
    expect(afterTyping.range.props['aria-valuetext']).toBe('100%');
    expect(change).not.toHaveBeenCalled();

    // Commit final number on blur
    (afterTyping.number.props.onBlur as (e: { currentTarget: { value: string } }) => void)({
      currentTarget: { value: '75' },
    });
    expect(change).toHaveBeenCalledExactlyOnceWith(0.75);
  });

  it('ignores non-primary or non-left pointerdown and previews dragDraft only during primary drag', () => {
    const change = vi.fn();
    const props = { speed: 1, change };
    let tree = renderComponent(Speed, props);
    const setPointerCapture = vi.fn();
    const getRange = (node: ReactNode) => findInputs(node).find((el) => el.props.type === 'range')!;

    // Secondary / right-click must be ignored
    (getRange(tree).props.onPointerDown as (e: unknown) => void)({
      isPrimary: true,
      button: 2,
      pointerId: 1,
      currentTarget: { setPointerCapture },
    });
    expect(setPointerCapture).not.toHaveBeenCalled();

    // Primary left-button drag sets dragDraft without calling change until pointerup
    (getRange(tree).props.onPointerDown as (e: unknown) => void)({
      isPrimary: true,
      button: 0,
      pointerId: 7,
      currentTarget: { setPointerCapture },
    });
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(7);

    (getRange(tree).props.onChange as (e: unknown) => void)({ currentTarget: { value: '80' } });
    tree = renderComponent(Speed, props);
    expect(getRange(tree).props.value).toBe('80');
    expect(change).not.toHaveBeenCalled();

    (getRange(tree).props.onLostPointerCapture as () => void)();
    tree = renderComponent(Speed, props);
    expect(getRange(tree).props.value).toBe(100);
  });
});
