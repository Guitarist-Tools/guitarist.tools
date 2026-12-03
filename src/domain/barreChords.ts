import { DEFAULT_GUITAR_TUNING_CONFIG, getStringOpenMidi } from './tuning';
import type { ChordVoicingSpec } from './openChords';

export type BarreChordId =
  | 'F'
  | 'G'
  | 'A'
  | 'Bb'
  | 'B'
  | 'C'
  | 'D'
  | 'Eb'
  | 'E'
  | 'F#'
  | 'Ab'
  | 'Am'
  | 'Bm'
  | 'Cm'
  | 'C#m'
  | 'Dm'
  | 'Em'
  | 'Fm'
  | 'F#m'
  | 'Gm';

export interface BarreChordDefinition extends ChordVoicingSpec {
  readonly id: BarreChordId;
  readonly shape: 'E-major' | 'E-minor' | 'A-major' | 'A-minor';
  readonly baseFret: number;
}

export interface BarreChordProgression {
  readonly id: string;
  /** 1-based popularity rank (1 = most popular barre chord progression on guitar). */
  readonly rank: number;
  readonly roman: string;
  readonly keyLabel: string;
  readonly feel: string;
  readonly chords: readonly BarreChordId[];
}

/**
 * Constructs an E-shape (6-string root) or A-shape (5-string root) movable barre chord at `barreFret`.
 * String indices follow standard app order: 0 = high e ... 5 = low E.
 */
function buildBarreChord(
  id: BarreChordId,
  name: string,
  rootPc: number,
  shape: BarreChordDefinition['shape'],
  barreFret: number,
): BarreChordDefinition {
  let frets: readonly (number | null)[];
  let fingers: readonly (number | null)[];
  let fromString: number;
  let toString: number;

  switch (shape) {
    case 'E-major':
      // [e, B, G, D, A, E] = [f, f, f+1, f+2, f+2, f]
      frets = [barreFret, barreFret, barreFret + 1, barreFret + 2, barreFret + 2, barreFret];
      fingers = [1, 1, 2, 4, 3, 1];
      fromString = 0;
      toString = 5;
      break;
    case 'E-minor':
      // [e, B, G, D, A, E] = [f, f, f, f+2, f+2, f]
      frets = [barreFret, barreFret, barreFret, barreFret + 2, barreFret + 2, barreFret];
      fingers = [1, 1, 1, 4, 3, 1];
      fromString = 0;
      toString = 5;
      break;
    case 'A-major':
      // [e, B, G, D, A, E] = [f, f+2, f+2, f+2, f, null]
      frets = [barreFret, barreFret + 2, barreFret + 2, barreFret + 2, barreFret, null];
      fingers = [1, 4, 3, 2, 1, null];
      fromString = 0;
      toString = 4;
      break;
    case 'A-minor':
      // [e, B, G, D, A, E] = [f, f+1, f+2, f+2, f, null]
      frets = [barreFret, barreFret + 1, barreFret + 2, barreFret + 2, barreFret, null];
      fingers = [1, 2, 4, 3, 1, null];
      fromString = 0;
      toString = 4;
      break;
  }

  const pcs = new Set<number>();
  frets.forEach((fret, stringIndex) => {
    if (fret === null) return;
    const midi = getStringOpenMidi(stringIndex, DEFAULT_GUITAR_TUNING_CONFIG) + fret;
    pcs.add(((midi % 12) + 12) % 12);
  });

  return {
    id,
    name,
    rootPc,
    shape,
    baseFret: barreFret,
    frets,
    fingers,
    pitchClasses: Array.from(pcs).sort((a, b) => a - b),
    barre: { fret: barreFret, fromString, toString },
  };
}

/**
 * Movable E-shape and A-shape barre chord voicings covering frets 1–9.
 */
export const BARRE_CHORDS: Readonly<Record<BarreChordId, BarreChordDefinition>> = {
  F: buildBarreChord('F', 'F', 5, 'E-major', 1),
  'F#': buildBarreChord('F#', 'F#', 6, 'E-major', 2),
  G: buildBarreChord('G', 'G', 7, 'E-major', 3),
  Ab: buildBarreChord('Ab', 'A♭', 8, 'E-major', 4),
  A: buildBarreChord('A', 'A', 9, 'E-major', 5),
  Bb: buildBarreChord('Bb', 'B♭', 10, 'A-major', 1),
  B: buildBarreChord('B', 'B', 11, 'A-major', 2),
  C: buildBarreChord('C', 'C', 0, 'A-major', 3),
  D: buildBarreChord('D', 'D', 2, 'A-major', 5),
  Eb: buildBarreChord('Eb', 'E♭', 3, 'A-major', 6),
  E: buildBarreChord('E', 'E', 4, 'A-major', 7),
  Fm: buildBarreChord('Fm', 'Fm', 5, 'E-minor', 1),
  'F#m': buildBarreChord('F#m', 'F#m', 6, 'E-minor', 2),
  Gm: buildBarreChord('Gm', 'Gm', 7, 'E-minor', 3),
  Am: buildBarreChord('Am', 'Am', 9, 'E-minor', 5),
  Bm: buildBarreChord('Bm', 'Bm', 11, 'A-minor', 2),
  Cm: buildBarreChord('Cm', 'Cm', 0, 'A-minor', 3),
  'C#m': buildBarreChord('C#m', 'C#m', 1, 'A-minor', 4),
  Dm: buildBarreChord('Dm', 'Dm', 2, 'A-minor', 5),
  Em: buildBarreChord('Em', 'Em', 4, 'A-minor', 7),
};

/**
 * The 16 most common movable barre-chord progressions on guitar, ordered strictly by popularity.
 * Covers E-shape ↔ A-shape transitions across frets 1–8.
 */
export const BARRE_CHORD_PROGRESSIONS: readonly BarreChordProgression[] = [
  { id: 'barre-axis-f', rank: 1, roman: 'I – V – vi – IV', keyLabel: 'F', feel: 'Pop / Rock', chords: ['F', 'C', 'Dm', 'Bb'] },
  { id: 'barre-axis-g', rank: 2, roman: 'I – V – vi – IV', keyLabel: 'G', feel: 'Pop / Rock', chords: ['G', 'D', 'Em', 'C'] },
  { id: 'barre-axis-a', rank: 3, roman: 'I – V – vi – IV', keyLabel: 'A', feel: 'Indie / Rock', chords: ['A', 'E', 'F#m', 'D'] },
  { id: 'barre-axis-bb', rank: 4, roman: 'I – V – vi – IV', keyLabel: 'B♭', feel: 'Pop / Soul', chords: ['Bb', 'F', 'Gm', 'Eb'] },
  { id: 'barre-sensitive-bm', rank: 5, roman: 'vi – IV – I – V', keyLabel: 'Bm', feel: 'Modern Rock', chords: ['Bm', 'G', 'D', 'A'] },
  { id: 'barre-sensitive-f#m', rank: 6, roman: 'vi – IV – I – V', keyLabel: 'F#m', feel: 'Alt Rock', chords: ['F#m', 'D', 'A', 'E'] },
  { id: 'barre-three-f', rank: 7, roman: 'I – IV – V', keyLabel: 'F', feel: 'Classic Rock', chords: ['F', 'Bb', 'C'] },
  { id: 'barre-three-g', rank: 8, roman: 'I – IV – V', keyLabel: 'G', feel: 'Rock / Punk', chords: ['G', 'C', 'D'] },
  { id: 'barre-three-bb', rank: 9, roman: 'I – IV – V', keyLabel: 'B♭', feel: 'Soul / Blues', chords: ['Bb', 'Eb', 'F'] },
  { id: 'barre-sensitive-dm', rank: 10, roman: 'vi – IV – I – V', keyLabel: 'Dm', feel: 'Pop / Rock', chords: ['Dm', 'Bb', 'F', 'C'] },
  { id: 'barre-sensitive-gm', rank: 11, roman: 'vi – IV – I – V', keyLabel: 'Gm', feel: 'Funk / Pop', chords: ['Gm', 'Eb', 'Bb', 'F'] },
  { id: 'barre-axis-e', rank: 12, roman: 'I – V – vi – IV', keyLabel: 'E', feel: 'Pop Rock', chords: ['E', 'B', 'C#m', 'A'] },
  { id: 'barre-minor-cm', rank: 13, roman: 'i – ♭VI – ♭III – ♭VII', keyLabel: 'Cm', feel: 'Pop / Cinema', chords: ['Cm', 'Ab', 'Eb', 'Bb'] },
  { id: 'barre-andalusian-am', rank: 14, roman: 'i – ♭VII – ♭VI – V', keyLabel: 'Am', feel: 'Rock / Latin', chords: ['Am', 'G', 'F', 'E'] },
  { id: 'barre-mixo-g', rank: 15, roman: 'I – ♭VII – IV', keyLabel: 'G', feel: 'Classic Rock', chords: ['G', 'F', 'C'] },
  { id: 'barre-three-b', rank: 16, roman: 'I – IV – V', keyLabel: 'B', feel: 'Rock / Punk', chords: ['B', 'E', 'F#'] },
];

export const DEFAULT_BARRE_CHORD_PROGRESSION_ID = BARRE_CHORD_PROGRESSIONS[0]!.id;

export function getBarreChordProgression(id: string): BarreChordProgression {
  return BARRE_CHORD_PROGRESSIONS.find((p) => p.id === id) ?? BARRE_CHORD_PROGRESSIONS[0]!;
}
