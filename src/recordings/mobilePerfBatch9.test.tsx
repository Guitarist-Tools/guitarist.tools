import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RigRecordingLiveStatus } from './mobileRecordingTypes';
import type { StemMetadata, TrackJobRecord, TrackMixState } from '../tracks/types';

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
  stateCommits: 0,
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
  hookRuntime.stateCommits = 0;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  hookRuntime.index = 0;
  hookRuntime.effectIndex = 0;
  const tree = Component(props);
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
    useSyncExternalStore: <T,>(sub: (cb: () => void) => () => void, getSnap: () => T) => {
      // Track subscriptions during render so tests can verify whether a store was subscribed to.
      const idx = hookRuntime.effectIndex++;
      const existing = hookRuntime.effects[idx];
      if (!existing) {
        hookRuntime.effects[idx] = { deps: [sub], fn: () => sub(() => {}) };
      }
      return getSnap();
    },
    useContext: readContext,
  };
});

const liveRigSubscribeSpy = vi.fn(() => () => {});
let mockRigInputPeak = 0.25;
vi.mock('../audio/nativeLiveRig', () => ({
  getSharedNativeLiveRig: () => ({
    subscribe: liveRigSubscribeSpy,
    getSnapshot: () => ({
      status: 'live',
      rig: { inputPeak: mockRigInputPeak },
    }),
  }),
  peakToMeter: (p: number) => p,
}));

const mockT = (k: string) => k;
vi.mock('../i18n/useI18n', () => ({
  useI18n: () => ({ locale: 'en', t: mockT }),
}));

vi.mock('../hooks/useRadioGroupKeyboard', () => ({
  useRadioGroupKeyboard: () => ({ onKeyDown: vi.fn(), getTabIndex: () => 0 }),
}));

let mockPollStatus: RigRecordingLiveStatus = {
  active: true,
  elapsedSec: 0,
  sampleRate: 48_000,
  framesCaptured: 0,
  droppedFrames: 0,
  wetPeak: 0.4,
  dryPeak: 0.3,
  clipped: false,
  recentPeaks: [0.2, 0.4],
};
const getStatusMock = vi.fn(async () => ({ ...mockPollStatus }));

vi.mock('./mobileRecordingApi', () => ({
  EMPTY_LIVE_STATUS: {
    active: false,
    elapsedSec: 0,
    sampleRate: 48_000,
    framesCaptured: 0,
    droppedFrames: 0,
    wetPeak: 0,
    dryPeak: 0,
    clipped: false,
    recentPeaks: [],
  },
  startMobileRecording: vi.fn(async () => 'take-1'),
  stopMobileRecording: vi.fn(async () => ({ id: 'take-1', title: 'Take 1' })),
  discardMobileRecording: vi.fn(async () => undefined),
  getMobileRecordingStatus: () => getStatusMock(),
  normalizeLiveRecordingStatus: (st: RigRecordingLiveStatus) => st,
  syncMobileRecordingToComputer: vi.fn(async () => undefined),
  listMobileRecordings: vi.fn(async () => []),
  subscribeMobileRecordingsChanged: vi.fn(() => () => {}),
}));

vi.mock('../sync/syncApi', () => ({
  getDeviceSyncStatus: vi.fn(async () => null),
}));

vi.mock('../components/ui/MobileActionSheet', () => ({
  MobileActionSheet: ({ children }: { children?: ReactNode }) => children ?? null,
}));

vi.mock('../components/recordings/MobileTakesSheet', () => ({
  MobileTakesSheet: () => null,
}));

import { useMobileRecorder, type UseMobileRecorderReturn } from './useMobileRecorder';
import {
  LiveSetupInputMeter,
  MobileRecordSetupSheet,
} from '../components/recordings/MobileRecordSetupSheet';
import {
  MobileRigJamDock,
  RigSetupLiveStatusCard,
} from '../components/recordings/MobileRigJamDock';
import { MobileVerticalFader } from '../components/tracks/MobileVerticalFader';
import { MobileStemMixer } from '../components/tracks/MobileStemMixer';
import { createInitialPracticeData } from '../state/storage';
import { PracticeContext, type PracticeContextValue } from '../state/practiceContext';

const stableSetGuard = vi.fn();
const stableGuardAction = (fn: () => void) => fn();
vi.mock('../state/navigationGuard', () => ({
  useNavigationGuard: () => ({
    setGuard: stableSetGuard,
    guardAction: stableGuardAction,
  }),
}));

let mockMixState: Record<string, TrackMixState> = {};
const stableSetVolume = vi.fn();
const stableToggleMute = vi.fn();
const stableToggleSolo = vi.fn();

vi.mock('../tracks/useMultiTrackAudio', () => ({
  useMultiTrackAudio: () => ({
    isLoading: false,
    loadError: null,
    isPlaying: false,
    countInState: null,
    currentTime: 0,
    duration: 120,
    loopPass: 1,
    waveforms: {},
    mixState: mockMixState,
    masterVolume: 1,
    playbackRate: 1,
    guitarMode: 'combined',
    hasSplitGuitar: false,
    getCurrentTime: () => 0,
    subscribeTime: () => () => {},
    play: vi.fn(),
    togglePlay: vi.fn(),
    stop: vi.fn(),
    seek: vi.fn(),
    setMasterVolume: vi.fn(),
    setPlaybackRate: vi.fn(),
    setVolume: stableSetVolume,
    toggleMute: stableToggleMute,
    toggleSolo: stableToggleSolo,
    setGuitarMode: vi.fn(),
    getMasterRms: () => 0,
    ensureAudioOutputBus: vi.fn(),
  }),
}));

vi.mock('../audio/liveSongRigController', () => ({
  useLiveSongRig: () => ({ activeRig: null, isLive: false, isNativeAvailable: false }),
}));

vi.mock('../tracks/useTrackBeatMap', () => ({
  useTrackBeatMap: () => ({ effectiveBeats: [] }),
}));

vi.mock('../tracks/useSongAutoBalance', () => ({
  useSongAutoBalance: () => ({ isAdjusting: false, notifyManualMasterChange: vi.fn() }),
}));

vi.mock('../hooks/usePracticeActivityTracker', () => ({
  usePracticeActivityTracker: vi.fn(),
}));

vi.mock('../components/layout/mobileImmersiveContext', () => ({
  useMobileImmersive: vi.fn(),
}));

vi.mock('../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => ({ isMobileNativeApp: false, isTrackExtractionAvailable: false }),
}));

describe('AUD-054: Mobile recording, setup meter, RigJamDock, and fader memoization', () => {
  let activeIntervals: Array<{ id: number; fn: () => void; ms: number }> = [];
  let setIntervalSpy: ReturnType<typeof vi.fn>;
  let clearIntervalSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetHookRuntime();
    activeIntervals = [];
    liveRigSubscribeSpy.mockClear();
    getStatusMock.mockClear();
    mockRigInputPeak = 0.25;
    setIntervalSpy = vi.fn((fn: () => void, ms: number) => {
      const id = activeIntervals.length + 1;
      activeIntervals.push({ id, fn, ms });
      return id;
    });
    clearIntervalSpy = vi.fn((id: number) => {
      activeIntervals = activeIntervals.filter((it) => it.id !== id);
    });
    vi.stubGlobal('window', {
      setInterval: setIntervalSpy,
      clearInterval: clearIntervalSpy,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
  });

  afterEach(() => {
    resetHookRuntime();
    hookRuntime.contextOverrides.clear();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('useMobileRecorder publishes 66ms live-status polls via subscriber with 0 parent state commits', async () => {
    let api!: UseMobileRecorderReturn;
    const Harness = () => {
      api = useMobileRecorder();
      return null;
    };

    renderComponent(Harness, {});
    const heard: RigRecordingLiveStatus[] = [];
    const unsub = api.subscribeLiveStatus((st) => heard.push(st));

    await api.startRecording({ source: 'rig_jam', captureMode: 'rig_di', rigName: 'Crunch' }, 0);
    renderComponent(Harness, {});
    expect(api.isRecording).toBe(true);
    expect(activeIntervals).toHaveLength(1);
    expect(activeIntervals[0]!.ms).toBe(66);

    const addMarkerBefore = api.addRiffMarker;
    const commitsBeforePolls = hookRuntime.stateCommits;

    // Simulate 15 consecutive 66ms polls (~1 second of live recording)
    for (let i = 1; i <= 15; i += 1) {
      mockPollStatus = {
        ...mockPollStatus,
        elapsedSec: Number((i * 0.066).toFixed(3)),
        wetPeak: 0.2 + i * 0.04,
      };
      activeIntervals[0]!.fn();
      for (let m = 0; m < 5; m += 1) {
        await Promise.resolve();
      }
    }

    // Zero React state commits -> 0 parent re-renders of MobileStemMixer / RigBuilderPage!
    expect(hookRuntime.stateCommits).toBe(commitsBeforePolls);
    expect(api.getLiveStatus().elapsedSec).toBeCloseTo(0.99, 2);
    expect(heard.length).toBeGreaterThanOrEqual(15);
    expect(api.addRiffMarker).toBe(addMarkerBefore);

    // Marker captures latest ref elapsedSec accurately
    api.addRiffMarker('Chorus');
    renderComponent(Harness, {});
    expect(api.markers[0]?.timeSec).toBeCloseTo(0.99, 2);

    unsub();
    await api.discardRecording();
  });

  it('MobileRecordSetupSheet mounts zero polling timers when closed and isolates live meter inside open sheet', () => {
    const baseProps = {
      open: false,
      onClose: vi.fn(),
      songTitle: 'Master',
      activeRigName: 'Lead',
      isRigLive: true,
      isNativeRigAvailable: true,
      captureMode: 'rig_mix' as const,
      onChangeCaptureMode: vi.fn(),
      guitarGainDb: 0,
      onChangeGuitarGainDb: vi.fn(),
      countInBars: 1,
      onChangeCountInBars: vi.fn(),
      loopRangeLabel: null,
      onOpenRigPicker: vi.fn(),
      onStartRecording: vi.fn(),
    };

    const closedTree = renderComponent(MobileRecordSetupSheet, baseProps);
    expect(setIntervalSpy).not.toHaveBeenCalled();
    // Closed sheet renders static meter display (0 LiveSetupInputMeter mounted)
    const closedLiveNodes = collectElements(
      closedTree,
      (el) => el.type === LiveSetupInputMeter,
    );
    expect(closedLiveNodes).toHaveLength(0);

    // Opening mounts isolated LiveSetupInputMeter child
    const openTree = renderComponent(MobileRecordSetupSheet, { ...baseProps, open: true });
    const liveMeterEl = collectElements(
      openTree,
      (el) => el.type === LiveSetupInputMeter,
    )[0];
    expect(liveMeterEl).toBeDefined();

    // Mounting LiveSetupInputMeter starts the 90ms timer and clears it on unmount
    resetHookRuntime();
    renderComponent(
      liveMeterEl!.type as (p: Record<string, unknown>) => ReactNode,
      liveMeterEl!.props,
    );
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(activeIntervals[0]!.ms).toBe(90);

    resetHookRuntime();
    expect(clearIntervalSpy).toHaveBeenCalled();
    expect(activeIntervals).toHaveLength(0);
  });

  it('MobileRigJamDock skips 8 Hz liveRig subscription completely when setupOpen === false', () => {
    const fakeRecorder = {
      phase: 'idle',
      isRecording: false,
      isCountIn: false,
      isStopping: false,
      countInBeat: 0,
      getLiveStatus: () => mockPollStatus,
      subscribeLiveStatus: () => () => {},
      markers: [],
      lastSavedTake: null,
      clearLastSavedTake: vi.fn(),
      startRecording: vi.fn(),
      stopRecording: vi.fn(),
      discardRecording: vi.fn(),
      retryRecording: vi.fn(),
      addRiffMarker: vi.fn(),
    } as unknown as UseMobileRecorderReturn;

    const baseProps = {
      recorder: fakeRecorder,
      rigName: '5153',
      captureMode: 'rig_di' as const,
      onChangeCaptureMode: vi.fn(),
      setupOpen: false,
      onCloseSetup: vi.fn(),
      onStartRecording: vi.fn(),
      jamTakesCount: 0,
      onOpenRecordings: vi.fn(),
      reviewTake: null,
      onReviewTakeChange: vi.fn(),
      apiBaseUrl: null,
    };

    const closedTree = renderComponent(MobileRigJamDock, baseProps);
    // When setup sheet is closed, ZERO liveRig.subscribe calls!
    expect(liveRigSubscribeSpy).not.toHaveBeenCalled();
    const closedStatusCards = collectElements(
      closedTree,
      (el) => el.type === RigSetupLiveStatusCard,
    );
    expect(closedStatusCards).toHaveLength(0);

    // When setup sheet opens, RigSetupLiveStatusCard mounts and subscribes to liveRig
    const openTree = renderComponent(MobileRigJamDock, { ...baseProps, setupOpen: true });
    const openStatusCard = collectElements(
      openTree,
      (el) => el.type === RigSetupLiveStatusCard,
    )[0];
    expect(openStatusCard).toBeDefined();

    resetHookRuntime();
    renderComponent(
      openStatusCard!.type as (p: Record<string, unknown>) => ReactNode,
      openStatusCard!.props,
    );
    expect(liveRigSubscribeSpy).toHaveBeenCalledTimes(1);
  });

  it('MobileStemMixer passes stable callbacks to React.memo(MobileVerticalFader) so untouched stems keep strictly equal props', () => {
    expect(memoWrapped.has(MobileVerticalFader as unknown as object)).toBe(true);

    const baseData = createInitialPracticeData();
    const stableSaveMixPreset = vi.fn();
    hookRuntime.contextOverrides.set(PracticeContext, () => ({
      data: baseData,
      saveTrackMixPreset: stableSaveMixPreset,
    } as unknown as PracticeContextValue));

    const stems: StemMetadata[] = [
      {
        id: 'guitar',
        label: 'Guitar',
        group: 'guitar',
        filename: 'guitar.wav',
        format: 'wav',
        size_bytes: 1000,
        is_experimental: false,
        is_sub_stem: false,
        parent_stem: null,
      },
      {
        id: 'bass',
        label: 'Bass',
        group: 'bass',
        filename: 'bass.wav',
        format: 'wav',
        size_bytes: 1000,
        is_experimental: false,
        is_sub_stem: false,
        parent_stem: null,
      },
      {
        id: 'drums',
        label: 'Drums',
        group: 'drums',
        filename: 'drums.wav',
        format: 'wav',
        size_bytes: 1000,
        is_experimental: false,
        is_sub_stem: false,
        parent_stem: null,
      },
    ];
    const guitarState: TrackMixState = { volume: 1, isMuted: false, isSolo: false };
    const bassState: TrackMixState = { volume: 1, isMuted: false, isSolo: false };
    const drumsState: TrackMixState = { volume: 1, isMuted: false, isSolo: false };
    mockMixState = { guitar: guitarState, bass: bassState, drums: drumsState };

    const job: TrackJobRecord = {
      id: 'job-1',
      original_filename: 'Song.mp3',
      mode: 'fast_6stem',
      output_format: 'wav',
      split_guitar: false,
      status: 'completed',
      progress: 100,
      stage_message: 'Completed',
      error_message: null,
      stems,
      created_at: '2026-12-14T00:00:00Z',
      updated_at: '2026-12-14T00:00:00Z',
      duration_seconds: 120,
    };

    const mixerProps = {
      apiBaseUrl: 'http://127.0.0.1:8765',
      job,
      onBackToLibrary: vi.fn(),
    };

    const tree1 = renderComponent(MobileStemMixer, mixerProps);
    const faders1 = collectElements(tree1, (el) => el.type === MobileVerticalFader);
    expect(faders1).toHaveLength(3);

    // Update ONLY guitar volume (preserving bass & drums state references just like useMultiTrackAudio)
    mockMixState = {
      ...mockMixState,
      guitar: { ...guitarState, volume: 0.65 },
    };

    const tree2 = renderComponent(MobileStemMixer, mixerProps);
    const faders2 = collectElements(tree2, (el) => el.type === MobileVerticalFader);
    expect(faders2).toHaveLength(3);

    // Guitar fader changed; Bass & Drums faders have 100% shallow-equal props -> React.memo skips re-rendering them!
    expect(shallowPropsEqual(faders1[0]!.props, faders2[0]!.props)).toBe(false);
    expect(shallowPropsEqual(faders1[1]!.props, faders2[1]!.props)).toBe(true);
    expect(shallowPropsEqual(faders1[2]!.props, faders2[2]!.props)).toBe(true);

    // Verify MobileVerticalFader passes stemId to onVolumeChange/onToggleMute/onToggleSolo
    const onVol = vi.fn();
    const onMute = vi.fn();
    const onSolo = vi.fn();
    resetHookRuntime();
    const faderTree = renderComponent(MobileVerticalFader, {
      stem: stems[0]!,
      state: guitarState,
      isSilencedBySolo: false,
      onVolumeChange: onVol,
      onToggleMute: onMute,
      onToggleSolo: onSolo,
    });
    const rangeInput = collectElements(
      faderTree,
      (el) => el.type === 'input' && el.props.type === 'range',
    )[0]!;
    (rangeInput.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '0.75' },
    });
    expect(onVol).toHaveBeenCalledWith('guitar', 0.75);
  });
});
