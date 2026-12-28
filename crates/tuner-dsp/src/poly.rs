//! Prior-guided multi-rate polyphonic tuner with phase-advance refinement,
//! wound-string inharmonicity compensation, and low-to-high harmonic de-collision.

use crate::fft::{LowpassBiquad, SpectralBand};
use crate::yin::{YinDetector, match_nearest_target};
use crate::{
    ActiveTunerView, MAX_PARTIALS, MAX_STRINGS, MonoPitchReading, PolyStringReading,
    PolyTunerSnapshot, StringTarget, TunerMode, default_guitar_targets,
    default_inharmonicity_b_for_hz, pitch_relative_to_a4,
};

const MIN_SIGNAL_RMS: f32 = 0.0022;
const LOW_BAND_MAX_HZ: f64 = 1100.0;
const BUTTERWORTH_Q1: f64 = 0.541_196_10;
const BUTTERWORTH_Q2: f64 = 1.306_562_96;
const EMA_ALPHA_ACQUIRE: f64 = 0.38;
const EMA_ALPHA_FINE: f64 = 0.16;
const EMA_ALPHA_FAST: f64 = 0.44;
const POLY_HOLD_SECONDS: f64 = 0.90;
const UNISON_MASK_CENTS: f64 = 35.0;
const COLLISION_REL_TOL: f64 = 0.022; // ~38 cents between two spectral partials
const MAX_LOWER_COLLISION_HARMONIC: f64 = 14.0;
const PARTIAL_SNR_THRESHOLD: f64 = 2.6;
const GHOST_RATIO_THRESHOLD: f64 = 1.40; // >= 2x predicted lower-string overtone power
const GHOST_FREQ_DIVERGE_CENTS: f64 = 6.5;
const K1_ANCHOR_MIN_HZ: f64 = 145.0;
const K1_ANCHOR_CORRIDOR_CENTS: f64 = 18.0;
const MID_DECAY_SPIKE_CENTS: f64 = 18.0;

#[expect(
    clippy::struct_excessive_bools,
    reason = "Compact per-partial classification flags stored in pre-allocated scratch buffer"
)]
#[derive(Clone, Copy, Default)]
struct PartialObs {
    k: u32,
    inst_hz: f64,
    mag: f64,
    snr: f64,
    collides_lower: bool,
    beats_lower_envelope: bool,
    excess_ratio: f64,
    collides_other_target: bool,
    use_low: bool,
}

#[derive(Clone, Copy, Default)]
struct ActiveLowerModel {
    active: bool,
    target_hz: f64,
    base_hz: f64,
    inharmonicity_b: f64,
    /// Estimated log-log spectral envelope `ln(mag) = intercept + slope * ln(k)`.
    intercept: f64,
    slope: f64,
    has_envelope: bool,
    partial_mags: [f64; MAX_PARTIALS + 1],
    tail_mag: f64,
}

impl ActiveLowerModel {
    #[inline]
    fn predict_mag(&self, freq_hz: f64) -> f64 {
        let ratio = freq_hz / self.base_hz.max(1.0);
        let h_idx = ratio.round() as usize;
        if (1..=MAX_PARTIALS).contains(&h_idx) {
            if self.partial_mags[h_idx] > 0.0 {
                return self.partial_mags[h_idx];
            }
            let lo = (1..h_idx).rev().find(|&k| self.partial_mags[k] > 0.0);
            let hi = ((h_idx + 1)..=MAX_PARTIALS).find(|&k| self.partial_mags[k] > 0.0);
            match (lo, hi) {
                (Some(lk), Some(hk)) => {
                    let t = (h_idx - lk) as f64 / (hk - lk) as f64;
                    let linear = self.partial_mags[lk] * (1.0 - t) + self.partial_mags[hk] * t;
                    if hk <= 6 && self.partial_mags[hk] > self.partial_mags[lk] {
                        return linear.max(self.partial_mags[hk] * 0.92);
                    }
                    return linear;
                }
                (Some(lk), None) => {
                    return self.partial_mags[lk] * (lk as f64 / h_idx as f64).powf(1.2);
                }
                (None, Some(hk)) => {
                    return self.partial_mags[hk];
                }
                (None, None) => {}
            }
        }
        if ratio > MAX_PARTIALS as f64 {
            return self.tail_mag * ((MAX_PARTIALS as f64) / ratio).powi(3);
        }
        if self.has_envelope && ratio >= 1.0 {
            return (self.intercept + self.slope * ratio.ln()).exp();
        }
        0.0
    }
}

#[derive(Clone, Copy, Default)]
struct StringSmoothState {
    active: bool,
    freq_hz: f64,
    hold_frames: u32,
    stable_hops: u8,
    hist: [f64; 5],
    hist_len: u8,
    hist_pos: u8,
    last_level: f32,
    last_confidence: f32,
}

impl StringSmoothState {
    const fn reset_history(&mut self, hz: f64) {
        self.hist = [hz; 5];
        self.hist_len = 1;
        self.hist_pos = 1;
    }

    fn push_and_median(&mut self, hz: f64) -> f64 {
        let pos = usize::from(self.hist_pos) % 5;
        self.hist[pos] = hz;
        self.hist_pos = ((pos + 1) % 5) as u8;
        if self.hist_len < 5 {
            self.hist_len += 1;
        }
        let n = usize::from(self.hist_len);
        let mut sorted = self.hist;
        sorted[..n].sort_by(f64::total_cmp);
        sorted[n / 2]
    }
}

/// Pure-Rust streaming polyphonic + chromatic tuner.
///
/// Zero heap allocations occur inside [`PolyTuner::push_samples`].
pub struct PolyTuner {
    sample_rate: f64,
    decim_factor: usize,
    decim_count: usize,
    hop_samples: usize,
    hop_count: usize,
    hop_seconds: f64,
    lp1: LowpassBiquad,
    lp2: LowpassBiquad,
    full_band: SpectralBand,
    low_band: SpectralBand,
    mono_ring: Vec<f32>,
    mono_ordered: Vec<f32>,
    mono_pos: usize,
    yin: YinDetector,

    targets: Vec<StringTarget>,
    sorted_indices: Vec<usize>,
    unison_masked: Vec<bool>,
    a4_hz: f64,
    mode: TunerMode,

    smooth: Vec<StringSmoothState>,
    lower_models: Vec<ActiveLowerModel>,
    active_partials_scratch: Vec<PartialObs>,
    cand_freqs_scratch: Vec<f64>,
    weighted_f0_scratch: Vec<(f64, f64)>,
    mono_partials_scratch: Vec<(u32, f64, f64)>,

    rms_acc_sq: f64,
    peak_acc: f32,
    rms_acc_n: usize,
    prev_win_rms: f32,
    active_signal_samples: usize,
    since_attack_samples: usize,
    mono_tracked_midi: i32,
    mono_tracked_b: f64,
    mono_b_initialized: bool,
    poly_hold_sec: f64,
    poly_confirm_hops: u8,
    current_view: ActiveTunerView,
    snapshot: PolyTunerSnapshot,
}

impl PolyTuner {
    /// Creates a new [`PolyTuner`] pre-allocated for `sample_rate` with default 6-string guitar targets.
    pub fn new(sample_rate: f64) -> Self {
        let sr = if sample_rate.is_finite() {
            sample_rate.clamp(8000.0, 192_000.0)
        } else {
            48_000.0
        };
        let decim_factor = ((sr / 3000.0).round() as usize).max(1);
        let low_sr = sr / decim_factor as f64;
        let aa_cutoff = (low_sr * 0.42).min(1260.0);
        let hop_low = ((low_sr * 0.015).round() as usize).max(16);
        let hop_full = hop_low * decim_factor;
        let full_win = if sr > 64_000.0 { 8192 } else { 4096 };
        let mono_win = ((sr * 0.125).round() as usize).clamp(4096, 16_384);

        let targets = default_guitar_targets();
        let n_targets = targets.len();
        let mut tuner = Self {
            sample_rate: sr,
            decim_factor,
            decim_count: 0,
            hop_samples: hop_full,
            hop_count: 0,
            hop_seconds: hop_full as f64 / sr,
            lp1: LowpassBiquad::new(aa_cutoff, sr, BUTTERWORTH_Q1),
            lp2: LowpassBiquad::new(aa_cutoff, sr, BUTTERWORTH_Q2),
            full_band: SpectralBand::new(sr, full_win, full_win, hop_full),
            low_band: SpectralBand::new(low_sr, 1024, 4096, hop_low),
            mono_ring: vec![0.0; mono_win],
            mono_ordered: vec![0.0; mono_win],
            mono_pos: 0,
            yin: YinDetector::new(mono_win, sr),
            targets,
            sorted_indices: Vec::with_capacity(MAX_STRINGS),
            unison_masked: vec![false; MAX_STRINGS],
            a4_hz: 440.0,
            mode: TunerMode::Auto,
            smooth: vec![StringSmoothState::default(); MAX_STRINGS],
            lower_models: vec![ActiveLowerModel::default(); MAX_STRINGS],
            active_partials_scratch: Vec::with_capacity(MAX_PARTIALS * 2),
            cand_freqs_scratch: Vec::with_capacity(64),
            weighted_f0_scratch: Vec::with_capacity(MAX_PARTIALS * 2),
            mono_partials_scratch: Vec::with_capacity(12),
            rms_acc_sq: 0.0,
            peak_acc: 0.0,
            rms_acc_n: 0,
            prev_win_rms: 0.0,
            active_signal_samples: 0,
            since_attack_samples: 0,
            mono_tracked_midi: -1,
            mono_tracked_b: 0.0,
            mono_b_initialized: false,
            poly_hold_sec: 0.0,
            poly_confirm_hops: 0,
            current_view: ActiveTunerView::Poly,
            snapshot: PolyTunerSnapshot::empty(n_targets, TunerMode::Auto),
        };
        tuner.rebuild_target_metadata();
        tuner
    }

    pub const fn sample_rate(&self) -> f64 {
        self.sample_rate
    }

    pub const fn string_count(&self) -> usize {
        self.targets.len()
    }

    /// Rebuilds the internal buffers only if `sample_rate` changed meaningfully.
    pub fn set_sample_rate(&mut self, sample_rate: f64) {
        if !sample_rate.is_finite() {
            return;
        }
        let sr = sample_rate.clamp(8000.0, 192_000.0);
        if (sr - self.sample_rate).abs() < 1.0 {
            return;
        }
        let targets = self.targets.clone();
        let a4 = self.a4_hz;
        let mode = self.mode;
        *self = Self::new(sr);
        self.configure(&targets, a4, mode);
    }

    /// Updates target strings (`1..=12`), concert reference `a4_hz` (`400..=480`), and tuner mode.
    pub fn configure(&mut self, targets: &[StringTarget], a4_hz: f64, mode: TunerMode) {
        self.a4_hz = if a4_hz.is_finite() {
            a4_hz.clamp(400.0, 480.0)
        } else {
            440.0
        };
        self.mode = mode;
        self.targets.clear();
        if targets.is_empty() {
            self.targets.extend(default_guitar_targets());
        } else {
            for &t in targets.iter().take(MAX_STRINGS) {
                self.targets.push(t.sanitized());
            }
        }
        self.rebuild_target_metadata();
        self.snapshot
            .strings
            .resize(self.targets.len(), PolyStringReading::default());
        for slot in &mut self.smooth {
            *slot = StringSmoothState::default();
        }
        self.mono_tracked_midi = -1;
        self.mono_tracked_b = 0.0;
        self.mono_b_initialized = false;
        self.current_view = match mode {
            TunerMode::Chromatic => ActiveTunerView::Chromatic,
            TunerMode::Auto | TunerMode::Poly => ActiveTunerView::Poly,
        };
    }

    fn rebuild_target_metadata(&mut self) {
        self.sorted_indices.clear();
        for i in 0..self.targets.len() {
            self.sorted_indices.push(i);
        }
        self.sorted_indices.sort_by(|&a, &b| {
            self.targets[a]
                .target_hz
                .total_cmp(&self.targets[b].target_hz)
        });

        self.unison_masked.fill(false);
        for i in 0..self.targets.len() {
            for j in (i + 1)..self.targets.len() {
                let fa = self.targets[i].target_hz;
                let fb = self.targets[j].target_hz;
                if (1200.0 * (fa / fb).log2()).abs() < UNISON_MASK_CENTS {
                    self.unison_masked[i] = true;
                    self.unison_masked[j] = true;
                }
            }
        }
    }

    /// Clears circular buffers, phase history, smoothing, and active detections.
    pub fn reset(&mut self) {
        self.lp1.reset();
        self.lp2.reset();
        self.full_band.reset();
        self.low_band.reset();
        self.mono_ring.fill(0.0);
        self.mono_ordered.fill(0.0);
        self.mono_pos = 0;
        self.decim_count = 0;
        self.hop_count = 0;
        self.rms_acc_sq = 0.0;
        self.peak_acc = 0.0;
        self.rms_acc_n = 0;
        self.prev_win_rms = 0.0;
        self.active_signal_samples = 0;
        self.since_attack_samples = 0;
        self.mono_tracked_midi = -1;
        self.mono_tracked_b = 0.0;
        self.mono_b_initialized = false;
        self.poly_hold_sec = 0.0;
        self.poly_confirm_hops = 0;
        for s in &mut self.smooth {
            *s = StringSmoothState::default();
        }
        self.snapshot = PolyTunerSnapshot::empty(self.targets.len(), self.mode);
    }

    /// Pushes mono Dry DI samples into the dual-band buffers.
    /// Returns `Some(&PolyTunerSnapshot)` whenever an exact analysis hop completes (~15 ms).
    pub fn push_samples(&mut self, samples: &[f32]) -> Option<&PolyTunerSnapshot> {
        let mut produced = false;
        let mono_len = self.mono_ring.len();
        for &s in samples {
            let clean = if s.is_finite() { s } else { 0.0 };
            let sf = f64::from(clean);
            self.rms_acc_sq += sf * sf;
            let abs_s = clean.abs();
            if abs_s > self.peak_acc {
                self.peak_acc = abs_s;
            }
            self.rms_acc_n += 1;

            self.full_band.push_sample(clean);
            self.mono_ring[self.mono_pos] = clean;
            self.mono_pos += 1;
            if self.mono_pos >= mono_len {
                self.mono_pos = 0;
            }

            let filtered = self.lp2.process(self.lp1.process(sf));
            self.decim_count += 1;
            if self.decim_count >= self.decim_factor {
                self.decim_count = 0;
                self.low_band.push_sample(filtered as f32);
            }

            self.hop_count += 1;
            if self.hop_count >= self.hop_samples {
                self.hop_count = 0;
                self.analyze_hop();
                produced = true;
            }
        }
        produced.then_some(&self.snapshot)
    }

    /// Returns the most recently computed snapshot.
    pub const fn snapshot(&self) -> &PolyTunerSnapshot {
        &self.snapshot
    }

    #[expect(
        clippy::too_many_lines,
        reason = "Coordinates RMS gate, dual-band FFT/YIN hop, string solver loop, and auto-view state"
    )]
    fn analyze_hop(&mut self) {
        let rms = if self.rms_acc_n > 0 {
            (self.rms_acc_sq / self.rms_acc_n as f64).sqrt() as f32
        } else {
            0.0
        };
        let peak = self.peak_acc;
        self.rms_acc_sq = 0.0;
        self.peak_acc = 0.0;
        self.rms_acc_n = 0;

        self.snapshot.rms = rms;
        self.snapshot.peak = peak;

        // Compute ordered mono window for YIN and overall RMS gate check.
        let mono_len = self.mono_ring.len();
        let tail = mono_len - self.mono_pos;
        self.mono_ordered[..tail].copy_from_slice(&self.mono_ring[self.mono_pos..]);
        self.mono_ordered[tail..].copy_from_slice(&self.mono_ring[..self.mono_pos]);

        let mut win_sum_sq = 0.0_f64;
        for &x in &self.mono_ordered {
            let xf = f64::from(x);
            win_sum_sq += xf * xf;
        }
        let win_rms = (win_sum_sq / mono_len as f64).sqrt() as f32;

        if win_rms < MIN_SIGNAL_RMS {
            self.full_band.invalidate_phase();
            self.low_band.invalidate_phase();
            self.prev_win_rms = 0.0;
            self.active_signal_samples = 0;
            self.since_attack_samples = 0;
            self.mono_tracked_midi = -1;
            self.mono_tracked_b = 0.0;
            self.mono_b_initialized = false;
            self.poly_confirm_hops = 0;
            self.snapshot.mono = None;
            for (i, reading) in self.snapshot.strings.iter_mut().enumerate() {
                reading.active = false;
                reading.level = 0.0;
                reading.confidence = 0.0;
                reading.masked = self.unison_masked[i];
                self.smooth[i] = StringSmoothState::default();
            }
            self.poly_hold_sec = (self.poly_hold_sec - self.hop_seconds).max(0.0);
            if self.mode != TunerMode::Auto {
                self.current_view = match self.mode {
                    TunerMode::Chromatic => ActiveTunerView::Chromatic,
                    TunerMode::Auto | TunerMode::Poly => ActiveTunerView::Poly,
                };
            }
            self.snapshot.active_view = self.current_view;
            return;
        }

        // Advance both spectral bands and run YIN in parallel.
        self.full_band.compute();
        self.low_band.compute();
        let raw_mono = self.yin.detect(
            &self.mono_ordered,
            MIN_SIGNAL_RMS,
            self.a4_hz,
            &self.targets,
        );

        // Solve configured strings in ascending target_hz order with harmonic peeling.
        for model in &mut self.lower_models {
            *model = ActiveLowerModel::default();
        }
        let mut active_count = 0usize;
        let mut global_max_mag = 1e-6_f64;
        for &m in &self.full_band.mag {
            if m > global_max_mag {
                global_max_mag = m;
            }
        }
        for &m in &self.low_band.mag {
            if m > global_max_mag {
                global_max_mag = m;
            }
        }

        let prev_active_samples = self.active_signal_samples;
        self.active_signal_samples = self.active_signal_samples.saturating_add(self.hop_samples);
        let settled_samples = self.low_band.win_size.saturating_mul(self.decim_factor);
        let just_settled =
            prev_active_samples < settled_samples && self.active_signal_samples >= settled_samples;

        let is_reattack =
            self.prev_win_rms > 0.0 && win_rms > self.prev_win_rms * 2.2 && win_rms > 0.015;
        if is_reattack {
            self.since_attack_samples = 0;
        } else {
            self.since_attack_samples = self.since_attack_samples.saturating_add(self.hop_samples);
        }
        let low_settled = self.active_signal_samples >= settled_samples
            && self.since_attack_samples >= (settled_samples * 3) / 4;

        let is_fresh_attack = win_rms > self.prev_win_rms * 1.35;
        self.prev_win_rms = win_rms;

        let mono = raw_mono.map(|m| self.refine_mono_reading(m, global_max_mag, low_settled));
        self.snapshot.mono = mono;

        let has_bass_target = self
            .sorted_indices
            .first()
            .is_some_and(|&idx| self.targets[idx].target_hz < K1_ANCHOR_MIN_HZ);
        let band_settled = if has_bass_target {
            low_settled
        } else {
            self.active_signal_samples >= self.full_band.win_size
        };

        let sorted_len = self.sorted_indices.len();
        for pos in 0..sorted_len {
            let s_idx = self.sorted_indices[pos];
            let target = self.targets[s_idx];
            let reading = self.evaluate_string(
                s_idx,
                target,
                pos,
                global_max_mag,
                just_settled,
                is_fresh_attack,
                band_settled,
            );
            if reading.active {
                active_count += 1;
            }
            self.snapshot.strings[s_idx] = reading;
        }

        // Auto Poly <-> Chromatic view classifier with window-fill transient guard, 2-hop onset
        // debounce, and post-strum hold.
        self.current_view = match self.mode {
            TunerMode::Poly => ActiveTunerView::Poly,
            TunerMode::Chromatic => ActiveTunerView::Chromatic,
            TunerMode::Auto => {
                if self.active_signal_samples < settled_samples {
                    self.poly_confirm_hops = 0;
                    if mono.is_some_and(|m| m.clarity >= 0.90) {
                        ActiveTunerView::Chromatic
                    } else if active_count >= 2 {
                        ActiveTunerView::Poly
                    } else {
                        self.current_view
                    }
                } else if active_count >= 2 {
                    self.poly_confirm_hops = self.poly_confirm_hops.saturating_add(1);
                    if self.poly_confirm_hops >= 2 {
                        self.poly_hold_sec = POLY_HOLD_SECONDS;
                        ActiveTunerView::Poly
                    } else if mono.is_some() && self.poly_hold_sec <= 0.0 {
                        ActiveTunerView::Chromatic
                    } else {
                        self.current_view
                    }
                } else {
                    self.poly_confirm_hops = 0;
                    self.poly_hold_sec = (self.poly_hold_sec - self.hop_seconds).max(0.0);
                    if self.poly_hold_sec > 0.0 && mono.is_none() {
                        ActiveTunerView::Poly
                    } else if mono.is_some() && self.poly_hold_sec <= 0.0 {
                        ActiveTunerView::Chromatic
                    } else {
                        self.current_view
                    }
                }
            }
        };
        self.snapshot.active_view = self.current_view;
    }

    #[expect(
        clippy::too_many_lines,
        reason = "Cohesive monophonic harmonic stiffness estimator and perceptual pitch refiner"
    )]
    fn refine_mono_reading(
        &mut self,
        raw_mono: MonoPitchReading,
        global_max_mag: f64,
        low_settled: bool,
    ) -> MonoPitchReading {
        let (ref_hz, b_prior) = usize::try_from(raw_mono.matched_string)
            .ok()
            .and_then(|idx| self.targets.get(idx))
            .map_or_else(
                || {
                    (
                        raw_mono.frequency,
                        default_inharmonicity_b_for_hz(raw_mono.frequency),
                    )
                },
                |t| (t.target_hz, t.inharmonicity_b),
            );

        if raw_mono.midi_note != self.mono_tracked_midi {
            self.mono_tracked_midi = raw_mono.midi_note;
            self.mono_tracked_b = b_prior;
            self.mono_b_initialized = false;
        }

        let k_ref = StringTarget::perceptual_k_ref(ref_hz);
        let b_search = self.mono_tracked_b;

        self.mono_partials_scratch.clear();
        let mut max_mag = 0.0_f64;
        for k in 1..=10u32 {
            let kf = f64::from(k);
            let stretch = ((1.0 + b_search * kf * kf) / (1.0 + b_search * k_ref * k_ref)).sqrt();
            let pred_hz = kf * raw_mono.frequency * stretch;
            if !low_settled && pred_hz < 160.0 {
                continue;
            }
            let use_low = low_settled && self.prefer_low_band(pred_hz);
            let band = if use_low {
                &self.low_band
            } else {
                &self.full_band
            };
            if pred_hz >= band.sample_rate * 0.44 {
                break;
            }
            let half_bw = (pred_hz * 0.022).max(band.bin_hz * 1.5);
            let Some((_, inst_hz, mag)) =
                band.peak_in_range(pred_hz - half_bw, pred_hz + half_bw, false)
            else {
                continue;
            };
            let floor = Self::local_noise_floor(band, pred_hz, global_max_mag);
            let snr = mag / floor.max(1e-7);
            if snr >= PARTIAL_SNR_THRESHOLD && (1200.0 * (inst_hz / pred_hz).log2()).abs() <= 32.0 {
                if mag > max_mag {
                    max_mag = mag;
                }
                self.mono_partials_scratch.push((k, inst_hz, mag));
            }
        }

        if max_mag <= 1e-9 || self.mono_partials_scratch.is_empty() {
            return raw_mono;
        }
        let mag_cutoff = max_mag * 0.06;
        self.mono_partials_scratch
            .retain(|&(_, _, mag)| mag >= mag_cutoff);
        if self.mono_partials_scratch.is_empty() {
            return raw_mono;
        }

        let f_est = if self.mono_partials_scratch.len() == 1 && self.mono_partials_scratch[0].0 == 1
        {
            self.mono_partials_scratch[0].1
        } else {
            if low_settled && self.mono_partials_scratch.len() >= 3 {
                let mut sw = 0.0_f64;
                let mut sx = 0.0_f64;
                let mut sy = 0.0_f64;
                let mut sxx = 0.0_f64;
                let mut sxy = 0.0_f64;
                let mut min_k = u32::MAX;
                let mut max_k = 0u32;
                for &(k, inst_hz, mag) in &self.mono_partials_scratch {
                    let kf = f64::from(k);
                    let w = mag / max_mag;
                    let x = kf * kf;
                    let y = (inst_hz / kf).powi(2);
                    sw += w;
                    sx += w * x;
                    sy += w * y;
                    sxx += w * x * x;
                    sxy += w * x * y;
                    if k < min_k {
                        min_k = k;
                    }
                    if k > max_k {
                        max_k = k;
                    }
                }
                let span_k2 = max_k
                    .saturating_mul(max_k)
                    .saturating_sub(min_k.saturating_mul(min_k));
                let det = sw * sxx - sx.powi(2);
                if span_k2 >= 15 && det > 1e-6 {
                    let a0 = (sy * sxx - sx * sxy) / det;
                    let a1 = (sw * sxy - sx * sy) / det;
                    if a0 > 100.0 {
                        let b_ols = (a1 / a0).clamp(0.0, 0.0015);
                        let w_data = (f64::from(span_k2) / 14.0).powi(2);
                        let b_ridge = (w_data * b_ols + b_prior) / (w_data + 1.0);
                        if self.mono_b_initialized {
                            self.mono_tracked_b = self.mono_tracked_b * 0.75 + b_ridge * 0.25;
                        } else {
                            self.mono_tracked_b = b_ridge;
                            self.mono_b_initialized = true;
                        }
                    }
                }
            }

            let active_b = self.mono_tracked_b;
            self.weighted_f0_scratch.clear();
            for &(k, inst_hz, mag) in &self.mono_partials_scratch {
                let kf = f64::from(k);
                let fp = (inst_hz / kf)
                    * ((1.0 + active_b * k_ref * k_ref) / (1.0 + active_b * kf * kf)).sqrt();
                let w = (mag / max_mag).sqrt();
                self.weighted_f0_scratch.push((fp, w));
            }
            weighted_trimmed_mean(&mut self.weighted_f0_scratch, raw_mono.frequency)
        };

        if !f_est.is_finite() || (1200.0 * (f_est / raw_mono.frequency).log2()).abs() > 45.0 {
            return raw_mono;
        }

        let (midi_note, cents, _) = pitch_relative_to_a4(f_est, self.a4_hz);
        let (matched_string, target_cents) = match_nearest_target(f_est, cents, &self.targets);
        MonoPitchReading {
            midi_note,
            frequency: (f_est * 100.0).round() / 100.0,
            cents: (cents * 100.0).round() / 100.0,
            clarity: raw_mono.clarity,
            matched_string,
            target_cents: (target_cents * 100.0).round() / 100.0,
        }
    }

    #[expect(
        clippy::too_many_arguments,
        clippy::too_many_lines,
        reason = "Cohesive single-string harmonic comb, ghost-suppression, and peeling step"
    )]
    fn evaluate_string(
        &mut self,
        s_idx: usize,
        target: StringTarget,
        sorted_pos: usize,
        global_max_mag: f64,
        just_settled: bool,
        is_fresh_attack: bool,
        band_settled: bool,
    ) -> PolyStringReading {
        if !band_settled {
            let prev = &mut self.smooth[s_idx];
            if prev.active && prev.hold_frames < 18 {
                prev.hold_frames = prev.hold_frames.saturating_add(1);
                let coast_hz = prev.freq_hz;
                let cents = (1200.0 * (coast_hz / target.target_hz).log2()) as f32;
                return PolyStringReading {
                    active: true,
                    cents: (cents * 100.0).round() / 100.0,
                    frequency: (coast_hz * 100.0).round() / 100.0,
                    confidence: prev.last_confidence,
                    level: prev.last_level,
                    masked: self.unison_masked[s_idx],
                };
            }
            return PolyStringReading {
                active: false,
                cents: 0.0,
                frequency: 0.0,
                confidence: 0.0,
                level: 0.0,
                masked: self.unison_masked[s_idx],
            };
        }

        let capture_ratio = 2.0_f64.powf(f64::from(target.capture_cents) / 1200.0);
        let lo_f0 = target.target_hz / capture_ratio;
        let hi_f0 = target.target_hz * capture_ratio;

        // Surgical k=1 fundamental anchor corridor for mid/treble strings: prevents upper
        // partials (k=4..8) from latching onto lower strings' 7th/9th/11th/13th overtones
        // while still tracking genuinely detuned strings anywhere inside ±capture_cents.
        let mut eff_lo_f0 = lo_f0;
        let mut eff_hi_f0 = hi_f0;
        if target.target_hz >= K1_ANCHOR_MIN_HZ {
            let band1 = if self.prefer_low_band(target.target_hz) {
                &self.low_band
            } else {
                &self.full_band
            };
            let raw_min = (global_max_mag * 0.03).max(0.0004);
            let mut lower_k1_pred = 0.0_f64;
            for lower in self.lower_models.iter().take(sorted_pos) {
                if !lower.active {
                    continue;
                }
                let h_int = (target.target_hz / lower.base_hz).round();
                if (1.0..=MAX_LOWER_COLLISION_HARMONIC).contains(&h_int) {
                    let l_hz = StringTarget {
                        target_hz: lower.target_hz,
                        inharmonicity_b: lower.inharmonicity_b,
                        capture_cents: 75.0,
                    }
                    .stretched_partial_hz(lower.base_hz, h_int as u32);
                    if (target.target_hz - l_hz).abs() / target.target_hz.max(1.0)
                        <= COLLISION_REL_TOL
                    {
                        lower_k1_pred += lower.predict_mag(l_hz);
                    }
                }
            }
            let min_k1_anchor = raw_min.max(lower_k1_pred * 1.35);
            let k1_anchor_f0 = band1
                .peak_in_range(
                    target.stretched_partial_hz(lo_f0, 1),
                    target.stretched_partial_hz(hi_f0, 1),
                    false,
                )
                .filter(|&(_, _, m)| m >= min_k1_anchor)
                .map(|(_, f, _)| target.fundamental_from_partial(f, 1));
            if let Some(anchor_hz) = k1_anchor_f0 {
                let corridor = 2.0_f64.powf(K1_ANCHOR_CORRIDOR_CENTS / 1200.0);
                let c_lo = (anchor_hz / corridor).max(lo_f0);
                let c_hi = (anchor_hz * corridor).min(hi_f0);
                if c_lo < c_hi {
                    eff_lo_f0 = c_lo;
                    eff_hi_f0 = c_hi;
                }
            }
        }

        // Collect candidate fundamental estimates from peaks near each partial k = 1..=MAX_PARTIALS.
        self.cand_freqs_scratch.clear();
        self.cand_freqs_scratch
            .push(target.target_hz.clamp(eff_lo_f0, eff_hi_f0));

        // Always evaluate the active YIN mono reading as a candidate if it lies inside capture.
        if let Some(mono) = self.snapshot.mono
            && mono.frequency >= eff_lo_f0
            && mono.frequency <= eff_hi_f0
        {
            self.cand_freqs_scratch.push(mono.frequency);
        }

        // Also seed with the previous frame's smoothed frequency for tracking continuity.
        let prev_smooth = self.smooth[s_idx];
        if prev_smooth.active
            && prev_smooth.freq_hz >= eff_lo_f0
            && prev_smooth.freq_hz <= eff_hi_f0
        {
            self.cand_freqs_scratch.push(prev_smooth.freq_hz);
        }

        for k in 1..=(MAX_PARTIALS as u32) {
            let p_lo = target.stretched_partial_hz(eff_lo_f0, k);
            let p_hi = target.stretched_partial_hz(eff_hi_f0, k);
            let use_low = self.prefer_low_band(target.stretched_partial_hz(target.target_hz, k));
            let band = if use_low {
                &self.low_band
            } else {
                &self.full_band
            };
            if p_hi >= band.sample_rate * 0.45 {
                break;
            }
            if let Some((_, inst_hz, _)) = band.peak_in_range(p_lo, p_hi, true) {
                let f0 = target.fundamental_from_partial(inst_hz, k);
                if f0 >= eff_lo_f0 && f0 <= eff_hi_f0 {
                    self.cand_freqs_scratch.push(f0);
                }
            }
        }

        // Pick the candidate with the strongest unmasked harmonic-comb SNR score.
        let mut best_f0 = target.target_hz.clamp(eff_lo_f0, eff_hi_f0);
        let mut best_score = 0.0_f64;
        for i in 0..self.cand_freqs_scratch.len() {
            let cand = self.cand_freqs_scratch[i];
            let score = self.score_candidate(s_idx, target, cand, sorted_pos, global_max_mag);
            if score > best_score {
                best_score = score;
                best_f0 = cand;
            }
        }

        // Gather partial observations around the winning fundamental estimate.
        self.active_partials_scratch.clear();
        let mut uncollided_slots = 0usize;
        let mut uncollided_count = 0usize;
        let mut max_uncollided_snr = 0.0_f64;
        let mut clean_target_count = 0usize;
        let mut total_energy = 0.0_f64;
        let mut uncollided_energy = 0.0_f64;
        let mut envelope_ghost_evidence = 0usize;
        let mut has_lower_collision = false;
        let mut raw_k1_mag = 0.0_f64;
        let mut raw_k2_mag = 0.0_f64;

        for k in 1..=(MAX_PARTIALS as u32) {
            let expected_hz = target.stretched_partial_hz(best_f0, k);
            let use_low = self.prefer_low_band(expected_hz);
            let band = if use_low {
                &self.low_band
            } else {
                &self.full_band
            };
            if expected_hz >= band.sample_rate * 0.45 {
                break;
            }
            // Check collisions against already-solved active lower strings BEFORE peak_in_range
            // so silent uncollided slots (e.g. A#3 k=5..8, D#4 k=4..8 on solo bass plucks) are counted.
            let mut collides_lower = false;
            let mut sum_pred_sq = 0.0_f64;
            let mut sum_pred_linear = 0.0_f64;
            let mut lower_partial_hzs = [0.0_f64; MAX_STRINGS];
            let mut lower_partial_count = 0usize;
            for lower in self.lower_models.iter().take(sorted_pos) {
                if !lower.active {
                    continue;
                }
                let h_f = expected_hz / lower.base_hz;
                let h_int = h_f.round();
                if (1.0..=MAX_LOWER_COLLISION_HARMONIC).contains(&h_int) {
                    let h_u32 = h_int as u32;
                    let lower_partial_hz = StringTarget {
                        target_hz: lower.target_hz,
                        inharmonicity_b: lower.inharmonicity_b,
                        capture_cents: 75.0,
                    }
                    .stretched_partial_hz(lower.base_hz, h_u32);
                    let rel_diff = (expected_hz - lower_partial_hz).abs() / expected_hz.max(1.0);
                    if rel_diff <= COLLISION_REL_TOL {
                        collides_lower = true;
                        has_lower_collision = true;
                        let pred = lower.predict_mag(lower_partial_hz);
                        sum_pred_sq += pred * pred;
                        sum_pred_linear += pred;
                        if lower_partial_count < lower_partial_hzs.len() {
                            lower_partial_hzs[lower_partial_count] = lower_partial_hz;
                            lower_partial_count += 1;
                        }
                    }
                }
            }
            if !collides_lower && expected_hz <= 1750.0 {
                uncollided_slots += 1;
            }
            let win_bin_hz = band.sample_rate / band.win_size as f64;
            let half_bw = (expected_hz * 0.016).max(band.bin_hz * 1.1);
            let Some((_, raw_inst_hz, raw_mag)) =
                band.peak_in_range(expected_hz - half_bw, expected_hz + half_bw, false)
            else {
                continue;
            };
            let floor = Self::local_noise_floor(band, expected_hz, global_max_mag);
            let snr_raw = raw_mag / floor.max(1e-7);
            if snr_raw >= PARTIAL_SNR_THRESHOLD
                && (1200.0 * (raw_inst_hz / expected_hz).log2()).abs() <= 15.0
            {
                if k == 1 && raw_mag > raw_k1_mag {
                    raw_k1_mag = raw_mag;
                } else if k == 2 && raw_mag > raw_k2_mag {
                    raw_k2_mag = raw_mag;
                }
            }
            let res_peak = band.peak_in_range(expected_hz - half_bw, expected_hz + half_bw, true);
            let (res_inst_hz, res_mag) = res_peak.map_or((raw_inst_hz, 0.0), |(_, f, m)| (f, m));
            let snr_res = res_mag / floor.max(1e-7);
            let collides_other_target =
                self.partial_collides_other_target(s_idx, expected_hz, win_bin_hz);

            let mut min_freq_div_cents = f64::INFINITY;
            for &lower_partial_hz in &lower_partial_hzs[..lower_partial_count] {
                let div_c = (1200.0 * (raw_inst_hz / lower_partial_hz).log2()).abs();
                if div_c < min_freq_div_cents {
                    min_freq_div_cents = div_c;
                }
            }
            let predicted_lower = sum_pred_sq.sqrt();
            let envelope_floor =
                (sum_pred_linear * 1.18).max(predicted_lower * GHOST_RATIO_THRESHOLD);

            if collides_lower {
                // Overtone ghost guard: either raw magnitude strongly exceeds the coherent
                // constructive-beating lower-string overtone envelope, or its instantaneous frequency diverges.
                let beats_envelope = predicted_lower <= 1e-7 || raw_mag >= envelope_floor;
                let beats_freq = min_freq_div_cents >= GHOST_FREQ_DIVERGE_CENTS
                    && snr_res >= PARTIAL_SNR_THRESHOLD
                    && raw_mag >= sum_pred_linear * 0.98;
                let is_env_beat = beats_envelope && snr_raw >= PARTIAL_SNR_THRESHOLD;
                if is_env_beat || beats_freq {
                    if is_env_beat {
                        envelope_ghost_evidence += 1;
                    }
                    total_energy += raw_mag;
                    if !collides_other_target {
                        clean_target_count += 1;
                    }
                    self.active_partials_scratch.push(PartialObs {
                        k,
                        inst_hz: raw_inst_hz,
                        mag: raw_mag,
                        snr: snr_raw,
                        collides_lower: true,
                        beats_lower_envelope: is_env_beat,
                        excess_ratio: raw_mag / envelope_floor.max(1e-7),
                        collides_other_target,
                        use_low,
                    });
                }
            } else if snr_res >= PARTIAL_SNR_THRESHOLD
                && (1200.0 * (res_inst_hz / expected_hz).log2()).abs() <= 18.0
            {
                uncollided_count += 1;
                if snr_res > max_uncollided_snr {
                    max_uncollided_snr = snr_res;
                }
                uncollided_energy += raw_mag;
                total_energy += raw_mag;
                if !collides_other_target {
                    clean_target_count += 1;
                }
                self.active_partials_scratch.push(PartialObs {
                    k,
                    inst_hz: res_inst_hz,
                    mag: raw_mag,
                    snr: snr_res,
                    collides_lower: false,
                    beats_lower_envelope: true,
                    excess_ratio: 2.0,
                    collides_other_target,
                    use_low,
                });
            }
        }

        // Acceptance criteria:
        // - Every active string MUST show its pre-peel fundamental (`k = 1`, or `k = 2` on
        //   sub-145 Hz bass strings whose fundamental is often weaker than the 2nd harmonic).
        // - Strings whose fundamental collides with a lower string (e.g. B3 = 3*E2, E4 = 4*E2)
        //   must pass the ghost-suppression check instead of firing on the lower string's overtones.
        let min_energy = (global_max_mag * 0.035).max(0.0005);
        let min_anchor_mag = (global_max_mag * 0.03).max(0.0004);
        let allow_k2_anchor = target.target_hz < 145.0;
        let has_raw_anchor =
            raw_k1_mag >= min_anchor_mag || (allow_k2_anchor && raw_k2_mag >= min_anchor_mag);
        let active = if !has_raw_anchor {
            false
        } else if has_lower_collision && uncollided_count == 0 {
            uncollided_slots <= 1
                && envelope_ghost_evidence >= 2
                && total_energy >= min_energy * 1.4
        } else if has_lower_collision {
            (uncollided_count >= 2 && uncollided_energy >= min_energy)
                || (uncollided_count == 1
                    && max_uncollided_snr >= 4.2
                    && uncollided_energy >= min_energy * 0.65)
                || (envelope_ghost_evidence >= 2 && total_energy >= min_energy * 1.2)
        } else {
            !self.active_partials_scratch.is_empty() && total_energy >= min_energy
        };

        if !active {
            let prev = &mut self.smooth[s_idx];
            if just_settled {
                *prev = StringSmoothState::default();
            } else if prev.active && prev.hold_frames < 3 {
                prev.hold_frames = prev.hold_frames.saturating_add(1);
                prev.last_level *= 0.75;
                prev.last_confidence *= 0.85;
                let coast_hz = prev.freq_hz;
                let cents = (1200.0 * (coast_hz / target.target_hz).log2()) as f32;
                return PolyStringReading {
                    active: true,
                    cents: (cents * 100.0).round() / 100.0,
                    frequency: (coast_hz * 100.0).round() / 100.0,
                    confidence: prev.last_confidence,
                    level: prev.last_level,
                    masked: self.unison_masked[s_idx],
                };
            } else {
                prev.active = false;
                prev.hold_frames = prev.hold_frames.saturating_add(1);
                if prev.hold_frames > 16 {
                    *prev = StringSmoothState::default();
                }
            }
            return PolyStringReading {
                active: false,
                cents: 0.0,
                frequency: 0.0,
                confidence: 0.0,
                level: 0.0,
                masked: self.unison_masked[s_idx],
            };
        }

        // Refine fundamental frequency with SNR-weighted trimmed mean over valid partials:
        // strongly prefer partials that do not overlap ANY other string's harmonic (neither lower
        // nor higher) so overlapping Hann main lobes never bias the estimate.
        self.weighted_f0_scratch.clear();
        let prefer_clean_target = clean_target_count > 0;
        let prefer_uncollided = uncollided_count > 0;
        for obs in &self.active_partials_scratch {
            if prefer_clean_target && obs.collides_other_target {
                continue;
            }
            if prefer_uncollided && obs.collides_lower {
                continue;
            }
            if has_lower_collision && !prefer_uncollided && !obs.beats_lower_envelope {
                continue;
            }
            let f0_est = target.fundamental_from_partial(obs.inst_hz, obs.k);
            if f0_est >= eff_lo_f0 && f0_est <= eff_hi_f0 {
                let band = if obs.use_low {
                    &self.low_band
                } else {
                    &self.full_band
                };
                let cycles = obs.inst_hz * (band.win_size as f64) / band.sample_rate;
                let cycle_factor = (cycles / 16.0).clamp(0.15, 1.0).powi(2);
                let excess_w = if obs.collides_lower {
                    (obs.excess_ratio - 0.85).clamp(0.15, 2.5)
                } else {
                    1.0
                };
                let w = excess_w * cycle_factor * obs.snr.min(24.0) * obs.mag.sqrt()
                    / (1.0 + 0.08 * f64::from(obs.k - 1));
                self.weighted_f0_scratch.push((f0_est, w));
            }
        }
        if self.weighted_f0_scratch.is_empty() {
            for obs in &self.active_partials_scratch {
                if prefer_uncollided && obs.collides_lower {
                    continue;
                }
                if has_lower_collision && !prefer_uncollided && !obs.beats_lower_envelope {
                    continue;
                }
                let f0_est = target.fundamental_from_partial(obs.inst_hz, obs.k);
                if f0_est >= eff_lo_f0 && f0_est <= eff_hi_f0 {
                    let band = if obs.use_low {
                        &self.low_band
                    } else {
                        &self.full_band
                    };
                    let cycles = obs.inst_hz * (band.win_size as f64) / band.sample_rate;
                    let cycle_factor = (cycles / 16.0).clamp(0.15, 1.0).powi(2);
                    let excess_w = if obs.collides_lower {
                        (obs.excess_ratio - 0.85).clamp(0.15, 2.5)
                    } else {
                        1.0
                    };
                    let w = excess_w * cycle_factor * obs.snr.min(24.0) * obs.mag.sqrt()
                        / (1.0 + 0.08 * f64::from(obs.k - 1));
                    self.weighted_f0_scratch.push((f0_est, w));
                }
            }
        }

        if self.weighted_f0_scratch.is_empty() {
            return PolyStringReading {
                active: false,
                cents: 0.0,
                frequency: 0.0,
                confidence: 0.0,
                level: 0.0,
                masked: self.unison_masked[s_idx],
            };
        }

        let refined_hz = weighted_trimmed_mean(&mut self.weighted_f0_scratch, best_f0);
        let is_mid_treble = target.target_hz >= K1_ANCHOR_MIN_HZ;

        // Build lower-string overtone model from non-colliding partials first, then peel ONLY
        // this string's expected energy on colliding bins so upper strings aren't erased.
        let mut model = ActiveLowerModel {
            active: true,
            target_hz: target.target_hz,
            base_hz: refined_hz,
            inharmonicity_b: target.inharmonicity_b,
            ..ActiveLowerModel::default()
        };
        let mut acc_log_order = 0.0_f64;
        let mut acc_log_amp = 0.0_f64;
        let mut acc_order_sq = 0.0_f64;
        let mut acc_cross = 0.0_f64;
        let mut fit_n = 0.0_f64;

        for obs in &self.active_partials_scratch {
            if !obs.collides_other_target && (obs.k as usize) <= MAX_PARTIALS {
                model.partial_mags[obs.k as usize] = obs.mag;
            }
            if !obs.collides_lower && !obs.collides_other_target && obs.mag > 1e-7 {
                let ord = f64::from(obs.k).ln();
                let amp = obs.mag.ln();
                acc_log_order += ord;
                acc_log_amp += amp;
                acc_order_sq += ord * ord;
                acc_cross += ord * amp;
                fit_n += 1.0;
            }
        }
        if fit_n >= 2.0 {
            let denom = fit_n * acc_order_sq - acc_log_order.powi(2);
            if denom.abs() > 1e-6 {
                let slope =
                    ((fit_n * acc_cross - acc_log_order * acc_log_amp) / denom).clamp(-2.5, 0.2);
                let intercept = (acc_log_amp - slope * acc_log_order) / fit_n;
                model.slope = slope;
                model.intercept = intercept;
                model.has_envelope = true;
            }
        }
        let mut tail_sum = 0.0_f64;
        let mut tail_cnt = 0usize;
        for &m in &model.partial_mags[6..=MAX_PARTIALS] {
            if m > 0.0 {
                tail_sum += m;
                tail_cnt += 1;
            }
        }
        model.tail_mag = if tail_cnt > 0 {
            tail_sum / tail_cnt as f64
        } else if let Some((last_k, last_mag)) = (1..=MAX_PARTIALS)
            .rev()
            .map(|k| (k, model.partial_mags[k]))
            .find(|&(_, m)| m > 0.0)
        {
            last_mag * (last_k as f64 / MAX_PARTIALS as f64).powf(1.4)
        } else if model.has_envelope {
            (model.intercept + model.slope * (MAX_PARTIALS as f64).ln()).exp()
        } else {
            0.0
        };
        for obs in &self.active_partials_scratch {
            let p_hz = target.stretched_partial_hz(refined_hz, obs.k);
            let peel_mag = if obs.collides_other_target && model.has_envelope {
                model.predict_mag(p_hz).min(obs.mag)
            } else {
                obs.mag
            };
            if obs.use_low {
                self.low_band.subtract_hann_lobe_power(p_hz, peel_mag);
            }
            self.full_band.subtract_hann_lobe_power(p_hz, peel_mag);
        }
        self.lower_models[sorted_pos] = model;

        let smoothed = &mut self.smooth[s_idx];
        let has_warm_state = smoothed.active
            || (!is_fresh_attack && smoothed.freq_hz > 0.0 && smoothed.hold_frames <= 16);
        let jump_cents = if has_warm_state {
            (1200.0 * (refined_hz / smoothed.freq_hz).log2()).abs()
        } else {
            0.0
        };
        // Mid-decay harmonic spike guard: during sustained chord decay on mid/treble strings,
        // sudden >18c jumps on a settled string are transient beating/overtone spikes — coast briefly.
        if is_mid_treble
            && !just_settled
            && !is_fresh_attack
            && smoothed.active
            && smoothed.stable_hops >= 6
            && jump_cents > MID_DECAY_SPIKE_CENTS
            && smoothed.hold_frames < 3
        {
            smoothed.hold_frames = smoothed.hold_frames.saturating_add(1);
            smoothed.last_level *= 0.80;
            smoothed.last_confidence *= 0.90;
            let coast_hz = smoothed.freq_hz;
            let cents = (1200.0 * (coast_hz / target.target_hz).log2()) as f32;
            return PolyStringReading {
                active: true,
                cents: (cents * 100.0).round() / 100.0,
                frequency: (coast_hz * 100.0).round() / 100.0,
                confidence: smoothed.last_confidence,
                level: smoothed.last_level,
                masked: self.unison_masked[s_idx],
            };
        }

        let smooth_hz = if !is_mid_treble {
            if !just_settled && has_warm_state && jump_cents < 40.0 {
                let next =
                    smoothed.freq_hz * (1.0 - EMA_ALPHA_ACQUIRE) + refined_hz * EMA_ALPHA_ACQUIRE;
                smoothed.stable_hops = smoothed.stable_hops.saturating_add(1);
                next
            } else {
                smoothed.reset_history(refined_hz);
                smoothed.stable_hops = 1;
                refined_hz
            }
        } else if just_settled || !has_warm_state || jump_cents >= 40.0 {
            smoothed.reset_history(refined_hz);
            smoothed.stable_hops = 1;
            refined_hz
        } else if smoothed.stable_hops < 6 {
            let next =
                smoothed.freq_hz * (1.0 - EMA_ALPHA_ACQUIRE) + refined_hz * EMA_ALPHA_ACQUIRE;
            smoothed.reset_history(next);
            smoothed.stable_hops = smoothed.stable_hops.saturating_add(1);
            next
        } else {
            let med_hz = smoothed.push_and_median(refined_hz);
            let delta_cents = (1200.0 * (med_hz / smoothed.freq_hz).log2()).abs();
            let alpha = if delta_cents <= 4.5 {
                EMA_ALPHA_FINE
            } else if delta_cents >= 12.0 {
                EMA_ALPHA_FAST
            } else {
                let t = (delta_cents - 4.5) / (12.0 - 4.5);
                EMA_ALPHA_FINE + (EMA_ALPHA_FAST - EMA_ALPHA_FINE) * t
            };
            smoothed.stable_hops = smoothed.stable_hops.saturating_add(1);
            smoothed.freq_hz * (1.0 - alpha) + med_hz * alpha
        };
        let level = ((total_energy / global_max_mag).clamp(0.0, 1.0) as f32).sqrt();
        let confidence = ((self.active_partials_scratch.len() as f32) / 3.0).clamp(0.35, 1.0);
        smoothed.active = true;
        smoothed.freq_hz = smooth_hz;
        smoothed.hold_frames = 0;
        smoothed.last_level = level;
        smoothed.last_confidence = confidence;

        let cents = (1200.0 * (smooth_hz / target.target_hz).log2()) as f32;
        PolyStringReading {
            active: true,
            cents: (cents * 100.0).round() / 100.0,
            frequency: (smooth_hz * 100.0).round() / 100.0,
            confidence,
            level,
            masked: self.unison_masked[s_idx],
        }
    }

    fn partial_collides_other_target(&self, s_idx: usize, freq_hz: f64, win_bin_hz: f64) -> bool {
        let min_gap = (freq_hz * 0.028).max(win_bin_hz * 2.05);
        for (other_idx, other) in self.targets.iter().enumerate() {
            if other_idx == s_idx {
                continue;
            }
            for k in 1..=(MAX_PARTIALS as u32) {
                let ohz = other.stretched_partial_hz(other.target_hz, k);
                if (freq_hz - ohz).abs() <= min_gap {
                    return true;
                }
                if ohz > freq_hz + min_gap {
                    break;
                }
            }
        }
        false
    }

    fn score_candidate(
        &self,
        s_idx: usize,
        target: StringTarget,
        f0_hz: f64,
        sorted_pos: usize,
        global_max_mag: f64,
    ) -> f64 {
        let mut score = 0.0_f64;
        for k in 1..=(MAX_PARTIALS as u32) {
            let p_hz = target.stretched_partial_hz(f0_hz, k);
            let use_low = self.prefer_low_band(p_hz);
            let band = if use_low {
                &self.low_band
            } else {
                &self.full_band
            };
            if p_hz >= band.sample_rate * 0.45 {
                break;
            }
            let half_bw = (p_hz * 0.012).max(band.bin_hz * 0.9);
            let Some((_, inst_hz, res_mag)) =
                band.peak_in_range(p_hz - half_bw, p_hz + half_bw, true)
            else {
                continue;
            };
            let err_cents = (1200.0 * (inst_hz / p_hz).log2()).abs();
            if err_cents > 28.0 {
                continue;
            }
            let floor = Self::local_noise_floor(band, p_hz, global_max_mag);
            let snr = (res_mag / floor.max(1e-7)).min(25.0);
            let mut weight = (1.0 - err_cents / 32.0).max(0.05) / (1.0 + 0.12 * f64::from(k - 1));
            let win_bin_hz = band.sample_rate / band.win_size as f64;
            if self.partial_collides_other_target(s_idx, p_hz, win_bin_hz) {
                weight *= 0.25;
            }
            // Slightly down-weight partials colliding with active lower strings during candidate scoring.
            for lower in self.lower_models.iter().take(sorted_pos) {
                if lower.active {
                    let ratio = p_hz / lower.base_hz;
                    if (ratio - ratio.round()).abs() < 0.03 {
                        weight *= 0.35;
                        break;
                    }
                }
            }
            score += snr * weight;
        }
        score
    }

    #[inline]
    fn prefer_low_band(&self, freq_hz: f64) -> bool {
        if freq_hz > LOW_BAND_MAX_HZ {
            return false;
        }
        let cycles = self.low_band.win_size as f64 * freq_hz / self.low_band.sample_rate;
        cycles >= 3.2
    }

    fn local_noise_floor(band: &SpectralBand, freq_hz: f64, global_max_mag: f64) -> f64 {
        // Sample 6 off-peak probes around `freq_hz` and use the lower quartile (index 1)
        // so closely spaced bass fundamentals (e.g. F#0 23.1 Hz vs B0 30.9 Hz) never
        // masquerade as background noise. Floor at 0.8% of the global peak (-42 dB) so
        // Hann window sidelobes in ultra-clean DI signals never register as real partials.
        let offsets = [-6.0_f64, -4.5, -3.2, 3.2, 4.5, 6.0];
        let mut vals = [0.0_f64; 6];
        let mut n = 0usize;
        let min_step = band.bin_hz * (band.fft_size as f64 / band.win_size as f64);
        for &off in &offsets {
            let probe = freq_hz + off * min_step;
            if probe > band.bin_hz * 1.5 && probe < band.sample_rate * 0.45 {
                vals[n] = band.sample_mag_at(probe, false);
                n += 1;
            }
        }
        let sidelobe_floor = (global_max_mag * 0.008).max(1e-6);
        if n == 0 {
            return sidelobe_floor;
        }
        vals[..n].sort_by(f64::total_cmp);
        let idx = usize::from(n >= 4);
        vals[idx].max(sidelobe_floor)
    }
}

fn weighted_trimmed_mean(items: &mut [(f64, f64)], fallback: f64) -> f64 {
    if items.is_empty() {
        return fallback;
    }
    if items.len() == 1 {
        return items[0].0;
    }
    items.sort_by(|a, b| a.0.total_cmp(&b.0));
    let median = items[items.len() / 2].0;
    let mut num = 0.0_f64;
    let mut den = 0.0_f64;
    for &(freq, w) in items.iter() {
        let cents_off = (1200.0 * (freq / median).log2()).abs();
        if cents_off <= 18.0 {
            num += freq * w;
            den += w;
        }
    }
    if den > 1e-12 { num / den } else { median }
}
