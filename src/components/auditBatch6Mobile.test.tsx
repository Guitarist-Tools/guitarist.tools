import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDefaultSavedRigs } from '../domain/pedalboard';
import type { RecordingTake } from '../recordings/mobileRecordingTypes';
import { createInitialPracticeData } from '../state/storage';
import type { TrackJobRecord } from '../tracks/types';
import { en } from '../i18n/locales/en';
import { I18nContext, type I18nContextValue } from '../i18n/useI18n';
import { translateFromDict, type InterpolationVars } from '../i18n/loader';
import type { TranslationKey } from '../i18n/locales/en';

type EffectEntry = { deps?: readonly unknown[]; fn: () => void | (() => void); cleanup?: () => void };
type ElementLike = {
  type: unknown;
  props: { children?: unknown; [key: string]: unknown };
};

const rt = { slots: [] as unknown[], index: 0, effects: [] as EffectEntry[], effectIndex: 0, idCounter: 0 };
const depsChanged = (prev?: readonly unknown[], next?: readonly unknown[]) =>
  !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));

function resetRuntime() {
  for (const eff of rt.effects) eff.cleanup?.();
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

function getElementText(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) return node.map(getElementText).join('');
  const el = node as ElementLike;
  return getElementText(el.props?.children);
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

const mocks = {
  navigate: vi.fn(),
  guardAction: vi.fn((proceed: () => void) => proceed()),
  setGuard: vi.fn(),
  setCountInEnabled: vi.fn(),
  selectRigPreset: vi.fn(),
  setGlobalRigEnabled: vi.fn(),
  isPhone: false,
  practiceData: {
    ...createInitialPracticeData(),
    savedRigs: createDefaultSavedRigs(),
  },
};

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const readContext = (ctx: { _currentValue?: unknown }) => ctx._currentValue;
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useContext: readContext,
    use: readContext,
    useId: () => `b6-id-${rt.idCounter++}`,
    useEffectEvent: <T extends (...args: never[]) => unknown>(fn: T) => fn,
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
    selectRigPreset: mocks.selectRigPreset,
    setGlobalRigEnabled: mocks.setGlobalRigEnabled,
    saveTrackMixPreset: vi.fn(),
    setCountInEnabled: mocks.setCountInEnabled,
  }),
}));

const enT = (key: TranslationKey, vars?: InterpolationVars) => translateFromDict(en, key, vars);
vi.mock('../i18n/useI18n', async () => {
  const actual = await vi.importActual<typeof import('../i18n/useI18n')>('../i18n/useI18n');
  return {
    ...actual,
    useI18n: () => ({
      locale: 'en' as const,
      isLoadingLocale: false,
      setLocale: vi.fn(),
      t: enT,
    }),
  };
});

vi.mock('../hooks/useIsPhone', () => ({
  useIsPhone: () => mocks.isPhone,
}));

vi.mock('../audio/liveSongRigController', () => ({
  useLiveSongRig: () => ({
    activeRig: null,
    selectedRigId: null,
    isBypass: true,
    isLive: false,
    isConnecting: false,
    isNativeAvailable: false,
    awaitingHeadphones: false,
    error: null,
    loadError: null,
    latencyMs: null,
    confirmHeadphones: vi.fn(),
    selectBypass: vi.fn(),
    selectRig: vi.fn(async () => 'web'),
  }),
}));

vi.mock('../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => ({
    isDesktopApp: false,
    isMobileNativeApp: true,
    isTone3000Available: false,
    isTrackExtractionAvailable: false,
    inputShortLabel: 'Mic',
  }),
}));

vi.mock('../hooks/usePracticeActivityTracker', () => ({
  usePracticeActivityTracker: () => undefined,
}));

vi.mock('../recordings/mobileRecordingApi', () => ({
  deleteMobileRecording: vi.fn(async () => undefined),
  exportMobileRecording: vi.fn(),
  listMobileRecordings: vi.fn(async () => []),
  shareMobileRecording: vi.fn(),
  subscribeMobileRecordingsChanged: () => () => {},
  subscribeRecordingSyncProgress: async () => () => {},
  syncMobileRecordingToComputer: vi.fn(),
  trimMobileRecording: vi.fn(),
  updateMobileRecording: vi.fn(async () => ({})),
}));

vi.mock('../recordings/useMobileRecorder', () => ({
  useMobileRecorder: () => ({
    phase: 'idle',
    isRecording: false,
    isCountIn: false,
    isStopping: false,
    countInBeat: 0,
    markers: [],
    getLiveStatus: () => ({
      active: false,
      elapsedSec: 0,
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
    discardRecording: vi.fn(),
    retryRecording: vi.fn(),
    addRiffMarker: vi.fn(),
  }),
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
    countInState: null,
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
  }),
}));

vi.mock('../tracks/useTrackBeatMap', () => ({
  useTrackBeatMap: () => ({
    beatMap: null,
    effectiveBeats: [{
      time: 0, barIndex: 0, beatInBar: 1, beatsPerBar: 7, beatUnit: 8, isDownbeat: true, localBpm: 150.25,
    }],
    isAnalyzing: false,
    error: null,
  }),
}));

vi.mock('../tracks/useSongAutoBalance', () => ({
  useSongAutoBalance: () => ({ isAdjusting: false, notifyManualMasterChange: vi.fn() }),
}));

vi.mock('./layout/mobileImmersiveContext', () => ({
  useMobileImmersive: () => {},
}));

vi.mock('./layout/shortcutHelpContext', () => ({
  useScreenShortcuts: () => {},
  useOpenShortcutHelp: () => vi.fn(),
}));

import { LiveRigPicker } from './tracks/LiveRigPicker';
import { MobileTakesSheet } from './recordings/MobileTakesSheet';
import { MobileStemMixer } from './tracks/MobileStemMixer';
import { MobileClickSheet } from './tracks/MobileStemMixerSheets';

const SAMPLE_TAKE: RecordingTake = {
  id: 'take-b6-1',
  title: 'Take One',
  createdAtIso: '2026-12-16T00:00:00Z',
  source: 'song_take',
  captureMode: 'rig_mix',
  songId: 'song-1',
  songTitle: 'Neon Riff',
  songArtist: 'Band',
  songStartSec: 0,
  playbackRate: 1,
  rigName: 'Modern Metal',
  bpm: 120,
  durationSec: 12,
  sampleRate: 48_000,
  totalBytes: 512_000,
  starred: false,
  hasWet: true,
  hasDryDi: true,
  hasMix: true,
  wetPeaks: [0.3, 0.7],
  mixPeaks: [0.4, 0.8],
  markers: [],
  droppedFrames: 0,
  clipped: false,
  syncedToDesktop: false,
  syncedAtIso: null,
  sourceDeviceName: null,
};

const SAMPLE_JOB: TrackJobRecord = {
  id: 'song-1',
  original_filename: 'neon.mp3',
  song_title: 'Neon Riff',
  artist: 'Band',
  album: null,
  mode: 'fast_6stem',
  output_format: 'mp3',
  split_guitar: false,
  status: 'completed',
  progress: 100,
  stage_message: 'Completed',
  error_message: null,
  created_at: '2026-12-16T00:00:00Z',
  updated_at: '2026-12-16T00:00:01Z',
  duration_seconds: 120,
  stems: [],
  has_artwork: false,
  beat_map_status: 'ready',
  median_bpm: 120,
  dominant_beats_per_bar: 4,
  is_variable_tempo: false,
};

describe('Batch 6 AUD-025 Mobile Studio guards, confirmation resets, & count-in persistence', () => {
  beforeEach(() => {
    resetRuntime();
    mocks.navigate.mockClear();
    mocks.guardAction.mockReset().mockImplementation((proceed) => proceed());
    mocks.setCountInEnabled.mockClear();
    mocks.isPhone = false;
    mocks.practiceData = {
      ...createInitialPracticeData(),
      savedRigs: createDefaultSavedRigs(),
    };
  });

  afterEach(() => {
    resetRuntime();
  });

  it('LiveRigPicker guards navigation to /rig-builder on both desktop and phone views', () => {
    for (const phone of [false, true]) {
      resetRuntime();
      mocks.isPhone = phone;
      mocks.navigate.mockClear();
      mocks.guardAction.mockReset().mockImplementation(() => {
        // Hold navigation to verify direct navigate() is blocked when guard intervenes
      });
      const onClose = vi.fn();

      const tree = renderComponent(LiveRigPicker, { open: true, onClose });
      const targetText = phone ? en['songs.createOrEditRigs'] : en['songs.openRigBuilder'];
      const rigBuilderBtn = collectElements(tree).find(
        (el) => typeof el.props.onClick === 'function' && getElementText(el).includes(targetText),
      );
      expect(rigBuilderBtn).toBeDefined();

      (rigBuilderBtn!.props.onClick as () => void)();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(mocks.guardAction).toHaveBeenCalledTimes(1);
      expect(mocks.navigate).not.toHaveBeenCalled();

      mocks.guardAction.mock.calls[0]![0]();
      expect(mocks.navigate).toHaveBeenCalledWith('/rig-builder');
    }
  });

  it('MobileTakesSheet resets confirmDelete cleanly whenever open becomes false or reopens', () => {
    const onClose = vi.fn();
    const tree1 = renderComponent(MobileTakesSheet, {
      open: true,
      take: SAMPLE_TAKE,
      apiBaseUrl: null,
      onClose,
    });
    const deleteBtn1 = collectElements(tree1).find(
      (el) => el.type === 'button' && getElementText(el).includes(en['common.delete']),
    );
    expect(deleteBtn1).toBeDefined();

    // First tap enters confirmDelete state
    (deleteBtn1!.props.onClick as () => void)();
    const treeArmed = renderComponent(MobileTakesSheet, {
      open: true,
      take: SAMPLE_TAKE,
      apiBaseUrl: null,
      onClose,
    });
    const confirmBtn = collectElements(treeArmed).find(
      (el) => el.type === 'button' && getElementText(el).includes(en['recordings.confirm']),
    );
    expect(confirmBtn).toBeDefined();

    // Closing the sheet resets confirmDelete even when reopening the same take
    renderComponent(MobileTakesSheet, {
      open: false,
      take: SAMPLE_TAKE,
      apiBaseUrl: null,
      onClose,
    });
    const treeReopened = renderComponent(MobileTakesSheet, {
      open: true,
      take: SAMPLE_TAKE,
      apiBaseUrl: null,
      onClose,
    });
    expect(
      collectElements(treeReopened).some(
        (el) => el.type === 'button' && getElementText(el).includes(en['recordings.confirm']),
      ),
    ).toBe(false);
    expect(
      collectElements(treeReopened).some(
        (el) => el.type === 'button' && getElementText(el).includes(en['common.delete']),
      ),
    ).toBe(true);
  });

  it('MobileStemMixer persists countIn via setCountInEnabled and MobileClickSheet exposes aria-pressed', () => {
    const tree = renderComponent(MobileStemMixer, {
      apiBaseUrl: 'http://127.0.0.1:8765',
      job: SAMPLE_JOB,
      onBackToLibrary: vi.fn(),
    });

    const clickSheet = collectElements(tree).find((el) => el.type === MobileClickSheet);
    expect(clickSheet).toBeDefined();
    expect(clickSheet!.props.countInBars).toBe(1);
    const getBpm = clickSheet!.props.getBpm as () => number;
    expect(getBpm()).toBe(150.25);

    const onChangeCountIn = clickSheet!.props.onChangeCountIn as (bars: number) => void;
    onChangeCountIn(0);
    expect(mocks.setCountInEnabled).toHaveBeenCalledWith(false);

    onChangeCountIn(2);
    expect(mocks.setCountInEnabled).toHaveBeenCalledWith(true);

    // MobileClickSheet exposes aria-pressed on every Count-In pill inside role="group"
    const enCtx: I18nContextValue = {
      locale: 'en',
      isLoadingLocale: false,
      setLocale: () => {},
      t: enT,
    };
    const html = renderToStaticMarkup(
      <I18nContext.Provider value={enCtx}>
        <MobileClickSheet
          open
          getBpm={getBpm}
          subscribeTime={() => () => {}}
          hasBeatMap
          metronome={{
            enabled: false,
            volume: 0.7,
            soundType: 'woodblock',
            subdivision: 1,
            accentDownbeat: true,
          }}
          countInBars={1}
          onToggleClick={() => undefined}
          onChangeSound={() => undefined}
          onChangeVolume={() => undefined}
          onChangeCountIn={() => undefined}
          onClose={() => undefined}
        />
      </I18nContext.Provider>,
    );
    expect(html).toContain('Metronome · 150 BPM');
    expect(html).toContain(`aria-label="${en['metronome.sound']}"`);
    expect(html).toContain('Bell');
    expect(html).toContain(`role="group" aria-label="${en['songs.countInLabel']}"`);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Off</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>1 bar</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>2 bars</);
  });
});
