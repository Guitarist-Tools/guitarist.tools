import { getChordQuality, type ChordSpec } from './chordCatalog';
import { parseChordSpec } from './chordSequence';

export interface GuideChord {
  readonly spec: ChordSpec;
  /** A suspended triad has neither guide tone. Leave its bar open. */
  readonly degree: 3 | 7 | null;
}

export interface GuideTonesSettings {
  readonly sequenceId: string | null;
  readonly name: string;
  /** Keep the harmonic material playable when the source sequence is edited or removed. */
  readonly chords: readonly GuideChord[];
  readonly transpose: number;
}

export const DEFAULT_GUIDE_TONES: GuideTonesSettings = {
  sequenceId: null,
  name: 'ii–V–I',
  chords: [
    { spec: { rootPc: 2, quality: 'm7', inversion: 0, spacing: 'any' }, degree: 3 },
    { spec: { rootPc: 7, quality: '7', inversion: 0, spacing: 'any' }, degree: 7 },
    { spec: { rootPc: 0, quality: 'maj7', inversion: 0, spacing: 'any' }, degree: 3 },
  ],
  transpose: 0,
};

export function guideInterval(spec: ChordSpec, degree: 3 | 7): number | undefined {
  // Use compound intervals as written. A sharp ninth is not a minor third, nor a sixth a seventh.
  const intervals = getChordQuality(spec.quality).intervals;
  if (degree === 3) return intervals.find((n) => n === 3 || n === 4);
  if (spec.quality === 'dim7') return 9;
  return intervals.find((n) => n === 10 || n === 11);
}

export function guideChord(spec: ChordSpec, preferred: 3 | 7): GuideChord {
  if (guideInterval(spec, preferred) !== undefined) return { spec, degree: preferred };
  const other = preferred === 3 ? 7 : 3;
  return { spec, degree: guideInterval(spec, other) !== undefined ? other : null };
}

export function normalizeGuideTonesSettings(raw: unknown): GuideTonesSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_GUIDE_TONES;
  const { sequenceId, name, chords, transpose } = raw as Partial<GuideTonesSettings>;
  if (!Array.isArray(chords)) return DEFAULT_GUIDE_TONES;
  const valid: GuideChord[] = [];
  for (const item of chords) {
    const spec = parseChordSpec(item?.spec);
    if (!spec) continue;
    valid.push(guideChord(spec, item.degree === 7 ? 7 : 3));
  }
  if (!valid.some((chord) => chord.degree)) return DEFAULT_GUIDE_TONES;
  return {
    sequenceId: typeof sequenceId === 'string' && sequenceId ? sequenceId : null,
    name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : DEFAULT_GUIDE_TONES.name,
    chords: valid,
    transpose: typeof transpose === 'number' && Number.isInteger(transpose)
      ? Math.min(11, Math.max(-11, transpose)) : 0,
  };
}
