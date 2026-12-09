import type { PracticeData, SongProgressState } from '../domain/types';
import { SONG_LADDER } from '../data/songs';
import { createDefaultCustomWorkouts } from '../data/presets';
import {
  createDefaultNamConfig,
  createDefaultPedalboard,
  createDefaultSavedRigs,
} from '../domain/pedalboard';
import {
  DEFAULT_EXERCISE_PREFS,
  normalizeExercisePreferences,
  normalizeSubdivision,
} from '../domain/exercisePrefs';
import { normalizePracticeActivities } from '../domain/practiceActivity';
import {
  DEFAULT_TRACK_STUDIO_PREFS,
  normalizeTrackStudioPreferences,
} from '../domain/trackStudioPrefs';
import { DEFAULT_GUITAR_TUNING_CONFIG, normalizeGuitarTuning } from '../domain/tuning';
import { normalizeLocale } from '../i18n/catalog';

const STORAGE_KEY = 'guitarist_tools_v2_data';
export const MAX_LOG_HISTORY = 2000;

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
    pedalboard: createDefaultPedalboard(),
    savedRigs: createDefaultSavedRigs(),
    activeRigId: 'metal-5153',
    metronomeSound: 'woodblock',
    metronomeSubdivision: 1,
    lastSubdivisionByExercise: {},
    checkForUpdates: true,
    leftHandedMode: false,
    guitarTuning: DEFAULT_GUITAR_TUNING_CONFIG,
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
export function normalizePracticeData(parsed: Partial<PracticeData> | null | undefined): PracticeData {
  const defaults = createInitialPracticeData();
  if (!parsed || parsed.version !== 2) return defaults;
  return {
    ...defaults,
    ...parsed,
    songProgress: { ...defaults.songProgress, ...(parsed.songProgress ?? {}) },
    stageOverrides: parsed.stageOverrides ?? {},
    lastBpmByExercise: parsed.lastBpmByExercise ?? {},
    bpmLogs: Array.isArray(parsed.bpmLogs) ? parsed.bpmLogs.slice(-MAX_LOG_HISTORY) : [],
    sessions: Array.isArray(parsed.sessions) ? parsed.sessions.slice(-MAX_LOG_HISTORY) : [],
    practiceActivities: normalizePracticeActivities(parsed.practiceActivities),
    customWorkouts: Array.isArray(parsed.customWorkouts) ? parsed.customWorkouts : defaults.customWorkouts,
    activeTodayWorkoutId:
      typeof parsed.activeTodayWorkoutId === 'string' ? parsed.activeTodayWorkoutId : undefined,
    tabSongs: Array.isArray(parsed.tabSongs) ? parsed.tabSongs : defaults.tabSongs,
    savedRigs: (() => {
      if (!Array.isArray(parsed.savedRigs) || parsed.savedRigs.length === 0) {
        return defaults.savedRigs;
      }
      const dismissed = new Set(Array.isArray(parsed.dismissedFactoryRigIds) ? parsed.dismissedFactoryRigIds : []);
      const existingIds = new Set(parsed.savedRigs.map((r) => r.id));
      const newFactoryRigs = defaults.savedRigs.filter(
        (r) => !existingIds.has(r.id) && !dismissed.has(r.id),
      );
      return newFactoryRigs.length > 0 ? [...parsed.savedRigs, ...newFactoryRigs] : parsed.savedRigs;
    })(),
    dismissedFactoryRigIds: Array.isArray(parsed.dismissedFactoryRigIds)
      ? parsed.dismissedFactoryRigIds
      : undefined,
    activeRigId: typeof parsed.activeRigId === 'string' ? parsed.activeRigId : defaults.activeRigId,
    language: typeof parsed.language === 'string' ? normalizeLocale(parsed.language) : undefined,
    checkForUpdates: typeof parsed.checkForUpdates === 'boolean' ? parsed.checkForUpdates : true,
    leftHandedMode: typeof parsed.leftHandedMode === 'boolean' ? parsed.leftHandedMode : false,
    metronomeSubdivision: normalizeSubdivision(parsed.metronomeSubdivision, defaults.metronomeSubdivision),
    lastSubdivisionByExercise: (() => {
      const out: Record<string, 1 | 2 | 3 | 4> = {};
      if (parsed.lastSubdivisionByExercise && typeof parsed.lastSubdivisionByExercise === 'object') {
        for (const [id, sub] of Object.entries(parsed.lastSubdivisionByExercise)) {
          if (sub === 1 || sub === 2 || sub === 3 || sub === 4) {
            out[id] = sub;
          }
        }
      }
      return out;
    })(),
    guitarTuning: normalizeGuitarTuning(parsed.guitarTuning),
    trackStudio: normalizeTrackStudioPreferences(parsed.trackStudio),
    exercisePrefs: normalizeExercisePreferences(parsed.exercisePrefs),
    pedalboard:
      parsed.pedalboard && Array.isArray(parsed.pedalboard.pedals)
        ? {
            pickup: parsed.pedalboard.pickup ?? defaults.pedalboard.pickup,
            pedals: parsed.pedalboard.pedals,
            nam: {
              ...createDefaultNamConfig(),
              ...(parsed.pedalboard.nam ?? {}),
              // Migrate legacy starter IDs to real bundled TONE3000 NAM captures
              activeProfileId:
                parsed.pedalboard.nam?.activeProfileId &&
                !parsed.pedalboard.nam.activeProfileId.startsWith('builtin-nam-')
                  ? parsed.pedalboard.nam.activeProfileId
                  : defaults.pedalboard.nam.activeProfileId,
              activeProfileName:
                parsed.pedalboard.nam?.activeProfileId &&
                !parsed.pedalboard.nam.activeProfileId.startsWith('builtin-nam-')
                  ? parsed.pedalboard.nam.activeProfileName
                  : defaults.pedalboard.nam.activeProfileName,
              activeIrId: parsed.pedalboard.nam?.activeIrId ?? defaults.pedalboard.nam.activeIrId,
              activeIrName: parsed.pedalboard.nam?.activeIrName ?? defaults.pedalboard.nam.activeIrName,
              cabEnabled: parsed.pedalboard.nam?.cabEnabled ?? true,
              enabled: parsed.pedalboard.nam?.enabled ?? true,
            },
          }
        : defaults.pedalboard,
  };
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

export function savePracticeData(data: PracticeData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Private browsing / quota errors fail gracefully.
  }
}
