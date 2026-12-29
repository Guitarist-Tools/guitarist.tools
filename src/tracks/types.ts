import type { MetronomeSound, Subdivision } from '../domain/types';

export type SeparationMode =
  | 'ensemble'
  | 'fast_6stem'
  | 'stem_fission'
  | 'ultra_roformer'
  | 'ultra_roformer_6s'
  | 'max_roformer_ensemble';
export type OutputFormat = 'wav' | 'mp3';

export type JobStatus =
  | 'queued'
  | 'extracting_audio'
  | 'separating_vocals'
  | 'separating_instruments'
  | 'splitting_guitar'
  | 'encoding_stems'
  | 'analyzing_beats'
  | 'completed'
  | 'failed';

export type BeatMapStatus = 'none' | 'analyzing' | 'ready' | 'failed';
export type TempoMultiplier = 0.5 | 1 | 2;

export type GridAccent = 'normal' | 'accent' | 'off';

export interface GridPulse {
  readonly time: number;
  readonly downbeat: boolean;
  readonly pinned: boolean;
  readonly source_time: number | null;
  readonly unmetered_downbeat?: boolean | null;
  readonly inferred_unit?: number | null;
  readonly inferred_meter?: GridMeter | null;
}

export interface GridMeter {
  readonly one_bar?: boolean;
  /** Written notes per physical marker when the timing differs from the accents. */
  readonly spans?: readonly number[];
  readonly time: number;
  readonly beats: number;
  readonly unit: number;
  readonly groups: readonly number[];
  readonly accents: readonly GridAccent[];
  readonly clicks: 'all' | 'groups';
  readonly pulse: 'unit' | 'group';
}

/** Editable anchors in song seconds. The beat map also carries the rendered written beats. */
export interface BeatGrid {
  readonly rebuild_bars?: boolean;
  readonly pulses: readonly GridPulse[];
  readonly meters: readonly GridMeter[];
  readonly boundaries: readonly number[];
  readonly section_edges: readonly number[];
}

export interface BeatMarker {
  readonly unmeasured?: boolean;
  readonly time: number;
  readonly beat_in_bar: number;
  readonly bar_index: number;
  readonly is_downbeat: boolean;
  readonly local_bpm: number;
  readonly beats_per_bar: number;
  readonly beat_unit?: number;
  readonly accent?: GridAccent | null;
  readonly group_start?: boolean;
  readonly group_only?: boolean;
}

export interface TempoSegment {
  readonly start_time: number;
  readonly end_time: number;
  readonly start_bar: number;
  readonly end_bar: number;
  readonly average_bpm: number;
  readonly beat_unit?: number;
  readonly beats_per_bar: number;
}

export interface BeatMapOverrides {
  readonly tempo_multiplier: TempoMultiplier;
  readonly downbeat_shift: number;
  readonly offset_ms: number;
}

export interface BeatMapOverridesPatch {
  readonly tempo_multiplier?: TempoMultiplier;
  readonly downbeat_shift?: number;
  readonly offset_ms?: number;
}

export interface BeatMap {
  readonly version: number;
  readonly revision?: number;
  readonly grid?: BeatGrid | null;
  readonly original_beats?: readonly BeatMarker[] | null;
  readonly dominant_beat_unit?: number;
  readonly engine: string;
  readonly model: string;
  readonly analyzed_at: string;
  readonly duration_seconds: number;
  readonly median_bpm: number;
  readonly min_bpm: number;
  readonly max_bpm: number;
  readonly is_variable_tempo: boolean;
  readonly dominant_beats_per_bar: number;
  readonly overrides: BeatMapOverrides;
  readonly beats: readonly BeatMarker[];
  readonly segments: readonly TempoSegment[];
}

export interface SmartMetronomeSettings {
  readonly enabled: boolean;
  readonly volume: number;
  readonly soundType: MetronomeSound;
  readonly accentSound?: MetronomeSound;
  readonly subdivision: Subdivision;
  readonly accentDownbeat: boolean;
}

export interface StemMetadata {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly filename: string;
  readonly format: OutputFormat;
  readonly size_bytes: number;
  readonly is_experimental: boolean;
  readonly is_sub_stem: boolean;
  readonly parent_stem: string | null;
}

export interface CrossoverSegment {
  readonly start_seconds: number;
  readonly end_seconds: number;
}

export interface SeparationDiagnostics {
  readonly bass_guitar_crossover_suspected: boolean;
  readonly crossover_segments: readonly CrossoverSegment[];
}

export interface ReseparateTrackOptions {
  readonly mode: SeparationMode;
  readonly outputFormat?: OutputFormat;
  readonly splitGuitar?: boolean;
}

export interface TrackJobMetadataPatch {
  readonly song_title?: string | null;
  readonly artist?: string | null;
  readonly album?: string | null;
}

export interface TrackJobRecord {
  readonly id: string;
  readonly original_filename: string;
  readonly song_title?: string | null;
  readonly artist?: string | null;
  readonly album?: string | null;
  readonly mode: SeparationMode;
  readonly output_format: OutputFormat;
  readonly split_guitar: boolean;
  readonly status: JobStatus;
  readonly progress: number;
  readonly stage_message: string;
  readonly stage_progress?: number | null;
  readonly stage_detail?: string | null;
  readonly stage_started_at?: string | null;
  readonly stage_eta_seconds?: number | null;
  readonly stage_items_completed?: number | null;
  readonly stage_items_total?: number | null;
  readonly stage_unit?: string | null;
  readonly separation_started_at?: string | null;
  readonly duration_seconds: number | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly error_message: string | null;
  readonly stems: readonly StemMetadata[];
  readonly beat_map_status?: BeatMapStatus;
  readonly median_bpm?: number | null;
  readonly dominant_beats_per_bar?: number | null;
  readonly dominant_beat_unit?: number | null;
  readonly is_variable_tempo?: boolean;
  readonly has_artwork?: boolean;
  readonly diagnostics?: SeparationDiagnostics | null;
}

export interface TrackUploadOptions {
  readonly mode: SeparationMode;
  readonly outputFormat: OutputFormat;
  readonly splitGuitar: boolean;
}

export interface TrackMixState {
  readonly volume: number;
  readonly isMuted: boolean;
  readonly isSolo: boolean;
}

export type GuitarMixMode = 'split' | 'combined';

export interface TracksEngineStatus {
  readonly running: boolean;
  readonly apiUrl: string | null;
  readonly pythonReady: boolean;
  readonly beatTrackerReady?: boolean;
  readonly sttReady?: boolean;
  readonly ffmpegReady: boolean;
  readonly nativeDecoderReady?: boolean;
  readonly uvReady?: boolean;
  readonly pythonPath: string | null;
  readonly engineDir: string | null;
  readonly storageDir: string;
  readonly modelsCacheDir: string;
  readonly isSettingUp: boolean;
  readonly error: string | null;
}

export interface TracksHealthInfo {
  readonly status: string;
  readonly accelerator?: string;
  readonly beat_tracker?: string;
  readonly beat_model?: string;
  readonly storage_dir?: string;
  readonly models_cache_dir?: string;
  readonly roformer_six_stem_supported?: boolean;
  readonly stem_fission_supported?: boolean;
}
