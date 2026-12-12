import type { SongSectionOption } from '../tracks/songSectionMath';
import type { TranslationKey } from './locales/en';
import type { TranslateFn } from './useI18n';

const SECTION_LABELS = new Map<string, TranslationKey>([
  ['Intro', 'builder.part.intro'],
  ['Main Riff', 'builder.part.riff'],
  ['Verse', 'builder.part.verse'],
  ['Pre-Chorus', 'builder.part.preChorus'],
  ['Chorus', 'builder.part.chorus'],
  ['Bridge', 'builder.part.bridge'],
  ['Pre-Solo', 'builder.part.preSolo'],
  ['Solo', 'ui.solo'],
  ['Outro', 'builder.part.outro'],
]);

export function barRangeLabel(t: TranslateFn, from: number, to: number): string {
  return from === to ? t('callResp.barLabel', { n: from }) : t('ui.barRange', { from, to });
}

/** Preserve section names from the tab and canonical values used for playback. */
export function songSectionLabel(t: TranslateFn, option: SongSectionOption): string {
  if (option.source === 'estimated') {
    const key = SECTION_LABELS.get(option.value);
    return key ? t(key) : option.label;
  }
  const { startBarNumber: from, endBarNumber: to } = option;
  return from == null || to == null ? option.label : `${option.value} (${barRangeLabel(t, from, to)})`;
}
