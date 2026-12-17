import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScreenShortcuts, ShortcutScope } from './shortcutHelpContext';

interface HookState {
  slots: unknown[];
  index: number;
}

const hookState: HookState = { slots: [], index: 0 };

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    lazy: (loader: () => Promise<{ default: unknown }>) => {
      void loader;
      return function MockLazyShortcutHelpDialog() {
        return null;
      };
    },
    useState: <T,>(initial: T | (() => T)) => {
      const idx = hookState.index++;
      if (!(idx in hookState.slots)) {
        hookState.slots[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookState.slots[idx] as T;
        hookState.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [hookState.slots[idx] as T, setState] as const;
    },
    useRef: <T,>(initial: T) => {
      const idx = hookState.index++;
      if (!(idx in hookState.slots)) {
        hookState.slots[idx] = { current: initial };
      }
      return hookState.slots[idx] as { current: T };
    },
    useCallback: <T,>(fn: T) => {
      const idx = hookState.index++;
      hookState.slots[idx] = fn;
      return fn;
    },
    useMemo: <T,>(fn: () => T) => {
      const idx = hookState.index++;
      const value = fn();
      hookState.slots[idx] = value;
      return value;
    },
    useEffect: () => {},
  };
});

let mockLocationKey = 'loc-1';

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ key: mockLocationKey, pathname: '/exercises', search: '?tab=call-response' }),
}));

import { ShortcutHelpProvider } from './ShortcutHelpProvider';

function renderProvider() {
  hookState.index = 0;
  return ShortcutHelpProvider({ children: null }) as ReactElement<{
    value: {
      open: () => void;
      register: (shortcuts: ScreenShortcuts) => () => void;
      hasScope: (scope: ShortcutScope) => boolean;
    };
    children: [null, ReactElement<{ children: ReactElement<{ scopes: readonly ShortcutScope[] }> }> | null];
  }>;
}

describe('ShortcutHelpProvider reactive lazy scope registration', () => {
  afterEach(() => {
    hookState.slots = [];
    hookState.index = 0;
    mockLocationKey = 'loc-1';
  });

  it('syncs open dialog scopes when a lazy screen registers or unregisters while help is open', () => {
    // 1. Initial mount before lazy child chunk resolves
    const initial = renderProvider();
    expect(initial.props.children[1]).toBeNull();

    // 2. User presses '?' while lazy chunk is still loading
    initial.props.value.open();
    const afterOpen = renderProvider();
    const dialogBeforeLazy = afterOpen.props.children[1]?.props.children;
    expect(dialogBeforeLazy?.props.scopes).toEqual([]);

    // 3. Lazy child (e.g. CallResponseDrill) finishes mounting and registers 'callResponse'
    const unregister = afterOpen.props.value.register({ scope: 'callResponse' });
    const afterLazyMount = renderProvider();
    const dialogAfterLazy = afterLazyMount.props.children[1]?.props.children;
    expect(dialogAfterLazy?.props.scopes).toEqual(['callResponse']);

    // 4. Child unmounts while dialog is still open -> scope removed reactively
    unregister();
    const afterUnmount = renderProvider();
    const dialogAfterUnmount = afterUnmount.props.children[1]?.props.children;
    expect(dialogAfterUnmount?.props.scopes).toEqual([]);
  });

  it('reports active scope membership via hasScope without requiring the help dialog to open', () => {
    const provider = renderProvider();
    expect(provider.props.value.hasScope('mixer')).toBe(false);

    const unregister = provider.props.value.register({ scope: 'mixer' });
    expect(provider.props.value.hasScope('mixer')).toBe(true);
    expect(provider.props.value.hasScope('editor')).toBe(false);

    unregister();
    expect(provider.props.value.hasScope('mixer')).toBe(false);
  });

  it('clears open help state on navigation so Back/Forward never ghost-reopens the dialog', () => {
    const initial = renderProvider();
    initial.props.value.open();
    expect(renderProvider().props.children[1]).not.toBeNull();

    // Navigate away to a new history entry -> help closes and clears stored state.
    mockLocationKey = 'loc-2';
    expect(renderProvider().props.children[1]).toBeNull();

    // Navigate back to the original history entry -> dialog stays closed.
    mockLocationKey = 'loc-1';
    expect(renderProvider().props.children[1]).toBeNull();
  });
});
