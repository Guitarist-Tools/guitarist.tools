//! Time-based pedals mirroring the browser chain's node graphs, with optional BPM tempo sync.
//!
//! Includes a sine LFO (`OscillatorNode` started at phase 0, or phase-locked to the master beat
//! clock when synced), linearly interpolated delay lines, a 4-stage LFO-modulated all-pass phaser,
//! and optical tremolo.

use std::f64::consts::TAU;

use super::filters::{Biquad, BiquadKind};
use crate::metronome::{DEFAULT_BPM, NoteDuration, TimeSignature};

/// Maximum delay buffer length in seconds (covers a full 4/4 bar even at 30 BPM = 8.0 s).
pub const MAX_DELAY_SEC: f64 = 8.0;

/// Master tempo state passed sample-by-sample into time/LFO-based pedals.
#[derive(Debug, Clone, Copy)]
pub struct TempoContext {
    pub bpm: f64,
    pub time_sig: TimeSignature,
    /// Continuous monotonic beat clock in quarter notes (resets to `0.0` on metronome Start).
    pub quarter_pos: f64,
}

impl Default for TempoContext {
    fn default() -> Self {
        Self {
            bpm: DEFAULT_BPM,
            time_sig: TimeSignature::FOUR_FOUR,
            quarter_pos: 0.0,
        }
    }
}

pub struct Lfo {
    phase: f64,
    step: f64,
}

impl Lfo {
    pub fn new(sample_rate: f64, freq: f64) -> Self {
        Self {
            phase: 0.0,
            step: freq / sample_rate,
        }
    }

    #[inline]
    #[expect(
        clippy::should_implement_trait,
        reason = "Real-time audio LFO sample tick method, not a fallible Iterator"
    )]
    pub fn next(&mut self) -> f32 {
        let v = (TAU * self.phase).sin() as f32;
        self.advance();
        v
    }

    /// Advances the free-running LFO phase by one sample without calling `sin()`.
    #[inline]
    pub fn advance(&mut self) {
        self.phase = (self.phase + self.step).fract();
    }

    /// Evaluates a sine LFO phase-locked to `quarter_pos` with cycle length `period_quarters`.
    #[inline]
    pub fn next_synced(&mut self, quarter_pos: f64, period_quarters: f64) -> f32 {
        let phase = (quarter_pos / period_quarters.max(1e-6)).fract();
        self.phase = phase;
        (TAU * phase).sin() as f32
    }
}

/// A delay line read at a fractional position with linear interpolation.
pub struct DelayLine {
    buf: Vec<f32>,
    pos: usize,
}

impl DelayLine {
    /// Allocates `max_sec` of buffer: call off the audio thread.
    pub fn new(sample_rate: f64, max_sec: f64) -> Self {
        Self {
            buf: vec![0.0; (sample_rate * max_sec).ceil() as usize + 4],
            pos: 0,
        }
    }

    #[inline]
    pub fn write(&mut self, x: f32) {
        self.buf[self.pos] = x;
        self.pos = (self.pos + 1) % self.buf.len();
    }

    /// Reads `delay` samples back from the next write position (1 = the last written sample).
    #[inline]
    pub fn read(&self, delay: f32) -> f32 {
        let len = self.buf.len();
        let d = delay.clamp(1.0, (len - 2) as f32);
        let whole = d.floor();
        let frac = d - whole;
        let i0 = (self.pos + len - whole as usize) % len;
        let i1 = (i0 + len - 1) % len;
        self.buf[i0] + (self.buf[i1] - self.buf[i0]) * frac
    }
}

/// `chorus`: dry × (1 − 0.45·mix) + delay(15 ms + depth·LFO) × 0.8·mix.
pub struct Chorus {
    line: DelayLine,
    lfo: Lfo,
    sync: Option<NoteDuration>,
    sr: f32,
    depth_sec: f32,
    dry: f32,
    wet: f32,
}

impl Chorus {
    pub fn new(
        sample_rate: f64,
        rate_hz: f64,
        depth_sec: f64,
        mix: f64,
        sync: Option<NoteDuration>,
    ) -> Self {
        Self {
            line: DelayLine::new(sample_rate, 0.05),
            lfo: Lfo::new(sample_rate, rate_hz),
            sync,
            sr: sample_rate as f32,
            depth_sec: depth_sec as f32,
            dry: (1.0 - mix * 0.45) as f32,
            wet: (mix * 0.8) as f32,
        }
    }

    #[inline]
    pub fn process(&mut self, x: f32, tempo: TempoContext) -> f32 {
        let lfo = match self.sync {
            Some(dur) => self
                .lfo
                .next_synced(tempo.quarter_pos, dur.quarters(tempo.time_sig)),
            None => self.lfo.next(),
        };
        let delay_sec = 0.015 + self.depth_sec * lfo;
        self.line.write(x);
        // After writing x[n], 1 sample back is x[n] itself, so x[n − D] is D + 1 back.
        let delayed = self.line.read(delay_sec * self.sr + 1.0);
        x * self.dry + delayed * self.wet
    }
}

/// `delay`: dry + lowpass(delayed) × 0.78·mix, with lowpass(delayed) × feedback fed back in.
pub struct FeedbackDelay {
    line: DelayLine,
    sr: f64,
    delay_samples: f32,
    slew_coef: f32,
    sync: Option<NoteDuration>,
    sync_primed: bool,
    tone: Biquad,
    feedback: f32,
    wet: f32,
}

impl FeedbackDelay {
    pub fn new(
        sample_rate: f64,
        time_sec: f64,
        feedback: f64,
        mix: f64,
        sync: Option<NoteDuration>,
    ) -> Self {
        let max_sec = if sync.is_some() { MAX_DELAY_SEC } else { 2.0 };
        let sr = sample_rate.max(8_000.0);
        // ~15 ms smoothing time constant when gliding delay time on live BPM changes.
        let slew_coef = (1.0 - (-1.0 / (0.015 * sr)).exp()) as f32;
        Self {
            line: DelayLine::new(sr, max_sec),
            sr,
            delay_samples: (time_sec.clamp(0.01, max_sec) * sr) as f32,
            slew_coef,
            sync,
            sync_primed: false,
            // Web Audio default Q (1 dB).
            tone: Biquad::new(BiquadKind::Lowpass, sr, 3200.0, 1.0, 0.0),
            feedback: feedback as f32,
            wet: (mix * 0.78) as f32,
        }
    }

    #[inline]
    pub fn process(&mut self, x: f32, tempo: TempoContext) -> f32 {
        if let Some(dur) = self.sync {
            let target_sec = dur.seconds(tempo.bpm, tempo.time_sig).min(MAX_DELAY_SEC);
            let target_samples = (target_sec * self.sr) as f32;
            if self.sync_primed {
                self.delay_samples += (target_samples - self.delay_samples) * self.slew_coef;
            } else {
                self.delay_samples = target_samples;
                self.sync_primed = true;
            }
        }
        // Read before writing x[n]: 1 sample back is x[n − 1], so x[n − D] is D back.
        let echo = self.tone.process(self.line.read(self.delay_samples));
        self.line.write(x + echo * self.feedback);
        x + echo * self.wet
    }
}

/// `phaser`: dry × 0.65 + 4 all-passes (420/920/1850/3400 Hz + LFO swing) × (0.35 + 0.45·depth).
///
/// All-pass biquad coefficients update at control rate (`PHASER_CONTROL_INTERVAL` samples) while
/// preserving sample-accurate LFO phase tracking.
pub struct Phaser {
    stages: [Biquad; 4],
    lfo: Lfo,
    sync: Option<NoteDuration>,
    sr: f64,
    swing_hz: f64,
    wet: f32,
    control_countdown: u32,
    last_synced_q: f64,
}

const PHASER_BASES: [f64; 4] = [420.0, 920.0, 1850.0, 3400.0];
const PHASER_Q: f64 = 1.6;
const PHASER_CONTROL_INTERVAL: u32 = 16;

impl Phaser {
    pub fn new(sample_rate: f64, speed: f64, depth: f64, sync: Option<NoteDuration>) -> Self {
        Self {
            stages: PHASER_BASES
                .map(|f| Biquad::new(BiquadKind::Allpass, sample_rate, f, PHASER_Q, 0.0)),
            lfo: Lfo::new(sample_rate, 0.18 + speed * 5.2),
            sync,
            sr: sample_rate,
            swing_hz: 260.0 + depth * 1100.0,
            wet: (0.35 + depth * 0.45) as f32,
            control_countdown: 0,
            last_synced_q: f64::NEG_INFINITY,
        }
    }

    fn retune_stages(&mut self, lfo: f32) {
        let m = f64::from(lfo) * self.swing_hz;
        let nyquist = self.sr * 0.5;
        for (stage, base) in self.stages.iter_mut().zip(PHASER_BASES) {
            let f = base + m;
            // Chromium turns an all-pass at or below 0 Hz (or at Nyquist) into a pass-through.
            let coefs = if !f.is_finite() || f <= 0.0 || f >= nyquist {
                Biquad::identity()
            } else {
                Biquad::new(BiquadKind::Allpass, self.sr, f, PHASER_Q, 0.0)
            };
            stage.retune(coefs);
        }
    }

    #[inline]
    pub fn process(&mut self, x: f32, tempo: TempoContext) -> f32 {
        let x = if x.is_finite() { x } else { 0.0 };
        let sync_jumped =
            self.sync.is_some() && (tempo.quarter_pos - self.last_synced_q).abs() > 0.05;
        if self.control_countdown == 0 || sync_jumped {
            let lfo = match self.sync {
                Some(dur) => {
                    self.last_synced_q = tempo.quarter_pos;
                    self.lfo
                        .next_synced(tempo.quarter_pos, dur.quarters(tempo.time_sig))
                }
                None => self.lfo.next(),
            };
            self.retune_stages(lfo);
            self.control_countdown = PHASER_CONTROL_INTERVAL - 1;
        } else {
            self.control_countdown -= 1;
            if self.sync.is_none() {
                self.lfo.advance();
            }
        }

        let mut y = x;
        for stage in &mut self.stages {
            y = stage.process(y);
        }
        let out = x * 0.65 + y * self.wet;
        if out.abs() < 1e-20 { 0.0 } else { out }
    }
}

/// `tremolo`: gain = (1 − 0.42·depth) + 0.42·depth·LFO.
pub struct Tremolo {
    lfo: Lfo,
    sync: Option<NoteDuration>,
    base: f32,
    swing: f32,
}

impl Tremolo {
    pub fn new(sample_rate: f64, rate: f64, depth: f64, sync: Option<NoteDuration>) -> Self {
        Self {
            lfo: Lfo::new(sample_rate, 1.2 + rate * 9.5),
            sync,
            base: (1.0 - depth * 0.42) as f32,
            swing: (depth * 0.42) as f32,
        }
    }

    #[inline]
    pub fn process(&mut self, x: f32, tempo: TempoContext) -> f32 {
        let lfo = match self.sync {
            Some(dur) => self
                .lfo
                .next_synced(tempo.quarter_pos, dur.quarters(tempo.time_sig)),
            None => self.lfo.next(),
        };
        x * (self.base + self.swing * lfo)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48_000.0;

    #[test]
    fn lfo_starts_at_zero_and_has_the_right_period() {
        let mut lfo = Lfo::new(SR, 2.0);
        assert_eq!(lfo.next(), 0.0);
        for _ in 1..6000 {
            lfo.next();
        }
        // 6000 samples = 1/8 s = a quarter period at 2 Hz: the peak.
        assert!((lfo.next() - 1.0).abs() < 1e-3);
    }

    #[test]
    fn delay_line_interpolates() {
        let mut d = DelayLine::new(SR, 0.01);
        for i in 0..10 {
            d.write(i as f32);
        }
        assert_eq!(d.read(1.0), 9.0);
        assert_eq!(d.read(3.0), 7.0);
        assert!((d.read(2.5) - 7.5).abs() < 1e-6);
    }

    #[test]
    fn feedback_delay_echoes_at_the_set_time_and_decays() {
        let mut fd = FeedbackDelay::new(SR, 0.1, 0.5, 1.0, None);
        let tempo = TempoContext::default();
        let mut out = vec![0.0f32; 24_000];
        for (i, y) in out.iter_mut().enumerate() {
            *y = fd.process(if i == 0 { 1.0 } else { 0.0 }, tempo);
        }
        assert_eq!(out[0], 1.0, "dry passes untouched");
        let peak_near = |center: usize| {
            out[center - 50..center + 200]
                .iter()
                .fold(0.0f32, |m, s| m.max(s.abs()))
        };
        let (first, second) = (peak_near(4800), peak_near(9600));
        assert!(first > 0.05, "first echo {first}");
        assert!(
            second < first * 0.7 && second > 0.0,
            "second echo {second} vs {first}"
        );
        assert!(
            out[1000..4700].iter().all(|s| s.abs() < 1e-6),
            "nothing before the first echo"
        );
    }

    #[test]
    fn synced_delay_matches_dotted_eighth_at_120_bpm() {
        // Dotted eighth at 120 BPM = 375 ms = 18_000 samples at 48 kHz.
        let mut fd = FeedbackDelay::new(SR, 0.1, 0.4, 1.0, Some(NoteDuration::EighthDotted));
        let tempo = TempoContext {
            bpm: 120.0,
            time_sig: TimeSignature::FOUR_FOUR,
            quarter_pos: 0.0,
        };
        let mut out = vec![0.0f32; 40_000];
        for (i, y) in out.iter_mut().enumerate() {
            *y = fd.process(if i == 0 { 1.0 } else { 0.0 }, tempo);
        }
        let peak_near = |center: usize| {
            out[center - 50..center + 200]
                .iter()
                .fold(0.0f32, |m, s| m.max(s.abs()))
        };
        let first = peak_near(18_000);
        assert!(
            first > 0.05,
            "expected dotted-eighth echo at 18000, got {first}"
        );
        assert!(
            out[1000..17_800].iter().all(|s| s.abs() < 1e-6),
            "no echo before 375ms"
        );
    }

    #[test]
    fn synced_tremolo_phase_locks_to_quarter_clock() {
        let mut t = Tremolo::new(SR, 0.5, 1.0, Some(NoteDuration::Quarter));
        // At quarter_pos = 0.0, sin(0) = 0 -> gain = 0.58; at 0.25 -> sin(pi/2) = 1 -> gain = 1.0.
        let at_zero = t.process(
            1.0,
            TempoContext {
                bpm: 120.0,
                time_sig: TimeSignature::FOUR_FOUR,
                quarter_pos: 0.0,
            },
        );
        let at_quarter = t.process(
            1.0,
            TempoContext {
                bpm: 120.0,
                time_sig: TimeSignature::FOUR_FOUR,
                quarter_pos: 0.25,
            },
        );
        assert!((at_zero - 0.58).abs() < 1e-4, "at_zero={at_zero}");
        assert!((at_quarter - 1.0).abs() < 1e-4, "at_quarter={at_quarter}");
    }

    #[test]
    fn tremolo_swings_between_its_limits() {
        let mut t = Tremolo::new(SR, 0.5, 1.0, None);
        let tempo = TempoContext::default();
        let gains: Vec<f32> = (0..48_000).map(|_| t.process(1.0, tempo)).collect();
        let (lo, hi) = gains
            .iter()
            .fold((f32::MAX, f32::MIN), |(lo, hi), &g| (lo.min(g), hi.max(g)));
        assert!(
            (hi - 1.0).abs() < 1e-3 && (lo - 0.16).abs() < 1e-3,
            "{lo}..{hi}"
        );
    }

    #[test]
    fn chorus_stays_bounded() {
        let mut c = Chorus::new(SR, 1.5, 0.004, 0.6, None);
        let tempo = TempoContext::default();
        for i in 0..96_000 {
            let y = c.process(0.5 * (i as f32 * 0.03).sin(), tempo);
            assert!(y.is_finite() && y.abs() <= f32::midpoint(1.0 - 0.27, 0.48) + 1e-3);
        }
    }

    /// A swept all-pass is not gain-1 while it moves, so peaks above the static 0.65 + 0.8 sum
    /// are expected; what matters is that they don't grow over time.
    #[test]
    fn phaser_peaks_do_not_grow() {
        let mut p = Phaser::new(SR, 0.6, 1.0, None);
        let tempo = TempoContext::default();
        let mut window_peaks = Vec::new();
        for w in 0..20 {
            let mut peak = 0.0f32;
            for i in 0..48_000 {
                let n = w * 48_000 + i;
                let y = p.process(0.5 * (n as f32 * 0.03).sin(), tempo);
                assert!(y.is_finite());
                peak = peak.max(y.abs());
            }
            window_peaks.push(peak);
        }
        let first = window_peaks[1];
        let last = *window_peaks.last().unwrap();
        assert!(last < first * 1.2 && last < 3.0, "peaks {window_peaks:?}");
    }

    #[test]
    fn phaser_sweeps_notch_cleanly_and_matches_sample_rate_sweep() {
        // Drive a 420 Hz sine (stage 1 base notch) through a 1 Hz phaser sweep.
        let speed = (1.0 - 0.18) / 5.2;
        let mut phaser = Phaser::new(SR, speed, 1.0, None);
        let mut ref_stages =
            PHASER_BASES.map(|f| Biquad::new(BiquadKind::Allpass, SR, f, PHASER_Q, 0.0));
        let mut ref_lfo = Lfo::new(SR, 1.0);
        let swing_hz = 260.0 + 1100.0;
        let wet = 0.35_f32 + 0.45;
        let tempo = TempoContext::default();

        let mut window_rms = Vec::new();
        let mut max_ref_diff = 0.0_f32;
        let mut max_step_jump = 0.0_f32;
        let mut prev_out = 0.0_f32;

        // 1 second = 1 full 1 Hz LFO cycle -> 10 ms windows resolve the sweeping notch cleanly.
        let win_len = 480;
        for win_idx in 0..100 {
            let mut sum_sq = 0.0_f64;
            for offset in 0..win_len {
                let sample_idx = win_idx * win_len + offset;
                let input = 0.4 * (TAU * 420.0 * f64::from(sample_idx) / SR).sin() as f32;
                let out = phaser.process(input, tempo);
                assert!(out.is_finite() && !out.is_subnormal());
                if sample_idx > 0 {
                    max_step_jump = max_step_jump.max((out - prev_out).abs());
                }
                prev_out = out;
                sum_sq += f64::from(out) * f64::from(out);

                // Sample-rate reference sweep
                let mod_hz = f64::from(ref_lfo.next()) * swing_hz;
                let mut ref_y = input;
                for (stage, base) in ref_stages.iter_mut().zip(PHASER_BASES) {
                    let freq = base + mod_hz;
                    let coefs = if freq <= 0.0 || freq >= SR / 2.0 {
                        Biquad::identity()
                    } else {
                        Biquad::new(BiquadKind::Allpass, SR, freq, PHASER_Q, 0.0)
                    };
                    stage.retune(coefs);
                    ref_y = stage.process(ref_y);
                }
                let ref_out = input * 0.65 + ref_y * wet;
                max_ref_diff = max_ref_diff.max((out - ref_out).abs());
            }
            window_rms.push((sum_sq / f64::from(win_len)).sqrt() as f32);
        }

        let min_rms = window_rms.iter().copied().fold(f32::MAX, f32::min);
        let max_rms = window_rms.iter().copied().fold(0.0_f32, f32::max);
        assert!(
            max_rms > min_rms * 2.5,
            "expected deep phaser notch sweep contrast at 420 Hz, got min={min_rms}, max={max_rms}, windows={window_rms:?}"
        );
        assert!(
            max_ref_diff < 0.03,
            "control-rate update drifted too far from sample-rate reference: {max_ref_diff}"
        );
        assert!(
            max_step_jump < 0.08,
            "control-rate update produced click discontinuity: {max_step_jump}"
        );
    }

    #[test]
    fn phaser_stereo_processing_produces_zero_nans_or_denormals_and_syncs_cleanly() {
        let mut left = Phaser::new(SR, 0.5, 0.85, Some(NoteDuration::Quarter));
        let mut right = Phaser::new(SR, 0.5, 0.85, Some(NoteDuration::Quarter));
        let q_step = (120.0 / 60.0) / SR;

        // 1 second active stereo guitar-like signal, then 1 second pure silence to test tail denormals.
        for sample_idx in 0..96_000 {
            let tempo = TempoContext {
                bpm: 120.0,
                time_sig: TimeSignature::FOUR_FOUR,
                quarter_pos: f64::from(sample_idx) * q_step,
            };
            let (in_l, in_r) = if sample_idx < 48_000 {
                let time_sec = f64::from(sample_idx) / SR;
                let sig = 0.35 * (TAU * 330.0 * time_sec).sin() as f32
                    + 0.25 * (TAU * 990.0 * time_sec).sin() as f32;
                (sig, -sig * 0.8)
            } else {
                (0.0, 0.0)
            };

            let out_l = left.process(in_l, tempo);
            let out_r = right.process(in_r, tempo);
            assert!(out_l.is_finite() && !out_l.is_subnormal());
            assert!(out_r.is_finite() && !out_r.is_subnormal());
        }

        // After 1 second of silence, both channels must settle to exact zero without denormals.
        let tail_tempo = TempoContext {
            bpm: 120.0,
            time_sig: TimeSignature::FOUR_FOUR,
            quarter_pos: 2.0,
        };
        assert_eq!(left.process(0.0, tail_tempo), 0.0);
        assert_eq!(right.process(0.0, tail_tempo), 0.0);

        // Matched stereo inputs produce bit-identical stereo outputs.
        let mut mono_l = Phaser::new(SR, 0.5, 0.85, None);
        let mut mono_r = Phaser::new(SR, 0.5, 0.85, None);
        let t0 = TempoContext::default();
        for i in 0..2_048 {
            let x = 0.3 * (i as f32 * 0.05).sin();
            assert_eq!(
                mono_l.process(x, t0).to_bits(),
                mono_r.process(x, t0).to_bits()
            );
        }
    }
}
