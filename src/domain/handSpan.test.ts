import { describe, expect, it } from 'vitest';
import { chordShapeError, isChordShapeValid, type ChordSpec } from './chordCatalog';
import { copyGrip, gripCatalog, parseGrip } from './chordGripPicker';
import { matchShapeChoices } from './chordShapeGroups';
import { nearbyChordAlternatives, transposeSequence } from './chordTranspose';
import { findChordVoicings } from './chordVoicings';
import {
  HAND_SPAN_PRESETS,
  fitsHandSpan,
  handSpanPresetId,
  handSpanSummary,
  maxReachableFret,
  normalizeHandSpan,
  type HandSpanCalibration,
} from './handSpan';
import { solveVoicings } from './sequenceVoicings';
import { DEFAULT_GUITAR_TUNING_CONFIG, getTuningConfigByPresetId } from './tuning';

describe('handSpan', () => {
  describe('normalizeHandSpan', () => {
    it('accepts valid integer calibrations satisfying mid - 7 >= low - 1', () => {
      expect(normalizeHandSpan({ lowMaxFret: 3, midMaxFret: 9 })).toEqual({ lowMaxFret: 3, midMaxFret: 9 });
      expect(normalizeHandSpan({ lowMaxFret: 4, midMaxFret: 11 })).toEqual({ lowMaxFret: 4, midMaxFret: 11 });
      expect(normalizeHandSpan({ lowMaxFret: 5, midMaxFret: 12 })).toEqual({ lowMaxFret: 5, midMaxFret: 12 });
      expect(normalizeHandSpan({ lowMaxFret: 7, midMaxFret: 15 })).toEqual({ lowMaxFret: 7, midMaxFret: 15 });
    });

    it('rejects out-of-range, non-integer, malformed, or inverted anchor values', () => {
      expect(normalizeHandSpan(undefined)).toBeUndefined();
      expect(normalizeHandSpan(null)).toBeUndefined();
      expect(normalizeHandSpan('wide')).toBeUndefined();
      expect(normalizeHandSpan([])).toBeUndefined();
      expect(normalizeHandSpan({ lowMaxFret: 2, midMaxFret: 11 })).toBeUndefined();
      expect(normalizeHandSpan({ lowMaxFret: 8, midMaxFret: 15 })).toBeUndefined();
      expect(normalizeHandSpan({ lowMaxFret: 4, midMaxFret: 8 })).toBeUndefined();
      expect(normalizeHandSpan({ lowMaxFret: 4, midMaxFret: 16 })).toBeUndefined();
      expect(normalizeHandSpan({ lowMaxFret: 4.5, midMaxFret: 11 })).toBeUndefined();
      expect(normalizeHandSpan({ lowMaxFret: 4, midMaxFret: 11.2 })).toBeUndefined();
      expect(normalizeHandSpan({ lowMaxFret: '4', midMaxFret: 11 })).toBeUndefined();
      // mid - 7 (3) < low - 1 (4)
      expect(normalizeHandSpan({ lowMaxFret: 5, midMaxFret: 10 })).toBeUndefined();
      // mid - 7 (5) < low - 1 (6)
      expect(normalizeHandSpan({ lowMaxFret: 7, midMaxFret: 12 })).toBeUndefined();
    });

    it('strips unknown extra properties', () => {
      expect(normalizeHandSpan({ lowMaxFret: 5, midMaxFret: 12, extra: true })).toEqual({
        lowMaxFret: 5,
        midMaxFret: 12,
      });
    });
  });

  describe('legacy backwards compatibility (handSpan === undefined)', () => {
    it('preserves exact 4-fret window across all neck positions', () => {
      for (let pos = 1; pos <= 24; pos++) {
        expect(maxReachableFret(pos, 24)).toBe(Math.min(24, pos + 3));
        expect(maxReachableFret(pos, 22)).toBe(Math.min(22, pos + 3));
      }
    });

    it('checks maxFret - minFret <= 3 identically to legacy code', () => {
      expect(fitsHandSpan(Infinity, 0)).toBe(true);
      expect(fitsHandSpan(1, 4)).toBe(true);
      expect(fitsHandSpan(1, 5)).toBe(false);
      expect(fitsHandSpan(7, 10)).toBe(true);
      expect(fitsHandSpan(7, 11)).toBe(false);
      expect(fitsHandSpan(12, 16)).toBe(false);
    });
  });

  describe('calibrated logarithmic reach', () => {
    it('hits exact anchor points at fret 1 and fret 7 for every preset', () => {
      for (const id of ['standard', 'wide', 'extended'] as const) {
        const preset = HAND_SPAN_PRESETS[id]!;
        expect(maxReachableFret(1, 24, preset)).toBe(preset.lowMaxFret);
        expect(maxReachableFret(7, 24, preset)).toBe(preset.midMaxFret);
      }
    });

    it('widens reach smoothly up the neck without exceeding neck length or span caps', () => {
      const standard = HAND_SPAN_PRESETS.standard!;
      expect(maxReachableFret(1, 24, standard)).toBe(4);
      expect(maxReachableFret(5, 24, standard)).toBeGreaterThanOrEqual(8);
      expect(maxReachableFret(7, 24, standard)).toBe(11);
      expect(maxReachableFret(12, 24, standard)).toBe(17);

      const extended = HAND_SPAN_PRESETS.extended!;
      expect(maxReachableFret(1, 24, extended)).toBe(6);
      expect(maxReachableFret(7, 24, extended)).toBe(13);
      // maxSpan = min(7, (13 - 7) + 1) = 7
      expect(maxReachableFret(12, 24, extended)).toBe(19);

      // Even at maximum anchor (mid=15, span=8), upper cap is a + 7
      const maxSpan: HandSpanCalibration = { lowMaxFret: 7, midMaxFret: 15 };
      expect(maxReachableFret(12, 24, maxSpan)).toBe(19);
      expect(maxReachableFret(23, 24, maxSpan)).toBe(24);
      expect(maxReachableFret(20, 22, maxSpan)).toBe(22);
    });

    it('clamps minimum reach to a + 2 (within fretCount)', () => {
      const compact: HandSpanCalibration = { lowMaxFret: 3, midMaxFret: 9 };
      expect(maxReachableFret(1, 24, compact)).toBe(3);
      expect(maxReachableFret(7, 24, compact)).toBe(9);
      expect(maxReachableFret(23, 24, compact)).toBe(24);
    });

    it('validates fitsHandSpan against calibrated reach and allows open-only shapes', () => {
      const wide = HAND_SPAN_PRESETS.wide!;
      expect(fitsHandSpan(Infinity, 0, wide)).toBe(true);
      expect(fitsHandSpan(1, 5, wide)).toBe(true);
      expect(fitsHandSpan(1, 6, wide)).toBe(false);
      expect(fitsHandSpan(7, 12, wide)).toBe(true);
      expect(fitsHandSpan(7, 13, wide)).toBe(false);
      expect(fitsHandSpan(12, 18, wide)).toBe(true);
      expect(fitsHandSpan(12, 19, wide)).toBe(false);
      // Equal or inverted bounds pass through
      expect(fitsHandSpan(5, 5, wide)).toBe(true);
    });

    it('identifies presets and custom values accurately', () => {
      expect(handSpanPresetId(undefined)).toBe('default');
      expect(handSpanPresetId(HAND_SPAN_PRESETS.standard)).toBe('standard');
      expect(handSpanPresetId(HAND_SPAN_PRESETS.wide)).toBe('wide');
      expect(handSpanPresetId(HAND_SPAN_PRESETS.extended)).toBe('extended');
      expect(handSpanPresetId({ lowMaxFret: 4, midMaxFret: 12 })).toBe('custom');
      expect(handSpanPresetId({ lowMaxFret: 3, midMaxFret: 9 })).toBe('custom');
    });

    it('formats summary readouts for frets 1, 5, 7, and 12', () => {
      expect(handSpanSummary(undefined, 24)).toBe('1–4 · 5–8 · 7–10 · 12–15');
      expect(handSpanSummary(HAND_SPAN_PRESETS.standard, 24)).toBe('1–4 · 5–9 · 7–11 · 12–17');
      expect(handSpanSummary(HAND_SPAN_PRESETS.wide, 24)).toBe('1–5 · 5–10 · 7–12 · 12–18');
      expect(handSpanSummary(HAND_SPAN_PRESETS.extended, 24)).toBe('1–6 · 5–11 · 7–13 · 12–19');
    });
  });

  describe('chord domain integration', () => {
    const standard = DEFAULT_GUITAR_TUNING_CONFIG;
    // Cmaj9: x 3 2 4 3 5 -> frets high-to-low: [5, 3, 4, 2, 3, null] (Wait: low E muted, A=3(C), D=2(E), G=4(B), B=3(D), e=5(A) -> actually 13; let's use Cmaj7: A=3(C), D=2(E), G=4(B), B=5(E) -> span 2..5 (4 frets)).
    // Better wide 5-fret shape: Cmaj7 [null, 5, 4, 2, 3, null]? Wait: A=3(C), D=2(E), G=4(B), B=5(E) -> 2..5 is 4 frets.
    // Let's use wide Cadd9: [null, null, 4, 5, 7, 3]? Low-to-high x 3(C) 5(G) 7(D) 5(E) x -> frets [null, 5, 7, 5, 3, null] (3..7 = 5-fret span!)
    const wideCadd9: ChordSpec = { rootPc: 0, quality: 'add9', inversion: 0, spacing: 'any' };
    const wideCadd9Frets = [null, 5, 7, 5, 3, null] as const;

    it('rejects 5-fret shapes by default and accepts them with calibrated wide handSpan', () => {
      // Sanity check exact pitches: A+3=C, D+5=G, G+7=D, B+5=E
      expect(chordShapeError(wideCadd9, standard, { frets: wideCadd9Frets }, 24)).toBe('reach');
      expect(isChordShapeValid(wideCadd9, standard, { frets: wideCadd9Frets }, 24)).toBe(false);

      const wide = HAND_SPAN_PRESETS.wide!;
      expect(chordShapeError(wideCadd9, standard, { frets: wideCadd9Frets }, 24, wide)).toBeNull();
      expect(isChordShapeValid(wideCadd9, standard, { frets: wideCadd9Frets }, 24, wide)).toBe(true);
    });

    it('validates parseGrip, gripCatalog, and copyGrip with handSpan', () => {
      const wide = HAND_SPAN_PRESETS.wide!;
      expect(parseGrip('x 3 5 7 5 x', wideCadd9, standard, 24)).toEqual({ error: 'reach' });
      expect(parseGrip('x 3 5 7 5 x', wideCadd9, standard, 24, wide)).toEqual({
        shape: { frets: wideCadd9Frets },
      });

      const defaultCatalog = gripCatalog(wideCadd9, standard, 24, [{ frets: wideCadd9Frets }]);
      expect(defaultCatalog.some((s) => s.frets.join(',') === wideCadd9Frets.join(','))).toBe(false);
      const wideCatalog = gripCatalog(wideCadd9, standard, 24, [{ frets: wideCadd9Frets }], wide);
      expect(wideCatalog.some((s) => s.frets.join(',') === wideCadd9Frets.join(','))).toBe(true);

      const targetD: ChordSpec = { ...wideCadd9, rootPc: 2 };
      expect(copyGrip({ spec: wideCadd9, frets: wideCadd9Frets }, targetD, standard, 24)).toBeNull();
      expect(copyGrip({ spec: wideCadd9, frets: wideCadd9Frets }, targetD, standard, 24, wide)).toEqual({
        frets: [null, 7, 9, 7, 5, null],
      });
    });

    it('unlocks wide stretches in findChordVoicings, transposeSequence, matchShapeChoices, and solveVoicings', () => {
      const wide = HAND_SPAN_PRESETS.wide!;
      const extended = HAND_SPAN_PRESETS.extended!;
      const targetD: ChordSpec = { ...wideCadd9, rootPc: 2 };
      const allWide = findChordVoicings(wideCadd9, standard, Infinity, 24, undefined, undefined, undefined, wide);
      expect(allWide.some((s) => s.frets.join(',') === wideCadd9Frets.join(','))).toBe(true);

      // Default voicing search stays identical and excludes the 5-fret stretch
      const allDefault = findChordVoicings(wideCadd9, standard, Infinity, 24);
      expect(allDefault.some((s) => s.frets.join(',') === wideCadd9Frets.join(','))).toBe(false);

      // Soft stretch penalty keeps comfortable shapes ranked ahead of wide stretches
      const topWide = findChordVoicings(wideCadd9, standard, 16, 24, undefined, undefined, undefined, wide);
      const firstSpan = (() => {
        const stopped = topWide[0]!.frets.filter((f): f is number => f !== null && f > 0);
        return Math.max(...stopped) - Math.min(...stopped);
      })();
      expect(firstSpan).toBeLessThanOrEqual(3);

      // Transpose sequence preserves wide shape only when handSpan allows it
      const seq = {
        id: 'seq-wide',
        name: 'Wide test',
        tuning: standard,
        key: null,
        chords: [{ id: 'c1', spec: wideCadd9, frets: wideCadd9Frets, overlay: null }],
        updatedAt: '',
      };
      expect(transposeSequence(seq, 2, 'shape', 24, undefined)).toBeNull();
      const transposed = transposeSequence(seq, 2, 'shape', 24, undefined, wide);
      expect(transposed?.chords[0]?.frets).toEqual([null, 7, 9, 7, 5, null]);

      // matchShapeChoices and nearbyChordAlternatives accept handSpan
      const matched = matchShapeChoices(targetD, standard, 24, wideCadd9Frets, [{ frets: wideCadd9Frets }], wide);
      expect(matched.shapes.length).toBeGreaterThan(0);
      const alts = nearbyChordAlternatives(seq.chords[0]!, standard, 24, 3, wide);
      expect(alts.length).toBeGreaterThan(0);

      // Locked wide grip works in solveVoicings only when handSpan permits it
      expect(solveVoicings(seq, { lockedGrips: ['c1'] }, 24).blocked).toBe(0);
      const solved = solveVoicings(seq, { lockedGrips: ['c1'] }, 24, wide);
      expect(solved.blocked).toBe(-1);
      expect(solved.best?.chords[0]?.frets).toEqual(wideCadd9Frets);

      // Node-expansion guard keeps 8-string extended nearby search responsive
      const eight = getTuningConfigByPresetId('8-f#-standard') ?? standard;
      const eightRef = [...wideCadd9Frets, null, null].slice(0, eight.stringCount);
      const nearbyEight = findChordVoicings(wideCadd9, eight, 16, 24, eightRef, undefined, undefined, extended);
      expect(nearbyEight.length).toBeGreaterThan(0);
    });
  });
});
