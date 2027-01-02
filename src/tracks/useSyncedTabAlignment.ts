import { useCallback, useEffect, useRef, useState } from 'react';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { buildPlaybackBarOrder } from '../domain/tabAuthoringOps';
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
}: UseSyncedTabAlignmentOptions): SyncedTabAlignmentState {
  const [syncResult, setSyncResult] = useState<TabSyncResult | null>(null);
  const [syncedForSignature, setSyncedForSignature] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [errorForSignature, setErrorForSignature] = useState<string | null>(null);
  const [forcingSignature, setForcingSignature] = useState<string | null>(null);

  const tabInstrument =
    selectedTab?.instrument ?? (selectedTab?.role === 'bass' ? 'bass' : 'guitar');
  const requestKey = selectedTab
    ? JSON.stringify([jobId, selectedTab.key, tabInstrument, selectedTab.updatedAt])
    : null;
  const targetSignature = requestKey ? `${requestKey}:${beatGridSignature}` : null;
  // A forced refresh can still be in flight after selecting another track and
  // returning to this one. Signatures identify the source, not the latest request.
  const requestId = useRef<symbol | null>(null);
  const runSync = useCallback(async (force: boolean) => {
    if (!remoteSyncSupported || !selectedTab || !targetSignature) return;
    const id = Symbol();
    requestId.current = id;
    const settle = (result: TabSyncResult | null) => {
      if (id !== requestId.current) return;
      setForcingSignature(null);
      setSyncResult(result);
      setSyncedForSignature(targetSignature);
      setSyncError(null);
      setErrorForSignature(null);
    };

    await syncTrackTab(apiBaseUrl, jobId, {
      bpm: selectedTab.bpm,
      role: selectedTab.role,
      instrument: tabInstrument,
      bars: selectedTab.bars,
      force,
    }).then(result => {
      if (id !== requestId.current) return;
      const order = buildPlaybackBarOrder(selectedTab.bars);
      const valid = result && Array.isArray(result.bars) && result.bars.length === order.length &&
        result.bars.every((bar, i, bars) =>
          bar?.bar_index === order[i] && Number.isFinite(bar.start_sec) && Number.isFinite(bar.end_sec) &&
          bar.end_sec > bar.start_sec && (i === 0 || bar.start_sec > bars[i - 1]!.start_sec));
      settle(valid ? result : null);
    }).catch((err: unknown) => {
      if (id !== requestId.current) return;
      // Offline servers can omit the endpoint. Use the local estimate in that case.
      if (isUnsupportedSyncEndpointError(err)) return settle(null);
      setForcingSignature(null);
      setSyncError(err instanceof Error ? err.message : 'Failed to synchronize tablature with audio.');
      setErrorForSignature(targetSignature);
    });
  }, [apiBaseUrl, jobId, remoteSyncSupported, selectedTab, tabInstrument, targetSignature]);

  useEffect(() => {
    void runSync(false);
    return () => { requestId.current = null; };
  }, [runSync]);

  const forceResync = useCallback(async () => {
    if (!remoteSyncSupported || !targetSignature) return;
    setForcingSignature(targetSignature);
    setSyncError(null);
    setErrorForSignature(null);
    await runSync(true);
  }, [remoteSyncSupported, runSync, targetSignature]);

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
