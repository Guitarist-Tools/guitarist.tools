import type { GuitarMixMode, StemMetadata } from './types';

// After a deletion, even one remaining part would double up with the full guitar.
export function hasGuitarMixModes(stems: readonly StemMetadata[]): boolean {
  return stems.some((stem) => stem.id === 'guitar') && stems.some((stem) => stem.is_sub_stem);
}

export function isStemActiveForGuitarMode(
  stem: StemMetadata,
  hasSplitGuitar: boolean,
  guitarMode: GuitarMixMode,
): boolean {
  if (!hasSplitGuitar) return true;
  if (guitarMode === 'split') return stem.id !== 'guitar';
  return !stem.is_sub_stem;
}
