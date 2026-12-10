import type { ScaleExplorerPrefs } from './exercisePrefs';
import type { NeckPositionMask } from './fretboardModel';
import type { PositionMaskKind } from './modes/types';
import type { HarmonicSelection } from './scaleCatalog';

/**
 * Maps persisted Advanced Scale Explorer preferences to a canonical `HarmonicSelection`.
 */
export function buildHarmonicFromExplorerPrefs(prefs: ScaleExplorerPrefs): HarmonicSelection {
  if (prefs.category === 'symmetric') {
    return {
      kind: 'symmetric',
      variant: prefs.symmetricVariant,
      collectionIndex: prefs.symmetricCollection,
      rootPc: prefs.symmetricRootPc,
    };
  }
  if (prefs.category === 'pentatonic') {
    const isMajMin = prefs.pentatonicVariant === 'major' || prefs.pentatonicVariant === 'minor';
    if (isMajMin) {
      return {
        kind: 'pentatonic',
        variant: prefs.pentatonicRelativeMinor ? 'minor' : 'major',
        rootPc: prefs.pentatonicRelativeMinor
          ? (prefs.parentRootPc + 9) % 12
          : prefs.parentRootPc,
      };
    }
    return {
      kind: 'pentatonic',
      variant: prefs.pentatonicVariant,
      rootPc: prefs.parentRootPc,
    };
  }
  if (prefs.category === 'bebop-blues') {
    return {
      kind: 'bebop-blues',
      variant: prefs.bebopVariant,
      rootPc: prefs.parentRootPc,
    };
  }
  return {
    kind: 'family-mode',
    parentRootPc: prefs.parentRootPc,
    family: prefs.family,
    modeDegree: prefs.modeDegree,
  };
}

/**
 * Maps position-mask prefs and tuning string count to a `NeckPositionMask`,
 * avoiding duplicate adjacent pairs on `horizontal` masks.
 */
export function buildMaskFromPrefs(
  kind: PositionMaskKind,
  positionIndex: number,
  fretMin: number,
  fretMax: number,
  stringCount: number,
): NeckPositionMask {
  if (kind === '3nps') return { kind: '3nps', positionIndex };
  if (kind === 'berklee') return { kind: 'berklee', positionIndex };
  if (kind === 'bass-cell') return { kind: 'bass-cell', positionIndex };
  if (kind === 'horizontal') {
    const pairCount = Math.max(1, stringCount - 1);
    const idx = Math.max(0, Math.min(pairCount - 1, positionIndex % pairCount));
    const pair = idx + 1 < stringCount ? [idx, idx + 1] : [idx];
    return { kind: 'horizontal', stringIndices: pair };
  }
  if (kind === 'fret-range') return { kind: 'fret-range', minFret: fretMin, maxFret: fretMax };
  return { kind: 'full-neck' };
}
