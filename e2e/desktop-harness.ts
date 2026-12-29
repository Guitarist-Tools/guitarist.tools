import type { Page } from '@playwright/test';

interface MockTabAiOsStoreState {
  store: Map<string, string>;
  available: boolean;
}

const tabAiOsStoreStates = new WeakMap<Page, MockTabAiOsStoreState>();

export const MOCK_TRACKS_API_URL = 'http://127.0.0.1:49999/api';
export const MOCK_SONG_JOB_ID = 'job-e2e-neon-riff';

export interface TauriInvocationRecord {
  readonly cmd: string;
  readonly args: Record<string, unknown> | undefined;
}

export interface DesktopUpdaterMockConfig {
  readonly canAutoUpdate?: boolean;
  readonly unavailableReason?: string | null;
  readonly updateAvailable?: boolean;
  readonly currentVersion?: string;
  readonly version?: string | null;
  readonly date?: string | null;
  readonly body?: string | null;
  readonly failCheck?: boolean;
  readonly failInstall?: string | null;
  readonly failRelaunch?: string | null;
  readonly chunkDelayMs?: number;
  readonly totalBytes?: number | null;
}

export interface DesktopAudioDeviceMockEntry {
  readonly name: string;
  readonly displayName?: string;
  readonly backend?: string;
  readonly direction?: 'input' | 'output' | 'duplex';
  readonly channels: number;
  readonly isDefault: boolean;
  readonly isAudioInterface?: boolean;
  readonly isFractal: boolean;
}

export interface DesktopAudioDevicesMockConfig {
  readonly driverBackend?: string;
  readonly inputs: readonly DesktopAudioDeviceMockEntry[];
  readonly outputs: readonly DesktopAudioDeviceMockEntry[];
  readonly recommendedInput: string | null;
  readonly recommendedOutput: string | null;
}

export interface DesktopHarnessOptions {
  readonly updater?: DesktopUpdaterMockConfig;
  readonly audioDevices?: DesktopAudioDevicesMockConfig;
  readonly extraJobCount?: number;
  readonly initialStemIds?: readonly string[];
  readonly initialDocsByDir?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly corruptDocKeys?: readonly string[];
  readonly tabAiKeyStoreAvailable?: boolean;
}

interface MockSongStem {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly filename: string;
  readonly format: 'wav';
  readonly size_bytes: number;
  readonly is_experimental: boolean;
  readonly is_sub_stem: boolean;
  readonly parent_stem: string | null;
}

/** Builds a valid deterministic 44.1 kHz stereo PCM WAV buffer with a modulated sine wave so Web Audio decodes and draws real waveform peaks. */
export function buildDeterministicWavBuffer(frequencyHz: number, durationSec = 1.5): Buffer {
  const sampleRate = 44_100;
  const channels = 2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataBytes = numSamples * channels * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM header size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const envelope = 0.25 + 0.55 * Math.abs(Math.sin(Math.PI * 2 * 1.5 * t));
    const sample = Math.sin(2 * Math.PI * frequencyHz * t) * envelope;
    const pcm = Math.max(-32767, Math.min(32767, Math.round(sample * 24_000)));
    buf.writeInt16LE(pcm, offset);
    buf.writeInt16LE(pcm, offset + 2);
    offset += 4;
  }
  return buf;
}

const STEM_FREQUENCIES: Record<string, number> = {
  lead_guitar: 440,
  rhythm_guitar: 220,
  guitar: 330,
  bass: 110,
  drums: 180,
  vocals: 523,
  piano: 392,
  other: 294,
};

const DEFAULT_STEMS: readonly MockSongStem[] = [
  { id: 'lead_guitar', label: 'Lead Guitar', group: 'guitar', filename: 'lead_guitar.wav', format: 'wav', size_bytes: 264_644, is_experimental: true, is_sub_stem: true, parent_stem: 'guitar' },
  { id: 'rhythm_guitar', label: 'Rhythm Guitar', group: 'guitar', filename: 'rhythm_guitar.wav', format: 'wav', size_bytes: 264_644, is_experimental: true, is_sub_stem: true, parent_stem: 'guitar' },
  { id: 'guitar', label: 'Guitar (Full)', group: 'guitar', filename: 'guitar.wav', format: 'wav', size_bytes: 264_644, is_experimental: false, is_sub_stem: false, parent_stem: null },
  { id: 'bass', label: 'Bass', group: 'rhythm', filename: 'bass.wav', format: 'wav', size_bytes: 264_644, is_experimental: false, is_sub_stem: false, parent_stem: null },
  { id: 'drums', label: 'Drums', group: 'rhythm', filename: 'drums.wav', format: 'wav', size_bytes: 264_644, is_experimental: false, is_sub_stem: false, parent_stem: null },
  { id: 'vocals', label: 'Vocals', group: 'vocals', filename: 'vocals.wav', format: 'wav', size_bytes: 264_644, is_experimental: false, is_sub_stem: false, parent_stem: null },
];

function createMockBeatMap() {
  const bpm = 120;
  const beatDur = 60 / bpm;
  const beats = Array.from({ length: 16 }, (_, idx) => ({
    time: Number((idx * beatDur).toFixed(3)),
    beat_in_bar: (idx % 4) + 1,
    bar_index: Math.floor(idx / 4),
    is_downbeat: idx % 4 === 0,
    local_bpm: bpm,
    beats_per_bar: 4,
  }));
  return {
    version: 1,
    engine: 'beat_this',
    model: 'final0',
    analyzed_at: '2026-12-01T12:00:00Z',
    duration_seconds: 8.0,
    median_bpm: bpm,
    min_bpm: bpm,
    max_bpm: bpm,
    is_variable_tempo: false,
    dominant_beats_per_bar: 4,
    overrides: { tempo_multiplier: 1, downbeat_shift: 0, offset_ms: 0 },
    beats,
    segments: [
      { start_time: 0, end_time: 8.0, start_bar: 0, end_bar: 3, average_bpm: bpm, beats_per_bar: 4 },
    ],
  };
}

/**
 * Installs a faithful Tauri v2 Desktop IPC runtime (`window.__TAURI_INTERNALS__`) and local
 * Tracks Engine HTTP API mock so Playwright can test every Desktop-only UI surface and IPC contract.
 */
export async function installDesktopHarness(
  page: Page,
  options: DesktopHarnessOptions = {},
): Promise<void> {
  const wavCache = new Map<string, Buffer>();
  const getStemWav = (stemId: string): Buffer => {
    const existing = wavCache.get(stemId);
    if (existing) return existing;
    const built = buildDeterministicWavBuffer(STEM_FREQUENCIES[stemId] ?? 330, 1.5);
    wavCache.set(stemId, built);
    return built;
  };

  let jobs = [
    {
      id: MOCK_SONG_JOB_ID,
      original_filename: 'neon_riff_session.flac',
      song_title: 'Neon Riff (Studio Session)',
      artist: 'Guitarist Tools Trio',
      album: 'Regression Suite Live',
      mode: 'ensemble',
      output_format: 'wav',
      split_guitar: true,
      status: 'completed',
      progress: 100,
      stage_message: 'Completed',
      duration_seconds: 8.0,
      separation_started_at: '2026-12-01T12:00:00Z',
      created_at: '2026-12-01T12:00:00Z',
      updated_at: '2026-12-01T12:00:00Z',
      error_message: null,
      stems: options.initialStemIds
        ? DEFAULT_STEMS.filter((stem) => options.initialStemIds?.includes(stem.id))
        : DEFAULT_STEMS,
      beat_map_status: 'ready',
      median_bpm: 120,
      dominant_beats_per_bar: 4,
      is_variable_tempo: false,
      has_artwork: false,
    },
    ...Array.from({ length: options.extraJobCount ?? 0 }, (_, idx) => {
      const num = idx + 1;
      const padded = String(num).padStart(2, '0');
      return {
        id: `job-e2e-extra-${padded}`,
        original_filename: `paginated_song_${padded}.mp3`,
        song_title: `Paginated Song ${num}`,
        artist: 'Pagination Band',
        album: 'Large Library',
        mode: 'fast_6stem',
        output_format: 'mp3',
        split_guitar: true,
        status: 'completed',
        progress: 100,
        stage_message: 'Completed',
        duration_seconds: 180.0,
        created_at: `2026-11-${String((num % 28) + 1).padStart(2, '0')}T12:00:00Z`,
        updated_at: `2026-11-${String((num % 28) + 1).padStart(2, '0')}T12:00:00Z`,
        error_message: null,
        stems: DEFAULT_STEMS,
        beat_map_status: 'ready',
        median_bpm: 120,
        dominant_beats_per_bar: 4,
        is_variable_tempo: false,
        has_artwork: false,
      };
    }),
  ];
  let beatMap = createMockBeatMap();
  const artworkByJobId = new Map<string, { body: Buffer; contentType: string }>();
  let artworkSeq = 0;

  await page.route(`${MOCK_TRACKS_API_URL}/**`, async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname.replace(/^\/api/, '');

    if (path === '/health') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'ok',
          accelerator: 'MPS (Apple Silicon)',
          beat_tracker: 'beat_this',
          beat_model: 'final0',
          storage_dir: '/Users/test/GuitaristTools/tracks',
          models_cache_dir: '/Users/test/GuitaristTools/models_cache',
          roformer_six_stem_supported: true,
          stem_fission_supported: true,
        }),
      });
      return;
    }

    if (path === '/jobs' && method === 'GET') {
      const limitParam = url.searchParams.get('limit');
      const offsetParam = url.searchParams.get('offset');
      const statusParam = url.searchParams.get('job_status');
      const limit = limitParam !== null ? Math.max(1, Number(limitParam)) : 25;
      const offset = offsetParam !== null ? Math.max(0, Number(offsetParam)) : 0;
      const filtered = statusParam ? jobs.filter((j) => j.status === statusParam) : jobs;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(filtered.slice(offset, offset + limit)),
      });
      return;
    }

    const jobMatch = /^\/jobs\/([^/]+)$/.exec(path);
    if (jobMatch) {
      const jobId = decodeURIComponent(jobMatch[1]!);
      if (method === 'GET') {
        const found = jobs.find((j) => j.id === jobId);
        await route.fulfill({
          status: found ? 200 : 404,
          contentType: 'application/json',
          body: JSON.stringify(found ?? { detail: 'Job not found' }),
        });
        return;
      }
      if (method === 'PATCH') {
        const patch = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
        jobs = jobs.map((j) => (j.id === jobId ? { ...j, ...patch } : j));
        const updated = jobs.find((j) => j.id === jobId);
        await route.fulfill({
          status: updated ? 200 : 404,
          contentType: 'application/json',
          body: JSON.stringify(updated ?? { detail: 'Job not found' }),
        });
        return;
      }
      if (method === 'DELETE') {
        jobs = jobs.filter((j) => j.id !== jobId);
        await route.fulfill({ status: 204, body: '' });
        return;
      }
    }

    const beatMapMatch = /^\/jobs\/([^/]+)\/beat-map$/.exec(path);
    if (beatMapMatch) {
      if (method === 'PATCH') {
        const patch = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
        beatMap = {
          ...beatMap,
          overrides: {
            ...beatMap.overrides,
            ...patch,
          },
        };
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(beatMap),
      });
      return;
    }

    const reseparateMatch = /^\/jobs\/([^/]+)\/reseparate$/.exec(path);
    if (reseparateMatch && method === 'POST') {
      const jobId = decodeURIComponent(reseparateMatch[1]!);
      const job = jobs.find((j) => j.id === jobId);
      if (!job) {
        await route.fulfill({ status: 404, json: { detail: 'Job not found' } });
        return;
      }
      // Complete immediately, using the source song to regenerate the full set.
      job.stems = DEFAULT_STEMS;
      job.mode = (route.request().postDataJSON() as { mode: string }).mode;
      job.separation_started_at = new Date().toISOString();
      await route.fulfill({ json: job });
      return;
    }

    const stemMatch = /^\/jobs\/([^/]+)\/stems\/([^/]+)$/.exec(path);
    if (stemMatch) {
      const stemId = decodeURIComponent(stemMatch[2]!);
      if (method === 'DELETE') {
        const jobId = decodeURIComponent(stemMatch[1]!);
        const job = jobs.find((j) => j.id === jobId);
        if (!job?.stems.some((stem) => stem.id === stemId)) {
          await route.fulfill({ status: 404, json: { detail: 'Stem not found' } });
          return;
        }
        if (job.stems.length <= 1) {
          await route.fulfill({
            status: 409,
            json: { detail: 'Keep at least one playable stem in the song.' },
          });
          return;
        }
        job.stems = job.stems
          .filter((stem) => stem.id !== stemId)
          .map((stem) =>
            stem.parent_stem === stemId
              ? { ...stem, is_sub_stem: false, parent_stem: null }
              : stem,
          );
        await route.fulfill({ json: job });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        headers: { 'Accept-Ranges': 'bytes' },
        body: getStemWav(stemId),
      });
      return;
    }

    const artworkMatch = /^\/jobs\/([^/]+)\/artwork$/.exec(path);
    if (artworkMatch) {
      const jobId = decodeURIComponent(artworkMatch[1]!);
      const found = jobs.find((j) => j.id === jobId);
      if (!found) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Job not found' }),
        });
        return;
      }
      if (method === 'PUT') {
        const tinyPng = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        );
        artworkSeq += 1;
        artworkByJobId.set(jobId, { body: tinyPng, contentType: 'image/png' });
        const nextUpdatedAt = `2026-12-09T12:00:0${artworkSeq}Z`;
        jobs = jobs.map((j) =>
          j.id === jobId ? { ...j, has_artwork: true, updated_at: nextUpdatedAt } : j,
        );
        const updated = jobs.find((j) => j.id === jobId)!;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(updated),
        });
        return;
      }
      if (method === 'DELETE') {
        artworkSeq += 1;
        artworkByJobId.delete(jobId);
        const nextUpdatedAt = `2026-12-09T12:00:0${artworkSeq}Z`;
        jobs = jobs.map((j) =>
          j.id === jobId ? { ...j, has_artwork: false, updated_at: nextUpdatedAt } : j,
        );
        const updated = jobs.find((j) => j.id === jobId)!;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(updated),
        });
        return;
      }
      const stored = artworkByJobId.get(jobId);
      if (stored) {
        await route.fulfill({
          status: 200,
          contentType: stored.contentType,
          body: stored.body,
        });
        return;
      }
      await route.fulfill({ status: 404, body: '' });
      return;
    }

    if (/^\/jobs\/[^/]+\/sync-tab$/.test(path)) {
      const payload = JSON.parse(route.request().postData() || '{}') as {
        bars?: Array<{ index?: number }>;
      };
      const barCount = Math.max(1, Array.isArray(payload.bars) ? payload.bars.length : 4);
      const barDur = 8.0 / barCount;
      const bars = Array.from({ length: barCount }, (_, i) => ({
        bar_index: payload.bars?.[i]?.index ?? i,
        start_sec: Number((i * barDur).toFixed(3)),
        end_sec: Number(((i + 1) * barDur).toFixed(3)),
      }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          strategy: 'measure_locked',
          stem_used: 'guitar',
          confidence: 0.92,
          offset_sec: 0,
          audio_duration_sec: 8.0,
          alignment_mode: 'measure_locked',
          bars,
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  const tabAiStoreAvailable = options.tabAiKeyStoreAvailable !== false;
  const alreadyExposed = tabAiOsStoreStates.has(page);
  tabAiOsStoreStates.set(page, {
    store: new Map<string, string>(),
    available: tabAiStoreAvailable,
  });
  if (!alreadyExposed) {
    await page.exposeFunction(
      '__gtMockTabAiOsStore',
      (action: 'get' | 'set' | 'delete', provider: string, key?: string) => {
        const state = tabAiOsStoreStates.get(page);
        if (!state || !state.available) {
          return { available: false, present: false };
        }
        if (action === 'set' && key) {
          state.store.set(provider, key);
          return { available: true, present: true };
        }
        if (action === 'delete') {
          state.store.delete(provider);
          return { available: true, present: false };
        }
        return { available: true, present: state.store.has(provider) };
      },
    );
  }

  await page.addInitScript(
    ({
      tracksApiUrl,
      initialUpdater,
      initialAudioDevices,
      initialDocsByDir,
      corruptDocKeys,
      initialTabAiStoreAvailable,
    }: {
      tracksApiUrl: string;
      initialUpdater: DesktopUpdaterMockConfig;
      initialAudioDevices: DesktopAudioDevicesMockConfig | null;
      initialDocsByDir: Readonly<Record<string, Readonly<Record<string, string>>>> | null;
      corruptDocKeys: readonly string[];
      initialTabAiStoreAvailable: boolean;
    }) => {
    const DOC_STORAGE_KEY = '__gt_e2e_tauri_docs_v1';
    const DIR_STORAGE_KEY = '__gt_e2e_tauri_data_dir_v1';
    const CORRUPT_STORAGE_KEY = '__gt_e2e_tauri_corrupt_docs_v1';
    const DEFAULT_DIR = '/Users/test/GuitaristTools';

    const loadAllDocs = (): Record<string, Record<string, string>> => {
      try {
        const raw = window.sessionStorage.getItem(DOC_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          // Support both legacy flat map and per-dir nested map
          if (parsed && typeof parsed === 'object') {
            const firstVal = Object.values(parsed)[0];
            if (typeof firstVal === 'string') {
              return { [DEFAULT_DIR]: parsed as Record<string, string> };
            }
            return parsed as Record<string, Record<string, string>>;
          }
        }
      } catch {
        // ignore storage errors
      }
      if (initialDocsByDir) {
        const cloned: Record<string, Record<string, string>> = {};
        for (const [dir, docs] of Object.entries(initialDocsByDir)) {
          cloned[dir] = { ...docs };
        }
        return cloned;
      }
      return {};
    };
    const saveAllDocs = (docsByDir: Record<string, Record<string, string>>) => {
      try {
        window.sessionStorage.setItem(DOC_STORAGE_KEY, JSON.stringify(docsByDir));
      } catch {
        // Ignore storage errors
      }
    };
    const loadCorruptKeys = (): Set<string> => {
      try {
        const raw = window.sessionStorage.getItem(CORRUPT_STORAGE_KEY);
        if (raw) {
          return new Set(JSON.parse(raw) as string[]);
        }
      } catch {
        // ignore
      }
      return new Set(corruptDocKeys);
    };
    const saveCorruptKeys = (keys: Set<string>) => {
      try {
        window.sessionStorage.setItem(CORRUPT_STORAGE_KEY, JSON.stringify([...keys]));
      } catch {
        // ignore
      }
    };

    const tabAiSessionKeys = new Map<string, string>();
    const osKeyStoreCall = async (
      action: 'get' | 'set' | 'delete',
      provider: string,
      key?: string,
    ): Promise<{ available: boolean; present: boolean }> => {
      const fn = (window as unknown as {
        __gtMockTabAiOsStore?: (
          a: 'get' | 'set' | 'delete',
          p: string,
          k?: string,
        ) => Promise<{ available: boolean; present: boolean }>;
      }).__gtMockTabAiOsStore;
      if (!fn) return { available: initialTabAiStoreAvailable, present: false };
      return fn(action, provider, key);
    };

    let nextCallbackId = 1;
    let nextEventId = 1;
    const callbacks = new Map<number, (payload: unknown) => void>();
    const listenersByEvent = new Map<string, Map<number, number>>();
    const calls: Array<{ cmd: string; args: unknown }> = [];

    let dataDir = (() => {
      try {
        return window.sessionStorage.getItem(DIR_STORAGE_KEY) || DEFAULT_DIR;
      } catch {
        return DEFAULT_DIR;
      }
    })();
    const loadDocs = (): Record<string, string> => loadAllDocs()[dataDir] ?? {};
    const saveDocs = (docs: Record<string, string>) => {
      const all = loadAllDocs();
      all[dataDir] = docs;
      saveAllDocs(all);
    };
    let rigRunning = false;
    let rigTunerMuted = false;
    let rigOutputOpen = true;
    let rigInputChannel = 0;
    let rigOutputPair = 0;
    let rhythmRunning = false;
    let rhythmMetronomePlaying = false;
    let audioDevices: DesktopAudioDevicesMockConfig = initialAudioDevices ?? {
      driverBackend: 'CoreAudio',
      inputs: [
        { name: 'Fractal Audio AM4', channels: 4, isDefault: true, isAudioInterface: true, isFractal: true },
        { name: 'Focusrite Scarlett 2i2', channels: 2, isDefault: false, isAudioInterface: true, isFractal: false },
      ],
      outputs: [
        { name: 'Fractal Audio AM4', channels: 4, isDefault: true, isAudioInterface: true, isFractal: true },
        { name: 'MacBook Pro Speakers', channels: 2, isDefault: false, isAudioInterface: false, isFractal: false },
      ],
      recommendedInput: 'Fractal Audio AM4',
      recommendedOutput: 'Fractal Audio AM4',
    };

    let serverRunning = false;
    let updaterConfig: {
      canAutoUpdate: boolean;
      unavailableReason: string | null;
      updateAvailable: boolean;
      currentVersion: string;
      version: string | null;
      date: string | null;
      body: string | null;
      failCheck: boolean;
      failInstall: string | null;
      failRelaunch: string | null;
      chunkDelayMs: number;
      totalBytes: number | null;
    } = {
      canAutoUpdate: initialUpdater.canAutoUpdate ?? true,
      unavailableReason: initialUpdater.unavailableReason ?? null,
      updateAvailable: initialUpdater.updateAvailable ?? false,
      currentVersion: initialUpdater.currentVersion ?? '2.24.0',
      version: initialUpdater.version ?? null,
      date: initialUpdater.date ?? null,
      body: initialUpdater.body ?? null,
      failCheck: initialUpdater.failCheck ?? false,
      failInstall: initialUpdater.failInstall ?? null,
      failRelaunch: initialUpdater.failRelaunch ?? null,
      chunkDelayMs: initialUpdater.chunkDelayMs ?? 35,
      totalBytes: initialUpdater.totalBytes === undefined ? 40_000_000 : initialUpdater.totalBytes,
    };
    const mcp: { enabled: boolean; running: boolean; url: string; token: string | null; error: string | null } = {
      enabled: false,
      running: false,
      url: 'http://127.0.0.1:27183/mcp',
      token: null,
      error: null,
    };
    let pairingPin: string | null = null;
    let pairedClients: string[] = [];
    let pairedPeers: Array<{ id: string; deviceName: string; host: string; lastSyncIso: string | null }> = [];
    let lastSyncIso: string | null = null;
    const syncStatus = () => {
      const primary = pairedPeers[0] ?? null;
      const serverHost = serverRunning ? 'studio.local:49500' : null;
      return {
        serverRunning,
        serverHost,
        serverPort: serverRunning ? 49500 : null,
        pairingPin,
        pairingUri: serverRunning && pairingPin && serverHost ? `gt-pair://${serverHost}?pin=${pairingPin}` : null,
        deviceId: 'local-desktop-device',
        deviceName: 'Studio Mac',
        pairedClients,
        pairedPeers: [...pairedPeers],
        pairedHost: primary?.host ?? null,
        pairedDeviceName: primary?.deviceName ?? null,
        isPaired: pairedPeers.length > 0,
        lastSyncIso,
        syncedTracksApiUrl: null,
        syncedSongCount: 0,
      };
    };

    const buildRigStatus = () => ({
      running: rigRunning,
      driverId: 'coreaudio',
      inputDevice: 'Fractal Audio AM4',
      outputDevice: 'Fractal Audio AM4',
      inputIsInterface: true,
      sampleRate: 48000,
      bufferFrames: 64,
      latencyMs: 4.2,
      hardwareLatencyMs: 2.9,
      cushionMs: 1.3,
      resampleMs: 0.0,
      inputPeak: rigRunning ? 0.42 : 0.0,
      tunerMuted: rigTunerMuted,
      inputChannel: rigInputChannel,
      inputChannels: 4,
      inputChannelNames: ['In 1 (Dry DI)', 'In 2 (Wet L)', 'In 3 (Wet R)', 'In 4 (Aux)'],
      outputPair: rigOutputPair,
      outputChannels: 4,
      outputChannelNames: ['Out 1–2 (Main)', 'Out 3–4 (Phones)'],
      outputOpen: rigOutputOpen,
      inputGateClamping: false,
      modelLoaded: true,
      modelSampleRate: 48000,
      underruns: 0,
      unsupportedPedals: [],
    });

    const buildStorageInfo = () => {
      const docs = loadDocs();
      const practiceBytes = (docs['practice'] || '').length || 1240;
      const tabLibraryBytes = (docs['tab-library'] || '').length || 4820;
      return {
        dataDir,
        defaultDataDir: '/Users/test/GuitaristTools',
        isCustomDir: dataDir !== '/Users/test/GuitaristTools',
        tracksDir: `${dataDir}/tracks`,
        modelsCacheDir: `${dataDir}/models_cache`,
        practiceBytes,
        tabLibraryBytes,
        tracksBytes: 1_587_864,
        tracksJobCount: 1,
        modelsBytes: 342_000_000,
        totalBytes: practiceBytes + tabLibraryBytes + 1_587_864 + 342_000_000,
      };
    };

    const emitEvent = (eventName: string, payload: unknown) => {
      if (eventName === 'sync:status-updated' && payload && typeof payload === 'object' &&
          'event' in payload && payload.event === 'paired' && 'clientName' in payload) {
        pairedClients.push(String(payload.clientName));
        pairingPin = null;
      }
      const map = listenersByEvent.get(eventName);
      if (!map) return;
      for (const [eventId, cbId] of map.entries()) {
        const fn = callbacks.get(cbId);
        fn?.({ event: eventName, id: eventId, payload });
      }
    };

    const UI_SCALE_KEY = '__gt_mock_ui_scale_prefs';
    const loadUiScalePrefs = (): { uiScale: number; wheelZoomEnabled: boolean } => {
      try {
        const raw = window.sessionStorage.getItem(UI_SCALE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as { uiScale?: number; wheelZoomEnabled?: boolean };
          return {
            uiScale: typeof parsed.uiScale === 'number' ? parsed.uiScale : 1.0,
            wheelZoomEnabled: parsed.wheelZoomEnabled !== false,
          };
        }
      } catch {
        // ignore storage errors
      }
      return { uiScale: 1.0, wheelZoomEnabled: true };
    };
    const saveUiScalePrefs = (prefs: { uiScale: number; wheelZoomEnabled: boolean }) => {
      try {
        window.sessionStorage.setItem(UI_SCALE_KEY, JSON.stringify(prefs));
      } catch {
        // ignore storage errors
      }
    };

    const invoke = async (cmd: string, args?: Record<string, unknown>) => {
      calls.push({ cmd, args });

      if (cmd === 'plugin:event|listen') {
        const eventName = String(args?.event ?? '');
        const handlerId = Number(args?.handler ?? 0);
        const eventId = nextEventId++;
        if (!listenersByEvent.has(eventName)) {
          listenersByEvent.set(eventName, new Map());
        }
        listenersByEvent.get(eventName)!.set(eventId, handlerId);
        return eventId;
      }
      if (cmd === 'plugin:event|unlisten') {
        const eventName = String(args?.event ?? '');
        const eventId = Number(args?.eventId ?? 0);
        listenersByEvent.get(eventName)?.delete(eventId);
        return null;
      }
      if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_to' || cmd === 'plugin:resources|close') {
        return null;
      }

      switch (cmd) {
        case 'desktop_mcp_status':
          return { ...mcp };
        case 'desktop_mcp_set_enabled':
          mcp.enabled = mcp.running = Boolean(args?.enabled);
          if (mcp.enabled && !mcp.token) mcp.token = crypto.randomUUID();
          return { ...mcp };
        case 'desktop_mcp_rotate_token':
          mcp.token = crypto.randomUUID();
          return { ...mcp };
        case 'get_device_sync_status':
          return syncStatus();
        case 'start_device_pairing_server':
          serverRunning = true;
          pairingPin = '123456';
          return syncStatus();
        case 'stop_device_pairing_server':
          serverRunning = false;
          pairingPin = null;
          return syncStatus();
        case 'forget_paired_clients':
          pairedClients = [];
          return syncStatus();
        case 'pair_with_desktop': {
          const host = String(args?.hostPort ?? '').trim();
          const id = `peer-${host}`;
          const name = host.includes('.25:') ? 'Travel ThinkPad' : 'Studio Laptop';
          const existing = pairedPeers.find((p) => p.host === host);
          if (!existing) {
            pairedPeers.push({ id, deviceName: name, host, lastSyncIso: null });
          }
          return syncStatus();
        }
        case 'unpair_desktop': {
          const peerId = typeof args?.peerId === 'string' ? args.peerId : null;
          pairedPeers = peerId ? pairedPeers.filter((p) => p.id !== peerId && p.host !== peerId) : [];
          return syncStatus();
        }
        case 'discover_lan_peers':
          return [];
        case 'sync_progress_two_way': {
          const peerId = typeof args?.peerId === 'string' ? args.peerId : null;
          const peer = (peerId ? pairedPeers.find((p) => p.id === peerId) : pairedPeers[0]) ?? null;
          const nowIso = new Date().toISOString();
          lastSyncIso = nowIso;
          if (peer) peer.lastSyncIso = nowIso;
          return {
            syncedAtIso: nowIso,
            computerName: peer?.deviceName ?? 'Paired Device',
            summary: {
              addedActivities: 0,
              totalActivities: 0,
              addedBpmLogs: 0,
              addedSessions: 0,
              addedWorkouts: 0,
              addedTabs: 2,
              addedFolders: 0,
              addedRigs: 0,
              addedChordSequences: 0,
            },
          };
        }
        case 'list_remote_songs':
          return [];
        case 'list_remote_rigs':
          return [];
        case 'get_desktop_storage_info':
          return buildStorageInfo();
        case 'get_ui_scale_prefs':
          return loadUiScalePrefs();
        case 'set_ui_scale_prefs': {
          const rawScale = Number(args?.uiScale ?? 1.0);
          const snapped = Number.isFinite(rawScale)
            ? Math.round(Math.min(1.5, Math.max(0.75, Math.round(rawScale / 0.05) * 0.05)) * 100) / 100
            : 1.0;
          const next = {
            uiScale: snapped,
            wheelZoomEnabled: args?.wheelZoomEnabled !== false,
          };
          saveUiScalePrefs(next);
          return next;
        }
        case 'read_desktop_document': {
          const docKey = String(args?.docKey ?? '');
          const corrupt = loadCorruptKeys();
          if (corrupt.has(docKey)) {
            throw new Error(`Invalid ${docKey}.json: expected value at line 1 column 1`);
          }
          const docs = loadDocs();
          return docKey in docs ? docs[docKey] : null;
        }
        case 'write_desktop_document': {
          const docKey = String(args?.docKey ?? '');
          const jsonContent = String(args?.jsonContent ?? '');
          const corrupt = loadCorruptKeys();
          if (corrupt.delete(docKey)) {
            saveCorruptKeys(corrupt);
          }
          const docs = loadDocs();
          // Desktop stores larger study revisions separately from frequent metadata writes.
          if (docKey === 'practice' && docs[docKey]) {
            const previous = JSON.parse(docs[docKey]);
            const next = JSON.parse(jsonContent);
            docs[docKey] = JSON.stringify({ studies: previous.studies, ...next });
          } else {
            docs[docKey] = jsonContent;
          }
          saveDocs(docs);
          return null;
        }
        case 'set_desktop_data_dir': {
          const prevDir = dataDir;
          const nextDirRaw = args?.newDir;
          const migrate = Boolean(args?.migrateExisting);
          const nextDir = typeof nextDirRaw === 'string' && nextDirRaw.trim() ? nextDirRaw.trim() : DEFAULT_DIR;
          if (migrate && prevDir !== nextDir) {
            const all = loadAllDocs();
            const srcDocs = all[prevDir] ?? {};
            const dstDocs = { ...(all[nextDir] ?? {}) };
            for (const [k, v] of Object.entries(srcDocs)) {
              if (!(k in dstDocs)) dstDocs[k] = v;
            }
            all[nextDir] = dstDocs;
            saveAllDocs(all);
          }
          dataDir = nextDir;
          try {
            window.sessionStorage.setItem(DIR_STORAGE_KEY, dataDir);
          } catch {
            // ignore
          }
          return buildStorageInfo();
        }
        case 'reveal_desktop_data_dir':
        case 'open_release_url':
          return null;

        case 'get_desktop_update_capability':
          return {
            canAutoUpdate: updaterConfig.canAutoUpdate,
            unavailableReason: updaterConfig.unavailableReason,
          };

        case 'check_desktop_update':
          if (updaterConfig.failCheck) {
            throw new Error('Failed to fetch updater manifest (404 Not Found)');
          }
          return {
            canAutoUpdate: updaterConfig.canAutoUpdate,
            unavailableReason: updaterConfig.unavailableReason,
            updateAvailable: updaterConfig.canAutoUpdate && updaterConfig.updateAvailable,
            currentVersion: updaterConfig.currentVersion,
            version: updaterConfig.canAutoUpdate && updaterConfig.updateAvailable ? updaterConfig.version : null,
            date: updaterConfig.date,
            body: updaterConfig.body,
          };

        case 'install_desktop_update': {
          if (!updaterConfig.canAutoUpdate) {
            throw new Error('In-app updates are not supported for this installation package.');
          }
          const rawChannel = args?.onProgress;
          let channelId: number | null = null;
          if (typeof rawChannel === 'string' && rawChannel.startsWith('__CHANNEL__:')) {
            channelId = Number(rawChannel.slice('__CHANNEL__:'.length));
          } else if (rawChannel && typeof rawChannel === 'object' && 'id' in rawChannel) {
            channelId = Number((rawChannel as { id: unknown }).id);
          }
          const sendChannel = (index: number, payload: unknown) => {
            if (channelId === null) return;
            callbacks.get(channelId)?.({ index, message: payload });
          };
          const endChannel = (index: number) => {
            if (channelId === null) return;
            callbacks.get(channelId)?.({ index, end: true });
          };
          const wait = (ms: number) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));

          const total = updaterConfig.totalBytes;
          const nominalTotal = total ?? 20_000_000;
          const delay = updaterConfig.chunkDelayMs;
          let idx = 0;
          sendChannel(idx++, { event: 'started', contentLength: total });
          await wait(delay);
          const firstChunk = Math.round(nominalTotal * 0.45);
          sendChannel(idx++, {
            event: 'progress',
            chunkLength: firstChunk,
            downloadedBytes: firstChunk,
            contentLength: total,
          });
          await wait(delay);
          if (updaterConfig.failInstall) {
            endChannel(idx);
            throw new Error(updaterConfig.failInstall);
          }
          sendChannel(idx++, {
            event: 'progress',
            chunkLength: nominalTotal - firstChunk,
            downloadedBytes: nominalTotal,
            contentLength: total,
          });
          await wait(delay);
          sendChannel(idx++, { event: 'finished', downloadedBytes: nominalTotal });
          endChannel(idx);
          return {
            version: updaterConfig.version ?? '99.0.0',
            requiresRestart: true,
          };
        }

        case 'relaunch_desktop_app':
          if (updaterConfig.failRelaunch) {
            throw new Error(updaterConfig.failRelaunch);
          }
          return null;

        case 'list_audio_devices':
          return audioDevices;

        case 'start_audio_engine':
          rhythmRunning = true;
          return {
            running: true,
            metronomePlaying: rhythmMetronomePlaying,
            channelMode: String((args?.config as Record<string, unknown> | undefined)?.channelMode ?? 'auto'),
            fineTrimMs: 0,
            hal: {
              driverBackend: 'CoreAudio',
              sampleRate: 48000,
              bufferFrames: 64,
              bufferMs: 1.33,
              inputDeviceName: 'Fractal Audio AM4',
              outputDeviceName: 'Fractal Audio AM4',
              inputChannels: 4,
              outputChannels: 2,
              inputDeviceLatencyFrames: 48,
              inputStreamLatencyFrames: 16,
              inputSafetyOffsetFrames: 12,
              outputDeviceLatencyFrames: 48,
              outputStreamLatencyFrames: 16,
              outputSafetyOffsetFrames: 12,
              inputTotalMs: 1.58,
              outputTotalMs: 1.58,
              roundTripHardwareMs: 3.16,
            },
          };
        case 'stop_audio_engine':
          rhythmRunning = false;
          rhythmMetronomePlaying = false;
          return null;
        case 'set_metronome_running':
          rhythmMetronomePlaying = Boolean(args?.playing);
          return null;
        case 'update_audio_params':
          return null;
        case 'get_audio_status':
          return {
            running: rhythmRunning,
            metronomePlaying: rhythmMetronomePlaying,
            channelMode: 'auto',
            fineTrimMs: 0,
            hal: null,
          };

        case 'live_rig_list_drivers':
          return [{ id: 'coreaudio', label: 'CoreAudio (Low-Latency)' }];
        case 'live_rig_start':
          rigRunning = true;
          rigOutputOpen = true;
          return buildRigStatus();
        case 'live_rig_stop':
          rigRunning = false;
          rigTunerMuted = false;
          return null;
        case 'live_rig_status':
          return buildRigStatus();
        case 'live_rig_set_output_open':
          rigOutputOpen = Boolean(args?.open);
          return null;
        case 'live_rig_set_input_channel':
          rigInputChannel = Number(args?.channel ?? 0);
          return null;
        case 'live_rig_set_output_pair':
          rigOutputPair = Number(args?.pair ?? 0);
          return null;
        case 'live_rig_set_params':
        case 'live_rig_set_pedals':
        case 'live_rig_load_model':
        case 'live_rig_set_ir':
        case 'live_rig_set_tuner_active':
        case 'live_rig_configure_tuner':
        case 'configure_audio_tuner':
          return null;
        case 'live_rig_set_tuner_mute':
          rigTunerMuted = Boolean(args?.muted);
          return null;
        case 'live_rig_tuner_snapshot':
          return null;

        case 'list_local_models':
          return {
            ffmpegBundled: true,
            modelsCacheDir: `${dataDir}/models_cache`,
            totalInstalledBytes: 342_000_000,
            models: [
              {
                id: 'htdemucs_6s',
                name: 'HT-Demucs 6-Stem',
                category: 'core-separation',
                description: '6-stem guitar/bass/drums/vocals/piano/other separation',
                approxSizeMb: 326,
                recommended: true,
                supported: true,
                platformNote: null,
                installed: true,
                installedBytes: 342_000_000,
              },
              {
                id: 'magenta_mrt3_q8_cb8',
                name: 'Magenta RealTime 3 — 8-bit Compact (8 Codebooks)',
                category: 'ai-jam',
                description: 'Full 8-bit MRT3 with 8 RVQ codebooks (~38.5 ms/frame on M1 Pro).',
                approxSizeMb: 3400,
                recommended: true,
                supported: true,
                platformNote: null,
                installed: false,
                installedBytes: 0,
              },
              {
                id: 'magenta_mrt3_q6',
                name: 'Magenta RealTime 3 — 6-bit High Fidelity',
                category: 'ai-jam',
                description: '6-bit quantized MRT3 with all 12 codebooks (~39.5 ms/frame on M1 Pro).',
                approxSizeMb: 2820,
                recommended: false,
                supported: true,
                platformNote: null,
                installed: false,
                installedBytes: 0,
              },
              {
                id: 'magenta_mrt3_mixed',
                name: 'Magenta RealTime 3 — Mixed 8/5-bit Balanced',
                category: 'ai-jam',
                description: 'Mixed 8-bit Depth/Audio Decoders + 5-bit Backbone (~39.2 ms/frame on M1 Pro).',
                approxSizeMb: 2590,
                recommended: false,
                supported: true,
                platformNote: null,
                installed: false,
                installedBytes: 0,
              },
              {
                id: 'magenta_mrt3_q4',
                name: 'Magenta RealTime 3 — 4-bit Fast (GPTQ)',
                category: 'ai-jam',
                description: '4-bit GPTQ quantized MRT3 accompaniment model (~35.1 ms/frame on M1 Pro).',
                approxSizeMb: 2250,
                recommended: false,
                supported: true,
                platformNote: null,
                installed: false,
                installedBytes: 0,
              },
              {
                id: 'magenta_mrt3_base',
                name: 'Magenta RealTime 3 — 8-bit Studio',
                category: 'ai-jam',
                description: 'Google Magenta official 8-bit MLX full-duplex AI accompaniment model.',
                approxSizeMb: 3400,
                recommended: false,
                supported: true,
                platformNote: null,
                installed: false,
                installedBytes: 0,
              },
            ],
          };

        case 'get_jam_engine_status':
          return {
            supported: true,
            platformNote: null,
            chipName: 'Apple M3 Max',
            realtimeRecommended: true,
            realtimeRecommendedQ4: true,
            recommendedModelId: 'magenta_mrt3_base',
            pythonReady: false,
            modelInstalled: false,
            modelBytes: 0,
            installedModels: [],
            activeModelId: null,
            running: false,
            warmingUp: false,
            workerWarm: false,
            isSettingUp: false,
            error: null,
            activeRole: null,
            activePrompt: null,
          };

        case 'stop_jam_session':
        case 'update_jam_params':
        case 'reset_jam_context':
          return null;

        case 'get_tracks_engine_status':
        case 'start_tracks_engine':
        case 'setup_tracks_engine':
          return {
            running: true,
            apiUrl: tracksApiUrl,
            pythonReady: true,
            beatTrackerReady: true,
            sttReady: true,
            ffmpegReady: true,
            nativeDecoderReady: true,
            uvReady: true,
            pythonPath: '/Users/test/GuitaristTools/venv/bin/python',
            engineDir: '/Users/test/GuitaristTools/tracks-engine',
            storageDir: `${dataDir}/tracks`,
            modelsCacheDir: `${dataDir}/models_cache`,
            isSettingUp: false,
            error: null,
          };

        case 'tab_ai_has_key': {
          const provider = String(args?.provider ?? '');
          if (tabAiSessionKeys.has(provider)) return true;
          const stored = await osKeyStoreCall('get', provider);
          return stored.present;
        }

        case 'tab_ai_key_status': {
          const provider = String(args?.provider ?? '');
          const stored = await osKeyStoreCall('get', provider);
          const remembered = stored.present;
          const configured = tabAiSessionKeys.has(provider) || remembered;
          return {
            configured,
            remembered,
            storeAvailable: stored.available,
            storedForSessionOnly: false,
          };
        }

        case 'tab_ai_set_key': {
          const provider = String(args?.provider ?? '');
          const key = String(args?.key ?? '').trim();
          const remember = Boolean(args?.remember);
          if (!key) {
            tabAiSessionKeys.delete(provider);
            const cleared = await osKeyStoreCall('delete', provider);
            return {
              configured: false,
              remembered: false,
              storeAvailable: cleared.available,
              storedForSessionOnly: false,
            };
          }
          tabAiSessionKeys.set(provider, key);
          if (remember) {
            const saved = await osKeyStoreCall('set', provider, key);
            if (!saved.available) {
              return {
                configured: true,
                remembered: false,
                storeAvailable: false,
                storedForSessionOnly: true,
              };
            }
            return {
              configured: true,
              remembered: true,
              storeAvailable: true,
              storedForSessionOnly: false,
            };
          }
          const cleared = await osKeyStoreCall('delete', provider);
          return {
            configured: true,
            remembered: false,
            storeAvailable: cleared.available,
            storedForSessionOnly: false,
          };
        }

        case 'tab_ai_forget_key': {
          const provider = String(args?.provider ?? '');
          tabAiSessionKeys.delete(provider);
          const cleared = await osKeyStoreCall('delete', provider);
          return {
            configured: false,
            remembered: false,
            storeAvailable: cleared.available,
            storedForSessionOnly: false,
          };
        }

        case 'mobile_rec_list':
          return [];

        case 'mobile_rec_export':
        case 'mobile_rec_share':
          return { savedPath: `${dataDir}/Recordings/export.wav`, fileName: 'export.wav' };

        default:
          return null;
      }
    };

    const win = window as unknown as Record<string, unknown>;
    win.isTauri = true;
    win.__TAURI_INTERNALS__ = {
      invoke,
      transformCallback: (callback: (payload: unknown) => void, once = false) => {
        const id = nextCallbackId++;
        callbacks.set(id, (payload: unknown) => {
          if (once) callbacks.delete(id);
          callback(payload);
        });
        return id;
      },
      unregisterCallback: (id: number) => {
        callbacks.delete(id);
      },
      convertFileSrc: (filePath: string) => filePath,
    };
    win.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (eventName: string, eventId: number) => {
        listenersByEvent.get(eventName)?.delete(eventId);
      },
    };
    win.__GT_TEST_TAURI__ = {
      calls,
      emit: emitEvent,
      getDocs: loadDocs,
      setUpdaterConfig: (patch: DesktopUpdaterMockConfig) => {
        updaterConfig = { ...updaterConfig, ...patch };
      },
      setAudioDevices: (nextDevices: DesktopAudioDevicesMockConfig) => {
        audioDevices = nextDevices;
      },
    };
  },
  {
    tracksApiUrl: MOCK_TRACKS_API_URL,
    initialUpdater: options.updater ?? {},
    initialAudioDevices: options.audioDevices ?? null,
    initialDocsByDir: options.initialDocsByDir ?? null,
    corruptDocKeys: options.corruptDocKeys ?? [],
    initialTabAiStoreAvailable: tabAiStoreAvailable,
  },
  );
}

/** Updates the desktop harness mock OS audio device catalog at runtime inside a test. */
export async function setDesktopAudioDevicesMock(
  page: Page,
  nextDevices: DesktopAudioDevicesMockConfig,
): Promise<void> {
  await page.evaluate((devices) => {
    const bridge = (window as unknown as {
      __GT_TEST_TAURI__?: { setAudioDevices?: (d: DesktopAudioDevicesMockConfig) => void };
    }).__GT_TEST_TAURI__;
    bridge?.setAudioDevices?.(devices);
  }, nextDevices);
}

/** Updates the desktop harness mock updater configuration at runtime inside a test. */
export async function setDesktopUpdaterMock(
  page: Page,
  patch: DesktopUpdaterMockConfig,
): Promise<void> {
  await page.evaluate((nextPatch) => {
    const bridge = (window as unknown as {
      __GT_TEST_TAURI__?: { setUpdaterConfig?: (cfg: DesktopUpdaterMockConfig) => void };
    }).__GT_TEST_TAURI__;
    bridge?.setUpdaterConfig?.(nextPatch);
  }, patch);
}

/** Returns all Tauri IPC commands invoked during the current page lifecycle. */
export async function getTauriInvocations(page: Page): Promise<TauriInvocationRecord[]> {
  return page.evaluate(() => {
    const bridge = (window as unknown as { __GT_TEST_TAURI__?: { calls: TauriInvocationRecord[] } })
      .__GT_TEST_TAURI__;
    return bridge ? bridge.calls.map((c) => ({ cmd: c.cmd, args: c.args })) : [];
  });
}

/** Emits a simulated Tauri backend event (e.g. `rhythm:frame`, `tracks:setup-log`) into the frontend. */
export async function emitTauriEvent(page: Page, eventName: string, payload: unknown): Promise<void> {
  await page.evaluate(
    ({ name, data }) => {
      const bridge = (window as unknown as {
        __GT_TEST_TAURI__?: { emit: (ev: string, p: unknown) => void };
      }).__GT_TEST_TAURI__;
      bridge?.emit(name, data);
    },
    { name: eventName, data: payload },
  );
}
