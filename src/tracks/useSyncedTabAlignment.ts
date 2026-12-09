import { useCallback, useEffect, useRef, useState } from 'react';
import type { SyncedTabCandidate, TabSyncResult } from './tabSyncMath';
import { syncTrackTab } from './tracksApi';

export interface UseSyncedTabAlignmentOptions {
  readonly apiBaseUrl: string;
  readonly jobId: string;
  readonly selectedTab: SyncedTabCandidate | null;
  /** Changes when the beat map or its user overrides update so sync refreshes cleanly. */
  readonly beatGridSignature: string;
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
    if (!selectedTab || !targetSignature) {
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
        setSyncResult(result);
        setSyncedForSignature(targetSignature);
        setSyncError(null);
        setErrorForSignature(null);
        onSyncCompleteRef.current?.(result, selectedTab);
      } catch (err: unknown) {
        if (cancelled) return;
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
  }, [apiBaseUrl, jobId, selectedTab, tabInstrument, targetSignature]);

  const forceResync = useCallback(async () => {
    if (!selectedTab || !targetSignature) return;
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
      setSyncResult(result);
      setSyncedForSignature(requestedSignature);
      onSyncCompleteRef.current?.(result, selectedTab);
    } catch (err: unknown) {
      if (latestSignatureRef.current !== requestedSignature) return;
      setSyncError(
        err instanceof Error ? err.message : 'Failed to synchronize tablature with audio.',
      );
      setErrorForSignature(requestedSignature);
    } finally {
      setForcingSignature((prev) => (prev === requestedSignature ? null : prev));
    }
  }, [apiBaseUrl, jobId, selectedTab, tabInstrument, targetSignature]);

  const clearError = useCallback(() => {
    setSyncError(null);
    setErrorForSignature(null);
  }, []);

  // Keep showing the last completed sync for this tab while a beat-override refresh runs (zero UI flicker)
  const matchesCurrentTab = Boolean(
    requestKey && syncedForSignature && syncedForSignature.startsWith(`${requestKey}:`),
  );
  const activeSync = matchesCurrentTab ? syncResult : null;
  const activeError =
    targetSignature && errorForSignature === targetSignature ? syncError : null;
  const isUpToDate = Boolean(targetSignature && syncedForSignature === targetSignature);
  const isPendingSync =
    Boolean(selectedTab && !isUpToDate && !activeError) ||
    Boolean(targetSignature && forcingSignature === targetSignature);

  return {
    activeSync,
    isPendingSync,
    syncError: activeError,
    forceResync,
    clearError,
  };
}
