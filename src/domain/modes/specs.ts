import { APP_EDITION } from '../../config/appEdition';
import type { GuitarTuningConfig } from '../tuning';
import type {
  CapabilityRequirement,
  FretCountOption,
  InstrumentFamily,
  InstrumentSpec,
  PositionMaskKind,
  PracticeProfileId,
  PracticeProfileSpec,
  ResolvedWorkspaceMode,
  WorkspaceModeState,
} from './types';

export const GUITAR_INSTRUMENT_SPEC: InstrumentSpec = {
  id: 'guitar',
  allowedStringCounts: [6, 7, 8],
  defaultFretCount: 22,
  defaultExerciseTab: 'gallop-sync',
  preferredStemName: 'guitar',
  onsetProfile: 'guitar-pick',
  synthVoice: 'guitar-di',
  stringGaugeOffset: 0,
};

export const BASS_INSTRUMENT_SPEC: InstrumentSpec = {
  id: 'bass',
  allowedStringCounts: [4, 5, 6],
  defaultFretCount: 24,
  defaultExerciseTab: 'gallop-sync',
  preferredStemName: 'bass',
  onsetProfile: 'bass-finger-pick',
  synthVoice: 'bass-di',
  stringGaugeOffset: 2,
};

export const INSTRUMENT_SPECS: Readonly<Record<InstrumentFamily, InstrumentSpec>> = {
  guitar: GUITAR_INSTRUMENT_SPEC,
  bass: BASS_INSTRUMENT_SPEC,
};

export const CLASSIC_PROFILE_SPEC: PracticeProfileSpec = {
  id: 'classic',
  hiddenPedagogyTags: [],
  enableExtendedScaleFamilies: false,
  enableChordToneOverlays: false,
};

export const ADVANCED_PROFILE_SPEC: PracticeProfileSpec = {
  id: 'advanced',
  hiddenPedagogyTags: ['caged'],
  enableExtendedScaleFamilies: true,
  enableChordToneOverlays: true,
};

export const PRACTICE_PROFILE_SPECS: Readonly<Record<PracticeProfileId, PracticeProfileSpec>> = {
  classic: CLASSIC_PROFILE_SPEC,
  advanced: ADVANCED_PROFILE_SPEC,
};

export const DEFAULT_WORKSPACE_MODE: WorkspaceModeState = APP_EDITION.defaultWorkspaceMode;

/** Validates and normalizes an untrusted instrument family value. */
export function normalizeInstrumentFamily(
  raw: unknown,
  fallback: InstrumentFamily = DEFAULT_WORKSPACE_MODE.instrument,
): InstrumentFamily {
  if (raw === 'bass' || raw === 'guitar') return raw;
  return fallback;
}

/** Validates and normalizes an untrusted practice profile value. */
export function normalizePracticeProfile(
  raw: unknown,
  fallback: PracticeProfileId = DEFAULT_WORKSPACE_MODE.profile,
): PracticeProfileId {
  if (raw === 'classic' || raw === 'advanced') return raw;
  return fallback;
}

/** Validates and normalizes a persisted `WorkspaceModeState`. */
export function normalizeWorkspaceMode(
  raw: unknown,
  fallback: WorkspaceModeState = DEFAULT_WORKSPACE_MODE,
): WorkspaceModeState {
  if (!raw || typeof raw !== 'object') return fallback;
  const candidate = raw as Partial<WorkspaceModeState>;
  return {
    instrument: normalizeInstrumentFamily(candidate.instrument, fallback.instrument),
    profile: normalizePracticeProfile(candidate.profile, fallback.profile),
  };
}

/** Normalizes an optional user fret-count override (`22 | 24`), returning `undefined` for Auto. */
export function normalizeFretCountOverride(raw: unknown): FretCountOption | undefined {
  return raw === 22 || raw === 24 ? raw : undefined;
}

/** Resolves effective neck fret count from mode, tuning, and explicit user override. */
export function resolveEffectiveFretCount(
  state: WorkspaceModeState,
  tuning?: Pick<GuitarTuningConfig, 'stringCount'>,
  override?: FretCountOption,
): FretCountOption {
  if (override === 22 || override === 24) return override;
  if (state.instrument === 'bass' || state.profile === 'advanced') return 24;
  if (tuning && tuning.stringCount >= 7) return 24;
  return 22;
}

/** Computes available spatial neck masks for the active instrument and theory profile. */
export function resolveAvailablePositionMasks(
  state: WorkspaceModeState,
): readonly PositionMaskKind[] {
  if (state.instrument === 'bass') {
    return ['full-neck', 'bass-cell', '3nps', 'berklee', 'horizontal', 'fret-range'];
  }
  if (state.profile === 'advanced') {
    return ['full-neck', '3nps', 'berklee', 'horizontal', 'fret-range'];
  }
  return ['full-neck', 'caged'];
}

/** Composes orthogonal instrument and theory profile specs into an immutable resolved mode. */
export function resolveWorkspaceMode(
  state: WorkspaceModeState,
  tuning?: Pick<GuitarTuningConfig, 'stringCount'>,
  fretCountOverride?: FretCountOption,
): ResolvedWorkspaceMode {
  return {
    state,
    instrument: INSTRUMENT_SPECS[state.instrument],
    profile: PRACTICE_PROFILE_SPECS[state.profile],
    effectiveFretCount: resolveEffectiveFretCount(state, tuning, fretCountOverride),
    availablePositionMasks: resolveAvailablePositionMasks(state),
  };
}

/** Declarative capability predicate determining whether an exercise/widget is shown in a mode. */
export function isCapabilityVisibleInMode(
  requirement: CapabilityRequirement | undefined,
  mode: ResolvedWorkspaceMode,
): boolean {
  if (!requirement) return true;
  if (requirement.profile && requirement.profile !== mode.state.profile) return false;
  if (!requirement.instruments.includes(mode.state.instrument)) return false;
  if (
    requirement.pedagogyTag &&
    mode.profile.hiddenPedagogyTags.includes(requirement.pedagogyTag)
  ) {
    return false;
  }
  return true;
}
