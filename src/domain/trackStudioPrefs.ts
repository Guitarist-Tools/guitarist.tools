import { normalizeTabTimingPins, type TabTimingPins } from '../tracks/tabTimeline';
import {
  normalizeSongPracticeMap,
  type SongPracticeMap,
} from '../tracks/songMarkersMath';
import type { OutputFormat, SeparationMode } from '../tracks/types';
import { isSeparationMode } from '../tracks/separationModes';
import { MAX_EXERCISE_NOTE_LENGTH } from './exerciseNotes';
import {
  createDefaultPercentRampConfig,
  sanitizeSpeedRampConfig,
  SONG_SPEED_RAMP_BOUNDS,
  type SpeedRampConfig,
} from './speedRamp';
import { normalizeTabScoreView, type TabScoreView } from './tabScoreView';
import type { Subdivision } from './types';

export type TrackGuitarMixPreference = 'split' | 'combined';

export const FIXED_BEAT_UNITS = [2, 4, 8, 16, 32] as const;

export interface FixedMetronome {
  /** Selects the fixed grid for this song. Click power is a separate setting. */
  readonly enabled: boolean;
  readonly bpm: number;
  /** Song time in seconds. */
  readonly firstDownbeat: number;
  readonly beatsPerBar: number;
  readonly beatUnit: number;
}

export interface TrackMixPreset {
  readonly masterVolume: number;
  readonly playbackRate?: number;
  readonly pitchSemitones?: number;
  readonly guitarMode?: TrackGuitarMixPreference;
  readonly autoBalance?: boolean;
  readonly countInEnabled?: boolean;
  readonly smartMetronomeEnabled?: boolean;
  readonly smartMetronomeSubdivision?: Subdivision;
  readonly smartMetronomeAccentDownbeat?: boolean;
  readonly songSpeedRamp?: SpeedRampConfig;
  readonly notes?: string;
  readonly stemVolumes: Readonly<Record<string, number>>;
  readonly stemMuted?: Readonly<Record<string, boolean>>;
  readonly stemSolo?: Readonly<Record<string, boolean>>;
  /** ISO timestamp of the latest edit to this song's mix preset (for two-way sync LWW merge). */
  readonly updatedAt?: string;
}

export const MIN_SONG_PLAYBACK_RATE = 0.5;
export const MAX_SONG_PLAYBACK_RATE = 1.25;
export const DEFAULT_SONG_PLAYBACK_RATE = 1.0;

export const MIN_SONG_PITCH_SEMITONES = -12;
export const MAX_SONG_PITCH_SEMITONES = 12;
export const DEFAULT_SONG_PITCH_SEMITONES = 0;

export function clampSongPlaybackRate(rate: number): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return DEFAULT_SONG_PLAYBACK_RATE;
  const clamped = Math.max(MIN_SONG_PLAYBACK_RATE, Math.min(MAX_SONG_PLAYBACK_RATE, rate));
  return Math.round(clamped * 100) / 100;
}

/** Clamps and rounds a song pitch shift to an integer semitone count in `[-12, 12]`. */
export function clampSongPitchSemitones(semitones: number): number {
  if (typeof semitones !== 'number' || !Number.isFinite(semitones)) {
    return DEFAULT_SONG_PITCH_SEMITONES;
  }
  const rounded = Math.round(
    Math.max(MIN_SONG_PITCH_SEMITONES, Math.min(MAX_SONG_PITCH_SEMITONES, semitones)),
  );
  return rounded === 0 ? 0 : rounded;
}

/** Formats a signed semitone offset for compact tabular readouts (e.g. `-2 st`, `0 st`, `+3 st`). */
export function formatSemitoneShift(semitones: number, unit = 'st'): string {
  const clamped = clampSongPitchSemitones(semitones);
  const signed = clamped > 0 ? `+${clamped}` : String(clamped);
  return unit ? `${signed} ${unit}` : signed;
}

export const MIN_RECORDER_SPLIT_RATIO = 0.2;
export const MAX_RECORDER_SPLIT_RATIO = 0.55;
export const DEFAULT_RECORDER_SPLIT_RATIO = 0.3;

export const MIN_SYNCED_TAB_ZOOM = 0.75;
export const MAX_SYNCED_TAB_ZOOM = 2.0;
export const DEFAULT_SYNCED_TAB_ZOOM = 1.0;
export const SYNCED_TAB_ZOOM_STEP = 0.1;

export interface TrackStudioPreferences {
  readonly countInEnabled: boolean;
  readonly recordedGuitarGain: number;
  readonly recordedBackingGain: number;
  readonly smartMetronomeVolume: number;
  readonly smartMetronomeEnabled: boolean;
  readonly smartMetronomeSubdivision: Subdivision;
  readonly smartMetronomeAccentDownbeat: boolean;
  /** Width fraction allocated to the right-side Video Recorder pane (default 0.30 = 70% song / 30% video). */
  readonly recorderSplitRatio: number;
  /** Global zoom scale for synced tabs & Tab Player (0.75–2.0, default 1.0). */
  readonly syncedTabZoom: number;
  /** Remember whether user closed (`false`) or opened (`true`) Synced Tabs; `undefined` auto-opens on match. */
  readonly syncedTabsOpen?: boolean;
  /** Remember whether Synced Tabs is expanded or in compact 3-row mode. */
  readonly syncedTabsExpanded: boolean;
  /** Remember Snap Bars toggle for loop selection. */
  readonly snapToBars: boolean;
  /** Remember Follow Playhead toggle when zoomed in on the timeline. */
  readonly followPlayhead: boolean;
  /** Default stem separation pipeline in Add Song upload form. */
  readonly defaultSeparationMode: SeparationMode;
  /** Default exported audio format (WAV / MP3) in Add Song upload form. */
  readonly defaultOutputFormat: OutputFormat;
  /** Default Lead & Rhythm guitar sub-splitting checkbox in Add Song upload form. */
  readonly defaultSplitGuitar: boolean;
  /** Saved Auto-Speed Ramp configuration for Songs Studio playback. */
  readonly songSpeedRamp: SpeedRampConfig;
  readonly fixedMetronomeByJobId: Readonly<Record<string, FixedMetronome>>;
  /** Per-song Synced Tab timing nudge offset in seconds. */
  readonly syncedTabOffsetByJobId: Readonly<Record<string, number>>;
  readonly syncedTabPins: TabTimingPins;
  /** Per-song manually selected tab source key. */
  readonly syncedTabKeyByJobId: Readonly<Record<string, string>>;
  /** Independent of the selected tab's reader view. */
  readonly syncedTabScoreViewByJobId: Readonly<Record<string, TabScoreView>>;
  /** Per-song user-defined named markers and saved practice sections. */
  readonly songPracticeByJobId: Readonly<Record<string, SongPracticeMap>>;
  readonly trackMixByJobId: Readonly<Record<string, TrackMixPreset>>;
}

export const DEFAULT_TRACK_STUDIO_PREFS: TrackStudioPreferences = {
  countInEnabled: true,
  recordedGuitarGain: 0.7,
  recordedBackingGain: 1.0,
  smartMetronomeVolume: 1.0,
  smartMetronomeEnabled: false,
  smartMetronomeSubdivision: 1,
  smartMetronomeAccentDownbeat: true,
  recorderSplitRatio: DEFAULT_RECORDER_SPLIT_RATIO,
  syncedTabZoom: DEFAULT_SYNCED_TAB_ZOOM,
  syncedTabsOpen: undefined,
  syncedTabsExpanded: false,
  snapToBars: true,
  followPlayhead: true,
  defaultSeparationMode: 'stem_fission',
  defaultOutputFormat: 'wav',
  defaultSplitGuitar: true,
  songSpeedRamp: createDefaultPercentRampConfig(SONG_SPEED_RAMP_BOUNDS),
  fixedMetronomeByJobId: {},
  syncedTabOffsetByJobId: {},
  syncedTabPins: {},
  syncedTabKeyByJobId: {},
  syncedTabScoreViewByJobId: {},
  songPracticeByJobId: {},
  trackMixByJobId: {},
};

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function clampSyncedTabZoom(zoom: number): number {
  const clamped = clampFinite(
    zoom,
    MIN_SYNCED_TAB_ZOOM,
    MAX_SYNCED_TAB_ZOOM,
    DEFAULT_SYNCED_TAB_ZOOM,
  );
  return Math.round(clamped * 100) / 100;
}

export function clampRecorderSplitRatio(ratio: number): number {
  return clampFinite(
    ratio,
    MIN_RECORDER_SPLIT_RATIO,
    MAX_RECORDER_SPLIT_RATIO,
    DEFAULT_RECORDER_SPLIT_RATIO,
  );
}

export function normalizeTrackMixPreset(raw: unknown): TrackMixPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<TrackMixPreset>;
  const masterVolume = clampFinite(candidate.masterVolume, 0, 1.5, 1.0);
  const playbackRate =
    typeof candidate.playbackRate === 'number' && Number.isFinite(candidate.playbackRate)
      ? clampSongPlaybackRate(candidate.playbackRate)
      : undefined;
  const pitchSemitones =
    typeof candidate.pitchSemitones === 'number' && Number.isFinite(candidate.pitchSemitones)
      ? clampSongPitchSemitones(candidate.pitchSemitones)
      : undefined;
  const guitarMode =
    candidate.guitarMode === 'split' || candidate.guitarMode === 'combined'
      ? candidate.guitarMode
      : undefined;
  const stemVolumes: Record<string, number> = {};
  if (candidate.stemVolumes && typeof candidate.stemVolumes === 'object') {
    for (const [stemId, vol] of Object.entries(candidate.stemVolumes)) {
      if (typeof vol === 'number' && Number.isFinite(vol)) {
        stemVolumes[stemId] = Math.max(0, Math.min(1.5, vol));
      }
    }
  }
  const stemMuted: Record<string, boolean> = {};
  if (candidate.stemMuted && typeof candidate.stemMuted === 'object') {
    for (const [stemId, muted] of Object.entries(candidate.stemMuted)) {
      if (typeof muted === 'boolean') {
        stemMuted[stemId] = muted;
      }
    }
  }
  const stemSolo: Record<string, boolean> = {};
  if (candidate.stemSolo && typeof candidate.stemSolo === 'object') {
    for (const [stemId, solo] of Object.entries(candidate.stemSolo)) {
      if (typeof solo === 'boolean') {
        stemSolo[stemId] = solo;
      }
    }
  }
  const autoBalance =
    typeof candidate.autoBalance === 'boolean' ? candidate.autoBalance : undefined;
  const countInEnabled =
    typeof candidate.countInEnabled === 'boolean' ? candidate.countInEnabled : undefined;
  const smartMetronomeEnabled =
    typeof candidate.smartMetronomeEnabled === 'boolean'
      ? candidate.smartMetronomeEnabled
      : undefined;
  const rawSub = candidate.smartMetronomeSubdivision;
  const smartMetronomeSubdivision: Subdivision | undefined =
    rawSub === 1 || rawSub === 2 || rawSub === 3 || rawSub === 4 ? rawSub : undefined;
  const smartMetronomeAccentDownbeat =
    typeof candidate.smartMetronomeAccentDownbeat === 'boolean'
      ? candidate.smartMetronomeAccentDownbeat
      : undefined;
  const songSpeedRamp =
    candidate.songSpeedRamp && typeof candidate.songSpeedRamp === 'object'
      ? sanitizeSpeedRampConfig(
          {
            enabled:
              typeof candidate.songSpeedRamp.enabled === 'boolean'
                ? candidate.songSpeedRamp.enabled
                : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.enabled,
            startValue:
              typeof candidate.songSpeedRamp.startValue === 'number'
                ? candidate.songSpeedRamp.startValue
                : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.startValue,
            targetValue:
              typeof candidate.songSpeedRamp.targetValue === 'number'
                ? candidate.songSpeedRamp.targetValue
                : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.targetValue,
            stepValue:
              typeof candidate.songSpeedRamp.stepValue === 'number'
                ? candidate.songSpeedRamp.stepValue
                : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.stepValue,
            passesPerStep:
              typeof candidate.songSpeedRamp.passesPerStep === 'number'
                ? candidate.songSpeedRamp.passesPerStep
                : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.passesPerStep,
            minAccuracyPct:
              typeof candidate.songSpeedRamp.minAccuracyPct === 'number'
                ? candidate.songSpeedRamp.minAccuracyPct
                : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.minAccuracyPct,
          },
          SONG_SPEED_RAMP_BOUNDS,
        )
      : undefined;
  const notes =
    typeof candidate.notes === 'string' &&
    candidate.notes.length > 0 &&
    candidate.notes.length <= MAX_EXERCISE_NOTE_LENGTH &&
    !/\p{Surrogate}/u.test(candidate.notes)
      ? candidate.notes
      : undefined;
  const updatedAt =
    typeof candidate.updatedAt === 'string' && candidate.updatedAt.trim().length > 0
      ? candidate.updatedAt
      : undefined;
  return {
    masterVolume,
    ...(playbackRate !== undefined ? { playbackRate } : {}),
    ...(pitchSemitones !== undefined ? { pitchSemitones } : {}),
    ...(guitarMode ? { guitarMode } : {}),
    ...(autoBalance !== undefined ? { autoBalance } : {}),
    ...(countInEnabled !== undefined ? { countInEnabled } : {}),
    ...(smartMetronomeEnabled !== undefined ? { smartMetronomeEnabled } : {}),
    ...(smartMetronomeSubdivision !== undefined ? { smartMetronomeSubdivision } : {}),
    ...(smartMetronomeAccentDownbeat !== undefined ? { smartMetronomeAccentDownbeat } : {}),
    ...(songSpeedRamp !== undefined ? { songSpeedRamp } : {}),
    ...(notes !== undefined ? { notes } : {}),
    stemVolumes,
    ...(Object.keys(stemMuted).length > 0 ? { stemMuted } : {}),
    ...(Object.keys(stemSolo).length > 0 ? { stemSolo } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function normalizeFixedMetronome(raw: unknown): FixedMetronome | null {
  if (!raw || typeof raw !== 'object') return null;
  const { enabled, bpm, firstDownbeat, beatsPerBar, beatUnit } = raw as Partial<FixedMetronome>;
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) ||
      typeof firstDownbeat !== 'number' || !Number.isFinite(firstDownbeat) ||
      firstDownbeat > Number.MAX_SAFE_INTEGER / 1000) return null;
  return {
    enabled: enabled === true,
    bpm: Math.round(clampFinite(bpm, 30, 300, 120) * 100) / 100,
    firstDownbeat: Math.max(0, Math.round(firstDownbeat * 1000) / 1000),
    beatsPerBar: Math.round(clampFinite(beatsPerBar, 1, 32, 4)),
    beatUnit: FIXED_BEAT_UNITS.find(unit => unit === beatUnit) ?? 4,
  };
}

export function normalizeTrackStudioPreferences(raw: unknown): TrackStudioPreferences {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_TRACK_STUDIO_PREFS,
      fixedMetronomeByJobId: {},
      syncedTabOffsetByJobId: {},
      syncedTabKeyByJobId: {},
      syncedTabScoreViewByJobId: {},
      songPracticeByJobId: {},
      trackMixByJobId: {},
    };
  }
  const candidate = raw as Partial<TrackStudioPreferences>;
  const trackMixByJobId: Record<string, TrackMixPreset> = {};
  if (candidate.trackMixByJobId && typeof candidate.trackMixByJobId === 'object') {
    for (const [jobId, preset] of Object.entries(candidate.trackMixByJobId)) {
      const normalized = normalizeTrackMixPreset(preset);
      if (normalized) {
        trackMixByJobId[jobId] = normalized;
      }
    }
  }
  const songPracticeByJobId: Record<string, SongPracticeMap> = {};
  if (candidate.songPracticeByJobId && typeof candidate.songPracticeByJobId === 'object') {
    for (const [jobId, map] of Object.entries(candidate.songPracticeByJobId)) {
      const normalized = normalizeSongPracticeMap(map);
      if (normalized) {
        songPracticeByJobId[jobId] = normalized;
      }
    }
  }
  const fixedMetronomeByJobId: Record<string, FixedMetronome> = {};
  const fixed = candidate.fixedMetronomeByJobId;
  if (fixed && typeof fixed === 'object' && !Array.isArray(fixed)) {
    for (const [jobId, settings] of Object.entries(fixed)) {
      const normalized = normalizeFixedMetronome(settings);
      if (normalized && jobId && jobId !== '__proto__') fixedMetronomeByJobId[jobId] = normalized;
    }
  }
  const syncedTabOffsetByJobId: Record<string, number> = {};
  if (candidate.syncedTabOffsetByJobId && typeof candidate.syncedTabOffsetByJobId === 'object') {
    for (const [jobId, offset] of Object.entries(candidate.syncedTabOffsetByJobId)) {
      if (typeof offset === 'number' && Number.isFinite(offset)) {
        syncedTabOffsetByJobId[jobId] = Math.max(-2, Math.min(2, Math.round(offset * 1000) / 1000));
      }
    }
  }
  const syncedTabKeyByJobId: Record<string, string> = {};
  if (candidate.syncedTabKeyByJobId && typeof candidate.syncedTabKeyByJobId === 'object') {
    for (const [jobId, key] of Object.entries(candidate.syncedTabKeyByJobId)) {
      if (typeof key === 'string' && key.trim().length > 0) {
        syncedTabKeyByJobId[jobId] = key;
      }
    }
  }

  const syncedTabScoreViewByJobId: Record<string, TabScoreView> = {};
  const views = candidate.syncedTabScoreViewByJobId;
  if (views && typeof views === 'object' && !Array.isArray(views)) {
    for (const [jobId, view] of Object.entries(views)) {
      if (!jobId.trim() || jobId === '__proto__' || normalizeTabScoreView(view) !== view) continue;
      syncedTabScoreViewByJobId[jobId] = view;
    }
  }

  const rawSub = candidate.smartMetronomeSubdivision;
  const smartMetronomeSubdivision: Subdivision =
    rawSub === 1 || rawSub === 2 || rawSub === 3 || rawSub === 4
      ? rawSub
      : DEFAULT_TRACK_STUDIO_PREFS.smartMetronomeSubdivision;

  return {
    countInEnabled:
      typeof candidate.countInEnabled === 'boolean'
        ? candidate.countInEnabled
        : DEFAULT_TRACK_STUDIO_PREFS.countInEnabled,
    recordedGuitarGain: clampFinite(
      candidate.recordedGuitarGain,
      0,
      1.5,
      DEFAULT_TRACK_STUDIO_PREFS.recordedGuitarGain,
    ),
    recordedBackingGain: clampFinite(
      candidate.recordedBackingGain,
      0,
      1.5,
      DEFAULT_TRACK_STUDIO_PREFS.recordedBackingGain,
    ),
    smartMetronomeVolume: clampFinite(
      candidate.smartMetronomeVolume,
      0,
      2.0,
      DEFAULT_TRACK_STUDIO_PREFS.smartMetronomeVolume,
    ),
    smartMetronomeEnabled:
      typeof candidate.smartMetronomeEnabled === 'boolean'
        ? candidate.smartMetronomeEnabled
        : DEFAULT_TRACK_STUDIO_PREFS.smartMetronomeEnabled,
    smartMetronomeSubdivision,
    smartMetronomeAccentDownbeat:
      typeof candidate.smartMetronomeAccentDownbeat === 'boolean'
        ? candidate.smartMetronomeAccentDownbeat
        : DEFAULT_TRACK_STUDIO_PREFS.smartMetronomeAccentDownbeat,
    recorderSplitRatio: clampFinite(
      candidate.recorderSplitRatio,
      MIN_RECORDER_SPLIT_RATIO,
      MAX_RECORDER_SPLIT_RATIO,
      DEFAULT_TRACK_STUDIO_PREFS.recorderSplitRatio,
    ),
    syncedTabZoom: clampSyncedTabZoom(candidate.syncedTabZoom ?? DEFAULT_SYNCED_TAB_ZOOM),
    ...(typeof candidate.syncedTabsOpen === 'boolean'
      ? { syncedTabsOpen: candidate.syncedTabsOpen }
      : {}),
    syncedTabsExpanded:
      typeof candidate.syncedTabsExpanded === 'boolean'
        ? candidate.syncedTabsExpanded
        : DEFAULT_TRACK_STUDIO_PREFS.syncedTabsExpanded,
    snapToBars:
      typeof candidate.snapToBars === 'boolean'
        ? candidate.snapToBars
        : DEFAULT_TRACK_STUDIO_PREFS.snapToBars,
    followPlayhead:
      typeof candidate.followPlayhead === 'boolean'
        ? candidate.followPlayhead
        : DEFAULT_TRACK_STUDIO_PREFS.followPlayhead,
    defaultSeparationMode: isSeparationMode(candidate.defaultSeparationMode)
      ? candidate.defaultSeparationMode
      : DEFAULT_TRACK_STUDIO_PREFS.defaultSeparationMode,
    defaultOutputFormat:
      candidate.defaultOutputFormat === 'mp3' || candidate.defaultOutputFormat === 'wav'
        ? candidate.defaultOutputFormat
        : DEFAULT_TRACK_STUDIO_PREFS.defaultOutputFormat,
    defaultSplitGuitar:
      typeof candidate.defaultSplitGuitar === 'boolean'
        ? candidate.defaultSplitGuitar
        : DEFAULT_TRACK_STUDIO_PREFS.defaultSplitGuitar,
    songSpeedRamp:
      candidate.songSpeedRamp && typeof candidate.songSpeedRamp === 'object'
        ? sanitizeSpeedRampConfig(
            {
              enabled:
                typeof candidate.songSpeedRamp.enabled === 'boolean'
                  ? candidate.songSpeedRamp.enabled
                  : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.enabled,
              startValue:
                typeof candidate.songSpeedRamp.startValue === 'number'
                  ? candidate.songSpeedRamp.startValue
                  : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.startValue,
              targetValue:
                typeof candidate.songSpeedRamp.targetValue === 'number'
                  ? candidate.songSpeedRamp.targetValue
                  : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.targetValue,
              stepValue:
                typeof candidate.songSpeedRamp.stepValue === 'number'
                  ? candidate.songSpeedRamp.stepValue
                  : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.stepValue,
              passesPerStep:
                typeof candidate.songSpeedRamp.passesPerStep === 'number'
                  ? candidate.songSpeedRamp.passesPerStep
                  : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.passesPerStep,
              minAccuracyPct:
                typeof candidate.songSpeedRamp.minAccuracyPct === 'number'
                  ? candidate.songSpeedRamp.minAccuracyPct
                  : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp.minAccuracyPct,
            },
            SONG_SPEED_RAMP_BOUNDS,
          )
        : DEFAULT_TRACK_STUDIO_PREFS.songSpeedRamp,
    fixedMetronomeByJobId,
    syncedTabOffsetByJobId,
    syncedTabPins: normalizeTabTimingPins(candidate.syncedTabPins),
    syncedTabKeyByJobId,
    syncedTabScoreViewByJobId,
    songPracticeByJobId,
    trackMixByJobId,
  };
}
