import { CHORD_NOTE_NAMES, computeFretWindow, type ChordShape } from '../../domain/chordVoicings';
import { getTuningStringsLowToHigh, type GuitarTuningConfig } from '../../domain/tuning';

/** String columns shared by the full chord chart and its thumbnails. */
export function chordDiagram(frets: ChordShape['frets'], tuning: GuitarTuningConfig, leftHanded: boolean) {
  const bass = frets.reduce<number>((lowest, fret, i) =>
    fret === null ? lowest : Math.min(lowest, tuning.midiNotes[i]! + fret), Infinity);
  const strings = getTuningStringsLowToHigh(tuning).map(({ stringIndex, midi, label }) => {
    const fret = frets[stringIndex] ?? null;
    const pitch = fret === null ? null : midi + fret;
    return {
      stringIndex, label, fret,
      note: pitch === null ? null : CHORD_NOTE_NAMES[pitch % 12],
      isBass: pitch === bass,
    };
  });
  if (leftHanded) strings.reverse();
  return { ...computeFretWindow(frets), strings };
}
