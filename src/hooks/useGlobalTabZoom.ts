import { useCallback, useContext } from 'react';
import {
  clampSyncedTabZoom,
  DEFAULT_SYNCED_TAB_ZOOM,
  MAX_SYNCED_TAB_ZOOM,
  MIN_SYNCED_TAB_ZOOM,
  SYNCED_TAB_ZOOM_STEP,
} from '../domain/trackStudioPrefs';
import { PracticeContext } from '../state/practiceContext';

export interface GlobalTabZoomState {
  readonly zoom: number;
  readonly zoomPct: number;
  readonly canZoomOut: boolean;
  readonly canZoomIn: boolean;
  readonly isDefault: boolean;
  readonly setZoom: (nextZoom: number) => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly resetZoom: () => void;
}

const ZOOM_BOUND_EPSILON = 0.001;

/**
 * Shared global tablature zoom preference backed by `data.trackStudio.syncedTabZoom`.
 * Persists across every tablature view (Tabs Exercise, Tab Builder, Tab Player,
 * Synced Tabs, Legato Drill, and Transcription). Safe outside `<PracticeProvider>`.
 */
export function useGlobalTabZoom(
  controlledZoom?: number,
  onControlledZoomChange?: (nextZoom: number) => void,
): GlobalTabZoomState {
  const practice = useContext(PracticeContext);
  const rawZoom = controlledZoom ?? practice?.data.trackStudio?.syncedTabZoom ?? DEFAULT_SYNCED_TAB_ZOOM;
  const zoom = clampSyncedTabZoom(rawZoom);
  const updateTrackStudioPrefs = practice?.updateTrackStudioPrefs;

  const setZoom = useCallback(
    (nextZoom: number) => {
      const clamped = clampSyncedTabZoom(nextZoom);
      if (onControlledZoomChange) {
        onControlledZoomChange(clamped);
      } else {
        updateTrackStudioPrefs?.({ syncedTabZoom: clamped });
      }
    },
    [onControlledZoomChange, updateTrackStudioPrefs],
  );

  const zoomIn = useCallback(() => {
    setZoom(zoom + SYNCED_TAB_ZOOM_STEP);
  }, [setZoom, zoom]);

  const zoomOut = useCallback(() => {
    setZoom(zoom - SYNCED_TAB_ZOOM_STEP);
  }, [setZoom, zoom]);

  const resetZoom = useCallback(() => {
    setZoom(DEFAULT_SYNCED_TAB_ZOOM);
  }, [setZoom]);

  return {
    zoom,
    zoomPct: Math.round(zoom * 100),
    canZoomOut: zoom > MIN_SYNCED_TAB_ZOOM + ZOOM_BOUND_EPSILON,
    canZoomIn: zoom < MAX_SYNCED_TAB_ZOOM - ZOOM_BOUND_EPSILON,
    isDefault: Math.abs(zoom - DEFAULT_SYNCED_TAB_ZOOM) < ZOOM_BOUND_EPSILON,
    setZoom,
    zoomIn,
    zoomOut,
    resetZoom,
  };
}
