import { getSharedAudioContext } from '../audio/audioContext';
import { newId } from '../domain/studies';
import { MIN_TRACK_LOOP_SEC } from './trackLoopMath';
import { isValidNativeWavBuffer, stemAudioUrl } from './tracksApi';
import { fetchExtractedSongs } from './useAvailableSongs';

export {
  useTranscriptionAudio,
  type TranscriptionPositionListener,
} from './useTranscriptionAudio';

// Only this reference travels with the project. Never persist an engine URL or a file path.
export type TranscriptionSource =
  | { kind: 'wav'; id: string; name: string }
  | { kind: 'song'; jobId: string; stemId: string | null; name: string };

export interface TranscriptionAudio {
  source: TranscriptionSource;
  buffer: AudioBuffer;
  bpm?: number;
}

export interface TranscriptionRelink {
  source: TranscriptionSource;
  duration: number;
}

export function isTranscriptionSource(value: unknown): value is TranscriptionSource {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  if (typeof row.name !== 'string' || !row.name.trim()) return false;
  if (row.kind === 'wav') return typeof row.id === 'string' && !!row.id.trim();
  return row.kind === 'song' && typeof row.jobId === 'string' && !!row.jobId.trim()
    && (row.stemId === null || (typeof row.stemId === 'string' && !!row.stemId.trim()));
}

const STORE = 'recordings';
export class RecordingStorageError extends Error {}
export class RecordingDurationError extends Error {}

async function recordingStore<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('guitarist_tools_transcription_audio_v1', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = operation(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function deleteTranscriptionAudio(source: TranscriptionSource): Promise<void> {
  if (source.kind === 'wav') await recordingStore('readwrite', store => store.delete(source.id));
}

export async function clearTranscriptionAudio(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await recordingStore('readwrite', store => store.clear());
}

export async function recordingBytes(id: string): Promise<ArrayBuffer> {
  const bytes = await recordingStore<ArrayBuffer | undefined>('readonly', store => store.get(id));
  if (!bytes) throw new RecordingStorageError('Missing recording');
  return bytes;
}

/** Never overwrite the only copy. Decode and verify the new WAV before switching references. */
export async function storeClip(bytes: ArrayBuffer, name: string): Promise<TranscriptionAudio> {
  const source = {kind:'wav' as const, id:newId('wav'), name};
  const buffer = await decodeWav(bytes.slice(0));
  let stored = false;
  try {
    await recordingStore('readwrite', store => store.add(bytes, source.id));
    stored = true;
    const saved = await recordingBytes(source.id);
    const original = new Uint8Array(bytes);
    const check = new Uint8Array(saved);
    if (check.length !== original.length) throw new Error('Incomplete WAV');
    for (let i = 0; i < original.length; i++) {
      if (check[i] !== original[i]) throw new Error('WAV verification failed');
    }
  } catch (cause) {
    if (stored) await deleteTranscriptionAudio(source).catch(() => {});
    throw new RecordingStorageError('Could not save audio clip', {cause});
  }
  return {source, buffer};
}

function checkDuration(buffer: AudioBuffer, expected?: number) {
  if (expected !== undefined && Math.abs(buffer.duration - expected) >= 0.05) {
    throw new RecordingDurationError('Recording duration differs');
  }
  if (buffer.duration < MIN_TRACK_LOOP_SEC) throw new Error('Recording is too short');
}

async function decodeWav(data: ArrayBuffer, signal?: AbortSignal, expectedDuration?: number) {
  signal?.throwIfAborted();
  if (!isValidNativeWavBuffer(data)) throw new Error('Invalid WAV');
  const buffer = await getSharedAudioContext().decodeAudioData(data);
  signal?.throwIfAborted();
  checkDuration(buffer, expectedDuration);
  return buffer;
}

export async function importTranscriptionWav(
  file: File, signal?: AbortSignal, relink?: TranscriptionRelink,
): Promise<TranscriptionAudio> {
  if (file.size > 200 * 1024 * 1024) throw new Error('WAV exceeds 200 MiB');
  // File objects in IndexedDB can still depend on the original path. Store the
  // bytes and decode a copy, since decodeAudioData detaches its input.
  const bytes = await file.arrayBuffer();
  const buffer = await decodeWav(bytes.slice(0), signal, relink?.duration);
  // Relinking local bytes must not invalidate the same project on other devices.
  const source = relink?.source.kind === 'wav' ? relink.source
    : { kind: 'wav' as const, id: newId('wav'), name: file.name };
  try {
    await recordingStore('readwrite', store => store.put(bytes, source.id));
  } catch (cause) {
    throw new RecordingStorageError('Could not save recording', { cause });
  }
  if (signal?.aborted) {
    if (source !== relink?.source) await deleteTranscriptionAudio(source);
    signal.throwIfAborted();
  }
  return { source, buffer };
}

// Build the mix one stem at a time. Keeping all 6–8 decoded stems is expensive on phones.
function addStem(mix: AudioBuffer, stem: AudioBuffer) {
  for (let i = 0; i < mix.numberOfChannels; i++) {
    const dst = mix.getChannelData(i);
    const src = stem.getChannelData(i % stem.numberOfChannels);
    const count = Math.min(dst.length, src.length);
    for (let j = 0; j < count; j++) dst[j] = dst[j]! + src[j]!;
  }
}

// Lossy stem exports can sum above full scale. Keep their relative levels and
// stereo balance intact when bringing the mix back into PCM range.
function preventClipping(mix: AudioBuffer) {
  const channels = Array.from({ length: mix.numberOfChannels }, (_, i) => mix.getChannelData(i));
  let peak = 1;
  for (const samples of channels) {
    for (let j = 0; j < samples.length; j++) peak = Math.max(peak, Math.abs(samples[j]!));
  }
  if (peak > 1) {
    for (const samples of channels) {
      for (let j = 0; j < samples.length; j++) samples[j] = samples[j]! / peak;
    }
  }
}

export async function loadTranscriptionAudio(
  source: TranscriptionSource, signal?: AbortSignal, expectedDuration?: number,
): Promise<TranscriptionAudio> {
  signal?.throwIfAborted();
  if (source.kind === 'wav') {
    const bytes = await recordingBytes(source.id);
    return { source, buffer: await decodeWav(bytes, signal, expectedDuration) };
  }

  const { apiBaseUrl, jobs } = await fetchExtractedSongs(true, false);
  signal?.throwIfAborted();
  const job = jobs.find(item => item.id === source.jobId);
  if (!apiBaseUrl || !job) throw new Error('Missing song');
  // As in Songs Studio, exclude split guitar children when the parent is playing.
  const stems = job.stems.filter(stem => source.stemId === null ? !stem.is_sub_stem : stem.id === source.stemId);
  const ctx = getSharedAudioContext();
  let buffer: AudioBuffer | undefined;
  for (const stem of stems) {
    const response = await fetch(stemAudioUrl(apiBaseUrl, job.id, stem.id), {
      signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error('Missing stem');
    const decoded = await ctx.decodeAudioData(await response.arrayBuffer());
    signal?.throwIfAborted();
    if (stems.length === 1) {
      buffer = decoded;
    } else {
      buffer ??= ctx.createBuffer(2, decoded.length, ctx.sampleRate);
      addStem(buffer, decoded);
    }
  }
  if (!buffer) throw new Error('Missing song audio');
  checkDuration(buffer, expectedDuration);
  if (stems.length > 1) preventClipping(buffer);
  return { source, buffer, bpm: job.median_bpm ?? undefined };
}
