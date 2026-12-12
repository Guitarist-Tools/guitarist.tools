import { getChordQuality, type ChordSpec } from './chordCatalog';
import type { Fraction, HarmonyMaterial } from './studyTypes';
import type { GuitarTuningConfig } from './tuning';

// Write grips low to high, as on a chord chart. Each row pairs a guitar voicing
// with a separate four-string bass voicing, including upper-register shells.
type Grip = readonly (number | null)[];
type Change = readonly [root: number, quality: ChordSpec['quality'], guitar: Grip, bass: Grip];
const x = null;

// The top guitar line begins A♯–A–G–A♭–B♭ over a D pedal in the inner changes.
// Keep the repeated cadences in different inversions as the hand moves up and back.
const giantSteps: Change[][] = [
  [[11,'maj7',[7,6,4,x,x,6],[7,9,8,8]], [2,'7',[x,5,4,5,x,5],[10,x,10,11]]],
  [[7,'maj7',[x,5,4,4,x,3],[14,14,12,12]], [10,'7',[x,5,3,3,x,4],[13,13,12,13]]],
  [[3,'maj7',[x,6,5,7,x,6],[11,13,12,12]]],
  [[9,'m7',[x,7,5,5,x,5],[12,12,10,12]], [2,'7',[x,5,x,5,7,5],[14,15,12,14]]],

  [[7,'maj7',[7,9,x,7,8,x],[14,14,12,12]], [10,'7',[6,8,x,7,9,x],[13,13,12,13]]],
  [[3,'maj7',[6,6,x,7,8,x],[11,13,12,12]], [6,'7',[6,7,x,6,7,x],[9,9,8,9]]],
  [[11,'maj7',[7,x,8,8,7,x],[7,9,8,8]]],
  [[5,'m7',[8,8,x,8,9,x],[11,11,x,10]], [10,'7',[10,x,8,10,9,x],[10,13,x,13]]],

  [[3,'maj7',[10,x,8,8,8,x],[11,13,12,12]]],
  [[9,'m7',[12,x,10,12,10,x],[12,12,10,12]], [2,'7',[10,x,10,11,10,x],[10,12,10,11]]],
  [[7,'maj7',[x,10,12,11,12,x],[10,10,9,11]]],
  [[1,'m7',[x,11,11,9,12,x],[9,11,9,9]], [6,'7',[x,9,11,9,11,x],[9,9,8,9]]],

  [[11,'maj7',[x,9,9,8,11,x],[7,9,8,8]]],
  [[5,'m7',[x,8,x,8,9,8],[8,8,6,8]], [10,'7',[x,8,x,7,9,6],[10,11,8,10]]],
  [[3,'maj7',[x,6,x,7,8,6],[10,10,8,8]]],
  [[1,'m7',[x,4,6,x,5,7],[9,11,9,9]], [6,'7',[x,4,4,x,5,6],[9,9,8,9]]],
];

const comping: Change[][] = [
  [[0,'m7',[8,x,8,8,8,x],[8,x,8,8]]],
  [[5,'7',[x,8,7,8,x,8],[8,8,7,8]]],
  [[10,'maj7',[6,x,7,7,6,x],[6,x,7,7]]],
];

export function studyProgression(name: 'Giant Steps' | 'ii–V–I in B♭', tuning: GuitarTuningConfig):
  Pick<HarmonyMaterial, 'sequence' | 'durations'> {
  const steps = name === 'Giant Steps';
  const bars = steps ? giantSteps : comping;
  const durations: Fraction[] = [];
  const chords = bars.flatMap((bar, index) => bar.map(([rootPc, quality, guitar, bass], i) => {
    durations.push(steps ? [4 / bar.length, 4] : [12, 8]);
    const frets = [...(tuning.instrument === 'bass' ? bass : guitar)].reverse();
    const lowest = Math.min(...frets.map((f, j) => f === null ? Infinity : tuning.midiNotes[j]! + f));
    const inversion = getChordQuality(quality).intervals.findIndex(n => (rootPc + n) % 12 === lowest % 12);
    const spec: ChordSpec = { rootPc, quality, inversion, spacing: 'spread' };
    return { id: index + '-' + i, spec, frets, overlay: null };
  }));
  return { sequence: { id: steps ? 'giant-steps' : 'comping-bb', name, key: steps ? null : { rootPc: 10, mode: 'major' },
    tuning, chords }, durations };
}
