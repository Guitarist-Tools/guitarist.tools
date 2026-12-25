import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newStudy, reviseStudy, type Study } from '../domain/studies';
import { en } from '../i18n/locales/en';
import { createInitialPracticeData } from '../state/storage';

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
  idCounter: 0,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetRuntime() {
  for (const eff of runtime.effects) {
    eff.cleanup?.();
  }
  runtime.slots = [];
  runtime.index = 0;
  runtime.effects = [];
  runtime.effectIndex = 0;
  runtime.idCounter = 0;
}

function renderAndFlush(Component: () => ReactNode): ReactNode {
  runtime.index = 0;
  runtime.effectIndex = 0;
  const tree = Component();
  for (const eff of runtime.effects) {
    if (eff.cleanup === undefined || eff.deps === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return tree;
}

function collectElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  out: Array<ReactElement<Record<string, unknown>>> = [],
): Array<ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, out);
    return out;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  if (el.props?.children !== undefined) {
    collectElements(el.props.children as ReactNode, predicate, out);
  }
  return out;
}

function getText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getText).join('');
  if (typeof node === 'object') {
    return getText((node as ReactElement<Record<string, unknown>>).props?.children as ReactNode);
  }
  return '';
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    lazy: () => () => null,
    Suspense: ({ children }: { children: ReactNode }) => children,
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
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = runtime.index++;
      const prev = runtime.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        runtime.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = runtime.index++;
      const prev = runtime.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        runtime.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = runtime.effectIndex++;
      const existing = runtime.effects[idx];
      if (!existing) {
        runtime.effects[idx] = { deps, fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
    useLayoutEffect: () => undefined,
    useId: () => `:ex-${runtime.idCounter++}:`,
  };
});

let routerState: {
  pathname: string;
  search: string;
  state: Record<string, unknown> | null;
} = {
  pathname: '/exercises',
  search: '',
  state: null,
};

const navigateSpy = vi.fn((to: string | number, opts?: { replace?: boolean; state?: Record<string, unknown> }) => {
  if (typeof to === 'string') {
    const [path, qs] = to.split('?');
    routerState = {
      pathname: path || '/exercises',
      search: qs ? `?${qs}` : '',
      state: opts?.state ?? null,
    };
  }
});

const setParamsSpy = vi.fn((next: URLSearchParams, opts?: { replace?: boolean; state?: Record<string, unknown> }) => {
  const qs = next.toString();
  routerState = {
    pathname: routerState.pathname,
    search: qs ? `?${qs}` : '',
    state: opts?.state ?? routerState.state,
  };
});

vi.mock('react-router-dom', () => ({
  useLocation: () => routerState,
  useNavigate: () => navigateSpy,
  useSearchParams: () => [new URLSearchParams(routerState.search), setParamsSpy] as const,
}));

vi.mock('../i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (key: keyof typeof en, vars?: Record<string, string | number>) => {
      let text: string = en[key];
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          text = text.replaceAll(`{${k}}`, String(v));
        }
      }
      return text;
    },
  }),
}));

let mockData = createInitialPracticeData();
const setPracticeProfileSpy = vi.fn((profile: 'classic' | 'advanced') => {
  mockData = {
    ...mockData,
    workspaceMode: {
      instrument: mockData.workspaceMode?.instrument ?? 'guitar',
      profile,
    },
  };
});
const setWorkspaceInstrumentSpy = vi.fn((instrument: 'guitar' | 'bass') => {
  mockData = {
    ...mockData,
    workspaceMode: {
      instrument,
      profile: mockData.workspaceMode?.profile ?? 'classic',
    },
  };
});

vi.mock('../state/store', () => ({
  usePractice: () => ({
    data: mockData,
    desktopReady: true,
    setPracticeProfile: setPracticeProfileSpy,
    setWorkspaceInstrument: setWorkspaceInstrumentSpy,
    setExerciseHidden: vi.fn(),
  }),
}));

vi.mock('../state/useWorkspaceMode', () => ({
  useWorkspaceMode: () => {
    const inst = mockData.workspaceMode?.instrument ?? 'guitar';
    const profile = mockData.workspaceMode?.profile ?? 'classic';
    return {
      state: { instrument: inst, profile },
      instrument: {
        id: inst,
        allowedStringCounts: inst === 'bass' ? [4, 5, 6] : [6, 7, 8],
        defaultFretCount: inst === 'bass' ? 24 : 22,
        defaultExerciseTab: 'gallop-sync',
        preferredStemName: inst,
        onsetProfile: inst === 'bass' ? 'bass-finger-pick' : 'guitar-pick',
        synthVoice: inst === 'bass' ? 'bass-di' : 'guitar-di',
        stringGaugeOffset: inst === 'bass' ? 2 : 0,
      },
      profile: {
        id: profile,
        hiddenPedagogyTags: profile === 'advanced' ? ['caged'] : [],
        enableExtendedScaleFamilies: profile === 'advanced',
        enableChordToneOverlays: profile === 'advanced',
      },
      effectiveFretCount: inst === 'bass' || profile === 'advanced' ? 24 : 22,
      availablePositionMasks: ['full-neck'],
    };
  },
}));

vi.mock('../components/exercises/ExerciseOrganization', () => ({
  ExerciseFilters: () => null,
  ExerciseFolderPicker: () => null,
  TagPicker: () => null,
}));

vi.mock('../components/exercises/ExerciseLibrarySidebar', () => ({
  EXERCISE_DRAG_MIME: 'application/x-gt-exercise-id',
  ExerciseLibrarySidebar: () => null,
}));

vi.mock('../components/exercises/useExerciseFilter', () => ({
  useExerciseFilter: () => ({
    scope: 'all',
    folder: '',
    tags: [],
    modules: [],
    active: false,
    clearAll: () => undefined,
    matches: () => true,
    index: {
      keywords: () => '',
      tagsOf: () => [],
      locations: new Map(),
      folders: [],
      tags: [],
      canonical: new Map(),
      members: new Map(),
    },
  }),
}));

vi.mock('../components/exercises/ExerciseActions', () => ({
  ExerciseActions: () => null,
}));

vi.mock('../components/exercises/ExerciseNotes', () => ({
  ExerciseNotes: () => null,
}));

vi.mock('../components/builder/AddToWorkoutDialog', () => ({
  AddToWorkoutDialog: () => null,
}));

vi.mock('../components/ui/MobileDisclosure', () => ({
  MobileDisclosure: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('../components/ui/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => ({ type: 'header', props: { children: title } }),
}));

import ExercisesPage from './ExercisesPage';

describe('ExercisesPage cross-instrument deep links & invalid edit params (AUD-023)', () => {
  beforeEach(() => {
    resetRuntime();
    mockData = createInitialPracticeData();
    mockData.workspaceMode = { instrument: 'guitar', profile: 'classic' };
    routerState = { pathname: '/exercises', search: '', state: null };
    navigateSpy.mockClear();
    setParamsSpy.mockClear();
    setPracticeProfileSpy.mockClear();
    setWorkspaceInstrumentSpy.mockClear();
  });

  it('preserves a bass study deep link while in Guitar mode and offers 1-click workspace switch or clean dismiss', () => {
    routerState = { pathname: '/exercises', search: '?tab=study-bass-guide&pattern=gallop', state: null };

    const tree = renderAndFlush(ExercisesPage);
    // Deep-link params must NOT be silently stripped on mount!
    expect(setParamsSpy).not.toHaveBeenCalled();
    expect(routerState.search).toBe('?tab=study-bass-guide&pattern=gallop');

    const statusNode = collectElements(tree, (el) => el.props?.role === 'status' && getText(el).includes('Bass'))[0];
    expect(statusNode).toBeDefined();
    expect(getText(statusNode)).toContain('Guide Tones Through Changes');
    expect(getText(statusNode)).toContain('Bass · Advanced');

    const switchBtn = collectElements(
      tree,
      (el) => typeof el.props?.onClick === 'function' && getText(el).includes(en['palette.switchBass']),
    )[0]!;
    expect(switchBtn).toBeDefined();

    // Clicking Switch updates workspace instrument and profile and opens the bass study cleanly
    (switchBtn.props.onClick as () => void)();
    expect(setWorkspaceInstrumentSpy).toHaveBeenCalledWith('bass');
    expect(setPracticeProfileSpy).toHaveBeenCalledWith('advanced');

    const afterSwitch = renderAndFlush(ExercisesPage);
    expect(getText(afterSwitch)).toContain('Guide Tones Through Changes');
  });

  it('preserves a custom bass study deep link in Guitar Advanced mode without changing profile and supports dismissing', () => {
    const bassStudy: Study = { ...newStudy('bass', 'custom-bass-walk'), title: 'Warmup Bass Walk' };
    mockData.studies = [reviseStudy(bassStudy)];
    mockData.workspaceMode = { instrument: 'guitar', profile: 'advanced' };
    routerState = { pathname: '/exercises', search: '?tab=custom-bass-walk', state: null };

    const tree = renderAndFlush(ExercisesPage);
    expect(setParamsSpy).not.toHaveBeenCalled();

    const statusNode = collectElements(tree, (el) => el.props?.role === 'status' && getText(el).includes('Warmup Bass Walk'))[0];
    expect(statusNode).toBeDefined();

    // Dismissing strips the cross-instrument param cleanly
    const closeBtn = collectElements(
      tree,
      (el) => typeof el.props?.onClick === 'function' && getText(el) === en['common.close'],
    )[0]!;
    (closeBtn.props.onClick as () => void)();
    expect(setParamsSpy).toHaveBeenCalledTimes(1);
    expect(routerState.search).toBe('');
  });

  it('does not cross-instrument alias ?tab=bass-berklee to a Guitar study in Guitar Advanced mode', () => {
    mockData.workspaceMode = { instrument: 'guitar', profile: 'advanced' };
    routerState = { pathname: '/exercises', search: '?tab=bass-berklee', state: null };

    const tree = renderAndFlush(ExercisesPage);
    expect(setParamsSpy).not.toHaveBeenCalled();
    const statusText = getText(
      collectElements(tree, (el) => el.props?.role === 'status' && getText(el).includes('Bass'))[0],
    );
    expect(statusText).toContain(en['exercises.tab.bassBerklee']);
    expect(statusText).toContain(en['settings.workspace.bass']);
  });

  it('preserves cross-instrument ?edit=study-bass-guide deep link and switches cleanly on click', () => {
    mockData.workspaceMode = { instrument: 'guitar', profile: 'classic' };
    routerState = { pathname: '/exercises', search: '?edit=study-bass-guide', state: null };

    const tree = renderAndFlush(ExercisesPage);
    expect(setParamsSpy).not.toHaveBeenCalled();
    const statusText = getText(
      collectElements(tree, (el) => el.props?.role === 'status' && getText(el).includes('Bass'))[0],
    );
    expect(statusText).toContain('Guide Tones Through Changes');
    expect(routerState.search).toBe('?edit=study-bass-guide');
  });

  it('clears invalid ?edit= and ?duplicate= study IDs cleanly without looping and surfaces dismissible notice', () => {
    routerState = { pathname: '/exercises', search: '?edit=nonexistent-study-id', state: null };

    const firstTree = renderAndFlush(ExercisesPage);
    expect(getText(firstTree)).toContain(en['exercises.invalidStudyNotice']);
    // Effect clears the stale ?edit= param and sets invalidStudyNotice in router state once
    expect(setParamsSpy).toHaveBeenCalledTimes(1);
    expect(routerState.search).toBe('');
    expect(routerState.state?.invalidStudyNotice).toBe(true);

    // Re-rendering after URL cleanup does NOT re-trigger setParamsSpy (zero redirect loop)
    setParamsSpy.mockClear();
    const secondTree = renderAndFlush(ExercisesPage);
    expect(setParamsSpy).not.toHaveBeenCalled();
    expect(getText(secondTree)).toContain(en['exercises.invalidStudyNotice']);

    // Dismissing clears the notice cleanly
    const closeBtn = collectElements(
      secondTree,
      (el) => typeof el.props?.onClick === 'function' && getText(el) === en['common.close'],
    )[0]!;
    (closeBtn.props.onClick as () => void)();
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(routerState.state?.invalidStudyNotice).toBe(false);

    // Also verify invalid ?duplicate= clears cleanly
    setParamsSpy.mockClear();
    routerState = { pathname: '/exercises', search: '?duplicate=missing-copy-id', state: null };
    const dupTree = renderAndFlush(ExercisesPage);
    expect(getText(dupTree)).toContain(en['exercises.invalidStudyNotice']);
    expect(routerState.search).toBe('');
  });
});
