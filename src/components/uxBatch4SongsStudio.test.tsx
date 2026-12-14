import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../i18n/locales/en';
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
    if (el.props.leading) collectElements(el.props.leading, out);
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

const navState = {
  searchParams: new URLSearchParams(),
  calls: [] as Array<{ params: string; replace?: boolean }>,
  setSearchParams: vi.fn((next: URLSearchParams, opts?: { replace?: boolean }) => {
    navState.searchParams = new URLSearchParams(next);
    navState.calls.push({ params: navState.searchParams.toString(), replace: opts?.replace });
  }),
};

const apiMocks = {
  capabilities: { isTrackExtractionAvailable: true, isMobileNativeApp: false },
  getTracksEngineStatus: vi.fn(),
  startTracksEngine: vi.fn(),
  setupTracksEngine: vi.fn(),
  fetchTracksHealth: vi.fn(),
  listTrackJobs: vi.fn(),
  getTrackJob: vi.fn(),
  deleteTrackJob: vi.fn(),
  subscribeToTrackJob: vi.fn(),
  subscribeTracksSetupLogs: vi.fn(async () => () => {}),
  showAppToast: vi.fn(),
};

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    memo: <T,>(c: T) => c,
    useId: () => `test-id-${rt.idCounter++}`,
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
  useSearchParams: () => [navState.searchParams, navState.setSearchParams] as const,
}));

vi.mock('../audio/runtimeCapabilities', () => ({
  getRuntimeCapabilities: () => apiMocks.capabilities,
}));

vi.mock('../audio/liveSongRigController', () => ({
  useLiveSongRig: () => ({ activeRig: null, isLive: false }),
}));

vi.mock('../state/store', () => ({
  usePractice: () => ({ data: { savedRigs: [] } }),
}));

vi.mock('../i18n/useI18n', () => ({
  useI18n: () => ({
    locale: 'en' as const,
    isLoadingLocale: false,
    setLocale: vi.fn(),
    t: (key: keyof typeof en) => en[key],
  }),
}));

vi.mock('../tracks/tracksApi', () => ({
  deleteTrackJob: (...args: unknown[]) => apiMocks.deleteTrackJob(...args),
  deleteTrackJobArtwork: vi.fn(),
  fetchTracksHealth: (...args: unknown[]) => apiMocks.fetchTracksHealth(...args),
  getTrackJob: (...args: unknown[]) => apiMocks.getTrackJob(...args),
  getTracksEngineStatus: (...args: unknown[]) => apiMocks.getTracksEngineStatus(...args),
  listAllTrackJobs: (...args: unknown[]) => apiMocks.listTrackJobs(...args),
  listTrackJobs: (...args: unknown[]) => apiMocks.listTrackJobs(...args),
  reseparateTrackJob: vi.fn(),
  setupTracksEngine: (...args: unknown[]) => apiMocks.setupTracksEngine(...args),
  startTracksEngine: (...args: unknown[]) => apiMocks.startTracksEngine(...args),
  subscribeToTrackJob: (...args: unknown[]) => apiMocks.subscribeToTrackJob(...args),
  subscribeTracksSetupLogs: () => apiMocks.subscribeTracksSetupLogs(),
  updateTrackJobMetadata: vi.fn(),
  uploadTrackForExtraction: vi.fn(),
  uploadTrackJobArtwork: vi.fn(),
}));

vi.mock('../tracks/songsLibraryCache', () => ({
  readSongsLibraryCache: () => ({
    engineStatus: { running: true, apiUrl: 'http://127.0.0.1:8765', pythonReady: true, nativeDecoderReady: true },
    health: { accelerator: 'MPS' },
    jobs: [],
    hasLoadedFromEngine: false,
  }),
  writeSongsEngineSnapshot: vi.fn(),
  writeSongsLibraryJobs: vi.fn(),
}));

vi.mock('../components/ui/AppToast', () => ({
  showAppToast: (opts: unknown) => apiMocks.showAppToast(opts),
}));

vi.mock('../components/tracks/StemMixer', () => ({
  StemMixer: (props: Record<string, unknown>) => ({ type: 'StemMixerStub', props }),
}));

vi.mock('../components/tracks/TrackJobProgress', () => ({
  TrackJobProgress: (props: Record<string, unknown>) => ({ type: 'TrackJobProgressStub', props }),
}));

vi.mock('../components/tracks/TrackLibraryView', () => ({
  TrackLibraryView: (props: Record<string, unknown>) => ({ type: 'TrackLibraryViewStub', props }),
}));

vi.mock('../components/tracks/MobileStemMixer', () => ({
  MobileStemMixer: (props: Record<string, unknown>) => ({ type: 'MobileStemMixerStub', props }),
}));

vi.mock('../recordings/mobileRecordingMath', () => ({
  countTakesBySongId: () => new Map<string, number>(),
  isMobileRecordingEnabled: () => false,
}));

vi.mock('../recordings/mobileRecordingApi', () => ({
  listMobileRecordings: vi.fn(async () => []),
  subscribeMobileRecordingsChanged: () => () => {},
}));

vi.mock('../sync/syncApi', () => ({
  applySyncedSongUpdate: (prev: TrackJobRecord[]) => prev,
  deleteSyncedSong: vi.fn(),
  getDeviceSyncStatus: vi.fn(async () => null),
  SYNC_SONGS_UPDATED_EVENT: 'sync:songs',
}));

import TrackExtractionPage from '../pages/TrackExtractionPage';
import { MobileSongsStudio } from './tracks/MobileSongsStudio';

function makeJob(id: string, status: TrackJobRecord['status'] = 'completed'): TrackJobRecord {
  return {
    id,
    original_filename: `${id}.mp3`,
    song_title: `Song ${id}`,
    artist: 'Band',
    album: null,
    mode: 'fast_6stem',
    output_format: 'mp3',
    split_guitar: false,
    status,
    progress: status === 'completed' ? 100 : 40,
    stage_message: status === 'completed' ? 'Completed' : 'Separating',
    error_message: null,
    created_at: '2026-12-13T00:00:00Z',
    updated_at: '2026-12-13T00:00:01Z',
    duration_seconds: 180,
    stems: [],
    has_artwork: false,
    beat_map_status: 'ready',
    median_bpm: 120,
    dominant_beats_per_bar: 4,
    is_variable_tempo: false,
  };
}

function renderDesktopStudio(): ReactNode {
  const outer = TrackExtractionPage() as ElementLike;
  return renderComponent(outer.type as () => ReactNode, {});
}

describe('Batch 4 Songs Studio: URL history sync, delete error toast, and SSE recovery', () => {
  const origWindow = globalThis.window;

  beforeEach(() => {
    vi.useFakeTimers();
    resetRuntime();
    navState.searchParams = new URLSearchParams();
    navState.calls = [];
    navState.setSearchParams.mockClear();
    apiMocks.capabilities = { isTrackExtractionAvailable: true, isMobileNativeApp: false };
    apiMocks.getTracksEngineStatus.mockResolvedValue({
      running: true,
      apiUrl: 'http://127.0.0.1:8765',
      pythonReady: true,
      nativeDecoderReady: true,
    });
    apiMocks.fetchTracksHealth.mockResolvedValue({ accelerator: 'MPS' });
    apiMocks.listTrackJobs.mockResolvedValue([makeJob('job-1', 'completed')]);
    apiMocks.getTrackJob.mockReset();
    apiMocks.deleteTrackJob.mockReset();
    apiMocks.subscribeToTrackJob.mockReset();
    apiMocks.showAppToast.mockClear();

    Object.defineProperty(globalThis, 'window', {
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    unmountCurrentComponent();
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
  });

  it('AUD-023 & AUD-024: Desktop Songs Studio pushes ?song= history, deep-links, cleans invalid ?song=, and toasts delete failures', async () => {
    apiMocks.deleteTrackJob.mockRejectedValueOnce(new Error('Disk permission denied'));

    renderDesktopStudio();
    await vi.advanceTimersByTimeAsync(0);

    const tree = renderDesktopStudio();
    const lib = collectElements(tree).find(
      (el) => typeof el.props.onOpenTrack === 'function' && typeof el.props.onRequestDeleteJob === 'function',
    );
    expect(lib).toBeDefined();

    // Opening a track pushes ?song=job-1 (replace: false)
    (lib!.props.onOpenTrack as (id: string) => void)('job-1');
    expect(navState.calls.at(-1)).toEqual({ params: 'song=job-1', replace: false });

    // Triggering delete error surfaces danger toast instead of hidden uploadError
    (lib!.props.onRequestDeleteJob as (job: TrackJobRecord) => void)(makeJob('job-1'));
    const confirmTree = renderDesktopStudio();
    const deleteBtn = collectElements(confirmTree).find(
      (el) => el.props.children === en['songs.deleteStems'],
    );
    expect(deleteBtn).toBeDefined();
    await (deleteBtn!.props.onClick as () => Promise<void>)();

    expect(apiMocks.showAppToast).toHaveBeenCalledWith({
      tone: 'danger',
      message: 'Disk permission denied',
    });

    // Invalid ?song= param is cleaned with replace: true once hydrated
    navState.searchParams = new URLSearchParams('song=missing-id');
    renderDesktopStudio();
    expect(navState.calls.at(-1)).toEqual({ params: '', replace: true });
  });

  it('AUD-029: Desktop Songs Studio reconnects after SSE drop, cancels pending timers on unmount, and falls back to polling after 5 attempts', async () => {
    const activeJob = makeJob('job-active', 'separating_instruments');
    const completedJob = makeJob('job-active', 'completed');
    apiMocks.listTrackJobs.mockResolvedValue([activeJob]);
    navState.searchParams = new URLSearchParams('song=job-active');

    const errorCallbacks: Array<() => void> = [];
    const unsubFns: Array<ReturnType<typeof vi.fn>> = [];
    apiMocks.subscribeToTrackJob.mockImplementation(
      (_url: string, _id: string, _onUpdate: (j: TrackJobRecord) => void, onError: () => void) => {
        errorCallbacks.push(onError);
        const unsub = vi.fn();
        unsubFns.push(unsub);
        return unsub;
      },
    );
    apiMocks.getTrackJob.mockResolvedValue({ ...activeJob, progress: 55 });

    // 1. Mount and drive 5 consecutive SSE drops -> 5 backoff reconnects (2s, 4s, 8s, 10s, 10s), then 6th drop enters 2s polling fallback
    renderDesktopStudio();
    await vi.advanceTimersByTimeAsync(0);
    renderDesktopStudio();
    expect(apiMocks.subscribeToTrackJob).toHaveBeenCalledTimes(1);

    const delays = [2_000, 4_000, 8_000, 10_000, 10_000];
    for (let i = 0; i < delays.length; i += 1) {
      errorCallbacks[i]!();
      await vi.advanceTimersByTimeAsync(0);
      expect(unsubFns[i]).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(delays[i]!);
      expect(apiMocks.subscribeToTrackJob).toHaveBeenCalledTimes(i + 2);
    }

    // 6th error exhausts reconnect attempts and transitions to steady 2s polling (no 7th SSE subscribe)
    const pollsBeforeFallback = apiMocks.getTrackJob.mock.calls.length;
    errorCallbacks[5]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(apiMocks.getTrackJob).toHaveBeenCalledTimes(pollsBeforeFallback + 1);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(apiMocks.subscribeToTrackJob).toHaveBeenCalledTimes(6);
    expect(apiMocks.getTrackJob).toHaveBeenCalledTimes(pollsBeforeFallback + 2);

    // Next fallback poll returns completed -> polling stops permanently
    apiMocks.getTrackJob.mockResolvedValueOnce(completedJob);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(apiMocks.getTrackJob).toHaveBeenCalledTimes(pollsBeforeFallback + 3);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(apiMocks.getTrackJob).toHaveBeenCalledTimes(pollsBeforeFallback + 3);

    // 2. Unmounting while a reconnect timer is pending cancels the timer cleanly
    unmountCurrentComponent();
    apiMocks.subscribeToTrackJob.mockClear();
    apiMocks.getTrackJob.mockReset().mockResolvedValue({ ...activeJob, progress: 70 });
    errorCallbacks.length = 0;

    renderDesktopStudio();
    await vi.advanceTimersByTimeAsync(0);
    renderDesktopStudio();
    expect(apiMocks.subscribeToTrackJob).toHaveBeenCalledTimes(1);

    errorCallbacks[0]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(apiMocks.getTrackJob).toHaveBeenCalledTimes(1);

    unmountCurrentComponent();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(apiMocks.subscribeToTrackJob).toHaveBeenCalledTimes(1);
    expect(apiMocks.getTrackJob).toHaveBeenCalledTimes(1);
  });

  it('AUD-023: MobileSongsStudio pushes history (replace: false) when opening a song', () => {
    const song = makeJob('mob-1', 'completed');
    const tree = renderComponent(MobileSongsStudio, {
      previewJobs: [song],
      previewApiBaseUrl: 'http://127.0.0.1:8765',
    });
    const openBtn = collectElements(tree).find(
      (el) => el.type === 'button' && typeof el.props.className === 'string' && el.props.className.includes('songOpenBtn'),
    );
    expect(openBtn).toBeDefined();

    (openBtn!.props.onClick as () => void)();
    expect(navState.calls.at(-1)).toEqual({ params: 'song=mob-1', replace: false });
  });
});
