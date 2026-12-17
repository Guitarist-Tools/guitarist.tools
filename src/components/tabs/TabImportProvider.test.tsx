import { createElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomTabDocument } from '../../domain/tabBuilder';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../../domain/tuning';
import { TabImportContext, type TabImportSession } from './tabImportContext';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const rt = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetRuntime() {
  for (const eff of rt.effects) eff.cleanup?.();
  rt.slots = [];
  rt.index = 0;
  rt.effects = [];
  rt.effectIndex = 0;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  rt.index = 0;
  rt.effectIndex = 0;
  const tree = Component(props);
  for (const eff of rt.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return tree;
}

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) return el;
  if (el.props?.children !== undefined) {
    return findElement(el.props.children as ReactNode, predicate);
  }
  return null;
}

function findAllElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  out: Array<ReactElement<Record<string, unknown>>> = [],
): Array<ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findAllElements(child, predicate, out);
    return out;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  if (el.props?.children !== undefined) {
    findAllElements(el.props.children as ReactNode, predicate, out);
  }
  return out;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const nextSlot = () => rt.index++;
  const runEffect = (fn: () => void | (() => void), deps?: readonly unknown[]) => {
    const idx = rt.effectIndex++;
    const existing = rt.effects[idx];
    if (!existing || depsChanged(existing.deps, deps)) {
      existing?.cleanup?.();
      rt.effects[idx] = { deps, fn, cleanup: undefined };
    }
  };
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      const idx = nextSlot();
      if (!(idx in rt.slots)) {
        rt.slots[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = rt.slots[idx] as T;
        rt.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [rt.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = nextSlot();
      const entry = rt.slots[idx] as { deps?: readonly unknown[]; value: T } | undefined;
      if (!entry || depsChanged(entry.deps, deps)) {
        const value = factory();
        rt.slots[idx] = { deps, value };
        return value;
      }
      return entry.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = nextSlot();
      const entry = rt.slots[idx] as { deps?: readonly unknown[]; value: T } | undefined;
      if (!entry || depsChanged(entry.deps, deps)) {
        rt.slots[idx] = { deps, value: fn };
        return fn;
      }
      return entry.value;
    },
    useEffect: runEffect,
    useContext: () => null,
  };
});

const routerState = {
  location: { pathname: '/tabs', search: '', key: 'loc-1' },
  navigate: vi.fn(),
};

vi.mock('react-router-dom', () => ({
  useLocation: () => routerState.location,
  useNavigate: () => routerState.navigate,
}));

const tabLibraryState = {
  tabs: [] as CustomTabDocument[],
  folders: [] as Array<{ id: string; name: string; parentId: string | null }>,
  upsertTab: vi.fn((doc: CustomTabDocument) => doc),
};

vi.mock('../../state/tabLibraryDb', () => ({
  useTabLibrary: () => ({
    library: { version: 1, folders: tabLibraryState.folders, tabs: tabLibraryState.tabs },
    upsertTab: tabLibraryState.upsertTab,
  }),
}));

vi.mock('../../state/useWorkspaceMode', () => ({
  useWorkspaceMode: () => ({ profile: { id: 'classic' }, instrument: { id: 'guitar' } }),
}));

vi.mock('../../state/navigationGuard', () => ({
  useNavigationGuard: () => ({ guardAction: (fn: () => void) => fn() }),
}));

vi.mock('./UploadTabModal', () => ({
  UploadTabModal: (props: Record<string, unknown>) => createElement('mock-upload-modal', props),
}));

import TabImportHost from './TabImportHost';
import { TabImportProvider } from './TabImportProvider';
import { TabImportStatus } from './TabImportStatus';
import { UploadTabModal } from './UploadTabModal';

function sampleTab(id = 'tab-1', title = 'Etude'): CustomTabDocument {
  return {
    id,
    title,
    artist: 'Player',
    folderId: null,
    bpm: 120,
    tuning: DEFAULT_GUITAR_TUNING_CONFIG,
    role: 'rhythm',
    trackName: 'Rhythm Guitar',
    sourceFileName: 'etude.pdf',
    bars: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

describe('TabImportProvider & TabImportHost', () => {
  beforeEach(() => {
    resetRuntime();
    routerState.location = { pathname: '/tabs', search: '', key: 'loc-1' };
    routerState.navigate.mockReset();
    tabLibraryState.tabs = [];
    tabLibraryState.folders = [];
    tabLibraryState.upsertTab.mockClear();
  });

  afterEach(() => {
    resetRuntime();
  });

  it('rebinds caller request when opening while idle/attention, but preserves an actively running import', () => {
    const firstOnImported = vi.fn();
    const secondOnImported = vi.fn();

    let tree = renderComponent(TabImportProvider, { children: null });
    const getActions = (node: ReactNode) =>
      findElement(node, el => el.type === TabImportContext.Provider)!.props.value as {
        open: (req: { defaultFolderId: string | null; onImported: (tab: CustomTabDocument) => void }) => void;
        reset: () => void;
      };
    const getHost = (node: ReactNode) =>
      findElement(node, el => typeof el.props.setSession === 'function');

    // Open initial import from folder-a
    getActions(tree).open({ defaultFolderId: 'folder-a', onImported: firstOnImported });
    tree = renderComponent(TabImportProvider, { children: null });
    let host = getHost(tree)!;
    let session = host.props.session as Extract<TabImportSession, { kind: 'import' }>;
    const setSession = host.props.setSession as React.Dispatch<React.SetStateAction<TabImportSession | undefined>>;
    expect(session).toMatchObject({
      kind: 'import',
      defaultFolderId: 'folder-a',
      locationKey: 'loc-1',
      hidden: false,
      running: false,
      onImported: firstOnImported,
    });

    // Mark running and hidden -> opening from folder-b must restore WITHOUT clobbering folder-a or onImported
    setSession(current => (current?.kind === 'import' ? { ...current, running: true, hidden: true, onImported: undefined } : current));
    routerState.location = { pathname: '/exercises', search: '', key: 'loc-2' };
    tree = renderComponent(TabImportProvider, { children: null });
    getActions(tree).open({ defaultFolderId: 'folder-b', onImported: secondOnImported });
    tree = renderComponent(TabImportProvider, { children: null });
    host = getHost(tree)!;
    session = host.props.session as Extract<TabImportSession, { kind: 'import' }>;
    expect(session).toMatchObject({
      kind: 'import',
      defaultFolderId: 'folder-a',
      locationKey: 'loc-1',
      hidden: false,
      running: true,
      onImported: undefined,
    });

    // When background import stops running (attention/idle), opening from folder-b rebinds caller & locationKey
    setSession(current => (current?.kind === 'import' ? { ...current, running: false, hidden: true } : current));
    tree = renderComponent(TabImportProvider, { children: null });
    getActions(tree).open({ defaultFolderId: 'folder-b', onImported: secondOnImported });
    tree = renderComponent(TabImportProvider, { children: null });
    host = getHost(tree)!;
    session = host.props.session as Extract<TabImportSession, { kind: 'import' }>;
    expect(session).toMatchObject({
      kind: 'import',
      defaultFolderId: 'folder-b',
      locationKey: 'loc-2',
      hidden: false,
      running: false,
      onImported: secondOnImported,
    });
  });

  it('keeps persistent sr-only live region outside buttons and announces background running, attention, and saved milestones', () => {
    let tree = renderComponent(TabImportProvider, { children: null });
    const getLiveRegion = (node: ReactNode) =>
      findElement(node, el => el.type === 'div' && el.props.role === 'status' && el.props['aria-live'] === 'polite');

    expect(getLiveRegion(tree)).not.toBeNull();
    expect(getLiveRegion(tree)!.props.className).toBe('sr-only');
    expect(getLiveRegion(tree)!.props['aria-atomic']).toBe('true');
    expect(getLiveRegion(tree)!.props.children).toBe('');

    const actions = findElement(tree, el => el.type === TabImportContext.Provider)!.props.value as {
      open: (req: { defaultFolderId: string | null; onImported: (tab: CustomTabDocument) => void }) => void;
    };
    actions.open({ defaultFolderId: null, onImported: vi.fn() });
    tree = renderComponent(TabImportProvider, { children: null });
    const host = findElement(tree, el => typeof el.props.setSession === 'function')!;
    const setSession = host.props.setSession as React.Dispatch<React.SetStateAction<TabImportSession | undefined>>;
    const onAnnounce = host.props.onAnnounce as (msg: string) => void;

    // Hide to background and announce strip completion + attention
    setSession(cur => (cur?.kind === 'import' ? { ...cur, hidden: true, running: true } : cur));
    onAnnounce('Tab import · etude.pdf · 1 of 3 strips complete');
    tree = renderComponent(TabImportProvider, { children: null });
    expect(getLiveRegion(tree)!.props.children).toBe('Tab import · etude.pdf · 1 of 3 strips complete');

    onAnnounce('Tab import · etude.pdf · Needs attention');
    tree = renderComponent(TabImportProvider, { children: null });
    expect(getLiveRegion(tree)!.props.children).toBe('Tab import · etude.pdf · Needs attention');

    // Transition to saved -> provider announces Saved to Tabs
    setSession({ kind: 'saved', id: 'tab-1', name: 'etude.pdf' });
    tree = renderComponent(TabImportProvider, { children: null });
    expect(getLiveRegion(tree)!.props.children).toBe('Tab import · etude.pdf · Saved to Tabs');
  });

  it('uses functional setSession updates in TabImportHost so stale callbacks cannot clobber a saved or cleared session', () => {
    let state: TabImportSession | undefined = {
      kind: 'import',
      defaultFolderId: null,
      locationKey: 'loc-1',
      hidden: false,
      running: true,
      onImported: vi.fn(),
    };
    const setSession: React.Dispatch<React.SetStateAction<TabImportSession | undefined>> = (updater) => {
      state = typeof updater === 'function' ? updater(state) : updater;
    };

    const tree = renderComponent(TabImportHost, { session: state, setSession });
    const modal = findElement(tree, el => el.type === UploadTabModal)!;
    const onHide = modal.props.onHide as () => void;
    const onRestore = modal.props.onRestore as () => void;
    const onParsingChange = modal.props.onParsingChange as (running: boolean) => void;

    // Transition state to 'saved' concurrently, then invoke stale import callbacks
    state = { kind: 'saved', id: 'tab-1', name: 'etude.pdf' };
    onHide();
    onRestore();
    onParsingChange(false);
    expect(state).toEqual({ kind: 'saved', id: 'tab-1', name: 'etude.pdf' });

    // Clear session concurrently, then invoke stale callbacks
    state = undefined;
    onHide();
    onRestore();
    onParsingChange(true);
    expect(state).toBeUndefined();
  });

  it('clears a saved session when the tab is deleted or opened directly on /tabs?tab=<id>', () => {
    const savedTab = sampleTab('tab-99', 'Riff');
    tabLibraryState.tabs = [savedTab];
    let state: TabImportSession | undefined = { kind: 'saved', id: 'tab-99', name: 'Riff' };
    const setSession: React.Dispatch<React.SetStateAction<TabImportSession | undefined>> = (updater) => {
      state = typeof updater === 'function' ? updater(state) : updater;
    };

    // Present in library and not viewing it -> renders saved TabImportStatus
    let tree = renderComponent(TabImportHost, { session: state, setSession });
    expect(findElement(tree, el => el.type === TabImportStatus)).not.toBeNull();
    expect(state).toEqual({ kind: 'saved', id: 'tab-99', name: 'Riff' });

    // User opens the tab directly via URL -> clears saved session
    routerState.location = { pathname: '/tabs', search: '?tab=tab-99', key: 'loc-3' };
    tree = renderComponent(TabImportHost, { session: state, setSession });
    expect(tree).toBeNull();
    expect(state).toBeUndefined();

    // Restore saved session, then delete tab from library -> clears saved session
    resetRuntime();
    routerState.location = { pathname: '/settings', search: '', key: 'loc-4' };
    state = { kind: 'saved', id: 'tab-99', name: 'Riff' };
    tabLibraryState.tabs = [];
    tree = renderComponent(TabImportHost, { session: state, setSession });
    expect(tree).toBeNull();
    expect(state).toBeUndefined();
  });

  it('hides only the visual banner when hideBanner=true while keeping an active import mounted', () => {
    const setSession = vi.fn();
    const runningSession: TabImportSession = {
      kind: 'import',
      defaultFolderId: null,
      locationKey: 'loc-1',
      hidden: true,
      running: true,
    };
    const importTree = renderComponent(TabImportHost, {
      session: runningSession,
      setSession,
      hideBanner: true,
    });
    const modal = findElement(importTree, el => el.type === UploadTabModal);
    expect(modal).not.toBeNull();
    expect(modal!.props.hideBanner).toBe(true);
    expect(modal!.props.hidden).toBe(true);

    resetRuntime();
    tabLibraryState.tabs = [sampleTab('tab-1', 'Etude')];
    const savedTree = renderComponent(TabImportHost, {
      session: { kind: 'saved', id: 'tab-1', name: 'etude.pdf' },
      setSession,
      hideBanner: true,
    });
    expect(savedTree).toBeNull();
    expect(setSession).not.toHaveBeenCalled();
  });

  it('uses an inline error boundary with no <h1> that clears session on retry/dismiss', () => {
    let tree = renderComponent(TabImportProvider, { children: null });
    const actions = findElement(tree, el => el.type === TabImportContext.Provider)!.props.value as {
      open: (req: { defaultFolderId: string | null; onImported: (tab: CustomTabDocument) => void }) => void;
    };
    actions.open({ defaultFolderId: null, onImported: vi.fn() });
    tree = renderComponent(TabImportProvider, { children: null });

    const boundaryEl = findElement(
      tree,
      el => typeof el.type === 'function' && 'getDerivedStateFromError' in el.type,
    )!;
    const BoundaryClass = boundaryEl.type as unknown as new (props: Record<string, unknown>) => {
      state: { error: Error | null };
      setState: (next: { error: Error | null }) => void;
      render: () => ReactNode;
    };
    const instance = new BoundaryClass(boundaryEl.props);
    instance.state = { error: new Error('chunk failed') };
    instance.setState = (next) => {
      instance.state = next;
    };

    const fallback = instance.render();
    expect(findAllElements(fallback, el => el.type === 'h1')).toHaveLength(0);
    const alert = findElement(fallback, el => el.props.role === 'alert');
    expect(alert).not.toBeNull();
    const buttons = findAllElements(fallback, el => el.type === 'button');
    expect(buttons.length).toBeGreaterThanOrEqual(2);

    // Clicking dismiss clears error and resets session
    (buttons[1]!.props.onClick as () => void)();
    tree = renderComponent(TabImportProvider, { children: null });
    expect(findElement(tree, el => typeof el.props.setSession === 'function')).toBeNull();
  });
});
