import type { BendCurveShapeId } from '../../domain/bendCurve';
import type { TranslationKey } from '../../i18n/locales/en';

export const CURVE_SHAPE_LABEL_KEYS: Readonly<Record<BendCurveShapeId, TranslationKey>> = {
  'bend-hold': 'bend.curve.hold',
  'bend-release': 'bend.curve.bendRel',
  'pre-bend-release': 'bend.curve.preBend',
  vibrato: 'bend.curve.vibrato',
};
