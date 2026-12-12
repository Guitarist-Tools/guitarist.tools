import type { MouseEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleTabContextMenu, resetPendingTabContextMenu } from './tabContextMenu';

function createMockEvent(
  overrides: Partial<{
    type: string;
    button: number;
    buttons: number;
    ctrlKey: boolean;
    clientX: number;
    clientY: number;
    target: unknown;
    currentTarget: unknown;
  }> = {},
) {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  const defaultTarget = { closest: () => null };
  const defaultCurrentTarget = {
    getBoundingClientRect: () => ({ left: 100, top: 200, width: 80, height: 40 }),
  };
  const event = {
    type: 'contextmenu',
    button: 2,
    buttons: 0,
    ctrlKey: false,
    clientX: 150,
    clientY: 220,
    target: defaultTarget,
    currentTarget: defaultCurrentTarget,
    preventDefault,
    stopPropagation,
    ...overrides,
  } as unknown as MouseEvent;
  return { event, preventDefault, stopPropagation, currentTarget: event.currentTarget };
}

describe('handleTabContextMenu', () => {
  beforeEach(() => {
    resetPendingTabContextMenu();
  });

  it('ignores events originating inside editable inputs or textareas', () => {
    const openAt = vi.fn();
    const editableTarget = { closest: (sel: string) => (sel.includes('input') ? {} : null) };
    const { event, preventDefault } = createMockEvent({ target: editableTarget });

    handleTabContextMenu(event, openAt);

    expect(openAt).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it('opens immediately on released contextmenu and centers keyboard invocations', () => {
    const openAt = vi.fn();
    const { event, preventDefault, stopPropagation } = createMockEvent({
      type: 'contextmenu',
      buttons: 0,
      clientX: 0,
      clientY: 0,
    });

    handleTabContextMenu(event, openAt, 12);

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(openAt).toHaveBeenCalledWith(140, 212);
  });

  it('defers held right-click or Ctrl+click until matching pointerup even if Ctrl is released early', () => {
    const openAt = vi.fn();
    const target = { closest: () => null };
    const currentTarget = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }) };

    const down = createMockEvent({
      type: 'contextmenu',
      button: 0,
      buttons: 1,
      ctrlKey: true,
      clientX: 42,
      clientY: 84,
      target,
      currentTarget,
    });
    handleTabContextMenu(down.event, openAt);
    expect(openAt).not.toHaveBeenCalled();

    // User releases Ctrl before lifting the left mouse button
    const up = createMockEvent({
      type: 'pointerup',
      button: 0,
      buttons: 0,
      ctrlKey: false,
      clientX: 44,
      clientY: 86,
      target,
      currentTarget,
    });
    handleTabContextMenu(up.event, openAt);
    expect(openAt).toHaveBeenCalledWith(44, 86);
  });

  it('does not open on Windows/Linux Ctrl+left-click pointerup or mismatched right-drag release', () => {
    const openAt = vi.fn();
    const hostA = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }) };
    const hostB = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }) };

    // Plain Ctrl+left pointerup without prior contextmenu
    const ctrlUp = createMockEvent({
      type: 'pointerup',
      button: 0,
      ctrlKey: true,
      currentTarget: hostA,
    });
    handleTabContextMenu(ctrlUp.event, openAt);
    expect(openAt).not.toHaveBeenCalled();

    // Right press on hostA, release on hostB
    const rightDown = createMockEvent({
      type: 'contextmenu',
      button: 2,
      buttons: 2,
      currentTarget: hostA,
    });
    handleTabContextMenu(rightDown.event, openAt);
    const rightUpOther = createMockEvent({
      type: 'pointerup',
      button: 2,
      buttons: 0,
      currentTarget: hostB,
    });
    handleTabContextMenu(rightUpOther.event, openAt);
    expect(openAt).not.toHaveBeenCalled();
  });
});
