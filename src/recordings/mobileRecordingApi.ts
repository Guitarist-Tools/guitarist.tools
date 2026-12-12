import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import type {
  ExportRecordingResult,
  RecordingSyncProgressEvent,
  RecordingTake,
  RigRecordingLiveStatus,
  RiffMarker,
  StartRecordingInput,
  TrimRecordingInput,
  UpdateRecordingInput,
} from './mobileRecordingTypes';

export const MOBILE_RECORDINGS_CHANGED_EVENT = 'gt:mobile-recordings-changed';

export const EMPTY_LIVE_STATUS: RigRecordingLiveStatus = {
  active: false,
  elapsedSec: 0,
  sampleRate: 48_000,
  framesCaptured: 0,
  droppedFrames: 0,
  wetPeak: 0,
  dryPeak: 0,
  clipped: false,
  recentPeaks: [],
};

export function normalizeLiveRecordingStatus(
  raw: Partial<RigRecordingLiveStatus> | null | undefined,
): RigRecordingLiveStatus {
  if (!raw || typeof raw !== 'object') {
    return { ...EMPTY_LIVE_STATUS, recentPeaks: [] };
  }
  return {
    ...EMPTY_LIVE_STATUS,
    ...raw,
    elapsedSec:
      typeof raw.elapsedSec === 'number' && Number.isFinite(raw.elapsedSec) ? raw.elapsedSec : 0,
    wetPeak: typeof raw.wetPeak === 'number' && Number.isFinite(raw.wetPeak) ? raw.wetPeak : 0,
    dryPeak: typeof raw.dryPeak === 'number' && Number.isFinite(raw.dryPeak) ? raw.dryPeak : 0,
    recentPeaks: Array.isArray(raw.recentPeaks) ? raw.recentPeaks : [],
  };
}

// Lightweight in-memory fallback store used only in non-Tauri phone-width web previews & Playwright tests.
interface PreviewRecordingSession {
  readonly id: string;
  readonly startedAtMs: number;
  readonly input: StartRecordingInput;
}

let previewTakes: RecordingTake[] = [];
let previewActive: PreviewRecordingSession | null = null;
let previewSeq = 1;

async function getInvoke() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

export function broadcastMobileRecordingsChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(MOBILE_RECORDINGS_CHANGED_EVENT));
}

export function subscribeMobileRecordingsChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(MOBILE_RECORDINGS_CHANGED_EVENT, listener);
  return () => window.removeEventListener(MOBILE_RECORDINGS_CHANGED_EVENT, listener);
}

/** Seeds preview recordings deterministically in non-Tauri browser environments (used by tests). */
export function setPreviewRecordings(takes: readonly RecordingTake[]): void {
  previewTakes = [...takes];
  broadcastMobileRecordingsChanged();
}

export async function startMobileRecording(input: StartRecordingInput): Promise<string> {
  if (!isTauriRuntime()) {
    const id = `preview-rec-${Date.now().toString(36)}-${previewSeq++}`;
    previewActive = { id, startedAtMs: performance.now(), input };
    return id;
  }
  const invoke = await getInvoke();
  return invoke<string>('mobile_rec_start', { input });
}

export async function stopMobileRecording(markers: readonly RiffMarker[] = []): Promise<RecordingTake> {
  if (!isTauriRuntime()) {
    const session = previewActive;
    previewActive = null;
    const elapsedSec = session
      ? Math.max(1.2, (performance.now() - session.startedAtMs) / 1000)
      : 4.0;
    const idx = previewTakes.length + 1;
    const input = session?.input;
    const defaultTitle =
      input?.title ||
      (input?.source === 'rig_jam'
        ? `${input.rigName ?? 'Rig Jam'} Jam #${idx}`
        : `${input?.songTitle ?? 'Song'} — Take ${idx}`);
    const peaks = Array.from({ length: 64 }, (_, i) =>
      Number((0.25 + 0.55 * Math.abs(Math.sin(i * 0.42 + idx))).toFixed(2)),
    );
    const take: RecordingTake = {
      id: session?.id ?? `preview-rec-${idx}`,
      title: defaultTitle,
      source: input?.source ?? 'song_take',
      captureMode: input?.captureMode ?? 'rig_mix',
      createdAtIso: String(Math.floor(Date.now() / 1000)),
      durationSec: Number(elapsedSec.toFixed(2)),
      sampleRate: 48_000,
      songId: input?.songId ?? null,
      songTitle: input?.songTitle ?? null,
      songArtist: input?.songArtist ?? null,
      songStartSec: input?.songStartSec ?? 0,
      playbackRate: input?.playbackRate ?? 1,
      rigName: input?.rigName ?? '5153 Rhythm',
      bpm: input?.bpm ?? 120,
      starred: false,
      hasWet: true,
      hasDryDi: input?.captureMode === 'rig_di',
      hasMix: input?.captureMode === 'rig_mix' && Boolean(input?.songId),
      wetPeaks: peaks,
      mixPeaks: input?.captureMode === 'rig_mix' ? peaks : [],
      markers: [...markers],
      totalBytes: Math.round(elapsedSec * 48_000 * 6),
      droppedFrames: 0,
      clipped: false,
      syncedToDesktop: false,
      syncedAtIso: null,
      sourceDeviceName: 'iPhone Preview',
    };
    previewTakes = [take, ...previewTakes];
    broadcastMobileRecordingsChanged();
    return take;
  }

  const invoke = await getInvoke();
  const take = await invoke<RecordingTake>('mobile_rec_stop', { input: { markers } });
  broadcastMobileRecordingsChanged();
  return take;
}

export async function discardMobileRecording(): Promise<void> {
  if (!isTauriRuntime()) {
    previewActive = null;
    return;
  }
  const invoke = await getInvoke();
  await invoke('mobile_rec_discard');
}

export async function getMobileRecordingStatus(): Promise<RigRecordingLiveStatus> {
  if (!isTauriRuntime()) {
    if (!previewActive) {
      return { ...EMPTY_LIVE_STATUS, recentPeaks: [] };
    }
    const elapsedSec = Math.max(0, (performance.now() - previewActive.startedAtMs) / 1000);
    const wave = 0.42 + 0.34 * Math.abs(Math.sin(elapsedSec * 5.2));
    const recentPeaks = Array.from({ length: 36 }, (_, i) =>
      Number((0.2 + 0.62 * Math.abs(Math.sin(elapsedSec * 4 + i * 0.45))).toFixed(2)),
    );
    return {
      active: true,
      elapsedSec,
      sampleRate: 48_000,
      framesCaptured: Math.round(elapsedSec * 48_000),
      droppedFrames: 0,
      wetPeak: wave,
      dryPeak: wave * 0.68,
      clipped: false,
      recentPeaks,
    };
  }
  const invoke = await getInvoke();
  const raw = await invoke<Partial<RigRecordingLiveStatus> | null>('mobile_rec_status');
  return normalizeLiveRecordingStatus(raw);
}

export async function listMobileRecordings(): Promise<RecordingTake[]> {
  if (!isTauriRuntime()) return [...previewTakes];
  const invoke = await getInvoke();
  const list = await invoke<RecordingTake[] | null>('mobile_rec_list');
  return Array.isArray(list) ? list : [];
}

export async function updateMobileRecording(patch: UpdateRecordingInput): Promise<RecordingTake> {
  if (!isTauriRuntime()) {
    let updated: RecordingTake | null = null;
    previewTakes = previewTakes.map((item) => {
      if (item.id !== patch.id) return item;
      updated = {
        ...item,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
        ...(patch.markers !== undefined ? { markers: [...patch.markers] } : {}),
      };
      return updated;
    });
    if (!updated) throw new Error('Recording not found.');
    broadcastMobileRecordingsChanged();
    return updated;
  }
  const invoke = await getInvoke();
  const take = await invoke<RecordingTake>('mobile_rec_update', { patch });
  broadcastMobileRecordingsChanged();
  return take;
}

export async function trimMobileRecording(input: TrimRecordingInput): Promise<RecordingTake> {
  if (!isTauriRuntime()) {
    let updated: RecordingTake | null = null;
    previewTakes = previewTakes.map((item) => {
      if (item.id !== input.id) return item;
      const newDur = Math.max(0.5, input.endSec - input.startSec);
      updated = {
        ...item,
        durationSec: Number(newDur.toFixed(2)),
        syncedToDesktop: false,
      };
      return updated;
    });
    if (!updated) throw new Error('Recording not found.');
    broadcastMobileRecordingsChanged();
    return updated;
  }
  const invoke = await getInvoke();
  const take = await invoke<RecordingTake>('mobile_rec_trim', { input });
  broadcastMobileRecordingsChanged();
  return take;
}

export async function deleteMobileRecording(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    previewTakes = previewTakes.filter((item) => item.id !== id);
    broadcastMobileRecordingsChanged();
    return;
  }
  const invoke = await getInvoke();
  await invoke('mobile_rec_delete', { id });
  broadcastMobileRecordingsChanged();
}

export async function exportMobileRecording(
  id: string,
  track: 'mix' | 'wet' | 'dry_di',
): Promise<ExportRecordingResult> {
  if (!isTauriRuntime()) {
    return {
      savedPath: `Documents/Recordings/${id}_${track}.wav`,
      fileName: `${id}_${track}.wav`,
    };
  }
  const invoke = await getInvoke();
  return invoke<ExportRecordingResult>('mobile_rec_export', { id, track });
}

export async function shareMobileRecording(
  id: string,
  track: 'mix' | 'wet' | 'dry_di',
): Promise<ExportRecordingResult> {
  if (!isTauriRuntime()) {
    return {
      savedPath: `Share/${id}_${track}.wav`,
      fileName: `${id}_${track}.wav`,
    };
  }
  const invoke = await getInvoke();
  return invoke<ExportRecordingResult>('mobile_rec_share', { id, track });
}

export async function syncMobileRecordingToComputer(id: string): Promise<RecordingTake> {
  if (!isTauriRuntime()) {
    let updated: RecordingTake | null = null;
    previewTakes = previewTakes.map((item) => {
      if (item.id !== id) return item;
      updated = {
        ...item,
        syncedToDesktop: true,
        syncedAtIso: String(Math.floor(Date.now() / 1000)),
      };
      return updated;
    });
    if (!updated) throw new Error('Recording not found.');
    broadcastMobileRecordingsChanged();
    return updated;
  }
  const invoke = await getInvoke();
  const take = await invoke<RecordingTake>('mobile_rec_sync_take', { id });
  broadcastMobileRecordingsChanged();
  return take;
}

export async function syncAllMobileRecordings(): Promise<{ readonly syncedCount: number }> {
  if (!isTauriRuntime()) {
    let syncedCount = 0;
    previewTakes = previewTakes.map((item) => {
      if (item.syncedToDesktop) return item;
      syncedCount += 1;
      return {
        ...item,
        syncedToDesktop: true,
        syncedAtIso: String(Math.floor(Date.now() / 1000)),
      };
    });
    broadcastMobileRecordingsChanged();
    return { syncedCount };
  }
  const invoke = await getInvoke();
  const res = await invoke<{ syncedCount: number }>('mobile_rec_sync_all');
  broadcastMobileRecordingsChanged();
  return res;
}

export async function revealDesktopRecording(id?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  const invoke = await getInvoke();
  await invoke('desktop_reveal_recording', { id: id ?? null });
}

export async function subscribeRecordingSyncProgress(
  onProgress: (ev: RecordingSyncProgressEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<RecordingSyncProgressEvent>('sync:recording-progress', (ev) => {
    onProgress(ev.payload);
  });
}

export async function subscribeDesktopRecordingsUpdated(
  onUpdate: () => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen('sync:recordings-updated', () => {
    onUpdate();
  });
}
