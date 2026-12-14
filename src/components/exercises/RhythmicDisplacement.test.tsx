import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DISPLACEMENT } from '../../domain/displacement';
import { makeMetronome } from '../../domain/studies';
import { createInitialPracticeData } from '../../state/storage';

const runtime = {
  slots: [] as unknown[],
  index: 0,
};

function resetRuntime() {
  runtime.slots = [];
  runtime.index = 0;
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useContext: () => null,
    useEffectEvent: <T,>(fn: T) => fn,
    useId: () => {
      const idx = runtime.index++;
      if (!(idx in runtime.slots)) runtime.slots[idx] = `:r${idx}:`;
      return runtime.slots[idx] as string;
    },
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
    useMemo: <T,>(fn: () => T) => fn(),
    useCallback: <T,>(fn: T) => fn,
    useEffect: () => undefined,
  };
});

const startDisplacementPlayerMock = vi.fn((..._args: unknown[]) => ({
  stop: vi.fn(),
  onset: vi.fn(),
  setClick: vi.fn(),
  setBacking: vi.fn(),
}));

vi.mock('../../audio/displacementPlayer', async () => {
  const actual = await vi.importActual<typeof import('../../audio/displacementPlayer')>(
    '../../audio/displacementPlayer',
  );
  return {
    ...actual,
    startDisplacementPlayer: (...args: unknown[]) => startDisplacementPlayerMock(...args),
  };
});

vi.mock('../../hooks/useLivePitch', () => ({
  primeLivePitchAudioContext: vi.fn(),
  useLivePitch: () => ({ isListening: false, error: null, retry: vi.fn() }),
}));

vi.mock('../../hooks/usePracticeActivityTracker', () => ({
  usePracticeActivityTracker: () => undefined,
}));

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('../../state/store', () => ({
  usePractice: () => ({ data: createInitialPracticeData() }),
}));

import { RhythmicDisplacement } from './RhythmicDisplacement';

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
  return el.props?.children !== undefined ? findElement(el.props.children as ReactNode, predicate) : null;
}

function renderDisplacement() {
  runtime.index = 0;
  return RhythmicDisplacement({ settings: DEFAULT_DISPLACEMENT, bpm: 90 }) as ReactElement<
    Record<string, unknown>
  >;
}

describe('RhythmicDisplacement TrainerMetronome backing restoration', () => {
  beforeEach(() => {
    resetRuntime();
    startDisplacementPlayerMock.mockClear();
  });

  afterEach(() => {
    resetRuntime();
  });

  it('restores backing audio to true when clearing a custom practice metronome', () => {
    let tree = renderDisplacement();
    const trainerMet = findElement(tree, el => typeof el.props.onClear === 'function')!;
    expect(trainerMet).not.toBeNull();

    // Activate custom metronome -> Backing button appears and starts enabled
    (trainerMet.props.onChange as (next: ReturnType<typeof makeMetronome>) => void)(
      makeMetronome('guitar', 'Click', 'woodblock'),
    );
    tree = renderDisplacement();
    const backingBtn = findElement(tree, el => el.props.children === 'study.backing')!;
    expect(backingBtn).not.toBeNull();
    expect(backingBtn.props['aria-pressed']).toBe(true);

    // Mute backing
    (backingBtn.props.onClick as () => void)();
    tree = renderDisplacement();
    const mutedBtn = findElement(tree, el => el.props.children === 'study.backing')!;
    expect(mutedBtn.props['aria-pressed']).toBe(false);

    // Clear custom metronome -> Backing button hides and backing resets to true
    const trainerMet2 = findElement(tree, el => typeof el.props.onClear === 'function')!;
    (trainerMet2.props.onClear as () => void)();
    tree = renderDisplacement();
    expect(findElement(tree, el => el.props.children === 'study.backing')).toBeNull();

    // Starting playback passes backing=true to startDisplacementPlayer
    const startBtn = findElement(tree, el => el.props.children === 'common.start')!;
    (startBtn.props.onClick as () => void)();
    expect(startDisplacementPlayerMock).toHaveBeenCalledTimes(1);
    const callArgs = startDisplacementPlayerMock.mock.calls[0]!;
    expect(callArgs[6]).toBeUndefined();
    expect(callArgs[7]).toBe(true);
  });
});
