//! Soft-knee compressor modelled on Web Audio's `DynamicsCompressorNode` as Chromium implements
//! it: a static curve (threshold, knee, ratio) on a peak envelope, plus Chromium's automatic makeup
//! gain, (1 / curve gain at 0 dBFS)^0.6, which sets how loud a compressed signal comes out.
//! Chromium's 6 ms look-ahead is left out to keep live latency down, so attacks are a little
//! less tamed than in the browser.

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CompressorSettings {
    pub threshold_db: f32,
    pub knee_db: f32,
    pub ratio: f32,
    pub attack_sec: f32,
    pub release_sec: f32,
}

impl CompressorSettings {
    /// The browser chain's output safety limiter.
    pub const LIMITER: Self = Self { threshold_db: -3.0, knee_db: 6.0, ratio: 12.0, attack_sec: 0.002, release_sec: 0.08 };

    /// Gain change in dB (≤ 0) for a level in dB, before makeup.
    pub fn gain_reduction_db(&self, level_db: f32) -> f32 {
        let over = level_db - self.threshold_db;
        let slope = 1.0 / self.ratio.max(1.0) - 1.0;
        let knee = self.knee_db.max(0.0);
        if knee > 0.0 && 2.0 * over.abs() <= knee {
            slope * (over + knee / 2.0).powi(2) / (2.0 * knee)
        } else if over > 0.0 {
            slope * over
        } else {
            0.0
        }
    }

    /// Chromium's automatic makeup gain, as a linear factor.
    pub fn makeup_gain(&self) -> f32 {
        10f32.powf(-0.6 * self.gain_reduction_db(0.0) / 20.0)
    }
}

pub struct Compressor {
    settings: CompressorSettings,
    attack_coef: f32,
    release_coef: f32,
    makeup: f32,
    env_db: f32,
}

impl Compressor {
    pub fn new(sample_rate: f32, settings: CompressorSettings) -> Self {
        let sr = sample_rate.max(8000.0);
        Self {
            attack_coef: (-1.0 / (settings.attack_sec.max(1e-4) * sr)).exp(),
            release_coef: (-1.0 / (settings.release_sec.max(1e-3) * sr)).exp(),
            makeup: settings.makeup_gain(),
            settings,
            env_db: -120.0,
        }
    }

    /// Mono in, mono out.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        x * self.gain_for(x.abs())
    }

    /// Stereo-linked: both channels get the gain of the louder one.
    #[inline]
    pub fn process_stereo(&mut self, l: f32, r: f32) -> (f32, f32) {
        let g = self.gain_for(l.abs().max(r.abs()));
        (l * g, r * g)
    }

    #[inline]
    fn gain_for(&mut self, level: f32) -> f32 {
        let level_db = 20.0 * level.max(1e-6).log10();
        let coef = if level_db > self.env_db { self.attack_coef } else { self.release_coef };
        self.env_db = level_db + coef * (self.env_db - level_db);
        10f32.powf(self.settings.gain_reduction_db(self.env_db) / 20.0) * self.makeup
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIM: CompressorSettings = CompressorSettings::LIMITER;

    fn sine_peak_after(comp: &mut Compressor, amp: f32) -> f32 {
        let mut peak = 0.0f32;
        for i in 0..48_000 {
            let x = amp * (2.0 * std::f32::consts::PI * 220.0 * i as f32 / 48_000.0).sin();
            let y = comp.process(x);
            if i > 24_000 {
                peak = peak.max(y.abs());
            }
        }
        peak
    }

    #[test]
    fn static_curve() {
        assert_eq!(LIM.gain_reduction_db(-20.0), 0.0);
        assert!(LIM.gain_reduction_db(-3.0) < 0.0, "inside the knee already reduces a little");
        let gr = LIM.gain_reduction_db(9.0);
        assert!((9.0 + gr - (LIM.threshold_db + 12.0 / LIM.ratio)).abs() < 1e-4);
    }

    #[test]
    fn makeup_follows_chromium_rule() {
        // Limiter: 2.75 dB of reduction at 0 dBFS → 0.6 × 2.75 = 1.65 dB of makeup.
        let db = 20.0 * LIM.makeup_gain().log10();
        assert!((db - 1.65).abs() < 0.01, "makeup {db} dB");
        let none = CompressorSettings { threshold_db: 0.0, knee_db: 0.0, ratio: 1.0, ..LIM };
        assert!((none.makeup_gain() - 1.0).abs() < 1e-6);
    }

    #[test]
    fn quiet_signal_gets_only_makeup() {
        let mut c = Compressor::new(48_000.0, LIM);
        let peak = sine_peak_after(&mut c, 0.05);
        assert!((peak - 0.05 * LIM.makeup_gain()).abs() < 1e-3, "peak {peak}");
    }

    #[test]
    fn loud_signal_is_held_down() {
        let mut c = Compressor::new(48_000.0, LIM);
        let peak = sine_peak_after(&mut c, 2.0);
        // +6 dBFS in: about -2.25 dBFS after the curve, +1.65 dB makeup ≈ -0.6 dBFS.
        assert!(peak < 1.05 && peak > 0.75, "peak {peak}");
    }

    #[test]
    fn stereo_link_uses_the_louder_channel() {
        let mut c = Compressor::new(48_000.0, LIM);
        let mut last = (0.0, 0.0);
        for _ in 0..4800 {
            last = c.process_stereo(2.0, 0.1);
        }
        assert!((last.0 / 2.0 - last.1 / 0.1).abs() < 1e-4, "same gain on both channels");
    }
}
