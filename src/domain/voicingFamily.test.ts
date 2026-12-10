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
});
