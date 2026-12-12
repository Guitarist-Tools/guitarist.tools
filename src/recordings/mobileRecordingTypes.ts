export type RecordingSource = 'song_take' | 'rig_jam';

export type CaptureMode = 'rig_mix' | 'rig_only' | 'rig_di';

export type AuditionTrackKind = 'mix' | 'wet' | 'dry_di';

export type RecordingFilterId = 'all' | 'song_take' | 'rig_jam' | 'starred' | 'has_di';

export interface RiffMarker {
  readonly id: string;
  readonly timeSec: number;
  readonly label: string;
}

export interface StemMixEntry {
  readonly stemId: string;
  readonly filename: string;
  readonly effectiveGain: number;
}

export interface RecordingTake {
  readonly id: string;
  readonly title: string;
  readonly source: RecordingSource;
  readonly captureMode: CaptureMode;
  readonly createdAtIso: string;
  readonly durationSec: number;
  readonly sampleRate: number;
  readonly songId: string | null;
  readonly songTitle: string | null;
  readonly songArtist: string | null;
  readonly songStartSec: number | null;
  readonly playbackRate: number | null;
  readonly rigName: string | null;
  readonly bpm: number | null;
  readonly starred: boolean;
  readonly hasWet: boolean;
  readonly hasDryDi: boolean;
  readonly hasMix: boolean;
  readonly wetPeaks: readonly number[];
  readonly mixPeaks: readonly number[];
  readonly markers: readonly RiffMarker[];
  readonly totalBytes: number;
  readonly droppedFrames: number;
  readonly clipped: boolean;
  readonly syncedToDesktop: boolean;
  readonly syncedAtIso: string | null;
  readonly sourceDeviceName: string | null;
}

export interface RigRecordingLiveStatus {
  readonly active: boolean;
  readonly elapsedSec: number;
  readonly sampleRate: number;
  readonly framesCaptured: number;
  readonly droppedFrames: number;
  readonly wetPeak: number;
  readonly dryPeak: number;
  readonly clipped: boolean;
  readonly recentPeaks: readonly number[];
}

export interface StartRecordingInput {
  readonly source: RecordingSource;
  readonly captureMode: CaptureMode;
  readonly title?: string;
  readonly songId?: string;
  readonly songTitle?: string;
  readonly songArtist?: string;
  readonly songStartSec?: number;
  readonly playbackRate?: number;
  readonly rigName?: string;
  readonly bpm?: number;
  readonly guitarGainDb?: number;
  readonly backingGainDb?: number;
  readonly stemMix?: readonly StemMixEntry[];
}

export interface UpdateRecordingInput {
  readonly id: string;
  readonly title?: string;
  readonly starred?: boolean;
  readonly markers?: readonly RiffMarker[];
}

export interface TrimRecordingInput {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
}

export interface RecordingSyncProgressEvent {
  readonly recordingId: string;
  readonly fileName: string;
  readonly bytesSent: number;
  readonly totalBytes: number;
  readonly percent: number;
}

export interface ExportRecordingResult {
  readonly savedPath: string;
  readonly fileName: string;
}
