import { normalizeChordSequences } from './chordSequence';
import { isJamModelId } from '../audio/localModelsApi';
import { normalizeLocale } from '../i18n/catalog';
import { normalizeExercisePreferences, normalizeSubdivision, syncStudioSubdivision } from './exercisePrefs';
import { normalizePracticeActivities } from './practiceActivity';
import { normalizeTrackStudioPreferences } from './trackStudioPrefs';
import { normalizeGuitarTuning } from './tuning';
import { normalizeFretCountOverride, normalizeWorkspaceMode } from './modes/specs';
import { normalizeParkedWorkspaces, normalizePedalboardConfig } from './modes/workspace';
import type { SavedRigPreset } from './pedalboard';
import type { PracticeData } from './types';

export const MAX_LOG_HISTORY = 2000;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function mergeSavedRigs(
  parsedRigs: readonly SavedRigPreset[] | undefined,
  defaultRigs: readonly SavedRigPreset[],
  dismissedIds: readonly string[] | undefined,
): SavedRigPreset[] {
  if (!Array.isArray(parsedRigs) || parsedRigs.length === 0) {
    return [...defaultRigs];
  }
  const validRigs = parsedRigs.filter(
    (r): r is SavedRigPreset =>
      isPlainObject(r) && typeof r.id === 'string' && isPlainObject(r.board),
  );
  if (validRigs.length === 0) {
    return [...defaultRigs];
  }
  const dismissed = new Set(Array.isArray(dismissedIds) ? dismissedIds : []);
  const existingIds = new Set(validRigs.map((r) => r.id));
  const newFactoryRigs = defaultRigs.filter(
    (r) => !existingIds.has(r.id) && !dismissed.has(r.id),
  );
  return newFactoryRigs.length > 0 ? [...validRigs, ...newFactoryRigs] : validRigs;
}

function normalizeLastSubdivisions(raw: unknown): Record<string, 1 | 2 | 3 | 4> {
  const out: Record<string, 1 | 2 | 3 | 4> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, sub] of Object.entries(raw as Record<string, unknown>)) {
    if (sub === 1 || sub === 2 || sub === 3 || sub === 4) {
      out[id] = sub;
    }
  }
  return out;
}

/**
 * Single canonical normalizer for persisted `PracticeData` shared by localStorage,
 * Desktop `practice.json` hydration, JSON backup import, and `replaceAllData`.
 */
export function normalizePracticeDataWithDefaults(
  parsed: Partial<PracticeData> | null | undefined,
  defaults: PracticeData,
): PracticeData {
  if (!isPlainObject(parsed)) return defaults;
  if (parsed.version !== undefined && parsed.version !== 2) return defaults;

  const workspaceMode = normalizeWorkspaceMode(parsed.workspaceMode, defaults.workspaceMode);
  const defaultInstrument = defaults.workspaceMode?.instrument ?? 'guitar';
  const tuningInput =
    parsed.guitarTuning ??
    (workspaceMode.instrument === defaultInstrument ? defaults.guitarTuning : undefined);
  const fretCountOverride = normalizeFretCountOverride(parsed.fretCountOverride);
  const metronomeSubdivision = normalizeSubdivision(parsed.metronomeSubdivision, defaults.metronomeSubdivision);
  const exercisePrefs = normalizeExercisePreferences(parsed.exercisePrefs ?? defaults.exercisePrefs, metronomeSubdivision);
  const dismissedFactoryRigIds = Array.isArray(parsed.dismissedFactoryRigIds)
    ? parsed.dismissedFactoryRigIds.filter((id): id is string => typeof id === 'string')
    : defaults.dismissedFactoryRigIds;
  const pedalboard = normalizePedalboardConfig(parsed.pedalboard, defaults.pedalboard);
  const parkedWorkspaces = normalizeParkedWorkspaces(
    parsed.parkedWorkspaces,
    workspaceMode.instrument,
    defaults.pedalboard,
  );

  return {
    ...defaults,
    ...parsed,
    version: 2,
    activeStageId:
      typeof parsed.activeStageId === 'string' ? parsed.activeStageId : defaults.activeStageId,
    graduatedStageIds: Array.isArray(parsed.graduatedStageIds)
      ? parsed.graduatedStageIds
      : defaults.graduatedStageIds,
    activeSongId:
      typeof parsed.activeSongId === 'string' ? parsed.activeSongId : defaults.activeSongId,
    activeSongPart: parsed.activeSongPart === 'solo' ? 'solo' : 'rhythm',
    routineLength: parsed.routineLength === 'quick' ? 'quick' : 'full',
    songProgress:
      parsed.songProgress && typeof parsed.songProgress === 'object'
        ? { ...defaults.songProgress, ...parsed.songProgress }
        : defaults.songProgress,
    stageOverrides:
      parsed.stageOverrides && typeof parsed.stageOverrides === 'object'
        ? parsed.stageOverrides
        : defaults.stageOverrides,
    lastBpmByExercise:
      parsed.lastBpmByExercise && typeof parsed.lastBpmByExercise === 'object'
        ? parsed.lastBpmByExercise
        : defaults.lastBpmByExercise,
    bpmLogs: Array.isArray(parsed.bpmLogs)
      ? parsed.bpmLogs.slice(-MAX_LOG_HISTORY)
      : defaults.bpmLogs,
    sessions: Array.isArray(parsed.sessions)
      ? parsed.sessions.slice(-MAX_LOG_HISTORY)
      : defaults.sessions,
    practiceActivities: Array.isArray(parsed.practiceActivities)
      ? normalizePracticeActivities(parsed.practiceActivities)
      : defaults.practiceActivities,
    customWorkouts: Array.isArray(parsed.customWorkouts)
      ? parsed.customWorkouts
      : defaults.customWorkouts,
    activeTodayWorkoutId:
      typeof parsed.activeTodayWorkoutId === 'string'
        ? parsed.activeTodayWorkoutId
        : undefined,
    tabSongs: Array.isArray(parsed.tabSongs) ? parsed.tabSongs : defaults.tabSongs,
    chordSequences: normalizeChordSequences(parsed.chordSequences),
    savedRigs: mergeSavedRigs(parsed.savedRigs, defaults.savedRigs, dismissedFactoryRigIds),
    dismissedFactoryRigIds,
    activeRigId:
      typeof parsed.activeRigId === 'string' ? parsed.activeRigId : defaults.activeRigId,
    language:
      typeof parsed.language === 'string' ? normalizeLocale(parsed.language) : defaults.language,
    checkForUpdates:
      typeof parsed.checkForUpdates === 'boolean'
        ? parsed.checkForUpdates
        : defaults.checkForUpdates,
    leftHandedMode:
      typeof parsed.leftHandedMode === 'boolean'
        ? parsed.leftHandedMode
        : defaults.leftHandedMode,
    experimentalAiJam:
      typeof parsed.experimentalAiJam === 'boolean'
        ? parsed.experimentalAiJam
        : defaults.experimentalAiJam,
    experimentalAiJamModel: isJamModelId(parsed.experimentalAiJamModel)
      ? parsed.experimentalAiJamModel
      : defaults.experimentalAiJamModel,
    metronomeSound:
      parsed.metronomeSound === 'synth' || parsed.metronomeSound === 'cowbell'
        ? parsed.metronomeSound
        : 'woodblock',
    metronomeSubdivision,
    lastSubdivisionByExercise: normalizeLastSubdivisions(parsed.lastSubdivisionByExercise),
    guitarTuning: normalizeGuitarTuning(tuningInput, workspaceMode.instrument),
    workspaceMode,
    ...(fretCountOverride ? { fretCountOverride } : { fretCountOverride: undefined }),
    ...(parkedWorkspaces ? { parkedWorkspaces } : { parkedWorkspaces: undefined }),
    trackStudio: normalizeTrackStudioPreferences(parsed.trackStudio ?? defaults.trackStudio),
    exercisePrefs: !parsed.exercisePrefs && parsed.metronomeSubdivision !== undefined
      ? syncStudioSubdivision(exercisePrefs, metronomeSubdivision)
      : exercisePrefs,
    pedalboard,
  };
}
