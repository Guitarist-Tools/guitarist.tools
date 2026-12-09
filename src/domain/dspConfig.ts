import type { InstrumentFamily } from './modes/types';
import type { GuitarTuningConfig } from './tuning';

export interface AudioInputDspConfig {
  readonly instrument: InstrumentFamily;
  readonly minPitchHz: number;
  readonly pitchWindowMs: number;
  readonly onsetProfile: 'guitar' | 'bass';
  readonly onsetHfCutoffHz: number;
  readonly onsetFbReleaseSec: number;
  readonly fluxLoHz: number;
  readonly fluxHiHz: number;
  /** Selects the smallest power-of-two Web Audio AnalyserNode FFT size covering `pitchWindowMs`. */
  readonly analyserFftSizeForSampleRate: (sampleRate: number) => number;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Derives unified native (Rust CoreAudio/WASAPI/ALSA) and browser (Web Audio) input DSP parameters
 * for the active instrument and tuning. Extended-range bass tunings (4/5/6-string, B0 = 30.87 Hz,
 * Drop A0 = 27.5 Hz) widen the pitch window to 115 ms, drop the pitch floor to 20 Hz, and shift
 * onset detection down to 480 Hz / 45 ms release so low-end sustain cycles never double-trigger.
 */
export function deriveAudioInputConfig(
  instrument: InstrumentFamily,
  tuning?: GuitarTuningConfig,
): AudioInputDspConfig {
  const lowestMidi =
    tuning && tuning.midiNotes.length > 0
      ? Math.min(...tuning.midiNotes)
      : instrument === 'bass'
        ? 28
        : 40;
  const isBassLike = instrument === 'bass' || lowestMidi <= 35;

  const pitchWindowMs = isBassLike ? 115 : 80;
  const minPitchHz = isBassLike ? 20 : 30;
  const onsetProfile: 'guitar' | 'bass' = isBassLike ? 'bass' : 'guitar';

  return {
    instrument,
    minPitchHz,
    pitchWindowMs,
    onsetProfile,
    onsetHfCutoffHz: isBassLike ? 480 : 1320,
    onsetFbReleaseSec: isBassLike ? 0.045 : 0.028,
    fluxLoHz: isBassLike ? 25 : 70,
    fluxHiHz: isBassLike ? 2400 : 3000,
    analyserFftSizeForSampleRate: (sampleRate: number) => {
      const sr = Number.isFinite(sampleRate) && sampleRate > 8000 ? sampleRate : 48000;
      const needed = Math.ceil((sr * pitchWindowMs) / 1000);
      return Math.max(4096, Math.min(16384, nextPow2(needed)));
    },
  };
}
