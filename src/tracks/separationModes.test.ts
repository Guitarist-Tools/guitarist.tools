import { describe, expect, it } from 'vitest';
import {
  formatSeparationPipelineBadge,
  getSeparationModeLabelKey,
  getSeparationModelSubtitle,
  isHeavyRoformerStage,
  isSeparationMode,
  isSinglePassSeparationMode,
  isUltraRoformerSelection,
  resolveEffectiveSeparationMode,
  ULTRA_VOCAL_CLEANUP_MODEL_SUBTITLE,
  usesDemucsInstruments,
} from './separationModes';
import { normalizeTrackStudioPreferences } from '../domain/trackStudioPrefs';

describe('separationModes', () => {
  it('validates all supported separation modes and rejects unknown values', () => {
    expect(isSeparationMode('fast_6stem')).toBe(true);
    expect(isSeparationMode('ensemble')).toBe(true);
    expect(isSeparationMode('ultra_roformer')).toBe(true);
    expect(isSeparationMode('ultra_roformer_6s')).toBe(true);
    expect(isSeparationMode('max_roformer_ensemble')).toBe(true);
    expect(isSeparationMode('unknown_mode')).toBe(false);
    expect(isSeparationMode(null)).toBe(false);
  });

  it('distinguishes HT-Demucs instrument modes from native 6-stem BS-RoFormer modes', () => {
    expect(usesDemucsInstruments('fast_6stem')).toBe(true);
    expect(usesDemucsInstruments('ensemble')).toBe(true);
    expect(usesDemucsInstruments('ultra_roformer')).toBe(true);
    expect(usesDemucsInstruments('ultra_roformer_6s')).toBe(false);
    expect(usesDemucsInstruments('max_roformer_ensemble')).toBe(false);
  });

  it('identifies single-pass modes, Ultra selections, and heavy RoFormer stages', () => {
    expect(isSinglePassSeparationMode('fast_6stem')).toBe(true);
    expect(isSinglePassSeparationMode('ultra_roformer_6s')).toBe(true);
    expect(isSinglePassSeparationMode('max_roformer_ensemble')).toBe(false);

    expect(isUltraRoformerSelection('ultra_roformer_6s')).toBe(true);
    expect(isUltraRoformerSelection('max_roformer_ensemble')).toBe(true);
    expect(isUltraRoformerSelection('ensemble')).toBe(false);

    expect(isHeavyRoformerStage('ultra_roformer_6s', 'separating_instruments')).toBe(true);
    expect(isHeavyRoformerStage('ultra_roformer_6s', 'encoding_stems')).toBe(false);
    expect(isHeavyRoformerStage('max_roformer_ensemble', 'separating_vocals')).toBe(true);
    expect(isHeavyRoformerStage('max_roformer_ensemble', 'separating_instruments')).toBe(true);
    expect(isHeavyRoformerStage('ensemble', 'separating_instruments')).toBe(false);
  });

  it('formats concise pipeline badges and resolves mode label translation keys', () => {
    expect(formatSeparationPipelineBadge('ultra_roformer_6s')).toBe('BS-RoFormer 6s (SW)');
    expect(formatSeparationPipelineBadge('max_roformer_ensemble')).toBe(
      'BS-RoFormer Vocals + SW 6s',
    );
    expect(getSeparationModeLabelKey('ultra_roformer_6s')).toBe('songs.modeRoformerSixStem');
    expect(getSeparationModeLabelKey('max_roformer_ensemble')).toBe('songs.modeMaxRoformer');
    expect(getSeparationModelSubtitle('fast_6stem')).toBe('HT-Demucs');
    expect(getSeparationModelSubtitle('ensemble')).toBe('MDX-Net + HT-Demucs');
    expect(getSeparationModelSubtitle('ultra_roformer_6s')).toBe('BS-RoFormer SW');
    expect(getSeparationModelSubtitle('max_roformer_ensemble')).toBe('BS-RoFormer Vocals + SW');
    expect(getSeparationModelSubtitle('ultra_roformer')).toBe('BS-RoFormer + HT-Demucs');
    expect(ULTRA_VOCAL_CLEANUP_MODEL_SUBTITLE).toBe('BS-RoFormer');
  });

  it('normalizes persisted modes against 6-stem BS-RoFormer platform support', () => {
    expect(resolveEffectiveSeparationMode('ultra_roformer', true)).toBe('ultra_roformer_6s');
    expect(resolveEffectiveSeparationMode('max_roformer_ensemble', true)).toBe(
      'max_roformer_ensemble',
    );
    expect(resolveEffectiveSeparationMode('ultra_roformer_6s', false)).toBe('ultra_roformer');
    expect(resolveEffectiveSeparationMode('max_roformer_ensemble', false)).toBe('ultra_roformer');
    expect(resolveEffectiveSeparationMode('ensemble', false)).toBe('ensemble');
  });

  it('preserves new 6-stem BS-RoFormer modes in persisted track studio prefs', () => {
    expect(
      normalizeTrackStudioPreferences({ defaultSeparationMode: 'ultra_roformer_6s' })
        .defaultSeparationMode,
    ).toBe('ultra_roformer_6s');
    expect(
      normalizeTrackStudioPreferences({ defaultSeparationMode: 'max_roformer_ensemble' })
        .defaultSeparationMode,
    ).toBe('max_roformer_ensemble');
  });
});
