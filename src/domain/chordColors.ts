import {
  CHORD_QUALITIES,
  canOmitRoot,
  getChordQuality,
  layerTones,
  type ChordQualityId,
  type ChordSpec,
} from './chordCatalog';

// A dominant 11 may omit its third and a 13 may omit its ninth.
// Only add colors that preserve the source chord's defining degrees.
const EXTENSIONS: Partial<Record<ChordQualityId, readonly ChordQualityId[]>> = {
  major: ['add9'],
  minor: ['madd9'],
  '6': ['69', '69#11'],
  m6: ['m69'],
  '7': ['9', '13', '13#11'],
  '7b9': ['7b9#11', '7b9b13', '13b9', '13b9#11'],
  '7#9': ['7#9b13'],
  '7#11': ['13#11'],
  maj7: ['maj9', 'maj13', 'maj7#11', 'maj9#11'],
  m7: ['m9', 'm11', 'm13'],
  m7b5: ['m11b5'],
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

const DEFINING_THIRD_SUS_PCS = new Set([2, 3, 4, 5]);
const DEFINING_SEVENTH_SIXTH_PCS = new Set([9, 10, 11]);

function compatibleMelodyQuality(sourceId: ChordQualityId, candidateId: ChordQualityId): boolean {
  if (candidateId === sourceId) return true;
  const source = getChordQuality(sourceId);
  const candidate = getChordQuality(candidateId);
  if (candidate.group === 'Shells' || candidate.intervals.length < 3 || source.intervals.length < 3) {
    return false;
  }
  const sourceReqPcs = new Set(source.required.map((n) => n % 12));
  const candidateReqPcs = new Set(candidate.required.map((n) => n % 12));
  const candidateAllPcs = new Set(candidate.intervals.map((n) => n % 12));

  // Preserve defining 3rd/sus degrees and do not flip major/minor/sus identity.
  for (const pc of DEFINING_THIRD_SUS_PCS) {
    if (sourceReqPcs.has(pc) && !candidateReqPcs.has(pc)) return false;
  }
  if ((sourceReqPcs.has(3) && candidateReqPcs.has(4))
    || (sourceReqPcs.has(4) && candidateReqPcs.has(3))) {
    return false;
  }
  // Preserve defining 7th/6th degrees so e.g. maj7 stays maj7-family and 7 stays dominant.
  for (const pc of DEFINING_SEVENTH_SIXTH_PCS) {
    if (sourceReqPcs.has(pc) && !candidateReqPcs.has(pc)) return false;
  }
  if ((sourceReqPcs.has(10) && candidateReqPcs.has(11))
    || (sourceReqPcs.has(11) && candidateReqPcs.has(10))) {
    return false;
  }
  // Preserve diminished / half-diminished flat 5th identity.
  if ((sourceId === 'm7b5' || sourceId === 'dim' || sourceId === 'dim7' || sourceId === 'dimMaj7')
    && !candidateReqPcs.has(6)) {
    return false;
  }
  // Ensure every non-5th required degree of the source remains allowed in the candidate.
  for (const pc of sourceReqPcs) {
    if (pc !== 7 && !candidateAllPcs.has(pc)) return false;
  }
  return true;
}

function expandQualityVariants(
  spec: ChordSpec,
  quality: ChordQualityId,
  root: 'include' | 'optional' | 'rootless',
): ChordSpec[] {
  const bass = getChordQuality(spec.quality).intervals[spec.inversion]!;
  const targetIntervals = getChordQuality(quality).intervals;
  const matchedInversion = targetIntervals.indexOf(bass);
  const inversion = matchedInversion >= 0 ? matchedInversion : 0;
  const chord: ChordSpec = quality === spec.quality && inversion === spec.inversion
    ? spec
    : { ...spec, quality, inversion };
  const variants: ChordSpec[] = [];
  if (root !== 'rootless') variants.push(chord.rootless ? { ...chord, rootless: undefined } : chord);
  if (root === 'include') return variants;
  if (chord.inversion > 0) {
    variants.push(setRootless(chord, true));
  } else {
    for (let member = 1; member < targetIntervals.length; member++) {
      variants.push({ ...chord, rootless: true, inversion: member });
    }
  }
  return variants;
}

/** Expand chord color variants compatible with a pinned melody pitch. */
export function colorVariantsForMelody(
  spec: ChordSpec,
  topMidi: number,
  root: 'include' | 'optional' | 'rootless',
  extensions: boolean,
): ChordSpec[] {
  if (!canOmitRoot(spec)) return [spec];
  const targetPc = ((topMidi % 12) + 12) % 12;
  const allowsTarget = (candidate: ChordSpec) => Boolean(layerTones(candidate).allowed & (1 << targetPc));

  const primary = colorVariants(spec, root, extensions).filter(allowsTarget);
  if (primary.length > 0) return primary;

  const targetBit = 1 << ((topMidi - spec.rootPc + 12) % 12);
  const preferredOrder = new Map<ChordQualityId, number>(
    [spec.quality, ...(EXTENSIONS[spec.quality] ?? [])].map((id, i) => [id, i]),
  );
  const compatibleQualities = CHORD_QUALITIES
    .filter((q) => {
      if (!compatibleMelodyQuality(spec.quality, q.id)) return false;
      const intervalMask = q.intervals.reduce((bits, n) => bits | (1 << (n % 12)), 0);
      return Boolean(intervalMask & targetBit);
    })
    .sort((a, b) => {
      const rankA = preferredOrder.get(a.id) ?? 100;
      const rankB = preferredOrder.get(b.id) ?? 100;
      return rankA - rankB || a.intervals.length - b.intervals.length;
    });

  const widened: ChordSpec[] = [];
  const seen = new Set<string>();
  for (const q of compatibleQualities) {
    for (const candidate of expandQualityVariants(spec, q.id, root)) {
      if (!allowsTarget(candidate)) continue;
      const key = `${candidate.quality}:${candidate.rootless ? 1 : 0}:${candidate.inversion}`;
      if (seen.has(key)) continue;
      seen.add(key);
      widened.push(candidate);
    }
  }
  return widened;
}
