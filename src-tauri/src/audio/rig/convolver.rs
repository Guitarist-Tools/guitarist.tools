//! Speaker cabinet IR convolution for the live rig.
//!
//! Level matches Web Audio's `ConvolverNode` with `normalize = true`, which the browser chain
//! uses: scale = 1 / RMS(IR) * 0.00125 * (44100 / sampleRate), with RMS floored at 0.000125.
//! The scale is taken over the full IR before any truncation so a long IR keeps its level.
//!
//! Convolution is direct-form over a doubled history buffer, which keeps the inner loop a
//! contiguous dot product the compiler vectorises. Cab IRs carry nearly all their energy in the
//! first few thousand taps, so very long files are cut to `MAX_TAPS` with a short fade-out.

const GAIN_CALIBRATION: f64 = 0.00125;
const GAIN_CALIBRATION_SAMPLE_RATE: f64 = 44_100.0;
const MIN_POWER: f64 = 0.000125;

/// ~170 ms at 48 kHz. Measured cost at this length is a few percent of one core.
pub const MAX_TAPS: usize = 8192;
const FADE_OUT_TAPS: usize = 256;

/// Web Audio's normalisation scale for a mono IR.
pub fn web_audio_normalization_scale(ir: &[f32], sample_rate: f64) -> f32 {
    if ir.is_empty() {
        return 0.0;
    }
    let power_sum: f64 = ir.iter().map(|&s| (s as f64) * (s as f64)).sum();
    let mut power = (power_sum / ir.len() as f64).sqrt();
    if !power.is_finite() || power < MIN_POWER {
        power = MIN_POWER;
    }
    let mut scale = 1.0 / power * GAIN_CALIBRATION;
    if sample_rate > 0.0 {
        scale *= GAIN_CALIBRATION_SAMPLE_RATE / sample_rate;
    }
    scale as f32
}

pub struct Convolver {
    /// Taps, scaled and stored reversed so output = dot(history window, taps).
    taps_rev: Vec<f32>,
    /// Each input is written twice (at `pos` and `pos + n`) so any window is contiguous.
    history: Vec<f32>,
    pos: usize,
}

impl Convolver {
    /// Builds a convolver. Allocates: call off the audio thread.
    pub fn new(ir: &[f32], sample_rate: f64) -> Option<Self> {
        if ir.is_empty() || ir.iter().any(|s| !s.is_finite()) {
            return None;
        }
        let scale = web_audio_normalization_scale(ir, sample_rate);
        let n = ir.len().min(MAX_TAPS);
        let mut taps: Vec<f32> = ir[..n].iter().map(|&s| s * scale).collect();
        if ir.len() > MAX_TAPS {
            let fade = FADE_OUT_TAPS.min(n);
            for i in 0..fade {
                taps[n - fade + i] *= 1.0 - (i as f32 + 1.0) / fade as f32;
            }
        }
        taps.reverse();
        Some(Self { taps_rev: taps, history: vec![0.0; 2 * n], pos: 0 })
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.taps_rev.len()
    }

    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        let n = self.taps_rev.len();
        self.history[self.pos] = x;
        self.history[self.pos + n] = x;
        self.pos = (self.pos + 1) % n;
        // Window = the last n inputs, oldest first, matching the reversed taps.
        let window = &self.history[self.pos..self.pos + n];
        dot(window, &self.taps_rev)
    }

    #[cfg(test)]
    pub fn process_block(&mut self, block: &mut [f32]) {
        for s in block.iter_mut() {
            *s = self.process(*s);
        }
    }
}

#[inline]
fn dot(a: &[f32], b: &[f32]) -> f32 {
    // Eight independent accumulators let LLVM vectorise without reassociation flags.
    let mut acc = [0.0f32; 8];
    let chunks = a.len() / 8;
    for c in 0..chunks {
        let i = c * 8;
        for k in 0..8 {
            acc[k] += a[i + k] * b[i + k];
        }
    }
    let mut sum: f32 = acc.iter().sum();
    for i in chunks * 8..a.len() {
        sum += a[i] * b[i];
    }
    sum
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalization_matches_web_audio_formula() {
        // Unit impulse, length 1: power = 1 → scale = 0.00125 * 44100/48000.
        let s = web_audio_normalization_scale(&[1.0], 48_000.0);
        assert!((s - 0.00125 * 44_100.0 / 48_000.0).abs() < 1e-9);
        // Silent IR floors the power.
        let silent = web_audio_normalization_scale(&[0.0; 16], 44_100.0);
        assert!((silent - (1.0 / 0.000125 * 0.00125) as f32).abs() < 1e-3);
    }

    #[test]
    fn impulse_reproduces_scaled_ir() {
        let ir = [0.5, 0.25, -0.125, 0.0625];
        let scale = web_audio_normalization_scale(&ir, 48_000.0);
        let mut conv = Convolver::new(&ir, 48_000.0).unwrap();
        let mut out = vec![1.0, 0.0, 0.0, 0.0, 0.0, 0.0];
        conv.process_block(&mut out);
        for (i, &tap) in ir.iter().enumerate() {
            assert!((out[i] - tap * scale).abs() < 1e-6, "tap {i}");
        }
        assert!(out[4].abs() < 1e-9 && out[5].abs() < 1e-9);
    }

    #[test]
    fn matches_naive_convolution_across_blocks() {
        let ir: Vec<f32> = (0..37).map(|i| ((i * 7919) % 13) as f32 / 13.0 - 0.5).collect();
        let input: Vec<f32> = (0..500).map(|i| ((i * 104729) % 17) as f32 / 17.0 - 0.5).collect();
        let scale = web_audio_normalization_scale(&ir, 48_000.0);
        let mut expected = vec![0.0f32; input.len()];
        for n in 0..input.len() {
            for k in 0..ir.len().min(n + 1) {
                expected[n] += input[n - k] * ir[k] * scale;
            }
        }
        let mut conv = Convolver::new(&ir, 48_000.0).unwrap();
        let mut out = input.clone();
        for chunk in out.chunks_mut(64) {
            conv.process_block(chunk);
        }
        for (a, b) in out.iter().zip(&expected) {
            assert!((a - b).abs() < 1e-4);
        }
    }

    #[test]
    fn long_irs_are_truncated_with_fade_and_keep_full_length_scale() {
        let ir = vec![0.01f32; MAX_TAPS * 3];
        let conv = Convolver::new(&ir, 48_000.0).unwrap();
        assert_eq!(conv.len(), MAX_TAPS);
        let scale = web_audio_normalization_scale(&ir, 48_000.0);
        // Reversed storage: index 0 is the faded last tap, the end is the first tap.
        assert!(conv.taps_rev[0].abs() < 1e-9);
        assert!((conv.taps_rev[MAX_TAPS - 1] - 0.01 * scale).abs() < 1e-6);
    }

    #[test]
    fn rejects_empty_or_non_finite_irs() {
        assert!(Convolver::new(&[], 48_000.0).is_none());
        assert!(Convolver::new(&[f32::NAN, 1.0], 48_000.0).is_none());
    }
}
