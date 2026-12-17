import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  setStateCalls: 0,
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
  runtime.setStateCalls = 0;
}

function renderAndFlush(renderFn: () => ReactNode): ReactNode {
  runtime.index = 0;
  runtime.effectIndex = 0;
  const out = renderFn();
  for (const eff of runtime.effects) {
    if (eff.cleanup === undefined) {
      const cleanup = eff.fn();
      eff.cleanup = typeof cleanup === 'function' ? cleanup : () => undefined;
    }
  }
  return out;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useState: <T,>(init: T | (() => T)) => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) {
        runtime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = runtime.slots[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, resolved)) {
          runtime.slots[idx] = resolved;
          runtime.setStateCalls += 1;
        }
      };
      return [runtime.slots[idx] as T, setState] as const;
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
  };
});

import { LivePitchReadoutLeaf } from './LivePitchReadout';

describe('LivePitchReadoutLeaf', () => {
  beforeEach(() => {
    resetRuntime();
  });

  it('syncs from getReadout on prop change and updates when rounded cents changes', () => {
    let listener: ((r: LivePitchReadout) => void) | null = null;
    const readoutA: LivePitchReadout = {
      midiNote: 64,
      noteName: 'E4',
      frequency: 329.6,
      cents: 1.2,
      inputLevel: 0.3,
    };
    const readoutB: LivePitchReadout = {
      midiNote: 64,
      noteName: 'E4',
      frequency: 329.6,
      cents: 4.8,
      inputLevel: 0.4,
    };

    const subscribeA = (fn: (r: LivePitchReadout) => void) => {
      listener = fn;
      return () => {
        listener = null;
      };
    };

    renderAndFlush(() =>
      LivePitchReadoutLeaf({
        subscribeReadout: subscribeA,
        getReadout: () => readoutA,
        fallbackNoteName: null,
        fallbackFrequency: 0,
        render: (r) => `${r.noteName}:${Math.round(r.cents)}`,
      }),
    );

    const beforeCalls = runtime.setStateCalls;
    // Sub-cent change (1.2 -> 1.4 both round to 1) should not trigger state update.
    listener!({ ...readoutA, cents: 1.4 });
    expect(runtime.setStateCalls).toBe(beforeCalls);

    // Whole-cent rounded change (1.2 -> 4.8) must update state.
    listener!(readoutB);
    expect(runtime.setStateCalls).toBe(beforeCalls + 1);

    // Changing getReadout / subscribeReadout re-syncs immediately on effect flush.
    const nextReadout: LivePitchReadout = {
      midiNote: 67,
      noteName: 'G4',
      frequency: 392,
      cents: -3,
      inputLevel: 0.5,
    };
    renderAndFlush(() =>
      LivePitchReadoutLeaf({
        subscribeReadout: () => () => undefined,
        getReadout: () => nextReadout,
        fallbackNoteName: null,
        fallbackFrequency: 0,
        render: (r) => `${r.noteName}:${Math.round(r.cents)}`,
      }),
    );
    const synced = renderAndFlush(() =>
      LivePitchReadoutLeaf({
        subscribeReadout: () => () => undefined,
        getReadout: () => nextReadout,
        fallbackNoteName: null,
        fallbackFrequency: 0,
        render: (r) => `${r.noteName}:${Math.round(r.cents)}`,
      }),
    ) as { props?: { children?: unknown } };
    expect(synced.props?.children).toBe('G4:-3');
  });
});
