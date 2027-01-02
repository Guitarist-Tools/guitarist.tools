import { describe, expect, it } from 'vitest';
import { createInitialPracticeData, normalizePracticeData } from '../state/storage';
import { parseBackup, serializeBackup } from './backup';
import { normalizeChordSequences, scaleForMode, type ChordSequence } from './chordSequence';
import type { ChordSpec } from './chordVoicings';
import { retuneSequence } from './chordSequenceDraft';
import { resolveHarmonicCollection } from './scaleCatalog';
import { DEFAULT_GUITAR_TUNING_CONFIG, getTuningConfigByPresetId } from './tuning';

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

const extended: ChordSequence = {
  id: 'extended', name: 'D major', key: null, tuning: getTuningConfigByPresetId('7-bb-standard')!,
  chords: [{
    id: 'd', spec: { quality: 'maj9#11', rootPc: 2, inversion: 0, spacing: 'any' },
    frets: [5, 6, 7, 5, 6, null, null], sourceFrets: [5, null, 7, 5, 6, null, null], overlay: null,
  }],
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

  it('retains the chosen four-note source of a variant through backup and restore', () => {
    const defaults = createInitialPracticeData();
    const restored = parseBackup(serializeBackup({ ...defaults, chordSequences: [extended] }), defaults);
    expect(restored.ok && restored.data.chordSequences).toEqual([extended]);
  });

  it('drops a malformed or unrelated source without losing the chosen fingering', () => {
    const step = extended.chords[0]!;
    for (const sourceFrets of [null, [5], step.frets, [4, null, 7, 5, 6, null, null], [null, null, 7, 5, 6, null, null]]) {
      const [saved] = normalizeChordSequences([{ ...extended, chords: [{ ...step, sourceFrets }] }]);
      expect(saved?.chords[0]?.sourceFrets).toBeUndefined();
      expect(saved?.chords[0]?.frets).toEqual(step.frets);
    }
    const [saved] = normalizeChordSequences([{ ...extended, chords: [{ ...step, frets: step.sourceFrets }] }]);
    expect(saved?.chords[0]?.sourceFrets).toBeUndefined();
  });

  it('clears the source on retuning even when all played notes and stops stay valid', () => {
    const tuning = { ...extended.tuning, midiNotes: [63, 58, 54, 49, 44, 39, 33] };
    expect(retuneSequence(extended, extended.tuning, 24).chords[0]).toEqual(extended.chords[0]);
    const [retuned] = retuneSequence(extended, tuning, 24).chords;
    expect(retuned?.frets).toEqual(extended.chords[0]?.frets);
    expect(retuned?.sourceFrets).toBeUndefined();
  });

  it('rejects conflicting polychord and slash-bass specs and strips untrusted fields', () => {
    const step = extended.chords[0]!;
    const rawFrets = [...step.frets!];
    const rawSource = [...step.sourceFrets!];
    const conflicting = {
      ...step,
      id: 'conflict',
      spec: { ...step.spec, bassPc: 10, lower: { rootPc: 0, quality: 'major' } },
    };
    const withExtras = {
      ...step,
      frets: rawFrets,
      sourceFrets: rawSource,
      spec: { ...step.spec, extraField: 'injected' },
      overlay: { ...scaleForMode(2, 'major', 1), injected: true },
    };
    const [normalized] = normalizeChordSequences([{ ...extended, chords: [conflicting, withExtras] }]);
    expect(normalized?.chords).toHaveLength(1);
    const parsed = normalized!.chords[0]!;
    expect(parsed.id).toBe(step.id);
    expect('extraField' in parsed.spec).toBe(false);
    expect(parsed.overlay && 'injected' in parsed.overlay).toBe(false);

    // Mutating the original input arrays must not mutate normalized data.
    rawFrets[0] = 99;
    rawSource[0] = 99;
    expect(parsed.frets).toEqual(step.frets);
    expect(parsed.sourceFrets).toEqual(step.sourceFrets);
  });

  it('preserves valid ISO updatedAt timestamps through normalization and backup roundtrip and strips invalid values', () => {
    const stamped: ChordSequence = {
      ...cadence,
      updatedAt: '2026-12-10T14:25:00.000Z',
    };
    const defaults = createInitialPracticeData();
    const restored = parseBackup(serializeBackup({ ...defaults, chordSequences: [stamped] }), defaults);
    expect(restored.ok && restored.data.chordSequences).toEqual([stamped]);

    const [cleaned] = normalizeChordSequences([{ ...cadence, updatedAt: 'not-a-valid-date' }]);
    expect(cleaned?.updatedAt).toBeUndefined();
  });

  it('persists non-zero integer transposition offsets and drops zero or out-of-range values', () => {
    const transposed: ChordSequence = { ...cadence, transposition: -2 };
    const defaults = createInitialPracticeData();
    const restored = parseBackup(serializeBackup({ ...defaults, chordSequences: [transposed] }), defaults);
    expect(restored.ok && restored.data.chordSequences).toEqual([transposed]);

    for (const bad of [0, 49, -49, 1.5, '2', null]) {
      const [cleaned] = normalizeChordSequences([{ ...cadence, transposition: bad }]);
      expect(cleaned?.transposition).toBeUndefined();
    }
  });

  it('preserves wide-stretch rootless chord grips across normalization', () => {
    const standard = getTuningConfigByPresetId('6-standard')!;
    // Rootless Cmaj7: A+7=E3(52), D+9=B3(59), G+12=G4(67) -> frets [null, null, 12, 9, 7, null] (6-fret span 7..12).
    const rootlessSpec: ChordSpec = { rootPc: 0, quality: 'maj7', inversion: 1, spacing: 'any', rootless: true };
    const wideRootless = {
      id: 'c-wide-rootless',
      spec: rootlessSpec,
      frets: [null, null, 12, 9, 7, null] as const,
      overlay: null,
    };
    const [normalized] = normalizeChordSequences([
      { ...cadence, tuning: standard, chords: [wideRootless] },
    ]);
    expect(normalized?.chords[0]?.frets).toEqual([null, null, 12, 9, 7, null]);
  });
});
