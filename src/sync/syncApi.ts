import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import type { PracticeData, Workout } from '../domain/types';
import type { TrackJobRecord } from '../tracks/types';
import { hydrateDiskRigAssetsToIndexedDb } from './rigAssetSync';
import {
  broadcastLocalSyncReload,
  subscribeSyncDataUpdated,
  subscribeSyncStatusUpdated,
  SYNC_RELOAD_EVENT,
  SYNC_SONGS_UPDATED_EVENT,
  type SyncMergeSummary,
  type SyncStatusUpdatedEvent,
} from './syncEvents';

export {
  broadcastLocalSyncReload,
  subscribeSyncDataUpdated,
  subscribeSyncStatusUpdated,
  SYNC_RELOAD_EVENT,
  SYNC_SONGS_UPDATED_EVENT,
  type SyncMergeSummary,
  type SyncStatusUpdatedEvent,
};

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

export interface LocalSyncSnapshot {
  readonly routineCount: number;
  readonly routineExerciseCount: number;
  readonly statsCount: number;
  readonly bpmRecordCount: number;
  readonly graduatedStageCount: number;
  readonly customRigCount: number;
  readonly chordSequenceCount: number;
}

/** Summarizes the local progress, stats, routines, and exercises included in two-way sync. */
export function computeLocalSyncSnapshot(data: PracticeData): LocalSyncSnapshot {
  let routineExerciseCount = 0;
  for (const w of data.customWorkouts) {
    routineExerciseCount += w.blocks.length;
  }
  const customRigCount = data.savedRigs.filter((r) => !r.isFactory).length;
  return {
    routineCount: data.customWorkouts.length,
    routineExerciseCount,
    statsCount: data.practiceActivities.length + data.sessions.length,
    bpmRecordCount: Object.keys(data.lastBpmByExercise).length,
    graduatedStageCount: data.graduatedStageIds.length,
    customRigCount,
    chordSequenceCount: data.chordSequences.length,
  };
}

/** Collects extracted song job IDs referenced by song exercise blocks inside custom routines. */
export function collectRoutineSongIds(workouts: readonly Workout[]): Set<string> {
  const ids = new Set<string>();
  for (const workout of workouts) {
    for (const block of workout.blocks) {
      if (block.widget?.type === 'song' && block.widget.trackJobId) {
        ids.add(block.widget.trackJobId);
      }
    }
  }
  return ids;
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
  /** Items received and merged onto this device from the computer. */
  readonly summary: SyncMergeSummary;
  /** Items pushed from this device and merged onto the computer. */
  readonly pushedSummary?: SyncMergeSummary;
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

export interface SyncedSongsUpdateDetail {
  readonly addedJob?: TrackJobRecord;
  readonly removedJobId?: string;
}

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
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

export async function forgetPairedClients(): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('forget_paired_clients');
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

function pluralize(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural;
}

function formatSummaryDeltaParts(summary: SyncMergeSummary): string[] {
  const parts: string[] = [];
  const updatedWorkouts = summary.updatedWorkouts ?? 0;
  if (summary.addedWorkouts > 0 && updatedWorkouts > 0) {
    parts.push(`+${summary.addedWorkouts} new · ${updatedWorkouts} updated routines`);
  } else if (summary.addedWorkouts > 0) {
    parts.push(`+${summary.addedWorkouts} ${pluralize(summary.addedWorkouts, 'routine', 'routines')}`);
  } else if (updatedWorkouts > 0) {
    parts.push(`${updatedWorkouts} ${pluralize(updatedWorkouts, 'routine', 'routines')} updated`);
  }
  if (summary.addedActivities > 0) parts.push(`+${summary.addedActivities} stats`);
  if (summary.addedSessions > 0 && summary.addedActivities === 0) {
    parts.push(`+${summary.addedSessions} ${pluralize(summary.addedSessions, 'session', 'sessions')}`);
  }
  if (summary.addedBpmLogs > 0) {
    parts.push(`+${summary.addedBpmLogs} ${pluralize(summary.addedBpmLogs, 'BPM log', 'BPM logs')}`);
  }
  if (summary.addedTabs > 0) {
    parts.push(`+${summary.addedTabs} ${pluralize(summary.addedTabs, 'tab', 'tabs')}`);
  }
  if (summary.addedFolders > 0) {
    parts.push(`+${summary.addedFolders} ${pluralize(summary.addedFolders, 'folder', 'folders')}`);
  }
  if (summary.addedRigs > 0) {
    parts.push(`+${summary.addedRigs} ${pluralize(summary.addedRigs, 'rig', 'rigs')}`);
  }
  if ((summary.addedRigAssets ?? 0) > 0) {
    const assets = summary.addedRigAssets ?? 0;
    parts.push(`+${assets} ${pluralize(assets, 'model/IR', 'models/IRs')}`);
  }
  if (summary.addedChordSequences > 0) {
    parts.push(
      `+${summary.addedChordSequences} ${pluralize(summary.addedChordSequences, 'chord', 'chords')}`,
    );
  }
  return parts;
}

/**
 * Formats a human-readable summary of newly merged records from a two-way sync.
 * Combines received (`summary`) and pushed (`pushedSummary`) counts so pushing local
 * routine/exercise edits from iPhone never falsely displays "Everything already up to date".
 */
export function formatSyncSummary(
  summary: SyncMergeSummary,
  pushedSummary?: SyncMergeSummary | null,
): string {
  const receivedParts = formatSummaryDeltaParts(summary);
  const pushedParts = pushedSummary ? formatSummaryDeltaParts(pushedSummary) : [];

  if (receivedParts.length > 0 && pushedParts.length > 0) {
    return `Received ${receivedParts.join(' · ')} · Sent ${pushedParts.join(' · ')}`;
  }
  if (receivedParts.length > 0) {
    return receivedParts.join(' · ');
  }
  if (pushedParts.length > 0) {
    return `Sent ${pushedParts.join(' · ')}`;
  }
  const totalW = summary.totalWorkouts ?? pushedSummary?.totalWorkouts ?? 0;
  const totalEx = summary.totalRoutineExercises ?? pushedSummary?.totalRoutineExercises ?? 0;
  if (totalW > 0) {
    return `All up to date — ${totalW} ${pluralize(totalW, 'routine', 'routines')} (${totalEx} ${pluralize(totalEx, 'exercise', 'exercises')}) in sync`;
  }
  return 'Everything already up to date';
}
