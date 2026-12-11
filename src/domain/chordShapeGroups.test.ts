import { describe, expect, it } from 'vitest';
import { groupChordShapes, identifySourceChord } from './chordShapeGroups';
import { DEFAULT_CHORD_SPEC, formatChordSymbol, type ChordShape } from './chordVoicings';
import { getTuningConfigByPresetId } from './tuning';

const tuning = getTuningConfigByPresetId('7-bb-standard')!;
const d = { ...DEFAULT_CHORD_SPEC, rootPc: 2 } as const;
const maj9: ChordShape = { frets: [null, 6, 7, 5, 6, null, null] };
const sharpEleven: ChordShape = { frets: [5, 6, 7, 5, 6, null, null] };

describe('four-note voicing groups and added extensions', () => {
  it('names each exact source of the same seven-string Dmaj9(♯11) grip', () => {
    const chord = { ...d, quality: 'maj9#11' } as const;
    expect(identifySourceChord(chord, tuning, maj9)?.quality).toBe('maj9');
    const withoutNinth = { frets: [5, null, 7, 5, 6, null, null] };
    expect(identifySourceChord(chord, tuning, withoutNinth)?.quality).toBe('maj7#11');
  });

  it('keeps a sharp eleventh distinct from a flat fifth when naming the four notes', () => {
    const custom = { ...tuning, midiNotes: [66, 64, 58, 48, 43, 38, 33] };
    const open = { frets: [0, 0, 0, 0, null, null, null] };
    for (const quality of ['7#11', '7b5'] as const) {
      expect(identifySourceChord({ ...DEFAULT_CHORD_SPEC, quality }, custom, open)?.quality).toBe(quality);
    }
  });

  it('preserves the inversion or independent slash bass of a source', () => {
    const open = { frets: [0, 0, 0, 0, null, null, null] };
    const inverted = identifySourceChord({ ...d, quality: 'maj9#11', inversion: 1 },
      { ...tuning, midiNotes: [76, 73, 62, 54, 46, 39, 34] }, open);
    const slash = identifySourceChord({ ...d, quality: 'maj9', bassPc: 0 },
      { ...tuning, midiNotes: [66, 62, 61, 48, 43, 38, 33] }, open);
    expect(inverted && formatChordSymbol(inverted)).toBe('Dmaj9/F♯');
    expect(slash && formatChordSymbol(slash)).toBe('Dmaj7/C');
  });

  it('leaves a source unnamed when no catalog quality describes its degrees', () => {
    // C E G F♯: no seventh. Calling this a catalog maj7(♯11) would add an absent major seventh.
    const custom = { ...tuning, midiNotes: [66, 64, 55, 48, 43, 38, 33] };
    const open = { frets: [0, 0, 0, 0, null, null, null] };
    expect(identifySourceChord({ ...DEFAULT_CHORD_SPEC, quality: 'maj9#11' }, custom, open)).toBeUndefined();
  });

  it('keeps the seven-string sharp eleven with its unchanged V-2 source, also after reload', () => {
    const direct = groupChordShapes({ ...d, quality: 'maj9' }, tuning, [maj9]);
    expect(direct).toEqual([{ group: 2, clusters: [{ parent: maj9, choices: [{ shape: maj9, extensions: [] }] }] }]);
    for (const source of [maj9, undefined]) {
      const [family] = groupChordShapes({ ...d, quality: 'maj9#11' }, tuning, [sharpEleven], { source });
      expect(family).toEqual({
        group: 2, clusters: [{ parent: maj9, choices: [{ shape: sharpEleven, extensions: ['♯11'] }] }],
      });
    }
  });

  it('retains the selected source’s place within its family as the candidate order changes', () => {
    const octaveUp = (shape: ChordShape) => ({ frets: shape.frets.map((fret) => fret === null ? null : fret + 12) });
    const previousGroups = groupChordShapes({ ...d, quality: 'maj9' }, tuning, [octaveUp(maj9), maj9]);
    const [next] = groupChordShapes({ ...d, quality: 'maj9#11' }, tuning, [sharpEleven, octaveUp(sharpEleven)],
      { source: maj9, previousGroups });
    expect(next?.clusters.map(({ parent }) => parent)).toEqual([octaveUp(maj9), maj9]);
  });

  it('honors a different actual four-stop source, but rejects a similar fingering with a moved stop', () => {
    const withoutNinth = { frets: [5, null, 7, 5, 6, null, null] };
    const otherPosition = { frets: [5, null, 7, 5, 5, null, null] };
    const shapeGroups = (parent: ChordShape) =>
      groupChordShapes({ ...d, quality: 'maj9#11' }, tuning, [sharpEleven], { source: parent });
    expect(shapeGroups(withoutNinth)[0]?.clusters[0]).toEqual({
      parent: withoutNinth, choices: [{ shape: sharpEleven, extensions: ['9'] }],
    });
    expect(shapeGroups(otherPosition)[0]?.clusters[0]?.parent).toEqual(maj9);
  });

  it('puts a selectable parent before its added-tension children and keeps every choice', () => {
    // C E B A, plus an optional D on either the first or second string.
    const custom = { ...tuning, midiNotes: [74, 74, 69, 59, 52, 48, 36] };
    const parent = { frets: [null, null, 0, 0, 0, 0, null] };
    const variationA = { frets: [0, null, 0, 0, 0, 0, null] };
    const variationB = { frets: [null, 0, 0, 0, 0, 0, null] };
    const before = [variationA, variationB, parent];
    const groups = groupChordShapes({ ...DEFAULT_CHORD_SPEC, quality: 'maj13' }, custom, before);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.clusters).toEqual([{
      parent, choices: [
        { shape: parent, extensions: [] },
        { shape: variationA, extensions: ['9'] },
        { shape: variationB, extensions: ['9'] },
      ],
    }]);
  });

  it('keeps multiple added intervals together on a single four-note source', () => {
    // C E G B♭ under an added D♭ and A♭.
    const custom = { ...tuning, midiNotes: [68, 61, 58, 55, 52, 48, 36] };
    const shape = { frets: [0, 0, 0, 0, 0, 0, null] };
    const groups = groupChordShapes({ ...DEFAULT_CHORD_SPEC, quality: '7b9b13' }, custom, [shape]);
    expect(groups).toEqual([{ group: 1, clusters: [{
      parent: { frets: [null, null, 0, 0, 0, 0, null] }, choices: [{ shape, extensions: ['♭9', '♭13'] }],
    }] }]);
  });

  it('keeps doubled notes and an extension in the bass out of derived groups', () => {
    const doubled = { frets: [1, 6, 7, 5, 6, null, null] }; // E on strings 1 and 2.
    const custom = { ...tuning, midiNotes: [61, 57, 54, 50, 44, 39, 34] };
    const sharpElevenBass = { frets: [0, 0, 0, 0, 0, null, null] }; // G♯ D F♯ A C♯.
    const fallback = (shape: ChordShape) => [{
      group: null, clusters: [{ parent: null, choices: [{ shape, extensions: [] }] }],
    }];
    expect(groupChordShapes({ ...d, quality: 'maj9' }, tuning, [doubled])).toEqual(fallback(doubled));
    expect(groupChordShapes({ ...d, quality: 'maj7#11', bassPc: 8 }, custom, [sharpElevenBass]))
      .toEqual(fallback(sharpElevenBass));
    expect(groupChordShapes({ ...d, quality: 'maj7', bassPc: 8 }, custom, [sharpElevenBass]))
      .toEqual(fallback(sharpElevenBass));
  });
});
