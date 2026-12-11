import { describe, expect, it } from 'vitest';
import {
  HORIZONTAL_RUN_MAX_FRET,
  buildHorizontalDrillTargets,
  generateBassHorizontalRun,
  generateHorizontalDrill,
} from './bassHorizontal';
import { NOTES, getScaleNotes } from './music';
import { BASS_TUNING_PRESETS, DEFAULT_BASS_TUNING_CONFIG } from './tuning';
import type { ScaleType } from './types';

const E = 4;
const SCALE_TYPES: readonly ScaleType[] = ['minor-pentatonic', 'major', 'blues', 'dorian'];

describe('bassHorizontal', () => {
  it('walks ascending from the lowest root up to fret 15, then descends without repeating apex', () => {
    const run = generateBassHorizontalRun(E, 'minor-pentatonic', DEFAULT_BASS_TUNING_CONFIG);
    expect(run.stringIndex).toBe(DEFAULT_BASS_TUNING_CONFIG.stringCount - 1);
    expect(run.ascending[0]!.fret).toBe(0);
    expect(run.ascending.at(-1)!.fret).toBeLessThanOrEqual(HORIZONTAL_RUN_MAX_FRET);
    expect(run.descending).toHaveLength(run.ascending.length - 1);
    expect(run.descending[0]!.fret).toBeLessThan(run.ascending.at(-1)!.fret);
    expect(run.descending.at(-1)!.fret).toBe(run.ascending[0]!.fret);

    for (let i = 1; i < run.ascending.length; i++) {
      expect(run.ascending[i]!.fret).toBeGreaterThan(run.ascending[i - 1]!.fret);
    }
  });

  it('marks ascending and descending directions on drill targets and clamps string index safely', () => {
    const drill = generateHorizontalDrill(E, 'major', DEFAULT_BASS_TUNING_CONFIG, 1);
    expect(drill.run.stringIndex).toBe(1);
    const built = buildHorizontalDrillTargets(drill.run, E);
    expect(built).toEqual(drill.targets);
    expect(drill.targets.slice(0, drill.run.ascending.length).every((t) => t.direction === 'up')).toBe(true);
    expect(drill.targets.slice(drill.run.ascending.length).every((t) => t.direction === 'down')).toBe(true);

    const clamped = generateBassHorizontalRun(E, 'major', DEFAULT_BASS_TUNING_CONFIG, 99);
    expect(clamped.stringIndex).toBe(DEFAULT_BASS_TUNING_CONFIG.stringCount - 1);
  });

  it('produces valid in-scale runs for every bass tuning, string, key, and scale', () => {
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
          const drill = generateHorizontalDrill(keyIndex, scaleType, tuning);
          expect(drill.targets.length).toBeGreaterThan(0);
          for (const target of drill.targets) {
            expect(target.fret).toBeGreaterThanOrEqual(0);
            expect(target.fret).toBeLessThanOrEqual(HORIZONTAL_RUN_MAX_FRET);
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
