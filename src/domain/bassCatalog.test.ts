import { describe, expect, it } from 'vitest';
import {
  BASS_ARPEGGIOS,
  BASS_PATTERNS,
  buildBassDrillTargets,
  createStarterBassRoutine,
  resolveBassDrillTuning,
} from './bassCatalog';
import { filterWorkoutsByInstrument } from './todayWorkout';
import {
  BASS_TUNING_PRESETS,
  DEFAULT_BASS_TUNING_CONFIG,
  DEFAULT_GUITAR_TUNING_CONFIG,
  getDefaultTuningForInstrument,
} from './tuning';

describe('bassCatalog', () => {
  it('resolves non-bass tunings back to 4-string standard bass while preserving 4/5/6-string bass tunings', () => {
    expect(resolveBassDrillTuning(DEFAULT_GUITAR_TUNING_CONFIG)).toEqual(DEFAULT_BASS_TUNING_CONFIG);

    const bass5 = getDefaultTuningForInstrument('bass', 5);
    const bass6 = getDefaultTuningForInstrument('bass', 6);
    expect(resolveBassDrillTuning(bass5)).toEqual(bass5);
    expect(resolveBassDrillTuning(bass6)).toEqual(bass6);
  });

  it('builds ergonomic in-bounds fretboard targets across all 12 keys and all built-in bass tunings', () => {
    const tunings = BASS_TUNING_PRESETS.map((preset) => ({
      stringCount: preset.stringCount,
      presetId: preset.id,
      midiNotes: preset.midiNotes,
      instrument: 'bass' as const,
    }));

    for (const tuning of tunings) {
      for (let rootPc = 0; rootPc < 12; rootPc++) {
        for (const spec of [...BASS_PATTERNS, ...BASS_ARPEGGIOS]) {
          const targets = buildBassDrillTargets(spec, rootPc, tuning);
          expect(targets).toHaveLength(spec.intervals.length);
          for (const target of targets) {
            expect(target.stringIndex).toBeGreaterThanOrEqual(0);
            expect(target.stringIndex).toBeLessThan(tuning.stringCount);
            expect(target.fret).toBeGreaterThanOrEqual(0);
            expect(target.fret).toBeLessThanOrEqual(20);
            const openMidi = tuning.midiNotes[target.stringIndex]!;
            expect(openMidi + target.fret).toBe(target.midiNote);
          }
        }
      }
    }
  });

  it('creates a bass-tagged starter routine with non-empty blocks and filters cleanly by instrument', () => {
    const starter = createStarterBassRoutine();
    expect(starter.instrument).toBe('bass');
    expect(starter.blocks.length).toBeGreaterThanOrEqual(3);

    const legacyGuitar = { ...starter, id: 'legacy-guitar', instrument: undefined };
    expect(filterWorkoutsByInstrument([starter, legacyGuitar], 'bass').map((w) => w.id)).toEqual([
      starter.id,
    ]);
    expect(filterWorkoutsByInstrument([starter, legacyGuitar], 'guitar').map((w) => w.id)).toEqual([
      'legacy-guitar',
    ]);
  });
});
