import { normalizeScaleExplorerPrefs, type ScaleExplorerPrefs } from './exercisePrefs';
import { buildHarmonicFromExplorerPrefs, buildMaskFromPrefs } from './fretboardExplorerHelpers';
import type { PracticeActivityMetrics } from './practiceActivity';
import { resolveHarmonicCollection } from './scaleCatalog';
import type { ScaleHeatmapSnapshot } from './scaleHeatmap';

export interface AdvancedHeatmapSettings extends ScaleExplorerPrefs {
  readonly positionMask: Exclude<ScaleExplorerPrefs['positionMask'], 'caged' | 'bass-cell'>;
}

export function normalizeAdvancedHeatmapSettings(raw: unknown): AdvancedHeatmapSettings {
  const prefs = normalizeScaleExplorerPrefs(raw);
  const { positionMask } = prefs;
  return {
    ...prefs,
    positionMask: positionMask === 'caged' || positionMask === 'bass-cell' ? 'full-neck' : positionMask,
  };
}

export const DEFAULT_ADVANCED_HEATMAP = normalizeAdvancedHeatmapSettings(undefined);

/** Resolve saved positions against the current instrument, including a shorter neck on another device. */
export function resolveAdvancedHeatmap(
  settings: AdvancedHeatmapSettings,
  stringCount: number,
  numFrets: number,
) {
  const collection = resolveHarmonicCollection(
    buildHarmonicFromExplorerPrefs(settings),
    settings.accidentalStyle,
  );
  const positionCount = settings.positionMask === 'horizontal'
    ? stringCount - 1
    : collection.pitchClasses.length;
  const positionIndex = settings.positionIndex % positionCount;
  const mask = buildMaskFromPrefs(
    settings.positionMask,
    positionIndex,
    Math.min(numFrets - 3, settings.fretMin),
    Math.min(numFrets, settings.fretMax),
    stringCount,
  );
  const itemId = `exercise:scale-heatmap:advanced:${collection.rootPc}:${collection.intervals.join('.')}`;
  return { collection, mask, positionCount, positionIndex, itemId };
}

/** Note count and distinct degrees are independent. Free play has no hit/miss score. */
export function advancedHeatmapMetrics(snapshot: ScaleHeatmapSnapshot): PracticeActivityMetrics {
  return {
    attempts: snapshot.totalPlayed,
    coverageCompleted: snapshot.scaleDegreesHit,
    coverageTotal: snapshot.scaleDegreesTotal,
  };
}
