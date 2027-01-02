import { DEFAULT_EXERCISE_TAB, INTERACTIVE_EXERCISES, type ExerciseTabId } from '../exercisesCatalog';
import {
  clonePedalboardConfig,
  createDefaultNamConfig,
  createDefaultPedalboard,
  type GuitarPickupId,
  type PedalboardConfig,
  type SavedRigPreset,
} from '../pedalboard';
import { normalizeHandSpan, type HandSpanCalibration } from '../handSpan';
import { getDefaultTuningForInstrument, normalizeGuitarTuning } from '../tuning';
import type { PracticeData, Workout } from '../types';
import {
  INSTRUMENT_SPECS,
  normalizeFretCountOverride,
  normalizeWorkspaceMode,
} from './specs';
import type {
  FretCountOption,
  InstrumentFamily,
  ParkedInstrumentWorkspace,
  PracticeProfileId,
} from './types';

const VALID_EXERCISE_TABS: ReadonlySet<string> = new Set(INTERACTIVE_EXERCISES.map((ex) => ex.id));
const VALID_PICKUP_IDS: ReadonlySet<string> = new Set<GuitarPickupId>([
  'humbucker-bridge',
  'humbucker-neck',
  'single-coil',
  'p-bass',
  'j-bass',
  'bass-active-hb',
]);

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/** Normalizes a partial PedalboardConfig against a fallback board, preserving `voicing`. */
export function normalizePedalboardConfig(
  raw: Partial<PedalboardConfig> | null | undefined,
  fallback: PedalboardConfig,
): PedalboardConfig {
  if (!isPlainObject(raw) || !Array.isArray(raw.pedals)) {
    return clonePedalboardConfig(fallback);
  }
  const voicing: InstrumentFamily | undefined =
    raw.voicing === 'bass' || raw.voicing === 'guitar' ? raw.voicing : fallback.voicing;
  const pickup: GuitarPickupId =
    typeof raw.pickup === 'string' && VALID_PICKUP_IDS.has(raw.pickup)
      ? (raw.pickup as GuitarPickupId)
      : fallback.pickup;
  const rawNam = isPlainObject(raw.nam) ? (raw.nam as Partial<PedalboardConfig['nam']>) : {};
  const legacyBuiltin =
    typeof rawNam.activeProfileId === 'string' &&
    rawNam.activeProfileId.startsWith('builtin-nam-');

  const pedals = raw.pedals
    .filter(
      (p): p is PedalboardConfig['pedals'][number] =>
        isPlainObject(p) && typeof p.id === 'string' && typeof p.type === 'string',
    )
    .map((p) => {
      const normalized: PedalboardConfig['pedals'][number] = {
        ...p,
        params: isPlainObject(p.params) ? { ...(p.params as Record<string, number>) } : {},
      };
      if (p.type === 'nam') {
        normalized.namProfileId = typeof p.namProfileId === 'string' ? p.namProfileId : null;
        normalized.namProfileName = typeof p.namProfileName === 'string' ? p.namProfileName : null;
        normalized.namNormalize = typeof p.namNormalize === 'boolean' ? p.namNormalize : true;
        if (p.namQualityTier === 'full' || p.namQualityTier === 'balanced' || p.namQualityTier === 'lite') {
          normalized.namQualityTier = p.namQualityTier;
        }
        normalized.namTone3000 = isPlainObject(p.namTone3000) ? { ...p.namTone3000 } : null;
      }
      return normalized;
    });

  return {
    pickup,
    ...(voicing ? { voicing } : {}),
    pedals,
    nam: {
      ...createDefaultNamConfig(),
      ...rawNam,
      activeProfileId:
        typeof rawNam.activeProfileId === 'string' && !legacyBuiltin
          ? rawNam.activeProfileId
          : fallback.nam.activeProfileId,
      activeProfileName:
        typeof rawNam.activeProfileId === 'string' && !legacyBuiltin
          ? (rawNam.activeProfileName ?? fallback.nam.activeProfileName)
          : fallback.nam.activeProfileName,
      activeIrId: rawNam.activeIrId ?? fallback.nam.activeIrId,
      activeIrName: rawNam.activeIrName ?? fallback.nam.activeIrName,
      cabEnabled: typeof rawNam.cabEnabled === 'boolean' ? rawNam.cabEnabled : true,
      enabled: typeof rawNam.enabled === 'boolean' ? rawNam.enabled : true,
      ...(rawNam.qualityTier === 'full' || rawNam.qualityTier === 'balanced' || rawNam.qualityTier === 'lite'
        ? { qualityTier: rawNam.qualityTier }
        : {}),
    },
  };
}

function createDefaultBoardForInstrument(
  instrument: InstrumentFamily,
  savedRigs: readonly SavedRigPreset[],
): { rigId?: string; board: PedalboardConfig } {
  const matchingRig = savedRigs.find((r) => (r.voicing ?? r.board.voicing ?? 'guitar') === instrument);
  if (matchingRig) {
    return { rigId: matchingRig.id, board: clonePedalboardConfig(matchingRig.board) };
  }
  const base = createDefaultPedalboard();
  if (instrument === 'bass') {
    return {
      rigId: undefined,
      board: {
        ...base,
        pickup: 'p-bass',
        voicing: 'bass',
      },
    };
  }
  return { rigId: savedRigs[0]?.id, board: base };
}

/** Sanitizes persisted `parkedWorkspaces`, dropping any entry matching the active instrument. */
export function normalizeParkedWorkspaces(
  raw: unknown,
  activeInstrument: InstrumentFamily,
  fallbackBoard: PedalboardConfig,
): Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Partial<Record<InstrumentFamily, Partial<ParkedInstrumentWorkspace>>>;
  const out: Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> = {};

  for (const family of ['guitar', 'bass'] as const) {
    if (family === activeInstrument) continue;
    const entry = record[family];
    if (!entry || typeof entry !== 'object') continue;
    const lastTab =
      typeof entry.lastExerciseTab === 'string' && VALID_EXERCISE_TABS.has(entry.lastExerciseTab)
        ? (entry.lastExerciseTab as ExerciseTabId)
        : undefined;
    const fretCountOverride = normalizeFretCountOverride(entry.fretCountOverride);
    const handSpan = normalizeHandSpan(entry.handSpan);
    out[family] = {
      tuning: normalizeGuitarTuning(entry.tuning, family),
      ...(fretCountOverride ? { fretCountOverride } : {}),
      ...(handSpan ? { handSpan } : {}),
      ...(typeof entry.activeRigId === 'string' ? { activeRigId: entry.activeRigId } : {}),
      pedalboard: normalizePedalboardConfig(entry.pedalboard, {
        ...fallbackBoard,
        ...(family === 'bass' ? { voicing: 'bass' as const } : {}),
      }),
      ...(typeof entry.activeTodayWorkoutId === 'string'
        ? { activeTodayWorkoutId: entry.activeTodayWorkoutId }
        : {}),
      ...(lastTab ? { lastExerciseTab: lastTab } : {}),
    };
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Parks the current instrument's active workspace fields and restores (or initializes)
 * the target instrument's workspace without losing unsaved rig tweaks or routines.
 */
export function switchInstrumentWorkspace(
  data: PracticeData,
  nextInstrument: InstrumentFamily,
  createStarterWorkout?: (instrument: InstrumentFamily) => Workout | null,
): PracticeData {
  const currentMode = normalizeWorkspaceMode(data.workspaceMode);
  if (currentMode.instrument === nextInstrument) return data;

  const prevInstrument = currentMode.instrument;
  const parkedPrev: ParkedInstrumentWorkspace = {
    tuning: data.guitarTuning,
    ...(data.fretCountOverride ? { fretCountOverride: data.fretCountOverride } : {}),
    ...(data.handSpan ? { handSpan: data.handSpan } : {}),
    ...(data.activeRigId ? { activeRigId: data.activeRigId } : {}),
    pedalboard: clonePedalboardConfig(data.pedalboard),
    ...(data.activeTodayWorkoutId ? { activeTodayWorkoutId: data.activeTodayWorkoutId } : {}),
    lastExerciseTab: data.exercisePrefs.exercisesNav.lastTab,
  };

  const restored = data.parkedWorkspaces?.[nextInstrument];
  const nextParked: Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> = {
    ...(data.parkedWorkspaces ?? {}),
    [prevInstrument]: parkedPrev,
  };
  delete nextParked[nextInstrument];

  let customWorkouts = data.customWorkouts;
  let nextTodayId = restored?.activeTodayWorkoutId;
  if (nextTodayId && !customWorkouts.some((w) => w.id === nextTodayId)) {
    nextTodayId = undefined;
  }
  if (!nextTodayId) {
    const existingForInstrument = customWorkouts.find(
      (w) => (w.instrument ?? 'guitar') === nextInstrument,
    );
    if (existingForInstrument) {
      nextTodayId = existingForInstrument.id;
    } else if (createStarterWorkout) {
      const starter = createStarterWorkout(nextInstrument);
      if (starter) {
        customWorkouts = [starter, ...customWorkouts];
        nextTodayId = starter.id;
      }
    }
  }

  const defaultRig = createDefaultBoardForInstrument(nextInstrument, data.savedRigs);
  const nextTuning = restored?.tuning ?? getDefaultTuningForInstrument(nextInstrument);
  const parkedRigWasDeleted = Boolean(
    restored?.activeRigId && !data.savedRigs.some((r) => r.id === restored.activeRigId),
  );
  const nextBoard =
    !parkedRigWasDeleted && restored?.pedalboard
      ? clonePedalboardConfig(restored.pedalboard)
      : defaultRig.board;
  const nextRigId =
    restored?.activeRigId && !parkedRigWasDeleted ? restored.activeRigId : defaultRig.rigId;
  const nextLastTab =
    restored?.lastExerciseTab ?? INSTRUMENT_SPECS[nextInstrument].defaultExerciseTab ?? DEFAULT_EXERCISE_TAB;

  return {
    ...data,
    workspaceMode: {
      instrument: nextInstrument,
      profile: currentMode.profile,
    },
    guitarTuning: nextTuning,
    fretCountOverride: restored?.fretCountOverride,
    handSpan: restored?.handSpan,
    activeRigId: nextRigId,
    pedalboard: nextBoard,
    customWorkouts,
    activeTodayWorkoutId: nextTodayId,
    parkedWorkspaces: nextParked,
    exercisePrefs: {
      ...data.exercisePrefs,
      exercisesNav: {
        ...data.exercisePrefs.exercisesNav,
        lastTab: nextLastTab,
      },
    },
  };
}

/** Switches theory/fretboard profile (`classic | advanced`) without touching tuning, rig, or routines. */
export function applyPracticeProfile(
  data: PracticeData,
  nextProfile: PracticeProfileId,
): PracticeData {
  const currentMode = normalizeWorkspaceMode(data.workspaceMode);
  if (currentMode.profile === nextProfile) return data;
  return {
    ...data,
    workspaceMode: {
      instrument: currentMode.instrument,
      profile: nextProfile,
    },
  };
}

/** Updates optional explicit neck fret-count override (`22 | 24`, or `undefined` for Auto). */
export function applyFretCountOverride(
  data: PracticeData,
  override: FretCountOption | undefined,
): PracticeData {
  if (data.fretCountOverride === override) return data;
  return { ...data, fretCountOverride: override };
}

/** Updates optional two-point logarithmic handspan calibration (or `undefined` for Default). */
export function applyHandSpan(
  data: PracticeData,
  handSpan: HandSpanCalibration | undefined,
): PracticeData {
  const next = handSpan ? normalizeHandSpan(handSpan) : undefined;
  if (
    data.handSpan?.lowMaxFret === next?.lowMaxFret &&
    data.handSpan?.midMaxFret === next?.midMaxFret
  ) {
    return data;
  }
  return { ...data, handSpan: next };
}

/** Removes a deleted rig ID from any parked instrument workspace snapshots. */
export function scrubDeletedRigFromParked(
  parked: Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> | undefined,
  deletedRigId: string,
  remainingRigs: readonly SavedRigPreset[],
): Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> | undefined {
  if (!parked) return undefined;
  let changed = false;
  const next: Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> = { ...parked };
  for (const family of ['guitar', 'bass'] as const) {
    const entry = parked[family];
    if (entry && entry.activeRigId === deletedRigId) {
      const fallbackRig = remainingRigs.find(
        (r) => (r.voicing ?? r.board.voicing ?? 'guitar') === family,
      );
      next[family] = { ...entry, activeRigId: fallbackRig?.id };
      changed = true;
    }
  }
  return changed ? next : parked;
}

/** Removes a deleted workout ID from any parked instrument workspace snapshots. */
export function scrubDeletedWorkoutFromParked(
  parked: Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> | undefined,
  deletedWorkoutId: string,
): Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> | undefined {
  if (!parked) return undefined;
  let changed = false;
  const next: Partial<Record<InstrumentFamily, ParkedInstrumentWorkspace>> = { ...parked };
  for (const family of ['guitar', 'bass'] as const) {
    const entry = parked[family];
    if (entry && entry.activeTodayWorkoutId === deletedWorkoutId) {
      next[family] = { ...entry, activeTodayWorkoutId: undefined };
      changed = true;
    }
  }
  return changed ? next : parked;
}
