import { DEFAULT_GUITAR_TUNING_CONFIG, getStringOpenMidi } from './tuning';

export type OpenChordId =
  | 'G'
  | 'C'
  | 'D'
  | 'Em'
  | 'Am'
  | 'E'
  | 'A'
  | 'Dm'
  | 'F'
  | 'Fmaj7'
  | 'B7'
  | 'E7'
  | 'A7'
  | 'D7'
  | 'G7'
  | 'C7'
  | 'Cadd9';

export interface ChordVoicingSpec {
  readonly id: string;
  readonly name: string;
  readonly rootPc: number;
  /**
   * Standard 6-string fret positions ordered high-e (index 0) to low-E (index 5).
   * `null` = muted string (`X`), `0` = open string (`O`), `1..15` = fretted note.
   */
  readonly frets: readonly (number | null)[];
  /** Optional left-hand finger numbers ordered high-e (0) to low-E (5). */
  readonly fingers: readonly (number | null)[];
  /** Unique pitch classes (0..11) belonging to this chord. */
  readonly pitchClasses: readonly number[];
  /** Optional barre metadata for movable barre shapes (e.g. index finger barring fret N). */
  readonly barre?: {
    readonly fret: number;
    readonly fromString: number; // highest pitched string index (0 = high e)
    readonly toString: number;   // lowest pitched string index (4 = A or 5 = low E)
  };
}

export interface OpenChordDefinition extends ChordVoicingSpec {
  readonly id: OpenChordId;
}

export interface OpenChordProgression {
  readonly id: string;
  /** 1-based popularity rank (1 = most popular open chord progression on guitar). */
  readonly rank: number;
  readonly roman: string;
  readonly keyLabel: string;
  readonly feel: string;
  readonly chords: readonly OpenChordId[];
}

function buildOpenChord(
  id: OpenChordId,
  name: string,
  rootPc: number,
  frets: readonly (number | null)[],
  fingers: readonly (number | null)[],
): OpenChordDefinition {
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
    frets,
    fingers,
    pitchClasses: Array.from(pcs).sort((a, b) => a - b),
  };
}

/**
 * Standard open-position guitar chord voicings (frets 0–4).
 * String index order: 0 = high e, 1 = B, 2 = G, 3 = D, 4 = A, 5 = low E.
 */
export const OPEN_CHORDS: Readonly<Record<OpenChordId, OpenChordDefinition>> = {
  G: buildOpenChord('G', 'G', 7, [3, 0, 0, 0, 2, 3], [3, null, null, null, 1, 2]),
  C: buildOpenChord('C', 'C', 0, [0, 1, 0, 2, 3, null], [null, 1, null, 2, 3, null]),
  D: buildOpenChord('D', 'D', 2, [2, 3, 2, 0, null, null], [2, 3, 1, null, null, null]),
  Em: buildOpenChord('Em', 'Em', 4, [0, 0, 0, 2, 2, 0], [null, null, null, 3, 2, null]),
  Am: buildOpenChord('Am', 'Am', 9, [0, 1, 2, 2, 0, null], [null, 1, 3, 2, null, null]),
  E: buildOpenChord('E', 'E', 4, [0, 0, 1, 2, 2, 0], [null, null, 1, 3, 2, null]),
  A: buildOpenChord('A', 'A', 9, [0, 2, 2, 2, 0, null], [null, 3, 2, 1, null, null]),
  Dm: buildOpenChord('Dm', 'Dm', 2, [1, 3, 2, 0, null, null], [1, 3, 2, null, null, null]),
  F: buildOpenChord('F', 'F', 5, [1, 1, 2, 3, null, null], [1, 1, 2, 3, null, null]),
  Fmaj7: buildOpenChord('Fmaj7', 'Fmaj7', 5, [0, 1, 2, 3, null, null], [null, 1, 2, 3, null, null]),
  B7: buildOpenChord('B7', 'B7', 11, [2, 0, 2, 1, 2, null], [4, null, 3, 1, 2, null]),
  E7: buildOpenChord('E7', 'E7', 4, [0, 0, 1, 0, 2, 0], [null, null, 1, null, 2, null]),
  A7: buildOpenChord('A7', 'A7', 9, [0, 2, 0, 2, 0, null], [null, 3, null, 2, null, null]),
  D7: buildOpenChord('D7', 'D7', 2, [2, 1, 2, 0, null, null], [3, 1, 2, null, null, null]),
  G7: buildOpenChord('G7', 'G7', 7, [1, 0, 0, 0, 2, 3], [1, null, null, null, 2, 3]),
  C7: buildOpenChord('C7', 'C7', 0, [0, 1, 3, 2, 3, null], [null, 1, 4, 2, 3, null]),
  Cadd9: buildOpenChord('Cadd9', 'Cadd9', 0, [3, 3, 0, 2, 3, null], [4, 3, null, 1, 2, null]),
};

/**
 * The 16 most common open-chord guitar progressions capturing ~95% of popular acoustic,
 * rock, pop, folk, country, and blues repertoire — ordered strictly by popularity.
 */
export const OPEN_CHORD_PROGRESSIONS: readonly OpenChordProgression[] = [
  { id: 'axis-g', rank: 1, roman: 'I – V – vi – IV', keyLabel: 'G', feel: 'Pop / Rock', chords: ['G', 'D', 'Em', 'C'] },
  { id: 'axis-c', rank: 2, roman: 'I – V – vi – IV', keyLabel: 'C', feel: 'Pop / Folk', chords: ['C', 'G', 'Am', 'F'] },
  { id: 'three-chord-g', rank: 3, roman: 'I – IV – V', keyLabel: 'G', feel: 'Folk / Country', chords: ['G', 'C', 'D'] },
  { id: 'three-chord-c', rank: 4, roman: 'I – IV – V', keyLabel: 'C', feel: 'Pop / Folk', chords: ['C', 'F', 'G'] },
  { id: 'three-chord-a', rank: 5, roman: 'I – IV – V', keyLabel: 'A', feel: 'Rock / Blues', chords: ['A', 'D', 'E'] },
  { id: 'three-chord-d', rank: 6, roman: 'I – IV – V', keyLabel: 'D', feel: 'Acoustic Rock', chords: ['D', 'G', 'A'] },
  { id: 'sensitive-g', rank: 7, roman: 'vi – IV – I – V', keyLabel: 'Em', feel: 'Anthem / Rock', chords: ['Em', 'C', 'G', 'D'] },
  { id: 'sensitive-c', rank: 8, roman: 'vi – IV – I – V', keyLabel: 'Am', feel: 'Modern Pop', chords: ['Am', 'F', 'C', 'G'] },
  { id: 'fifties-g', rank: 9, roman: 'I – vi – IV – V', keyLabel: 'G', feel: '50s Classic', chords: ['G', 'Em', 'C', 'D'] },
  { id: 'fifties-c', rank: 10, roman: 'I – vi – IV – V', keyLabel: 'C', feel: '50s Classic', chords: ['C', 'Am', 'F', 'G'] },
  { id: 'mixolydian-d', rank: 11, roman: 'I – ♭VII – IV', keyLabel: 'D', feel: 'Classic Rock', chords: ['D', 'C', 'G'] },
  { id: 'mixolydian-a', rank: 12, roman: 'I – ♭VII – IV', keyLabel: 'A', feel: 'Classic Rock', chords: ['A', 'G', 'D'] },
  { id: 'blues-e', rank: 13, roman: 'I – IV – V7', keyLabel: 'E', feel: 'Open Blues', chords: ['E', 'A', 'B7', 'E'] },
  { id: 'acoustic-em', rank: 14, roman: 'i – ♭III – ♭VII – IV', keyLabel: 'Em', feel: '90s Acoustic', chords: ['Em', 'G', 'D', 'A'] },
  { id: 'andalusian-am', rank: 15, roman: 'i – ♭VII – ♭VI – V', keyLabel: 'Am', feel: 'Minor Turnaround', chords: ['Am', 'G', 'F', 'E'] },
  { id: 'ii-v-i-c', rank: 16, roman: 'ii – V – I', keyLabel: 'C', feel: 'Jazz / Singer', chords: ['Dm', 'G', 'C'] },
];

export const DEFAULT_OPEN_CHORD_PROGRESSION_ID = OPEN_CHORD_PROGRESSIONS[0]!.id;

export function getOpenChordProgression(id: string): OpenChordProgression {
  return OPEN_CHORD_PROGRESSIONS.find((p) => p.id === id) ?? OPEN_CHORD_PROGRESSIONS[0]!;
}
