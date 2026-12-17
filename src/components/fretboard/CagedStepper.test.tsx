import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LivePitchReadout } from '../../state/useLivePitch';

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
  lastFretboardProps: null as Record<string, unknown> | null,
};

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return next.some((v, i) => !Object.is(v, prev[i]));
}

function resetRuntime() {
  for (const eff of runtime.effects) eff.cleanup?.();
  runtime.slots = [];
  runtime.index = 0;
  runtime.effects = [];
  runtime.effectIndex = 0;
  runtime.lastFretboardProps = null;
}

function renderAndFlush(elementFn: () => ReactNode): ReactNode {
  runtime.index = 0;
  runtime.effectIndex = 0;
  const tree = elementFn();
  for (const eff of runtime.effects) {
    if (eff.cleanup === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return tree;
}

function findFretboardProps(node: ReactNode): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findFretboardProps(child);
      if (found) return found;
    }
    return null;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (el.props && 'livePosition' in el.props && 'getNote' in el.props) {
    return el.props;
  }
  if (el.props?.children !== undefined) {
    return findFretboardProps(el.props.children as ReactNode);
  }
  return null;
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

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useContext: () => undefined,
    useId: () => 'test-id',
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
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        runtime.slots[idx] = resolved;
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
    useLayoutEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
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
  };
});

let currentReadout: LivePitchReadout = {
  midiNote: null,
  noteName: null,
  frequency: 0,
  cents: 0,
  inputLevel: 0,
};
const listeners = new Set<(readout: LivePitchReadout) => void>();

vi.mock('../../state/useLivePitch', () => ({
  primeLivePitchAudioContext: vi.fn(),
  useLivePitch: (enabled: boolean) => ({
    isConnecting: false,
    isListening: enabled,
    midiNote: null,
    noteName: null,
    frequency: 0,
    cents: 0,
    inputLevel: 0,
    driverLabel: null,
    inputLatencyMs: 0,
    error: null,
    devices: [],
    selectedDeviceId: 'default',
    channelMode: 'auto',
    channelOptions: [],
    canMonitor: false,
    monitorEnabled: false,
    monitorGain: 1,
    selectDevice: vi.fn(),
    setChannelMode: vi.fn(),
    setMonitorEnabled: vi.fn(),
    setMonitorGain: vi.fn(),
    retry: vi.fn(),
    getReadout: () => currentReadout,
    subscribeReadout: (fn: (readout: LivePitchReadout) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  }),
}));

import { CagedStepper } from './CagedStepper';
import type { CagedConfig } from '../../domain/types';
import { createInitialPracticeData } from '../../state/storage';
import { PracticeContext, type PracticeContextValue } from '../../state/practiceContext';
import { en } from '../../i18n/locales/en';
import * as useI18nMod from '../../i18n/useI18n';
import * as usePracticeMod from '../../state/store';
import * as usePhoneMod from '../../hooks/useIsPhone';

describe('CagedStepper live MIDI & Scale Heatmap live halo', () => {
  const globalRecord = globalThis as Record<string, unknown>;
  const origWindow = globalRecord.window;

  beforeEach(() => {
    globalRecord.window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    resetRuntime();
    listeners.clear();
    currentReadout = { midiNote: null, noteName: null, frequency: 0, cents: 0, inputLevel: 0 };
    vi.spyOn(usePhoneMod, 'useIsPhone').mockReturnValue(false);
    vi.spyOn(useI18nMod, 'useI18n').mockReturnValue({
      locale: 'en',
      isLoadingLocale: false,
      setLocale: vi.fn(),
      t: (key) => en[key] ?? key,
    });
    const practiceValue = {
      data: createInitialPracticeData(),
      updateExercisePrefs: vi.fn(),
    } as unknown as PracticeContextValue;
    vi.spyOn(usePracticeMod, 'usePractice').mockReturnValue(practiceValue);
    vi.spyOn(usePracticeMod, 'usePracticeActions').mockReturnValue({
      upsertPracticeActivity: vi.fn(),
    } as unknown as ReturnType<typeof usePracticeMod.usePracticeActions>);
    expect(PracticeContext).toBeTruthy();
  });

  afterEach(() => {
    resetRuntime();
    if (origWindow === undefined) delete globalRecord.window;
    else globalRecord.window = origWindow;
  });

  const baseConfig: CagedConfig = {
    keyIndex: 0, // C
    scaleType: 'major',
    shapes: ['C', 'A', 'G', 'E', 'D'],
    showPentatonic: false,
    showChord: false,
    showBluesNote: false,
  };

  it('keeps livePosition active in heatmap mode while keeping wrongMidiNote scoped to shapes mode', () => {
    // C3 (MIDI 48) is an in-scale C note, whereas F#3 (MIDI 54) is outside C major scale.
    currentReadout = { midiNote: 54, noteName: 'F#3', frequency: 185, cents: 0, inputLevel: 0.4 };
    const renderHeatmap = () =>
      renderAndFlush(() =>
        CagedStepper({
          config: baseConfig,
          autoListen: true,
          initialDrillMode: 'heatmap',
        }),
      );

    renderHeatmap();
    const tree = renderHeatmap();
    const fretboardProps = findFretboardProps(tree);
    expect(fretboardProps).not.toBeNull();
    expect(fretboardProps!.livePosition).not.toBeNull();
    // In-scale C major note (G2 at stringIndex=5, fret=3) resolves cleanly while out-of-scale wrongMidiNote stays null.
    expect((fretboardProps!.getNote as (s: number, f: number) => unknown)(5, 3)).toBeTruthy();
    const wrongOverlay = fretboardProps!.heatmapOverlay as
      | { readonly wrongMidiNote?: number | null }
      | undefined;
    expect(wrongOverlay?.wrongMidiNote ?? null).toBeNull();
  });

  it('resets live MIDI state to null when listening is stopped and syncs getReadout on re-listen', () => {
    currentReadout = { midiNote: 48, noteName: 'C3', frequency: 130.8, cents: 0, inputLevel: 0.5 };
    const render = () =>
      renderAndFlush(() =>
        CagedStepper({
          config: baseConfig,
          autoListen: true,
          initialDrillMode: 'heatmap',
        }),
      );

    render();
    let tree = render();
    expect(findFretboardProps(tree)!.livePosition).not.toBeNull();

    // Stop listening by clicking the listen toggle button (icon="mic").
    const stopBtn = collectElements(
      tree,
      (el) => typeof el.props?.onClick === 'function' && el.props?.icon === 'mic',
    )[0];
    expect(stopBtn).toBeDefined();
    (stopBtn!.props.onClick as () => void)();

    // Effect cleanup + disabled effect sets liveMidiNote back to null cleanly.
    render();
    tree = render();
    expect(findFretboardProps(tree)!.livePosition).toBeNull();

    // Change live note while stopped, then start listening again (icon="mic_off"): must sync new getReadout().
    currentReadout = { midiNote: 55, noteName: 'G3', frequency: 196, cents: 0, inputLevel: 0.6 };
    const startBtn = collectElements(
      tree,
      (el) => typeof el.props?.onClick === 'function' && el.props?.icon === 'mic_off',
    )[0];
    expect(startBtn).toBeDefined();
    (startBtn!.props.onClick as () => void)();
    render();
    tree = render();
    expect(findFretboardProps(tree)!.livePosition).not.toBeNull();
  });
});
