import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialPracticeData } from '../../state/storage';
import { makeMetronome, newStudy } from '../../domain/studies';
import { withStudyAccent, withStudyGroups } from '../../domain/studyMetronome';
import { blankTab } from '../../domain/studyTab';
import { resolveStudy } from '../../domain/studyTimeline';
import { tabReaderPulses } from './tabReaderPulses';
import { clampTabLoopRange } from '../tabs/tabLoopKeyboard';
import type { TabLoopRange, TabPlaybackEngine, TabPos } from '../../audio/guitarSynth';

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
}

function flushEffects() {
  for (const eff of hookRuntime.effects) {
    if (!eff.cleanup) {
      eff.cleanup = eff.fn() || undefined;
    }
  }
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useRef: <T,>(init: T) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) hookRuntime.slots[idx] = { current: init };
      return hookRuntime.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const idx = hookRuntime.index++;
      if (!(idx in hookRuntime.slots)) {
        hookRuntime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookRuntime.slots[idx] as T;
        hookRuntime.slots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      };
      return [hookRuntime.slots[idx] as T, setState] as const;
    },
    useMemo: <T,>(fn: () => T, deps: readonly unknown[]) => {
      const idx = hookRuntime.index++;
      const prev = hookRuntime.slots[idx] as { val: T; deps: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        hookRuntime.slots[idx] = { val: fn(), deps };
      }
      return (hookRuntime.slots[idx] as { val: T }).val;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) => {
      const idx = hookRuntime.index++;
      const prev = hookRuntime.slots[idx] as { fn: T; deps: readonly unknown[] } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        hookRuntime.slots[idx] = { fn, deps };
      }
      return (hookRuntime.slots[idx] as { fn: T }).fn;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = hookRuntime.effectIndex++;
      const prev = hookRuntime.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        hookRuntime.effects[idx] = { deps, fn, cleanup: undefined };
      }
    },
  };
});

interface MockEngineInstance {
  onPracticeTick: TabPlaybackEngine['onPracticeTick'];
  onCursor: ((bar: number, step: number, column: unknown, iteration: number) => void) | null;
  onCountInBeat: TabPlaybackEngine['onCountInBeat'];
  onEnded: TabPlaybackEngine['onEnded'];
  onError: ((message: string) => void) | null;
  configure: ReturnType<typeof vi.fn>;
  setLoop: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

const mockEngines: MockEngineInstance[] = [];

vi.mock('../../audio/guitarSynth', async () => {
  const actual = await vi.importActual<typeof import('../../audio/guitarSynth')>(
    '../../audio/guitarSynth',
  );
  class MockTabPlaybackEngine implements MockEngineInstance {
    onPracticeTick: TabPlaybackEngine['onPracticeTick'] = null;
    onCursor: ((bar: number, step: number, column: unknown, iteration: number) => void) | null = null;
    onCountInBeat: TabPlaybackEngine['onCountInBeat'] = null;
    onEnded: TabPlaybackEngine['onEnded'] = null;
    onError: ((message: string) => void) | null = null;
    configure = vi.fn();
    setLoop = vi.fn();
    start = vi.fn();
    stop = vi.fn(() => {
      this.onCountInBeat?.(null, 0);
    });
    dispose = vi.fn();
    constructor() {
      mockEngines.push(this);
    }
  }
  return {
    ...actual,
    TabPlaybackEngine: MockTabPlaybackEngine,
  };
});

import {
  canUseDirectTabEngine,
  formatTabLoopSpan,
  toStudyBarRange,
  useStudyTabPlayback,
  type UseStudyTabPlaybackOptions,
} from './useStudyTabPlayback';

function makeTabStudy(barCount = 4) {
  const study = newStudy('guitar', 'tab-ex-1');
  study.views = ['tab'];
  study.meters = Array.from({ length: barCount }, () => study.meters[0]!);
  study.tab = blankTab(study, 'Test riff');
  return study;
}

describe('useStudyTabPlayback helpers', () => {
  it('alternates emphasis across groups of 3+2+2 in the reader audio schedule', () => {
    const study = makeTabStudy(3);
    const seven = { beats: 7, unit: 8, groups: [2, 2, 3] };
    study.meters = [seven, seven, seven];
    study.tab = blankTab(study, 'Alternating accents');
    const timeline = resolveStudy(study);
    const base = makeMetronome('guitar', 'Pulse', 'woodblock');
    for (const note of ['beat', 'quarter'] as const) {
      const before = withStudyGroups({ ...base, note, accent: 2 }, seven, [3, 2, 2], study);
      const after = withStudyAccent(withStudyGroups({ ...base, note }, seven, [3, 2, 2], study), seven, 2, study);
      for (const pattern of [before, after]) {
        const pulses = tabReaderPulses(timeline, pattern);
        const clicks = (bar: number) => pulses(bar, 0).filter(p => p.state !== 'off').map(p => [p.tick, p.state]);
        expect(clicks(0)).toEqual([[0, 'accent'], [36, 'normal'], [60, 'accent']]);
        expect(clicks(1)).toEqual([[0, 'normal'], [36, 'accent'], [60, 'normal']]);
        expect(clicks(2)).toEqual(clicks(0));
      }
    }
  });

  it('regroups the reader click on matching bars without replacing the TAB or changing timing', () => {
    const study = makeTabStudy(3);
    const seven = { beats: 7, unit: 8, groups: [2, 2, 3] };
    study.meters = [seven, study.meters[1]!, seven];
    study.tab = blankTab(study, 'Mixed meter');
    const timeline = resolveStudy(study);
    const pattern = withStudyGroups(makeMetronome('guitar', 'Pulse', 'woodblock'), seven, [3, 2, 2], study);
    const pulses = tabReaderPulses(timeline, pattern);
    expect(study.meters[0]?.groups).toEqual([2, 2, 3]);
    expect(timeline.tab).toBe(study.tab);
    expect(pulses(0, 0).filter(p => p.state !== 'off')).toHaveLength(3);
    const accents = (bar: number) => pulses(bar, 0).filter(p => p.state === 'accent').map(p => p.fraction);
    expect(accents(0)).toEqual([0, 3/7, 5/7]);
    expect(accents(1)).toEqual([0, 1/4, 2/4, 3/4]);
    expect(accents(2)).toEqual(accents(0));
  });

  it('aligns subdivisions to the written score after a mixed-meter seek or loop', () => {
    const study = makeTabStudy(2);
    study.tab!.bars[0] = { ...study.tab!.bars[0]!, beats: 7, beatType: 8 };
    const pulses = tabReaderPulses(resolveStudy(study), {
      ...makeMetronome('guitar', 'Pulse', 'woodblock'), note: 'quarter', accent: 'bar',
      overrides: { '4/4': { 36: 'off', 60: 'accent' } },
    });
    expect(pulses(0, 0).filter(p => p.state !== 'off').map(p => p.fraction)).toEqual([0, 2/7, 4/7, 6/7]);
    expect(pulses(1, 0).filter(p => p.state !== 'off')).toEqual([
      { tick: 12, fraction: 1/8, state: 'normal' },
      { tick: 60, fraction: 5/8, state: 'accent' },
      { tick: 84, fraction: 7/8, state: 'normal' },
    ]);
    expect(pulses(1, 3)).toEqual(pulses(1, 0));
  });

  it('enables direct TabPlaybackEngine for pure tab exercises and falls back for hybrid or custom metronome studies', () => {
    const pureTab = makeTabStudy(4);
    expect(canUseDirectTabEngine(pureTab, false)).toBe(true);
    expect(canUseDirectTabEngine(pureTab, true)).toBe(false);

    const withFretboard = { ...pureTab, views: ['tab', 'fretboard'] as typeof pureTab.views };
    expect(canUseDirectTabEngine(withFretboard, false)).toBe(false);

    const withTranspose = { ...pureTab, transpose: 2 };
    expect(canUseDirectTabEngine(withTranspose, false)).toBe(false);

    const withMetronome = { ...pureTab, metronome: makeMetronome('guitar', 'Click', 'woodblock') };
    expect(canUseDirectTabEngine(withMetronome, true)).toBe(false);
  });

  it('clamps out-of-bounds loop ranges safely against available bars and steps', () => {
    const study = makeTabStudy(3);
    const bars = study.tab!.bars;

    const clamped = clampTabLoopRange(bars, {
      startBar: -2,
      startStep: -5,
      endBar: 99,
      endStep: 99,
    });
    expect(clamped).toEqual({
      startBar: 0,
      startStep: 0,
      endBar: 2,
      endStep: bars[2]!.columns.at(-1)!.stepInBar,
    });

    const invertedSingleBar = clampTabLoopRange(bars, {
      startBar: 1,
      startStep: 10,
      endBar: 1,
      endStep: 3,
    });
    expect(invertedSingleBar).toEqual({
      startBar: 1,
      startStep: 10,
      endBar: 1,
      endStep: 10,
    });
  });

  it('shows whole bars on the exercise clock without losing the original TAB selection', () => {
    const bars = makeTabStudy(3).tab!.bars;
    const selection = { startBar: 1, startStep: 3, endBar: 2, endStep: 5 };
    expect(clampTabLoopRange(bars, selection, true)).toEqual({
      startBar: 1, startStep: 0, endBar: 2, endStep: bars[2]!.columns.at(-1)!.stepInBar,
    });
    expect(clampTabLoopRange(bars, selection)).toEqual(selection);
  });

  it('converts step-level loop ranges to StudyRange and formats 1-based bar.step labels', () => {
    const study = makeTabStudy(4);
    const bars = study.tab!.bars.map((b, i) => ({ ...b, barNumber: i + 10 }));

    expect(
      toStudyBarRange(bars, { startBar: 1, startStep: 2, endBar: 3, endStep: 7 }),
    ).toEqual({ from: 1, to: 3 });
    expect(toStudyBarRange(bars.slice(0, 1), { startBar: 0, startStep: 0, endBar: 0, endStep: 4 })).toBeUndefined();

    expect(
      formatTabLoopSpan(bars, { startBar: 1, startStep: 2, endBar: 3, endStep: 7 }),
    ).toEqual({ from: '11.3', to: '13.8' });
  });
});

describe('useStudyTabPlayback hook lifecycle', () => {
  beforeEach(() => {
    resetHookRuntime();
    mockEngines.length = 0;
  });

  afterEach(() => {
    resetHookRuntime();
  });

  function RunStudyTabPlayback(options: UseStudyTabPlaybackOptions) {
    hookRuntime.index = 0;
    hookRuntime.effectIndex = 0;
    const result = useStudyTabPlayback(options);
    flushEffects();
    return result;
  }

  function makeOptions(overrides: Partial<UseStudyTabPlaybackOptions> = {}): UseStudyTabPlaybackOptions {
    const study = makeTabStudy(4);
    return {
      enabled: true,
      bars: study.tab!.bars,
      instrument: 'guitar',
      capo: 0,
      baseBpm: 120,
      speedRatio: 1,
      clickEnabled: false,
      countInBars: 0,
      countInOnLoop: false,
      loopEnabled: true,
      loopRange: { startBar: 0, startStep: 0, endBar: 1, endStep: 15 },
      pedalboard: createInitialPracticeData().pedalboard,
      metronomeSound: 'woodblock',
      onPassIncrement: vi.fn(),
      onCursorUpdate: vi.fn(),
      onEnded: vi.fn(),
      onError: vi.fn(),
      ...overrides,
    };
  }

  it('does not count a failed output startup as a completed practice pass', () => {
    const opts = makeOptions();
    RunStudyTabPlayback(opts).startOrResume();
    const engine = mockEngines[0]!;
    engine.onError?.('No output');
    engine.onEnded?.('error');
    expect(RunStudyTabPlayback(opts).isPlaying).toBe(false);
    expect(opts.onError).toHaveBeenCalledOnce();
    expect(opts.onPassIncrement).not.toHaveBeenCalled();
  });

  it('tracks 0-based loop iterations and resets pass tracking on applyLoopChange and jumpToPos restarts', () => {
    const onPassIncrement = vi.fn();
    const onCursorUpdate = vi.fn();
    const opts = makeOptions({
      onPassIncrement, onCursorUpdate, countInBars: 1,
      readerPractice: { sourceBpm: 120, countInBars: 1, pulsesForBar: () => [] },
    });

    let api = RunStudyTabPlayback(opts);
    const engine = mockEngines[0]!;
    expect(engine).toBeDefined();

    api.startOrResume();
    api = RunStudyTabPlayback(opts);
    expect(api.isPlaying).toBe(true);

    // TabPlaybackEngine emits 0-based iteration: 0 on pass 1, 1 on pass 2, 2 on pass 3.
    engine.onCursor?.(0, 0, null, 0);
    expect(onPassIncrement).not.toHaveBeenCalled();

    engine.onCursor?.(0, 0, null, 1);
    expect(onPassIncrement).toHaveBeenCalledTimes(1);
    expect(onPassIncrement).toHaveBeenLastCalledWith(1);

    engine.onCursor?.(0, 0, null, 2);
    expect(onPassIncrement).toHaveBeenCalledTimes(2);
    expect(onPassIncrement).toHaveBeenLastCalledWith(1);

    // Moving loop range outside current cursor restarts engine from iteration 0.
    const nextRange: TabLoopRange = { startBar: 2, startStep: 0, endBar: 3, endStep: 15 };
    api.applyLoopChange(true, nextRange);
    api = RunStudyTabPlayback({ ...opts, loopRange: nextRange });
    expect(engine.start).toHaveBeenLastCalledWith({ bar: 2, step: 0 });

    // Next wrap after restart emits iteration = 1 and MUST increment passes immediately.
    engine.onCursor?.(2, 0, null, 0);
    expect(onPassIncrement).toHaveBeenCalledTimes(2);
    engine.onCursor?.(2, 0, null, 1);
    expect(onPassIncrement).toHaveBeenCalledTimes(3);
    expect(onPassIncrement).toHaveBeenLastCalledWith(1);

    // Seeking while playing also restarts engine from iteration 0.
    const seekTarget: TabPos = { bar: 2, step: 4 };
    api.jumpToPos(seekTarget);
    expect(engine.start).toHaveBeenLastCalledWith(seekTarget);
    engine.onCursor?.(2, 4, null, 0);
    expect(onPassIncrement).toHaveBeenCalledTimes(3);
    engine.onCursor?.(2, 0, null, 1);
    expect(onPassIncrement).toHaveBeenCalledTimes(4);
  });

  it('counts a completed reader pass once at the loop count-in, before the next note', () => {
    const onPassIncrement = vi.fn();
    const api = RunStudyTabPlayback(makeOptions({ onPassIncrement, countInBars: 1, countInOnLoop: true }));
    const engine = mockEngines[0]!;
    api.startOrResume();
    engine.onCountInBeat?.(1, 4, 0, 0, 0);
    engine.onCursor?.(0, 0, null, 0);
    expect(onPassIncrement).not.toHaveBeenCalled();
    engine.onCountInBeat?.(1, 4, 0, 0, 1);
    expect(onPassIncrement).toHaveBeenCalledWith(1);
    engine.onCursor?.(0, 0, null, 1);
    expect(onPassIncrement).toHaveBeenCalledOnce();
  });

  it('seeks freely on a whole TAB and wraps a seek beyond a shorter loop to its start', () => {
    const whole = makeOptions({ loopRange: null });
    let api = RunStudyTabPlayback(whole);
    const engine = mockEngines[0]!;
    const target = { bar: 3, step: 2 };
    api.jumpToPos(target);
    api.startOrResume();
    expect(engine.setLoop).toHaveBeenLastCalledWith(true, null);
    expect(engine.start).toHaveBeenLastCalledWith(target);

    const loopRange = { startBar: 1, startStep: 3, endBar: 2, endStep: 4 };
    api = RunStudyTabPlayback({ ...whole, loopRange });
    api.jumpToPos(target);
    expect(engine.setLoop).toHaveBeenLastCalledWith(true, loopRange);
    expect(engine.start).toHaveBeenLastCalledWith({ bar: 1, step: 3 });
    api.jumpToPos({ bar: 2, step: 4 });
    expect(engine.start).toHaveBeenLastCalledWith({ bar: 2, step: 4 });
  });

  it('keeps a reader seek through mix changes, seeks live without a new count-in and stops at the loop start', () => {
    const readerPractice = { sourceBpm: 120, countInBars: 1, pulsesForBar: () => [] };
    const loopRange = { startBar: 2, startStep: 4, endBar: 3, endStep: 7 };
    const opts = makeOptions({ readerPractice, loopRange, countInBars: 1, skipCountInOnSeek: true });
    const engineOptions = { ...opts, backingEnabled: false, metronomeSound: 'cowbell' as const };
    let api = RunStudyTabPlayback(opts);
    const target = { bar: 2, step: 6 };
    api.jumpToPos(target);
    api = RunStudyTabPlayback(engineOptions);
    const engine = mockEngines[0]!;
    expect(engine.configure).toHaveBeenLastCalledWith(expect.objectContaining({
      activeTrackMuted: true, metronomeSound: 'cowbell', readerPractice,
    }));
    api.startOrResume();
    expect(engine.start).toHaveBeenLastCalledWith(target);
    api = RunStudyTabPlayback(engineOptions);
    api.jumpToPos({ bar: 0, step: 0 });
    expect(engine.start).toHaveBeenLastCalledWith({ bar: 0, step: 0 }, { skipCountIn: true });
    expect(engine.setLoop).toHaveBeenLastCalledWith(true, loopRange);
    api.stop();
    api.startOrResume();
    expect(engine.start).toHaveBeenLastCalledWith({ bar: 2, step: 4 });
    expect(mockEngines).toHaveLength(1);
  });

  it('clears the previous beat when playback moves into a loop between pulses', () => {
    const onPracticeTick = vi.fn();
    const opts = makeOptions({
      readerPractice: { sourceBpm: 120, countInBars: 0, pulsesForBar: () => [] },
      onPracticeTick,
    });
    const range = { startBar: 0, startStep: 1, endBar: 0, endStep: 2 };
    let api = RunStudyTabPlayback(opts);
    api.startOrResume();
    const engine = mockEngines[0]!;
    engine.onPracticeTick?.(72);
    expect(onPracticeTick).toHaveBeenLastCalledWith(72);
    api.pause();
    api.applyLoopChange(true, range);
    api = RunStudyTabPlayback({ ...opts, loopEnabled: true, loopRange: range });
    api.startOrResume();
    expect(onPracticeTick).toHaveBeenLastCalledWith(undefined);
    expect(engine.start).toHaveBeenLastCalledWith({ bar: 0, step: 1 });
    engine.onPracticeTick?.(0);
    api.jumpToPos({ bar: 0, step: 2 });
    expect(onPracticeTick).toHaveBeenLastCalledWith(undefined);
    api.jumpToPos({ bar: 0, step: 0 });
    engine.onPracticeTick?.(0);
    engine.onCursor?.(0, 1, null, 1);
    expect(onPracticeTick).toHaveBeenLastCalledWith(undefined);
  });

  it('resumes from the exact reader target when paused during the initial or loop count-in', () => {
    const onCursorUpdate = vi.fn();
    const opts = makeOptions({
      readerPractice: { sourceBpm: 120, countInBars: 1, pulsesForBar: () => [] },
      countInBars: 1, countInOnLoop: true, onCursorUpdate,
      loopRange: { startBar: 1, startStep: 3, endBar: 2, endStep: 6 },
    });
    const api = RunStudyTabPlayback(opts);
    const engine = mockEngines[0]!;
    api.jumpToPos({ bar: 2, step: 4 });
    api.startOrResume();
    engine.onCountInBeat?.(1, 4, 2, 4);
    api.pause();
    api.startOrResume();
    expect(engine.start).toHaveBeenLastCalledWith({ bar: 2, step: 4 });
    engine.onCursor?.(2, 6, null, 0);
    engine.onCountInBeat?.(1, 4, 1, 3);
    engine.onCountInBeat?.(2, 4, 1, 3);
    api.pause();
    expect(onCursorUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ bar: 1, step: 3 }));
    api.startOrResume();
    expect(engine.start).toHaveBeenLastCalledWith({ bar: 1, step: 3 });
  });

  it('configures independent count-in clicks when clickEnabled is false and clears count on pause', () => {
    const onCursorUpdate = vi.fn();
    const opts = makeOptions({
      clickEnabled: false,
      countInBars: 1,
      onCursorUpdate,
    });

    const api = RunStudyTabPlayback(opts);
    const engine = mockEngines[0]!;
    expect(engine.configure).toHaveBeenLastCalledWith(
      expect.objectContaining({
        metronome: {
          enabled: false,
          beatsPerBar: 4,
          countInBeats: 4,
          countInWithoutClick: true,
          countInOnLoop: false,
        },
      }),
    );

    api.startOrResume();
    engine.onCountInBeat?.(1, 4);
    expect(onCursorUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ count: 4, step: -1 }),
    );

    api.pause();
    expect(onCursorUpdate).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ count: expect.any(Number) }),
    );
  });

  it('syncs cursor readout to loop start when applying a loop while stopped and uses targetBar on loop-wrap count-in', () => {
    const onCursorUpdate = vi.fn();
    const opts = makeOptions({
      countInBars: 1,
      countInOnLoop: true,
      loopEnabled: false,
      loopRange: null,
      onCursorUpdate,
    });

    const api = RunStudyTabPlayback(opts);
    const engine = mockEngines[0]!;

    // User previously jumped to the final bar (bar 3), then applies a loop starting at bar 0 while stopped
    api.jumpToPos({ bar: 3, step: 8 });
    expect(onCursorUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ bar: 3, step: 8 }),
    );

    api.applyLoopChange(true, { startBar: 0, startStep: 0, endBar: 3, endStep: 14 });
    expect(onCursorUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ bar: 0, step: 0, beat: 0 }),
    );

    // During a loop-wrap count-in, targetBar overrides stale cursorPosRef bar 3
    api.jumpToPos({ bar: 3, step: 14 });
    engine.onCountInBeat?.(1, 4, 0);
    expect(onCursorUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ bar: 0, step: -1, count: 4 }),
    );
  });
});
