import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SequenceChord } from '../domain/chordSequence';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';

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
    useId: () => `:w3-${rt.idCounter++}:`,
    useContext: () => undefined,
    useSyncExternalStore: <T,>(_sub: unknown, getSnap: () => T) => getSnap(),
  };
});

vi.mock('../i18n/useI18n', async () => {
  const { translateFromDict } = await import('../i18n/loader');
  const { en } = await import('../i18n/locales/en');
  return {
    useI18n: () => ({
      locale: 'en-US',
      t: (key: keyof typeof en, vars?: Record<string, string | number>) =>
        translateFromDict(en, key, vars),
    }),
  };
});
vi.mock('../state/useTheme', () => ({
  useTheme: () => ({ resolvedScheme: 'dark', preference: 'dark', accent: 'amber' }),
}));
vi.mock('../hooks/useRadioGroupKeyboard', () => ({
  useRadioGroupKeyboard: () => ({
    onKeyDown: vi.fn(),
    getTabIndex: (_selected: boolean, idx: number) => (idx === 0 ? 0 : -1),
  }),
}));

import { ChordSequenceStep } from './chords/ChordSequenceStep';
import { LatencyTestBench } from './rhythm/LatencyTestBench';
import { QrPairScannerSheet } from './settings/QrPairScannerSheet';
import { TabCommandPalette } from './tabBuilder/TabCommandPalette';
import { TrackLoopTimeline } from './tracks/TrackLoopTimeline';
import { MobileActionSheet } from './ui/MobileActionSheet';

describe('Batch 3 Widget rAF, Disclosure, Live Regions & Scrubber ARIA (AUD-018, AUD-019)', () => {
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let cancelRafSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetRuntime();
    rafCallbacks = new Map();
    nextRafId = 1;
    cancelRafSpy = vi.fn((id: number) => {
      rafCallbacks.delete(id);
    });

    vi.stubGlobal('HTMLElement', class MockHTMLElement {
      isConnected = true;
      focus = vi.fn();
      blur = vi.fn();
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafCallbacks.set(id, cb);
        return id;
      }),
      cancelAnimationFrame: cancelRafSpy,
    });
    vi.stubGlobal('document', {
      activeElement: null,
      body: {},
      querySelector: vi.fn(() => null),
      querySelectorAll: vi.fn(() => []),
    });
  });

  afterEach(() => {
    unmountCurrentComponent();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('AUD-018: TabCommandPalette scrolls active option into view on ArrowDown and cancels open rAF on unmount', () => {
    const scrollSpies = new Map<string, ReturnType<typeof vi.fn>>();
    const commands = [
      { id: 'c1', category: 'Edit', label: 'First Command', run: vi.fn() },
      { id: 'c2', category: 'Edit', label: 'Second Command', run: vi.fn() },
      { id: 'c3', category: 'Edit', label: 'Third Command', run: vi.fn() },
    ];
    const assignPaletteRefs = (el: ElementLike) => {
      if (el.type === 'button' && el.props.role === 'option' && typeof el.props.id === 'string') {
        const cmdId = el.props.id.split('-opt-')[1]!;
        let spy = scrollSpies.get(cmdId);
        if (!spy) {
          spy = vi.fn();
          scrollSpies.set(cmdId, spy);
        }
        return { scrollIntoView: spy };
      }
      return undefined;
    };

    const tree1 = renderComponent(
      TabCommandPalette,
      { open: true, commands, onClose: vi.fn() },
      assignPaletteRefs,
    );
    expect(rafCallbacks.size).toBe(1);

    const input = collectElements(tree1).find((el) => el.type === 'input');
    (input!.props.onKeyDown as (ev: { key: string; preventDefault: () => void }) => void)({
      key: 'ArrowDown',
      preventDefault: vi.fn(),
    });

    renderComponent(TabCommandPalette, { open: true, commands, onClose: vi.fn() }, assignPaletteRefs);
    expect(scrollSpies.get('c2')).toHaveBeenCalledWith({ block: 'nearest' });

    unmountCurrentComponent();
    expect(cancelRafSpy).toHaveBeenCalled();
    expect(rafCallbacks.size).toBe(0);
  });

  it('AUD-018: MobileActionSheet cancels pending close rAF on reopen and unmount', () => {
    const dialogMock = {
      open: false,
      showModal: vi.fn(() => { dialogMock.open = true; }),
      close: vi.fn(() => { dialogMock.open = false; }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const assignDialogRef = (el: ElementLike) => (el.type === 'dialog' ? dialogMock : undefined);

    renderComponent(MobileActionSheet, { open: true, onClose: vi.fn(), title: 'Studio' }, assignDialogRef);
    renderComponent(MobileActionSheet, { open: false, onClose: vi.fn(), title: 'Studio' }, assignDialogRef);
    expect(rafCallbacks.size).toBe(1);

    // Reopen cancels pending close rAF
    renderComponent(MobileActionSheet, { open: true, onClose: vi.fn(), title: 'Studio' }, assignDialogRef);
    expect(cancelRafSpy).toHaveBeenCalled();
    expect(rafCallbacks.size).toBe(0);

    // Close then unmount cancels pending close rAF
    renderComponent(MobileActionSheet, { open: false, onClose: vi.fn(), title: 'Studio' }, assignDialogRef);
    expect(rafCallbacks.size).toBe(1);
    unmountCurrentComponent();
    expect(rafCallbacks.size).toBe(0);
  });

  it('AUD-019: ChordSequenceStep toggles aria-expanded on beforetoggle open/closed', () => {
    const chord: SequenceChord = {
      id: 'ch-1',
      spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any' },
      frets: [0, 0, 0, 2, 3, null],
      overlay: null,
    };
    const props = {
      chord,
      tuning: DEFAULT_GUITAR_TUNING_CONFIG,
      accidentalStyle: 'auto' as const,
      leftHanded: false,
      index: 0,
      active: true,
      onSelect: vi.fn(),
      getAlternatives: () => [],
      onChooseShape: vi.fn(),
      onFindShape: vi.fn(),
    };
    const tree1 = renderComponent(ChordSequenceStep, props);
    const popoverEl = collectElements(tree1).find((el) => el.props.popover === 'auto');
    expect(popoverEl?.props.role).toBeUndefined();
    expect(popoverEl?.props['aria-label']).toBeUndefined();
    (popoverEl!.props.onBeforeToggle as (ev: { newState: string }) => void)({ newState: 'open' });

    const tree2 = renderComponent(ChordSequenceStep, props);
    const triggerBtn = collectElements(tree2).find(
      (el) => el.type === 'button' && el.props['aria-haspopup'] === 'dialog',
    );
    const openPopover = collectElements(tree2).find((el) => el.props.popover === 'auto');
    expect(triggerBtn?.props['aria-expanded']).toBe(true);
    expect(openPopover?.props.role).toBe('dialog');
    expect(openPopover?.props['aria-label']).toBeTruthy();

    (popoverEl!.props.onBeforeToggle as (ev: { newState: string }) => void)({ newState: 'closed' });
    const tree3 = renderComponent(ChordSequenceStep, props);
    const triggerClosed = collectElements(tree3).find(
      (el) => el.type === 'button' && el.props['aria-haspopup'] === 'dialog',
    );
    const closedPopover = collectElements(tree3).find((el) => el.props.popover === 'auto');
    expect(triggerClosed?.props['aria-expanded']).toBe(false);
    expect(closedPopover?.props.role).toBeUndefined();
  });

  it('AUD-019: QrPairScannerSheet elevates camera failure to alert and LatencyTestBench marks loopbackError as alert', async () => {
    vi.stubGlobal('navigator', { mediaDevices: undefined });
    renderComponent(QrPairScannerSheet, { open: true, onScanned: vi.fn(), onClose: vi.fn() });
    await Promise.resolve();
    const qrTree = renderComponent(QrPairScannerSheet, { open: true, onScanned: vi.fn(), onClose: vi.fn() });
    const hintP = collectElements(qrTree).find((el) => el.type === 'p');
    expect(hintP?.props.role).toBe('alert');
    expect(hintP?.props['aria-live']).toBe('assertive');
    unmountCurrentComponent();

    const benchProps = {
      hal: null,
      bufferFrames: 64,
      fineTrimMs: 0,
      isEngineRunning: true,
      isClickVerifying: true,
      clickSamplesMs: [],
      onChangeBufferFrames: vi.fn(),
      onChangeFineTrimMs: vi.fn(),
      onRunLoopback: vi.fn().mockRejectedValue(new Error('No loopback impulse')),
      onToggleClickVerify: vi.fn(),
    };
    const benchTree1 = renderComponent(LatencyTestBench, benchProps);
    const runBtn = collectElements(benchTree1).find((el) => el.props.icon === 'radar');
    await (runBtn!.props.onClick as () => Promise<void>)();
    const benchTree2 = renderComponent(LatencyTestBench, benchProps);
    const alertDiv = collectElements(benchTree2).find((el) => el.props.role === 'alert');
    expect(alertDiv?.props.children).toBe('No loopback impulse');
  });

  it('AUD-019: TrackLoopTimeline updates scrubber aria-valuetext alongside .value on live time ticks', () => {
    let emittedListener: ((timeSec: number) => void) | null = null;
    const setAttributeSpy = vi.fn();
    const scrubberMock = { value: '0', setAttribute: setAttributeSpy };
    const timecodeMock = { textContent: '' };

    renderComponent(
      TrackLoopTimeline,
      {
        currentTime: 0,
        duration: 185,
        getCurrentTime: () => 0,
        subscribeTime: (listener) => {
          emittedListener = listener;
          return () => undefined;
        },
        disabled: false,
        countInState: null,
        masterPeaks: undefined,
        loopEnabled: false,
        loopRange: null,
        snapToBars: false,
        effectiveBeats: [],
        zoom: 1,
        viewWindow: { startRatio: 0, endRatio: 1, spanRatio: 1 },
        followPlayhead: false,
        scrollViewportRef: { current: null },
        onZoomChange: vi.fn(),
        onStepZoom: vi.fn(),
        onZoomToLoop: vi.fn(),
        onToggleFollowPlayhead: vi.fn(),
        onJumpToRatio: vi.fn(),
        onViewportScroll: vi.fn(),
        onViewportResize: vi.fn(),
        onSeek: vi.fn(),
        onDraftLoopChange: vi.fn(),
        onCommitLoopRange: vi.fn(),
      },
      (el) => {
        if (el.type === 'input' && el.props.type === 'range') return scrubberMock;
        if (el.type === 'span' && el.props.ref && !el.props.className) return timecodeMock;
        return undefined;
      },
    );

    expect(emittedListener).not.toBeNull();
    emittedListener!(65.4);
    expect(scrubberMock.value).toBe('65');
    expect(setAttributeSpy).toHaveBeenCalledWith('aria-valuetext', '1:05 of 3:05');
  });
});
