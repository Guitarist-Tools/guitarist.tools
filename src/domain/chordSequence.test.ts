import { describe, expect, it } from 'vitest';
import { createInitialPracticeData, normalizePracticeData } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import { normalizeChordSequences, scaleForMode, type ChordSequence } from './chordSequence';
import { resolveHarmonicCollection } from './scaleCatalog';
import { DEFAULT_GUITAR_TUNING_CONFIG } from './tuning';

// String order matches the tuning model: high E first.
const cadence: ChordSequence = {
  id: 'minor-cadence', name: 'Minor ii–V', key: { rootPc: 6, mode: 'minor' },
  tuning: { ...DEFAULT_GUITAR_TUNING_CONFIG, presetId: 'custom', midiNotes: [64, 59, 55, 50, 45, 39] },
  chords: [
    {
      id: 'ii', spec: { rootPc: 8, quality: 'm7b5', inversion: 0, spacing: 'any' },
      frets: [null, 3, 4, 4, null, 5], overlay: scaleForMode(8, 'melodic-minor', 6),
    },
    {
      id: 'v', spec: { rootPc: 1, quality: '7alt', inversion: 0, spacing: 'any' },
      frets: [null, 3, 4, 3, 4, null], overlay: scaleForMode(1, 'melodic-minor', 7),
    },
  ],
};

describe('saved chord sequences', () => {
  it('retains the exact string assignments, custom tuning, order and scale parents in a portable backup', () => {
    const defaults = createInitialPracticeData();
    const saved = { ...defaults, chordSequences: [cadence] };
    expect(normalizePracticeData(JSON.parse(JSON.stringify(saved))).chordSequences).toEqual([cadence]);
    const restored = parseBackup(serializeBackup(saved), defaults);
    expect(restored.ok && restored.data.chordSequences).toEqual([cadence]);
    const [ii, v] = cadence.chords.map(({ overlay }) => resolveHarmonicCollection(overlay!));
    expect(ii).toMatchObject({ rootName: 'G♯', displayTitle: 'G♯ Locrian ♮2', parentTitle: 'Mode 6 of B Melodic Minor' });
    expect(v).toMatchObject({ rootName: 'C♯', parentTitle: 'Mode 7 of D Melodic Minor' });
  });

  it('loads older practice data without a sequence library', () => {
    const legacy = { ...createInitialPracticeData(), chordSequences: undefined };
    expect(normalizePracticeData(legacy).chordSequences).toEqual([]);
  });

  it('preserves the progression through backup and restore with no fixed key', () => {
    const sequence = { ...cadence, key: null };
    const defaults = createInitialPracticeData();
    const restored = parseBackup(serializeBackup({ ...defaults, chordSequences: [sequence] }), defaults);
    expect(restored.ok && restored.data.chordSequences).toEqual([sequence]);
    expect(normalizeChordSequences([{ ...cadence, key: undefined }])).toEqual([sequence]);
  });

  it('preserves an unvoiced chord, clears an unusable shape, and keeps valid neighboring steps', () => {
    const [ii, v] = cadence.chords;
    const damaged = { ...cadence, chords: [
      { ...ii, frets: null },
      { ...v, frets: [2], overlay: { kind: 'family-mode', family: 'toString' } },
      { ...v, id: 'bad-quality', spec: { ...v!.spec, quality: 'no-such-quality' } },
    ] };
    const result = normalizeChordSequences([damaged, { ...cadence, tuning: { stringCount: 6 } }]);
    expect(result).toHaveLength(1);
    expect(result[0]?.chords).toEqual([{ ...ii, frets: null }, { ...v, frets: null, overlay: null }]);
  });
});
