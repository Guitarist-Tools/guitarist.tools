import type { TabLibraryState } from './tabBuilder';
import { normalizeExercisePreferences, normalizeSubdivision } from './exercisePrefs';
import { createDefaultNamConfig } from './pedalboard';
import { normalizePracticeActivities } from './practiceActivity';
import { normalizeTrackStudioPreferences } from './trackStudioPrefs';
import { normalizeGuitarTuning } from './tuning';
import { normalizeLocale } from '../i18n/catalog';
import type { PracticeData } from './types';

export interface BackupEnvelope {
  app: 'guitarist.tools';
  schemaVersion: 2 | 3;
  exportedAt: string;
  data: PracticeData;
  tabLibrary?: TabLibraryState;
}

export type BackupParseResult =
  | { ok: true; data: PracticeData; tabLibrary?: TabLibraryState }
  | { ok: false; error: string };

/** Wraps practice state and Tab Builder library in a versioned, portable JSON envelope (v3). */
export function serializeBackup(data: PracticeData, tabLibrary?: TabLibraryState): string {
  const envelope: BackupEnvelope = {
    app: 'guitarist.tools',
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    data,
    ...(tabLibrary ? { tabLibrary } : {}),
  };
  return JSON.stringify(envelope, null, 2);
}

/** Validates and parses a v2 or v3 JSON backup string, returning a safe result without throwing. */
export function parseBackup(raw: string, fallback: PracticeData): BackupParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Invalid JSON file. Could not parse backup.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Backup file format is unrecognized.' };
  }

  const record = parsed as Record<string, unknown>;
  const isSupportedVersion = record.schemaVersion === 2 || record.schemaVersion === 3;
  if (record.app !== 'guitarist.tools' || !isSupportedVersion || !record.data || typeof record.data !== 'object') {
    return { ok: false, error: 'Unsupported backup format or schema version.' };
  }

  const payload = record.data as Partial<PracticeData>;
  const merged: PracticeData = {
    ...fallback,
    activeStageId: typeof payload.activeStageId === 'string' ? payload.activeStageId : fallback.activeStageId,
    graduatedStageIds: Array.isArray(payload.graduatedStageIds) ? payload.graduatedStageIds : fallback.graduatedStageIds,
    activeSongId: typeof payload.activeSongId === 'string' ? payload.activeSongId : fallback.activeSongId,
    activeSongPart: payload.activeSongPart === 'solo' ? 'solo' : 'rhythm',
    routineLength: payload.routineLength === 'quick' ? 'quick' : 'full',
    songProgress:
      payload.songProgress && typeof payload.songProgress === 'object'
        ? { ...fallback.songProgress, ...payload.songProgress }
        : fallback.songProgress,
    stageOverrides:
      payload.stageOverrides && typeof payload.stageOverrides === 'object'
        ? payload.stageOverrides
        : fallback.stageOverrides,
    lastBpmByExercise:
      payload.lastBpmByExercise && typeof payload.lastBpmByExercise === 'object'
        ? payload.lastBpmByExercise
        : fallback.lastBpmByExercise,
    bpmLogs: Array.isArray(payload.bpmLogs) ? payload.bpmLogs : fallback.bpmLogs,
    sessions: Array.isArray(payload.sessions) ? payload.sessions : fallback.sessions,
    practiceActivities: Array.isArray(payload.practiceActivities)
      ? normalizePracticeActivities(payload.practiceActivities)
      : fallback.practiceActivities,
    customWorkouts: Array.isArray(payload.customWorkouts) ? payload.customWorkouts : fallback.customWorkouts,
    activeTodayWorkoutId:
      typeof payload.activeTodayWorkoutId === 'string'
        ? payload.activeTodayWorkoutId
        : fallback.activeTodayWorkoutId,
    tabSongs: Array.isArray(payload.tabSongs) ? payload.tabSongs : fallback.tabSongs,
    pedalboard:
      payload.pedalboard && Array.isArray(payload.pedalboard.pedals)
        ? {
            pickup: payload.pedalboard.pickup ?? fallback.pedalboard.pickup,
            pedals: payload.pedalboard.pedals,
            nam: {
              ...createDefaultNamConfig(),
              ...(payload.pedalboard.nam ?? {}),
              activeProfileId:
                payload.pedalboard.nam?.activeProfileId &&
                !payload.pedalboard.nam.activeProfileId.startsWith('builtin-nam-')
                  ? payload.pedalboard.nam.activeProfileId
                  : fallback.pedalboard.nam.activeProfileId,
              activeProfileName:
                payload.pedalboard.nam?.activeProfileId &&
                !payload.pedalboard.nam.activeProfileId.startsWith('builtin-nam-')
                  ? payload.pedalboard.nam.activeProfileName
                  : fallback.pedalboard.nam.activeProfileName,
              activeIrId: payload.pedalboard.nam?.activeIrId ?? fallback.pedalboard.nam.activeIrId,
              activeIrName: payload.pedalboard.nam?.activeIrName ?? fallback.pedalboard.nam.activeIrName,
              cabEnabled: payload.pedalboard.nam?.cabEnabled ?? true,
              enabled: payload.pedalboard.nam?.enabled ?? true,
            },
          }
        : fallback.pedalboard,
    savedRigs:
      Array.isArray(payload.savedRigs) && payload.savedRigs.length > 0
        ? payload.savedRigs
        : fallback.savedRigs,
    activeRigId: typeof payload.activeRigId === 'string' ? payload.activeRigId : fallback.activeRigId,
    language:
      typeof payload.language === 'string' ? normalizeLocale(payload.language) : fallback.language,
    checkForUpdates:
      typeof payload.checkForUpdates === 'boolean'
        ? payload.checkForUpdates
        : fallback.checkForUpdates,
    leftHandedMode:
      typeof payload.leftHandedMode === 'boolean'
        ? payload.leftHandedMode
        : fallback.leftHandedMode,
    metronomeSound:
      payload.metronomeSound === 'synth' || payload.metronomeSound === 'cowbell'
        ? payload.metronomeSound
        : 'woodblock',
    metronomeSubdivision: normalizeSubdivision(
      payload.metronomeSubdivision,
      fallback.metronomeSubdivision,
    ),
    lastSubdivisionByExercise:
      payload.lastSubdivisionByExercise && typeof payload.lastSubdivisionByExercise === 'object'
        ? payload.lastSubdivisionByExercise
        : fallback.lastSubdivisionByExercise,
    guitarTuning: normalizeGuitarTuning(payload.guitarTuning ?? fallback.guitarTuning),
    trackStudio: normalizeTrackStudioPreferences(payload.trackStudio ?? fallback.trackStudio),
    exercisePrefs: normalizeExercisePreferences(payload.exercisePrefs ?? fallback.exercisePrefs),
  };

  const tabLibrary = parseOptionalTabLibrary(record.tabLibrary);
  return { ok: true, data: merged, ...(tabLibrary ? { tabLibrary } : {}) };
}

function parseOptionalTabLibrary(raw: unknown): TabLibraryState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Partial<TabLibraryState>;
  if (candidate.version !== 1 || !Array.isArray(candidate.folders) || !Array.isArray(candidate.tabs)) {
    return undefined;
  }
  return candidate as TabLibraryState;
}
