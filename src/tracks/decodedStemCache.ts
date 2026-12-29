import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import type { DecodedStemSet } from './audioWaveforms';
import type { StemMetadata } from './types';

export interface DecodedStemCacheLimits {
  readonly maxBytes: number;
  readonly maxEntries: number;
  readonly keepMostRecentOverBudget: boolean;
}

export interface CachedStemLookup {
  readonly hit: DecodedStemSet;
  readonly missingStems: readonly StemMetadata[];
  readonly hasAnyHit: boolean;
  readonly isCompleteHit: boolean;
}

interface StemFileSignature {
  readonly filename: string;
  readonly sizeBytes: number;
}

interface CachedSongEntry {
  readonly key: string;
  readonly apiBaseUrl: string;
  readonly jobId: string;
  readonly separationToken: string;
  readonly signatures: Map<string, StemFileSignature>;
  readonly deferredStemIds: Set<string>;
  readonly buffers: Record<string, AudioBuffer>;
  readonly waveforms: Record<string, Float32Array>;
  duration: number;
  byteSize: number;
}

export interface MergeDecodedStemsOptions {
  /** Marks these stems as inactive guitar-mode stems eligible for Stage-1 pruning before whole-song eviction. */
  readonly deferred?: boolean;
}

const MIB = 1024 * 1024;
const DESKTOP_DEFAULT_MAX_BYTES = 1792 * MIB;
const DESKTOP_LOW_RAM_MAX_BYTES = 768 * MIB;
const MOBILE_MAX_BYTES = 256 * MIB;
const FLOAT32_BYTES_PER_SAMPLE = 4;

/** Estimates resident decoded PCM + peak buffer memory for a single stem. */
export function estimateDecodedStemBytes(buffer: AudioBuffer, peaks?: Float32Array): number {
  const channels = Number.isFinite(buffer.numberOfChannels) ? Math.max(1, buffer.numberOfChannels) : 2;
  const length = Number.isFinite(buffer.length) ? Math.max(0, buffer.length) : 0;
  const pcmBytes = channels * length * FLOAT32_BYTES_PER_SAMPLE;
  const peakBytes = peaks ? peaks.byteLength : 0;
  return pcmBytes + peakBytes;
}

function buildCacheKey(apiBaseUrl: string, jobId: string, separationToken: string): string {
  return `${apiBaseUrl}\0${jobId}\0${separationToken}`;
}

function isCompactTouchViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.matchMedia?.('(pointer: coarse)')?.matches || window.innerWidth <= 640);
}

/** Resolves platform-appropriate memory and entry limits for the decoded stem cache. */
export function resolveDefaultDecodedStemCacheLimits(): DecodedStemCacheLimits {
  const { isMobileNativeApp } = getRuntimeCapabilities();
  if (isMobileNativeApp || isCompactTouchViewport()) {
    return {
      maxBytes: MOBILE_MAX_BYTES,
      maxEntries: 1,
      keepMostRecentOverBudget: false,
    };
  }
  const deviceMemory =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  if (typeof deviceMemory === 'number' && Number.isFinite(deviceMemory) && deviceMemory <= 4) {
    return {
      maxBytes: DESKTOP_LOW_RAM_MAX_BYTES,
      maxEntries: 2,
      keepMostRecentOverBudget: true,
    };
  }
  return {
    maxBytes: DESKTOP_DEFAULT_MAX_BYTES,
    maxEntries: 3,
    keepMostRecentOverBudget: true,
  };
}

function recomputeEntryMetrics(entry: CachedSongEntry): void {
  let duration = 0;
  let totalBytes = 0;
  for (const [stemId, buffer] of Object.entries(entry.buffers)) {
    if (buffer.duration > duration) duration = buffer.duration;
    totalBytes += estimateDecodedStemBytes(buffer, entry.waveforms[stemId]);
  }
  entry.duration = duration;
  entry.byteSize = totalBytes;
}

/**
 * Byte-bounded LRU cache of decoded multi-track `AudioBuffer`s and waveform peaks.
 * Preserves decoded stems across `<StemMixer>` unmounts so returning to a song or
 * switching between recent songs is instant without leaking unbounded RAM.
 */
export class DecodedStemCache {
  private readonly entries = new Map<string, CachedSongEntry>();
  private readonly getLimits: () => DecodedStemCacheLimits;
  private cachedTotalBytes = 0;

  constructor(limits?: DecodedStemCacheLimits | (() => DecodedStemCacheLimits)) {
    if (typeof limits === 'function') {
      this.getLimits = limits;
    } else if (limits) {
      this.getLimits = () => limits;
    } else {
      this.getLimits = resolveDefaultDecodedStemCacheLimits;
    }
  }

  get entryCount(): number {
    return this.entries.size;
  }

  get totalBytes(): number {
    return this.cachedTotalBytes;
  }

  /** Looks up matching cached stems for a separation run and reports any uncached stems. */
  lookup(
    apiBaseUrl: string,
    jobId: string,
    separationToken: string,
    requestedStems: readonly StemMetadata[],
  ): CachedStemLookup {
    const key = buildCacheKey(apiBaseUrl, jobId, separationToken);
    const entry = this.entries.get(key);
    const buffers: Record<string, AudioBuffer> = {};
    const waveforms: Record<string, Float32Array> = {};
    const missingStems: StemMetadata[] = [];
    let duration = 0;

    if (!entry) {
      return {
        hit: { buffers, waveforms, duration },
        missingStems: [...requestedStems],
        hasAnyHit: false,
        isCompleteHit: requestedStems.length === 0,
      };
    }

    for (const stem of requestedStems) {
      const sig = entry.signatures.get(stem.id);
      const buffer = entry.buffers[stem.id];
      const peaks = entry.waveforms[stem.id];
      const matches =
        sig !== undefined &&
        buffer !== undefined &&
        peaks !== undefined &&
        sig.filename === (stem.filename ?? '') &&
        sig.sizeBytes === (stem.size_bytes ?? 0);

      if (matches) {
        buffers[stem.id] = buffer;
        waveforms[stem.id] = peaks;
        if (buffer.duration > duration) duration = buffer.duration;
      } else {
        missingStems.push(stem);
      }
    }

    const hasAnyHit = Object.keys(buffers).length > 0;
    if (hasAnyHit) {
      this.touchEntry(entry);
    }

    return {
      hit: { buffers, waveforms, duration },
      missingStems,
      hasAnyHit,
      isCompleteHit: missingStems.length === 0,
    };
  }

  /** Merges newly decoded stems into the cache entry and evicts LRU entries over budget. */
  merge(
    apiBaseUrl: string,
    jobId: string,
    separationToken: string,
    stems: readonly StemMetadata[],
    decoded: DecodedStemSet,
    options?: MergeDecodedStemsOptions,
  ): void {
    const limits = this.getLimits();
    if (limits.maxEntries <= 0 || limits.maxBytes <= 0) return;

    this.evictStaleTokensForJob(apiBaseUrl, jobId, separationToken);

    const key = buildCacheKey(apiBaseUrl, jobId, separationToken);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        key,
        apiBaseUrl,
        jobId,
        separationToken,
        signatures: new Map(),
        deferredStemIds: new Set(),
        buffers: {},
        waveforms: {},
        duration: 0,
        byteSize: 0,
      };
    } else {
      this.cachedTotalBytes = Math.max(0, this.cachedTotalBytes - entry.byteSize);
    }

    const isDeferred = options?.deferred === true;
    for (const stem of stems) {
      const buffer = decoded.buffers[stem.id];
      const peaks = decoded.waveforms[stem.id];
      if (!buffer || !peaks) continue;
      entry.buffers[stem.id] = buffer;
      entry.waveforms[stem.id] = peaks;
      entry.signatures.set(stem.id, {
        filename: stem.filename ?? '',
        sizeBytes: stem.size_bytes ?? 0,
      });
      if (isDeferred) {
        entry.deferredStemIds.add(stem.id);
      } else {
        entry.deferredStemIds.delete(stem.id);
      }
    }

    recomputeEntryMetrics(entry);
    if (Object.keys(entry.buffers).length === 0) {
      this.entries.delete(key);
      return;
    }

    this.entries.delete(key);
    this.entries.set(key, entry);
    this.cachedTotalBytes += entry.byteSize;
    this.enforceLimits(limits);
  }

  /** Updates which stems in a cached song are inactive (eligible for Stage-1 trim under memory pressure). */
  setDeferredStemIds(
    apiBaseUrl: string,
    jobId: string,
    separationToken: string,
    deferredStemIds: readonly string[],
  ): void {
    const entry = this.entries.get(buildCacheKey(apiBaseUrl, jobId, separationToken));
    if (!entry) return;
    entry.deferredStemIds.clear();
    for (const stemId of deferredStemIds) {
      if (entry.buffers[stemId]) {
        entry.deferredStemIds.add(stemId);
      }
    }
  }

  /** Removes deleted stems from any cached entry for `jobId` while retaining surviving stems. */
  pruneJobStems(jobId: string, remainingStems: readonly StemMetadata[]): void {
    const keepIds = new Set(remainingStems.map((s) => s.id));
    for (const [key, entry] of [...this.entries.entries()]) {
      if (entry.jobId !== jobId) continue;
      this.cachedTotalBytes = Math.max(0, this.cachedTotalBytes - entry.byteSize);
      for (const stemId of Object.keys(entry.buffers)) {
        if (!keepIds.has(stemId)) {
          delete entry.buffers[stemId];
          delete entry.waveforms[stemId];
          entry.signatures.delete(stemId);
          entry.deferredStemIds.delete(stemId);
        }
      }
      recomputeEntryMetrics(entry);
      if (Object.keys(entry.buffers).length === 0) {
        this.entries.delete(key);
      } else {
        this.cachedTotalBytes += entry.byteSize;
      }
    }
  }

  /** Invalidates all cached entries belonging to `jobId` (e.g. on song delete or re-separation). */
  invalidateJob(jobId: string): void {
    for (const [key, entry] of [...this.entries.entries()]) {
      if (entry.jobId !== jobId) continue;
      this.cachedTotalBytes = Math.max(0, this.cachedTotalBytes - entry.byteSize);
      this.entries.delete(key);
    }
  }

  /** Drops all cached audio buffers immediately. */
  clear(): void {
    this.entries.clear();
    this.cachedTotalBytes = 0;
  }

  private touchEntry(entry: CachedSongEntry): void {
    this.entries.delete(entry.key);
    this.entries.set(entry.key, entry);
  }

  private evictStaleTokensForJob(
    apiBaseUrl: string,
    jobId: string,
    activeSeparationToken: string,
  ): void {
    for (const [key, entry] of [...this.entries.entries()]) {
      if (
        entry.apiBaseUrl === apiBaseUrl &&
        entry.jobId === jobId &&
        entry.separationToken !== activeSeparationToken
      ) {
        this.cachedTotalBytes = Math.max(0, this.cachedTotalBytes - entry.byteSize);
        this.entries.delete(key);
      }
    }
  }

  private enforceLimits(limits: DecodedStemCacheLimits): void {
    const minRetained = limits.keepMostRecentOverBudget ? 1 : 0;
    while (this.entries.size > limits.maxEntries) {
      this.evictOldest();
    }
    if (this.cachedTotalBytes > limits.maxBytes) {
      this.trimDeferredStemsFromOlderEntries(limits.maxBytes);
    }
    while (this.cachedTotalBytes > limits.maxBytes && this.entries.size > minRetained) {
      this.evictOldest();
    }
  }

  /**
   * Stage-1 eviction: drops inactive guitar-mode stems from older cached songs (oldest first,
   * preserving the most recently opened song) so more active songs stay warm within `maxBytes`.
   */
  private trimDeferredStemsFromOlderEntries(maxBytes: number): void {
    const ordered = [...this.entries.values()];
    const trimmableCount = Math.max(0, ordered.length - 1);
    for (let i = 0; i < trimmableCount && this.cachedTotalBytes > maxBytes; i += 1) {
      const entry = ordered[i]!;
      if (entry.deferredStemIds.size === 0) continue;

      for (const stemId of [...entry.deferredStemIds]) {
        const buffer = entry.buffers[stemId];
        if (!buffer) {
          entry.deferredStemIds.delete(stemId);
          continue;
        }
        const freed = estimateDecodedStemBytes(buffer, entry.waveforms[stemId]);
        delete entry.buffers[stemId];
        delete entry.waveforms[stemId];
        entry.signatures.delete(stemId);
        entry.deferredStemIds.delete(stemId);
        entry.byteSize = Math.max(0, entry.byteSize - freed);
        this.cachedTotalBytes = Math.max(0, this.cachedTotalBytes - freed);
        if (this.cachedTotalBytes <= maxBytes) break;
      }

      if (Object.keys(entry.buffers).length === 0) {
        this.cachedTotalBytes = Math.max(0, this.cachedTotalBytes - entry.byteSize);
        this.entries.delete(entry.key);
      } else {
        let maxDuration = 0;
        for (const buf of Object.values(entry.buffers)) {
          if (buf.duration > maxDuration) maxDuration = buf.duration;
        }
        entry.duration = maxDuration;
      }
    }
  }

  private evictOldest(): void {
    const oldestKey = this.entries.keys().next().value;
    if (oldestKey === undefined) return;
    const oldest = this.entries.get(oldestKey);
    if (oldest) {
      this.cachedTotalBytes = Math.max(0, this.cachedTotalBytes - oldest.byteSize);
    }
    this.entries.delete(oldestKey);
  }
}

export const decodedStemCache = new DecodedStemCache();

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => {
    decodedStemCache.clear();
  });
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && getRuntimeCapabilities().isMobileNativeApp) {
      decodedStemCache.clear();
    }
  });
}
