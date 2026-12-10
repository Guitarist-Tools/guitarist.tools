import { getChordQuality, type ChordShape, type ChordSpec } from './chordVoicings';
import { CHORD_TONE_CHIPS } from './scaleCatalog';
import type { GuitarTuningConfig } from './tuning';
import { getVoicingGroup } from './vSystem';

type VoicingFamily =
  | { kind: 'shell'; extensions: string[] }
  | { kind: 'drop2' | 'drop3' };

export function identifyVoicingFamilies(
  chord: ChordSpec, tuning: GuitarTuningConfig, frets: ChordShape['frets'],
): VoicingFamily[] {
  if (chord.lower || frets.length !== tuning.stringCount) return [];
  const pitches = frets.flatMap((fret, i) => fret === null ? [] : [tuning.midiNotes[i]! + fret])
    .sort((a, b) => a - b);
  const degrees = pitches.map((midi) => ((midi - chord.rootPc) % 12 + 12) % 12);
  const { intervals } = getChordQuality(chord.quality);
  if (new Set(degrees).size !== pitches.length
    || degrees.some((degree) => !intervals.some((interval) => interval % 12 === degree))) return [];
  const families: VoicingFamily[] = [];

  // In a shell with added tensions, the root, third and seventh sit under the melody notes.
  const guides = degrees.slice(1, 3);
  const third = intervals.find((n) => n === 3 || n === 4);
  const seventh = intervals.find((n) => n === 10 || n === 11);
  if (degrees[0] === 0 && third !== undefined && seventh !== undefined
    && guides.includes(third) && guides.includes(seventh)) {
    const added = degrees.slice(3);
    const extensions = CHORD_TONE_CHIPS.filter((tone) => tone.group === 'extension'
      && added.includes(tone.semitone) && intervals.includes(12 + tone.semitone));
    if (extensions.length === added.length) {
      families.push({ kind: 'shell', extensions: extensions.map((tone) => tone.label) });
    }
  }

  const group = getVoicingGroup(pitches);
  if (group === 2) families.push({ kind: 'drop2' });
  if (group === 4) families.push({ kind: 'drop3' });
  return families;
}
