import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeItemSummary } from '../domain/statisticsAnalytics';
import { createInitialPracticeData } from '../state/storage';

type EffectEntry = { deps?: readonly unknown[]; fn: () => void | (() => void); cleanup?: () => void };
type ElementLike = {
  type: unknown;
  props: { children?: unknown; ref?: ((node: unknown) => void) | { current: unknown }; [key: string]: unknown };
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
  }
  return out;
}

function renderComponent<P>(
  Component: (props: P) => ReactNode,
  props: P,
  assignRef?: (el: ElementLike) => unknown,
): ReactNode {
  rt.index = 0;
  rt.effectIndex = 0;
  const tree = Component(props);
  if (assignRef) {
    for (const el of collectElements(tree)) {
      const refProp = el.props.ref;
      if (!refProp) continue;
      const mockNode = assignRef(el);
      if (mockNode === undefined) continue;
      if (typeof refProp === 'function') refProp(mockNode);
      else if (typeof refProp === 'object' && 'current' in refProp) refProp.current = mockNode;
    }
  }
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

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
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
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = rt.index++;
      const prev = rt.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        rt.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = rt.effectIndex++;
      const existing = rt.effects[idx];
      if (!existing) rt.effects[idx] = { deps, fn };
      else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
    useId: () => `:f3-${rt.idCounter++}:`,
    useContext: () => undefined,
    useSyncExternalStore: <T,>(_sub: unknown, getSnap: () => T) => getSnap(),
  };
});

const mockNavigate = vi.fn();
let mockLocation: { pathname: string; search: string; hash?: string } = { pathname: '/settings', search: '', hash: '' };
let mockPracticeData = createInitialPracticeData();

vi.mock('react-router-dom', () => ({
  Link: (props: Record<string, unknown>) => ({ type: 'a', props }),
  NavLink: (props: Record<string, unknown>) => ({ type: 'a', props }),
  useLocation: () => mockLocation,
  useNavigate: () => mockNavigate,
  useParams: () => ({ workoutId: 'daily' }),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));
vi.mock('../i18n/useI18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('../i18n/useI18n')>(),
  useI18n: () => ({ locale: 'en-US', t: (key: string) => key }),
}));
vi.mock('../state/store', () => ({
  usePractice: () => ({
    data: mockPracticeData,
    desktopReady: true,
    webAutosavePaused: false,
    setGlobalRigEnabled: vi.fn(),
    setActiveTodayWorkout: vi.fn(),
    upsertPracticeActivity: vi.fn(),
    deletePracticeActivity: vi.fn(),
    recordSession: vi.fn(),
    setPracticeProfile: vi.fn(),
  }),
}));
vi.mock('../state/navigationGuard', () => ({
  useNavigationGuard: () => ({ hasDirtyGuard: false, guardAction: (fn: () => void) => fn(), setGuard: vi.fn() }),
}));
vi.mock('../state/useAppUpdates', () => ({ useAppUpdateScheduler: vi.fn() }));
vi.mock('../state/useWorkspaceMode', () => ({
  useWorkspaceMode: () => ({ profile: { id: 'classic', hiddenPedagogyTags: [] }, instrument: { id: 'guitar' } }),
}));
vi.mock('../state/useWakeLock', () => ({ useWakeLock: () => ({ isSupported: false, isActive: false, toggle: vi.fn(), release: vi.fn() }) }));
vi.mock('../hooks/useIsPhone', () => ({ useIsPhone: () => false }));
vi.mock('../components/layout/shortcutHelpContext', () => ({
  useOpenShortcutHelp: () => vi.fn(),
  useHasShortcutScope: () => () => false,
}));

import { AppShell } from './layout/AppShell';
import { PracticeItemDrilldown } from './statistics/PracticeItemDrilldown';
import SessionPage from '../pages/SessionPage';
import StatisticsPage from '../pages/StatisticsPage';

const MOCK_LABELS = new Proxy(
  { trendMetrics: new Proxy({}, { get: (_t, p) => String(p) }), speedAccuracyLabels: new Proxy({}, { get: (_t, p) => String(p) }) },
  { get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : String(prop)) },
) as unknown as Parameters<typeof PracticeItemDrilldown>[0]['labels'];

const MOCK_SUMMARY: PracticeItemSummary = {
  itemId: 'exercise:gallop-sync', source: 'exercise', category: 'rhythm', title: 'Gallop Sync',
  totalDurationSec: 300, avgDurationSec: 300, runCount: 1, totalCycles: 4, totalHits: 10, totalAttempts: 11,
  bestBpm: 120, latestBpm: 120, targetBpm: 140, maxSpeedPct: null, latestSpeedPct: null,
  avgAccuracyPct: 92, bestAccuracyPct: 92, latestAccuracyPct: 92, bestStreak: 16,
  avgTimingOffsetMs: null, avgTimingStdDevMs: null, avgTightHitPct: null, avgPitchErrorCents: null,
  avgSignedPitchErrorCents: null, avgLegatoPurityPct: null, peakNotesPerSec: null, bestCoveragePct: null,
  lastPracticedIso: '2026-12-10T10:00:00Z', entries: [],
};

describe('Batch 3 Route Skip-Link & Page Focus Management (AUD-014, AUD-015)', () => {
  beforeEach(() => {
    resetRuntime();
    mockNavigate.mockReset();
    mockLocation = { pathname: '/settings', search: '' };
    mockPracticeData = createInitialPracticeData();

    vi.stubGlobal('HTMLElement', class MockHTMLElement {
      isConnected = true;
      focus = vi.fn();
      blur = vi.fn();
    });
    vi.stubGlobal('window', {
      location: { protocol: 'http:', hostname: 'localhost', hash: '#/settings' },
      localStorage: { getItem: () => null, setItem: vi.fn() },
      matchMedia: () => ({ matches: false }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      history: { state: null },
    });
    vi.stubGlobal('document', {
      title: '', activeElement: null, body: {},
      getElementById: vi.fn(() => null),
      querySelector: vi.fn(() => null),
      querySelectorAll: vi.fn(() => []),
    });
  });

  afterEach(() => {
    unmountCurrentComponent();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('AUD-014: AppShell skip-link prevents HashRouter hash change on /settings and focuses #main-content', () => {
    const focusSpy = vi.fn();
    const scrollSpy = vi.fn();
    vi.mocked(document.getElementById).mockImplementation((id) =>
      id === 'main-content' ? ({ focus: focusSpy, scrollIntoView: scrollSpy } as unknown as HTMLElement) : null,
    );

    const tree = renderComponent(AppShell, { children: null });
    const skipLink = collectElements(tree).find((el) => el.type === 'a' && el.props.className === 'skip-link');
    const preventDefault = vi.fn();
    (skipLink!.props.onClick as (ev: { preventDefault: () => void }) => void)({ preventDefault });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockLocation.pathname).toBe('/settings');
  });

  it('AUD-010: AppShell resets window scroll on pathname changes while preserving same-route search updates and fragment targets', () => {
    const windowScrollSpy = vi.fn();
    (window as unknown as { scrollTo: typeof windowScrollSpy }).scrollTo = windowScrollSpy;

    renderComponent(AppShell, { children: null });
    expect(windowScrollSpy).not.toHaveBeenCalled();

    // Same pathname with search param update preserves scroll
    mockLocation = { pathname: '/settings', search: '?section=audio', hash: '' };
    renderComponent(AppShell, { children: null });
    expect(windowScrollSpy).not.toHaveBeenCalled();

    // Pathname change resets scroll to top immediately
    mockLocation = { pathname: '/statistics', search: '', hash: '' };
    renderComponent(AppShell, { children: null });
    expect(windowScrollSpy).toHaveBeenCalledTimes(1);
    expect(windowScrollSpy).toHaveBeenLastCalledWith({ top: 0, left: 0, behavior: 'instant' });

    // Pathname change targeting an existing fragment ID preserves browser fragment scroll
    vi.mocked(document.getElementById).mockImplementation((id) =>
      id === 'target-heading' ? ({} as HTMLElement) : null,
    );
    mockLocation = { pathname: '/exercises', search: '', hash: '#target-heading' };
    renderComponent(AppShell, { children: null });
    expect(windowScrollSpy).toHaveBeenCalledTimes(1);
  });

  it('AUD-011: AppShell MobileActionSheet marks AI Jam with Desktop badge in web mode', () => {
    mockPracticeData = { ...createInitialPracticeData(), experimentalAiJam: true };
    const tree = renderComponent(AppShell, { children: null });
    const sheet = collectElements(tree).find(
      (el) => Array.isArray(el.props.actions) && el.props.title === 'nav.group.studio',
    );
    expect(sheet).toBeDefined();
    const actions = sheet!.props.actions as ReadonlyArray<{ id: string; badge?: string }>;
    const aiJamAction = actions.find((a) => a.id === '/jam');
    const songsAction = actions.find((a) => a.id === '/track-extraction');
    expect(aiJamAction?.badge).toBe('common.desktop');
    expect(songsAction?.badge).toBe('common.desktop');
  });

  it('AUD-015: PracticeItemDrilldown focuses its <h2> heading on mount', () => {
    const focusSpy = vi.fn();
    const tree = renderComponent(
      PracticeItemDrilldown,
      { summary: MOCK_SUMMARY, locale: 'en-US', sourceLabel: 'Exercise', categoryLabel: 'Rhythm', labels: MOCK_LABELS, onBack: vi.fn() },
      (el) => (el.type === 'h2' ? { focus: focusSpy } : undefined),
    );
    const h2 = collectElements(tree).find((el) => el.type === 'h2');
    expect(h2?.props.tabIndex).toBe(-1);
    expect(focusSpy).toHaveBeenCalledOnce();
  });

  it('AUD-015: StatisticsPage restores focus only when lost on drilldown exit and focuses target panel on tab jumps', () => {
    mockPracticeData = {
      ...createInitialPracticeData(),
      practiceActivities: [{
        id: 'act-1', source: 'exercise', category: 'rhythm', itemId: 'exercise:gallop-sync',
        title: 'Gallop Sync', startedAtIso: '2026-12-13T10:00:00Z', endedAtIso: '2026-12-13T10:05:00Z',
        durationSec: 300, instrument: 'guitar', metrics: { bpm: 120, accuracyPct: 91 },
      }],
    };

    const overviewTabFocus = vi.fn();
    const logHeading = { tabIndex: 0, hasAttribute: () => false, focus: vi.fn() };
    const exercisesHeading = { tabIndex: 0, hasAttribute: () => false, focus: vi.fn() };
    const mockPageNode = {
      querySelector: vi.fn((sel: string) => {
        if (sel.includes('stats-tab-log')) return { querySelector: () => logHeading, hasAttribute: () => true, focus: vi.fn() };
        if (sel.includes('stats-tab-exercises')) return { querySelector: () => exercisesHeading, hasAttribute: () => true, focus: vi.fn() };
        return null;
      }),
    };

    const renderStats = () => {
      const wrapper = StatisticsPage() as ElementLike;
      return renderComponent(wrapper.type as () => ReactNode, undefined as never, (el) => {
        if (el.type === 'div' && el.props.ref) return mockPageNode;
        if (el.type === 'button' && el.props.id === 'stats-tab-overview') return { focus: overviewTabFocus };
        return undefined;
      });
    };
    const setActive = (val: unknown) => Object.defineProperty(document, 'activeElement', { value: val, configurable: true });

    // 1. Connected opener restored when Back unmounts and focus drops to document.body
    const connectedOpener = new HTMLElement();
    setActive(connectedOpener);
    (collectElements(renderStats()).find((el) => typeof el.props.onRowClick === 'function')!.props.onRowClick as (r: { itemId: string }) => void)({ itemId: 'exercise:gallop-sync' });
    setActive(document.body);
    (collectElements(renderStats()).find((el) => typeof el.props.onBack === 'function')!.props.onBack as () => void)();
    renderStats();
    expect(connectedOpener.focus).toHaveBeenCalledOnce();

    // 2. Disconnected opener falls back to active tab button when focus drops to body
    const disconnectedOpener = new HTMLElement();
    (disconnectedOpener as unknown as { isConnected: boolean }).isConnected = false;
    setActive(disconnectedOpener);
    (collectElements(renderStats()).find((el) => typeof el.props.onRowClick === 'function')!.props.onRowClick as (r: { itemId: string }) => void)({ itemId: 'exercise:gallop-sync' });
    setActive(document.body);
    (collectElements(renderStats()).find((el) => typeof el.props.onBack === 'function')!.props.onBack as () => void)();
    renderStats();
    expect(overviewTabFocus).toHaveBeenCalledOnce();

    // 3. Exiting drilldown while focus is on a connected external control does NOT steal focus
    const externalFilter = new HTMLElement();
    setActive(connectedOpener);
    (collectElements(renderStats()).find((el) => typeof el.props.onRowClick === 'function')!.props.onRowClick as (r: { itemId: string }) => void)({ itemId: 'exercise:gallop-sync' });
    setActive(externalFilter);
    (collectElements(renderStats()).find((el) => typeof el.props.onBack === 'function')!.props.onBack as () => void)();
    renderStats();
    expect(connectedOpener.focus).toHaveBeenCalledOnce();
    expect(overviewTabFocus).toHaveBeenCalledOnce();

    // 4. handleInspectDay and handleSelectCategory move focus to destination panel headings
    (collectElements(renderStats()).find((el) => typeof el.props.onInspectDay === 'function')!.props.onInspectDay as (c: { dateKey: string }) => void)({ dateKey: '2026-12-13' });
    renderStats();
    expect(logHeading.tabIndex).toBe(-1);
    expect(logHeading.focus).toHaveBeenCalledOnce();

    (collectElements(renderStats()).find((el) => el.props.id === 'stats-tab-overview')!.props.onClick as () => void)();
    (collectElements(renderStats()).find((el) => typeof el.props.onSelectCategory === 'function')!.props.onSelectCategory as (c: string) => void)('rhythm');
    renderStats();
    expect(exercisesHeading.tabIndex).toBe(-1);
    expect(exercisesHeading.focus).toHaveBeenCalledOnce();
  });

  it('AUD-015: SessionPage focuses the completion <h1> when a workout finishes', () => {
    mockPracticeData = {
      ...createInitialPracticeData(),
      activeTodayWorkoutId: 'w-single',
      customWorkouts: [{
        id: 'w-single', name: 'Quick Warmup', description: 'One block', updatedAt: '2026-12-13T00:00:00Z',
        blocks: [{
          id: 'b-1', exerciseId: 'ex-1', title: 'Spider Walk', subtitle: '', category: 'rhythm',
          mode: 'timer', durationMin: 2, defaultBpm: 90, graduationBpm: 120, subdivision: 1, beatsPerBar: 4, cues: [],
        }],
      }],
    };

    const pageEl = SessionPage() as ElementLike;
    resetRuntime();
    const selectionEl = renderComponent(pageEl.type as (p: Record<string, unknown>) => ReactNode, pageEl.props) as ElementLike;
    const SessionRunner = selectionEl.type as (p: Record<string, unknown>) => ReactNode;

    resetRuntime();
    const summaryHeadingFocus = vi.fn();
    (collectElements(renderComponent(SessionRunner, selectionEl.props)).find((el) => typeof el.props.onComplete === 'function')!.props.onComplete as () => void)();
    const finishedTree = renderComponent(SessionRunner, selectionEl.props, (el) =>
      el.type === 'h1' ? { focus: summaryHeadingFocus } : undefined,
    );

    const h1 = collectElements(finishedTree).find((el) => el.type === 'h1');
    expect(h1?.props.tabIndex).toBe(-1);
    expect(summaryHeadingFocus).toHaveBeenCalledOnce();
  });
});
