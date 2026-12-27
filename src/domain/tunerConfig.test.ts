import { describe, expect, it } from 'vitest';
import { DEFAULT_GUITAR_TUNING_CONFIG } from './tuning';
import {
  centsToZoomedLedPosition,
  computePolyLedSegments,
  DEFAULT_TUNER_PREFS,
  estimateInharmonicityB,
  evaluatePolyInstrumentConsensus,
  evaluateSaddleIntonation,
  normalizeTunerPrefs,
  resolvePolyStringLock,
  resolveTunerStrings,
  TUNER_EXTENDED_PRESETS,
} from './tunerConfig';

describe('tunerConfig domain', () => {
  it('resolves workspace 6-string Standard E at A4 = 440 Hz accurately', () => {
    const spec = resolveTunerStrings(DEFAULT_TUNER_PREFS, DEFAULT_GUITAR_TUNING_CONFIG);
    expect(spec.stringCount).toBe(6);
    expect(spec.strings.map((s) => s.label)).toEqual(['E2', 'A2', 'D3', 'G3', 'B3', 'E4']);
    expect(spec.strings[0]!.targetHz).toBeCloseTo(82.4069, 3);
    expect(spec.strings[5]!.targetHz).toBeCloseTo(329.6276, 3);
    expect(spec.dspTargets).toHaveLength(6);
  });

  it('applies extended 10-string targets, capo, A4 = 432 Hz, 5-limit JI, and per-string trims', () => {
    const preset10 = TUNER_EXTENDED_PRESETS.find((p) => p.id === 'ext-10-std')!;
    expect(preset10.midiNotes).toHaveLength(10);

    const spec = resolveTunerStrings(
      normalizeTunerPrefs({
        targetSource: 'extended',
        extendedPresetId: 'ext-10-std',
        a4Hz: 432,
        capoFret: 2,
        temperament: 'just-5-limit',
        temperamentRootPc: 0,
        scaleProfile: 'multiscale',
        stringCentTrims: [3.5],
      }),
      DEFAULT_GUITAR_TUNING_CONFIG,
    );
    expect(spec.stringCount).toBe(10);
    // Low G#0 (20) + capo 2 = A#0 (22)
    expect(spec.strings[0]!.soundedMidi).toBe(22);
    expect(spec.strings[0]!.trimCents).toBe(3.5);
    expect(spec.strings[0]!.totalOffsetCents).toBeCloseTo(
      spec.strings[0]!.systemOffsetCents + 3.5,
      1,
    );
    // Verify A4 = 432 Hz scales frequency down relative to 440 Hz.
    const spec440 = resolveTunerStrings(
      normalizeTunerPrefs({
        targetSource: 'extended',
        extendedPresetId: 'ext-10-std',
        capoFret: 2,
        temperament: 'just-5-limit',
        temperamentRootPc: 0,
        scaleProfile: 'multiscale',
        stringCentTrims: [3.5],
      }),
      DEFAULT_GUITAR_TUNING_CONFIG,
    );
    expect(spec.strings[0]!.targetHz / spec440.strings[0]!.targetHz).toBeCloseTo(432 / 440, 5);
  });

  it('scales inharmonicity B down on longer scale lengths', () => {
    const shortB = estimateInharmonicityB(23, 'short');
    const stdB = estimateInharmonicityB(23, 'standard');
    const baritoneB = estimateInharmonicityB(23, 'baritone');
    const multiB = estimateInharmonicityB(23, 'multiscale');
    expect(shortB).toBeGreaterThan(stdB);
    expect(stdB).toBeGreaterThan(baritoneB);
    expect(baritoneB).toBeGreaterThan(multiB);
  });

  it('evaluates 12th-fret saddle intonation guidance correctly', () => {
    expect(evaluateSaddleIntonation(-1.0, 0.5)).toEqual({
      openCents: -1.0,
      twelfthCents: 0.5,
      deltaCents: 1.5,
      verdict: 'intonated',
    });
    expect(evaluateSaddleIntonation(0.0, 5.2)).toEqual({
      openCents: 0.0,
      twelfthCents: 5.2,
      deltaCents: 5.2,
      verdict: 'move-back',
    });
    expect(evaluateSaddleIntonation(1.0, -3.5)).toEqual({
      openCents: 1.0,
      twelfthCents: -3.5,
      deltaCents: -4.5,
      verdict: 'move-forward',
    });
  });

  it('normalizes untrusted preferences into safe bounds', () => {
    const norm = normalizeTunerPrefs({
      a4Hz: 999,
      capoFret: -4,
      customStringCount: 40,
      stringCentTrims: [120, -80],
    });
    expect(norm.a4Hz).toBe(480);
    expect(norm.capoFret).toBe(0);
    expect(norm.customStringCount).toBe(12);
    expect(norm.stringCentTrims).toEqual([50, -50]);
  });

  it('applies Schmitt-trigger lock hysteresis and zoomed non-linear LED scaling', () => {
    expect(resolvePolyStringLock(2.9, false)).toBe(true);
    expect(resolvePolyStringLock(3.2, false)).toBe(false);
    expect(resolvePolyStringLock(4.0, true)).toBe(true);
    expect(resolvePolyStringLock(4.5, true)).toBe(false);

    // Zoomed fine center gives far higher step density in 3..10c than outer 25..50c.
    const pos3 = centsToZoomedLedPosition(3);
    const pos10 = centsToZoomedLedPosition(10);
    const pos25 = centsToZoomedLedPosition(25);
    const pos50 = centsToZoomedLedPosition(50);
    expect(pos3).toBeCloseTo(1.0, 4);
    expect(pos10).toBeCloseTo(4.2, 4);
    expect(pos25).toBeCloseTo(5.8, 4);
    expect(pos50).toBeCloseTo(7.0, 4);
    expect((pos10 - pos3) / 7).toBeGreaterThan((pos50 - pos25) / 25);

    const lockedMicroSharp = computePolyLedSegments(2.1, true, 0.8);
    expect(lockedMicroSharp).toHaveLength(15);
    const center = lockedMicroSharp.find((s) => s.step === 0)!;
    const plusOne = lockedMicroSharp.find((s) => s.step === 1)!;
    const minusOne = lockedMicroSharp.find((s) => s.step === -1)!;
    expect(center).toMatchObject({ lit: true, opacity: 1, tone: 'good' });
    expect(plusOne).toMatchObject({ lit: true, tone: 'good' });
    expect(minusOne).toMatchObject({ lit: false, tone: 'idle' });

    const flatOff = computePolyLedSegments(-14, false, 1.0);
    expect(flatOff.find((s) => s.step === 0)?.lit).toBe(false);
    expect(flatOff.find((s) => s.step === -1)?.lit).toBe(true);
    expect(flatOff.find((s) => s.step === -1)?.tone).toBe('off');
    expect(flatOff.find((s) => s.step === 1)?.lit).toBe(false);
  });

  it('recognizes physically in-tune 7-string Bb Standard consensus readings', () => {
    const labels = ['A#1', 'D#2', 'G#2', 'C#3', 'F#3', 'A#3', 'D#4'];
    const cents = [-1.6, -0.9, 0.3, -0.2, -2.5, -1.1, 0.2];
    const entries = labels.map((label, i) => ({
      label,
      cents: cents[i]!,
      locked: resolvePolyStringLock(cents[i]!, false),
    }));
    const consensus = evaluatePolyInstrumentConsensus(entries, 7);
    expect(consensus).toEqual({
      state: 'in-tune',
      avgAbsCents: 1.0,
      activeCount: 7,
    });

    const outOfTune = evaluatePolyInstrumentConsensus(
      entries.map((e, i) => (i === 5 ? { ...e, cents: 8.4, locked: false } : e)),
      7,
    );
    expect(outOfTune).toEqual({
      state: 'adjust',
      worstLabel: 'A#3',
      worstCents: 8.4,
      offCount: 1,
    });
  });
});
