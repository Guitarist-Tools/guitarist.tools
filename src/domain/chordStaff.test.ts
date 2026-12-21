import { parseOnly } from 'abcjs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CHORD_SPEC } from './chordCatalog';
import { chordStaff } from './chordStaff';

function change(rootPc: number, pitches: number[], bar = 0) {
  return { item: { chord: { ...DEFAULT_CHORD_SPEC, rootPc }, pitches }, bar };
}

function parse(abc: string) {
  const tune = parseOnly(abc)[0];
  expect(tune.warnings).toBeUndefined();
  return tune.lines[0]!.staff!.map(staff => staff.voices![0]!.filter(v => v.el_type === 'note').map(note => {
    expect(note.duration).toBe(0);
    expect(note).not.toHaveProperty('startBeam');
    expect(note).not.toHaveProperty('endBeam');
    return note.pitches?.map(p => p.name) ?? [];
  }));
}

describe('chord chart staff', () => {
  it('spells B♯ below the upper C in C over G♯/B♯', () => {
    const chord = { ...DEFAULT_CHORD_SPEC, lower: { rootPc: 8, quality: 'major' }, inversion: 1 } as const;
    const result = chordStaff([{ item: { chord, pitches: [72, 51, 56, 64, 67, 48] } }], 'grand');
    expect(result.labels).toEqual(['B♯2 D♯3 G♯3 E4 G4 C5']);
  });

  it('retains the seven-string spread and spells B♯ in the correct octave', () => {
    const result = chordStaff([change(10, [62, 53, 46]), change(8, [63, 56, 48], 1)], 'treble');
    expect(result.labels).toEqual(['B♭2 F3 D4', 'B♯2 G♯3 D♯4']);
    expect(result.abc).toContain('clef=treble-8');
    expect(parse(result.abc)).toEqual([[['_B,', 'F', "D'"], ['^B,', '^G', "^D'"]]]);
  });

  it('spells the E♭/B♭ inversion and the mixed accidentals of C7♯11 by degree', () => {
    const eb = change(3, [63, 55, 46]);
    eb.item.chord.inversion = 2;
    const altered = change(0, [48, 52, 58, 66], 1);
    altered.item.chord.quality = '7#11';
    const result = chordStaff([eb, altered], 'treble');
    expect(result.labels).toEqual(['B♭2 G3 E♭4', 'C3 E3 B♭3 F♯4']);
    expect(parse(result.abc)).toEqual([[['_B,', 'G', "_E'"], ['C', 'E', '_B', "^F'"]]]);
  });

  it('keeps octaves, merges unisons and never invents missing chord tones', () => {
    const result = chordStaff([change(0, [40, 40, 28, 43])], 'bass');
    expect(result.labels).toEqual(['E1 E2 G2']);
    expect(result.abc).toContain('clef=bass-8');
    expect(parse(result.abc)).toEqual([[['E,,', 'E,', 'G,']]]);
  });

  it('uses concert pitch around middle C, with aligned blank columns on either staff', () => {
    const { abc } = chordStaff([change(0, [60, 55]), change(0, [48]), change(0, [64])], 'grand');
    expect(parse(abc)).toEqual([[['C'], [], ['E']], [['G,'], ['C,'], []]]);
  });

  it('cancels an accidental inside a bar and resets it at the next bar', () => {
    const { abc } = chordStaff([change(10, [46]), change(11, [47]), change(10, [46]), change(11, [47], 1)], 'treble');
    expect(parse(abc)).toEqual([[['_B,'], ['=B,'], ['_B,'], ['B,']]]);
    expect(abc).toContain('_B,0[|]=B,0[|]_B,0|B,0|');
  });

  it('starts a new bar for the preview downbeat even on a one-bar loop', () => {
    const { abc } = chordStaff([change(10, [46]), { ...change(11, [47]), startsPass: true }], 'treble');
    expect(abc).toContain('_B,0|B,0|');
  });
});
