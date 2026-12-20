import { isTauriRuntime } from '../audio/nativeRhythmBridge';

export const SYNC_RELOAD_EVENT = 'gt:device-sync-reload';
export const SYNC_SONGS_UPDATED_EVENT = 'gt:device-sync-songs-updated';

export interface SyncMergeSummary {
  readonly addedActivities: number;
  readonly totalActivities: number;
  readonly addedBpmLogs: number;
  readonly addedSessions: number;
  readonly addedWorkouts: number;
  readonly updatedWorkouts?: number;
  readonly totalWorkouts?: number;
  readonly totalRoutineExercises?: number;
  readonly addedTabs: number;
  readonly changedTabPractice?: number;
  readonly addedFolders: number;
  readonly addedRigs: number;
  readonly addedRigAssets?: number;
  readonly addedChordSequences: number;
  readonly changedExercises?: number;
  readonly changedInstrumentPreferences?: boolean;
  readonly changedSavedTunings?: boolean;
  readonly savedTuningLimit?: number;
  readonly instrumentSyncUnavailable?: boolean;
}

/** Dispatches an in-app reload event so PracticeProvider and TabLibrary hydrate merged disk state. */
export function broadcastLocalSyncReload(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SYNC_RELOAD_EVENT));
}

export interface SyncStatusUpdatedEvent {
  readonly event?: string;
  readonly clientName?: string;
}

export async function subscribeSyncDataUpdated(
  onUpdated: (summary: SyncMergeSummary) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<SyncMergeSummary>('sync:data-updated', (ev) => {
    onUpdated(ev.payload);
  });
  return () => {
    void Promise.resolve(unlisten()).catch(() => {});
  };
}

export async function subscribeSyncStatusUpdated(
  onUpdated: (detail: SyncStatusUpdatedEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<SyncStatusUpdatedEvent>('sync:status-updated', (ev) => {
    onUpdated(ev.payload ?? {});
  });
  return () => {
    void Promise.resolve(unlisten()).catch(() => {});
  };
}
