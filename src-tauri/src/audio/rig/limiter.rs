//! Output safety limiter with the browser chain's settings (DynamicsCompressorNode: threshold
//! -3 dB, knee 6 dB, ratio 12, attack 2 ms, release 80 ms). It uses a standard soft-knee static
//! curve on a peak envelope rather than Chromium's exact compressor (which also adds automatic
//! makeup gain), so loud passages can sit 1–2 dB lower than in the browser.

const THRESHOLD_DB: f32 = -3.0;
const KNEE_DB: f32 = 6.0;
const RATIO: f32 = 12.0;
const ATTACK_SEC: f32 = 0.002;
const RELEASE_SEC: f32 = 0.08;

pub struct Limiter {
    attack_coef: f32,
    release_coef: f32,
    env_db: f32,
}

/// Gain reduction in dB (≤ 0) for an input level in dB.
pub fn gain_reduction_db(level_db: f32) -> f32 {
    let over = level_db - THRESHOLD_DB;
    let slope = 1.0 / RATIO - 1.0;
    if 2.0 * over < -KNEE_DB {
        0.0
    } else if 2.0 * over.abs() <= KNEE_DB {
        slope * (over + KNEE_DB / 2.0).powi(2) / (2.0 * KNEE_DB)
    } else {
        slope * over
    }
}

impl Limiter {
    pub fn new(sample_rate: f32) -> Self {
        let sr = sample_rate.max(8000.0);
        Self {
            attack_coef: (-1.0 / (ATTACK_SEC * sr)).exp(),
            release_coef: (-1.0 / (RELEASE_SEC * sr)).exp(),
            env_db: -120.0,
        }
    }

    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        let level_db = 20.0 * x.abs().max(1e-6).log10();
        let coef = if level_db > self.env_db { self.attack_coef } else { self.release_coef };
        self.env_db = level_db + coef * (self.env_db - level_db);
        let gr = gain_reduction_db(self.env_db);
        x * 10f32.powf(gr / 20.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_curve() {
        assert_eq!(gain_reduction_db(-20.0), 0.0);
        assert!(gain_reduction_db(-3.0) < 0.0, "inside the knee already reduces a little");
        // Well above the knee: output = threshold + over / ratio.
        let gr = gain_reduction_db(9.0);
        assert!((9.0 + gr - (THRESHOLD_DB + 12.0 / RATIO)).abs() < 1e-4);
    }

    #[test]
    fn quiet_signal_passes_unchanged() {
        let mut lim = Limiter::new(48_000.0);
        for i in 0..4800 {
            let x = 0.1 * (i as f32 * 0.05).sin();
            assert!((lim.process(x) - x).abs() < 1e-6);
        }
    }

    #[test]
    fn loud_signal_is_held_down() {
        let mut lim = Limiter::new(48_000.0);
        let mut peak = 0.0f32;
        for i in 0..48_000 {
            let x = 2.0 * (2.0 * std::f32::consts::PI * 220.0 * i as f32 / 48_000.0).sin();
            let y = lim.process(x);
            if i > 4800 {
                peak = peak.max(y.abs());
            }
        }
        // 2.0 is +6 dBFS; at ratio 12 it settles near -2.25 dBFS (0.77).
        assert!(peak < 0.9, "peak {peak}");
        assert!(peak > 0.6, "peak {peak}");
    }
}
