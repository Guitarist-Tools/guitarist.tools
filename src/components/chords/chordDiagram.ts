import { computeFretWindow, formatChordNote, type ChordShape, type ChordSpec } from '../../domain/chordVoicings';
import type { AccidentalStyle } from '../../domain/exercisePrefs';
import { formatPitchClassName } from '../../domain/scaleCatalog';
import { getTuningStringsLowToHigh, type GuitarTuningConfig } from '../../domain/tuning';

interface DiagramOptions {
  readonly leftHanded: boolean;
  readonly chord?: ChordSpec;
  readonly accidentalStyle?: AccidentalStyle;
}

/** String columns shared by the full chord chart and its thumbnails. */
export function chordDiagram(
  frets: ChordShape['frets'],
  tuning: GuitarTuningConfig,
  { leftHanded, chord, accidentalStyle = 'auto' }: DiagramOptions,
) {
  const bass = frets.reduce<number>((lowest, fret, i) =>
    fret === null ? lowest : Math.min(lowest, tuning.midiNotes[i]! + fret), Infinity);
  const noteName = (pitch: number) =>
    formatChordNote(pitch % 12, accidentalStyle, pitch === bass && chord?.lower ? chord.lower : chord);
  const strings = getTuningStringsLowToHigh(tuning).map(({ stringIndex, midi }) => {
    const fret = frets[stringIndex] ?? null;
    const pitch = fret === null ? null : midi + fret;
    const openName = formatPitchClassName(midi % 12, accidentalStyle, noteName(midi).includes('♭'));
    return {
      stringIndex, label: openName + (Math.floor(midi / 12) - 1), fret,
      note: pitch === null ? null : noteName(pitch),
      isBass: pitch === bass,
    };
  });
  if (leftHanded) strings.reverse();
  return { ...computeFretWindow(frets), strings };
}
