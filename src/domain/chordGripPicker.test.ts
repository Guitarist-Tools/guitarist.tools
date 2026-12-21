import { describe, expect, it } from 'vitest';
import { DEFAULT_CHORD_SPEC as c, formatFretTab, isChordShapeValid, type ChordSpec } from './chordCatalog';
import { copyGrip, filterGrips, gripCatalog, parseGrip } from './chordGripPicker';
import { findChordVoicings } from './chordVoicings';
import { DEFAULT_GUITAR_TUNING_CONFIG as guitar, getTuningConfigByPresetId } from './tuning';

const seven = getTuningConfigByPresetId('7-bb-standard')!;
const eight = getTuningConfigByPresetId('8-standard')!;
const cSharp: ChordSpec = { ...c, rootPc: 1, spacing: 'spread' };
const bFlat = { spec: { ...cSharp, rootPc: 10 }, frets: [null, null, 8, null, 9, 7, null] };
const shifted = { frets: [null, null, 11, null, 12, 10, null] };

describe('grip catalog', () => {
  it('finds the requested seven-string spread triad beyond the first page', () => {
    const all = gripCatalog(cSharp, seven, 24);
    expect(all.slice(0, 12)).toEqual(findChordVoicings(cSharp, seven, 12, 24));
    expect(all.slice(12)).toContainEqual(shifted);
    expect(filterGrips(all, { range: [10, 12], strings: [3, 5, 6], voices: 3 })).toEqual([shifted]);
    expect(filterGrips(all, { range: [10, 11] })).not.toContainEqual(shifted);
    expect(filterGrips(all, { strings: [3, 5] })).not.toContainEqual(shifted);
    expect(filterGrips(all, { voices: 4 })).not.toContainEqual(shifted);
    for (const query of ['x 10 12 x 11 x x', 'X1012×11xx', '10, 12, 11']) {
      expect(filterGrips(all, { query })).toContainEqual(shifted);
    }
    expect(filterGrips(all, { query: '1' })).not.toContainEqual(shifted);
  });

  it('pins valid saved grips once, and excludes open strings with a positive minimum fret', () => {
    const saved = { frets: [null, 1, 0, 2, 3, null] };
    const all = gripCatalog(c, guitar, 22, [shifted, saved, saved, findChordVoicings(c, guitar)[0]!]);
    expect(all[0]).toEqual(saved);
    expect(new Set(all.map(shape => formatFretTab(shape.frets))).size).toBe(all.length);
    expect(filterGrips(all, { range: [1, 22] }).every(shape => !shape.frets.includes(0))).toBe(true);
  });

  it('keeps the ranking and harmonic rules on eight strings', () => {
    const specs: ChordSpec[] = [
      { ...c, rootless: true, inversion: 1 }, { ...c, bassPc: 10 },
      { ...c, rootPc: 2, lower: { rootPc: 0, quality: 'major' } }, { ...c, quality: '7alt', rootPc: 6 },
    ];
    for (const spec of specs) {
      const all = gripCatalog(spec, eight, 24);
      expect(all.length).toBeGreaterThan(12);
      expect(all.slice(0, 12)).toEqual(findChordVoicings(spec, eight, 12, 24));
      expect(all.every(shape => isChordShapeValid(spec, eight, shape, 24))).toBe(true);
    }
  });
});

describe('copy a grip', () => {
  it('slides B♭ up three frets to C♯ on exactly the same strings and back', () => {
    expect(copyGrip(bFlat, cSharp, seven, 22)).toEqual(shifted);
    expect(copyGrip({ spec: cSharp, ...shifted }, bFlat.spec, seven, 22)).toEqual({ frets: bFlat.frets });
    const high = bFlat.frets.map(f => f === null ? null : f + 12);
    expect(copyGrip({ ...bFlat, frets: high }, cSharp, seven, 22)).toEqual(shifted);
  });

  it('keeps a movable F shape fretted when copying down to E', () => {
    const f = { spec: { ...c, rootPc: 5 }, frets: [1, 1, 2, 3, 3, 1] };
    expect(copyGrip(f, { ...c, rootPc: 4 }, guitar, 22)?.frets).toEqual([12, 12, 13, 14, 14, 12]);
  });

  it('rejects missing or incompatible shapes without changing strings or chord settings', () => {
    expect(copyGrip({ ...bFlat, frets: null }, cSharp, seven, 22)).toBeNull();
    expect(copyGrip(bFlat, cSharp, guitar, 22)).toBeNull();
    expect(copyGrip(bFlat, { ...cSharp, quality: 'minor' }, seven, 22)).toBeNull();
    expect(copyGrip(bFlat, { ...cSharp, inversion: 1 }, seven, 22)).toBeNull();
    expect(copyGrip(bFlat, { ...cSharp, spacing: 'close' }, seven, 22)).toBeNull();
  });
});

describe('manual grip entry', () => {
  it('reads low to high, preserving open strings, muted strings and multi-digit frets', () => {
    for (const tab of [formatFretTab(shifted.frets), '  X   10  12   x  11 x × ', 'x, 10,12,x,11,X,×']) {
      expect(parseGrip(tab, cSharp, seven, 22)).toEqual({ shape: shifted });
    }
    expect(parseGrip('x32010', c, guitar, 22)).toEqual({ shape: { frets: [0, 1, 0, 2, 3, null] } });
  });

  it.each([
    ['x 3 2 0 1', 'format'], ['x,,3,2,0,1,0', 'format'], ['x 3 2 0 1 -1', 'format'],
    ['x 3 2 0 1 0.1', 'format'], ['x 3 2 0 1 23', 'range'], ['x32018', 'reach'],
    ['032010', 'bass'], ['x32011', 'tones'], ['xxxxxx', 'tones'],
  ])('explains why %s cannot be used', (tab, error) => {
    expect(parseGrip(tab, c, guitar, 22)).toEqual({ error });
  });

  it('checks spacing against the target', () => {
    expect(parseGrip('x32010', { ...c, spacing: 'close' }, guitar, 22)).toEqual({ error: 'spacing' });
  });
});
