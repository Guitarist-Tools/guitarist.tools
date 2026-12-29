import { isStemActiveForGuitarMode } from './guitarMix';
import { readLocalTrackStem, stemAudioUrl } from './tracksApi';
import type { GuitarMixMode, StemMetadata, TrackJobRecord, TrackMixState } from './types';
import {
  createAudioBufferFromChannels,
  decodePcmWavDirectlyToAudioBuffer,
  DEFAULT_WAV_PEAK_BARS,
  parsePcmWavHeader,
  type DecodedAudioStem,
} from './wavFastDecode';
import {
  getSharedWavDecodePool,
  isWavDecodeWorkerSupported,
} from './wavDecodeWorkerPool';

/** High-resolution peak count per stem so up to 16x zoomed waveform sections stay crisp. */
export const DEFAULT_PEAK_BARS = DEFAULT_WAV_PEAK_BARS;

const MAX_DECODE_CONCURRENCY = 6;

export interface LoadAndDecodeStemsOptions {
  readonly concurrency?: number;
  readonly cacheVersion?: string;
  readonly useWorkers?: boolean;
  readonly preferNativeRead?: boolean;
}

export interface DecodedStemSet {
  readonly buffers: Record<string, AudioBuffer>;
  readonly waveforms: Record<string, Float32Array>;
  readonly duration: number;
}

/** Stable identity token for a single separation run; unchanged by stem deletion or metadata edits. */
export function buildSeparationToken(
  job: Pick<TrackJobRecord, 'separation_started_at' | 'mode' | 'output_format' | 'split_guitar'>,
): string {
  return `${job.separation_started_at ?? ''}|${job.mode}|${job.output_format}|${job.split_guitar ? '1' : '0'}`;
}

/** Returns true iff `next` is a non-empty strict subset of `previous` from the same separation run. */
export function isPureStemSubsetDeletion(
  previous: readonly StemMetadata[],
  next: readonly StemMetadata[],
  previousSeparationToken?: string,
  nextSeparationToken?: string,
): boolean {
  if (previousSeparationToken !== nextSeparationToken) return false;
  if (next.length === 0 || next.length >= previous.length) return false;
  for (const stem of next) {
    const old = previous.find((s) => s.id === stem.id);
    if (!old || old.filename !== stem.filename || old.size_bytes !== stem.size_bytes) return false;
  }
  return true;
}

/** Reuse decoded audio only when the new files are a strict subset of the same separation run. */
export function remainingDecodedStems(
  decoded: DecodedStemSet,
  previous: readonly StemMetadata[],
  remaining: readonly StemMetadata[],
  previousSeparationToken?: string,
  nextSeparationToken?: string,
): DecodedStemSet | null {
  if (previousSeparationToken !== nextSeparationToken) return null;
  if (remaining.length >= previous.length) return null;
  const buffers: Record<string, AudioBuffer> = {};
  const waveforms: Record<string, Float32Array> = {};
  let duration = 0;
  for (const stem of remaining) {
    const old = previous.find((s) => s.id === stem.id);
    const buffer = decoded.buffers[stem.id];
    const peaks = decoded.waveforms[stem.id];
    if (!old || !buffer || !peaks) return null;
    if (old.filename !== stem.filename || old.size_bytes !== stem.size_bytes) return null;
    buffers[stem.id] = buffer;
    waveforms[stem.id] = peaks;
    duration = Math.max(duration, buffer.duration);
  }
  return { buffers, waveforms, duration };
}

async function fetchStemArrayBuffer(
  apiBaseUrl: string,
  jobId: string,
  stem: StemMetadata,
  signal: AbortSignal | undefined,
  cacheVersion: string | undefined,
  preferNativeRead: boolean,
): Promise<ArrayBuffer | null> {
  if (preferNativeRead) {
    const nativeBytes = await readLocalTrackStem(apiBaseUrl, jobId, stem);
    if (signal?.aborted) return null;
    if (nativeBytes) return nativeBytes;
  }

  const response = await fetch(stemAudioUrl(apiBaseUrl, jobId, stem.id, false, cacheVersion), {
    signal,
    cache: cacheVersion ? 'default' : 'no-store',
  });
  if (!response.ok) {
    throw new Error(`Failed to load ${stem.label} stem`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return signal?.aborted ? null : arrayBuffer;
}

async function decodeStemBytes(
  ctx: AudioContext,
  arrayBuffer: ArrayBuffer,
  signal: AbortSignal | undefined,
  useWorkers: boolean,
  refetchBytes: () => Promise<ArrayBuffer | null>,
): Promise<DecodedAudioStem | null> {
  const wavHeader = parsePcmWavHeader(arrayBuffer);
  if (wavHeader) {
    if (useWorkers && isWavDecodeWorkerSupported()) {
      const workerDecoded = await getSharedWavDecodePool().decode(
        arrayBuffer,
        DEFAULT_PEAK_BARS,
        signal,
      );
      if (signal?.aborted) return null;
      if (workerDecoded) {
        return {
          buffer: createAudioBufferFromChannels(
            ctx,
            workerDecoded.channels,
            workerDecoded.sampleRate,
          ),
          peaks: workerDecoded.peaks,
        };
      }
      // Worker failed unexpectedly after taking ownership of `arrayBuffer`; re-read once for fallback.
      const retryBytes = await refetchBytes();
      if (!retryBytes || signal?.aborted) return null;
      const directRetry = decodePcmWavDirectlyToAudioBuffer(ctx, retryBytes, DEFAULT_PEAK_BARS);
      if (directRetry) return directRetry;
      const fallbackBuf = await ctx.decodeAudioData(retryBytes);
      if (signal?.aborted) return null;
      return { buffer: fallbackBuf, peaks: computeWaveformPeaks(fallbackBuf) };
    }

    const direct = decodePcmWavDirectlyToAudioBuffer(ctx, arrayBuffer, DEFAULT_PEAK_BARS);
    if (direct) return direct;
  }

  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
  if (signal?.aborted) return null;
  return { buffer: audioBuffer, peaks: computeWaveformPeaks(audioBuffer) };
}

/** Fetches and decodes extracted audio stems with bounded concurrency, native IPC, and WAV fast-path. */
export async function loadAndDecodeStems(
  ctx: AudioContext,
  apiBaseUrl: string,
  jobId: string,
  stems: readonly StemMetadata[],
  signal?: AbortSignal,
  concurrencyOrOptions: number | LoadAndDecodeStemsOptions = 4,
): Promise<DecodedStemSet> {
  const options: LoadAndDecodeStemsOptions =
    typeof concurrencyOrOptions === 'number'
      ? { concurrency: concurrencyOrOptions }
      : concurrencyOrOptions;
  const buffers: Record<string, AudioBuffer> = {};
  const waveforms: Record<string, Float32Array> = {};
  let duration = 0;

  if (stems.length === 0) {
    return { buffers, waveforms, duration };
  }

  const requestedConcurrency = options.concurrency ?? 4;
  const safeConcurrency = Math.max(1, Math.min(MAX_DECODE_CONCURRENCY, Math.round(requestedConcurrency)));
  const cacheVersion = options.cacheVersion?.trim() ? options.cacheVersion : undefined;
  const useWorkers = options.useWorkers === true;
  const preferNativeRead = options.preferNativeRead !== false;
  let nextIdx = 0;

  const worker = async (): Promise<void> => {
    while (nextIdx < stems.length) {
      if (signal?.aborted) return;
      const stem = stems[nextIdx++]!;
      const loadBytes = () =>
        fetchStemArrayBuffer(apiBaseUrl, jobId, stem, signal, cacheVersion, preferNativeRead);
      const arrayBuffer = await loadBytes();
      if (!arrayBuffer || signal?.aborted) return;
      const decoded = await decodeStemBytes(ctx, arrayBuffer, signal, useWorkers, loadBytes);
      if (!decoded || signal?.aborted) return;
      buffers[stem.id] = decoded.buffer;
      waveforms[stem.id] = decoded.peaks;
      if (decoded.buffer.duration > duration) duration = decoded.buffer.duration;
    }
  };

  await Promise.all(Array.from({ length: Math.min(safeConcurrency, stems.length) }, () => worker()));

  return { buffers, waveforms, duration };
}

/** Downsamples an AudioBuffer channel into normalized [0, 1] peak bars for canvas waveform rendering. */
export function computeWaveformPeaks(buffer: AudioBuffer, bars = DEFAULT_PEAK_BARS): Float32Array {
  const channelData = buffer.getChannelData(0);
  const peaks = new Float32Array(bars);
  const blockSize = Math.max(1, Math.floor(channelData.length / bars));

  let maxPeak = 0.001;
  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(start + blockSize, channelData.length);
    let peak = 0;
    for (let j = start; j < end; j += Math.max(1, Math.floor(blockSize / 64))) {
      const magnitude = Math.abs(channelData[j] ?? 0);
      if (magnitude > peak) peak = magnitude;
    }
    peaks[i] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  for (let i = 0; i < bars; i++) {
    peaks[i] = (peaks[i] ?? 0) / maxPeak;
  }
  return peaks;
}

/**
 * Combines decoded per-stem peaks into a single normalized full-song waveform graphic,
 * honoring guitar mix mode (split vs. combined) and active mute/solo/volume states.
 */
export function computeMasterWaveformPeaks(
  waveforms: Readonly<Record<string, Float32Array>>,
  stems: readonly StemMetadata[],
  guitarMode: GuitarMixMode,
  hasSplitGuitar: boolean,
  mixState?: Readonly<Record<string, TrackMixState>>,
): Float32Array | undefined {
  const included: { peaks: Float32Array; weight: number }[] = [];
  const activeStems = stems.filter((s) => isStemActiveForGuitarMode(s, hasSplitGuitar, guitarMode));
  const hasAnySolo = activeStems.some((s) => mixState?.[s.id]?.isSolo);

  for (const stem of activeStems) {
    const peaks = waveforms[stem.id];
    if (!peaks || peaks.length === 0) continue;

    let weight = 1;
    if (mixState) {
      const state = mixState[stem.id];
      if (state) {
        if (state.isMuted || (hasAnySolo && !state.isSolo)) {
          weight = 0.08;
        } else {
          weight = Math.max(0.1, state.volume);
        }
      }
    }
    included.push({ peaks, weight });
  }

  if (included.length === 0) return undefined;
  const length = included[0]!.peaks.length;
  const combined = new Float32Array(length);
  let maxVal = 0.001;

  for (let i = 0; i < length; i++) {
    let sumSq = 0;
    let peakVal = 0;
    for (const entry of included) {
      const v = (entry.peaks[i] ?? 0) * entry.weight;
      sumSq += v * v;
      if (v > peakVal) peakVal = v;
    }
    // Blend RMS energy with transient peak so full-mix waveform shows both density & attacks
    const blended = Math.sqrt(sumSq / included.length) * 0.65 + peakVal * 0.35;
    combined[i] = blended;
    if (blended > maxVal) maxVal = blended;
  }

  for (let i = 0; i < length; i++) {
    combined[i] = (combined[i] ?? 0) / maxVal;
  }
  return combined;
}

export interface FormatTrackTimeOptions {
  readonly showMilliseconds?: boolean;
}

/**
 * Formats a track timestamp as `m:ss`, or `m:ss.SSS` when `showMilliseconds` is enabled.
 */
export function formatTrackTime(seconds: number, options?: FormatTrackTimeOptions): string {
  const showMilliseconds = options?.showMilliseconds === true;
  if (!Number.isFinite(seconds) || seconds < 0) {
    return showMilliseconds ? '0:00.000' : '0:00';
  }
  if (showMilliseconds) {
    const totalMs = Math.round(seconds * 1000);
    const ms = totalMs % 1000;
    const whole = Math.floor(totalMs / 1000);
    const mins = Math.floor(whole / 60);
    const secs = whole % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
  }
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatTrackFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
