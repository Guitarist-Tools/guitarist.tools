import type { PracticeData, SongProgressState } from '../domain/types';
import { SONG_LADDER } from '../data/songs';
import { createDefaultCustomWorkouts } from '../data/presets';
import { createDefaultPedalboard, createDefaultSavedRigs } from '../domain/pedalboard';
import { DEFAULT_EXERCISE_PREFS, normalizeExercisePreferences } from '../domain/exercisePrefs';
import { DEFAULT_WORKSPACE_MODE } from '../domain/modes/specs';
import {
  MAX_LOG_HISTORY,
  normalizePracticeDataWithDefaults,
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
    pedalboard: createDefaultPedalboard(),
    savedRigs: createDefaultSavedRigs(),
    activeRigId: 'metal-5153',
    globalRigEnabled: false,
    metronomeSound: 'woodblock',
    metronomeSubdivision: 1,
    lastSubdivisionByExercise: {},
    checkForUpdates: true,
    leftHandedMode: false,
    experimentalAiJam: false,
    guitarTuning: getDefaultTuningForInstrument(DEFAULT_WORKSPACE_MODE.instrument),
    workspaceMode: DEFAULT_WORKSPACE_MODE,
    trackStudio: {
      ...DEFAULT_TRACK_STUDIO_PREFS,
      syncedTabOffsetByJobId: {},
      syncedTabKeyByJobId: {},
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
): PracticeData {
  if (!parsed || parsed.version !== 2) return defaults;
  return normalizePracticeDataWithDefaults(parsed, defaults);
}

export function loadPracticeData(): PracticeData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialPracticeData();
    return normalizePracticeData(JSON.parse(raw) as Partial<PracticeData>);
  } catch {
    return createInitialPracticeData();
  }
}

export function savePracticeData(data: PracticeData): string {
  const serialized = JSON.stringify(data);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Private browsing / quota errors fail gracefully.
  }
  return serialized;
}
