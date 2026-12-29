import { describe, expect, it } from 'vitest';
import { DecodedStemCache, estimateDecodedStemBytes } from './decodedStemCache';
import type { StemMetadata } from './types';

function makeStem(id: string, sizeBytes = 10_000, format: 'wav' | 'mp3' = 'wav'): StemMetadata {
  return {
    id,
    label: id,
    group: 'main',
    filename: `${id}.${format}`,
    format,
    size_bytes: sizeBytes,
    is_experimental: false,
    is_sub_stem: false,
    parent_stem: null,
  };
}

function makeFakeBuffer(length: number, channels = 2, sampleRate = 44_100): AudioBuffer {
  return {
    numberOfChannels: channels,
    length,
    sampleRate,
    duration: length / sampleRate,
  } as unknown as AudioBuffer;
}

const API = 'http://127.0.0.1:8123/api';

describe('DecodedStemCache', () => {
  it('returns an immediate complete cache hit on warm lookup and preserves exact AudioBuffer references', () => {
    const cache = new DecodedStemCache({
      maxBytes: 10 * 1024 * 1024,
      maxEntries: 3,
      keepMostRecentOverBudget: true,
    });
    const drums = makeStem('drums', 4096);
    const bass = makeStem('bass', 4096);
    const drumsBuf = makeFakeBuffer(1000);
    const bassBuf = makeFakeBuffer(1500);
    const drumsPeaks = new Float32Array([0.5, 1]);
    const bassPeaks = new Float32Array([0.2, 0.8]);

    cache.merge(API, 'song-1', 'tok-1', [drums, bass], {
      buffers: { drums: drumsBuf, bass: bassBuf },
      waveforms: { drums: drumsPeaks, bass: bassPeaks },
      duration: bassBuf.duration,
    });

    const hit = cache.lookup(API, 'song-1', 'tok-1', [drums, bass]);
    expect(hit.isCompleteHit).toBe(true);
    expect(hit.hasAnyHit).toBe(true);
    expect(hit.missingStems).toEqual([]);
    expect(hit.hit.buffers.drums).toBe(drumsBuf);
    expect(hit.hit.buffers.bass).toBe(bassBuf);
    expect(hit.hit.waveforms.drums).toBe(drumsPeaks);
    expect(hit.hit.duration).toBe(bassBuf.duration);
  });

  it('evicts the least-recently-used song when exceeding byte or entry budgets', () => {
    const stemBuf = makeFakeBuffer(10_000, 2); // 10_000 * 2 * 4 = 80_000 bytes
    const peaks = new Float32Array(100); // 400 bytes
    const oneSongBytes = estimateDecodedStemBytes(stemBuf, peaks);

    const cache = new DecodedStemCache({
      maxBytes: oneSongBytes * 2 + 1024,
      maxEntries: 3,
      keepMostRecentOverBudget: true,
    });
    const drums = makeStem('drums');

    const put = (jobId: string) =>
      cache.merge(API, jobId, 'tok', [drums], {
        buffers: { drums: stemBuf },
        waveforms: { drums: peaks },
        duration: stemBuf.duration,
      });

    put('song-a');
    put('song-b');
    // Touch song-a so song-b becomes the LRU candidate.
    expect(cache.lookup(API, 'song-a', 'tok', [drums]).isCompleteHit).toBe(true);

    put('song-c');
    expect(cache.entryCount).toBe(2);
    expect(cache.lookup(API, 'song-a', 'tok', [drums]).isCompleteHit).toBe(true);
    expect(cache.lookup(API, 'song-c', 'tok', [drums]).isCompleteHit).toBe(true);
    expect(cache.lookup(API, 'song-b', 'tok', [drums]).hasAnyHit).toBe(false);
  });

  it('retains a single oversized song on desktop but strictly evicts on mobile budgets', () => {
    const hugeBuf = makeFakeBuffer(50_000, 2); // 400_000 bytes
    const peaks = new Float32Array(10);
    const drums = makeStem('drums');

    const desktopCache = new DecodedStemCache({
      maxBytes: 100_000,
      maxEntries: 2,
      keepMostRecentOverBudget: true,
    });
    desktopCache.merge(API, 'epic', 'tok', [drums], {
      buffers: { drums: hugeBuf },
      waveforms: { drums: peaks },
      duration: hugeBuf.duration,
    });
    expect(desktopCache.entryCount).toBe(1);

    // Opening a second song evicts the oversized first song immediately.
    desktopCache.merge(API, 'next', 'tok', [drums], {
      buffers: { drums: makeFakeBuffer(1000, 2) },
      waveforms: { drums: peaks },
      duration: 0.1,
    });
    expect(desktopCache.entryCount).toBe(1);
    expect(desktopCache.lookup(API, 'epic', 'tok', [drums]).hasAnyHit).toBe(false);
    expect(desktopCache.lookup(API, 'next', 'tok', [drums]).isCompleteHit).toBe(true);

    // Mobile budget never keeps an entry above maxBytes.
    const mobileCache = new DecodedStemCache({
      maxBytes: 100_000,
      maxEntries: 1,
      keepMostRecentOverBudget: false,
    });
    mobileCache.merge(API, 'epic', 'tok', [drums], {
      buffers: { drums: hugeBuf },
      waveforms: { drums: peaks },
      duration: hugeBuf.duration,
    });
    expect(mobileCache.entryCount).toBe(0);
    expect(mobileCache.totalBytes).toBe(0);
  });

  it('supports partial hits, merges deferred stems, prunes deleted stems, and invalidates stale tokens', () => {
    const cache = new DecodedStemCache({
      maxBytes: 10 * 1024 * 1024,
      maxEntries: 3,
      keepMostRecentOverBudget: true,
    });
    const drums = makeStem('drums', 1000);
    const guitar = makeStem('guitar', 2000);
    const piano = makeStem('piano', 3000);

    // Priority batch caches drums + piano; guitar is still missing.
    cache.merge(API, 'song-1', 'run-1', [drums, piano], {
      buffers: { drums: makeFakeBuffer(1000), piano: makeFakeBuffer(1200) },
      waveforms: { drums: new Float32Array([1]), piano: new Float32Array([1]) },
      duration: 1200 / 44_100,
    });

    const partial = cache.lookup(API, 'song-1', 'run-1', [drums, guitar, piano]);
    expect(partial.hasAnyHit).toBe(true);
    expect(partial.isCompleteHit).toBe(false);
    expect(partial.missingStems.map((s) => s.id)).toEqual(['guitar']);

    // Deferred background batch merges guitar into the same entry.
    cache.merge(API, 'song-1', 'run-1', [guitar], {
      buffers: { guitar: makeFakeBuffer(1300) },
      waveforms: { guitar: new Float32Array([1]) },
      duration: 1300 / 44_100,
    });
    expect(cache.lookup(API, 'song-1', 'run-1', [drums, guitar, piano]).isCompleteHit).toBe(true);

    // Deleting piano prunes it and reclaims its byte accounting.
    const bytesBeforePrune = cache.totalBytes;
    cache.pruneJobStems('song-1', [drums, guitar]);
    expect(cache.totalBytes).toBeLessThan(bytesBeforePrune);
    expect(cache.lookup(API, 'song-1', 'run-1', [drums, guitar]).isCompleteHit).toBe(true);
    expect(cache.lookup(API, 'song-1', 'run-1', [piano]).hasAnyHit).toBe(false);

    // Re-separation changes separationToken -> cache miss and evicts run-1 on next merge.
    expect(cache.lookup(API, 'song-1', 'run-2', [drums, guitar]).hasAnyHit).toBe(false);
    cache.merge(API, 'song-1', 'run-2', [drums], {
      buffers: { drums: makeFakeBuffer(1000) },
      waveforms: { drums: new Float32Array([1]) },
      duration: 1000 / 44_100,
    });
    expect(cache.entryCount).toBe(1);
    expect(cache.lookup(API, 'song-1', 'run-1', [drums]).hasAnyHit).toBe(false);

    // Explicit job invalidation clears all entries for the deleted song.
    cache.invalidateJob('song-1');
    expect(cache.entryCount).toBe(0);
    expect(cache.totalBytes).toBe(0);
  });

  it('prunes deferred inactive guitar stems from older songs before evicting whole songs so 3 songs stay warm', () => {
    const activeBuf = makeFakeBuffer(10_000, 2); // 80_000 bytes
    const deferredBuf = makeFakeBuffer(10_000, 2); // 80_000 bytes
    const peaks = new Float32Array(100); // 400 bytes
    const oneStemBytes = estimateDecodedStemBytes(activeBuf, peaks);

    // Budget holds 4 stems (~321.6 KB): 3 active songs (1 active stem each) + 1 deferred stem on newest song,
    // NOT all 6 stems (3 active + 3 deferred = ~482 KB).
    const cache = new DecodedStemCache({
      maxBytes: oneStemBytes * 4 + 1024,
      maxEntries: 3,
      keepMostRecentOverBudget: true,
    });
    const drums = makeStem('drums');
    const guitar = makeStem('guitar');

    const loadSong = (jobId: string) => {
      cache.merge(
        API,
        jobId,
        'tok',
        [drums],
        {
          buffers: { drums: activeBuf },
          waveforms: { drums: peaks },
          duration: activeBuf.duration,
        },
        { deferred: false },
      );
      cache.merge(
        API,
        jobId,
        'tok',
        [guitar],
        {
          buffers: { guitar: deferredBuf },
          waveforms: { guitar: peaks },
          duration: deferredBuf.duration,
        },
        { deferred: true },
      );
    };

    loadSong('song-1');
    loadSong('song-2');
    loadSong('song-3');

    // All 3 songs remain cached with their active `drums` stem warm!
    expect(cache.entryCount).toBe(3);
    expect(cache.lookup(API, 'song-1', 'tok', [drums]).isCompleteHit).toBe(true);
    expect(cache.lookup(API, 'song-2', 'tok', [drums]).isCompleteHit).toBe(true);
    expect(cache.lookup(API, 'song-3', 'tok', [drums]).isCompleteHit).toBe(true);

    // Older songs' inactive `guitar` stems were trimmed first; newest song kept its `guitar`.
    expect(cache.lookup(API, 'song-1', 'tok', [guitar]).hasAnyHit).toBe(false);
    expect(cache.lookup(API, 'song-2', 'tok', [guitar]).hasAnyHit).toBe(false);
    expect(cache.lookup(API, 'song-3', 'tok', [guitar]).isCompleteHit).toBe(true);
  });

  it('respects setDeferredStemIds when a song switches guitar mode', () => {
    const buf = makeFakeBuffer(10_000, 2);
    const peaks = new Float32Array(100);
    const oneStemBytes = estimateDecodedStemBytes(buf, peaks);
    const cache = new DecodedStemCache({
      maxBytes: oneStemBytes * 3 + 1024,
      maxEntries: 3,
      keepMostRecentOverBudget: true,
    });
    const lead = makeStem('lead_guitar');
    const guitar = makeStem('guitar');

    cache.merge(API, 'song-1', 'tok', [lead], { buffers: { lead_guitar: buf }, waveforms: { lead_guitar: peaks }, duration: 1 }, { deferred: false });
    cache.merge(API, 'song-1', 'tok', [guitar], { buffers: { guitar: buf }, waveforms: { guitar: peaks }, duration: 1 }, { deferred: true });
    // User switches song-1 to Combined mode: `guitar` is now active and `lead_guitar` is deferred.
    cache.setDeferredStemIds(API, 'song-1', 'tok', ['lead_guitar']);

    // Loading song-2 (2 stems) puts total at 4 stems > 3-stem cap -> Stage-1 trims `lead_guitar`, keeping `guitar`!
    cache.merge(API, 'song-2', 'tok', [lead, guitar], {
      buffers: { lead_guitar: buf, guitar: buf },
      waveforms: { lead_guitar: peaks, guitar: peaks },
      duration: 1,
    });

    expect(cache.lookup(API, 'song-1', 'tok', [guitar]).isCompleteHit).toBe(true);
    expect(cache.lookup(API, 'song-1', 'tok', [lead]).hasAnyHit).toBe(false);
  });
});
