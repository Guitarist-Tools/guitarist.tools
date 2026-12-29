import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import type { PracticeData, Workout } from '../domain/types';
import { translateFromDict } from '../i18n/loader';
import { en, type TranslationKey } from '../i18n/locales/en';
import type { TranslateFn } from '../i18n/useI18n';
import type { TrackJobRecord } from '../tracks/types';
import { hydrateDiskRigAssetsToIndexedDb, mirrorAllIndexedDbRigAssetsToDisk } from './rigAssetSync';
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

export interface PairedPeerSummary {
  readonly id: string;
  readonly deviceName: string;
  readonly host: string;
  readonly lastSyncIso: string | null;
}

export interface DiscoveredLanPeer {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly host: string;
  readonly pairingActive: boolean;
  readonly version: string;
  readonly alreadyPaired: boolean;
}

export interface DeviceSyncStatus {
  readonly serverRunning: boolean;
  readonly serverHost: string | null;
  readonly serverPort: number | null;
  readonly pairingPin: string | null;
  readonly pairingUri: string | null;
  readonly deviceId?: string;
  readonly deviceName: string;
  readonly pairedClients: readonly string[];
  readonly pairedPeers?: readonly PairedPeerSummary[];
  readonly pairedHost: string | null;
  readonly pairedDeviceName: string | null;
  readonly isPaired: boolean;
  readonly lastSyncIso: string | null;
  readonly syncedTracksApiUrl: string | null;
  readonly syncedSongCount: number;
  readonly autoSyncRecordings?: boolean;
  readonly syncInstrumentPreferences?: boolean;
}

/**
 * Returns the normalized list of outbound paired peers, gracefully synthesizing
 * a single entry from legacy `pairedHost`/`pairedDeviceName` fields when needed.
 */
export function getNormalizedPairedPeers(
  status: DeviceSyncStatus | null | undefined,
): PairedPeerSummary[] {
  if (!status) return [];
  if (Array.isArray(status.pairedPeers) && status.pairedPeers.length > 0) {
    return [...status.pairedPeers];
  }
  if (status.isPaired && status.pairedHost) {
    return [
      {
        id: status.pairedHost,
        deviceName: status.pairedDeviceName ?? status.pairedHost,
        host: status.pairedHost,
        lastSyncIso: status.lastSyncIso ?? null,
      },
    ];
  }
  return [];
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

export async function setAutoSyncRecordings(enabled: boolean): Promise<DeviceSyncStatus | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('set_auto_sync_recordings', { enabled });
}

export async function setSyncInstrumentPreferences(enabled: boolean): Promise<DeviceSyncStatus | null> {
  if (!isTauriRuntime()) return null;
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('set_sync_instrument_preferences', { enabled });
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

export async function discoverLanPeers(): Promise<DiscoveredLanPeer[]> {
  if (!isTauriRuntime()) return [];
  const invoke = await getInvoke();
  return invoke<DiscoveredLanPeer[]>('discover_lan_peers');
}

export async function unpairDesktop(peerId?: string): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('unpair_desktop', peerId ? { peerId } : {});
}

export async function forgetPairedClients(): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  return invoke<DeviceSyncStatus>('forget_paired_clients');
}

export async function syncProgressTwoWay(peerId?: string): Promise<TwoWaySyncResult> {
  const invoke = await getInvoke();
  await mirrorAllIndexedDbRigAssetsToDisk().catch(() => 0);
  const result = await invoke<TwoWaySyncResult>(
    'sync_progress_two_way',
    peerId ? { peerId } : {},
  );
  await hydrateDiskRigAssetsToIndexedDb().catch(() => 0);
  broadcastLocalSyncReload();
  return result;
}

export async function listRemoteSongs(peerId?: string): Promise<RemoteSongSummary[]> {
  if (!isTauriRuntime()) return [];
  const invoke = await getInvoke();
  return invoke<RemoteSongSummary[]>('list_remote_songs', peerId ? { peerId } : {});
}

export async function downloadRemoteSong(
  jobId: string,
  peerId?: string,
): Promise<TrackJobRecord> {
  const invoke = await getInvoke();
  const job = await invoke<TrackJobRecord>(
    'download_remote_song',
    peerId ? { jobId, peerId } : { jobId },
  );
  broadcastSyncedSongsUpdated({ addedJob: job });
  return job;
}

export async function deleteSyncedSong(jobId: string): Promise<DeviceSyncStatus> {
  const invoke = await getInvoke();
  const status = await invoke<DeviceSyncStatus>('delete_synced_song', { jobId });
  broadcastSyncedSongsUpdated({ removedJobId: jobId });
  return status;
}

export async function listRemoteRigs(peerId?: string): Promise<RemoteRigSummary[]> {
  if (!isTauriRuntime()) return [];
  const invoke = await getInvoke();
  return invoke<RemoteRigSummary[]>('list_remote_rigs', peerId ? { peerId } : {});
}

export async function downloadRemoteRig(
  rigId: string,
  peerId?: string,
): Promise<RemoteRigSummary> {
  const invoke = await getInvoke();
  const rig = await invoke<RemoteRigSummary>(
    'download_remote_rig',
    peerId ? { rigId, peerId } : { rigId },
  );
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

function formatSummaryDeltaParts(summary: SyncMergeSummary, t: TranslateFn): string[] {
  const parts: string[] = [];
  const added = (key: TranslationKey, count = 0) => {
    if (count > 0) parts.push(`${t(key)} +${count}`);
  };

  added('sync.summary.routines', summary.addedWorkouts);
  if (summary.updatedWorkouts) {
    parts.push(t('sync.summary.updated', { count: summary.updatedWorkouts }));
  }
  added('nav.statistics', summary.addedActivities);
  if (summary.addedActivities === 0) added('sync.summary.sessions', summary.addedSessions);
  added('sync.summary.bpm', summary.addedBpmLogs);
  added('nav.tabs', summary.addedTabs);
  if (summary.changedTabPractice) {
    parts.push(`${t('stats.cat.tabs')} ×${summary.changedTabPractice}`);
  }
  added('tabs.folders', summary.addedFolders);
  added('sync.summary.rigs', summary.addedRigs);
  added('sync.summary.assets', summary.addedRigAssets);
  added('nav.chords', summary.addedChordSequences);
  if (summary.changedExercises) {
    parts.push(`${t('ui.exerciseLibrary')} ×${summary.changedExercises}`);
  }
  if (summary.changedInstrumentPreferences) parts.push(t('settings.workspace.title'));
  if (summary.changedSavedTunings) parts.push(t('settings.tuning.saved'));
  return parts;
}

/** Report changes in both directions, including edits sent from the phone. */
export function formatSyncSummary(
  summary: SyncMergeSummary,
  pushedSummary?: SyncMergeSummary | null,
  t: TranslateFn = (key, vars) => translateFromDict(en, key, vars),
): string {
  const received = formatSummaryDeltaParts(summary, t).join(' · ');
  const sent = pushedSummary ? formatSummaryDeltaParts(pushedSummary, t).join(' · ') : '';
  const unavailable = summary.instrumentSyncUnavailable || pushedSummary?.instrumentSyncUnavailable;
  const limit = summary.savedTuningLimit ?? pushedSummary?.savedTuningLimit;
  if (received || sent || unavailable || limit) {
    return [
      received && t('sync.summary.received', { items: received }),
      sent && t('sync.summary.sent', { items: sent }),
      unavailable && t('sync.instrumentSyncUnavailable'),
      limit && t('sync.savedTuningLimit', { limit }),
    ].filter(Boolean).join(' · ');
  }

  const routines = summary.totalWorkouts ?? pushedSummary?.totalWorkouts ?? 0;
  const exercises = summary.totalRoutineExercises ?? pushedSummary?.totalRoutineExercises ?? 0;
  const status = t('sync.summary.upToDate');
  return routines > 0
    ? `${status} · ${t('sync.summary.routines')} (${routines}) · ${t('nav.exercises')} (${exercises})`
    : status;
}
