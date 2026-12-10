// James Hober's chord-tone gap method for Ted Greene's V-System.
// https://www.tedgreene.com/images/lessons/v_system/10_Method_2-The_Chord_Tone_Gap_Method.pdf
const GROUP_BY_GAPS: Readonly<Record<string, number>> = {
  '0,0,0': 1,
  '1,0,1': 2,
  '0,1,2': 3,
  '2,1,0': 4,
  '1,2,1': 5,
  '4,0,0': 6,
  '5,0,1': 7,
  '2,2,2': 8,
  '1,0,5': 9,
  '1,4,1': 10,
  '2,1,4': 11,
  '4,1,2': 12,
  '0,4,0': 13,
  '0,0,4': 14,
};

/** Recognizes Greene's fourteen spacings from the sounding MIDI pitches in any order. */
export function getVoicingGroup(pitches: readonly number[]): number | null {
  if (pitches.length !== 4 || !pitches.every((note) => Number.isInteger(note) && note >= 0 && note <= 127)) {
    return null;
  }
  const classes = [...new Set(pitches.map((note) => note % 12))].sort((a, b) => a - b);
  if (classes.length !== 4) return null;

  // Number each tone in the repeating four-note arpeggio. The indices strictly between
  // adjacent sounding voices count the missing chord tones, even across octave boundaries.
  const indices = pitches.map((note) => Math.floor(note / 12) * 4 + classes.indexOf(note % 12))
    .sort((a, b) => a - b);
  const gaps = indices.slice(1).map((index, i) => index - indices[i]! - 1);
  return GROUP_BY_GAPS[gaps.join(',')] ?? null;
}
