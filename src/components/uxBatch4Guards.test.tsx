import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankTabDocument } from '../domain/tabBuilder';
import { createDefaultPedalboard } from '../domain/pedalboard';
import { en } from '../i18n/locales/en';
import { createInitialPracticeData } from '../state/storage';
import type { UnsavedNavigationGuard } from '../state/navigationGuard';
import type { TrackJobRecord } from '../tracks/types';

type EffectEntry = { deps?: readonly unknown[]; fn: () => void | (() => void); cleanup?: () => void };
type ElementLike = {
  type: unknown;
  props: { children?: unknown; [key: string]: unknown };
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
    if (el.props.footer) collectElements(el.props.footer, out);
    if (el.props.actions) collectElements(el.props.actions, out);
  }
  return out;
}

function renderComponent<P>(Component: (props: P) => ReactNode, props: P): ReactNode {
  rt.index = 0;
  rt.effectIndex = 0;
  const tree = Component(props);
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

const mocks = {
  navigate: vi.fn(),
  setGuard: vi.fn<(guard: UnsavedNavigationGuard | null, ownerKey?: string) => void>(),
  guardAction: vi.fn((proceed: () => void) => proceed()),
  practiceData: createInitialPracticeData(),
  playAlongStatus: 'idle' as 'idle' | 'recording' | 'saving',
  playAlongResetPreview: vi.fn(),
  mobileRecRecording: false,
  mobileRecStopping: false,
  mobileRecDiscard: vi.fn(async () => {}),
  saveRigPreset: vi.fn(),
};

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useId: () => `test-id-${rt.idCounter++}`,
    useEffectEvent: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useRef: <T,>(init: T) => {
      const idx = rt.index++;
      if (!(idx in rt.slots)) rt.slots[idx] = { current: init };
      return rt.slots[idx] as { current: T };
    },
    useState: <T,>(init: T | (() => T)) => {
      const slots = rt.slots;
      const idx = rt.index++;
      if (!(idx in slots)) slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      const setState = (next: T | ((prev: T) => T)) => {
        slots[idx] = typeof next === 'function' ? (next as (prev: T) => T)(slots[idx] as T) : next;
      };
      return [slots[idx] as T, setState] as const;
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
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const idx = rt.effectIndex++;
      const prev = rt.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        rt.effects[idx] = { deps, fn, cleanup: undefined };
      }
    },
  };
});

vi.mock('react-router-dom', () => ({
  Link: (props: Record<string, unknown>) => ({ type: 'a', props }),
  useNavigate: () => mocks.navigate,
}));

vi.mock('../state/navigationGuard', () => ({
  useNavigationGuard: () => ({
    hasDirtyGuard: false,
    setGuard: mocks.setGuard,
    guardAction: mocks.guardAction,
  }),
}));

vi.mock('../state/store', () => ({
  usePractice: () => ({
    data: mocks.practiceData,
    setPedalboard: vi.fn(),
    selectRigPreset: vi.fn(),
    setGlobalRigEnabled: vi.fn(),
    saveRigPreset: mocks.saveRigPreset,
    deleteRigPreset: vi.fn(),
    setCountInEnabled: vi.fn(),
    setMetronomeSound: vi.fn(),
    setMetronomeSubdivision: vi.fn(),
    updateExercisePrefs: vi.fn(),
    updateTrackStudioPrefs: vi.fn(),
    saveTrackMixPreset: vi.fn(),
    saveSongPracticeMap: vi.fn(),
  }),
}));

const stableMockT = (key: keyof typeof en) => en[key];
const stableMockSetLocale = vi.fn();

vi.mock('../i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en' as const,
    isLoadingLocale: false,
    setLocale: stableMockSetLocale,
    t: stableMockT,
  }),
}));

vi.mock('../state/useWorkspaceMode', () => ({
  useWorkspaceMode: () => ({
    instrument: { id: 'guitar' },
    state: { instrument: 'guitar', profile: 'classic' },
    profile: { id: 'classic' },
  }),
}));

vi.mock('../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => ({
    isDesktopApp: true,
    isMobileNativeApp: false,
    isTone3000Available: false,
    isTrackExtractionAvailable: true,
    inputShortLabel: 'Interface',
  }),
}));

vi.mock('../audio/guitarSynth', async () => {
  const actual = await vi.importActual<typeof import('../audio/guitarSynth')>('../audio/guitarSynth');
  class FakeTabPlaybackEngine {
    configure = vi.fn();
    dispose = vi.fn();
    stop = vi.fn();
    start = vi.fn();
    setLoop = vi.fn();
    prepareAudio = vi.fn();
    auditionSample = vi.fn();
    auditionCleanChord = vi.fn();
    auditionMetalRiff = vi.fn();
    auditionBassGroove = vi.fn();
  }
  return { ...actual, TabPlaybackEngine: FakeTabPlaybackEngine };
});

vi.mock('../state/useLivePitch', () => ({
  useLivePitch: () => ({ isRunning: false, stop: vi.fn(), start: vi.fn(), pitch: null, error: null }),
}));

vi.mock('../hooks/usePracticeActivityTracker', () => ({
  usePracticeActivityTracker: () => {},
}));

vi.mock('../hooks/useIsPhone', () => ({
  useIsPhone: () => false,
}));

vi.mock('./layout/shortcutHelpContext', () => ({
  useScreenShortcuts: () => {},
  useOpenShortcutHelp: () => vi.fn(),
}));

vi.mock('../tracks/usePlayAlongRecorder', () => ({
  usePlayAlongRecorder: () => ({
    status: mocks.playAlongStatus,
    recordingMode: 'audio',
    monitorGuitar: false,
    resetPreview: mocks.playAlongResetPreview,
    getElapsedSec: () => 0,
    subscribeElapsed: () => () => {},
  }),
}));

vi.mock('../recordings/useMobileRecorder', () => ({
  useMobileRecorder: () => ({
    phase: mocks.mobileRecRecording ? 'recording' : 'idle',
    isRecording: mocks.mobileRecRecording,
    isCountIn: false,
    isStopping: mocks.mobileRecStopping,
    countInBeat: 0,
    markers: [],
    getLiveStatus: () => ({
      active: mocks.mobileRecRecording,
      elapsedSec: 5,
      sampleRate: 48_000,
      framesCaptured: 0,
      droppedFrames: 0,
      wetPeak: 0,
      dryPeak: 0,
      clipped: false,
      recentPeaks: [],
    }),
    subscribeLiveStatus: () => () => {},
    startRecording: vi.fn(),
    stopRecording: vi.fn(),
    discardRecording: mocks.mobileRecDiscard,
    retryRecording: vi.fn(),
    addRiffMarker: vi.fn(),
  }),
}));

vi.mock('./recordings/useRigJamRecorder', () => ({
  useRigJamRecorder: () => ({
    recorder: {
      phase: mocks.mobileRecRecording ? 'recording' : 'idle',
      isRecording: mocks.mobileRecRecording,
      isCountIn: false,
      isStopping: mocks.mobileRecStopping,
      getLiveStatus: () => ({
        active: mocks.mobileRecRecording,
        elapsedSec: 5,
        sampleRate: 48_000,
        framesCaptured: 0,
        droppedFrames: 0,
        wetPeak: 0,
        dryPeak: 0,
        clipped: false,
        recentPeaks: [],
      }),
      subscribeLiveStatus: () => () => {},
      discardRecording: mocks.mobileRecDiscard,
      stopRecording: vi.fn(),
    },
    captureMode: 'rig_di',
    setCaptureMode: vi.fn(),
    jamTakesCount: 0,
    reviewTake: null,
    setReviewTake: vi.fn(),
    startJam: vi.fn(),
  }),
}));

vi.mock('../audio/liveSongRigController', () => ({
  useLiveSongRig: () => ({ activeRig: null, isLive: false, isNativeAvailable: false }),
}));

vi.mock('../recordings/mobileRecordingMath', () => ({
  isMobileRecordingEnabled: () => false,
}));

vi.mock('../state/tabLibraryDb', () => ({
  useTabLibrary: () => ({ library: { tabs: [] } }),
}));

vi.mock('../tracks/useMultiTrackAudio', () => ({
  useMultiTrackAudio: () => ({
    isPlaying: false,
    isLoading: false,
    loadError: null,
    duration: 120,
    currentTime: 0,
    masterVolume: 1,
    playbackRate: 1,
    loopPass: 1,
    guitarMode: 'combined',
    hasSplitGuitar: false,
    mixState: {},
    waveforms: {},
    play: vi.fn(),
    stop: vi.fn(),
    seek: vi.fn(),
    togglePlay: vi.fn(),
    setMasterVolume: vi.fn(),
    setPlaybackRate: vi.fn(),
    setVolume: vi.fn(),
    toggleMute: vi.fn(),
    toggleSolo: vi.fn(),
    setGuitarMode: vi.fn(),
    getCurrentTime: () => 0,
    subscribeTime: () => () => {},
    getMasterRms: () => 0,
    ensureAudioOutputBus: vi.fn(),
  }),
}));

vi.mock('../tracks/useTrackBeatMap', () => ({
  useTrackBeatMap: () => ({ beatMap: null, effectiveBeats: [], isAnalyzing: false, error: null }),
}));

vi.mock('../tracks/useSongAutoBalance', () => ({
  useSongAutoBalance: () => ({ isAdjusting: false, notifyManualMasterChange: vi.fn() }),
}));

vi.mock('../tracks/useSyncedTabAlignment', () => ({
  useSyncedTabAlignment: () => ({ activeSync: null, isSyncing: false, error: null }),
}));

vi.mock('./layout/mobileImmersiveContext', () => ({
  useMobileImmersive: () => {},
}));

import { PedalboardModal } from './tabs/PedalboardModal';
import { TabBuilderEditor } from './tabBuilder/TabBuilderEditor';
import { RigDesktopRecorderHost, type RigDesktopRecorderHostProps } from './rig/RigDesktopRecorderHost';
import RigBuilderPage from '../pages/RigBuilderPage';
import { StemMixer } from './tracks/StemMixer';
import { MobileStemMixer } from './tracks/MobileStemMixer';

function makeJob(): TrackJobRecord {
  return {
    id: 'song-rec-1',
    original_filename: 'demo.mp3',
    song_title: 'Demo Song',
    artist: 'Band',
    album: null,
    mode: 'fast_6stem',
    output_format: 'mp3',
    split_guitar: false,
    status: 'completed',
    progress: 100,
    stage_message: 'Completed',
    error_message: null,
    created_at: '2026-12-13T00:00:00Z',
    updated_at: '2026-12-13T00:00:01Z',
    duration_seconds: 120,
    stems: [],
    has_artwork: false,
    beat_map_status: 'ready',
    median_bpm: 120,
    dominant_beats_per_bar: 4,
    is_variable_tempo: false,
  };
}

describe('Batch 4 navigation guards and Beat Annotation modal', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origElement = globalThis.Element;

  beforeEach(() => {
    resetRuntime();
    mocks.navigate.mockClear();
    mocks.setGuard.mockClear();
    mocks.guardAction.mockReset().mockImplementation((proceed) => proceed());
    mocks.practiceData = createInitialPracticeData();
    mocks.playAlongStatus = 'idle';
    mocks.playAlongResetPreview.mockClear();
    mocks.mobileRecRecording = false;
    mocks.mobileRecStopping = false;
    mocks.mobileRecDiscard.mockClear();
    mocks.saveRigPreset.mockClear();

    Object.defineProperty(globalThis, 'window', {
      value: {
        prompt: vi.fn(() => {
          throw new Error('window.prompt must never be called');
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        requestAnimationFrame: (cb: FrameRequestCallback) => {
          cb(0);
          return 1;
        },
        cancelAnimationFrame: vi.fn(),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        queueMicrotask: (cb: () => void) => cb(),
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { getElementById: vi.fn(() => ({ focus: vi.fn() })) },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'Element', {
      value: class FakeElement {},
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    unmountCurrentComponent();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'Element', { value: origElement, configurable: true, writable: true });
  });

  it('AUD-020: TabBuilderEditor opens localized ModalDialog for beat annotation (never window.prompt), saves, and clears', () => {
    const doc = createBlankTabDocument('Annotation Test');
    let bars = doc.bars;
    const onChangeBars = vi.fn((nextBars) => {
      bars = nextBars;
    });
    const renderEditor = () => {
      const outer = TabBuilderEditor({
        bars,
        bpm: 120,
        onChangeBars,
        onChangeBpm: vi.fn(),
      }) as ElementLike;
      return renderComponent(outer.type as (p: unknown) => ReactNode, outer.props);
    };

    const tree1 = renderEditor();
    const canvas = collectElements(tree1).find((el) => typeof el.props.onKeyDown === 'function' && el.props.bars);
    expect(canvas).toBeDefined();

    // Shift+T opens ModalDialog instead of calling window.prompt
    (canvas!.props.onKeyDown as (e: unknown) => void)({
      key: 'T',
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: vi.fn(),
      target: { tagName: 'DIV', isContentEditable: false },
      nativeEvent: {
        code: 'KeyT',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        defaultPrevented: false,
        isComposing: false,
      },
    });
    expect(window.prompt).not.toHaveBeenCalled();

    const tree2 = renderEditor();
    const modal = collectElements(tree2).find(
      (el) => el.props.title === en['tabs.beatAnnotationTitle'],
    );
    expect(modal?.props.open).toBe(true);

    const input = collectElements(modal).find((el) => el.type === 'input');
    const form = collectElements(modal).find((el) => el.type === 'form');
    (input!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Palm mute' },
    });
    const tree3 = renderEditor();
    const form3 = collectElements(tree3).find((el) => el.type === 'form');
    (form3!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: vi.fn(),
    });
    expect(form).toBeDefined();
    expect(bars[0]!.columns[0]!.annotation).toBe('Palm mute');

    // Re-open, clear text, and save -> clears annotation
    const tree4 = renderEditor();
    const canvas4 = collectElements(tree4).find((el) => typeof el.props.onKeyDown === 'function' && el.props.bars);
    (canvas4!.props.onKeyDown as (e: unknown) => void)({
      key: 'T',
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: vi.fn(),
      target: { tagName: 'DIV', isContentEditable: false },
      nativeEvent: {
        code: 'KeyT',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        defaultPrevented: false,
        isComposing: false,
      },
    });
    const tree5 = renderEditor();
    const input5 = collectElements(tree5).find((el) => el.type === 'input' && el.props.value === 'Palm mute');
    (input5!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '   ' },
    });
    const tree6 = renderEditor();
    const form6 = collectElements(tree6).find((el) => el.type === 'form');
    (form6!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: vi.fn(),
    });
    expect(bars[0]!.columns[0]!.annotation).toBeUndefined();
  });

  it('AUD-021: PedalboardModal routes "Open Full Rig Builder" through guardAction before navigating', () => {
    const onClose = vi.fn();
    mocks.guardAction.mockImplementationOnce(() => {
      // Simulate dirty guard holding navigation
    });

    const tree = renderComponent(PedalboardModal, {
      open: true,
      board: createDefaultPedalboard(),
      namStatus: { state: 'idle' },
      onChange: vi.fn(),
      onAuditionClean: vi.fn(),
      onAuditionRiff: vi.fn(),
      onClose,
    });

    const link = collectElements(tree).find((el) => el.props.to === '/rig-builder');
    expect(link).toBeDefined();

    const preventDefault = vi.fn();
    (link!.props.onClick as (e: Record<string, unknown>) => void)({
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault,
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.guardAction).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();

    // Executing the guarded callback navigates to /rig-builder
    const guardedCallback = mocks.guardAction.mock.calls[0]![0];
    guardedCallback();
    expect(mocks.navigate).toHaveBeenCalledWith('/rig-builder');
  });

  it('AUD-022 & AUD-027: RigBuilderPage disables onSave while recording and guards JSON import when dirty', () => {
    mocks.playAlongStatus = 'recording';
    const initialTree = renderComponent(RigBuilderPage, {});

    // Open the lazy Desktop recorder panel so RigDesktopRecorderHost mounts and reports active recording
    const recordBtn = collectElements(initialTree).find(
      (el) => el.props.title === en['rig.openRecorderTitle'],
    );
    expect(recordBtn).toBeDefined();
    (recordBtn!.props.onClick as () => void)();

    const openTree = renderComponent(RigBuilderPage, {});
    const hostEl = collectElements(openTree).find(
      (el) =>
        typeof el.props.onRecordingActiveChange === 'function' &&
        typeof el.props.onRecorderStateChange === 'function',
    );
    expect(hostEl).toBeDefined();

    // Run RigDesktopRecorderHost in an isolated hook snapshot so its effects feed RigBuilderPage callbacks
    const savedSlots = rt.slots;
    const savedIndex = rt.index;
    const savedEffects = rt.effects;
    const savedEffectIndex = rt.effectIndex;
    resetRuntime();
    renderComponent(RigDesktopRecorderHost, hostEl!.props as unknown as RigDesktopRecorderHostProps);
    rt.slots = savedSlots;
    rt.index = savedIndex;
    rt.effects = savedEffects;
    rt.effectIndex = savedEffectIndex;

    const tree = renderComponent(RigBuilderPage, {});
    const lastGuard = mocks.setGuard.mock.calls.at(-1)?.[0];
    expect(lastGuard).toBeTruthy();
    expect(lastGuard?.onSave).toBeNull();
    expect(lastGuard?.title).toBe(en['guard.recordingTitle']);

    // JSON import while dirty routes through guardAction before reading/importing file
    mocks.guardAction.mockClear().mockImplementationOnce(() => {});
    const fileInput = collectElements(tree).find((el) => el.type === 'input' && el.props.type === 'file');
    expect(fileInput).toBeDefined();
    const fakeFile = { text: vi.fn(async () => '{}') } as unknown as File;
    (fileInput!.props.onChange as (e: unknown) => void)({
      target: { files: [fakeFile], value: 'rig.json' },
    });
    expect(mocks.guardAction).toHaveBeenCalledTimes(1);
    expect(fakeFile.text).not.toHaveBeenCalled();

    // Discarding via guard resets and closes the desktop recorder cleanly
    lastGuard?.onDiscard?.();
    expect(mocks.playAlongResetPreview).toHaveBeenCalledTimes(1);
  });

  it('AUD-022: StemMixer and MobileStemMixer register keyed recording guards without churning on recorder ticks', () => {
    // 1. Desktop StemMixer
    mocks.playAlongStatus = 'recording';
    const onBackDesktop = vi.fn();
    mocks.guardAction.mockImplementationOnce(() => {});
    const stemTree = renderComponent(StemMixer, {
      apiBaseUrl: 'http://127.0.0.1:8765',
      job: makeJob(),
      onBackToLibrary: onBackDesktop,
    });
    const desktopCall = mocks.setGuard.mock.calls.at(-1);
    expect(desktopCall?.[1]).toBe('stem-mixer-recording');
    expect(desktopCall?.[0]?.isDirty).toBe(true);
    expect(desktopCall?.[0]?.onSave).toBeNull();
    expect(desktopCall?.[0]?.title).toBe(en['guard.recordingTitle']);

    // Re-rendering with a fresh recorder object literal (15 Hz status poll) must not churn setGuard
    const desktopCallsBeforeRerender = mocks.setGuard.mock.calls.length;
    renderComponent(StemMixer, {
      apiBaseUrl: 'http://127.0.0.1:8765',
      job: makeJob(),
      onBackToLibrary: onBackDesktop,
    });
    expect(mocks.setGuard).toHaveBeenCalledTimes(desktopCallsBeforeRerender);

    const backBtn = collectElements(stemTree).find((el) => el.props.children === 'Back to Songs');
    expect(backBtn).toBeDefined();
    (backBtn!.props.onClick as () => void)();
    expect(mocks.guardAction).toHaveBeenCalledTimes(1);
    expect(onBackDesktop).not.toHaveBeenCalled();

    unmountCurrentComponent();
    mocks.setGuard.mockClear();
    mocks.guardAction.mockReset().mockImplementationOnce(() => {});

    // 2. MobileStemMixer
    mocks.mobileRecRecording = true;
    const onBackMobile = vi.fn();
    const mobileTree = renderComponent(MobileStemMixer, {
      apiBaseUrl: 'http://127.0.0.1:8765',
      job: makeJob(),
      onBackToLibrary: onBackMobile,
    });
    const mobileCall = mocks.setGuard.mock.calls.at(-1);
    expect(mobileCall?.[1]).toBe('stem-mixer-recording');
    expect(mobileCall?.[0]?.isDirty).toBe(true);
    expect(mobileCall?.[0]?.onSave).toBeNull();
    expect(mobileCall?.[0]?.title).toBe(en['guard.recordingTitle']);

    const mobileCallsBeforeRerender = mocks.setGuard.mock.calls.length;
    renderComponent(MobileStemMixer, {
      apiBaseUrl: 'http://127.0.0.1:8765',
      job: makeJob(),
      onBackToLibrary: onBackMobile,
    });
    expect(mocks.setGuard).toHaveBeenCalledTimes(mobileCallsBeforeRerender);

    const mobileBackBtn = collectElements(mobileTree).find(
      (el) => el.type === 'button' && el.props['aria-label'] === en['songs.backToSongs'],
    );
    expect(mobileBackBtn).toBeDefined();
    (mobileBackBtn!.props.onClick as () => void)();
    expect(mocks.guardAction).toHaveBeenCalledTimes(1);
    expect(onBackMobile).not.toHaveBeenCalled();
  });
});
