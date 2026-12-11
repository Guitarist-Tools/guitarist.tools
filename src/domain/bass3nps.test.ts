import { describe, expect, it } from 'vitest';
import {
  BASS_NECK_FRETS,
  NPS_NOTES_PER_CELL,
  build3NpsDrillTargets,
  canShift3NpsUp,
  generate3NpsDrill,
  generateBass3NpsPattern,
  suggestCellFingering,
} from './bass3nps';
import { NOTES } from './music';
import { BASS_TUNING_PRESETS, DEFAULT_BASS_TUNING_CONFIG } from './tuning';
import type { ScaleType } from './types';

const E = 4;
const SCALE_TYPES: readonly ScaleType[] = ['minor-pentatonic', 'major', 'blues', 'dorian'];

describe('bass3nps', () => {
  it('maps half-step-first cells to 1-2-x and wide cells to 1-3-4', () => {
    expect(suggestCellFingering([0, 1, 3])).toEqual([1, 2, 4]);
    expect(suggestCellFingering([0, 1, 2])).toEqual([1, 2, 3]);
    expect(suggestCellFingering([0, 2, 3])).toEqual([1, 3, 4]);
    expect(suggestCellFingering([0, 2, 5])).toEqual([1, 2, 4]);
    expect(suggestCellFingering([0, 4, 7])).toEqual([1, 3, 4]);
  });

  it('builds one 3-note cell per string, lowest string first, frets & MIDI strictly ascending', () => {
    const pattern = generateBass3NpsPattern(E, 'minor-pentatonic', DEFAULT_BASS_TUNING_CONFIG);
    const stringCount = DEFAULT_BASS_TUNING_CONFIG.stringCount;

    expect(pattern.cells).toHaveLength(stringCount);
    expect(pattern.cells[0]!.stringIndex).toBe(stringCount - 1);
    expect(pattern.cells[stringCount - 1]!.stringIndex).toBe(0);

    for (const cell of pattern.cells) {
      expect(cell.frets).toHaveLength(NPS_NOTES_PER_CELL);
      expect(cell.midiNotes).toHaveLength(NPS_NOTES_PER_CELL);
      expect(cell.fingering).toHaveLength(NPS_NOTES_PER_CELL);
      expect(cell.frets[0]).toBeLessThan(cell.frets[1]);
      expect(cell.frets[1]).toBeLessThan(cell.frets[2]);
      expect(cell.midiNotes[0]).toBeLessThan(cell.midiNotes[1]);
    }
    expect(pattern.sequence).toHaveLength(stringCount * NPS_NOTES_PER_CELL);
  });

  it('shifts every note up exactly one octave per octaveOffset and caps safely at 24 frets', () => {
    const base = generateBass3NpsPattern(E, 'major', DEFAULT_BASS_TUNING_CONFIG, 0);
    const up = generateBass3NpsPattern(E, 'major', DEFAULT_BASS_TUNING_CONFIG, 1);
    expect(up.cells).toHaveLength(base.cells.length);
    base.cells.forEach((cell, i) => {
      const shifted = up.cells[i]!;
      expect(shifted.frets.map((f, j) => f - cell.frets[j]!)).toEqual([12, 12, 12]);
      expect(shifted.midiNotes.map((m, j) => m - cell.midiNotes[j]!)).toEqual([12, 12, 12]);
    });
    expect(up.octaveLinkMidi - base.octaveLinkMidi).toBe(12);

    const lowMax = base.cells.reduce((max, c) => Math.max(max, ...c.frets), 0);
    expect(canShift3NpsUp(base, lowMax + 11)).toBe(false);
    expect(canShift3NpsUp(base, lowMax + 12)).toBe(true);
    expect(canShift3NpsUp(base)).toBe(lowMax + 12 <= BASS_NECK_FRETS);
  });

  it('populates finger suggestions and valid targets across all bass tunings, keys, and scales', () => {
    const tunings = BASS_TUNING_PRESETS.map((preset) => ({
      stringCount: preset.stringCount,
      presetId: preset.id,
      midiNotes: preset.midiNotes,
      instrument: 'bass' as const,
    }));

    for (const tuning of tunings) {
      for (let keyIndex = 0; keyIndex < 12; keyIndex++) {
        for (const scaleType of SCALE_TYPES) {
          const drill = generate3NpsDrill(keyIndex, scaleType, tuning);
          const built = build3NpsDrillTargets(drill.pattern, keyIndex);
          expect(drill.targets).toHaveLength(tuning.stringCount * NPS_NOTES_PER_CELL);
          expect(built).toEqual(drill.targets);
          for (const target of drill.targets) {
            expect(target.finger).toBeGreaterThanOrEqual(1);
            expect(target.finger).toBeLessThanOrEqual(4);
            expect(target.midiNote % 12).toBe(
              (((NOTES as readonly string[]).indexOf(target.noteName) % 12) + 12) % 12,
            );
          }
        }
      }
    }
  });
});
