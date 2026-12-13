import type { RuntimeCapabilities } from '../audio/runtimeCapabilities';
import type { TranslationKey } from '../i18n/locales/en';
import type {
  AuditionTrackKind,
  CaptureMode,
  RecordingFilterId,
  RecordingTake,
  RiffMarker,
} from './mobileRecordingTypes';

export const MIN_TRIM_DURATION_SEC = 0.5;
export const DISCARD_CONFIRM_THRESHOLD_SEC = 5.0;

/**
 * Strictly gates the recording capture & mobile library UI to the native mobile app (iOS / Android),
 * with an optional preview override for seeded screenshot/test harnesses.
 * Desktop apps and web browsers never show mobile recording capture controls.
 */
export function isMobileRecordingEnabled(
  caps: Pick<RuntimeCapabilities, 'isDesktopApp' | 'isMobileNativeApp'>,
  allowPreview = false,
): boolean {
  if (caps.isMobileNativeApp) return true;
  if (caps.isDesktopApp) return false;
  return allowPreview;
}

/** Formats elapsed live recording timer as `MM:SS.t` with 0.1s precision. */
export function formatLiveRecTimer(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const wholeSecs = Math.floor(rem);
  const tenths = Math.floor((rem - wholeSecs) * 10);
  return `${String(mins).padStart(2, '0')}:${String(wholeSecs).padStart(2, '0')}.${tenths}`;
}

/** Formats saved take duration as `M:SS`. */
export function formatTakeDuration(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const total = Math.round(safe);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

/** Formats recording file size concisely (e.g. `14.2 MB`, `820 KB`). */
export function formatRecordingSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Returns true when discarding an active recording requires a confirmation step (>= 5s). */
export function shouldConfirmDiscard(elapsedSec: number): boolean {
  return Number.isFinite(elapsedSec) && elapsedSec >= DISCARD_CONFIRM_THRESHOLD_SEC;
}

/** Picks the best default audition track for a take (`mix` for Song Mix takes, else `wet`). */
export function resolveDefaultAuditionTrack(take: RecordingTake): AuditionTrackKind {
  if (take.hasMix) return 'mix';
  if (take.hasWet) return 'wet';
  return 'dry_di';
}

/** Lists all audio tracks physically available for A/B auditioning on a take. */
export function getAvailableAuditionTracks(take: RecordingTake): AuditionTrackKind[] {
  const tracks: AuditionTrackKind[] = [];
  if (take.hasMix) tracks.push('mix');
  if (take.hasWet) tracks.push('wet');
  if (take.hasDryDi) tracks.push('dry_di');
  return tracks;
}

/** Builds the local loopback audio URL for a take track (`mix.wav`, `wet.wav`, `dry_di.wav`). */
export function buildRecordingAudioUrl(
  apiBaseUrl: string | null,
  takeId: string,
  track: AuditionTrackKind,
  cacheVersion?: number,
): string | null {
  if (!apiBaseUrl || !takeId) return null;
  const filename = track === 'mix' ? 'mix.wav' : track === 'dry_di' ? 'dry_di.wav' : 'wet.wav';
  const base = `${apiBaseUrl.replace(/\/+$/, '')}/recordings/${encodeURIComponent(takeId)}/${filename}`;
  return cacheVersion !== undefined ? `${base}?v=${cacheVersion}` : base;
}

/** Clamps trim handles `[startSec, endSec]` cleanly inside `[0, durationSec]` with minimum length. */
export function clampTrimRange(
  startSec: number,
  endSec: number,
  durationSec: number,
): { startSec: number; endSec: number } {
  const safeDur = Math.max(MIN_TRIM_DURATION_SEC, Number.isFinite(durationSec) ? durationSec : 0);
  const clampedStart = Math.max(0, Math.min(safeDur - MIN_TRIM_DURATION_SEC, startSec));
  const clampedEnd = Math.max(
    clampedStart + MIN_TRIM_DURATION_SEC,
    Math.min(safeDur, endSec),
  );
  return {
    startSec: Number(clampedStart.toFixed(2)),
    endSec: Number(clampedEnd.toFixed(2)),
  };
}

/** Returns short human-readable translation key for a capture mode. */
export function getCaptureModeLabelKey(mode: CaptureMode): TranslationKey {
  switch (mode) {
    case 'rig_mix':
      return 'recordings.modeRigMix';
    case 'rig_only':
      return 'recordings.modeRigOnly';
    case 'rig_di':
      return 'recordings.modeWetDi';
  }
}

/** Returns short human-readable label for a capture mode. */
export function getCaptureModeLabel(mode: CaptureMode): string {
  switch (mode) {
    case 'rig_mix':
      return 'Rig + Mix';
    case 'rig_only':
      return 'Rig Only';
    case 'rig_di':
      return 'Wet + DI';
  }
}

/** Filters and searches takes for the unified Mobile Recordings Library. */
export function filterRecordings(
  takes: readonly RecordingTake[],
  options: {
    readonly filter: RecordingFilterId;
    readonly query?: string;
    readonly songId?: string | null;
  },
): RecordingTake[] {
  const normalizedQuery = (options.query ?? '').trim().toLowerCase();
  return takes.filter((take) => {
    if (options.songId && take.songId !== options.songId) return false;
    if (options.filter === 'song_take' && take.source !== 'song_take') return false;
    if (options.filter === 'rig_jam' && take.source !== 'rig_jam') return false;
    if (options.filter === 'starred' && !take.starred) return false;
    if (options.filter === 'has_di' && !take.hasDryDi) return false;
    if (!normalizedQuery) return true;

    const haystack = [
      take.title,
      take.songTitle ?? '',
      take.songArtist ?? '',
      take.rigName ?? '',
      ...take.markers.map((m) => m.label),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}

/** Summarizes total, synced, and pending-sync counts across takes. */
export function computeRecordingsSyncCounts(takes: readonly RecordingTake[]): {
  total: number;
  synced: number;
  unsynced: number;
} {
  let synced = 0;
  for (const take of takes) {
    if (take.syncedToDesktop) synced += 1;
  }
  return {
    total: takes.length,
    synced,
    unsynced: takes.length - synced,
  };
}

/** Sorts markers chronologically and drops out-of-bounds markers. */
export function normalizeRiffMarkers(
  markers: readonly RiffMarker[],
  durationSec: number,
): RiffMarker[] {
  return [...markers]
    .filter((m) => Number.isFinite(m.timeSec) && m.timeSec >= 0 && m.timeSec <= durationSec + 0.05)
    .sort((a, b) => a.timeSec - b.timeSec);
}

/** Counts saved takes per song ID for song library badges. */
export function countTakesBySongId(takes: readonly RecordingTake[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const take of takes) {
    if (!take.songId) continue;
    counts.set(take.songId, (counts.get(take.songId) ?? 0) + 1);
  }
  return counts;
}
