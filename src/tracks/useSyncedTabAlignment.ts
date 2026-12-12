import { useCallback, useEffect, useRef, useState } from 'react';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import type { SyncedTabCandidate, TabSyncResult } from './tabSyncMath';
import { syncTrackTab } from './tracksApi';

export function isUnsupportedSyncEndpointError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /endpoint not found|route not found|status 404/i.test(msg);
}

export interface UseSyncedTabAlignmentOptions {
  readonly apiBaseUrl: string;
  readonly jobId: string;
  readonly selectedTab: SyncedTabCandidate | null;
  /** Changes when the beat map or its user overrides update so sync refreshes cleanly. */
  readonly beatGridSignature: string;
  /** Override whether server-side audio DTW tab alignment is available (defaults to desktop only). */
  readonly remoteSyncSupported?: boolean;
  /** Invoked asynchronously when a tab finishes aligning to audio. */
  readonly onSyncComplete?: (result: TabSyncResult, tab: SyncedTabCandidate) => void;
}

export interface SyncedTabAlignmentState {
  readonly activeSync: TabSyncResult | null;
  readonly isPendingSync: boolean;
  readonly syncError: string | null;
  readonly forceResync: () => Promise<void>;
  readonly clearError: () => void;
}

/**
 * Manages automatic background synchronization between a selected/auto-matched guitar tab
 * and the current extracted song so both Song Overview chapters and Synced Tabs stay in lockstep
 * even when the Synced Tabs panel is collapsed.
 */
export function useSyncedTabAlignment({
  apiBaseUrl,
  jobId,
  selectedTab,
  beatGridSignature,
  remoteSyncSupported = !getRuntimeCapabilities().isMobileNativeApp,
  onSyncComplete,
}: UseSyncedTabAlignmentOptions): SyncedTabAlignmentState {
  const [syncResult, setSyncResult] = useState<TabSyncResult | null>(null);
  const [syncedForSignature, setSyncedForSignature] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [errorForSignature, setErrorForSignature] = useState<string | null>(null);
  const [forcingSignature, setForcingSignature] = useState<string | null>(null);

  const onSyncCompleteRef = useRef(onSyncComplete);
  useEffect(() => {
    onSyncCompleteRef.current = onSyncComplete;
  }, [onSyncComplete]);

  const tabInstrument =
    selectedTab?.instrument ?? (selectedTab?.role === 'bass' ? 'bass' : 'guitar');
  const requestKey = selectedTab ? `${jobId}:${selectedTab.key}:${tabInstrument}` : null;
  const targetSignature = requestKey ? `${requestKey}:${beatGridSignature}` : null;
  const latestSignatureRef = useRef<string | null>(targetSignature);
  useEffect(() => {
    latestSignatureRef.current = targetSignature;
  }, [targetSignature]);

  useEffect(() => {
    if (!remoteSyncSupported || !selectedTab || !targetSignature) {
      return;
    }
    let cancelled = false;

    const run = async () => {
      try {
        const result = await syncTrackTab(apiBaseUrl, jobId, {
          bpm: selectedTab.bpm,
          role: selectedTab.role,
          instrument: tabInstrument,
          bars: selectedTab.bars,
          force: false,
        });
        if (cancelled) return;
        const validResult = result && Array.isArray(result.bars) ? result : null;
        setSyncResult(validResult);
        setSyncedForSignature(targetSignature);
        setSyncError(null);
        setErrorForSignature(null);
        if (validResult) {
          onSyncCompleteRef.current?.(validResult, selectedTab);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        if (isUnsupportedSyncEndpointError(err)) {
          // Offline local synced tracks servers do not run Python audio-DTW alignment;
          // silently settle so client-side beat-map timings drive the synced tab cleanly.
          setSyncResult(null);
          setSyncedForSignature(targetSignature);
          setSyncError(null);
          setErrorForSignature(null);
          return;
        }
        setSyncError(
          err instanceof Error ? err.message : 'Failed to synchronize tablature with audio.',
        );
        setErrorForSignature(targetSignature);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, jobId, remoteSyncSupported, selectedTab, tabInstrument, targetSignature]);

  const forceResync = useCallback(async () => {
    if (!remoteSyncSupported || !selectedTab || !targetSignature) return;
    const requestedSignature = targetSignature;
    setForcingSignature(requestedSignature);
    setSyncError(null);
    setErrorForSignature(null);
    try {
      const result = await syncTrackTab(apiBaseUrl, jobId, {
        bpm: selectedTab.bpm,
        role: selectedTab.role,
        instrument: tabInstrument,
        bars: selectedTab.bars,
        force: true,
      });
      if (latestSignatureRef.current !== requestedSignature) return;
      const validResult = result && Array.isArray(result.bars) ? result : null;
      setSyncResult(validResult);
      setSyncedForSignature(requestedSignature);
      if (validResult) {
        onSyncCompleteRef.current?.(validResult, selectedTab);
      }
    } catch (err: unknown) {
      if (latestSignatureRef.current !== requestedSignature) return;
      if (isUnsupportedSyncEndpointError(err)) {
        setSyncResult(null);
        setSyncedForSignature(requestedSignature);
        setSyncError(null);
        setErrorForSignature(null);
        return;
      }
      setSyncError(
        err instanceof Error ? err.message : 'Failed to synchronize tablature with audio.',
      );
      setErrorForSignature(requestedSignature);
    } finally {
      setForcingSignature((prev) => (prev === requestedSignature ? null : prev));
    }
  }, [apiBaseUrl, jobId, remoteSyncSupported, selectedTab, tabInstrument, targetSignature]);

  const clearError = useCallback(() => {
    setSyncError(null);
    setErrorForSignature(null);
  }, []);

  // Keep showing the last completed sync for this tab while a beat-override refresh runs (zero UI flicker)
  const matchesCurrentTab = Boolean(
    remoteSyncSupported && requestKey && syncedForSignature && syncedForSignature.startsWith(`${requestKey}:`),
  );
  const activeSync = matchesCurrentTab ? syncResult : null;
  const activeError =
    remoteSyncSupported && targetSignature && errorForSignature === targetSignature ? syncError : null;
  const isUpToDate = !remoteSyncSupported || Boolean(targetSignature && syncedForSignature === targetSignature);
  const isPendingSync =
    remoteSyncSupported &&
    (Boolean(selectedTab && !isUpToDate && !activeError) ||
      Boolean(targetSignature && forcingSignature === targetSignature));

  return {
    activeSync,
    isPendingSync,
    syncError: activeError,
    forceResync,
    clearError,
  };
}
