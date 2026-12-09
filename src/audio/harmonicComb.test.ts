import { describe, expect, it } from 'vitest';
import type { TabNote } from '../domain/tabModel';
import {
  computeMagnitudeSpectrum,
  detectDecimatedGuitarPitch,
  scoreTargetsFromSpectrum,
  scoreTargetsWithHarmonicComb,
  SpectralFluxOnsetDetector,
} from './harmonicComb';

function synthGuitarNotes(
  freqs: readonly number[],
  sampleRate = 48_000,
  numSamples = 4096,
  amp = 0.14,
): Float32Array {
  const out = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let v = 0;
    for (const f of freqs) {
      v +=
        amp *
        (1.0 * Math.sin(2 * Math.PI * f * t) +
          0.48 * Math.sin(2 * Math.PI * f * 2 * t) +
          0.22 * Math.sin(2 * Math.PI * f * 3 * t) +
          0.1 * Math.sin(2 * Math.PI * f * 4 * t));
    }
    out[i] = v;
  }
  return out;
}

function note(midiNote: number, extra?: Partial<TabNote>): TabNote {
  return { stringIndex: 5, fret: 0, midiNote, ...extra };
}

describe('decimated YIN pitch detection (6-, 7-, and 8-string)', () => {
  it('accurately detects standard E2, 7-string B1, 8-string F#1, and Drop E1', () => {
    const cases = [
      { label: 'E2 (6-str)', hz: 82.41, midi: 40 },
      { label: 'B1 (7-str)', hz: 61.74, midi: 35 },
      { label: 'F#1 (8-str)', hz: 46.25, midi: 30 },
      { label: 'E1 (Drop E / bass)', hz: 41.2, midi: 28 },
      { label: 'E5 (high fret 12)', hz: 659.25, midi: 76 },
    ];
    for (const c of cases) {
      const buf = synthGuitarNotes([c.hz], 48_000, 4096);
      const res = detectDecimatedGuitarPitch(buf, 48_000, 0.004);
      expect(res, c.label).not.toBeNull();
      expect(res!.midiNote, c.label).toBe(c.midi);
      expect(Math.abs(res!.cents), c.label).toBeLessThan(12);
    }
  });

  it('recovers true fundamental on soft hammer-on with dominant 2nd harmonic', () => {
    const sr = 48_000;
    const freq = 293.66; // D4 (MIDI 62)
    const buf = new Float32Array(4096);
    for (let i = 0; i < buf.length; i++) {
      const t = i / sr;
      buf[i] =
        0.005 * Math.sin(2 * Math.PI * freq * t) +
        0.011 * Math.sin(2 * Math.PI * freq * 2 * t) +
        0.003 * Math.sin(2 * Math.PI * freq * 3 * t);
    }
    const res = detectDecimatedGuitarPitch(buf, sr, 0.003);
    expect(res).not.toBeNull();
    expect(res!.midiNote).toBe(62);
  });

  it('tracks every chromatic fret E2..E6 (including F5 unison bend) within 2 cents at 48 kHz & 44.1 kHz', () => {
    for (const sr of [48_000, 44_100]) {
      for (let midi = 40; midi <= 88; midi++) {
        const hz = 440 * Math.pow(2, (midi - 69) / 12);
        const buf = synthGuitarNotes([hz], sr, 4096);
        const res = detectDecimatedGuitarPitch(buf, sr, 0.004);
        expect(res, `sr=${sr} midi=${midi}`).not.toBeNull();
        expect(res!.midiNote, `sr=${sr} midi=${midi}`).toBe(midi);
        expect(Math.abs(res!.cents), `sr=${sr} midi=${midi}`).toBeLessThan(2.5);
      }
    }

    // Regression: Hold e-13 (F5 = 698.46 Hz) + Bend B-16 (D#5 -> F5) and
    // Hold B-14 (C#5 = 554.37 Hz) + Bend G-16 (B4 -> C#5) across bridge-pickup harmonics & all 12 relative phases
    const bridgeHarmonics = [0.06, 0.14, 0.12, 0.08, 0.05];
    for (const [label, targetMidi, baseMidi] of [
      ['F5 (e-13 + B-16)', 77, 75],
      ['C#5 (B-14 + G-16)', 73, 71],
    ] as const) {
      const fTarget = 440 * Math.pow(2, (targetMidi - 69) / 12);
      const fBase = 440 * Math.pow(2, (baseMidi - 69) / 12);

      for (const bendCents of [185, 190, 195, 200, 205]) {
        const fBend = fBase * Math.pow(2, bendCents / 1200);
        const buf = synthGuitarNotes([fTarget, fBend], 48_000, 4096);
        const res = detectDecimatedGuitarPitch(buf, 48_000, 0.004);
        expect(res, `${label} bend=${bendCents}c`).not.toBeNull();
        expect(res!.midiNote, `${label} bend=${bendCents}c`).toBe(targetMidi);
        const errFromTarget = Math.abs(1200 * Math.log2(res!.frequency / fTarget));
        expect(errFromTarget, `${label} bend=${bendCents}c`).toBeLessThan(12);
      }

      // Sweep all 12 relative string phases at exact unison with bright bridge harmonics:
      // must NEVER drop an octave down (11/12 lock directly on f0; exact pi cancellation is pure 2*f0)
      let exactLocks = 0;
      let octaveDrops = 0;
      for (let p = 0; p < 12; p++) {
        const phase = (p / 12) * Math.PI * 2;
        const mix = new Float32Array(4096);
        for (let i = 0; i < 4096; i++) {
          const t = i / 48_000;
          let s = 0;
          for (let h = 0; h < bridgeHarmonics.length; h++) {
            const amp = bridgeHarmonics[h]!;
            s +=
              amp * Math.sin(2 * Math.PI * fTarget * (h + 1) * t) +
              amp * Math.sin(2 * Math.PI * fTarget * (h + 1) * t + phase * (h + 1));
          }
          mix[i] = s;
        }
        const res = detectDecimatedGuitarPitch(mix, 48_000, 0.004);
        expect(res, `${label} phase=${p}`).not.toBeNull();
        const errCents = 1200 * Math.log2(res!.frequency / fTarget);
        if (Math.abs(errCents) < 10) exactLocks++;
        if (errCents < -600) octaveDrops++;
      }
      expect(octaveDrops, `${label} octaveDrops`).toBe(0);
      expect(exactLocks, `${label} exactLocks`).toBeGreaterThanOrEqual(11);
    }
  });
});

describe('target-guided FFT harmonic-comb chord & note verifier', () => {
  it('verifies a power chord (E5 = E2 + B2) and rejects a missing fifth', () => {
    const e5Target = [note(40, { stringIndex: 5 }), note(47, { stringIndex: 4 })];
    const powerChordAudio = synthGuitarNotes([82.41, 123.47], 48_000, 4096);
    const fullHit = scoreTargetsWithHarmonicComb(powerChordAudio, 48_000, e5Target);
    expect(fullHit.isHit).toBe(true);
    expect(fullHit.hitCount).toBe(2);

    // Playing only low E2 should NOT pass an E5 power chord!
    const singleStringAudio = synthGuitarNotes([82.41], 48_000, 4096);
    const partialMiss = scoreTargetsWithHarmonicComb(singleStringAudio, 48_000, e5Target);
    expect(partialMiss.isHit).toBe(false);
    expect(partialMiss.hitCount).toBe(1);
  });

  it('verifies a full 6-string open E minor chord', () => {
    const emTarget = [
      note(40, { stringIndex: 5 }),
      note(47, { stringIndex: 4 }),
      note(52, { stringIndex: 3 }),
      note(55, { stringIndex: 2 }),
      note(59, { stringIndex: 1 }),
      note(64, { stringIndex: 0 }),
    ];
    const emAudio = synthGuitarNotes([82.41, 123.47, 164.81, 196.0, 246.94, 329.63], 48_000, 4096, 0.08);
    const res = scoreTargetsWithHarmonicComb(emAudio, 48_000, emTarget);
    expect(res.isHit).toBe(true);
    expect(res.hitCount).toBeGreaterThanOrEqual(5);
  });

  it('produces identical scores when reusing a precomputed magnitude spectrum', () => {
    const e5Target = [note(40, { stringIndex: 5 }), note(47, { stringIndex: 4 })];
    const audio = synthGuitarNotes([82.41, 123.47], 48_000, 4096);
    const direct = scoreTargetsWithHarmonicComb(audio, 48_000, e5Target);
    const spec = computeMagnitudeSpectrum(audio, 48_000);
    const reused = scoreTargetsFromSpectrum(spec.magnitudes, spec.binHz, spec.totalEnergy, e5Target);
    expect(reused).toEqual(direct);
  });

  it('rejects an octave-up note via fundamental-presence gating', () => {
    const targetLowE2 = [note(40)];
    const highE3Audio = synthGuitarNotes([164.81], 48_000, 4096);
    const res = scoreTargetsWithHarmonicComb(highE3Audio, 48_000, targetLowE2);
    expect(res.isHit).toBe(false);
    expect(res.notes[0]!.fundamentalRatio).toBeLessThan(0.1);
  });

  it('rejects a wrong adjacent fret (F2 instead of E2)', () => {
    const targetLowE2 = [note(40)];
    const f2Audio = synthGuitarNotes([87.31], 48_000, 4096);
    const res = scoreTargetsWithHarmonicComb(f2Audio, 48_000, targetLowE2);
    expect(res.isHit).toBe(false);
  });

  it('tracks monophonic 5-string bass B0 (30.87 Hz) and Drop A0 (27.5 Hz) via decimated YIN', () => {
    const sr = 48_000;
    const win = 5520; // 115 ms
    const b0Audio = synthGuitarNotes([30.87], sr, win);
    const b0 = detectDecimatedGuitarPitch(b0Audio, sr, 0.003, 20);
    expect(b0?.midiNote).toBe(23);
    expect(Math.abs(b0?.cents ?? 99)).toBeLessThan(10);

    const b0Match = scoreTargetsWithHarmonicComb(b0Audio, sr, [note(23, { stringIndex: 4 })]);
    expect(b0Match.isHit).toBe(true);

    const a0Audio = synthGuitarNotes([27.5], sr, win);
    const a0 = detectDecimatedGuitarPitch(a0Audio, sr, 0.003, 20);
    expect(a0?.midiNote).toBe(21);
    expect(Math.abs(a0?.cents ?? 99)).toBeLessThan(10);
  });

  it('matches bass double-stops (E1 + B1) and rejects single-note partial hits via Goertzel harmonics', () => {
    const sr = 48_000;
    const win = 6000; // 125 ms
    const bassPower = [note(28, { stringIndex: 3 }), note(35, { stringIndex: 2 })];
    const chordAudio = synthGuitarNotes([41.2, 61.74], sr, win);
    const hit = scoreTargetsWithHarmonicComb(chordAudio, sr, bassPower);
    expect(hit.isHit).toBe(true);
    expect(hit.hitCount).toBe(2);

    const soloE1 = synthGuitarNotes([41.2], sr, win);
    const partial = scoreTargetsWithHarmonicComb(soloE1, sr, bassPower);
    expect(partial.isHit).toBe(false);

    // Adjacent semitone (F1 + C2 instead of E1 + B1) must be rejected
    const wrongSemi = synthGuitarNotes([43.65, 65.41], sr, win);
    expect(scoreTargetsWithHarmonicComb(wrongSemi, sr, bassPower).isHit).toBe(false);
  });

  it('validates explicit bass harmonic targets (+12/+24) and rejects wrong notes', () => {
    const sr = 48_000;
    const win = 5520;
    const e1HarmonicTarget = [note(28, { stringIndex: 3, harmonic: 'natural' })];

    // +12 octave harmonic (E2 = 82.41 Hz) passes
    expect(scoreTargetsWithHarmonicComb(synthGuitarNotes([82.41], sr, win), sr, e1HarmonicTarget).isHit).toBe(
      true,
    );
    // Unrelated wrong note (G1 = 49.0 Hz) MUST be rejected
    expect(scoreTargetsWithHarmonicComb(synthGuitarNotes([49.0], sr, win), sr, e1HarmonicTarget).isHit).toBe(
      false,
    );
  });
});

describe('SpectralFluxOnsetDetector', () => {
  it('detects pick attack transients and debounces sustain frames', () => {
    const det = new SpectralFluxOnsetDetector({ debounceMs: 50, thresholdK: 1.8 });
    const quiet = new Float32Array(512).fill(0.01);
    const attack = new Float32Array(512).fill(0.01);
    for (let i = 10; i < 60; i++) attack[i] = 0.45;
    const sustain = new Float32Array(512).fill(0.01);
    for (let i = 10; i < 60; i++) sustain[i] = 0.35;

    // Prime baseline
    for (let f = 0; f < 6; f++) {
      expect(det.processLinearSpectrum(quiet, 48_000, 1024, f * 16, 0.005).isOnset).toBe(false);
    }
    // Attack spike followed by sustain triggers onset on peak confirmation
    det.processLinearSpectrum(attack, 48_000, 1024, 120, 0.12);
    const onset = det.processLinearSpectrum(sustain, 48_000, 1024, 136, 0.09);
    expect(onset.isOnset).toBe(true);
    expect(onset.strength).toBeGreaterThan(0);

    // Steady sustain should not re-trigger
    expect(det.processLinearSpectrum(sustain, 48_000, 1024, 210, 0.08).isOnset).toBe(false);
  });
});
