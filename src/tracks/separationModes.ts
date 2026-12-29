import type { TranslationKey } from '../i18n/locales/en';
import type { JobStatus, SeparationMode } from './types';

const VALID_SEPARATION_MODES: ReadonlySet<string> = new Set<SeparationMode>([
  'ensemble',
  'fast_6stem',
  'stem_fission',
  'ultra_roformer',
  'ultra_roformer_6s',
  'max_roformer_ensemble',
]);

const PIPELINE_BADGE_LABELS: Readonly<Record<SeparationMode, string>> = {
  fast_6stem: 'HT-Demucs 6s',
  stem_fission: 'Stem Fission + HT-Demucs 6s',
  ensemble: 'MDX-Net HQ4 + HT-Demucs 6s',
  ultra_roformer: 'BS-RoFormer + HT-Demucs 6s',
  ultra_roformer_6s: 'BS-RoFormer 6s (SW)',
  max_roformer_ensemble: 'BS-RoFormer Vocals + SW 6s',
};

const MODE_LABEL_KEYS: Readonly<Record<SeparationMode, TranslationKey>> = {
  fast_6stem: 'songs.modeFast',
  stem_fission: 'songs.modeStemFission',
  ensemble: 'songs.modeEnsemble',
  ultra_roformer: 'songs.modeRoformer',
  ultra_roformer_6s: 'songs.modeRoformerSixStem',
  max_roformer_ensemble: 'songs.modeMaxRoformer',
};

const MODE_MODEL_SUBTITLES: Readonly<Record<SeparationMode, string>> = {
  fast_6stem: 'HT-Demucs',
  stem_fission: 'Stem Fission + HT-Demucs',
  ensemble: 'MDX-Net + HT-Demucs',
  ultra_roformer: 'BS-RoFormer + HT-Demucs',
  ultra_roformer_6s: 'BS-RoFormer SW',
  max_roformer_ensemble: 'BS-RoFormer Vocals + SW',
};

/** Type guard validating persisted or API separation mode values. */
export function isSeparationMode(value: unknown): value is SeparationMode {
  return typeof value === 'string' && VALID_SEPARATION_MODES.has(value);
}

/** Returns true when a mode runs HT-Demucs 6-stem directly on the full mix/instrumental. */
export function usesDemucsInstruments(mode: SeparationMode): boolean {
  return mode === 'fast_6stem' || mode === 'ensemble' || mode === 'ultra_roformer';
}

/** Returns true when a mode performs a single-stage 6-stem pass without a separate first stage. */
export function isSinglePassSeparationMode(mode: SeparationMode): boolean {
  return mode === 'fast_6stem' || mode === 'ultra_roformer_6s';
}

/** Resolves the best Studio-tier mode supported by the active local engine hardware. */
export function resolveStudioSeparationMode(
  supportsStemFission: boolean,
  supportsSixStemRoformer: boolean,
): SeparationMode {
  if (supportsStemFission) return 'stem_fission';
  if (supportsSixStemRoformer) return 'ultra_roformer_6s';
  return 'ensemble';
}

/** Normalizes persisted mode into either Fast or the host-supported Studio mode. */
export function resolveEffectiveSeparationMode(
  mode: SeparationMode,
  supportsSixStemRoformer: boolean,
  supportsStemFission = true,
): SeparationMode {
  if (mode === 'fast_6stem') return 'fast_6stem';
  return resolveStudioSeparationMode(supportsStemFission, supportsSixStemRoformer);
}

/** Returns true when a mode represents the Studio quality tier in the 2-tier picker. */
export function isStudioSeparationSelection(mode: SeparationMode): boolean {
  return mode !== 'fast_6stem';
}

/** Returns true when the current stage runs a heavy chunked neural pass on GPU/MPS. */
export function isHeavyRoformerStage(mode: SeparationMode, status: JobStatus): boolean {
  if (mode === 'stem_fission') return status === 'separating_vocals';
  if (mode === 'ultra_roformer') return status === 'separating_vocals';
  if (mode === 'ultra_roformer_6s') return status === 'separating_instruments';
  if (mode === 'max_roformer_ensemble') {
    return status === 'separating_vocals' || status === 'separating_instruments';
  }
  return false;
}

/** Returns the compact technical pipeline label displayed in mixer and library badges. */
export function formatSeparationPipelineBadge(mode: SeparationMode): string {
  return PIPELINE_BADGE_LABELS[mode];
}

/** Returns the i18n key for the full user-facing mode name. */
export function getSeparationModeLabelKey(mode: SeparationMode): TranslationKey {
  return MODE_LABEL_KEYS[mode];
}

/** Returns the concise underlying model subtitle displayed beneath a quality tier title. */
export function getSeparationModelSubtitle(mode: SeparationMode): string {
  return MODE_MODEL_SUBTITLES[mode];
}
