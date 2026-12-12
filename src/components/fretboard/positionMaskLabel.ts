import type { PositionMaskKind, PracticeProfileId } from '../../domain/modes/types';
import type { TranslationKey } from '../../i18n/locales/en';
import type { TranslateFn } from '../../i18n/useI18n';

const MASK_LABEL_KEYS: Readonly<Record<PositionMaskKind, TranslationKey>> = {
  'full-neck': 'explorer.mask.fullNeck',
  caged: 'tools.cagedFretboard',
  '3nps': 'explorer.mask.3nps',
  berklee: 'explorer.mask.berklee',
  horizontal: 'explorer.mask.horizontal',
  'bass-cell': 'explorer.mask.bassCell',
  'fret-range': 'explorer.mask.fretRange',
};

export function positionMaskLabel(kind: PositionMaskKind, profile: PracticeProfileId, t: TranslateFn): string {
  return kind === 'berklee' && profile === 'advanced'
    ? t('tools.fretsCount', { count: 4 })
    : t(MASK_LABEL_KEYS[kind]);
}
