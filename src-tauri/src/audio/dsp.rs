use std::f32::consts::TAU;

/// Channel selector for any single- or multi-channel USB audio interface or guitar amp modeler.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChannelSelect {
    Auto,
    Ch12,
    Ch34,
    Ch56,
    Ch78,
    Single(usize),
}

impl ChannelSelect {
    /// Extracts the active audio sample without halving mono DI signals when a paired channel is silent.
    /// In `Auto` mode, scans every active channel in the frame and picks the strongest signal so any
    /// interface or modeler (Ch 1, Ch 2 Hi-Z, Ch 3-4 DI, Ch 5-6, Ch 7-8) works out of the box.
    pub fn extract(&self, frame: &[f32]) -> f32 {
        let len = frame.len();
        if len == 0 {
            return 0.0;
        }
        match *self {
            Self::Auto => frame
                .iter()
                .copied()
                .max_by(|a, b| a.abs().total_cmp(&b.abs()))
                .unwrap_or(0.0),
            Self::Ch78 if len >= 8 => pick_stronger(frame[6], frame[7]),
            Self::Ch78 if len >= 7 => frame[6],
            Self::Ch56 if len >= 6 => pick_stronger(frame[4], frame[5]),
            Self::Ch56 if len >= 5 => frame[4],
            Self::Ch34 if len >= 4 => pick_stronger(frame[2], frame[3]),
            Self::Ch34 if len >= 3 => frame[2],
            Self::Ch12 if len >= 2 => pick_stronger(frame[0], frame[1]),
            Self::Single(idx) if idx < len => frame[idx],
            _ => frame
                .iter()
                .copied()
                .max_by(|a, b| a.abs().total_cmp(&b.abs()))
                .unwrap_or(0.0),
        }
    }
}

#[inline]
fn pick_stronger(a: f32, b: f32) -> f32 {
    if a.abs() >= b.abs() { a } else { b }
}

/// Asymmetric peak-tracking envelope state for one onset detection band.
struct BandEnvelope {
    fast: f32,
    slow: f32,
    peak_since_attack: f32,
    valley_since_peak: f32,
    armed: bool,
}

impl BandEnvelope {
    const fn new() -> Self {
        Self {
            fast: 0.0,
            slow: 0.0,
            peak_since_attack: 0.0,
            valley_since_peak: 0.0,
            armed: true,
        }
    }

    #[inline]
    #[allow(clippy::too_many_arguments)]
    fn update(
        &mut self,
        input: f32,
        fast_atk: f32,
        fast_rel: f32,
        slow_atk: f32,
        slow_rel: f32,
        rearm_ratio: f32,
        threshold: f32,
        can_rearm: bool,
    ) {
        self.fast = if input > self.fast {
            fast_atk * self.fast + (1.0 - fast_atk) * input
        } else {
            fast_rel * self.fast + (1.0 - fast_rel) * input
        };
        // Track `self.fast` (not raw rectified input) so fast/slow converges to ~1.0 during steady sustain
        // while fast downward release (4ms) lets slow drop cleanly into palm-mute dips before soft upstrokes.
        self.slow = if self.fast > self.slow {
            slow_atk * self.slow + (1.0 - slow_atk) * self.fast
        } else {
            slow_rel * self.slow + (1.0 - slow_rel) * self.fast
        };

        if !self.armed {
            if self.fast > self.peak_since_attack {
                self.peak_since_attack = self.fast;
            }
            if can_rearm
                && (self.fast < self.peak_since_attack * rearm_ratio
                    || self.fast < threshold * 0.50)
            {
                self.armed = true;
                self.valley_since_peak = self.fast;
            }
        } else if self.fast < self.valley_since_peak {
            self.valley_since_peak = self.fast;
        }
    }

    #[inline]
    fn is_onset(&self, threshold: f32, rise_ratio: f32, valley_mult: f32) -> bool {
        self.armed
            && self.fast >= threshold
            && self.fast > self.slow * rise_ratio
            && self.fast > self.valley_since_peak * valley_mult + threshold * 0.20
    }

    #[inline]
    const fn disarm(&mut self) {
        self.peak_since_attack = self.fast;
        self.valley_since_peak = self.fast;
        self.armed = false;
    }
}

/// Instrument-specific onset detection filter & envelope profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum OnsetProfile {
    #[default]
    Guitar,
    Bass,
}

/// Precomputed per-profile smoothing and HPF coefficients so per-sample onset detection runs
/// without transcendental (`exp`) math on the real-time audio thread.
#[derive(Clone, Copy)]
struct ProfileCoeffs {
    hf_atk: f32,
    hf_rel: f32,
    hf_slow_atk: f32,
    hf_slow_rel: f32,
    fb_atk: f32,
    fb_rel: f32,
    fb_slow_atk: f32,
    fb_slow_rel: f32,
    hp_alpha: f32,
}

impl ProfileCoeffs {
    fn new(sr: f64, hf_cutoff_hz: f64, fb_rel_sec: f64) -> Self {
        Self {
            hf_atk: (-1.0 / (sr * 0.0008)).exp() as f32,
            hf_rel: (-1.0 / (sr * 0.018)).exp() as f32,
            hf_slow_atk: (-1.0 / (sr * 0.024)).exp() as f32,
            hf_slow_rel: (-1.0 / (sr * 0.004)).exp() as f32,
            fb_atk: (-1.0 / (sr * 0.0008)).exp() as f32,
            fb_rel: (-1.0 / (sr * fb_rel_sec)).exp() as f32,
            fb_slow_atk: (-1.0 / (sr * fb_rel_sec)).exp() as f32,
            fb_slow_rel: (-1.0 / (sr * 0.004)).exp() as f32,
            hp_alpha: (-f64::from(TAU) * hf_cutoff_hz / sr).exp() as f32,
        }
    }
}

/// Real-time, zero-allocation dual-band pick-attack onset detector tuned from 40 to 220 BPM.
/// - Band 1 (2nd-order sample-rate-normalized high-pass): ~1.32 kHz for guitar pick attacks,
///   ~480 Hz for bass fingerstyle/pick transients.
/// - Band 2 (full-band asymmetric envelope): 28 ms release for guitar (eliminates 82 Hz E2 ripple),
///   45 ms release for bass (eliminates 31–41 Hz B0/E1 fundamental cycle ripple).
pub struct OnsetDetector {
    sample_rate: f64,
    guitar_coeffs: ProfileCoeffs,
    bass_coeffs: ProfileCoeffs,
    hp1_prev_x: f32,
    hp1_prev_y: f32,
    hp2_prev_x: f32,
    hp2_prev_y: f32,
    hf_band: BandEnvelope,
    fb_band: BandEnvelope,
    sample_counter: u64,
    last_attack_sample: i64,
}

impl OnsetDetector {
    pub fn new(sample_rate: f64) -> Self {
        let sr = if sample_rate.is_finite() {
            sample_rate.max(8000.0)
        } else {
            48_000.0
        };
        Self {
            sample_rate: sr,
            guitar_coeffs: ProfileCoeffs::new(sr, 1320.0, 0.028),
            bass_coeffs: ProfileCoeffs::new(sr, 480.0, 0.045),
            hp1_prev_x: 0.0,
            hp1_prev_y: 0.0,
            hp2_prev_x: 0.0,
            hp2_prev_y: 0.0,
            hf_band: BandEnvelope::new(),
            fb_band: BandEnvelope::new(),
            sample_counter: 0,
            last_attack_sample: -1_000_000,
        }
    }

    /// Processes a single sample with the default guitar profile (convenience for unit tests).
    #[cfg(test)]
    pub fn process_sample(&mut self, x: f32, threshold: f32, min_debounce_sec: f64) -> Option<f32> {
        self.process_sample_with_profile(x, threshold, min_debounce_sec, OnsetProfile::Guitar)
    }

    /// Processes a single sample using a sample-rate-normalized HPF and instrument onset profile.
    /// Returns `Some(strength)` on the exact sample of a pick/pluck onset.
    pub fn process_sample_with_profile(
        &mut self,
        x: f32,
        threshold: f32,
        min_debounce_sec: f64,
        profile: OnsetProfile,
    ) -> Option<f32> {
        let c = match profile {
            OnsetProfile::Guitar => &self.guitar_coeffs,
            OnsetProfile::Bass => &self.bass_coeffs,
        };

        let debounce_samples = (min_debounce_sec * self.sample_rate).round() as i64;
        let idx = self.sample_counter.cast_signed();
        self.sample_counter += 1;
        let is_debounced = idx - self.last_attack_sample >= debounce_samples;

        let hp1 = c.hp_alpha * (self.hp1_prev_y + x - self.hp1_prev_x);
        self.hp1_prev_x = x;
        self.hp1_prev_y = hp1;

        let hp2 = c.hp_alpha * (self.hp2_prev_y + hp1 - self.hp2_prev_x);
        self.hp2_prev_x = hp1;
        self.hp2_prev_y = hp2;

        self.hf_band.update(
            hp2.abs() * 1.6,
            c.hf_atk,
            c.hf_rel,
            c.hf_slow_atk,
            c.hf_slow_rel,
            0.62,
            threshold,
            is_debounced,
        );
        self.fb_band.update(
            x.abs(),
            c.fb_atk,
            c.fb_rel,
            c.fb_slow_atk,
            c.fb_slow_rel,
            0.60,
            threshold,
            is_debounced,
        );

        let hf_hit = self.hf_band.is_onset(threshold, 1.38, 1.50);
        let fb_hit = self.fb_band.is_onset(threshold, 1.38, 1.55);

        if (hf_hit || fb_hit) && is_debounced {
            self.last_attack_sample = idx;
            let env = self.fb_band.fast.max(self.hf_band.fast);
            self.hf_band.disarm();
            self.fb_band.disarm();
            let strength = (env / (threshold * 3.0).max(0.05)).min(1.0);
            Some(strength)
        } else {
            None
        }
    }

    /// Returns `(fast_env, slow_env, armed)` snapshot for offline onset diagnostics.
    #[inline]
    pub const fn telemetry(&self) -> (f32, f32, bool) {
        (
            self.fb_band.fast.max(self.hf_band.fast),
            self.fb_band.slow.max(self.hf_band.slow),
            self.fb_band.armed || self.hf_band.armed,
        )
    }
}

pub use rig_core::metronome::{ClickVoice, click_tier_for_slot};
use rig_core::rig::ring::{DriftPolicy, SampleRing};

/// Transparently passes signals up to `0.85` peak and softly limits hotter sums
/// (e.g. loud guitar chords mixed with a metronome click) into `[-1.0, 1.0]` without hard clipping.
#[inline]
pub fn soft_limit_monitor(sample: f32) -> f32 {
    const KNEE: f32 = 0.85;
    const HEADROOM: f32 = 1.0 - KNEE;
    if !sample.is_finite() {
        return 0.0;
    }
    let abs_x = sample.abs();
    if abs_x <= KNEE {
        sample
    } else {
        sample.signum() * (KNEE + HEADROOM * ((abs_x - KNEE) / HEADROOM).tanh())
    }
}

/// Real-time lock-free consumer draining guitar monitor samples from the input-to-output SPSC
/// `SampleRing`, with adaptive drift cushion and ~5 ms click-free gain smoothing.
pub struct GuitarMonitorDrain {
    policy: DriftPolicy,
    primed: bool,
    smoothed_gain: f32,
    smooth_coeff: f32,
    block_ready: bool,
    rendered_frames: u64,
    warmup_frames: u64,
}

impl GuitarMonitorDrain {
    pub fn new(buffer_frames: usize, sample_rate: f32) -> Self {
        let sr = sample_rate.max(8_000.0);
        // ~5 ms one-pole smoothing avoids audible pops when toggling monitor on/off or adjusting gain.
        let smooth_coeff = 1.0 - (-1.0 / (0.005 * sr)).exp();
        Self {
            policy: DriftPolicy::for_buffer(buffer_frames.max(32)),
            primed: false,
            smoothed_gain: 0.0,
            smooth_coeff,
            block_ready: false,
            rendered_frames: 0,
            warmup_frames: (sr * 0.5) as u64,
        }
    }

    /// Prepares the ring buffer for one output callback of `block_frames` frames.
    pub fn begin_block(&mut self, ring: &SampleRing, block_frames: usize, active: bool) {
        if !active {
            // Once gain has faded out, flush any leftover samples so re-enabling starts fresh.
            if self.smoothed_gain < 1e-4 {
                self.smoothed_gain = 0.0;
                self.primed = false;
                self.block_ready = false;
                let leftover = ring.len();
                if leftover > 0 {
                    ring.skip(leftover);
                }
            }
            return;
        }

        self.policy.adapt_buffer(block_frames);
        let fill = ring.len();
        if !self.primed {
            if fill < self.policy.target.max(block_frames) {
                self.block_ready = false;
                return;
            }
            self.primed = true;
        }
        ring.skip(self.policy.excess_for_block(fill, block_frames));
        self.block_ready = true;
    }

    /// Consumes one guitar monitor sample (or `0.0` while muted/buffering) with smoothed gain.
    #[inline]
    pub fn next_sample(&mut self, ring: &SampleRing, active: bool, target_gain: f32) -> f32 {
        let goal = if active {
            target_gain.clamp(0.0, 2.0)
        } else {
            0.0
        };
        self.smoothed_gain += (goal - self.smoothed_gain) * self.smooth_coeff;

        if !self.block_ready {
            return 0.0;
        }

        let Some(raw) = ring.pop() else {
            if active && self.rendered_frames > self.warmup_frames {
                self.policy = self.policy.grown();
            }
            self.primed = false;
            self.block_ready = false;
            return 0.0;
        };

        self.rendered_frames = self.rendered_frames.saturating_add(1);
        raw * self.smoothed_gain
    }
}

/// Writes the metronome click strictly to the primary stereo monitoring pair (Ch 1–2)
/// and silences auxiliary output channels (Ch 3–4, Ch 5–8) so multi-channel USB guitar
/// modelers (e.g. Fractal AM4 / FM3 / FM9, Line 6 Helix, Quad Cortex) never receive
/// metronome audio on their USB Reamp / amp-input channels.
#[inline]
pub fn write_stereo_monitor_frame<T: Copy>(frame: &mut [T], signal: T, silence: T) {
    for (ch_idx, ch_sample) in frame.iter_mut().enumerate() {
        *ch_sample = if ch_idx < 2 { signal } else { silence };
    }
}

/// Writes independent stereo left/right monitoring audio strictly to Ch 1–2 (mixing to mono on
/// 1-channel devices) and silences auxiliary re-amp output channels (Ch 3+).
#[inline]
pub fn write_stereo_pair_frame<T: Copy>(frame: &mut [T], left: T, right: T, silence: T) {
    for (ch_idx, ch_sample) in frame.iter_mut().enumerate() {
        *ch_sample = match ch_idx {
            0 => left,
            1 => right,
            _ => silence,
        };
    }
}

/// Computes median and sample standard deviation (jitter) for a slice of millisecond readings.
pub fn summarize_latency_ms(readings: &[f64]) -> (f64, f64) {
    if readings.is_empty() {
        return (0.0, 0.0);
    }
    let mut sorted = readings.to_vec();
    sorted.sort_by(f64::total_cmp);
    let mid = sorted.len() / 2;
    let median = if sorted.len().is_multiple_of(2) {
        f64::midpoint(sorted[mid - 1], sorted[mid])
    } else {
        sorted[mid]
    };

    let mean = readings.iter().sum::<f64>() / readings.len() as f64;
    let variance = readings
        .iter()
        .map(|v| {
            let d = v - mean;
            d * d
        })
        .sum::<f64>()
        / readings.len() as f64;

    (
        (median * 100.0).round() / 100.0,
        (variance.sqrt() * 100.0).round() / 100.0,
    )
}

#[cfg(test)]
mod tests {
    use std::f32::consts::TAU;

    use super::*;

    #[test]
    fn extracts_am4_mono_di_without_halving_amplitude() {
        // Mono Dry DI on Ch 3 while Ch 4 is silent
        let frame = [0.6_f32, 0.5, -0.18, 0.0];
        assert!((ChannelSelect::Ch34.extract(&frame) - (-0.18)).abs() < 1e-6);
        assert!((ChannelSelect::Ch12.extract(&frame) - 0.6).abs() < 1e-6);

        // Auto picks active guitar channel across any 2ch/4ch/8ch interface (e.g. Focusrite Ch 2, Helix Ch 7)
        let focusrite_ch2 = [0.001_f32, -0.42];
        assert!((ChannelSelect::Auto.extract(&focusrite_ch2) - (-0.42)).abs() < 1e-6);
        let helix_ch7 = [0.0_f32, 0.0, 0.0, 0.0, 0.0, 0.0, 0.31, 0.0];
        assert!((ChannelSelect::Auto.extract(&helix_ch7) - 0.31).abs() < 1e-6);
        assert!((ChannelSelect::Ch78.extract(&helix_ch7) - 0.31).abs() < 1e-6);
    }

    #[test]
    fn detects_all_three_hits_of_165bpm_palm_muted_gallop_with_ringing_low_e() {
        let sr = 48_000.0;
        let mut det = OnsetDetector::new(sr);
        // 165 BPM gallop: D at 0.050s, D at 0.232s (+182ms), softer U at 0.323s (+91ms)
        let strike_times = [0.050_f64, 0.232, 0.323];
        let strike_gains = [0.14_f32, 0.13, 0.085]; // Upstroke 35% softer on Dry DI!
        let mut detected_times = Vec::new();

        for i in 0..24_000 {
            let t = f64::from(i) / sr;
            let mut sample = 0.0_f32;
            for (&st, &gain) in strike_times.iter().zip(strike_gains.iter()) {
                if t >= st {
                    let dt = (t - st) as f32;
                    // Ringing palm-muted 82.4 Hz low-E body + short 2.4kHz pick attack burst
                    let body = (TAU * 82.4 * dt).sin() * (-dt * 12.0).exp() * gain * 0.9;
                    let pick = (TAU * 2400.0 * dt).sin() * (-dt * 280.0).exp() * gain * 0.85;
                    sample += body + pick;
                }
            }
            if det.process_sample(sample, 0.015, 0.045).is_some() {
                detected_times.push(t);
            }
        }

        assert_eq!(
            detected_times.len(),
            3,
            "Expected all 3 gallop strikes, got {detected_times:?}"
        );
        for (got, expected) in detected_times.iter().zip(strike_times.iter()) {
            let err_ms = ((got - expected) * 1000.0).abs();
            assert!(err_ms < 2.5, "Onset error too high: {err_ms:.2}ms");
        }
    }

    #[test]
    fn never_false_triggers_on_45bpm_ringing_low_e_sustain_or_swallows_soft_upstroke() {
        let sr = 48_000.0;
        let mut det = OnsetDetector::new(sr);
        // Reproduces real Fractal AM4 45 BPM Dry DI recording:
        // loud 82.4 Hz low-E ringing for 220ms -> palm mute -> soft upstroke -> loud downstroke
        let strike_times = [0.100_f64, 0.340, 0.590];
        let strike_gains = [0.14_f32, 0.06, 0.14];
        let mut detected_times = Vec::new();

        for i in 0..48_000 {
            let t = f64::from(i) / sr;
            let mut sample = 0.0_f32;
            for (idx, (&st, &gain)) in strike_times.iter().zip(strike_gains.iter()).enumerate() {
                if t >= st {
                    let dt = (t - st) as f32;
                    // Mute first note cleanly right before the soft upstroke at 0.340s
                    let mute = if idx == 0 && t >= 0.300 { 0.0 } else { 1.0 };
                    let body = (TAU * 82.4 * dt).sin() * (-dt * 4.5).exp() * gain * mute;
                    let pick = (TAU * 2200.0 * dt).sin() * (-dt * 260.0).exp() * gain * 0.45 * mute;
                    sample += body + pick;
                }
            }
            if det.process_sample(sample, 0.015, 0.075).is_some() {
                detected_times.push(t);
            }
        }

        assert_eq!(
            detected_times.len(),
            3,
            "Expected exactly 3 attacks with zero sustain double-triggers, got {detected_times:?}"
        );
        for (got, expected) in detected_times.iter().zip(strike_times.iter()) {
            let err_ms = ((got - expected) * 1000.0).abs();
            assert!(err_ms < 3.0, "Onset error too high: {err_ms:.2}ms");
        }
    }

    #[test]
    fn never_double_triggers_on_ringing_drop_d_power_chord_or_delayed_hf_sustain() {
        let sr = 48_000.0;
        let mut det = OnsetDetector::new(sr);
        let mut detected = Vec::new();

        // 2 seconds of ringing Drop-D power chord (73.42 Hz + 110 Hz + 146.83 Hz) with 36.6 Hz beating
        // plus high-frequency string harmonic sustain starting 5ms after the fundamental.
        for i in 0..96_000 {
            let t = f64::from(i) / sr;
            let sample = if t >= 0.1 {
                let dt = (t - 0.1) as f32;
                let decay = (-dt / 0.8).exp();
                let chord = 0.18
                    * decay
                    * (0.50 * (TAU * 73.42 * dt).sin()
                        + 0.35 * (TAU * 110.0 * dt).sin()
                        + 0.25 * (TAU * 146.83 * dt).sin());
                let hf_sustain = if dt >= 0.005 {
                    0.015 * (-dt / 0.3).exp() * (TAU * 2100.0 * dt).sin()
                } else {
                    0.0
                };
                chord + hf_sustain
            } else {
                0.0
            };
            if det.process_sample(sample, 0.015, 0.075).is_some() {
                detected.push(t);
            }
        }

        assert_eq!(
            detected.len(),
            1,
            "Expected exactly 1 attack on a sustained ringing power chord, got {detected:?}"
        );
    }

    #[test]
    fn summarizes_loopback_median_and_jitter() {
        let (med, jitter) = summarize_latency_ms(&[4.2, 4.4, 4.3, 4.5, 4.3]);
        assert!((med - 4.3).abs() < 0.01);
        assert!(jitter < 0.15);
    }

    #[test]
    fn maps_click_subdivisions_for_half_quarter_eighth_and_sixteenth() {
        let count_hits = |code: u8| {
            (0..16)
                .filter(|&slot| click_tier_for_slot(slot, code).is_some())
                .count()
        };
        assert_eq!(count_hits(0), 2);
        assert_eq!(count_hits(1), 4);
        assert_eq!(count_hits(2), 8);
        assert_eq!(count_hits(3), 16);
    }

    #[test]
    fn routes_click_only_to_stereo_ch1_2_and_silences_reamp_channels() {
        let mut mono = [0.0_f32; 1];
        write_stereo_monitor_frame(&mut mono, 0.5, 0.0);
        assert_eq!(mono, [0.5]);

        let mut stereo = [0.0_f32; 2];
        write_stereo_monitor_frame(&mut stereo, 0.5, 0.0);
        assert_eq!(stereo, [0.5, 0.5]);

        // Fractal AM4 4-channel USB output: Ch 1-2 = Main Out, Ch 3-4 = USB Reamp (must stay silent)
        let mut am4_4ch = [9.0_f32; 4];
        write_stereo_monitor_frame(&mut am4_4ch, 0.5, 0.0);
        assert_eq!(am4_4ch, [0.5, 0.5, 0.0, 0.0]);

        // 8-channel modeler output (e.g. Helix / Axe-Fx): Ch 3-8 must stay silent
        let mut helix_8ch = [9.0_f32; 8];
        write_stereo_monitor_frame(&mut helix_8ch, -0.25, 0.0);
        assert_eq!(helix_8ch, [-0.25, -0.25, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    }

    #[test]
    fn bass_onset_profile_tracks_low_e1_plucks_at_48k_and_96k_without_double_triggers() {
        for sr in [48_000.0_f64, 96_000.0_f64] {
            let mut det = OnsetDetector::new(sr);
            let total = (sr * 1.2) as usize;
            let pluck_times = [0.20_f64, 0.70_f64];
            let mut hits = Vec::new();
            for i in 0..total {
                let t = i as f64 / sr;
                let mut sample = 0.0_f32;
                for &pt in &pluck_times {
                    if t >= pt {
                        let dt = t - pt;
                        let env = (-dt * 4.5).exp() as f32;
                        let click = (-dt * 85.0).exp() as f32;
                        sample += env
                            * (0.28 * (TAU * 41.2 * dt as f32).sin()
                                + 0.14 * (TAU * 82.4 * dt as f32).sin()
                                + 0.06 * (TAU * 123.6 * dt as f32).sin())
                            + click * 0.10 * (TAU * 620.0 * dt as f32).sin();
                    }
                }
                if det
                    .process_sample_with_profile(sample, 0.02, 0.09, OnsetProfile::Bass)
                    .is_some()
                {
                    hits.push(t);
                }
            }
            assert_eq!(
                hits.len(),
                2,
                "Expected 2 bass E1 plucks at {sr} Hz without sustain double-triggers, got {hits:?}"
            );
            assert!((hits[0] - 0.20).abs() < 0.025);
            assert!((hits[1] - 0.70).abs() < 0.025);
        }
    }

    #[test]
    fn soft_limit_monitor_is_transparent_below_knee_and_bounded_above() {
        assert!((soft_limit_monitor(0.0) - 0.0).abs() < 1e-6);
        assert!((soft_limit_monitor(0.5) - 0.5).abs() < 1e-6);
        assert!((soft_limit_monitor(-0.85) - (-0.85)).abs() < 1e-6);
        let warm = soft_limit_monitor(0.95);
        assert!(
            warm > 0.85 && warm < 0.95,
            "expected soft knee compression, got {warm}"
        );
        let hot = soft_limit_monitor(2.5);
        assert!(
            hot > 0.95 && hot <= 1.0,
            "expected bounded clip in (0.95, 1.0], got {hot}"
        );
        let neg_hot = soft_limit_monitor(-3.0);
        assert!((-1.0..-0.95).contains(&neg_hot));
        assert!((soft_limit_monitor(f32::NAN) - 0.0).abs() < 1e-6);
    }

    #[test]
    fn guitar_monitor_drain_mutes_when_disabled_and_ramps_smoothly_when_enabled() {
        let ring = SampleRing::new(1024);
        let mut drain = GuitarMonitorDrain::new(64, 48_000.0);

        // Push stale audio while disabled: output stays silent and ring is flushed.
        for _ in 0..128 {
            assert!(ring.push(0.5));
        }
        drain.begin_block(&ring, 64, false);
        for _ in 0..64 {
            assert!((drain.next_sample(&ring, false, 1.0) - 0.0).abs() < 1e-6);
        }
        assert_eq!(ring.len(), 0);

        // Enable monitor and stream steady 64-frame input/output blocks; gain ramps smoothly.
        let mut prev = 0.0_f32;
        for _ in 0..16 {
            for _ in 0..64 {
                assert!(ring.push(0.4));
            }
            drain.begin_block(&ring, 64, true);
            for _ in 0..64 {
                let s = drain.next_sample(&ring, true, 1.25);
                assert!(
                    s >= prev - 1e-6,
                    "gain ramp must be monotonic: {prev} -> {s}"
                );
                prev = s;
            }
        }
        assert!(
            (prev - 0.5).abs() < 0.02,
            "expected settled gain 0.4 * 1.25 = 0.5, got {prev}"
        );
    }

    #[test]
    fn stereo_pair_frame_routes_independent_lr_to_ch1_2_and_silences_reamp_channels() {
        let mut frame = [9.0_f32; 4];
        write_stereo_pair_frame(&mut frame, 0.25, -0.75, 0.0);
        assert!((frame[0] - 0.25).abs() < 1e-6);
        assert!((frame[1] - (-0.75)).abs() < 1e-6);
        assert!((frame[2] - 0.0).abs() < 1e-6);
        assert!((frame[3] - 0.0).abs() < 1e-6);
    }

    #[test]
    fn cached_onset_coefficients_match_analytical_formulas_bit_identically() {
        struct AnalyticalState {
            hp: (f32, f32, f32, f32),
            hf_env: BandEnvelope,
            fb_env: BandEnvelope,
            counter: u64,
            last_attack: i64,
        }

        fn analytical_step(
            sr: f64,
            profile: OnsetProfile,
            x: f32,
            threshold: f32,
            min_debounce_sec: f64,
            st: &mut AnalyticalState,
        ) -> Option<f32> {
            let (hf_cutoff_hz, fb_rel_sec) = match profile {
                OnsetProfile::Guitar => (1320.0_f64, 0.028_f64),
                OnsetProfile::Bass => (480.0_f64, 0.045_f64),
            };
            let hf_atk = (-1.0 / (sr * 0.0008)).exp() as f32;
            let hf_rel = (-1.0 / (sr * 0.018)).exp() as f32;
            let hf_slow_atk = (-1.0 / (sr * 0.024)).exp() as f32;
            let hf_slow_rel = (-1.0 / (sr * 0.004)).exp() as f32;
            let fb_atk = (-1.0 / (sr * 0.0008)).exp() as f32;
            let fb_rel = (-1.0 / (sr * fb_rel_sec)).exp() as f32;
            let fb_slow_atk = (-1.0 / (sr * fb_rel_sec)).exp() as f32;
            let fb_slow_rel = (-1.0 / (sr * 0.004)).exp() as f32;
            let hp_alpha = (-f64::from(TAU) * hf_cutoff_hz / sr).exp() as f32;

            let debounce_samples = (min_debounce_sec * sr).round() as i64;
            let idx = st.counter.cast_signed();
            st.counter += 1;
            let is_debounced = idx - st.last_attack >= debounce_samples;

            let hp1 = hp_alpha * (st.hp.1 + x - st.hp.0);
            st.hp.0 = x;
            st.hp.1 = hp1;
            let hp2 = hp_alpha * (st.hp.3 + hp1 - st.hp.2);
            st.hp.2 = hp1;
            st.hp.3 = hp2;

            st.hf_env.update(
                hp2.abs() * 1.6,
                hf_atk,
                hf_rel,
                hf_slow_atk,
                hf_slow_rel,
                0.62,
                threshold,
                is_debounced,
            );
            st.fb_env.update(
                x.abs(),
                fb_atk,
                fb_rel,
                fb_slow_atk,
                fb_slow_rel,
                0.60,
                threshold,
                is_debounced,
            );

            let hf_hit = st.hf_env.is_onset(threshold, 1.38, 1.50);
            let fb_hit = st.fb_env.is_onset(threshold, 1.38, 1.55);
            if (hf_hit || fb_hit) && is_debounced {
                st.last_attack = idx;
                let env = st.fb_env.fast.max(st.hf_env.fast);
                st.hf_env.disarm();
                st.fb_env.disarm();
                Some((env / (threshold * 3.0).max(0.05)).min(1.0))
            } else {
                None
            }
        }

        for sr in [44_100.0_f64, 48_000.0, 96_000.0] {
            for profile in [OnsetProfile::Guitar, OnsetProfile::Bass] {
                let mut det = OnsetDetector::new(sr);
                let mut st = AnalyticalState {
                    hp: (0.0_f32, 0.0, 0.0, 0.0),
                    hf_env: BandEnvelope::new(),
                    fb_env: BandEnvelope::new(),
                    counter: 0,
                    last_attack: -1_000_000,
                };

                let total = (sr * 0.4) as usize;
                let mut onset_count = 0usize;
                for i in 0..total {
                    let t = i as f64 / sr;
                    let mut x = 0.0_f32;
                    for &strike in &[0.05_f64, 0.22] {
                        if t >= strike {
                            let dt = (t - strike) as f32;
                            x += 0.22 * (TAU * 82.4 * dt).sin() * (-dt * 8.0).exp()
                                + 0.14 * (TAU * 1850.0 * dt).sin() * (-dt * 120.0).exp();
                        }
                    }
                    let got = det.process_sample_with_profile(x, 0.015, 0.05, profile);
                    let expected = analytical_step(sr, profile, x, 0.015, 0.05, &mut st);
                    assert_eq!(got.map(f32::to_bits), expected.map(f32::to_bits));
                    if got.is_some() {
                        onset_count += 1;
                    }
                    let (g_fast, g_slow, g_armed) = det.telemetry();
                    let (e_fast, e_slow, e_armed) = (
                        st.fb_env.fast.max(st.hf_env.fast),
                        st.fb_env.slow.max(st.hf_env.slow),
                        st.fb_env.armed || st.hf_env.armed,
                    );
                    assert_eq!(g_fast.to_bits(), e_fast.to_bits());
                    assert_eq!(g_slow.to_bits(), e_slow.to_bits());
                    assert_eq!(g_armed, e_armed);
                }
                assert!(onset_count >= 2, "expected onsets at sr={sr} {profile:?}");
            }
        }
    }
}
