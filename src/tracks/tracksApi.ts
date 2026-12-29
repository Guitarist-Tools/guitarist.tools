import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import type { InstrumentFamily } from '../domain/modes/types';
import type { TabBar, TabTrackRole } from '../domain/tabModel';
import { extractEmbeddedId3Artwork } from './id3Artwork';
import type { TabSyncResult } from './tabSyncMath';
import type {
  BeatGrid,
  BeatMap,
  BeatMapOverridesPatch,
  ReseparateTrackOptions,
  StemMetadata,
  TrackJobMetadataPatch,
  TrackJobRecord,
  TracksEngineStatus,
  TracksHealthInfo,
  TrackUploadOptions,
} from './types';

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

/** Queries the Rust sidecar manager for Track Extraction engine readiness and localhost API URL. */
export async function getTracksEngineStatus(): Promise<TracksEngineStatus | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<TracksEngineStatus>('get_tracks_engine_status');
}

/** Starts (or reuses) the local Python FastAPI Track Extraction sidecar bound to Desktop storage. */
export async function startTracksEngine(): Promise<TracksEngineStatus> {
  const invoke = await getInvoke();
  return invoke<TracksEngineStatus>('start_tracks_engine');
}

/** Creates the app-local Python venv, installs separation dependencies, and boots the engine. */
export async function setupTracksEngine(): Promise<TracksEngineStatus> {
  const invoke = await getInvoke();
  return invoke<TracksEngineStatus>('setup_tracks_engine');
}

/** Subscribes to live setup progress messages emitted by Rust during one-click engine setup. */
export async function subscribeTracksSetupLogs(onLog: (line: string) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<string>('tracks:setup-log', (event) => onLog(event.payload));
  return () => {
    void Promise.resolve(unlisten()).catch(() => {});
  };
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { detail?: string | { msg: string }[] };
    if (Array.isArray(payload.detail)) return payload.detail.map(issue => issue.msg).join(' ');
    return payload.detail ?? `Request failed with status ${response.status}`;
  } catch {
    return `Request failed with status ${response.status}`;
  }
}

const LOCAL_REQUEST_TIMEOUT_MS = 20_000;

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LOCAL_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('Local Track Extraction engine did not respond in time.', { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchTracksHealth(apiBaseUrl: string): Promise<TracksHealthInfo> {
  const response = await fetchWithTimeout(`${apiBaseUrl}/health`, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TracksHealthInfo;
}

export async function listTrackJobs(apiBaseUrl: string, query?: URLSearchParams): Promise<TrackJobRecord[]> {
  const url = query ? `${apiBaseUrl}/jobs?${query}` : `${apiBaseUrl}/jobs`;
  const response = await fetchWithTimeout(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord[];
}

const TRACK_JOBS_PAGE_SIZE = 100;
const TRACK_JOBS_MAX_PAGES = 50;

/** Loads all track jobs across pages so libraries with >25 songs are never truncated. */
export async function listAllTrackJobs(apiBaseUrl: string): Promise<TrackJobRecord[]> {
  const jobs = new Map<string, TrackJobRecord>();
  for (let pageIndex = 0; pageIndex < TRACK_JOBS_MAX_PAGES; pageIndex += 1) {
    const offset = pageIndex * TRACK_JOBS_PAGE_SIZE;
    const page = await listTrackJobs(
      apiBaseUrl,
      new URLSearchParams({
        limit: String(TRACK_JOBS_PAGE_SIZE),
        offset: String(offset),
      }),
    );
    const previousCount = jobs.size;
    for (const job of page) {
      jobs.set(job.id, job);
    }
    if (page.length < TRACK_JOBS_PAGE_SIZE || jobs.size === previousCount) {
      return [...jobs.values()];
    }
  }
  return [...jobs.values()];
}

/** Loads completed jobs across pages for features that resolve older songs by ID. */
export async function listCompletedTrackJobs(apiBaseUrl: string): Promise<TrackJobRecord[]> {
  const jobs = new Map<string, TrackJobRecord>();
  for (let pageIndex = 0; pageIndex < TRACK_JOBS_MAX_PAGES; pageIndex += 1) {
    const offset = pageIndex * TRACK_JOBS_PAGE_SIZE;
    const page = await listTrackJobs(apiBaseUrl, new URLSearchParams({
      limit: String(TRACK_JOBS_PAGE_SIZE), offset: String(offset), job_status: 'completed',
    }));
    const previousCount = jobs.size;
    for (const job of page) {
      if (job.status === 'completed') jobs.set(job.id, job);
    }
    if (page.length < TRACK_JOBS_PAGE_SIZE || jobs.size === previousCount) return [...jobs.values()];
  }
  return [...jobs.values()];
}

export async function getTrackJob(apiBaseUrl: string, jobId: string): Promise<TrackJobRecord> {
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}`, {
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord;
}

// MP3/MP4/M4A/AAC benefit from pure-Rust Symphonia decoding when FFmpeg isn't installed;
// FLAC/OGG/Opus are decoded natively by Python's soundfile/libsndfile without 200 MB WAV inflation.
const RUST_DECODABLE_EXTS = new Set(['mp3', 'm4a', 'mp4', 'aac']);
const MIN_VALID_WAV_BYTES = 45;
const MAX_NATIVE_WAV_UPLOAD_BYTES = 200 * 1024 * 1024;

/** Validates a raw WAV ArrayBuffer returned from Rust native audio decoding. */
export function isValidNativeWavBuffer(buffer: unknown): buffer is ArrayBuffer {
  if (!(buffer instanceof ArrayBuffer)) return false;
  if (buffer.byteLength < MIN_VALID_WAV_BYTES || buffer.byteLength > MAX_NATIVE_WAV_UPLOAD_BYTES) {
    return false;
  }
  const header = new Uint8Array(buffer, 0, 12);
  const riff = String.fromCharCode(header[0]!, header[1]!, header[2]!, header[3]!);
  const wave = String.fromCharCode(header[8]!, header[9]!, header[10]!, header[11]!);
  return riff === 'RIFF' && wave === 'WAVE';
}

async function maybeDecodeAudioNativelyToWav(file: File): Promise<File> {
  if (!isTauriRuntime()) return file;
  const dotIdx = file.name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx + 1).toLowerCase() : '';
  if (!ext || ext === 'wav' || !RUST_DECODABLE_EXTS.has(ext)) return file;

  try {
    const invoke = await getInvoke();
    const raw = await file.arrayBuffer();
    const wavBuf = await invoke<ArrayBuffer>('decode_audio_to_wav', raw, {
      headers: { 'x-audio-ext': ext },
    });
    if (!isValidNativeWavBuffer(wavBuf)) {
      return file;
    }
    const baseName = dotIdx >= 0 ? file.name.slice(0, dotIdx) : file.name;
    return new File([wavBuf], `${baseName}.wav`, { type: 'audio/wav' });
  } catch {
    // Gracefully fall back to uploading the original container (handled by soundfile or FFmpeg)
    return file;
  }
}

export async function uploadTrackForExtraction(
  apiBaseUrl: string,
  file: File,
  options: TrackUploadOptions,
): Promise<TrackJobRecord> {
  let embeddedArtwork: Blob | null = null;
  if (file.name.toLowerCase().endsWith('.mp3')) {
    try {
      embeddedArtwork = extractEmbeddedId3Artwork(await file.arrayBuffer());
    } catch {
      embeddedArtwork = null;
    }
  }

  const uploadFile = await maybeDecodeAudioNativelyToWav(file);
  const formData = new FormData();
  formData.append('file', uploadFile);
  formData.append('mode', options.mode);
  formData.append('output_format', options.outputFormat);
  formData.append('split_guitar', String(options.splitGuitar));
  formData.append('original_filename', file.name);
  if (embeddedArtwork) {
    const ext = embeddedArtwork.type === 'image/png' ? 'png' : 'jpg';
    formData.append('artwork', embeddedArtwork, `cover.${ext}`);
  }

  const response = await fetch(`${apiBaseUrl}/jobs`, {
    method: 'POST',
    body: formData,
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord;
}

export async function deleteTrackJob(apiBaseUrl: string, jobId: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
}

const VALID_JOB_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const VALID_STEM_ID_PATTERN = /^[a-z0-9_-]+$/;

export async function deleteTrackStem(
  apiBaseUrl: string,
  jobId: string,
  stemId: string,
): Promise<TrackJobRecord> {
  // Defense-in-depth: prevent path traversal or route resolution to whole-song DELETE.
  if (!VALID_JOB_ID_PATTERN.test(jobId)) throw new Error('Invalid job ID');
  if (!VALID_STEM_ID_PATTERN.test(stemId)) throw new Error('Invalid stem ID');
  const response = await fetchWithTimeout(stemAudioUrl(apiBaseUrl, jobId, stemId), { method: 'DELETE' });
  if (!response.ok) throw new Error(await parseErrorMessage(response));
  return (await response.json()) as TrackJobRecord;
}

/** Persists user-edited song title, artist, and album metadata on an extracted track job. */
export async function updateTrackJobMetadata(
  apiBaseUrl: string,
  jobId: string,
  patch: TrackJobMetadataPatch,
): Promise<TrackJobRecord> {
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord;
}

/** Re-runs stem separation in place for an existing track while preserving metadata and beat map. */
export async function reseparateTrackJob(
  apiBaseUrl: string,
  jobId: string,
  options: ReseparateTrackOptions,
): Promise<TrackJobRecord> {
  const payload: Record<string, unknown> = { mode: options.mode };
  if (options.outputFormat !== undefined) payload.output_format = options.outputFormat;
  if (options.splitGuitar !== undefined) payload.split_guitar = options.splitGuitar;
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/reseparate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord;
}

/** Uploads or replaces cover artwork (JPEG, PNG, or WebP) on an extracted track job. */
export async function uploadTrackJobArtwork(
  apiBaseUrl: string,
  jobId: string,
  file: File,
): Promise<TrackJobRecord> {
  const formData = new FormData();
  formData.append('artwork', file, file.name || 'cover.jpg');
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/artwork`, {
    method: 'PUT',
    body: formData,
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord;
}

/** Removes cover artwork from an extracted track job. */
export async function deleteTrackJobArtwork(
  apiBaseUrl: string,
  jobId: string,
): Promise<TrackJobRecord> {
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/artwork`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TrackJobRecord;
}

export function subscribeToTrackJob(
  apiBaseUrl: string,
  jobId: string,
  onUpdate: (job: TrackJobRecord) => void,
  onError: () => void,
  onHeartbeat?: (timestampIso: string) => void,
): () => void {
  const source = new EventSource(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/events`);
  const handleProgress = (event: MessageEvent<string>) => {
    try {
      const record = JSON.parse(event.data) as TrackJobRecord;
      onUpdate(record);
      if (record.status === 'completed' || record.status === 'failed') {
        source.close();
      }
    } catch {
      source.close();
      onError();
    }
  };
  const handleHeartbeat = (event: MessageEvent<string>) => {
    if (!onHeartbeat) return;
    try {
      const payload = JSON.parse(event.data) as { ts?: string };
      onHeartbeat(payload.ts ?? new Date().toISOString());
    } catch {
      onHeartbeat(new Date().toISOString());
    }
  };

  source.addEventListener('progress', handleProgress as EventListener);
  source.addEventListener('heartbeat', handleHeartbeat as EventListener);
  source.onerror = () => {
    source.close();
    onError();
  };

  return () => {
    source.removeEventListener('progress', handleProgress as EventListener);
    source.removeEventListener('heartbeat', handleHeartbeat as EventListener);
    source.close();
  };
}

export function stemAudioUrl(
  apiBaseUrl: string,
  jobId: string,
  stemId: string,
  download = false,
  cacheVersion?: string,
): string {
  const base = `${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/stems/${encodeURIComponent(stemId)}`;
  if (download) return `${base}?download=true`;
  if (cacheVersion && cacheVersion.trim().length > 0) {
    return `${base}?v=${encodeURIComponent(cacheVersion)}`;
  }
  return base;
}

/** Returns true when `apiBaseUrl` targets the local host loopback interface. */
export function isLoopbackApiUrl(apiBaseUrl: string): boolean {
  try {
    const parsed = new URL(apiBaseUrl);
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

/** Returns true when running inside Android WebView where Tauri IPC uses JSON postMessage. */
function isAndroidWebView(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent ?? '');
}

export interface ReadLocalTrackStemOptions {
  /** Decode compressed stems (MP3/FLAC/OGG/M4A) to PCM16 WAV natively in Rust via symphonia. */
  readonly decodeCompressed?: boolean;
}

/**
 * Attempts a zero-TCP native Tauri binary IPC read of a local stem file.
 * Skips Android (where Tauri IPC falls back to JSON-array postMessage, making native Rust
 * loopback HTTP faster) and returns `null` on mismatch/failure so callers fall back to HTTP.
 */
export async function readLocalTrackStem(
  apiBaseUrl: string,
  jobId: string,
  stem: Pick<StemMetadata, 'id' | 'filename' | 'size_bytes'>,
  options?: ReadLocalTrackStemOptions,
): Promise<ArrayBuffer | null> {
  if (!isTauriRuntime() || isAndroidWebView() || !isLoopbackApiUrl(apiBaseUrl)) return null;
  if (!VALID_JOB_ID_PATTERN.test(jobId) || !VALID_STEM_ID_PATTERN.test(stem.id)) return null;
  try {
    const invoke = await getInvoke();
    const expectedSizeBytes =
      typeof stem.size_bytes === 'number' && Number.isFinite(stem.size_bytes) && stem.size_bytes > 0
        ? Math.round(stem.size_bytes)
        : undefined;
    const raw = await invoke<ArrayBuffer>('read_local_track_stem', {
      jobId,
      stemId: stem.id,
      filename: stem.filename || undefined,
      expectedSizeBytes,
      decodeCompressed: options?.decodeCompressed !== false,
    });
    if (raw instanceof ArrayBuffer && raw.byteLength > 0) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function downloadAllStemsUrl(apiBaseUrl: string, jobId: string): string {
  return `${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/download`;
}

export function trackArtworkUrl(
  apiBaseUrl: string,
  jobId: string,
  cacheKey?: string | null,
): string {
  const base = `${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/artwork`;
  return cacheKey ? `${base}?v=${encodeURIComponent(cacheKey)}` : base;
}

/** Fetches the persisted BeatMap for a track, returning null if it has not been analyzed yet. */
export async function fetchTrackBeatMap(
  apiBaseUrl: string,
  jobId: string,
): Promise<BeatMap | null> {
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/beat-map`, {
    cache: 'no-store',
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as BeatMap;
}

export class BeatMapConflictError extends Error {}

async function readBeatMapResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const message = await parseErrorMessage(response);
    throw response.status === 409 ? new BeatMapConflictError(message) : new Error(message);
  }
  return response.json();
}

/** Runs on-demand AI beat tracking (Beat This! final0) for an existing extracted track. */
export async function analyzeTrackBeatMap(
  apiBaseUrl: string,
  jobId: string,
  force = false,
  replaceRevision?: number,
): Promise<BeatMap> {
  const query = force ? '?force=true' + (replaceRevision == null ? '' : '&replace_revision=' + replaceRevision) : '';
  const response = await fetch(
    `${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/beat-map${query}`,
    { method: 'POST' },
  );
  return readBeatMapResponse(response);
}

export interface GridPreview {
  readonly example_used?: boolean;
  readonly map: BeatMap;
  readonly conflicts: readonly string[];
}

export interface GridRequest {
  readonly revision: number;
  readonly grid: BeatGrid;
}

export interface BeatGridExample {
  example_start: number;
  example_end: number;
}

export async function previewBeatGrid(
  apiBaseUrl: string, jobId: string, request: GridRequest, reanalyze: boolean, signal: AbortSignal,
  example?: BeatGridExample,
): Promise<GridPreview> {
  const response = await fetch(
    apiBaseUrl + '/jobs/' + encodeURIComponent(jobId) + '/beat-map/preview',
    {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, reanalyze, ...example }),
    },
  );
  return readBeatMapResponse(response);
}

export async function saveBeatGrid(
  apiBaseUrl: string, jobId: string, request: GridRequest,
): Promise<BeatMap> {
  const response = await fetchWithTimeout(
    apiBaseUrl + '/jobs/' + encodeURIComponent(jobId) + '/beat-map',
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    },
  );
  return readBeatMapResponse(response);
}

/** Persists user feel multiplier, downbeat phase, or timing offset overrides on a BeatMap. */
export async function updateTrackBeatMapOverrides(
  apiBaseUrl: string,
  jobId: string,
  patch: BeatMapOverridesPatch,
): Promise<BeatMap> {
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/beat-map`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return readBeatMapResponse(response);
}

/** Synchronizes existing guitar or bass tablature bars to a separated track's real audio timeline. */
export async function syncTrackTab(
  apiBaseUrl: string,
  jobId: string,
  payload: {
    readonly bpm: number;
    readonly role: TabTrackRole;
    readonly instrument?: InstrumentFamily;
    readonly bars: readonly TabBar[];
    readonly force?: boolean;
  },
): Promise<TabSyncResult> {
  const instrument: InstrumentFamily =
    payload.instrument ?? (payload.role === 'bass' ? 'bass' : 'guitar');
  const response = await fetch(`${apiBaseUrl}/jobs/${encodeURIComponent(jobId)}/sync-tab`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bpm: payload.bpm,
      role: payload.role,
      instrument,
      bars: payload.bars,
      force: payload.force ?? false,
    }),
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as TabSyncResult;
}
