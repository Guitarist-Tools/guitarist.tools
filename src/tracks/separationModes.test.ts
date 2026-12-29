import { describe, expect, it } from 'vitest';
import {
  formatSeparationPipelineBadge,
  getSeparationModeLabelKey,
  getSeparationModelSubtitle,
  isHeavyRoformerStage,
  isSeparationMode,
  isSinglePassSeparationMode,
  isStudioSeparationSelection,
  resolveEffectiveSeparationMode,
  resolveStudioSeparationMode,
  usesDemucsInstruments,
} from './separationModes';
import { normalizeTrackStudioPreferences } from '../domain/trackStudioPrefs';

describe('separationModes', () => {
  it('validates all supported separation modes and rejects unknown values', () => {
    expect(isSeparationMode('fast_6stem')).toBe(true);
    expect(isSeparationMode('stem_fission')).toBe(true);
    expect(isSeparationMode('ensemble')).toBe(true);
    expect(isSeparationMode('ultra_roformer')).toBe(true);
    expect(isSeparationMode('ultra_roformer_6s')).toBe(true);
    expect(isSeparationMode('max_roformer_ensemble')).toBe(true);
    expect(isSeparationMode('unknown_mode')).toBe(false);
    expect(isSeparationMode(null)).toBe(false);
  });

  it('distinguishes legacy HT-Demucs instrument modes from Stem Fission and BS-RoFormer 6s', () => {
    expect(usesDemucsInstruments('fast_6stem')).toBe(true);
    expect(usesDemucsInstruments('ensemble')).toBe(true);
    expect(usesDemucsInstruments('ultra_roformer')).toBe(true);
    expect(usesDemucsInstruments('stem_fission')).toBe(false);
    expect(usesDemucsInstruments('ultra_roformer_6s')).toBe(false);
    expect(usesDemucsInstruments('max_roformer_ensemble')).toBe(false);
  });

  it('identifies single-pass modes, Studio selections, and chunked GPU stages', () => {
    expect(isSinglePassSeparationMode('fast_6stem')).toBe(true);
    expect(isSinglePassSeparationMode('stem_fission')).toBe(false);
    expect(isSinglePassSeparationMode('ultra_roformer_6s')).toBe(true);
    expect(isSinglePassSeparationMode('max_roformer_ensemble')).toBe(false);

    expect(isStudioSeparationSelection('stem_fission')).toBe(true);
    expect(isStudioSeparationSelection('ultra_roformer_6s')).toBe(true);
    expect(isStudioSeparationSelection('fast_6stem')).toBe(false);

    expect(isHeavyRoformerStage('stem_fission', 'separating_vocals')).toBe(true);
    expect(isHeavyRoformerStage('stem_fission', 'separating_instruments')).toBe(false);
    expect(isHeavyRoformerStage('ultra_roformer_6s', 'separating_instruments')).toBe(true);
    expect(isHeavyRoformerStage('ultra_roformer_6s', 'encoding_stems')).toBe(false);
    expect(isHeavyRoformerStage('max_roformer_ensemble', 'separating_vocals')).toBe(true);
    expect(isHeavyRoformerStage('max_roformer_ensemble', 'separating_instruments')).toBe(true);
    expect(isHeavyRoformerStage('ensemble', 'separating_instruments')).toBe(false);
  });

  it('formats concise pipeline badges and resolves mode label translation keys', () => {
    expect(formatSeparationPipelineBadge('stem_fission')).toBe('Stem Fission + HT-Demucs 6s');
    expect(formatSeparationPipelineBadge('ultra_roformer_6s')).toBe('BS-RoFormer 6s (SW)');
    expect(formatSeparationPipelineBadge('max_roformer_ensemble')).toBe(
      'BS-RoFormer Vocals + SW 6s',
    );
    expect(getSeparationModeLabelKey('stem_fission')).toBe('songs.modeStemFission');
    expect(getSeparationModeLabelKey('ultra_roformer_6s')).toBe('songs.modeRoformerSixStem');
    expect(getSeparationModeLabelKey('max_roformer_ensemble')).toBe('songs.modeMaxRoformer');
    expect(getSeparationModelSubtitle('fast_6stem')).toBe('HT-Demucs');
    expect(getSeparationModelSubtitle('stem_fission')).toBe('Stem Fission + HT-Demucs');
    expect(getSeparationModelSubtitle('ensemble')).toBe('MDX-Net + HT-Demucs');
    expect(getSeparationModelSubtitle('ultra_roformer_6s')).toBe('BS-RoFormer SW');
    expect(getSeparationModelSubtitle('max_roformer_ensemble')).toBe('BS-RoFormer Vocals + SW');
    expect(getSeparationModelSubtitle('ultra_roformer')).toBe('BS-RoFormer + HT-Demucs');
  });

  it('normalizes persisted modes into Fast or the best hardware-supported Studio mode', () => {
    expect(resolveStudioSeparationMode(true, true)).toBe('stem_fission');
    expect(resolveStudioSeparationMode(false, true)).toBe('ultra_roformer_6s');
    expect(resolveStudioSeparationMode(false, false)).toBe('ensemble');

    expect(resolveEffectiveSeparationMode('fast_6stem', true, true)).toBe('fast_6stem');
    expect(resolveEffectiveSeparationMode('stem_fission', true, true)).toBe('stem_fission');
    expect(resolveEffectiveSeparationMode('ultra_roformer_6s', true, true)).toBe('stem_fission');
    expect(resolveEffectiveSeparationMode('ensemble', true, true)).toBe('stem_fission');
    expect(resolveEffectiveSeparationMode('stem_fission', true, false)).toBe('ultra_roformer_6s');
    expect(resolveEffectiveSeparationMode('stem_fission', false, false)).toBe('ensemble');
  });

  it('preserves stem_fission and legacy separation modes in persisted track studio prefs', () => {
    expect(
      normalizeTrackStudioPreferences({ defaultSeparationMode: 'stem_fission' })
        .defaultSeparationMode,
    ).toBe('stem_fission');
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
