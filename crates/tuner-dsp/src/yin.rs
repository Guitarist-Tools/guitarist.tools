//! Zero-allocation decimated YIN monophonic pitch detector supporting `18..=1500 Hz`
//! (7-string bass `F#0 = 23.12 Hz` through 24th-fret bends) with full-rate lag refinement.

use crate::fft::LowpassBiquad;
use crate::{
    HARD_MAX_FREQ_HZ, HARD_MIN_FREQ_HZ, MonoPitchReading, StringTarget, pitch_relative_to_a4,
};

const MIN_CLARITY: f64 = 0.65;
const YIN_THRESHOLD: f64 = 0.25;
const TARGET_INTERNAL_RATE_HZ: f64 = 16_000.0;
const AA_CUTOFF_HZ: f64 = 2200.0;
const BUTTERWORTH_Q1: f64 = 0.541_196_10;
const BUTTERWORTH_Q2: f64 = 1.306_562_96;

/// Reusable scratch buffers for zero-allocation YIN estimation.
pub struct YinDetector {
    sample_rate: f64,
    decim_factor: usize,
    internal_sr: f64,
    aa_cutoff: f64,
    signal: Vec<f64>,
    cmnd: Vec<f64>,
    refine_diff: Vec<f64>,
}

impl YinDetector {
    pub(crate) fn new(max_samples: usize, sample_rate: f64) -> Self {
        let sr = sample_rate.clamp(8000.0, 192_000.0);
        let decim_factor = ((sr / TARGET_INTERNAL_RATE_HZ).ceil() as usize).max(1);
        let internal_sr = sr / decim_factor as f64;
        let aa_cutoff = AA_CUTOFF_HZ.min(internal_sr * 0.45);
        let max_tau = (internal_sr / HARD_MIN_FREQ_HZ).ceil() as usize;
        let refine_cap = (2 * (decim_factor + 1) + 6).max(32);

        Self {
            sample_rate: sr,
            decim_factor,
            internal_sr,
            aa_cutoff,
            signal: Vec::with_capacity(max_samples),
            cmnd: Vec::with_capacity(max_tau + 4),
            refine_diff: Vec::with_capacity(refine_cap),
        }
    }

    pub(crate) fn detect(
        &mut self,
        samples: &[f32],
        min_rms: f32,
        a4_hz: f64,
        targets: &[StringTarget],
    ) -> Option<MonoPitchReading> {
        let raw_n = samples.len();
        if raw_n < 1024 {
            return None;
        }

        let mut sum = 0.0_f64;
        for &s in samples {
            sum += f64::from(s);
        }
        let mean = sum / raw_n as f64;

        let mut sum_sq = 0.0_f64;
        for &s in samples {
            let c = f64::from(s) - mean;
            sum_sq += c * c;
        }
        let rms = (sum_sq / raw_n as f64).sqrt() as f32;
        if rms < min_rms {
            return None;
        }

        self.signal.clear();
        if self.decim_factor > 1 {
            let mut lp1 = LowpassBiquad::new(self.aa_cutoff, self.sample_rate, BUTTERWORTH_Q1);
            let mut lp2 = LowpassBiquad::new(self.aa_cutoff, self.sample_rate, BUTTERWORTH_Q2);
            for (idx, &s) in samples.iter().enumerate() {
                let filtered = lp2.process(lp1.process(f64::from(s) - mean));
                if (idx + 1).is_multiple_of(self.decim_factor) {
                    self.signal.push(filtered);
                }
            }
            if self.signal.len() > 256 {
                self.signal.drain(0..16);
            }
        } else {
            self.signal
                .extend(samples.iter().map(|&s| f64::from(s) - mean));
        }

        let n = self.signal.len();
        let half = n / 2;
        let min_tau = ((self.internal_sr / HARD_MAX_FREQ_HZ).floor() as usize).max(2);
        let max_tau =
            ((self.internal_sr / HARD_MIN_FREQ_HZ).ceil() as usize).min(half.saturating_sub(2));
        if min_tau >= max_tau {
            return None;
        }

        self.cmnd.clear();
        self.cmnd.resize(max_tau + 1, 1.0_f64);
        let mut running_sum = 0.0_f64;
        for tau in 1..=max_tau {
            let mut d = 0.0_f64;
            for j in 0..half {
                let delta = self.signal[j] - self.signal[j + tau];
                d += delta * delta;
            }
            running_sum += d;
            self.cmnd[tau] = if running_sum > 1e-12 {
                d * (tau as f64) / running_sum
            } else {
                1.0
            };
        }

        let mut tau_idx = self.pick_threshold_tau(min_tau, max_tau);

        // Guard against strong 2nd-harmonic hammer-ons / bass fundamentals triggering at tau / 2.
        let (first_lag, first_val) = parabolic_minimum(&self.cmnd, tau_idx);
        let double_center = (first_lag * 2.0).round() as usize;
        if double_center + 2 < max_tau {
            let lo = double_center.saturating_sub(2).max(min_tau);
            let hi = (double_center + 2).min(max_tau - 1);
            let mut best_2x = double_center;
            let mut best_2x_val = self.cmnd[double_center];
            for (i, &v) in self.cmnd.iter().enumerate().take(hi + 1).skip(lo) {
                if v < best_2x_val {
                    best_2x_val = v;
                    best_2x = i;
                }
            }
            let (_, second_val) = parabolic_minimum(&self.cmnd, best_2x);
            if second_val < first_val * 0.55 && (first_val - second_val) > 0.05 {
                tau_idx = best_2x;
            }
        }

        let (better_tau, final_val) = parabolic_minimum(&self.cmnd, tau_idx);
        let clarity = (1.0 - final_val).clamp(0.0, 1.0);
        if clarity < MIN_CLARITY {
            return None;
        }

        // Refine high-frequency lags (< 72 decimated samples, i.e. > ~222 Hz) on the undecimated
        // full-rate signal for sub-0.1¢ precision.
        let frequency = if self.decim_factor > 1 && better_tau < 72.0 {
            self.sample_rate
                / refine_high_freq_lag(
                    samples,
                    mean,
                    better_tau * self.decim_factor as f64,
                    self.decim_factor,
                    &mut self.refine_diff,
                )
        } else {
            self.internal_sr / better_tau
        };
        if !(HARD_MIN_FREQ_HZ..=HARD_MAX_FREQ_HZ).contains(&frequency) || !frequency.is_finite() {
            return None;
        }

        let (midi_note, cents, _) = pitch_relative_to_a4(frequency, a4_hz);
        let (matched_string, target_cents) = match_nearest_target(frequency, cents, targets);

        Some(MonoPitchReading {
            midi_note,
            frequency: (frequency * 100.0).round() / 100.0,
            cents: (cents * 100.0).round() / 100.0,
            clarity: (clarity * 1000.0).round() / 1000.0,
            matched_string,
            target_cents: (target_cents * 100.0).round() / 100.0,
        })
    }

    fn pick_threshold_tau(&self, min_tau: usize, max_tau: usize) -> usize {
        let mut tau = min_tau;
        while tau < max_tau {
            if self.cmnd[tau] < YIN_THRESHOLD {
                while tau + 1 < max_tau && self.cmnd[tau + 1] < self.cmnd[tau] {
                    tau += 1;
                }
                return tau;
            }
            tau += 1;
        }
        let mut min_i = min_tau;
        let mut min_v = self.cmnd[min_tau];
        for (i, &v) in self.cmnd.iter().enumerate().take(max_tau).skip(min_tau + 1) {
            if v < min_v {
                min_v = v;
                min_i = i;
            }
        }
        min_i
    }
}

fn match_nearest_target(
    frequency: f64,
    fallback_cents: f64,
    targets: &[StringTarget],
) -> (i32, f64) {
    let mut best_idx: i32 = -1;
    let mut best_abs = f64::INFINITY;
    let mut best_cents = fallback_cents;

    for (idx, target) in targets.iter().enumerate() {
        let cents = 1200.0 * (frequency / target.target_hz).log2();
        let abs = cents.abs();
        if abs <= f64::from(target.capture_cents) && abs < best_abs {
            best_abs = abs;
            best_idx = i32::try_from(idx).unwrap_or(-1);
            best_cents = cents;
        }
    }
    (best_idx, best_cents)
}

fn parabolic_minimum(arr: &[f64], idx: usize) -> (f64, f64) {
    if idx <= 1 || idx + 1 >= arr.len() {
        return (idx as f64, arr.get(idx).copied().unwrap_or(1.0));
    }
    let s0 = arr[idx - 1];
    let s1 = arr[idx];
    let s2 = arr[idx + 1];
    let denom = s0 - 2.0 * s1 + s2;
    if denom <= 1e-12 {
        return (idx as f64, s1);
    }
    let offset = ((s0 - s2) / (2.0 * denom)).clamp(-0.5, 0.5);
    let value = (s1 - 0.25 * (s0 - s2) * offset).max(0.0);
    (idx as f64 + offset, value)
}

fn refine_high_freq_lag(
    samples: &[f32],
    mean: f64,
    approx_raw_tau: f64,
    decim_factor: usize,
    diff: &mut Vec<f64>,
) -> f64 {
    let raw_half = (samples.len() / 2).min(2048);
    let center = approx_raw_tau.round() as usize;
    let radius = (decim_factor + 1).max(2);
    let lo = center.saturating_sub(radius).max(2);
    let hi = (center + radius).min(raw_half.saturating_sub(2));
    if hi <= lo + 1 {
        return approx_raw_tau;
    }

    let len = hi - lo + 1;
    diff.clear();
    let mut best_local = 0usize;
    let mut best_val = f64::INFINITY;
    for k in 0..len {
        let tau = lo + k;
        let mut d = 0.0_f64;
        for j in 0..raw_half {
            let delta = (f64::from(samples[j]) - mean) - (f64::from(samples[j + tau]) - mean);
            d += delta * delta;
        }
        if d < best_val {
            best_val = d;
            best_local = k;
        }
        diff.push(d);
    }

    if best_local > 0 && best_local + 1 < len {
        let s0 = diff[best_local - 1];
        let s1 = diff[best_local];
        let s2 = diff[best_local + 1];
        let denom = s0 - 2.0 * s1 + s2;
        if denom > 1e-12 {
            let offset = ((s0 - s2) / (2.0 * denom)).clamp(-0.5, 0.5);
            return (lo + best_local) as f64 + offset;
        }
    }
    (lo + best_local) as f64
}
