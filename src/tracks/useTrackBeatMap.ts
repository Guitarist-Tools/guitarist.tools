import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildEffectiveBeats, type EffectiveBeat } from './beatMapMath';
import {
  analyzeTrackBeatMap,
  BeatMapConflictError,
  fetchTrackBeatMap,
  updateTrackBeatMapOverrides,
} from './tracksApi';
import type { BeatMap, BeatMapOverrides, BeatMapOverridesPatch, BeatMapStatus } from './types';

export interface TrackBeatMapState {
  readonly beatMap: BeatMap | null;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly isLoading: boolean;
  readonly isAnalyzing: boolean;
  readonly error: string | null;
  readonly analyzeNow: (force?: boolean) => Promise<BeatMap | null>;
  readonly updateOverrides: (patch: BeatMapOverridesPatch) => void;
  readonly isSavingOverrides: boolean;
  readonly acceptGrid: (map: BeatMap) => void;
  readonly reload: () => void;
  readonly resetOverrides: () => void;
}

const DEFAULT_OVERRIDES: BeatMapOverrides = {
  tempo_multiplier: 1,
  downbeat_shift: 0,
  offset_ms: 0,
};

/**
 * Loads, retroactively analyzes (for existing library songs), and persists user overrides
 * for a track's variable-tempo BeatMap.
 */
export function useTrackBeatMap(
  apiBaseUrl: string,
  jobId: string,
  initialStatus?: BeatMapStatus,
  onBeatMapReady?: (beatMap: BeatMap) => void,
): TrackBeatMapState {
  const [beatMap, setBeatMap] = useState<BeatMap | null>(null);
  const [isLoading, setIsLoading] = useState(initialStatus !== 'failed');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSavingOverrides, setIsSavingOverrides] = useState(false);
  const pending = useRef<BeatMapOverridesPatch>({});
  const saving = useRef(Promise.resolve());
  const patchTimerRef = useRef<number | null>(null);
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => {
    setIsLoading(true);
    setRefresh(count => count + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    void fetchTrackBeatMap(apiBaseUrl, jobId)
      .then((loaded) => {
        if (cancelled) return;
        setBeatMap(loaded);
        if (refresh && loaded) onBeatMapReady?.(loaded);
        if (!refresh) setError(null);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load beat map.');
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, jobId, refresh, onBeatMapReady]);

  const flushPatch = useCallback(() => {
    if (patchTimerRef.current === null) return saving.current;
    window.clearTimeout(patchTimerRef.current);
    patchTimerRef.current = null;
    const changes = pending.current;
    pending.current = {};
    const task = saving.current.then(async () => {
      try {
        const saved = await updateTrackBeatMapOverrides(apiBaseUrl, jobId, changes);
        // The server merges patches with changes from other windows. Adopt the
        // whole revision, but never replace a newer optimistic adjustment.
        if (saving.current === task && patchTimerRef.current === null) {
          setBeatMap(saved);
          setError(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to save changes.');
        if (err instanceof BeatMapConflictError) reload();
      }
    });
    saving.current = task;
    void task.then(() => {
      if (saving.current === task && patchTimerRef.current === null) setIsSavingOverrides(false);
    });
    return task;
  }, [apiBaseUrl, jobId, reload]);

  // Navigating back to the library must not drop the last 220 ms of changes.
  useEffect(() => () => { void flushPatch(); }, [flushPatch]);

  const analyzeNow = useCallback(
    async (force = false): Promise<BeatMap | null> => {
      setIsAnalyzing(true);
      setError(null);
      try {
        await flushPatch();
        const result = await analyzeTrackBeatMap(
          apiBaseUrl, jobId, force, beatMap?.grid ? beatMap.revision : undefined,
        );
        setBeatMap(result);
        onBeatMapReady?.(result);
        return result;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Beat detection failed.');
        if (err instanceof BeatMapConflictError) reload();
        return null;
      } finally {
        setIsAnalyzing(false);
      }
    },
    [apiBaseUrl, jobId, onBeatMapReady, beatMap, flushPatch, reload],
  );

  const persistPatch = useCallback(
    (patch: BeatMapOverridesPatch) => {
      if (patchTimerRef.current !== null) {
        window.clearTimeout(patchTimerRef.current);
      }
      pending.current = { ...pending.current, ...patch };
      setIsSavingOverrides(true);
      patchTimerRef.current = window.setTimeout(flushPatch, 220);
    },
    [flushPatch],
  );

  const updateOverrides = useCallback(
    (patch: BeatMapOverridesPatch) => {
      setBeatMap((current) => {
        if (!current) return current;
        return {
          ...current,
          overrides: {
            ...current.overrides,
            ...patch,
          },
        };
      });
      persistPatch(patch);
    },
    [persistPatch],
  );

  const resetOverrides = useCallback(() => {
    updateOverrides(DEFAULT_OVERRIDES);
  }, [updateOverrides]);

  const effectiveBeats = useMemo(() => buildEffectiveBeats(beatMap), [beatMap]);

  return {
    beatMap,
    effectiveBeats,
    isLoading,
    isAnalyzing,
    error,
    analyzeNow,
    updateOverrides,
    isSavingOverrides,
    reload,
    acceptGrid: map => {
      setBeatMap(map);
      setError(null);
      onBeatMapReady?.(map);
    },
    resetOverrides,
  };
}
