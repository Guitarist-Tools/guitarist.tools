import { describe, expect, it } from 'vitest';
import {
  CHORD_NOTE_NAMES, DEFAULT_CHORD_SPEC, chordInversionOptions, formatChordNote, formatChordRoot, formatChordSymbol, type ChordSpec,
} from './chordCatalog';

describe('chord spellings', () => {
  it('keeps the familiar Auto root names and honors explicit sharp and flat spellings', () => {
    expect(Array.from({ length: 12 }, (_, pc) => formatChordRoot(pc))).toEqual(CHORD_NOTE_NAMES);
    expect(formatChordRoot(10, 'sharps')).toBe('A♯');
    expect(formatChordRoot(6, 'flats')).toBe('G♭');
    expect(formatChordRoot(-2)).toBe('B♭');
  });

  it('spells each B♭9sus4 member by degree, including the minor seventh', () => {
    const spec = { ...DEFAULT_CHORD_SPEC, rootPc: 10, quality: '9sus4' } as const;
    const notes = [10, 3, 5, 8, 0];
    expect(notes.map(pc => formatChordNote(pc, 'auto', spec))).toEqual(['B♭', 'E♭', 'F', 'A♭', 'C']);
    expect(notes.map(pc => formatChordNote(pc, 'sharps', spec))).toEqual(['A♯', 'D♯', 'F', 'G♯', 'C']);
    expect(notes.map(pc => formatChordNote(pc, 'flats', spec))).toEqual(['B♭', 'E♭', 'F', 'A♭', 'C']);
    expect(formatChordSymbol({ ...spec, inversion: 3 })).toBe('B♭9sus4/A♭');
    expect(formatChordSymbol({ ...spec, inversion: 3 }, 'sharps')).toBe('A♯9sus4/G♯');
  });

  it('distinguishes enharmonic chord degrees on the same string and fret', () => {
    expect(formatChordNote(3, 'auto', { rootPc: 0, quality: 'minor' })).toBe('E♭');
    expect(formatChordNote(3, 'auto', { rootPc: 0, quality: '7#9' })).toBe('D♯');
    expect(formatChordNote(6, 'auto', { rootPc: 0, quality: '7b5' })).toBe('G♭');
    expect(formatChordNote(6, 'auto', { rootPc: 0, quality: '7#11' })).toBe('F♯');
    expect(formatChordNote(10, 'auto', { rootPc: 1, quality: 'dim7' })).toBe('B♭');
    expect(formatChordNote(10, 'auto', { rootPc: 1, quality: '6' })).toBe('A♯');
    expect(formatChordNote(5, 'auto', { rootPc: 1, quality: 'major' })).toBe('E♯');
  });

  it('keeps rootless inversion indices and honors the selected accidental style', () => {
    const spec = { ...DEFAULT_CHORD_SPEC, rootPc: 6, inversion: 1, rootless: true };
    expect(chordInversionOptions(spec)).toEqual([{ index: 1, note: 'A♯' }, { index: 2, note: 'C♯' }]);
    expect(chordInversionOptions(spec, 'flats')).toEqual([{ index: 1, note: 'B♭' }, { index: 2, note: 'D♭' }]);
  });

  it('spells shared polychord pitches by the lower layer in the inversion menu', () => {
    const spec: ChordSpec = { ...DEFAULT_CHORD_SPEC, lower: { rootPc: 8, quality: 'major' }, inversion: 1 };
    expect(chordInversionOptions(spec).map(option => option.note)).toEqual(['G♯', 'B♯', 'D♯']);
    expect(formatChordSymbol(spec)).toBe('C over G♯/B♯');
  });

  it('spells slash basses and both polychord layers in the chosen style', () => {
    const slash: ChordSpec = { ...DEFAULT_CHORD_SPEC, rootPc: 3, bassPc: 8 };
    expect(formatChordSymbol(slash)).toBe('E♭/A♭');
    expect(formatChordSymbol(slash, 'sharps')).toBe('D♯/G♯');
    const poly: ChordSpec = { ...DEFAULT_CHORD_SPEC, rootPc: 6, lower: { rootPc: 1, quality: 'major' }, inversion: 1 };
    expect(formatChordSymbol(poly)).toBe('F♯ over C♯/E♯');
    expect(formatChordSymbol(poly, 'flats')).toBe('G♭ over D♭/F');
    expect(formatChordNote(5, 'auto', poly)).toBe('E♯');
  });
});
