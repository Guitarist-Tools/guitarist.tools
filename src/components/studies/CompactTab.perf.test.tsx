import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cursor } from '../../audio/studyPlayer';
import { newStudy } from '../../domain/studies';
import { blankTab } from '../../domain/studyTab';
import { createInitialPracticeData } from '../../state/storage';

type EffectEntry = {
  deps?: readonly unknown[];
  fn: () => void | (() => void);
  cleanup?: () => void;
};

const hookRuntime = {
  slots: [] as unknown[],
  index: 0,
  effects: [] as EffectEntry[],
  effectIndex: 0,
  idCounter: 0,
  contextOverrides: new Map<unknown, () => unknown>(),
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetHookRuntime() {
  for (const eff of hookRuntime.effects) eff.cleanup?.();
  hookRuntime.slots = [];
  hookRuntime.index = 0;
  hookRuntime.effects = [];
  hookRuntime.effectIndex = 0;
  hookRuntime.idCounter = 0;
}

function renderComponent<P>(
  Component: (props: P) => ReactNode,
  props: P,
  onAfterTree?: (tree: ReactNode) => void,
): ReactNode {
  hookRuntime.index = 0;
  hookRuntime.effectIndex = 0;
  const tree = Component(props);
  onAfterTree?.(tree);
  for (const eff of hookRuntime.effects) {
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
  const children = el.props?.children;
  if (children !== undefined) collectElements(children as ReactNode, predicate, out);
  return out;
}

function shallowPropsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => Object.is(a[k], b[k]));
}

function assignJsxRef(refVal: unknown, target: unknown): void {
  if (typeof refVal === 'function') {
    (refVal as (n: unknown) => void)(target);
  } else if (refVal && typeof refVal === 'object' && 'current' in refVal) {
    (refVal as { current: unknown }).current = target;
  }
}

const memoWrapped = vi.hoisted(() => new WeakSet<object>());

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const readContext = (ctx: { _currentValue?: unknown }) => {
    const override = hookRuntime.contextOverrides.get(ctx);
    return override ? override() : ctx._currentValue;
  };
  return {
    ...actual,
    memo: <T extends object>(c: T) => {
      memoWrapped.add(c);
      return c;
    },
    useImperativeHandle: <T,>(ref: { current: T } | undefined, init: () => T) => {
      if (ref) ref.current = init();
    },
    useSyncExternalStore: <T,>(_sub: unknown, getSnapshot: () => T) => getSnapshot(),
    useEffectEvent: <T extends (...args: never[]) => unknown>(fn: T) => fn,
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
        const slot = {
          value: typeof init === 'function' ? (init as () => T)() : init,
          setState: (next: T | ((prev: T) => T)) => {
            slot.value = typeof next === 'function' ? (next as (p: T) => T)(slot.value) : next;
          },
        };
        hookRuntime.slots[idx] = slot;
      }
      const slot = hookRuntime.slots[idx] as { value: T; setState: (n: T | ((p: T) => T)) => void };
      return [slot.value, slot.setState] as const;
    },
    useMemo: <T,>(factory: () => T, deps?: readonly unknown[]) => {
      const idx = hookRuntime.index++;
      const prev = hookRuntime.slots[idx] as { value: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        hookRuntime.slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
      const idx = hookRuntime.index++;
      const prev = hookRuntime.slots[idx] as { fn: T; deps?: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        hookRuntime.slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookRuntime.effectIndex++;
      const existing = hookRuntime.effects[idx];
      if (!existing) {
        hookRuntime.effects[idx] = { deps, fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
    useLayoutEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookRuntime.effectIndex++;
      const existing = hookRuntime.effects[idx];
      if (!existing) {
        hookRuntime.effects[idx] = { deps, fn };
      } else if (depsChanged(existing.deps, deps)) {
        existing.cleanup?.();
        existing.cleanup = undefined;
        existing.deps = deps;
        existing.fn = fn;
      }
    },
    useId: () => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = `:ct-${hookRuntime.idCounter++}:`;
      }
      return hookRuntime.slots[idx] as string;
    },
    useContext: readContext,
  };
});

const mockT = (k: string) => k;
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ locale: 'en', t: mockT }),
}));

vi.mock('./compactTabLayout', () => ({
  computeAvailableScoreSpace: () => ({ spacePx: 480, contained: true }),
}));

const playStudyMock = vi.fn();
vi.mock('../../audio/studyPlayer', () => ({
  playStudy: (...args: unknown[]) => playStudyMock(...args),
}));

const mockHarmonicReset = vi.fn();
const mockHarmonicChord = vi.fn();
const mockHarmonicStop = vi.fn();
vi.mock('../../hooks/useHarmonicAnalysis', () => ({
  useHarmonicAnalysis: () => ({
    summary: undefined,
    read: () => undefined,
    reset: mockHarmonicReset,
    chord: mockHarmonicChord,
    stop: mockHarmonicStop,
    error: null,
    isListening: false,
  }),
}));

vi.mock('../../hooks/usePracticeActivityTracker', () => ({
  usePracticeActivityTracker: vi.fn(),
}));

import { CompactTab, CompactTabMeasure } from './CompactTab';
import { StudyPlayer } from './StudyPlayer';
import { Fretboard } from '../fretboard/Fretboard';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { resolveStudy } from '../../domain/studyTimeline';

function buildMultiSystemStudy(barCount = 16) {
  const study = newStudy('guitar', 'perf-study');
  study.views = ['tab', 'fretboard'];
  study.meters = Array.from({ length: barCount }, () => study.meters[0]!);
  study.tab = blankTab(study, 'Perf Study');
  study.tab.bars.forEach((bar) => {
    for (let s = 0; s < 8; s += 1) {
      bar.columns[s * 2]!.notes.push({
        fret: s % 12,
        stringIndex: 0,
        durationSteps: 2,
        midiNote: 64 + (s % 12),
      });
    }
  });
  return study;
}

describe('AUD-053: CompactTab layout reflow elimination & StudyPlayer memoization', () => {
  beforeEach(() => {
    resetHookRuntime();
    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    const baseData = createInitialPracticeData();
    hookRuntime.contextOverrides.set(PracticeContext, () => ({
      data: baseData,
    } as unknown as PracticeContextValue));
  });

  afterEach(() => {
    resetHookRuntime();
    hookRuntime.contextOverrides.clear();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('triggers 0 offsetTop/offsetHeight/offsetLeft layout reads on step ticks within the same system and skips inactive CompactTabMeasure bars', () => {
    expect(memoWrapped.has(CompactTab as unknown as object)).toBe(true);
    expect(memoWrapped.has(CompactTabMeasure as unknown as object)).toBe(true);

    const study = buildMultiSystemStudy(16);
    const tab = study.tab!;

    const layoutReads = { offsetTop: 0, offsetHeight: 0, offsetLeft: 0 };
    const makeSystemEl = (topPx: number, next: unknown = null) => ({
      get offsetTop() {
        layoutReads.offsetTop += 1;
        return topPx;
      },
      get offsetHeight() {
        layoutReads.offsetHeight += 1;
        return 180;
      },
      nextElementSibling: next,
    });
    const sys1 = makeSystemEl(180, null);
    const sys0 = makeSystemEl(0, sys1);

    const fakeSheet = {
      clientWidth: 1000,
      scrollWidth: 1000, // No horizontal overflow
      clientHeight: 400,
      scrollTop: 0,
      scrollLeft: 0,
      dataset: {} as Record<string, string>,
      style: { setProperty: vi.fn() },
    };
    const fakePanel = {
      previousElementSibling: null,
      parentElement: null,
    };
    const makeActiveButton = (sysEl: ReturnType<typeof makeSystemEl>) => ({
      closest: () => sysEl,
      querySelector: () => ({
        get offsetLeft() {
          layoutReads.offsetLeft += 1;
          return 40;
        },
      }),
      get offsetLeft() {
        layoutReads.offsetLeft += 1;
        return 100;
      },
    });

    const wireRefs = (tree: ReactNode, activeSys = sys0) => {
      const panelEl = collectElements(
        tree,
        (el) => el.type === 'div' && typeof el.props.className === 'string' && el.props.className.includes('panel'),
      )[0];
      const sheetEl = collectElements(
        tree,
        (el) => el.type === 'div' && typeof el.props.className === 'string' && el.props.className.includes('sheet'),
      )[0];
      if (panelEl) assignJsxRef(panelEl.props.ref, fakePanel);
      if (sheetEl) assignJsxRef(sheetEl.props.ref, fakeSheet);
      const activeMeasure = collectElements(
        tree,
        (el) => el.type === CompactTabMeasure && el.props.isActive === true,
      )[0];
      if (activeMeasure?.props.activeButtonRef) {
        assignJsxRef(activeMeasure.props.activeButtonRef, makeActiveButton(activeSys));
      }
    };

    // Initial mount + settle width from ResizeObserver/measure
    renderComponent(CompactTab, { tab, bar: 0, step: 0, isPlaying: true }, (tree) => wireRefs(tree));
    const treeStep0 = renderComponent(
      CompactTab,
      { tab, bar: 0, step: 0, isPlaying: true },
      (tree) => wireRefs(tree),
    );
    const measuresStep0 = collectElements(treeStep0, (el) => el.type === CompactTabMeasure);
    expect(measuresStep0.length).toBe(16);

    // Reset layout read counters after initial mount/system packing
    layoutReads.offsetTop = 0;
    layoutReads.offsetHeight = 0;
    layoutReads.offsetLeft = 0;

    // Advance step 1 -> 2 -> 3 within bar 0 (same system, no horizontal overflow)
    for (const nextStep of [1, 2, 3]) {
      const treeNext = renderComponent(
        CompactTab,
        { tab, bar: 0, step: nextStep, isPlaying: true },
        (tree) => wireRefs(tree),
      );
      const measuresNext = collectElements(treeNext, (el) => el.type === CompactTabMeasure);
      // Bar 0 activeStep changed; ALL 15 inactive bars keep strictly shallow-equal props -> 0 re-renders!
      expect(shallowPropsEqual(measuresStep0[0]!.props, measuresNext[0]!.props)).toBe(false);
      for (let i = 1; i < measuresNext.length; i += 1) {
        expect(shallowPropsEqual(measuresStep0[i]!.props, measuresNext[i]!.props)).toBe(true);
      }
    }

    // Zero layout reads during step ticks inside the same system!
    expect(layoutReads).toEqual({ offsetTop: 0, offsetHeight: 0, offsetLeft: 0 });

    // Jumping to a later system (bar 12) DOES run vertical scroll measurement once
    renderComponent(CompactTab, { tab, bar: 12, step: 0, isPlaying: true }, (tree) => wireRefs(tree, sys1));
    expect(layoutReads.offsetTop).toBeGreaterThan(0);
    expect(layoutReads.offsetHeight).toBeGreaterThan(0);
    // Still 0 horizontal offsetLeft reads because !overflows!
    expect(layoutReads.offsetLeft).toBe(0);
  });

  it('StudyPlayer keeps static toolbar subtree and Fretboard props referentially stable across high-frequency cursor ticks', () => {
    const study = buildMultiSystemStudy(4);
    const timeline = resolveStudy(study, 0, undefined);

    let onFrame!: (frame: Cursor) => void;
    playStudyMock.mockImplementation((_s: unknown, _b: unknown, _d: unknown, cb: (f: Cursor) => void) => {
      onFrame = cb;
      return { stop: vi.fn(), pause: vi.fn(), resume: vi.fn(), setMix: vi.fn() };
    });

    const RenderWrapper = () => StudyPlayer({ study });
    // StudyPlayer returns <StudyTransport .../>; render StudyTransport directly via its element type
    const transportEl = RenderWrapper() as ReactElement<Record<string, unknown>>;
    const StudyTransport = transportEl.type as (props: Record<string, unknown>) => ReactNode;

    const treeIdle = renderComponent(StudyTransport, transportEl.props);
    const toolbarIdle = collectElements(
      treeIdle,
      (el) => typeof el.props.onPlayPause === 'function',
    )[0]!;
    (toolbarIdle.props.onPlayPause as () => void)();

    // Tick 1: bar 0, step 0, beat 0, notes = []
    onFrame({
      bar: 0,
      step: 0,
      pulse: -1,
      chord: 0,
      beat: 0,
      pass: 0,
      timeline,
      notes: [],
    });
    const treeTick1 = renderComponent(StudyTransport, transportEl.props);
    const toolbarTick1 = collectElements(treeTick1, (el) => el.props['data-study-toolbar'] === 'true')[0]!;
    const fretboardTick1 = collectElements(treeTick1, (el) => el.type === Fretboard)[0]!;

    // Tick 2: bar 0, step 1, beat 1, notes = [] (metronome/step tick with no new MIDI notes)
    onFrame({
      bar: 0,
      step: 1,
      pulse: -1,
      chord: 0,
      beat: 1,
      pass: 0,
      timeline,
      notes: [],
    });
    const treeTick2 = renderComponent(StudyTransport, transportEl.props);
    const toolbarTick2 = collectElements(treeTick2, (el) => el.props['data-study-toolbar'] === 'true')[0]!;
    const fretboardTick2 = collectElements(treeTick2, (el) => el.type === Fretboard)[0]!;

    // Static toolbar element identity is strictly preserved via useMemo -> React bails out of reconciling it!
    expect(Object.is(toolbarTick1, toolbarTick2)).toBe(true);
    // Fretboard receives strictly identical props when MIDI notes/chord are unchanged -> 0 re-renders!
    expect(shallowPropsEqual(fretboardTick1.props, fretboardTick2.props)).toBe(true);
  });
});
