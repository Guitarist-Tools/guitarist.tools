import { canOmitRoot, getChordQuality, type ChordQualityId, type ChordSpec } from './chordCatalog';

// A dominant 11 may omit its third and a 13 may omit its ninth.
// Only add colors that preserve the source chord's defining degrees.
const EXTENSIONS: Partial<Record<ChordQualityId, readonly ChordQualityId[]>> = {
  major: ['add9'],
  '6': ['69'],
  '7': ['9', '13'],
  maj7: ['maj9', 'maj13'],
  m7: ['m9', 'm11', 'm13'],
  mMaj7: ['mMaj9'],
  '7sus4': ['9sus4', '13sus4'],
  'maj7#11': ['maj9#11'],
};

/** The first non-root member is the default low note for an omitted root. */
export function setRootless(spec: ChordSpec, rootless: boolean): ChordSpec {
  if (!canOmitRoot(spec) || !!spec.rootless === rootless) return spec;
  return rootless ? { ...spec, rootless: true, inversion: spec.inversion || 1 }
    : { ...spec, rootless: undefined, inversion: 0 };
}

/** Expand optional colors before the sequence solver explores inversions. */
export function colorVariants(
  spec: ChordSpec,
  root: 'include' | 'optional' | 'rootless',
  extensions: boolean,
): ChordSpec[] {
  if (!canOmitRoot(spec)) return [spec];
  const qualities = extensions ? [spec.quality, ...(EXTENSIONS[spec.quality] ?? [])] : [spec.quality];
  const variants: ChordSpec[] = [];
  const bass = getChordQuality(spec.quality).intervals[spec.inversion]!;
  for (const quality of qualities) {
    // Adding a ninth before a sharp eleventh changes the latter's inversion index.
    const inversion = getChordQuality(quality).intervals.indexOf(bass);
    if (inversion < 0) continue;
    const chord = quality === spec.quality ? spec : { ...spec, quality, inversion };
    if (root !== 'rootless') variants.push(chord.rootless ? { ...chord, rootless: undefined } : chord);
    if (root === 'include') continue;
    if (chord.inversion > 0) {
      variants.push(setRootless(chord, true));
    } else {
      // Omitting a root-position bass frees the lowest guitar voice.
      for (let member = 1; member < getChordQuality(quality).intervals.length; member++) {
        variants.push({ ...chord, rootless: true, inversion: member });
      }
    }
  }
  return variants;
}
