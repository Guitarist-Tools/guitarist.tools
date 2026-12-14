import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/locales/en';
import { PENDING_LOCALE_STORAGE_KEY } from '../i18n/catalog';
import { createInitialPracticeData } from '../state/storage';

type EffectEntry = { deps?: readonly unknown[]; fn: () => void | (() => void); cleanup?: () => void };
type ElementLike = {
  type: unknown;
  props: { children?: unknown; [key: string]: unknown };
};

const rt = { slots: [] as unknown[], index: 0, effects: [] as EffectEntry[], effectIndex: 0, idCounter: 0 };
const depsChanged = (prev?: readonly unknown[], next?: readonly unknown[]) =>
  !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));

function resetRuntime() {
  rt.slots = [];
  rt.index = 0;
  rt.effects = [];
  rt.effectIndex = 0;
  rt.idCounter = 0;
}

function collectElements(node: unknown, out: ElementLike[] = []): ElementLike[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, out);
    return out;
  }
  const el = node as ElementLike;
  if (el.props) {
    out.push(el);
    collectElements(el.props.children, out);
    if (el.props.footer) collectElements(el.props.footer, out);
    if (el.props.actions) collectElements(el.props.actions, out);
  }
  return out;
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

function unmountCurrentComponent() {
  for (const eff of rt.effects) eff.cleanup?.();
  resetRuntime();
}

const navMocks = {
  location: { pathname: '/tabs', search: '' },
  navigate: vi.fn(),
  searchParams: new URLSearchParams(),
  setSearchParams: vi.fn((next: URLSearchParams) => {
    navMocks.searchParams = new URLSearchParams(next);
  }),
};

const practiceMocks = {
  data: createInitialPracticeData(),
  setLanguage: vi.fn(),
  setPracticeProfile: vi.fn(),
  setWorkspaceInstrument: vi.fn(),
  setMetronomeSound: vi.fn(),
  setMetronomeSubdivision: vi.fn(),
  updateExercisePrefs: vi.fn(),
};

const guardMocks = {
  guardAction: vi.fn((proceed: () => void) => proceed()),
  setGuard: vi.fn(),
};

const toastMocks = {
  showAppToast: vi.fn(),
};

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useId: () => `test-id-${rt.idCounter++}`,
    useRef: <T,>(init: T) => {
      const idx = rt.index++;
      if (!(idx in rt.slots)) rt.slots[idx] = { current: init };
      return rt.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = rt.index++;
      if (!(idx in rt.slots)) rt.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      const setState = (next: T | ((prev: T) => T)) => {
        rt.slots[idx] = typeof next === 'function' ? (next as (prev: T) => T)(rt.slots[idx] as T) : next;
      };
      return [rt.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = rt.index++;
      const prev = rt.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        rt.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useSyncExternalStore: <T,>(_sub: unknown, getSnap: () => T) => getSnap(),
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = rt.effectIndex++;
      const prev = rt.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        rt.effects[idx] = { deps, fn, cleanup: undefined };
      }
    },
    useLayoutEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = rt.effectIndex++;
      const prev = rt.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        rt.effects[idx] = { deps, fn, cleanup: undefined };
      }
    },
  };
});

vi.mock('react-router-dom', () => ({
  useLocation: () => navMocks.location,
  useNavigate: () => navMocks.navigate,
  useSearchParams: () => [navMocks.searchParams, navMocks.setSearchParams] as const,
}));

vi.mock('../state/store', () => ({
  usePractice: () => practiceMocks,
}));

vi.mock('../state/navigationGuard', async () => {
  const actual = await vi.importActual<typeof import('../state/navigationGuard')>('../state/navigationGuard');
  return {
    ...actual,
    useNavigationGuard: () => ({
      hasDirtyGuard: true,
      setGuard: guardMocks.setGuard,
      guardAction: guardMocks.guardAction,
    }),
  };
});

vi.mock('../components/ui/AppToast', () => ({
  showAppToast: (opts: unknown) => toastMocks.showAppToast(opts),
}));

vi.mock('../i18n/useI18n', () => ({
  I18nContext: { Provider: ({ children }: { children: ReactNode }) => children },
  useI18n: () => ({
    locale: 'en' as const,
    isLoadingLocale: false,
    setLocale: vi.fn(),
    t: (key: keyof typeof en) => en[key],
  }),
}));

vi.mock('../state/useTheme', () => ({
  useTheme: () => ({ preference: 'system' as const, setPreference: vi.fn() }),
}));

vi.mock('../state/useWorkspaceMode', () => ({
  useWorkspaceMode: () => ({
    instrument: { id: 'guitar' },
    state: { instrument: 'guitar', profile: 'classic' },
    profile: { id: 'classic', enableExtendedScaleFamilies: false },
    availablePositionMasks: ['caged'],
  }),
}));

vi.mock('../hooks/useIsPhone', () => ({
  useIsPhone: () => true,
}));

import { RouteErrorBoundary } from './layout/RouteErrorBoundary';
import CommandPalette from './layout/CommandPalette';
import { I18nProvider } from '../i18n/I18nProvider';
import ToolsPage from '../pages/ToolsPage';
import { NavigationGuardProvider } from '../state/navigationGuard';

function installFakeWindow(initialStorage: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initialStorage));
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  Object.defineProperty(globalThis, 'window', {
    value: {
      localStorage,
      location: { href: 'http://localhost/app.html#/', hash: '#/', pathname: '/app.html', search: '' },
      history: { state: { idx: 0 }, pushState: vi.fn(), go: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      queueMicrotask: (cb: () => void) => cb(),
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: { documentElement: { lang: 'en' }, getElementById: vi.fn(() => null) },
    configurable: true,
    writable: true,
  });
  return { store };
}

describe('Batch 4 UX flows: RouteErrorBoundary, CommandPalette, ToolsPage, I18nProvider, NavigationGuard', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  beforeEach(() => {
    resetRuntime();
    navMocks.location = { pathname: '/tabs', search: '' };
    navMocks.navigate.mockClear();
    navMocks.searchParams = new URLSearchParams();
    navMocks.setSearchParams.mockClear();
    practiceMocks.data = createInitialPracticeData();
    practiceMocks.setLanguage.mockClear();
    guardMocks.guardAction.mockClear();
    toastMocks.showAppToast.mockClear();
  });

  afterEach(() => {
    unmountCurrentComponent();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
  });

  it('AUD-027: RouteErrorBoundary resets error state when search query portion of resetKey changes', () => {
    const boundary = new RouteErrorBoundary({
      resetKey: '/tabs?tab=bad',
      children: null,
    });
    const setStateSpy = vi.spyOn(boundary, 'setState').mockImplementation((next) => {
      boundary.state = { ...boundary.state, ...(next as { error: Error | null }) };
    });
    boundary.state = { error: new Error('broken tab') };

    // Same resetKey keeps error state
    boundary.componentDidUpdate({ resetKey: '/tabs?tab=bad', children: null });
    expect(setStateSpy).not.toHaveBeenCalled();

    // Changing only the query string clears the error boundary
    Object.defineProperty(boundary, 'props', {
      value: { resetKey: '/tabs?tab=good', children: null },
      configurable: true,
    });
    boundary.componentDidUpdate({ resetKey: '/tabs?tab=bad', children: null });
    expect(setStateSpy).toHaveBeenCalledWith({ error: null });
    expect(boundary.state.error).toBeNull();
  });

  it('AUD-027: CommandPalette closes without invoking guardAction or navigate when selecting the current route', () => {
    installFakeWindow();
    navMocks.location = { pathname: '/tabs', search: '' };
    const onClose = vi.fn();

    const tree = renderComponent(CommandPalette, { open: true, onClose }) as ElementLike;
    const contentTree = renderComponent(
      tree.type as (props: { open: boolean; onClose: () => void }) => ReactNode,
      tree.props as { open: boolean; onClose: () => void },
    );

    const options = collectElements(contentTree).filter((el) => el.props.role === 'option');
    const tabsOption = options.find((opt) =>
      JSON.stringify(opt.props.children).includes(en['palette.goTabs']),
    );
    expect(tabsOption).toBeDefined();

    (tabsOption!.props.onClick as () => void)();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(guardMocks.guardAction).not.toHaveBeenCalled();
    expect(navMocks.navigate).not.toHaveBeenCalled();

    // Picking a different route still routes through guardAction
    const rigOption = options.find((opt) =>
      JSON.stringify(opt.props.children).includes(en['palette.goRig']),
    );
    expect(rigOption).toBeDefined();
    (rigOption!.props.onClick as () => void)();
    expect(guardMocks.guardAction).toHaveBeenCalledTimes(1);
    expect(navMocks.navigate).toHaveBeenCalledWith('/rig-builder');
  });

  it('AUD-028: ToolsPage syncs phonePanel when ?tool= changes so returning to /tools stays on tuner', () => {
    installFakeWindow();
    navMocks.searchParams = new URLSearchParams();

    // 1. Start on /tools -> switch to fretboard
    const tree1 = renderComponent(ToolsPage, {});
    const seg1 = collectElements(tree1).find((el) => el.props.ariaLabel === en['tools.title']);
    expect(seg1?.props.value).toBe('tuner');
    (seg1!.props.onChange as (panel: string) => void)('fretboard');

    const tree2 = renderComponent(ToolsPage, {});
    const seg2 = collectElements(tree2).find((el) => el.props.ariaLabel === en['tools.title']);
    expect(seg2?.props.value).toBe('fretboard');

    // 2. Navigate to /tools?tool=tuner (e.g. header Tuner shortcut)
    navMocks.searchParams = new URLSearchParams('tool=tuner');
    const tree3 = renderComponent(ToolsPage, {});
    const seg3 = collectElements(tree3).find((el) => el.props.ariaLabel === en['tools.title']);
    expect(seg3?.props.value).toBe('tuner');

    // 3. Navigate back to /tools (no query param) -> stays on tuner instead of snapping back to fretboard
    navMocks.searchParams = new URLSearchParams();
    const tree4 = renderComponent(ToolsPage, {});
    const seg4 = collectElements(tree4).find((el) => el.props.ariaLabel === en['tools.title']);
    expect(seg4?.props.value).toBe('tuner');
  });

  it('AUD-025: I18nProvider consumes gt_language_pending on mount even when data.language is already set', () => {
    const { store } = installFakeWindow({
      gt_language: 'es',
      [PENDING_LOCALE_STORAGE_KEY]: 'es',
    });
    practiceMocks.data = { ...createInitialPracticeData(), language: 'en' };

    renderComponent(I18nProvider, { children: null });

    expect(practiceMocks.setLanguage).toHaveBeenCalledWith('es');
    expect(store.has(PENDING_LOCALE_STORAGE_KEY)).toBe(false);
    expect(store.get('gt_language')).toBe('es');
  });

  it('AUD-028: NavigationGuardProvider aborts navigation and surfaces danger toast if async onSave rejects', async () => {
    installFakeWindow();
    const proceed = vi.fn();

    const tree1 = renderComponent(NavigationGuardProvider, { children: null });
    const providerEl = collectElements(tree1).find(
      (el) => el.props.value && typeof (el.props.value as { setGuard?: unknown }).setGuard === 'function',
    );
    expect(providerEl).toBeDefined();
    const ctx = providerEl!.props.value as {
      setGuard: (g: {
        isDirty: boolean;
        title: string;
        message: string;
        onSave: () => Promise<boolean>;
        onDiscard: () => void;
      }) => void;
      guardAction: (fn: () => void) => void;
    };

    ctx.setGuard({
      isDirty: true,
      title: 'Unsaved',
      message: 'Save?',
      onSave: async () => {
        throw new Error('Disk full while saving');
      },
      onDiscard: vi.fn(),
    });
    ctx.guardAction(proceed);

    const tree2 = renderComponent(NavigationGuardProvider, { children: null });
    const saveBtn = collectElements(tree2).find(
      (el) => el.props.children === en['guard.saveAndLeave'],
    );
    expect(saveBtn).toBeDefined();

    await (saveBtn!.props.onClick as () => Promise<void>)();

    expect(proceed).not.toHaveBeenCalled();
    expect(toastMocks.showAppToast).toHaveBeenCalledWith({
      tone: 'danger',
      message: 'Disk full while saving',
    });

    // Whitespace-only Error message falls back to localized guard.saveFailed
    toastMocks.showAppToast.mockClear();
    ctx.setGuard({
      isDirty: true,
      title: 'Unsaved',
      message: 'Save?',
      onSave: async () => {
        throw new Error('   ');
      },
      onDiscard: vi.fn(),
    });
    ctx.guardAction(proceed);
    const tree3 = renderComponent(NavigationGuardProvider, { children: null });
    const saveBtn3 = collectElements(tree3).find(
      (el) => el.props.children === en['guard.saveAndLeave'],
    );
    await (saveBtn3!.props.onClick as () => Promise<void>)();

    expect(proceed).not.toHaveBeenCalled();
    expect(toastMocks.showAppToast).toHaveBeenCalledWith({
      tone: 'danger',
      message: en['guard.saveFailed'],
    });
  });

  it('AUD-022: NavigationGuardProvider layers keyed guards so clearing a StemMixer recording restores parent SessionPage guard', () => {
    installFakeWindow();
    const proceed = vi.fn();

    const tree1 = renderComponent(NavigationGuardProvider, { children: null });
    const providerEl = collectElements(tree1).find(
      (el) => el.props.value && typeof (el.props.value as { setGuard?: unknown }).setGuard === 'function',
    );
    const ctx = providerEl!.props.value as {
      setGuard: (
        g: {
          isDirty: boolean;
          title: string;
          message: string;
          onSave?: (() => void) | null;
          onDiscard: () => void;
        } | null,
        ownerKey?: string,
      ) => void;
      guardAction: (fn: () => void) => void;
    };

    // 1. Parent SessionPage registers default guard
    ctx.setGuard({
      isDirty: true,
      title: 'Exit practice session?',
      message: 'Your workout progress will be lost.',
      onSave: null,
      onDiscard: vi.fn(),
    });

    // 2. Child StemMixer starts recording under 'stem-mixer-recording'
    ctx.setGuard(
      {
        isDirty: true,
        title: en['guard.recordingTitle'],
        message: en['guard.recordingMessage'],
        onSave: null,
        onDiscard: vi.fn(),
      },
      'stem-mixer-recording',
    );

    // 3. Even if parent SessionPage refreshes its default guard while recording, recording guard stays on top
    ctx.setGuard({
      isDirty: true,
      title: 'Exit practice session?',
      message: 'Step 2 progress will be lost.',
      onSave: null,
      onDiscard: vi.fn(),
    });
    ctx.guardAction(proceed);
    const duringRecTree = renderComponent(NavigationGuardProvider, { children: null });
    const duringRecModal = collectElements(duringRecTree).find(
      (el) => el.props.open === true && typeof el.props.title === 'string',
    );
    expect(duringRecModal?.props.title).toBe(en['guard.recordingTitle']);

    // 4. Child StemMixer stops recording -> parent SessionPage guard is restored underneath
    ctx.setGuard(null, 'stem-mixer-recording');
    const afterRecTree = renderComponent(NavigationGuardProvider, { children: null });
    const afterRecModal = collectElements(afterRecTree).find(
      (el) => el.props.open === true && typeof el.props.title === 'string',
    );
    expect(afterRecModal?.props.title).toBe('Exit practice session?');
  });
});
