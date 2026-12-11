import { describe, expect, it } from 'vitest';
import {
  BASS_NECK_FRETS,
  BERKLEE_POSITION_WIDTH,
  buildBerkleeDrillTargets,
  generateBassBerkleePositions,
  generateBerkleeDrill,
  suggestCellFingering,
  suggestPositionFingering,
} from './bassBerklee';
import { NOTES, getScaleNotes } from './music';
import { BASS_TUNING_PRESETS, DEFAULT_BASS_TUNING_CONFIG } from './tuning';
import type { ScaleType } from './types';

const E = 4;
const SCALE_TYPES: readonly ScaleType[] = ['minor-pentatonic', 'major', 'blues', 'dorian'];

describe('bassBerklee', () => {
  it('tiles contiguous 4-fret closed positions (fret >= 2) across the 24-fret bass neck', () => {
    const pattern = generateBassBerkleePositions(E, 'minor-pentatonic', DEFAULT_BASS_TUNING_CONFIG);
    expect(pattern.system).toBe('berklee');
    expect(pattern.positions.length).toBeGreaterThanOrEqual(4);

    for (let i = 0; i < pattern.positions.length; i++) {
      const pos = pattern.positions[i]!;
      expect(pos.index).toBe(i + 1);
      expect(pos.anchorFret).toBeGreaterThanOrEqual(2);
      expect(pos.endFret).toBe(pos.anchorFret + BERKLEE_POSITION_WIDTH - 1);
      expect(pos.endFret).toBeLessThanOrEqual(BASS_NECK_FRETS);
      if (i > 0) {
        expect(pos.anchorFret).toBe(pattern.positions[i - 1]!.anchorFret + BERKLEE_POSITION_WIDTH);
      }

      let prevString = Infinity;
      let prevFret = -1;
      for (const note of pos.notes) {
        expect(note.fret).toBeGreaterThanOrEqual(pos.anchorFret);
        expect(note.fret).toBeLessThanOrEqual(pos.endFret);
        if (note.stringIndex === prevString) {
          expect(note.fret).toBeGreaterThan(prevFret);
        } else {
          expect(note.stringIndex).toBeLessThan(prevString);
        }
        prevString = note.stringIndex;
        prevFret = note.fret;
      }
    }
  });

  it('suggests fingering by note count and fret span', () => {
    expect(suggestPositionFingering([5])).toEqual([1]);
    expect(suggestPositionFingering([5, 6])).toEqual([1, 2]);
    expect(suggestPositionFingering([5, 7])).toEqual([1, 3]);
    expect(suggestPositionFingering([5, 9])).toEqual([1, 4]);
    expect(suggestPositionFingering([5, 6, 7])).toEqual(suggestCellFingering([5, 6, 7]));
    expect(suggestPositionFingering([5, 6, 7, 8])).toEqual([1, 2, 3, 4]);
  });

  it('supports both full-neck and single-position target generation with finger & positionIndex metadata', () => {
    const full = generateBerkleeDrill(E, 'minor-pentatonic', DEFAULT_BASS_TUNING_CONFIG, null);
    const pos2 = generateBerkleeDrill(E, 'minor-pentatonic', DEFAULT_BASS_TUNING_CONFIG, 2);
    const expectedPos2 = full.pattern.positions[1]!;

    expect(pos2.targets).toHaveLength(expectedPos2.notes.length);
    expect(pos2.targets.every((t) => t.positionIndex === 2)).toBe(true);
    expect(pos2.targets.every((t) => t.fret >= expectedPos2.anchorFret && t.fret <= expectedPos2.endFret)).toBe(true);
    expect(pos2.targets.every((t) => typeof t.finger === 'number' && t.finger >= 1 && t.finger <= 4)).toBe(true);

    const rebuilt = buildBerkleeDrillTargets(full.pattern, E, 2);
    expect(rebuilt).toEqual(pos2.targets);
  });

  it('produces valid in-scale closed positions for every bass tuning, key, and scale', () => {
    const tunings = BASS_TUNING_PRESETS.map((preset) => ({
      stringCount: preset.stringCount,
      presetId: preset.id,
      midiNotes: preset.midiNotes,
      instrument: 'bass' as const,
    }));

    for (const tuning of tunings) {
      for (let keyIndex = 0; keyIndex < 12; keyIndex++) {
        for (const scaleType of SCALE_TYPES) {
          const scalePcs = new Set(getScaleNotes(keyIndex, scaleType));
          const drill = generateBerkleeDrill(keyIndex, scaleType, tuning);
          expect(drill.targets.length).toBeGreaterThan(0);
          for (const target of drill.targets) {
            expect(target.fret).toBeGreaterThanOrEqual(2);
            expect(target.fret).toBeLessThanOrEqual(BASS_NECK_FRETS);
            expect(scalePcs.has(((target.midiNote % 12) + 12) % 12)).toBe(true);
            expect(target.midiNote % 12).toBe(
              (((NOTES as readonly string[]).indexOf(target.noteName) % 12) + 12) % 12,
            );
          }
        }
      }
    }
  });
});
