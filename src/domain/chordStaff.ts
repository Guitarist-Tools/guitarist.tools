import { formatChordNote, type ChordSpec } from './chordCatalog';

export type ChordStaffClef = 'treble' | 'bass' | 'grand';

interface Change {
  bar?: number;
  startsPass?: boolean;
  item: { chord: ChordSpec; pitches: readonly number[] };
}

/** Use the resolved voicing, including inversions and octave doublings. */
function spell(midi: number, chord: ChordSpec, isBass: boolean) {
  const name = formatChordNote(midi, 'auto', isBass && chord.lower ? chord.lower : chord);
  const sign = name[1] === '♯' ? '^' : name[1] === '♭' ? '_' : '';
  // B♯ and C♭ take the octave of their natural letter.
  const natural = midi - (sign === '^' ? 1 : sign === '_' ? -1 : 0);
  const octave = Math.floor(natural / 12) - 1;
  return { midi, letter: name[0]!, sign, octave, label: name + octave };
}

/** ABCJS draws duration zero as filled, stemless heads. Keep one equal-width
 * column per change, including invisible spacers on an empty half of a grand staff. */
export function chordStaff(changes: readonly Change[], clef: ChordStaffClef) {
  const voicings = changes.map(({ item }) => Array.from(new Set(item.pitches))
    .sort((a, b) => a - b).map((midi, i) => spell(midi, item.chord, i === 0)));

  function voice(part: 'treble' | 'bass') {
    const altered = new Set<string>();
    return voicings.map((notes, i) => {
      const bar = changes[i]!.bar;
      const next = changes[i + 1];
      const endBar = bar === undefined || next?.startsPass || next?.bar !== bar;
      const pitches = notes.filter(({ midi }) => clef !== 'grand' || (midi >= 60) === (part === 'treble'))
        .map(({ letter, sign, octave }) => {
          // Guitar and bass sound an octave below their single-staff notation.
          const offset = octave + (clef === 'grand' ? 0 : 1) - 4;
          const pitch = letter + (offset < 0 ? ','.repeat(-offset) : "'".repeat(offset));
          const cancel = !sign && altered.delete(pitch);
          if (sign) altered.add(pitch);
          return (cancel ? '=' : sign) + pitch;
        });
      if (endBar) altered.clear();
      const stack = pitches.length > 1 ? '[' + pitches.join('') + ']' : pitches[0] ?? 'x';
      // An invisible bar prevents ABCJS from beaming adjacent zero-length stacks.
      return stack + '0' + (endBar ? '|' : '[|]');
    }).join('');
  }

  const abc = 'X:1\nM:none\nL:1/4\n' + (clef === 'grand'
    ? '%%score {RH LH}\nV:RH clef=treble\nV:LH clef=bass\nK:C\n[V:RH]' + voice('treble') + '\n[V:LH]' + voice('bass')
    : 'K:C clef=' + clef + '-8\n' + voice(clef));
  return { abc, labels: voicings.map(notes => notes.map(n => n.label).join(' ')) };
}
