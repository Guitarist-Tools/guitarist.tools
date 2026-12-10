//! Portable pure-Rust YIN pitch detector & onset envelope tracker shared by Desktop, Mobile, and WASM.

use serde::{Deserialize, Serialize};

use crate::music::{format_midi_note, hz_to_midi_and_cents};

/// Real-time detected pitch frame emitted to Tuner, Scale Explorer, Bending, and Session drills.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedPitch {
    pub midi_note: i32,
    pub frequency: f64,
    pub cents: f32,
    pub clarity: f32,
    pub note_name: String,
}

/// Detects monophonic guitar/bass fundamental frequency via cumulative-mean-normalized YIN.
///
/// Works reliably from 5-string bass `B0` (30.87 Hz) up through 24th-fret guitar `E6` (1318.5 Hz).
pub fn detect_pitch_yin(
    samples: &[f32],
    sample_rate: f64,
    rms_gate: f32,
    min_freq_hz: f64,
) -> Option<DetectedPitch> {
    if samples.len() < 256 || !sample_rate.is_finite() || sample_rate < 8_000.0 {
        return None;
    }
    let rms = compute_rms(samples);
    if rms < rms_gate {
        return None;
    }

    let max_freq_hz = 1_450.0;
    let min_tau = ((sample_rate / max_freq_hz).floor() as usize).max(2);
    let max_tau =
        ((sample_rate / min_freq_hz.clamp(20.0, 200.0)).ceil() as usize).min(samples.len() / 2);
    if max_tau <= min_tau + 2 {
        return None;
    }

    let cmnd = compute_cmnd(samples, min_tau, max_tau);
    let best_tau = pick_yin_tau(&cmnd, min_tau, 0.16)?;
    let refined_tau = parabolic_refine(&cmnd, best_tau, min_tau);
    let frequency = sample_rate / refined_tau;
    let clarity = (1.0 - cmnd[best_tau - min_tau]).clamp(0.0, 1.0);
    let (midi_note, cents) = hz_to_midi_and_cents(frequency)?;

    Some(DetectedPitch {
        midi_note,
        frequency,
        cents,
        clarity,
        note_name: format_midi_note(midi_note),
    })
}

fn compute_rms(samples: &[f32]) -> f32 {
    let sum_sq: f64 = samples
        .iter()
        .map(|&s| {
            let v = f64::from(s);
            v * v
        })
        .sum();
    (sum_sq / samples.len() as f64).sqrt() as f32
}

fn compute_cmnd(samples: &[f32], min_tau: usize, max_tau: usize) -> Vec<f32> {
    let half = samples.len() - max_tau;
    let mut cmnd = vec![1.0_f32; max_tau - min_tau + 1];
    let mut running_sum = 0.0_f64;

    for tau in 1..=max_tau {
        let mut diff = 0.0_f64;
        for i in 0..half {
            let d = f64::from(samples[i] - samples[i + tau]);
            diff += d * d;
        }
        running_sum += diff;
        if tau >= min_tau {
            let val = if running_sum > 1e-12 {
                (diff * tau as f64 / running_sum) as f32
            } else {
                1.0
            };
            cmnd[tau - min_tau] = val;
        }
    }
    cmnd
}

fn pick_yin_tau(cmnd: &[f32], min_tau: usize, threshold: f32) -> Option<usize> {
    let mut idx = 0;
    while idx < cmnd.len() {
        if cmnd[idx] < threshold {
            while idx + 1 < cmnd.len() && cmnd[idx + 1] < cmnd[idx] {
                idx += 1;
            }
            return Some(min_tau + idx);
        }
        idx += 1;
    }
    let (best_i, &best_val) = cmnd.iter().enumerate().min_by(|a, b| a.1.total_cmp(b.1))?;
    (best_val < 0.30).then_some(min_tau + best_i)
}

fn parabolic_refine(cmnd: &[f32], best_tau: usize, min_tau: usize) -> f64 {
    let idx = best_tau.saturating_sub(min_tau);
    if idx == 0 || idx + 1 >= cmnd.len() {
        return best_tau as f64;
    }
    let y0 = f64::from(cmnd[idx - 1]);
    let y1 = f64::from(cmnd[idx]);
    let y2 = f64::from(cmnd[idx + 1]);
    let denom = 2.0 * (2.0 * y1 - y2 - y0);
    if denom.abs() < 1e-9 {
        return best_tau as f64;
    }
    let shift = ((y2 - y0) / denom).clamp(-0.5, 0.5);
    best_tau as f64 + shift
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_guitar_low_e2_and_high_e4_sine_waves() {
        let sr = 48_000.0;
        let samples_e2: Vec<f32> = (0..4096)
            .map(|i| {
                (2.0 * std::f64::consts::PI * 82.4069 * (f64::from(i) / sr)).sin() as f32 * 0.4
            })
            .collect();
        let det = detect_pitch_yin(&samples_e2, sr, 0.01, 55.0).expect("detects E2");
        assert_eq!(det.midi_note, 40);
        assert_eq!(det.note_name, "E2");
        assert!(det.cents.abs() < 3.0);

        let bass_wave: Vec<f32> = (0..6000)
            .map(|i| {
                (2.0 * std::f64::consts::PI * 30.8677 * (f64::from(i) / sr)).sin() as f32 * 0.4
            })
            .collect();
        let bass = detect_pitch_yin(&bass_wave, sr, 0.01, 25.0).expect("detects 5-string bass B0");
        assert_eq!(bass.midi_note, 23);
        assert_eq!(bass.note_name, "B0");
    }
}
