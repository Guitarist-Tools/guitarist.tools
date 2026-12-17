import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildEffectiveBeats, type EffectiveBeat } from './beatMapMath';
import {
  analyzeTrackBeatMap,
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

  useEffect(() => {
    let cancelled = false;

    void fetchTrackBeatMap(apiBaseUrl, jobId)
      .then((loaded) => {
        if (cancelled) return;
        setBeatMap(loaded);
        setError(null);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load beat map.');
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
      if (patchTimerRef.current !== null) {
        window.clearTimeout(patchTimerRef.current);
        patchTimerRef.current = null;
      }
      pending.current = {};
    };
  }, [apiBaseUrl, jobId]);

  const analyzeNow = useCallback(
    async (force = false): Promise<BeatMap | null> => {
      setIsAnalyzing(true);
      setError(null);
      try {
        const result = await analyzeTrackBeatMap(
          apiBaseUrl, jobId, force, beatMap?.grid ? beatMap.revision : undefined,
        );
        setBeatMap(result);
        onBeatMapReady?.(result);
        return result;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Beat detection failed.');
        return null;
      } finally {
        setIsAnalyzing(false);
      }
    },
    [apiBaseUrl, jobId, onBeatMapReady, beatMap],
  );

  const persistPatch = useCallback(
    (patch: BeatMapOverridesPatch) => {
      if (patchTimerRef.current !== null) {
        window.clearTimeout(patchTimerRef.current);
      }
      pending.current = { ...pending.current, ...patch };
      setIsSavingOverrides(true);
      patchTimerRef.current = window.setTimeout(() => {
        patchTimerRef.current = null;
        const changes = pending.current;
        pending.current = {};
        const task = saving.current.then(async () => {
          try {
            const saved = await updateTrackBeatMapOverrides(apiBaseUrl, jobId, changes);
            setBeatMap(current => current && !current.grid
              ? { ...current, revision: saved.revision } : current);
            setError(null);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to save changes.');
          }
        });
        saving.current = task;
        void task.then(() => {
          if (saving.current === task && patchTimerRef.current === null) setIsSavingOverrides(false);
        });
      }, 220);
    },
    [apiBaseUrl, jobId],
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
    acceptGrid: map => {
      setBeatMap(map);
      setError(null);
      onBeatMapReady?.(map);
    },
    resetOverrides,
  };
}
