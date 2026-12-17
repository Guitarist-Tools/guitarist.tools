import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../domain/tuning';
import { newTranscription } from '../domain/transcription';
import type { TranscriptionPositionListener } from './useTranscriptionAudio';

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
  stateCommits: 0,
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
  hookRuntime.stateCommits = 0;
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
  const children = el.props?.children;
  return children !== undefined ? findElement(children as ReactNode, predicate) : null;
}

function assignJsxRef(refVal: unknown, target: unknown): void {
  if (typeof refVal === 'function') {
    (refVal as (n: unknown) => void)(target);
  } else if (refVal && typeof refVal === 'object' && 'current' in refVal) {
    (refVal as { current: unknown }).current = target;
  }
}

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useContext: (ctx: { _currentValue?: unknown }) => ctx?._currentValue,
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
        hookRuntime.slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookRuntime.slots[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, resolved)) {
          hookRuntime.slots[idx] = resolved;
          hookRuntime.stateCommits += 1;
        }
      };
      return [hookRuntime.slots[idx] as T, setState] as const;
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
    useSyncExternalStore: <T,>(_sub: (cb: () => void) => () => void, getSnap: () => T) => getSnap(),
    useId: () => `:ta-${hookRuntime.idCounter++}:`,
  };
});

let mockAudioNowSec = 0;
vi.mock('../audio/audioContext', () => ({
  unlockAudioContextSynchronously: vi.fn(),
  getSharedAudioContext: () => ({
    state: 'running',
    sampleRate: 48_000,
    get currentTime() {
      return mockAudioNowSec;
    },
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    createBufferSource: () => ({
      buffer: null as AudioBuffer | null,
      playbackRate: { value: 1 },
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      disconnect: vi.fn(),
    }),
  }),
}));

vi.mock('./pitchPreservingWorkletSource', () => ({
  computePitchRestorerLatencySec: () => 0,
  createPitchPreservingNode: vi.fn().mockResolvedValue(null),
}));

vi.mock('../i18n/useI18n', () => ({
  useI18n: () => ({ locale: 'en', t: (k: string) => k }),
}));

vi.mock('../hooks/usePracticeActivityTracker', () => ({
  usePracticeActivityTracker: vi.fn(),
}));

import { useTranscriptionAudio } from './useTranscriptionAudio';
import { Waveform } from '../components/transcription/Waveform';
import { Workspace } from '../components/transcription/Workspace';

function makeAudioBuffer(durationSec = 10): AudioBuffer {
  const sampleRate = 48_000;
  const length = Math.round(durationSec * sampleRate);
  const channel = new Float32Array(length);
  for (let i = 0; i < length; i += 100) channel[i] = 0.5;
  return {
    duration: durationSec,
    sampleRate,
    numberOfChannels: 1,
    length,
    getChannelData: () => channel,
  } as unknown as AudioBuffer;
}

describe('AUD-052: Transcription playback zero-re-render isolation & idle timer gating', () => {
  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let nextRafId = 1;
  let activeIntervals: Array<{ id: number; fn: () => void; ms: number }> = [];
  let setIntervalSpy: ReturnType<typeof vi.fn>;
  let clearIntervalSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetHookRuntime();
    mockAudioNowSec = 0;
    rafQueue = [];
    nextRafId = 1;
    activeIntervals = [];

    setIntervalSpy = vi.fn((fn: () => void, ms: number) => {
      const id = activeIntervals.length + 1;
      activeIntervals.push({ id, fn, ms });
      return id;
    });
    clearIntervalSpy = vi.fn((id: number) => {
      activeIntervals = activeIntervals.filter((it) => it.id !== id);
    });

    vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => {
      rafQueue = rafQueue.filter((it) => it.id !== id);
    }));
    vi.stubGlobal('window', {
      setInterval: setIntervalSpy,
      clearInterval: clearIntervalSpy,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    resetHookRuntime();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('publishes 60+ rAF playback ticks to subscribePosition with 0 React state commits, then syncs on pause and seek', async () => {
    const buffer = makeAudioBuffer(10);
    let api!: ReturnType<typeof useTranscriptionAudio>;
    const Harness = () => {
      api = useTranscriptionAudio({
        buffer,
        duration: 10,
        savedPosition: 0,
        start: 0,
        end: 10,
        loop: false,
        speed: 1,
      });
      return null;
    };

    renderComponent(Harness, {});
    const heard: number[] = [];
    const unsubscribe = api.subscribePosition((pos) => heard.push(pos));

    api.play();
    renderComponent(Harness, {});
    await Promise.resolve();
    await Promise.resolve();
    expect(rafQueue).toHaveLength(1);

    const commitsBeforeTicks = hookRuntime.stateCommits;
    for (let frame = 1; frame <= 65; frame += 1) {
      mockAudioNowSec = frame * 0.016;
      const next = rafQueue.shift()!;
      next.cb(frame * 16);
    }

    // Zero React state updates across 65 continuous rAF frames!
    expect(hookRuntime.stateCommits).toBe(commitsBeforeTicks);
    expect(heard.length).toBe(65);
    expect(api.getPosition()).toBeCloseTo(65 * 0.016, 4);
    expect(api.position).toBe(0);

    // Pausing commits the exact live position once and cancels playback.
    api.pause();
    renderComponent(Harness, {});
    expect(api.playing).toBe(false);
    expect(api.position).toBeCloseTo(65 * 0.016, 4);
    expect(rafQueue).toHaveLength(0);

    // Seeking updates both ref/subscribers and React position.
    api.seek(4.25);
    renderComponent(Harness, {});
    expect(api.getPosition()).toBeCloseTo(4.25, 4);
    expect(api.position).toBeCloseTo(4.25, 4);
    expect(heard.at(-1)).toBeCloseTo(4.25, 4);

    unsubscribe();
  });

  it('Waveform drives cursorTrack via translate3d and updates seek slider ARIA imperatively with 0 re-renders', () => {
    const buffer = makeAudioBuffer(8);
    let pos = 1;
    const listeners = new Set<TranscriptionPositionListener>();
    const cursorTrackEl = { style: { transform: '' } };
    const seekEl = {
      attrs: new Map<string, string>(),
      setAttribute(name: string, value: string) {
        this.attrs.set(name, value);
      },
    };

    renderComponent(
      Waveform,
      {
        buffer,
        duration: 8,
        start: 0,
        end: 8,
        position: 1,
        getPosition: () => pos,
        subscribePosition: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        onSeek: vi.fn(),
        onRange: vi.fn(),
        rows: [],
        jump: vi.fn(),
        addMarker: vi.fn(),
      },
      (tree) => {
        const trackEl = findElement(
          tree,
          (el) => el.type === 'div' && typeof el.props.className === 'string' && el.props.className.includes('cursorTrack'),
        );
        const sliderEl = findElement(
          tree,
          (el) => el.props.role === 'slider' && el.props['data-target'] === 'seek',
        );
        expect(trackEl).not.toBeNull();
        expect(sliderEl).not.toBeNull();
        assignJsxRef(trackEl!.props.ref, cursorTrackEl);
        assignJsxRef(sliderEl!.props.ref, seekEl);
      },
    );

    expect(cursorTrackEl.style.transform).toBe('translate3d(12.5%, 0, 0)');
    const commitsBefore = hookRuntime.stateCommits;

    // Emit 30 live frames -> transform & ARIA update directly, 0 React state commits
    for (let i = 1; i <= 30; i += 1) {
      pos = 2 + i * 0.1;
      listeners.forEach((fn) => fn(pos));
    }

    expect(hookRuntime.stateCommits).toBe(commitsBefore);
    expect(cursorTrackEl.style.transform).toBe('translate3d(62.5%, 0, 0)');
    expect(Number(seekEl.attrs.get('aria-valuenow'))).toBeCloseTo(5, 4);
  });

  it('Waveform keeps zoom engaged mid-playback when getPosition() is in range while stale position prop is outside, and never clobbers live transform', () => {
    const buffer = makeAudioBuffer(10);
    // Paused `position` prop is 0 (outside [4, 6]), while live `getPosition()` has advanced to 5 (midpoint of [4, 6])
    let livePos = 5;
    const listeners = new Set<TranscriptionPositionListener>();
    const onSeek = vi.fn();
    const cursorTrackEl = { style: { transform: '' } };
    const seekEl = {
      attrs: new Map<string, string>(),
      setAttribute(name: string, value: string) {
        this.attrs.set(name, value);
      },
    };

    const makeProps = (end = 6) => ({
      buffer,
      duration: 10,
      start: 4,
      end,
      position: 0,
      getPosition: () => livePos,
      subscribePosition: (fn: TranscriptionPositionListener) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      onSeek,
      onRange: vi.fn(),
      rows: [],
      jump: vi.fn(),
      addMarker: vi.fn(),
    });

    const wireRefs = (tree: ReactNode) => {
      const trackEl = findElement(
        tree,
        (el) => el.type === 'div' && typeof el.props.className === 'string' && el.props.className.includes('cursorTrack'),
      );
      const sliderEl = findElement(
        tree,
        (el) => el.props.role === 'slider' && el.props['data-target'] === 'seek',
      );
      expect(trackEl).not.toBeNull();
      // React must NOT manage inline `style` on cursorTrack when `subscribePosition` drives it imperatively.
      expect(trackEl!.props.style).toBeUndefined();
      assignJsxRef(trackEl!.props.ref, cursorTrackEl);
      assignJsxRef(sliderEl!.props.ref, seekEl);
    };

    const treeInitial = renderComponent(Waveform, makeProps(6), wireRefs);
    expect(cursorTrackEl.style.transform).toBe('translate3d(50%, 0, 0)');

    // Click Zoom mid-playback: livePos=5 is inside [4, 6], so onSeek is NOT called and zoom stays true!
    const zoomBtn = findElement(
      treeInitial,
      (el) => el.props.icon === 'zoom_in' && typeof el.props.onClick === 'function',
    );
    expect(zoomBtn).not.toBeNull();
    (zoomBtn!.props.onClick as () => void)();

    const treeZoomed = renderComponent(Waveform, makeProps(6), wireRefs);
    expect(onSeek).not.toHaveBeenCalled();
    // Zoom button flipped to zoom_out -> zoom stayed engaged (not collapsed by stale position=0)
    expect(findElement(treeZoomed, (el) => el.props.icon === 'zoom_out')).not.toBeNull();
    // Live midpoint (5s inside zoomed [3.7, 6.3]) stays centered at ~50%, NOT snapped back to position=0!
    const zoomedMatch = cursorTrackEl.style.transform.match(/^translate3d\(([0-9.-]+)%, 0, 0\)$/);
    expect(zoomedMatch).not.toBeNull();
    expect(Number(zoomedMatch![1])).toBeCloseTo(50, 4);
    expect(Number(seekEl.attrs.get('aria-valuenow'))).toBe(5);

    // Re-render with updated range (e.g. end=6.5) while livePos=5.5 -> transform reflects livePos, not stale position=0
    livePos = 5.5;
    renderComponent(Waveform, makeProps(6.5), wireRefs);
    // Zoomed window for [4, 6.5] has margin 0.375 -> [3.625, 6.875] (span 3.25); (5.5 - 3.625) / 3.25 * 100
    const expectedPct = (100 * (5.5 - 3.625)) / 3.25;
    const resizedMatch = cursorTrackEl.style.transform.match(/^translate3d\(([0-9.-]+)%, 0, 0\)$/);
    expect(resizedMatch).not.toBeNull();
    expect(Number(resizedMatch![1])).toBeCloseTo(expectedPct, 4);

    // If live playback leaves zoomed bounds (e.g. loop off, pos=8.0 > 6.875), zoom resets to false
    livePos = 8;
    listeners.forEach((fn) => fn(8));
    const treeUnzoomed = renderComponent(Waveform, makeProps(6.5), wireRefs);
    expect(findElement(treeUnzoomed, (el) => el.props.icon === 'zoom_in')).not.toBeNull();
    expect(cursorTrackEl.style.transform).toBe('translate3d(80%, 0, 0)');
  });

  it('Workspace registers zero setInterval timers when paused/idle and enables the 5s checkpoint only while playing', async () => {
    const buffer = makeAudioBuffer(8);
    const project = newTranscription(
      { kind: 'wav', id: 'wav-1', name: 'Test.wav' },
      8,
      'guitar',
      DEFAULT_GUITAR_TUNING_CONFIG,
    );

    const props = {
      project,
      buffer,
      write: vi.fn(),
      close: vi.fn(),
      missing: null,
      saveClip: vi.fn(),
    };

    const treePaused = renderComponent(Workspace, props);
    expect(setIntervalSpy).not.toHaveBeenCalled();
    expect(activeIntervals).toHaveLength(0);

    // Click Play -> starts playback -> registers the single 5000ms checkpoint interval
    const playBtn = findElement(
      treePaused,
      (el) => el.props.icon === 'play_arrow' && typeof el.props.onClick === 'function',
    );
    expect(playBtn).not.toBeNull();
    (playBtn!.props.onClick as () => void)();
    const treePlaying = renderComponent(Workspace, props);
    await Promise.resolve();

    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(activeIntervals).toHaveLength(1);
    expect(activeIntervals[0]!.ms).toBe(5000);

    // Click Pause -> clears the 5000ms checkpoint interval cleanly
    const pauseBtn = findElement(
      treePlaying,
      (el) => el.props.icon === 'pause' && typeof el.props.onClick === 'function',
    );
    expect(pauseBtn).not.toBeNull();
    (pauseBtn!.props.onClick as () => void)();
    renderComponent(Workspace, props);

    expect(clearIntervalSpy).toHaveBeenCalled();
    expect(activeIntervals).toHaveLength(0);
  });

  it('AUD-024: useTranscriptionAudio pauses playhead rAF on document.hidden and resumes on visibilitychange', async () => {
    let hidden = false;
    const listeners = new Map<string, Set<() => void>>();
    vi.stubGlobal('document', {
      get hidden() {
        return hidden;
      },
      addEventListener: (ev: string, fn: () => void) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: () => void) => {
        listeners.get(ev)?.delete(fn);
      },
    });

    const buffer = makeAudioBuffer(10);
    let api!: ReturnType<typeof useTranscriptionAudio>;
    const Harness = () => {
      api = useTranscriptionAudio({
        buffer,
        duration: 10,
        savedPosition: 0,
        start: 0,
        end: 10,
        loop: false,
        speed: 1,
      });
      return null;
    };

    renderComponent(Harness, {});
    api.play();
    renderComponent(Harness, {});
    await Promise.resolve();
    await Promise.resolve();
    expect(rafQueue).toHaveLength(1);

    hidden = true;
    listeners.get('visibilitychange')?.forEach((fn) => fn());
    expect(rafQueue).toHaveLength(0);

    mockAudioNowSec = 2.5;
    hidden = false;
    listeners.get('visibilitychange')?.forEach((fn) => fn());
    expect(api.getPosition()).toBeCloseTo(2.5, 4);
    expect(rafQueue).toHaveLength(1);

    resetHookRuntime();
    expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0);
  });
});
