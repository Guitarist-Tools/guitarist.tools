import {
  mergeOrganization,
  migrateExerciseCategories,
  organizeExercises,
  type ExerciseOrganization,
} from '../domain/exerciseOrganization';
import { mergeExerciseNotes, type ExerciseNotes } from '../domain/exerciseNotes';
import type { PracticeData, SongProgressState } from '../domain/types';
import { SONG_LADDER } from '../data/songs';
import { createDefaultCustomWorkouts } from '../data/presets';
import { createDefaultPedalboard, createDefaultSavedRigs } from '../domain/pedalboard';
import { DEFAULT_EXERCISE_PREFS, normalizeExercisePreferences } from '../domain/exercisePrefs';
import {
  isExerciseDefinitionId,
  mergeExerciseLibraries,
  mergeExerciseVisibility,
  normalizeExerciseLibrary,
  revisionTime,
  type ExerciseDefinition,
  type ExerciseLibrary,
  type ExerciseVisibility,
} from '../domain/exerciseLibrary';
import { mergeStudies, migrateStudies, type StudyLibrary } from '../domain/studies';
import { refreshStudyWorkouts } from '../domain/studyWorkouts';
import { refreshLinkedWorkouts } from '../domain/workoutSnapshots';
import { DEFAULT_WORKSPACE_MODE } from '../domain/modes/specs';
import { scrubDeletedWorkoutFromParked } from '../domain/modes/workspace';
import {
  MAX_LOG_HISTORY,
  normalizePracticeDataWithDefaults,
  withoutProviderKeys,
} from '../domain/practiceNormalization';
import { DEFAULT_TRACK_STUDIO_PREFS } from '../domain/trackStudioPrefs';
import { getDefaultTuningForInstrument } from '../domain/tuning';

const STORAGE_KEY = 'guitarist_tools_v2_data';
export { MAX_LOG_HISTORY };

export function createInitialPracticeData(): PracticeData {
  const songProgress: Record<string, SongProgressState> = {};
  for (const song of SONG_LADDER) {
    songProgress[song.id] = {
      rhythmStatus: song.defaultRhythmStatus,
      soloStatus: song.defaultSoloStatus,
    };
  }

  const defaultWorkouts = createDefaultCustomWorkouts();

  return {
    version: 2,
    activeStageId: 'stage-1',
    graduatedStageIds: [],
    activeSongId: 'seek-and-destroy',
    activeSongPart: 'rhythm',
    routineLength: 'full',
    songProgress,
    stageOverrides: {},
    lastBpmByExercise: {},
    bpmLogs: [],
    sessions: [],
    practiceActivities: [],
    customWorkouts: defaultWorkouts,
    activeTodayWorkoutId: defaultWorkouts[0]?.id,
    tabSongs: [],
    chordSequences: [],
    exerciseLibrary: [],
    exerciseVisibility: [],
    exerciseOrganization: [],
    exerciseNotes: [],
    studies: [],
    pedalboard: createDefaultPedalboard(),
    savedRigs: createDefaultSavedRigs(),
    activeRigId: 'metal-5153',
    globalRigEnabled: false,
    globalRigBypassed: false,
    metronomeSound: 'woodblock',
    metronomeSubdivision: 1,
    lastSubdivisionByExercise: {},
    checkForUpdates: true,
    leftHandedMode: false,
    experimentalAiJam: false,
    guitarTuning: getDefaultTuningForInstrument(DEFAULT_WORKSPACE_MODE.instrument),
    savedTunings: [],
    workspaceMode: DEFAULT_WORKSPACE_MODE,
    trackStudio: {
      ...DEFAULT_TRACK_STUDIO_PREFS,
      fixedMetronomeByJobId: {},
      syncedTabOffsetByJobId: {},
      syncedTabPins: {},
      syncedTabKeyByJobId: {},
      syncedTabScoreViewByJobId: {},
      songPracticeByJobId: {},
      trackMixByJobId: {},
    },
    exercisePrefs: normalizeExercisePreferences(DEFAULT_EXERCISE_PREFS),
  };
}

/** Normalizes partial or legacy persisted PracticeData against current defaults. */
export function normalizePracticeData(
  parsed: Partial<PracticeData> | null | undefined,
  defaults: PracticeData = createInitialPracticeData(),
  storedStudies: StudyLibrary = [],
): PracticeData {
  if (!parsed || parsed.version !== 2) return withoutProviderKeys(defaults);
  return normalizePracticeDataWithDefaults(parsed, defaults, storedStudies);
}

export function mergePracticeStudies(data: PracticeData, incoming: StudyLibrary): PracticeData {
  const studies = mergeStudies(data.studies ?? [], incoming);
  if (studies === data.studies) return data;
  return refreshStudyWorkouts(migrateStudies({ ...data, studies }));
}

// A device reload can race local edits. Preserve newer local revisions while
// retaining the rest of the merged document and its workout overrides.
export function mergePracticeExercises(
  data: PracticeData, incoming: ExerciseLibrary, visibility: ExerciseVisibility = [],
  organization: ExerciseOrganization = [], notes: ExerciseNotes = [],
): PracticeData {
  const current = data.exerciseLibrary ?? [];
  const exerciseLibrary = mergeExerciseLibraries(current, incoming);
  const previous = data.exerciseVisibility ?? [];
  const exerciseVisibility = mergeExerciseVisibility(previous, visibility);
  const exerciseOrganization = mergeOrganization(data.exerciseOrganization, organization);
  const priorNotes = data.exerciseNotes ?? [];
  const exerciseNotes = mergeExerciseNotes(priorNotes, notes);
  if (exerciseLibrary === current && exerciseVisibility === previous &&
      exerciseOrganization === data.exerciseOrganization && exerciseNotes === priorNotes) return data;
  return {
    ...data,
    exerciseLibrary,
    exerciseVisibility,
    exerciseOrganization,
    exerciseNotes,
    customWorkouts: exerciseLibrary === current
      ? data.customWorkouts
      : refreshLinkedWorkouts(data.customWorkouts, exerciseLibrary, data.language),
  };
}

export function applyExerciseVisibility(
  data: PracticeData, id: string, hidden: boolean, nowMs: number,
): PracticeData {
  if (!isExerciseDefinitionId(id)) return data;
  const prior = data.exerciseVisibility?.find((record) => record.id === id);
  if ((prior?.hidden ?? false) === hidden) return data;
  const updatedAtIso = revisionTime(prior, nowMs);
  return updatedAtIso ? mergePracticeExercises(data, [], [{ id, updatedAtIso, hidden }]) : data;
}

export function applyExerciseRevision(
  data: PracticeData,
  id: string,
  definition: ExerciseDefinition | null,
  nowMs: number,
): PracticeData {
  const prior = data.exerciseLibrary?.find((entry) => entry.id === id);
  const change = normalizeExerciseLibrary([{ id, definition, updatedAtIso: revisionTime(prior, nowMs) }]);
  const merged = mergePracticeExercises(data, change);
  return merged !== data && definition === null && id.startsWith('custom-')
    ? organizeExercises(merged, { action: 'purge', id }, nowMs)
    : merged;
}

/** Removes a custom routine, pruning quick-switcher pins and recording a sync tombstone. */
export function removeCustomWorkout(
  prev: PracticeData,
  workoutId: string,
  deletedAtIso: string,
): PracticeData {
  const clearedActive = prev.activeTodayWorkoutId === workoutId;
  return {
    ...prev,
    customWorkouts: prev.customWorkouts.filter((w) => w.id !== workoutId),
    pinnedRoutineIds: prev.pinnedRoutineIds?.filter((id) => id !== workoutId),
    deletedWorkoutIds: {
      ...(prev.deletedWorkoutIds ?? {}),
      [workoutId]: deletedAtIso,
    },
    activeTodayWorkoutId: clearedActive ? undefined : prev.activeTodayWorkoutId,
    ...(clearedActive ? { activeTodayWorkoutUpdatedAt: deletedAtIso } : {}),
    parkedWorkspaces: scrubDeletedWorkoutFromParked(prev.parkedWorkspaces, workoutId),
  };
}

/** A new profile can autosave. An unreadable snapshot must survive the fallback. */
export function readPracticeSnapshot(studies: StudyLibrary = []): { data: PracticeData; unreadable: boolean } {
  const fallback = () => migrateExerciseCategories({ ...createInitialPracticeData(), studies });
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return { data: fallback(), unreadable: false };
  }
  if (raw === null) {
    return { data: fallback(), unreadable: false };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<PracticeData>;
    if (parsed?.version === 2) {
      const clean = withoutProviderKeys(parsed);
      if (clean !== parsed) {
        // Preserve embedded legacy studies until they have migrated to IndexedDB.
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
        } catch {
          // A blocked write must not discard readable practice history.
        }
      }
      return { data: normalizePracticeData(clean, undefined, studies), unreadable: false };
    }
  } catch {
    // Malformed JSON is treated as unreadable so autosave pauses instead of overwriting it.
  }
  return { data: fallback(), unreadable: true };
}

export function loadPracticeData(studies: StudyLibrary = []): PracticeData {
  return readPracticeSnapshot(studies).data;
}

export function serializePracticeMetadata(data: PracticeData): string {
  return JSON.stringify({ ...withoutProviderKeys(data), studies: undefined });
}

export function savePracticeData(data: PracticeData): string {
  const serialized = serializePracticeMetadata(data);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Private browsing / quota errors fail gracefully.
  }
  return serialized;
}
