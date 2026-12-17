//! Front-of-chain guitar/bass input conditioning: DC removal, sub-bass high-pass, and
//! surgical 50/60 Hz mains-hum comb notches.
//!
//! Runs immediately after input trim and **before** the input noise gate so AC hum and DC offset
//! from budget USB-C cables or unshielded pickups cannot hold the gate open or muddy high-gain
//! overdrive/amp stages. Uses `f64` biquad coefficients and state so narrow 50/60 Hz notches
//! remain unconditionally stable and deep even at 96 kHz and 192 kHz sample rates.

use std::f64::consts::{FRAC_1_SQRT_2, PI};

use serde::{Deserialize, Serialize};

use super::pedals::RigVoicing;

/// Selectable front-of-chain mains hum & rumble cleanup mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InputHumFilterMode {
    /// Completely bypassed (bit-identical passthrough).
    #[default]
    Off,
    /// Removes DC offset, sub-bass rumble, and 60 / 120 / 180 Hz mains hum (Americas, Japan-East).
    #[serde(rename = "60hz")]
    Hz60,
    /// Removes DC offset, sub-bass rumble, and 50 / 100 / 150 Hz mains hum (Europe, UK, AU, Asia).
    #[serde(rename = "50hz")]
    Hz50,
}

impl InputHumFilterMode {
    #[must_use]
    pub const fn fundamental_hz(self) -> Option<f64> {
        match self {
            Self::Off => None,
            Self::Hz60 => Some(60.0),
            Self::Hz50 => Some(50.0),
        }
    }
}

const GUITAR_HPF_HZ: f64 = 75.0;
const BASS_HPF_HZ: f64 = 32.0;
const NOTCH_QS: [f64; 3] = [12.0, 16.0, 20.0];

/// Double-precision Direct Form I biquad for numerically stiff low-frequency high-Q filters.
#[derive(Debug, Clone, Copy)]
struct Biquad64 {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    x1: f64,
    x2: f64,
    y1: f64,
    y2: f64,
}

impl Biquad64 {
    const fn identity() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            x1: 0.0,
            x2: 0.0,
            y1: 0.0,
            y2: 0.0,
        }
    }

    fn highpass(sample_rate: f64, freq_hz: f64, q: f64) -> Self {
        let w0 = (2.0 * PI * freq_hz / sample_rate).clamp(1e-6, PI - 1e-6);
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q.max(1e-4));
        let a0 = 1.0 + alpha;
        Self {
            b0: f64::midpoint(1.0, cos) / a0,
            b1: -(1.0 + cos) / a0,
            b2: f64::midpoint(1.0, cos) / a0,
            a1: (-2.0 * cos) / a0,
            a2: (1.0 - alpha) / a0,
            x1: 0.0,
            x2: 0.0,
            y1: 0.0,
            y2: 0.0,
        }
    }

    fn notch(sample_rate: f64, freq_hz: f64, q: f64) -> Self {
        let w0 = (2.0 * PI * freq_hz / sample_rate).clamp(1e-6, PI - 1e-6);
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q.max(1e-4));
        let a0 = 1.0 + alpha;
        Self {
            b0: 1.0 / a0,
            b1: (-2.0 * cos) / a0,
            b2: 1.0 / a0,
            a1: (-2.0 * cos) / a0,
            a2: (1.0 - alpha) / a0,
            x1: 0.0,
            x2: 0.0,
            y1: 0.0,
            y2: 0.0,
        }
    }

    const fn retune(&mut self, other: Self) {
        self.b0 = other.b0;
        self.b1 = other.b1;
        self.b2 = other.b2;
        self.a1 = other.a1;
        self.a2 = other.a2;
    }

    #[inline]
    fn process(&mut self, x: f64) -> f64 {
        let mut y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2
            - self.a1 * self.y1
            - self.a2 * self.y2;
        if y.abs() < 1e-30 {
            y = 0.0;
        }
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

/// Real-time, zero-allocation input hum & rumble filter bank.
///
/// The 2nd-order `f64` Butterworth high-pass filter already places a double zero at DC (`z = 1`),
/// rejecting DC offset and sub-bass rumble consistently across 44.1–192 kHz without an extra
/// fixed-pole DC blocker whose cutoff would drift upward at high sample rates.
pub struct InputCleanup {
    sample_rate: f64,
    mode: InputHumFilterMode,
    voicing: RigVoicing,
    hpf: Biquad64,
    notches: [Biquad64; 3],
}

impl InputCleanup {
    #[must_use]
    pub fn new(sample_rate: f32) -> Self {
        let mut cleanup = Self {
            sample_rate: f64::from(sample_rate.max(8_000.0)),
            mode: InputHumFilterMode::Off,
            voicing: RigVoicing::Guitar,
            hpf: Biquad64::identity(),
            notches: [Biquad64::identity(); 3],
        };
        cleanup.configure(InputHumFilterMode::Off, RigVoicing::Guitar);
        cleanup
    }

    pub fn configure(&mut self, mode: InputHumFilterMode, voicing: RigVoicing) {
        if self.mode == mode && self.voicing == voicing {
            return;
        }
        let was_off = self.mode == InputHumFilterMode::Off;
        self.mode = mode;
        self.voicing = voicing;

        let Some(base_hz) = mode.fundamental_hz() else {
            self.hpf = Biquad64::identity();
            self.notches = [Biquad64::identity(); 3];
            return;
        };

        let hpf_hz = match voicing {
            RigVoicing::Bass => BASS_HPF_HZ,
            RigVoicing::Guitar => GUITAR_HPF_HZ,
        };
        let next_hpf = Biquad64::highpass(self.sample_rate, hpf_hz, FRAC_1_SQRT_2);
        if was_off {
            self.hpf = next_hpf;
        } else {
            self.hpf.retune(next_hpf);
        }

        for (idx, (&q, notch)) in NOTCH_QS.iter().zip(self.notches.iter_mut()).enumerate() {
            let freq = base_hz * (idx + 1) as f64;
            let next = Biquad64::notch(self.sample_rate, freq, q);
            if was_off {
                *notch = next;
            } else {
                notch.retune(next);
            }
        }
    }

    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        if self.mode == InputHumFilterMode::Off {
            return x;
        }
        let mut y = self.hpf.process(f64::from(x));
        for notch in &mut self.notches {
            y = notch.process(y);
        }
        y as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f32 = 48_000.0;

    fn sine_rms_after_settle(cleanup: &mut InputCleanup, sr: f32, freq_hz: f32) -> f32 {
        let mut sum_sq = 0.0_f64;
        let total = sr as usize;
        let start = total / 2;
        for i in 0..total {
            let x = (2.0 * std::f32::consts::PI * freq_hz * i as f32 / sr).sin();
            let y = cleanup.process(x);
            if i >= start {
                sum_sq += f64::from(y) * f64::from(y);
            }
        }
        (sum_sq / (total - start) as f64).sqrt() as f32
    }

    #[test]
    fn off_mode_is_bit_identical_passthrough() {
        let mut cleanup = InputCleanup::new(SR);
        for s in [-0.75_f32, 0.0, 0.123_456, 0.99] {
            assert_eq!(cleanup.process(s).to_bits(), s.to_bits());
        }
    }

    #[test]
    fn hz60_mode_notches_mains_hum_and_preserves_guitar_midband() {
        for sr in [48_000.0_f32, 96_000.0] {
            for hum_hz in [60.0_f32, 120.0, 180.0] {
                let mut c = InputCleanup::new(sr);
                c.configure(InputHumFilterMode::Hz60, RigVoicing::Guitar);
                let rms = sine_rms_after_settle(&mut c, sr, hum_hz);
                let db = 20.0 * (rms / std::f32::consts::FRAC_1_SQRT_2).max(1e-7).log10();
                assert!(
                    db < -35.0,
                    "expected {hum_hz} Hz hum at {sr} Hz attenuated below -35 dB, got {db:.1} dB"
                );
            }
        }

        let mut cleanup = InputCleanup::new(SR);
        cleanup.configure(InputHumFilterMode::Hz60, RigVoicing::Guitar);
        let mid_rms = sine_rms_after_settle(&mut cleanup, SR, 440.0);
        let mid_db = 20.0
            * (mid_rms / std::f32::consts::FRAC_1_SQRT_2)
                .max(1e-7)
                .log10();
        assert!(
            mid_db.abs() < 0.5,
            "expected 440 Hz passband within ±0.5 dB, got {mid_db:.2} dB"
        );
    }

    #[test]
    fn hz50_mode_notches_50hz_harmonics_and_bass_keeps_low_e() {
        for hum_hz in [50.0_f32, 100.0, 150.0] {
            let mut c = InputCleanup::new(SR);
            c.configure(InputHumFilterMode::Hz50, RigVoicing::Guitar);
            let rms = sine_rms_after_settle(&mut c, SR, hum_hz);
            let db = 20.0 * (rms / std::f32::consts::FRAC_1_SQRT_2).max(1e-7).log10();
            assert!(
                db < -35.0,
                "expected {hum_hz} Hz hum attenuated below -35 dB, got {db:.1} dB"
            );
        }

        // Bass voicing uses 32 Hz HPF so low E1 (41.2 Hz) remains strong across 48/96/192 kHz,
        // while DC offset is completely rejected by the HPF's double zero at DC.
        for sr in [48_000.0_f32, 96_000.0, 192_000.0] {
            let mut bass = InputCleanup::new(sr);
            bass.configure(InputHumFilterMode::Hz60, RigVoicing::Bass);
            let low_e_rms = sine_rms_after_settle(&mut bass, sr, 41.2);
            let low_e_db = 20.0
                * (low_e_rms / std::f32::consts::FRAC_1_SQRT_2)
                    .max(1e-7)
                    .log10();
            assert!(
                low_e_db > -2.5,
                "expected bass low E (41.2 Hz) at {sr} Hz to stay above -2.5 dB, got {low_e_db:.2} dB"
            );

            let mut dc_test = InputCleanup::new(sr);
            dc_test.configure(InputHumFilterMode::Hz60, RigVoicing::Bass);
            let mut y = 0.0_f32;
            for _ in 0..(sr as usize) {
                y = dc_test.process(0.5);
            }
            assert!(
                y.abs() < 1e-4,
                "expected HPF to reject DC at {sr} Hz, got {y}"
            );
        }
    }

    #[test]
    fn json_serialization_matches_expected_wire_values() {
        assert_eq!(
            serde_json::to_string(&InputHumFilterMode::Off).unwrap(),
            "\"off\""
        );
        assert_eq!(
            serde_json::to_string(&InputHumFilterMode::Hz60).unwrap(),
            "\"60hz\""
        );
        assert_eq!(
            serde_json::to_string(&InputHumFilterMode::Hz50).unwrap(),
            "\"50hz\""
        );
        assert_eq!(
            serde_json::from_str::<InputHumFilterMode>("\"60hz\"").unwrap(),
            InputHumFilterMode::Hz60
        );
    }
}
