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

export interface PrioritizedStems {
  readonly priorityStems: readonly StemMetadata[];
  readonly deferredStems: readonly StemMetadata[];
}

/**
 * Splits stems into those immediately needed for playback/auditioning versus
 * inactive guitar-mode stems that can hydrate in the background after Play unlocks.
 */
export function partitionStemsByPriority(
  stems: readonly StemMetadata[],
  hasSplitGuitar: boolean,
  guitarMode: GuitarMixMode,
  auditionStem?: string,
): PrioritizedStems {
  if (!hasSplitGuitar) {
    return { priorityStems: [...stems], deferredStems: [] };
  }
  const priorityStems: StemMetadata[] = [];
  const deferredStems: StemMetadata[] = [];
  for (const stem of stems) {
    const isNeededNow =
      (auditionStem !== undefined && stem.id === auditionStem) ||
      isStemActiveForGuitarMode(stem, hasSplitGuitar, guitarMode);
    if (isNeededNow) {
      priorityStems.push(stem);
    } else {
      deferredStems.push(stem);
    }
  }
  return { priorityStems, deferredStems };
}
