import { normalizeChordSequences } from './chordSequence';
import { isJamModelId } from '../audio/localModelsApi';
import { normalizeLocale } from '../i18n/catalog';
import { normalizeExercisePreferences, normalizeSubdivision, syncStudioSubdivision } from './exercisePrefs';
import { normalizeOrganization } from './exerciseOrganization';
import { normalizeExerciseNotes } from './exerciseNotes';
import { normalizeTabPractice } from './tabPractice';
import { normalizeExerciseLibrary, normalizeExerciseVisibility } from './exerciseLibrary';
import { mergeStudies, migrateStudies, normalizeStudies, type StudyLibrary } from './studies';
import { refreshStudyWorkouts } from './studyWorkouts';
import { refreshLinkedWorkouts } from './workoutSnapshots';
import { normalizePracticeActivities } from './practiceActivity';
import { normalizePracticeRoadmaps, normalizeSongSectionPlans } from './roadmap';
import { normalizeTrackStudioPreferences } from './trackStudioPrefs';
import { normalizeHandSpan } from './handSpan';
import { normalizeGuitarTuning } from './tuning';
import { normalizeSavedTunings } from './savedTunings';
import { normalizeFretCountOverride, normalizeInstrumentFamily, normalizeWorkspaceMode } from './modes/specs';
import { normalizeParkedWorkspaces, normalizePedalboardConfig } from './modes/workspace';
import type { SavedRigPreset } from './pedalboard';
import type { InstrumentFamily } from './modes/types';
import { METRONOME_SOUNDS, type BpmLogEntry, type PracticeData, type SessionRecord, type Workout, type WorkoutBlock } from './types';

export const MAX_LOG_HISTORY = 5000;

// Keep in sync with strip_provider_keys in the desktop storage layer.
const PROVIDER_KEYS = ['geminiApiKey', 'openaiApiKey', 'openAiApiKey', 'openAIApiKey'];

/** Discard legacy credentials of any type while preserving other document fields. */
export function withoutProviderKeys<T extends Partial<PracticeData>>(data: T): T {
  if (!PROVIDER_KEYS.some(key => Object.hasOwn(data, key))) return data;
  const clean = { ...data };
  for (const key of PROVIDER_KEYS) Reflect.deleteProperty(clean, key);
  return clean;
}

function trimNewestBpmLogs(
  logs: readonly PracticeData['bpmLogs'][number][],
): PracticeData['bpmLogs'] {
  if (logs.length <= MAX_LOG_HISTORY) return [...logs];
  // Keep the newest entries regardless of whether input is ascending (local) or descending (synced).
  return [...logs]
    .sort((a, b) => (a.dateIso ?? '').localeCompare(b.dateIso ?? ''))
    .slice(-MAX_LOG_HISTORY);
}

function trimNewestSessions(
  sessions: readonly PracticeData['sessions'][number][],
): PracticeData['sessions'] {
  if (sessions.length <= MAX_LOG_HISTORY) return [...sessions];
  // Sessions are stored newest-first (index 0 = latest).
  return [...sessions]
    .sort((a, b) => (b.dateIso ?? '').localeCompare(a.dateIso ?? ''))
    .slice(0, MAX_LOG_HISTORY);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function hasStoredId(row: unknown): boolean {
  return isPlainObject(row) && typeof row.id === 'string' && row.id.trim().length > 0;
}

function deduplicateById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

/** Validates and coerces persisted session records before sorting, slicing, or analytics aggregation. */
export function normalizeStoredSessions(raw: readonly unknown[]): SessionRecord[] {
  const out: SessionRecord[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.id !== 'string' || entry.id.trim().length === 0) continue;
    const durationSec =
      typeof entry.durationSec === 'number' &&
      Number.isFinite(entry.durationSec) &&
      entry.durationSec >= 0
        ? entry.durationSec
        : 0;
    const completedBlockIds = Array.isArray(entry.completedBlockIds)
      ? entry.completedBlockIds.filter((id): id is string => typeof id === 'string')
      : [];
    out.push({
      id: entry.id,
      workoutId: typeof entry.workoutId === 'string' ? entry.workoutId : '',
      workoutName: typeof entry.workoutName === 'string' ? entry.workoutName : '',
      dateIso: typeof entry.dateIso === 'string' ? entry.dateIso : '',
      durationSec,
      completedBlockIds,
      ...(entry.instrument !== undefined
        ? { instrument: normalizeInstrumentFamily(entry.instrument, 'guitar') }
        : {}),
    });
  }
  return deduplicateById(out);
}

/** Validates and coerces persisted BPM log entries before sorting, slicing, or chart rendering. */
export function normalizeStoredBpmLogs(raw: readonly unknown[]): BpmLogEntry[] {
  const out: BpmLogEntry[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    if (typeof entry.id !== 'string' || entry.id.trim().length === 0) continue;
    if (typeof entry.exerciseId !== 'string' || entry.exerciseId.trim().length === 0) continue;
    if (typeof entry.bpm !== 'number' || !Number.isFinite(entry.bpm) || entry.bpm <= 0) continue;
    out.push({
      id: entry.id,
      exerciseId: entry.exerciseId,
      bpm: entry.bpm,
      subdivision: normalizeSubdivision(entry.subdivision, 1),
      dateIso: typeof entry.dateIso === 'string' ? entry.dateIso : '',
      ...(typeof entry.note === 'string' ? { note: entry.note } : {}),
      ...(entry.instrument !== undefined
        ? { instrument: normalizeInstrumentFamily(entry.instrument, 'guitar') }
        : {}),
    });
  }
  return deduplicateById(out);
}

/** Validates an external reference link URL, allowing only `http:` and `https:` protocols. */
export function sanitizeReferenceUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function normalizeStoredLinks(links: WorkoutBlock['links']): WorkoutBlock['links'] {
  if (!Array.isArray(links)) return undefined;
  const valid: NonNullable<WorkoutBlock['links']> = [];
  for (const entry of links) {
    if (!entry || typeof entry !== 'object') continue;
    const url = sanitizeReferenceUrl(entry.url);
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    if (url && label) {
      valid.push({ label, url });
    }
  }
  return valid.length > 0 ? valid : undefined;
}

function normalizeStoredBlock(block: WorkoutBlock): WorkoutBlock {
  const title = typeof block.title === 'string' ? block.title : '';
  const durationMin =
    typeof block.durationMin === 'number' && Number.isFinite(block.durationMin) && block.durationMin >= 0
      ? block.durationMin
      : 0;
  const normalizedLinks = block.links !== undefined ? normalizeStoredLinks(block.links) : undefined;
  const linksUnchanged =
    block.links === normalizedLinks ||
    (Array.isArray(block.links) &&
      Array.isArray(normalizedLinks) &&
      block.links.length === normalizedLinks.length &&
      block.links.every(
        (l, i) => l?.label === normalizedLinks[i]?.label && l?.url === normalizedLinks[i]?.url,
      ));
  if (title === block.title && durationMin === block.durationMin && linksUnchanged) return block;
  const next: WorkoutBlock = { ...block, title, durationMin };
  if (normalizedLinks) {
    next.links = normalizedLinks;
  } else {
    delete next.links;
  }
  return next;
}

// Recover individual rows before resolving linked exercises or indexing pins.
function normalizeStoredWorkouts(workouts: Workout[]): Workout[] {
  return deduplicateById(workouts.filter(hasStoredId)).map((workout) => ({
    ...workout,
    ...(workout.instrument !== undefined && {
      instrument: normalizeInstrumentFamily(workout.instrument, 'guitar'),
    }),
    name: typeof workout.name === 'string' ? workout.name : '',
    description: typeof workout.description === 'string' ? workout.description : '',
    updatedAt: typeof workout.updatedAt === 'string' ? workout.updatedAt : '',
    blocks: Array.isArray(workout.blocks)
      ? deduplicateById(workout.blocks.filter(hasStoredId)).map(normalizeStoredBlock)
      : [],
  }));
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

/** Resolves a valid active rig ID from `savedRigs`, falling back by instrument voicing when missing/deleted. */
export function resolveActiveRigId(
  rawActiveRigId: unknown,
  savedRigs: readonly SavedRigPreset[],
  defaultActiveRigId: string | undefined,
  instrument: InstrumentFamily,
): string | undefined {
  if (typeof rawActiveRigId === 'string' && rawActiveRigId.length > 0) {
    if (savedRigs.some((r) => r.id === rawActiveRigId)) {
      return rawActiveRigId;
    }
  }
  const matchesInstrument = (rig: SavedRigPreset) =>
    (rig.voicing ?? rig.board.voicing ?? 'guitar') === instrument;
  if (
    defaultActiveRigId &&
    savedRigs.some((r) => r.id === defaultActiveRigId && matchesInstrument(r))
  ) {
    return defaultActiveRigId;
  }
  const instrumentDefault = savedRigs.find(matchesInstrument);
  if (instrumentDefault) return instrumentDefault.id;
  if (defaultActiveRigId && savedRigs.some((r) => r.id === defaultActiveRigId)) {
    return defaultActiveRigId;
  }
  return savedRigs[0]?.id;
}

const MAX_SYNC_TOMBSTONES = 500;

function normalizeTombstoneMap(raw: unknown): Record<string, string> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const entries = Object.entries(raw).filter(
    (pair): pair is [string, string] =>
      pair[0].length > 0 && typeof pair[1] === 'string' && pair[1].length > 0,
  );
  if (entries.length === 0) return undefined;
  entries.sort((a, b) => b[1].localeCompare(a[1]));
  const out: Record<string, string> = {};
  for (const [id, iso] of entries.slice(0, MAX_SYNC_TOMBSTONES)) {
    out[id] = iso;
  }
  return out;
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
  storedStudies: StudyLibrary = [],
): PracticeData {
  if (!isPlainObject(parsed) || (parsed.version !== undefined && parsed.version !== 2)) {
    return withoutProviderKeys(defaults);
  }

  const workspaceMode = normalizeWorkspaceMode(parsed.workspaceMode, defaults.workspaceMode);
  const defaultInstrument = defaults.workspaceMode?.instrument ?? 'guitar';
  const tuningInput =
    parsed.guitarTuning ??
    (workspaceMode.instrument === defaultInstrument ? defaults.guitarTuning : undefined);
  const fretCountOverride = normalizeFretCountOverride(parsed.fretCountOverride);
  const handSpan = normalizeHandSpan(parsed.handSpan);
  const metronomeSubdivision = normalizeSubdivision(parsed.metronomeSubdivision, defaults.metronomeSubdivision);
  const exercisePrefs = normalizeExercisePreferences(parsed.exercisePrefs ?? defaults.exercisePrefs, metronomeSubdivision);
  const dismissedFactoryRigIds = Array.isArray(parsed.dismissedFactoryRigIds)
    ? parsed.dismissedFactoryRigIds.filter((id): id is string => typeof id === 'string')
    : defaults.dismissedFactoryRigIds;
  const savedRigs = mergeSavedRigs(parsed.savedRigs, defaults.savedRigs, dismissedFactoryRigIds);
  const activeRigId = resolveActiveRigId(
    parsed.activeRigId,
    savedRigs,
    defaults.activeRigId,
    workspaceMode.instrument,
  );
  const rawFallbackBoard = activeRigId
    ? savedRigs.find((r) => r.id === activeRigId)?.board
    : undefined;
  const fallbackRigBoard = normalizePedalboardConfig(rawFallbackBoard, defaults.pedalboard);
  const activeRigWasDeleted =
    typeof parsed.activeRigId === 'string' &&
    parsed.activeRigId.length > 0 &&
    !savedRigs.some((r) => r.id === parsed.activeRigId);
  const pedalboard = activeRigWasDeleted
    ? fallbackRigBoard
    : normalizePedalboardConfig(parsed.pedalboard, fallbackRigBoard);
  const parkedWorkspaces = normalizeParkedWorkspaces(
    parsed.parkedWorkspaces,
    workspaceMode.instrument,
    defaults.pedalboard,
  );

  const exerciseLibrary = normalizeExerciseLibrary(parsed.exerciseLibrary);
  const language = typeof parsed.language === 'string' ? normalizeLocale(parsed.language) : defaults.language;
  const deletedPracticeActivityIds = normalizeTombstoneMap(parsed.deletedPracticeActivityIds);
  const deletedWorkoutIds = normalizeTombstoneMap(parsed.deletedWorkoutIds);
  const activeTodayWorkoutUpdatedAt =
    typeof parsed.activeTodayWorkoutUpdatedAt === 'string' &&
    parsed.activeTodayWorkoutUpdatedAt.trim().length > 0
      ? parsed.activeTodayWorkoutUpdatedAt
      : undefined;
  const practiceRoadmaps = normalizePracticeRoadmaps(parsed.practiceRoadmaps);
  const songSectionPlans = normalizeSongSectionPlans(parsed.songSectionPlans);
  const activeRoadmapId =
    typeof parsed.activeRoadmapId === 'string' && parsed.activeRoadmapId.trim().length > 0
      ? parsed.activeRoadmapId.trim()
      : undefined;
  const activeRoadmapUpdatedAt =
    typeof parsed.activeRoadmapUpdatedAt === 'string' &&
    parsed.activeRoadmapUpdatedAt.trim().length > 0
      ? parsed.activeRoadmapUpdatedAt
      : undefined;

  const customWorkouts = refreshLinkedWorkouts(
    Array.isArray(parsed.customWorkouts) ? normalizeStoredWorkouts(parsed.customWorkouts) : defaults.customWorkouts,
    exerciseLibrary,
    language,
  );
  const workoutIds = new Set(customWorkouts.map(workout => workout.id));
  const normalized: PracticeData = {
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
      ? trimNewestBpmLogs(normalizeStoredBpmLogs(parsed.bpmLogs))
      : defaults.bpmLogs,
    sessions: Array.isArray(parsed.sessions)
      ? trimNewestSessions(normalizeStoredSessions(parsed.sessions))
      : defaults.sessions,
    practiceActivities: Array.isArray(parsed.practiceActivities)
      ? normalizePracticeActivities(parsed.practiceActivities)
      : defaults.practiceActivities,
    ...(deletedPracticeActivityIds ? { deletedPracticeActivityIds } : { deletedPracticeActivityIds: undefined }),
    exerciseLibrary,
    exerciseVisibility: normalizeExerciseVisibility(parsed.exerciseVisibility),
    exerciseOrganization: normalizeOrganization(parsed.exerciseOrganization),
    exerciseNotes: normalizeExerciseNotes(parsed.exerciseNotes),
    studies: mergeStudies(normalizeStudies(parsed.studies), storedStudies),
    customWorkouts,
    pinnedRoutineIds: Array.isArray(parsed.pinnedRoutineIds)
      ? [...new Set(parsed.pinnedRoutineIds.filter(id => typeof id === 'string' && workoutIds.has(id)))]
      : undefined,
    ...(deletedWorkoutIds ? { deletedWorkoutIds } : { deletedWorkoutIds: undefined }),
    activeTodayWorkoutId:
      typeof parsed.activeTodayWorkoutId === 'string'
        ? parsed.activeTodayWorkoutId
        : undefined,
    ...(activeTodayWorkoutUpdatedAt
      ? { activeTodayWorkoutUpdatedAt }
      : { activeTodayWorkoutUpdatedAt: undefined }),
    tabSongs: Array.isArray(parsed.tabSongs) ? parsed.tabSongs : defaults.tabSongs,
    tabPracticeById: normalizeTabPractice(parsed.tabPracticeById),
    chordSequences: normalizeChordSequences(parsed.chordSequences),
    savedRigs,
    dismissedFactoryRigIds,
    activeRigId,
    globalRigEnabled:
      typeof parsed.globalRigEnabled === 'boolean'
        ? parsed.globalRigEnabled
        : (defaults.globalRigEnabled ?? false),
    globalRigBypassed:
      typeof parsed.globalRigBypassed === 'boolean'
        ? parsed.globalRigBypassed
        : (defaults.globalRigBypassed ?? false),
    language,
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
    metronomeSound: METRONOME_SOUNDS.find(sound => sound === parsed.metronomeSound) ?? 'woodblock',
    metronomeAccentSound: METRONOME_SOUNDS.find(sound => sound === parsed.metronomeAccentSound),
    metronomeSubdivision,
    lastSubdivisionByExercise: normalizeLastSubdivisions(parsed.lastSubdivisionByExercise),
    guitarTuning: normalizeGuitarTuning(tuningInput, workspaceMode.instrument),
    savedTunings: normalizeSavedTunings(parsed.savedTunings, true),
    deletedSavedTuningIds: normalizeTombstoneMap(parsed.deletedSavedTuningIds),
    workspaceMode,
    ...(fretCountOverride ? { fretCountOverride } : { fretCountOverride: undefined }),
    ...(handSpan ? { handSpan } : { handSpan: undefined }),
    ...(parkedWorkspaces ? { parkedWorkspaces } : { parkedWorkspaces: undefined }),
    trackStudio: normalizeTrackStudioPreferences(parsed.trackStudio ?? defaults.trackStudio),
    exercisePrefs: !parsed.exercisePrefs && parsed.metronomeSubdivision !== undefined
      ? syncStudioSubdivision(exercisePrefs, metronomeSubdivision)
      : exercisePrefs,
    pedalboard,
    ...(practiceRoadmaps ? { practiceRoadmaps } : { practiceRoadmaps: undefined }),
    ...(activeRoadmapId ? { activeRoadmapId } : { activeRoadmapId: undefined }),
    ...(activeRoadmapUpdatedAt
      ? { activeRoadmapUpdatedAt }
      : { activeRoadmapUpdatedAt: undefined }),
    ...(songSectionPlans ? { songSectionPlans } : { songSectionPlans: undefined }),
  };
  return refreshStudyWorkouts(migrateStudies(withoutProviderKeys(normalized)));
}
