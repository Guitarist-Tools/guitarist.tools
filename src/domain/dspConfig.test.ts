import { describe, expect, it } from 'vitest';
import { deriveAudioInputConfig } from './dspConfig';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  DEFAULT_GUITAR_TUNING_CONFIG,
  GUITAR_TUNING_PRESETS,
} from './tuning';

describe('deriveAudioInputConfig', () => {
  it('derives standard 30 Hz / 80 ms guitar DSP bounds for 6-string guitar', () => {
    const cfg = deriveAudioInputConfig('guitar', DEFAULT_GUITAR_TUNING_CONFIG);
    expect(cfg.minPitchHz).toBe(30);
    expect(cfg.pitchWindowMs).toBe(80);
    expect(cfg.onsetProfile).toBe('guitar');
    expect(cfg.fluxLoHz).toBe(70);
    expect(cfg.analyserFftSizeForSampleRate(48000)).toBe(4096);
    expect(cfg.analyserFftSizeForSampleRate(96000)).toBe(8192);
  });

  it('derives 20 Hz / 115 ms bass DSP bounds and widens 96 kHz FFT cleanly for bass tunings', () => {
    const cfg = deriveAudioInputConfig('bass', DEFAULT_BASS_TUNING_CONFIG);
    expect(cfg.minPitchHz).toBe(20);
    expect(cfg.pitchWindowMs).toBe(115);
    expect(cfg.onsetProfile).toBe('bass');
    expect(cfg.onsetHfCutoffHz).toBe(480);
    expect(cfg.onsetFbReleaseSec).toBe(0.045);
    expect(cfg.fluxLoHz).toBe(25);
    expect(cfg.analyserFftSizeForSampleRate(44100)).toBe(8192);
    expect(cfg.analyserFftSizeForSampleRate(48000)).toBe(8192);
    expect(cfg.analyserFftSizeForSampleRate(96000)).toBe(16384);
    expect(cfg.analyserFftSizeForSampleRate(192000)).toBe(16384);
    expect(cfg.analyserFftSizeForSampleRate(0)).toBe(8192);
    expect(cfg.analyserFftSizeForSampleRate(Number.NaN)).toBe(8192);
  });

  it('also lowers DSP floor when a guitar is tuned down into baritone/bass register (<= B1)', () => {
    const drop8 = GUITAR_TUNING_PRESETS.find((p) => p.stringCount === 8);
    expect(drop8).toBeDefined();
    if (drop8) {
      const cfg = deriveAudioInputConfig('guitar', {
        presetId: drop8.id,
        stringCount: drop8.stringCount,
        midiNotes: [...drop8.midiNotes],
      });
      // Lowest 8-string standard F#1 = MIDI 30 (<= 35)
      expect(cfg.minPitchHz).toBe(20);
      expect(cfg.pitchWindowMs).toBe(115);
    }
  });
});
