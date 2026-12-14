import type { TranslationKey } from '../i18n/locales/en';
import type { JobStatus, SeparationMode } from './types';

const VALID_SEPARATION_MODES: ReadonlySet<string> = new Set<SeparationMode>([
  'ensemble',
  'fast_6stem',
  'ultra_roformer',
  'ultra_roformer_6s',
  'max_roformer_ensemble',
]);

const PIPELINE_BADGE_LABELS: Readonly<Record<SeparationMode, string>> = {
  fast_6stem: 'HT-Demucs 6s',
  ensemble: 'MDX-Net HQ4 + HT-Demucs 6s',
  ultra_roformer: 'BS-RoFormer + HT-Demucs 6s',
  ultra_roformer_6s: 'BS-RoFormer 6s (SW)',
  max_roformer_ensemble: 'BS-RoFormer Vocals + SW 6s',
};

const MODE_LABEL_KEYS: Readonly<Record<SeparationMode, TranslationKey>> = {
  fast_6stem: 'songs.modeFast',
  ensemble: 'songs.modeEnsemble',
  ultra_roformer: 'songs.modeRoformer',
  ultra_roformer_6s: 'songs.modeRoformerSixStem',
  max_roformer_ensemble: 'songs.modeMaxRoformer',
};

const MODE_MODEL_SUBTITLES: Readonly<Record<SeparationMode, string>> = {
  fast_6stem: 'HT-Demucs',
  ensemble: 'MDX-Net + HT-Demucs',
  ultra_roformer: 'BS-RoFormer + HT-Demucs',
  ultra_roformer_6s: 'BS-RoFormer SW',
  max_roformer_ensemble: 'BS-RoFormer Vocals + SW',
};

/** Model name shown as a subtle subtitle on the Ultra extra vocal cleanup toggle. */
export const ULTRA_VOCAL_CLEANUP_MODEL_SUBTITLE = 'BS-RoFormer';

/** Type guard validating persisted or API separation mode values. */
export function isSeparationMode(value: unknown): value is SeparationMode {
  return typeof value === 'string' && VALID_SEPARATION_MODES.has(value);
}

/** Returns true when a mode runs HT-Demucs 6-stem for instrument separation. */
export function usesDemucsInstruments(mode: SeparationMode): boolean {
  return mode === 'fast_6stem' || mode === 'ensemble' || mode === 'ultra_roformer';
}

/** Returns true when a mode performs a single-stage 6-stem pass without a separate vocal stage. */
export function isSinglePassSeparationMode(mode: SeparationMode): boolean {
  return mode === 'fast_6stem' || mode === 'ultra_roformer_6s';
}

/** Normalizes persisted mode against host 6-stem BS-RoFormer support so UI and submit always agree. */
export function resolveEffectiveSeparationMode(
  mode: SeparationMode,
  supportsSixStemRoformer: boolean,
): SeparationMode {
  if (!supportsSixStemRoformer) {
    if (mode === 'ultra_roformer_6s' || mode === 'max_roformer_ensemble') {
      return 'ultra_roformer';
    }
    return mode;
  }
  if (mode === 'ultra_roformer') {
    return 'ultra_roformer_6s';
  }
  return mode;
}

/** Returns true when a mode represents the Ultra BS-RoFormer tier in the upload picker. */
export function isUltraRoformerSelection(mode: SeparationMode): boolean {
  return (
    mode === 'ultra_roformer_6s' ||
    mode === 'max_roformer_ensemble' ||
    mode === 'ultra_roformer'
  );
}

/** Returns true when the current stage runs a heavy BS-RoFormer neural pass. */
export function isHeavyRoformerStage(mode: SeparationMode, status: JobStatus): boolean {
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
