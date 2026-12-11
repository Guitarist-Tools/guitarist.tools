import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import type { TrackJobRecord } from '../tracks/types';
import { hydrateDiskRigAssetsToIndexedDb } from './rigAssetSync';

export interface DeviceSyncStatus {
  readonly serverRunning: boolean;
  readonly serverHost: string | null;
  readonly serverPort: number | null;
  readonly pairingPin: string | null;
  readonly pairingUri: string | null;
  readonly deviceName: string;
  readonly pairedClients: readonly string[];
  readonly pairedHost: string | null;
  readonly pairedDeviceName: string | null;
  readonly isPaired: boolean;
  readonly lastSyncIso: string | null;
  readonly syncedTracksApiUrl: string | null;
  readonly syncedSongCount: number;
}

export interface SyncMergeSummary {
  readonly addedActivities: number;
  readonly totalActivities: number;
  readonly addedBpmLogs: number;
  readonly addedSessions: number;
  readonly addedWorkouts: number;
  readonly addedTabs: number;
  readonly addedFolders: number;
  readonly addedRigs: number;
  readonly addedRigAssets?: number;
  readonly addedChordSequences: number;
}

export interface RemoteRigSummary {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly voicing: string;
  readonly ampName: string | null;
  readonly irName: string | null;
  readonly isTone3000: boolean;
  readonly assetCount: number;
  readonly totalBytes: number;
  readonly updatedAt: string;
  readonly syncedLocally: boolean;
}

export interface TwoWaySyncResult {
  readonly syncedAtIso: string;
  readonly computerName: string;
  readonly summary: SyncMergeSummary;
}

export interface RemoteSongSummary {
  readonly id: string;
  readonly title: string;
  readonly artist: string;
  readonly durationSeconds: number;
  readonly stemCount: number;
  readonly totalBytes: number;
  readonly hasArtwork: boolean;
  readonly hasBeatMap: boolean;
  readonly mode: string;
  readonly syncedLocally: boolean;
}

export interface SongSyncProgressEvent {
  readonly jobId: string;
  readonly songTitle: string;
  readonly currentFile: string;
  readonly completedFiles: number;
  readonly totalFiles: number;
  readonly bytesDownloaded: number;
}

export const SYNC_RELOAD_EVENT = 'gt:device-sync-reload';
export const SYNC_SONGS_UPDATED_EVENT = 'gt:device-sync-songs-updated';

export interface SyncedSongsUpdateDetail {
  readonly addedJob?: TrackJobRecord;
  readonly removedJobId?: string;
}

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

/** Dispatches an in-app reload event so PracticeProvider and TabLibrary hydrate merged disk state. */
export function broadcastLocalSyncReload(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SYNC_RELOAD_EVENT));
}

/** Notifies mounted song library views immediately when a synced song is downloaded or removed. */
export function broadcastSyncedSongsUpdated(detail: SyncedSongsUpdateDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<SyncedSongsUpdateDetail>(SYNC_SONGS_UPDATED_EVENT, { detail }));
}

/** Purely applies a downloaded or removed synced song update to the current local songs list. */
export function applySyncedSongUpdate(
  current: readonly TrackJobRecord[],
  detail: SyncedSongsUpdateDetail,
): TrackJobRecord[] {
  let next = [...current];
  if (detail.removedJobId) {
    next = next.filter((job) => job.id !== detail.removedJobId);
  }
  if (detail.addedJob) {
    const added = detail.addedJob;
    const exists = next.some((job) => job.id === added.id);
    next = exists
      ? next.map((job) => (job.id === added.id ? added : job))
      : [added, ...next];
  }
  return next;
}

export async function getDeviceSyncStatus(): Promise<DeviceSyncStatus | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('get_device_sync_status');
}

export async function startDevicePairingServer(): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('start_device_pairing_server');
}

export async function stopDevicePairingServer(): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('stop_device_pairing_server');
}

export async function pairWithDesktop(hostPort: string, pin: string): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('pair_with_desktop', { hostPort, pin });
}

export async function unpairDesktop(): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('unpair_desktop');
}

export async function syncProgressTwoWay(): Promise<TwoWaySyncResult> {
  const invoke = await getInvoke();
  const result = await invoke<TwoWaySyncResult>('sync_progress_two_way');
  await hydrateDiskRigAssetsToIndexedDb().catch(() => 0);
  broadcastLocalSyncReload();
  return result;
}

export async function listRemoteSongs(): Promise<RemoteSongSummary[]> {
  if (!isTauriRuntime()) return [];
  const invoke = await getInvoke();
  return invoke<RemoteSongSummary[]>('list_remote_songs');
}

export async function downloadRemoteSong(jobId: string): Promise<TrackJobRecord> {
  const invoke = await getInvoke();
  const job = await invoke<TrackJobRecord>('download_remote_song', { jobId });
  broadcastSyncedSongsUpdated({ addedJob: job });
  return job;
}

export async function deleteSyncedSong(jobId: string): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  const status = await invoke<DeviceSyncStatus>('delete_synced_song', { jobId });
  broadcastSyncedSongsUpdated({ removedJobId: jobId });
  return status;
}

export async function listRemoteRigs(): Promise<RemoteRigSummary[]> {
  if (!isTauriRuntime()) return [];
  const invoke = await getInvoke();
  return invoke<RemoteRigSummary[]>('list_remote_rigs');
}

export async function downloadRemoteRig(rigId: string): Promise<RemoteRigSummary> {
  const invoke = await getInvoke();
  const rig = await invoke<RemoteRigSummary>('download_remote_rig', { rigId });
  await hydrateDiskRigAssetsToIndexedDb().catch(() => 0);
  broadcastLocalSyncReload();
  return rig;
}

export async function subscribeSongSyncProgress(
  onProgress: (event: SongSyncProgressEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<SongSyncProgressEvent>('sync:song-progress', (ev) =>
    onProgress(ev.payload),
  );
  return () => {
    void Promise.resolve(unlisten()).catch(() => {});
  };
}

export async function subscribeSyncDataUpdated(
  onUpdated: (summary: SyncMergeSummary) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<SyncMergeSummary>('sync:data-updated', (ev) => {
    broadcastLocalSyncReload();
    onUpdated(ev.payload);
  });
  return () => {
    void Promise.resolve(unlisten()).catch(() => {});
  };
}

/** Formats a human-readable summary of newly merged records from a two-way sync. */
export function formatSyncSummary(summary: SyncMergeSummary): string {
  const parts: string[] = [];
  if (summary.addedActivities > 0) parts.push(`+${summary.addedActivities} stats`);
  if (summary.addedWorkouts > 0) parts.push(`+${summary.addedWorkouts} routines`);
  if (summary.addedTabs > 0) parts.push(`+${summary.addedTabs} tabs`);
  if (summary.addedRigs > 0) parts.push(`+${summary.addedRigs} rigs`);
  if ((summary.addedRigAssets ?? 0) > 0) parts.push(`+${summary.addedRigAssets} models/IRs`);
  if (summary.addedChordSequences > 0) parts.push(`+${summary.addedChordSequences} chords`);
  return parts.length > 0 ? parts.join(' · ') : 'Everything already up to date';
}
