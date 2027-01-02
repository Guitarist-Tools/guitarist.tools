import type { ChordSequence } from './chordSequence';
import type { TabBar, UploadedTabSong } from './tabModel';
import type { TabPracticeById } from './tabPractice';
import type { PedalboardConfig, SavedRigPreset } from './pedalboard';
import type { PracticeActivityEntry } from './practiceActivity';
import type { PracticeRoadmap, SongSectionPlan } from './roadmap';
import type { StudyLibrary } from './studyTypes';
import type { ExerciseNotes } from './exerciseNotes';
import type { ExerciseOrganization } from './exerciseOrganization';
import type { ExerciseLibrary, ExerciseVisibility } from './exerciseLibrary';
import type { ExercisePreferences } from './exercisePrefs';
import type { ExerciseWidgetConfig } from './routineWidgets';
import type { TrackStudioPreferences } from './trackStudioPrefs';
import type { GuitarTuningConfig } from './tuning';
import type { HandSpanCalibration } from './handSpan';
import type { SavedTuning } from './savedTunings';
import type {
  FretCountOption,
  InstrumentFamily,
  ParkedInstrumentWorkspace,
  WorkspaceModeState,
} from './modes/types';
import type { LocaleCode } from '../i18n/catalog';
import type { JamModelId } from '../audio/localModelsApi';

export type CagedShape = 'C' | 'A' | 'G' | 'E' | 'D';

export type ScaleType =
  | 'minor'
  | 'major'
  | 'minor-pentatonic'
  | 'major-pentatonic'
  | 'blues'
  | 'dorian'
  | 'harmonic-minor';

export type Subdivision = 1 | 2 | 3 | 4;

export const CLAVE_SOUNDS = ['clave-warm', 'clave-low', 'clave-african', 'clave-meinl'] as const;
export const METRONOME_SOUNDS = ['woodblock', 'synth', 'cowbell', ...CLAVE_SOUNDS] as const;
export type MetronomeSound = (typeof METRONOME_SOUNDS)[number];

/** Omitting an accent override keeps it linked to the normal voice. */
export function metronomeTone(sound: MetronomeSound, accentSound: MetronomeSound | undefined, isAccent: boolean): MetronomeSound {
  return isAccent ? accentSound ?? sound : sound;
}

export type ExerciseCategory =
  | 'scale-caged'
  | 'gallop'
  | 'legato'
  | 'bends'
  | 'picking'
  | 'rhythm'
  | 'song-rhythm'
  | 'song-solo'
  | 'custom';

export type CompletionMode = 'timer' | 'caged-stepper';

export type SongStatus = 'not-started' | 'learning' | 'mastered';

export type SongTrack = 'metal' | 'blues';

export type RoutineLength = 'quick' | 'full';

export const THEME_PREFERENCES = ['system', 'light', 'dark', 'studio', 'walnut', 'manuscript'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type AccentPreference = 'default' | 'indigo' | 'teal' | 'copper' | 'blue';
export const FRET_MARKER_STYLES = ['dots', 'bars', 'triangles', 'sideDots', 'none'] as const;
export type FretMarkerStyle = (typeof FRET_MARKER_STYLES)[number];

export interface CagedConfig {
  keyIndex: number; // 0 = C ... 11 = B
  scaleType: ScaleType;
  shapes: CagedShape[];
  showPentatonic: boolean;
  showChord: boolean;
  showBluesNote: boolean;
}

export interface ResourceLink {
  label: string;
  url: string;
}

/** A reusable exercise in the built-in catalog or technique library. */
export interface ExerciseTemplate {
  id: string;
  title: string;
  subtitle: string;
  category: ExerciseCategory;
  mode: CompletionMode;
  defaultDurationMin: number;
  quickDurationMin: number;
  defaultBpm: number;
  subdivision: Subdivision;
  beatsPerBar: number;
  graduationBpm?: number;
  graduationNote?: string;
  caged?: CagedConfig;
  cues: string[];
  tab?: string;
  links?: ResourceLink[];
}

/** One configurable block inside a runnable workout or custom routine. */
export interface WorkoutBlock {
  id: string;
  exerciseId: string;
  /** Only explicit library links follow edits. The block itself remains a playable snapshot. */
  libraryExerciseId?: string;
  title: string;
  subtitle?: string;
  category: ExerciseCategory;
  mode: CompletionMode;
  durationMin: number;
  defaultBpm: number;
  /** Start at the prescribed tempo even when the exercise has a remembered BPM. */
  useBlockTempo?: boolean;
  subdivision: Subdivision;
  beatsPerBar: number;
  graduationBpm?: number;
  caged?: CagedConfig;
  cues: string[];
  tab?: string;
  /** Structured Guitar-Pro-style bars authored via Tab Builder (preserves durations, ties, and techniques). */
  tabBars?: TabBar[];
  /** Optional per-block guitar tuning & string count override (6/7/8 strings). */
  tabTuning?: GuitarTuningConfig;
  /** Source tempo of a copied tab excerpt. defaultBpm sets the initial practice tempo. */
  tabSourceBpm?: number;
  /** Capo at the source fret, applied to sounding pitches. */
  tabCapo?: number;
  /** Optional link to a saved CustomTabDocument in the IndexedDB Tab Builder library. */
  tabId?: string;
  /** Optional interactive exercise widget configuration (gallop, bending, legato, caged, song, timer). */
  widget?: ExerciseWidgetConfig;
  notes?: string;
  links?: ResourceLink[];
  songId?: string;
  songPart?: 'rhythm' | 'solo';
  /** ISO timestamp of the latest block edit (enables per-exercise merge across synced devices). */
  updatedAt?: string;
}

export interface Workout {
  id: string;
  name: string;
  description: string;
  isBuiltIn?: boolean;
  /** Legacy fallback for Today when no routine is explicitly selected. */
  isPinned?: boolean;
  source?: 'voice' | 'custom' | 'built-in';
  /** Optional instrument tag (`'bass'` for bass routines; omitted or `'guitar'` for guitar routines). */
  instrument?: InstrumentFamily;
  voiceTranscript?: string;
  blocks: WorkoutBlock[];
  /** Tombstones (`blockId -> deletedAtIso`) so deleted exercises propagate across synced devices. */
  deletedBlockIds?: Record<string, string>;
  updatedAt: string;
}

export interface MasteryStage {
  id: string;
  stageNumber: 1 | 2 | 3 | 4;
  title: string;
  tagline: string;
  focusSummary: string;
  warmupExerciseId: string;
  /** Strictly at most 3 focused techniques practiced every day until graduation. */
  techniqueIds: [string, string, string];
  songPhaseLabel: string;
}

export interface SongSectionMeta {
  targetBpm: number;
  subdivision: Subdivision;
  focus: string;
  cues: string[];
}

export interface SongItem {
  id: string;
  order: number;
  track: SongTrack;
  tier: string;
  title: string;
  artist: string;
  bpm: number;
  keyIndex: number;
  scaleType: ScaleType;
  rhythm: SongSectionMeta;
  solo: SongSectionMeta;
  defaultRhythmStatus: SongStatus;
  defaultSoloStatus: SongStatus;
  ugSearchUrl: string;
  songsterrSearchUrl: string;
}

export interface SongProgressState {
  rhythmStatus: SongStatus;
  soloStatus: SongStatus;
  rhythmTab?: string;
  soloTab?: string;
  notes?: string;
}

export interface BpmLogEntry {
  id: string;
  exerciseId: string;
  bpm: number;
  subdivision: Subdivision;
  dateIso: string;
  note?: string;
  instrument?: InstrumentFamily;
}

export interface SessionRecord {
  id: string;
  workoutId: string;
  workoutName: string;
  dateIso: string;
  durationSec: number;
  completedBlockIds: string[];
  instrument?: InstrumentFamily;
}

export interface StageBlockOverride {
  durationMin?: number;
  defaultBpm?: number;
  subdivision?: Subdivision;
}

export interface PracticeData {
  version: 2;
  activeStageId: string;
  graduatedStageIds: string[];
  activeSongId: string;
  activeSongPart: 'rhythm' | 'solo';
  routineLength: RoutineLength;
  songProgress: Record<string, SongProgressState>;
  stageOverrides: Record<string, StageBlockOverride>;
  lastBpmByExercise: Record<string, number>;
  bpmLogs: BpmLogEntry[];
  sessions: SessionRecord[];
  /** Unified automatic telemetry log across workouts, standalone exercises, tabs, and songs. */
  practiceActivities: PracticeActivityEntry[];
  /** Tombstones (`activityId -> deletedAtIso`) so deleted activities propagate cleanly across synced devices. */
  deletedPracticeActivityIds?: Record<string, string>;
  customWorkouts: Workout[];
  /** Device-local quick switcher pins. These never change routine revisions or Today's selection. */
  pinnedRoutineIds?: string[];
  /** Tombstones (`workoutId -> deletedAtIso`) so deleted routines propagate cleanly across synced devices. */
  deletedWorkoutIds?: Record<string, string>;
  /** Optional ID of the custom routine currently active as Today's workout. */
  activeTodayWorkoutId?: string;
  /** Timestamp of the last `activeTodayWorkoutId` selection for two-way sync LWW resolution. */
  activeTodayWorkoutUpdatedAt?: string;
  tabSongs: UploadedTabSong[];
  /** Practice changes sync separately from edits to the saved score. */
  tabPracticeById?: TabPracticeById;
  chordSequences: readonly ChordSequence[];
  /** Personal exercise definitions, built-in overrides and reset/deletion records. */
  exerciseLibrary: ExerciseLibrary;
  exerciseVisibility: ExerciseVisibility;
  exerciseOrganization: ExerciseOrganization;
  /** Personal notes follow an exercise across revisions, independently of coaching cues. */
  exerciseNotes: ExerciseNotes;
  /** Immutable scores and studies, stored separately from the practice log. */
  studies?: StudyLibrary;
  pedalboard: PedalboardConfig;
  savedRigs: SavedRigPreset[];
  dismissedFactoryRigIds?: string[];
  activeRigId?: string;
  /** Whether the active rig preset is pinned globally across all pages and app restarts. */
  globalRigEnabled?: boolean;
  /** Whether the globally pinned rig is temporarily bypassed (audio stopped while keeping banner & global state). */
  globalRigBypassed?: boolean;
  /** User-selected interface language persisted across sessions; defaults to `'en'`. */
  language?: LocaleCode;
  /** Whether to automatically check GitHub Releases for newer versions on launch & every 2 hours; defaults to `true`. */
  checkForUpdates?: boolean;
  /** Mirror fretboard views horizontally (nut on the right, frets right-to-left) for left-handed players; defaults to `false`. */
  leftHandedMode?: boolean;
  /** Opt-in flag enabling the experimental AI Jam Mode (Magenta RealTime 3) in Studio navigation & settings; defaults to `false`. */
  experimentalAiJam?: boolean;
  /** Optional explicit Magenta RealTime 3 model variant (`magenta_mrt3_q4` or `magenta_mrt3_base`); omitted auto-selects per Apple Silicon chip. */
  experimentalAiJamModel?: JamModelId;
  metronomeSound: MetronomeSound;
  metronomeAccentSound?: MetronomeSound;
  metronomeSubdivision: Subdivision;
  lastSubdivisionByExercise: Record<string, Subdivision>;
  guitarTuning: GuitarTuningConfig;
  /** Named presets shared by instrument workspaces, paired devices and backups. */
  savedTunings?: readonly SavedTuning[];
  /** Deletion timestamps prevent a stale peer from restoring removed presets. */
  deletedSavedTuningIds?: Record<string, string>;
  /** Orthogonal instrument (`guitar | bass`) and theory profile (`classic | advanced`) workspace mode. */
  workspaceMode?: WorkspaceModeState;
  /** Optional explicit neck fret count override (`22 | 24`); omitted uses automatic mode/tuning default. */
  fretCountOverride?: FretCountOption;
  /** Optional two-point logarithmic handspan calibration; omitted uses legacy 4-fret reach. */
  handSpan?: HandSpanCalibration;
  /** Parked workspace snapshots for inactive instruments only (Park-on-Switch). */
  parkedWorkspaces?: Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>>;
  trackStudio: TrackStudioPreferences;
  exercisePrefs: ExercisePreferences;
  /** Optional goal & milestone roadmaps with auto-evaluated exit gates. */
  practiceRoadmaps?: PracticeRoadmap[];
  /** Currently selected roadmap ID (synced via LWW timestamp). */
  activeRoadmapId?: string;
  activeRoadmapUpdatedAt?: string;
  /** Per-song section mastery matrices (clean speed % & verified takes). */
  songSectionPlans?: Record<string, SongSectionPlan>;
}
