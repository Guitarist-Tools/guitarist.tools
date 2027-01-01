import { describe, expect, it } from 'vitest';
import { DEFAULT_CHORD_SPEC } from './chordVoicings';
import { DEFAULT_GUITAR_TUNING_CONFIG as standard, getTuningConfigByPresetId, type GuitarTuningConfig } from './tuning';
import { identifyVoicingFamilies } from './voicingFamily';

describe('voicing families', () => {
  it('recognizes the same shell under the added high-string sharp eleven', () => {
    const tuning = getTuningConfigByPresetId('7-bb-standard')!;
    const chord = { ...DEFAULT_CHORD_SPEC, rootPc: 2 } as const;
    expect(identifyVoicingFamilies({ ...chord, quality: 'maj9' }, tuning, [null, 6, 7, 5, 6, null, null]))
      .toEqual([{ kind: 'shell', extensions: ['9'] }, { kind: 'drop2' }]);
    expect(identifyVoicingFamilies({ ...chord, quality: 'maj9#11' }, tuning, [5, 6, 7, 5, 6, null, null]))
      .toEqual([{ kind: 'shell', extensions: ['9', '♯11'] }]);
  });

  it('distinguishes a shell, drop 2 and drop 3 using the actual sounding pitches', () => {
    const chord = { ...DEFAULT_CHORD_SPEC, quality: 'maj7' } as const;
    expect(identifyVoicingFamilies(chord, standard, [null, null, 4, 2, 3, null]))
      .toEqual([{ kind: 'shell', extensions: [] }]);
    expect(identifyVoicingFamilies(chord, standard, [null, 5, 4, 5, 3, null])).toEqual([{ kind: 'drop2' }]);
    expect(identifyVoicingFamilies(chord, standard, [null, 8, 9, 9, null, 8])).toEqual([{ kind: 'drop3' }]);
    expect(identifyVoicingFamilies(DEFAULT_CHORD_SPEC, standard, [0, 1, 0, 2, 3, null])).toEqual([]);
  });

  it('handles pitch classes cleanly even in ultra-low MIDI registers below rootPc', () => {
    const lowTuning: GuitarTuningConfig = { stringCount: 4, presetId: 'custom', midiNotes: [18, 11, 10, 3] };
    const bMaj7 = { ...DEFAULT_CHORD_SPEC, rootPc: 11, quality: 'maj7' } as const;
    expect(identifyVoicingFamilies(bMaj7, lowTuning, [0, 0, 0, 0])).toEqual([{ kind: 'drop2' }]);
  });

  it('recognizes pure fourths and So What quartal voicings', () => {
    // C quartal: C4-F4-Bb4-Eb5 => adjacent intervals [5, 5, 5]
    const cQuartal = { ...DEFAULT_CHORD_SPEC, rootPc: 0, quality: 'quartal' } as const;
    const quartalTuning: GuitarTuningConfig = { stringCount: 4, presetId: 'custom', midiNotes: [75, 70, 65, 60] };
    expect(identifyVoicingFamilies(cQuartal, quartalTuning, [0, 0, 0, 0])).toContainEqual({ kind: 'quartal' });

    // D minor 11 So What: D3-G3-C4-F4-A4 => [5, 5, 5, 4]
    const dm11 = { ...DEFAULT_CHORD_SPEC, rootPc: 2, quality: 'm11' } as const;
    expect(identifyVoicingFamilies(dm11, standard, [null, 10, 10, 10, 10, 10])).toContainEqual({ kind: 'quartal' });

    // 4-note So What fragment: G3-C4-F4-A4 => [5, 5, 4]
    expect(identifyVoicingFamilies(dm11, standard, [null, 10, 10, 10, 10, null])).toContainEqual({ kind: 'quartal' });

    // Standard drop-2 maj7 is NOT quartal
    expect(identifyVoicingFamilies({ ...DEFAULT_CHORD_SPEC, quality: 'maj7' }, standard, [null, 5, 4, 5, 3, null]))
      .not.toContainEqual({ kind: 'quartal' });
  });
});
