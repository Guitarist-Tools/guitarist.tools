import type { ChordSequence } from '../domain/chordSequence';
import { createContext, use, useContext, useSyncExternalStore } from 'react';
import type { ExerciseNotes } from '../domain/exerciseNotes';
import type {
  BpmLogEntry,
  MetronomeSound,
  PracticeData,
  RoutineLength,
  SessionRecord,
  SongProgressState,
  StageBlockOverride,
  Subdivision,
  Workout,
} from '../domain/types';
import type { UploadedTabSong } from '../domain/tabModel';
import type { TabPracticeSettings } from '../domain/tabPractice';
import type { StudyLibrary } from '../domain/studyTypes';
import type { OrganizationChange } from '../domain/exerciseOrganization';
import type { ExerciseDefinition } from '../domain/exerciseLibrary';
import type { ExercisePreferences, TabPlaybackCursor } from '../domain/exercisePrefs';
import type { PedalboardConfig, SavedRigPreset } from '../domain/pedalboard';
import type { PracticeActivityEntry } from '../domain/practiceActivity';
import type { PracticeRoadmap, SongSectionPlan } from '../domain/roadmap';
import type { SpeedRampConfig } from '../domain/speedRamp';
import type {
  TrackGuitarMixPreference,
  TrackStudioPreferences,
} from '../domain/trackStudioPrefs';
import type { GuitarTuningConfig } from '../domain/tuning';
import type { HandSpanCalibration } from '../domain/handSpan';
import type { SavedTuning } from '../domain/savedTunings';
import type {
  FretCountOption,
  InstrumentFamily,
  PracticeProfileId,
} from '../domain/modes/types';
import type { LocaleCode } from '../i18n/catalog';
import type { JamModelId } from '../audio/localModelsApi';
import type { SongPracticeMap } from '../tracks/songMarkersMath';

export interface TrackMixPresetPatch {
  readonly masterVolume?: number;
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
  readonly stemVolumes?: Readonly<Record<string, number>>;
  readonly stemMuted?: Readonly<Record<string, boolean>>;
  readonly stemSolo?: Readonly<Record<string, boolean>>;
}

export type ExercisePrefsSection = keyof ExercisePreferences;

export interface PracticeContextValue {
  data: PracticeData;
  desktopReady: boolean;
  webAutosavePaused?: boolean;
  persistPracticeChange: (apply: (state: PracticeData) => PracticeData) => Promise<PracticeData>;
  setActiveStage: (stageId: string) => void;
  graduateStage: (stageId: string) => void;
  setActiveSong: (songId: string, part?: 'rhythm' | 'solo') => void;
  setRoutineLength: (length: RoutineLength) => void;
  setMetronomeSound: (sound: MetronomeSound, accentSound?: MetronomeSound) => void;
  setMetronomeSubdivision: (subdivision: Subdivision) => void;
  rememberExerciseSubdivision: (exerciseId: string, subdivision: Subdivision) => void;
  updateExercisePrefs: <K extends ExercisePrefsSection>(
    section: K,
    patch: Partial<ExercisePreferences[K]>,
  ) => void;
  setGuitarTuning: (tuning: GuitarTuningConfig) => void;
  setSavedTunings: (next: readonly SavedTuning[]) => void;
  setWorkspaceInstrument: (instrument: InstrumentFamily) => void;
  setPracticeProfile: (profile: PracticeProfileId) => void;
  setFretCountOverride: (override: FretCountOption | undefined) => void;
  setHandSpan: (handSpan: HandSpanCalibration | undefined) => void;
  setCountInEnabled: (enabled: boolean) => void;
  updateTrackStudioPrefs: (
    patch: Partial<Omit<TrackStudioPreferences, 'trackMixByJobId' | 'songPracticeByJobId'>>,
  ) => void;
  saveTrackMixPreset: (jobId: string, patch: TrackMixPresetPatch) => void;
  saveSongPracticeMap: (
    jobId: string,
    updater: (prev: SongPracticeMap) => SongPracticeMap,
  ) => void;
  clearTrackMixPresets: () => void;
  setStageBlockOverride: (exerciseId: string, patch: StageBlockOverride) => void;
  rememberExerciseBpm: (exerciseId: string, bpm: number) => void;
  logBpm: (exerciseId: string, bpm: number, subdivision: Subdivision, note?: string) => BpmLogEntry;
  recordSession: (record: Omit<SessionRecord, 'id' | 'dateIso'>) => void;
  upsertPracticeActivity: (entry: PracticeActivityEntry) => void;
  deletePracticeActivity: (entryId: string) => void;
  discardPracticeActivities: (entryIds: readonly string[]) => void;
  updateSongProgress: (songId: string, patch: Partial<SongProgressState>) => void;
  upsertPracticeRoadmap: (roadmap: PracticeRoadmap) => void;
  deletePracticeRoadmap: (roadmapId: string) => void;
  setActiveRoadmap: (roadmapId: string | undefined) => void;
  upsertSongSectionPlan: (plan: SongSectionPlan) => void;
  deleteSongSectionPlan: (planId: string) => void;
  upsertCustomWorkout: (workout: Workout) => void;
  deleteCustomWorkout: (workoutId: string) => void;
  toggleRoutinePin: (workoutId: string) => void;
  setActiveTodayWorkout: (workoutId: string | undefined) => void;
  applyVoiceRoutine: (workout: Workout) => void;
  upsertTabSong: (song: UploadedTabSong) => void;
  deleteTabSong: (songId: string) => void;
  setTabPractice: (tabId: string, settings: TabPracticeSettings | null, deferSave?: boolean) => void;
  organize: (change: OrganizationChange) => void;
  saveStudies: (records: StudyLibrary, organization?: OrganizationChange, expectedHead?: string | null) => Promise<boolean>;
  saveExerciseDefinition: (definition: ExerciseDefinition) => void;
  removeExerciseDefinition: (id: string) => void;
  setExerciseNote: (id: string, text: string) => void;
  setExerciseHidden: (id: string, hidden: boolean) => void;
  saveChordSequence: (sequence: ChordSequence) => void;
  deleteChordSequence: (sequenceId: string) => void;
  setPedalboard: (board: PedalboardConfig) => void;
  selectRigPreset: (rigId: string) => void;
  setGlobalRigEnabled: (enabled: boolean) => void;
  setGlobalRigBypassed: (bypassed: boolean) => void;
  saveRigPreset: (rig: SavedRigPreset) => void;
  deleteRigPreset: (rigId: string) => void;
  setLanguage: (locale: LocaleCode) => void;
  setCheckForUpdates: (enabled: boolean) => void;
  setLeftHandedMode: (enabled: boolean) => void;
  setExperimentalAiJam: (enabled: boolean) => void;
  setExperimentalAiJamModel: (model: JamModelId) => void;
  replaceAllData: (next: PracticeData) => void;
  resetStatisticsOnly: () => void;
  resetAllData: () => void;
  reloadFromDesktopStorage: () => Promise<void>;
}

export type PracticeActionsValue = Omit<PracticeContextValue, 'data' | 'desktopReady' | 'webAutosavePaused'>;

export interface ExerciseNotesStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ExerciseNotes;
  setSnapshot: (next: ExerciseNotes) => void;
}

export function createExerciseNotesStore(initial: ExerciseNotes): ExerciseNotesStore {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return current;
    },
    setSnapshot(next) {
      if (Object.is(current, next)) return;
      current = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

export const ExerciseNotesStoreContext = createContext<ExerciseNotesStore | null>(null);
export const PracticeActionsContext = createContext<PracticeActionsValue | null>(null);
export const PracticeInstrumentContext = createContext<InstrumentFamily>('guitar');
export const PracticeContext = createContext<PracticeContextValue | null>(null);
export const SavedTuningsContext = createContext<readonly SavedTuning[] | undefined>(undefined);
export const TabPlaybackCursorContext = createContext<TabPlaybackCursor>('note');

export function useTabPlaybackCursor() {
  return useContext(TabPlaybackCursorContext);
}

/** Keep score views independent of frequent practice log updates. */
export function useSavedTunings() {
  return useContext(SavedTuningsContext);
}

const EMPTY_EXERCISE_NOTES: ExerciseNotes = [];
const NOOP_SUBSCRIBE = () => () => {};

function readNoteValue(notes: ExerciseNotes, exerciseId: string): string {
  return notes.find((entry) => entry.id === exerciseId)?.value ?? '';
}

function readHasNote(notes: ExerciseNotes, exerciseId: string): boolean {
  return notes.some((entry) => entry.id === exerciseId && Boolean(entry.value));
}

function useExerciseNotesValue<T>(select: (notes: ExerciseNotes) => T): T {
  const store = useContext(ExerciseNotesStoreContext);
  const legacy = store ? null : use(PracticeContext);
  const fallbackNotes = legacy?.data.exerciseNotes ?? EMPTY_EXERCISE_NOTES;
  const subscribe = store ? store.subscribe : NOOP_SUBSCRIBE;
  const getSnapshot = () => select(store ? store.getSnapshot() : fallbackNotes);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Subscribes to the isolated exercise notes list without subscribing to full `PracticeData` updates. */
export function useExerciseNotesSnapshot(): ExerciseNotes {
  return useExerciseNotesValue((notes) => notes);
}

/** Subscribes to a single exercise's note text without re-rendering unrelated `usePractice()` consumers. */
export function useExerciseNote(exerciseId: string): string {
  return useExerciseNotesValue((notes) => readNoteValue(notes, exerciseId));
}

/** Subscribes to whether a single exercise currently has a non-empty personal note. */
export function useHasExerciseNote(exerciseId: string): boolean {
  return useExerciseNotesValue((notes) => readHasNote(notes, exerciseId));
}

export function usePractice(): PracticeContextValue {
  const ctx = useContext(PracticeContext);
  if (!ctx) throw new Error('usePractice must be used inside <PracticeProvider>.');
  return ctx;
}

/**
 * Consumes stable PracticeProvider action callbacks without subscribing to full `PracticeData` state updates.
 */
export function usePracticeActions(): PracticeActionsValue {
  const actions = useContext(PracticeActionsContext);
  if (actions) return actions;
  const legacy = use(PracticeContext);
  if (legacy) return legacy;
  throw new Error('usePracticeActions must be used inside <PracticeProvider>.');
}
