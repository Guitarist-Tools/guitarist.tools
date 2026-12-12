import { useCallback, useEffect, useMemo, useState } from 'react';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import { SONG_LADDER } from '../data/songs';
import {
  readSongsLibraryCache,
  writeSongsEngineSnapshot,
  writeSongsLibraryJobs,
} from './songsLibraryCache';
import { getTrackDisplayMetadata } from './trackMetadata';
import { getTracksEngineStatus, listCompletedTrackJobs, listTrackJobs, startTracksEngine } from './tracksApi';
import type { TrackJobRecord } from './types';

export interface AvailableSongOption {
  readonly id: string;
  readonly title: string;
  readonly artist?: string;
  readonly bpm?: number;
  readonly source: 'extracted' | 'ladder';
}

export interface AvailableSongsResult {
  readonly apiBaseUrl: string | null;
  readonly extractedJobs: readonly TrackJobRecord[];
  readonly songOptions: readonly AvailableSongOption[];
  readonly isLoading: boolean;
  readonly engineError: string | null;
  readonly refresh: (autoStart?: boolean) => Promise<void>;
}

export async function fetchExtractedSongs(allowStart: boolean, updateCache = true): Promise<{
  apiBaseUrl: string | null;
  jobs: TrackJobRecord[];
}> {
  if (!isTauriRuntime()) return { apiBaseUrl: null, jobs: [] };
  let status = await getTracksEngineStatus();
  if (status && !status.running && status.pythonReady && allowStart) {
    status = await startTracksEngine();
  }
  if (!status?.running || !status.apiUrl) {
    return { apiBaseUrl: null, jobs: [] };
  }
  const [jobs, recentJobs] = await Promise.all([
    listCompletedTrackJobs(status.apiUrl),
    updateCache ? listTrackJobs(status.apiUrl) : null,
  ]);
  if (recentJobs) {
    writeSongsEngineSnapshot(status, null);
    writeSongsLibraryJobs(recentJobs);
  }
  return {
    apiBaseUrl: status.apiUrl,
    jobs,
  };
}

/**
 * Loads completed multi-track songs from the local Songs sidecar engine (on Desktop)
 * and builds a unified list of song options for Gemini voice planning, Builder, and Session Song Widgets.
 */
export function useAvailableSongs(autoStartEngine = false, requiredJobId?: string): AvailableSongsResult {
  const initialCache = readSongsLibraryCache();
  const [apiBaseUrl, setApiBaseUrl] = useState<string | null>(
    () => (initialCache.engineStatus?.running ? initialCache.engineStatus.apiUrl : null),
  );
  const [extractedJobs, setExtractedJobs] = useState<TrackJobRecord[]>(() =>
    initialCache.jobs.filter((job) => job.status === 'completed'),
  );
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (!isTauriRuntime()) return false;
    if (requiredJobId && !initialCache.jobs.some((job) => job.id === requiredJobId && job.status === 'completed')) {
      return true;
    }
    return initialCache.jobs.length === 0 && !initialCache.hasLoadedFromEngine;
  });
  const [engineError, setEngineError] = useState<string | null>(null);

  const refresh = useCallback(
    async (allowStart = autoStartEngine) => {
      if (!isTauriRuntime()) return;
      setIsLoading(true);
      setEngineError(null);
      try {
        const result = await fetchExtractedSongs(allowStart);
        setApiBaseUrl(result.apiBaseUrl);
        setExtractedJobs(result.jobs);
      } catch (err) {
        setEngineError(err instanceof Error ? err.message : 'Could not load local Songs library.');
      } finally {
        setIsLoading(false);
      }
    },
    [autoStartEngine],
  );

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    void fetchExtractedSongs(autoStartEngine)
      .then((result) => {
        if (!active) return;
        setApiBaseUrl(result.apiBaseUrl);
        setExtractedJobs(result.jobs);
        setEngineError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setEngineError(err instanceof Error ? err.message : 'Could not load local Songs library.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [autoStartEngine]);

  const songOptions = useMemo<AvailableSongOption[]>(() => {
    const extracted: AvailableSongOption[] = extractedJobs.map((job) => {
      const meta = getTrackDisplayMetadata(job);
      return {
        id: job.id,
        title: meta.title,
        artist: meta.artist ?? undefined,
        bpm: job.median_bpm ?? undefined,
        source: 'extracted',
      };
    });

    const extractedTitles = new Set(extracted.map((s) => s.title.toLowerCase()));
    const ladderFallback: AvailableSongOption[] = SONG_LADDER.filter(
      (s) => !extractedTitles.has(s.title.toLowerCase()),
    ).map((s) => ({
      id: s.id,
      title: s.title,
      artist: s.artist,
      bpm: s.bpm,
      source: 'ladder',
    }));

    return [...extracted, ...ladderFallback];
  }, [extractedJobs]);

  return { apiBaseUrl, extractedJobs, songOptions, isLoading, engineError, refresh };
}
