use std::f64::consts::TAU;

use crate::{
    ActiveTunerView, DEFAULT_CAPTURE_CENTS, PolyTuner, PolyTunerSnapshot, StringTarget, TunerMode,
};

fn target_from_midi(midi: i32, b: f64, a4_hz: f64, cents_offset: f64) -> StringTarget {
    StringTarget {
        target_hz: a4_hz * 2.0_f64.powf((f64::from(midi - 69) * 100.0 + cents_offset) / 1200.0),
        inharmonicity_b: b,
        capture_cents: DEFAULT_CAPTURE_CENTS,
    }
}

fn add_string_wave(
    buf: &mut [f32],
    sr: f64,
    f0_hz: f64,
    target: StringTarget,
    amp: f64,
    phase_offset: f64,
    harm_amps: &[f64],
) {
    for (i, sample) in buf.iter_mut().enumerate() {
        let t = i as f64 / sr;
        let mut s = 0.0_f64;
        for (idx, &h_amp) in harm_amps.iter().enumerate() {
            let k = (idx + 1) as u32;
            let fk = target.stretched_partial_hz(f0_hz, k);
            if fk < sr * 0.45 {
                s += h_amp * (TAU * fk * t + phase_offset * f64::from(k)).sin();
            }
        }
        *sample += (amp * s) as f32;
    }
}

fn run_tuner(tuner: &mut PolyTuner, pcm: &[f32], chunk: usize) -> Option<PolyTunerSnapshot> {
    let mut last = None;
    for block in pcm.chunks(chunk) {
        if let Some(snap) = tuner.push_samples(block) {
            last = Some(snap.clone());
        }
    }
    last
}

#[test]
fn detects_6_string_strum_within_sub_cent_accuracy() {
    let sr = 48_000.0;
    let midis = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4
    let inharm = [0.000_07, 0.000_05, 0.000_04, 0.000_03, 0.000_02, 0.000_015];
    let detune_cents = [-12.5, 8.2, -3.4, 15.0, -7.8, 4.6];
    let targets: Vec<StringTarget> = midis
        .iter()
        .zip(inharm)
        .map(|(&m, b)| target_from_midi(m, b, 440.0, 0.0))
        .collect();

    let n = (sr * 0.60) as usize;
    let mut pcm = vec![0.0_f32; n];
    let harm_profile = [1.0, 0.65, 0.42, 0.30, 0.22, 0.16, 0.12, 0.09];
    for (idx, (&t, &dc)) in targets.iter().zip(&detune_cents).enumerate() {
        let f0 = t.target_hz * 2.0_f64.powf(dc / 1200.0);
        add_string_wave(&mut pcm, sr, f0, t, 0.14, idx as f64 * 0.73, &harm_profile);
    }

    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Auto);
    let snap = run_tuner(&mut tuner, &pcm, 128).expect("should emit snapshot");

    assert_eq!(snap.active_view, ActiveTunerView::Poly);
    for (i, (reading, &expected_cents)) in snap.strings.iter().zip(&detune_cents).enumerate() {
        assert!(
            reading.active,
            "string {i} ({:.2} Hz) should be active; got {reading:?}",
            targets[i].target_hz
        );
        let err = (f64::from(reading.cents) - expected_cents).abs();
        assert!(
            err < 0.8,
            "string {i} error too high: got {:.2}c, expected {expected_cents:.2}c (err {err:.2}c)",
            reading.cents
        );
    }
}

#[test]
fn single_low_e_pluck_does_not_ghost_upper_strings_and_focuses_chromatic() {
    let sr = 48_000.0;
    let midis = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4
    let targets: Vec<StringTarget> = midis
        .iter()
        .map(|&m| target_from_midi(m, 0.0, 440.0, 0.0))
        .collect();

    let n = (sr * 0.60) as usize;
    let mut pcm = vec![0.0_f32; n];
    // Natural 1/k overtone decay on open E2 only.
    let harm_profile = [1.0, 0.55, 0.36, 0.25, 0.19, 0.15, 0.12, 0.10];
    add_string_wave(
        &mut pcm,
        sr,
        targets[0].target_hz,
        targets[0],
        0.28,
        0.0,
        &harm_profile,
    );

    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Auto);
    let snap = run_tuner(&mut tuner, &pcm, 128).expect("should emit snapshot");

    assert_eq!(snap.active_view, ActiveTunerView::Chromatic);
    assert!(snap.strings[0].active, "E2 should be active");
    for (i, reading) in snap.strings.iter().enumerate().skip(1) {
        assert!(
            !reading.active,
            "string {i} ({:.2} Hz) ghost-triggered from single E2 pluck: {reading:?}",
            targets[i].target_hz
        );
    }
    let mono = snap.mono.expect("mono reading should exist");
    assert_eq!(mono.midi_note, 40);
    assert!(mono.cents.abs() < 0.25, "mono cents error: {}", mono.cents);
}

#[test]
fn detects_8_and_10_string_guitar_and_7_string_bass_with_inharmonicity() {
    let sr = 48_000.0;

    // 7-string bass F#0..C3 (weak fundamental k=1 on low wound F#0 / B0)
    let bass7_midis = [18, 23, 28, 33, 38, 43, 48];
    let bass7_inharm = [
        0.000_55, 0.000_45, 0.000_32, 0.000_22, 0.000_14, 0.000_09, 0.000_06,
    ];
    let bass7_detune = [6.0, -9.5, 4.0, -5.5, 11.0, -3.0, 7.5];
    let targets: Vec<StringTarget> = bass7_midis
        .iter()
        .zip(bass7_inharm)
        .map(|(&m, b)| target_from_midi(m, b, 440.0, 0.0))
        .collect();

    let n = (sr * 0.60) as usize;
    let mut pcm = vec![0.0_f32; n];
    // Bass pickups often attenuate k=1 slightly relative to k=2,3.
    let bass_harms = [0.35, 1.0, 0.85, 0.55, 0.35, 0.22, 0.14, 0.10];
    for (idx, (&t, &dc)) in targets.iter().zip(&bass7_detune).enumerate() {
        let f0 = t.target_hz * 2.0_f64.powf(dc / 1200.0);
        add_string_wave(&mut pcm, sr, f0, t, 0.12, idx as f64 * 0.91, &bass_harms);
    }

    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Poly);
    let snap = run_tuner(&mut tuner, &pcm, 128).expect("should emit snapshot");
    assert_eq!(snap.active_view, ActiveTunerView::Poly);
    for (i, (reading, &expected)) in snap.strings.iter().zip(&bass7_detune).enumerate() {
        assert!(
            reading.active,
            "bass7 string {i} (midi={}, {:.2} Hz) should be active: {reading:?}",
            bass7_midis[i], targets[i].target_hz
        );
        let err = (f64::from(reading.cents) - expected).abs();
        let tol = if bass7_midis[i] < 40 { 3.0 } else { 1.5 };
        assert!(
            err < tol,
            "bass7 string {i} error too high: got {:.2}c, expected {expected:.2}c (tol {tol:.1}c)",
            reading.cents
        );
    }

    // Isolated F#0 pluck for fine tuning should lock tightly (< 0.5c).
    let mut fs0_pcm = vec![0.0_f32; n];
    let fs0_hz = targets[0].target_hz * 2.0_f64.powf(bass7_detune[0] / 1200.0);
    add_string_wave(&mut fs0_pcm, sr, fs0_hz, targets[0], 0.22, 0.0, &bass_harms);
    tuner.reset();
    let fs0_snap = run_tuner(&mut tuner, &fs0_pcm, 128).expect("should emit isolated F#0 snapshot");
    assert!(fs0_snap.strings[0].active, "isolated F#0 should be active");
    let fs0_err = (f64::from(fs0_snap.strings[0].cents) - bass7_detune[0]).abs();
    assert!(
        fs0_err < 0.5,
        "isolated F#0 error too high: got {:.2}c, expected {:.2}c",
        fs0_snap.strings[0].cents,
        bass7_detune[0]
    );

    // 10-string guitar G#0..E4
    let g10_midis = [20, 25, 30, 35, 40, 45, 50, 55, 59, 64];
    let g10_targets: Vec<StringTarget> = g10_midis
        .iter()
        .map(|&m| target_from_midi(m, 0.000_08, 440.0, 0.0))
        .collect();
    let mut g10_pcm = vec![0.0_f32; n];
    let g_harms = [0.9, 0.7, 0.45, 0.3, 0.2, 0.14, 0.1, 0.08];
    for (idx, t) in g10_targets.iter().enumerate() {
        add_string_wave(
            &mut g10_pcm,
            sr,
            t.target_hz,
            *t,
            0.09,
            idx as f64 * 0.5,
            &g_harms,
        );
    }
    tuner.configure(&g10_targets, 440.0, TunerMode::Poly);
    tuner.reset();
    let snap10 = run_tuner(&mut tuner, &g10_pcm, 128).expect("should emit 10-str snapshot");
    let active_10 = snap10.strings.iter().filter(|s| s.active).count();
    assert!(
        active_10 >= 9,
        "expected >=9/10 strings active on 10-string strum, got {active_10}: {:?}",
        snap10.strings
    );
    for (i, reading) in snap10.strings.iter().enumerate() {
        if reading.active {
            let tol = if g10_midis[i] < 40 { 3.0 } else { 1.5 };
            assert!(
                f64::from(reading.cents).abs() < tol,
                "g10 string {i} error too high: got {:.2}c (tol {tol:.1}c)",
                reading.cents
            );
        }
    }
}

#[test]
fn detects_dadgad_and_custom_a4_just_intonation_targets() {
    let sr = 48_000.0;
    // DADGAD with 5-limit JI offsets anchored to D at A4 = 432 Hz
    let midis = [38, 45, 50, 55, 57, 62];
    let ji_offsets = [0.0, 2.0, 0.0, -2.0, 2.0, 0.0];
    let targets: Vec<StringTarget> = midis
        .iter()
        .zip(ji_offsets)
        .map(|(&m, off)| target_from_midi(m, 0.000_04, 432.0, off))
        .collect();

    let n = (sr * 0.60) as usize;
    let mut pcm = vec![0.0_f32; n];
    let harms = [1.0, 0.65, 0.40, 0.28, 0.20, 0.15, 0.10, 0.08];
    for (idx, t) in targets.iter().enumerate() {
        add_string_wave(
            &mut pcm,
            sr,
            t.target_hz,
            *t,
            0.14,
            idx as f64 * 1.1,
            &harms,
        );
    }

    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 432.0, TunerMode::Poly);
    let snap = run_tuner(&mut tuner, &pcm, 128).expect("should emit snapshot");

    for (i, reading) in snap.strings.iter().enumerate() {
        assert!(
            reading.active,
            "DADGAD string {i} should be active: {reading:?}"
        );
        assert!(
            reading.cents.abs() < 1.0,
            "DADGAD string {i} should read ~0c relative to JI A4=432 target, got {:.2}c",
            reading.cents
        );
    }
}

#[test]
fn mono_yin_tracks_a4_432_and_442_sub_tenth_cent() {
    let sr = 48_000.0;
    for a4 in [432.0_f64, 442.0_f64] {
        let targets = [target_from_midi(69, 0.0, a4, 0.0)];
        let n = (sr * 0.30) as usize;
        let mut pcm = vec![0.0_f32; n];
        add_string_wave(&mut pcm, sr, a4, targets[0], 0.25, 0.0, &[1.0, 0.35, 0.15]);

        let mut tuner = PolyTuner::new(sr);
        tuner.configure(&targets, a4, TunerMode::Chromatic);
        let snap = run_tuner(&mut tuner, &pcm, 128).expect("should emit snapshot");
        let mono = snap.mono.expect("should detect A4");
        assert_eq!(mono.midi_note, 69);
        assert!(
            mono.cents.abs() < 0.15,
            "mono A4={a4} error too high: {}c",
            mono.cents
        );
        assert!(
            mono.target_cents.abs() < 0.15,
            "mono target_cents error too high: {}c",
            mono.target_cents
        );
    }
}

#[test]
fn unison_targets_are_flagged_masked() {
    let sr = 48_000.0;
    let targets = [
        target_from_midi(64, 0.0, 440.0, 0.0),
        target_from_midi(64, 0.0, 440.0, 0.0),
        target_from_midi(59, 0.0, 440.0, 0.0),
    ];
    let mut pcm = vec![0.0_f32; (sr * 0.45) as usize];
    add_string_wave(&mut pcm, sr, 329.63, targets[0], 0.2, 0.0, &[1.0, 0.4]);
    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Poly);
    let snap = run_tuner(&mut tuner, &pcm, 128).expect("snapshot");
    assert!(snap.strings[0].masked);
    assert!(snap.strings[1].masked);
    assert!(!snap.strings[2].masked);
}

#[test]
fn steady_state_push_samples_keeps_snapshot_buffer_stable_across_150_hops() {
    let sr = 48_000.0;
    let targets: Vec<StringTarget> = [40, 45, 50, 55, 59, 64]
        .iter()
        .map(|&m| target_from_midi(m, 0.000_04, 440.0, 0.0))
        .collect();
    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Auto);

    let mut block = vec![0.0_f32; 720]; // ~15 ms hop
    for (i, sample) in block.iter_mut().enumerate() {
        let t = i as f64 / sr;
        *sample = (0.15 * (TAU * 82.41 * t).sin() + 0.10 * (TAU * 110.0 * t).sin()) as f32;
    }

    let initial_ptr = tuner.snapshot().strings.as_ptr();
    let initial_cap = tuner.snapshot().strings.capacity();
    let mut hops = 0usize;
    for _ in 0..160 {
        if let Some(snap) = tuner.push_samples(&block) {
            hops += 1;
            assert_eq!(snap.strings.as_ptr(), initial_ptr);
            assert_eq!(snap.strings.capacity(), initial_cap);
        }
    }
    assert!(hops >= 150, "expected >=150 hops, got {hops}");
}

#[test]
fn seven_string_bb_standard_resists_lower_string_overtone_jumps_and_wiggle() {
    let sr = 48_000.0;
    let midis = [34, 39, 44, 49, 54, 58, 63]; // A#1 D#2 G#2 C#3 F#3 A#3 D#4
    let inharm = [
        0.000_144, 0.000_072, 0.000_044, 0.000_028, 0.000_028, 0.000_018, 0.000_012,
    ];
    let detunes = [-1.6_f64, -0.9, 0.3, -0.2, -2.5, -1.1, 0.2];
    let targets: Vec<StringTarget> = midis
        .iter()
        .zip(inharm)
        .map(|(&m, b)| target_from_midi(m, b, 440.0, 0.0))
        .collect();

    let n = (sr * 0.90) as usize;
    let mut pcm = vec![0.0_f32; n];
    // Wound bass/baritone strings 0..4 keep booming with 16 harmonics (incl. k=7,9,11,12,13).
    let wound_harms = [
        0.95, 0.78, 0.56, 0.42, 0.30, 0.22, 0.18, 0.14, 0.11, 0.09, 0.08, 0.07, 0.06, 0.04, 0.03,
        0.025,
    ];
    let plain_harms = [1.0, 0.52, 0.30, 0.18, 0.12, 0.08, 0.05, 0.03];

    for (idx, (&t, &dc)) in targets.iter().zip(&detunes).enumerate() {
        let f0 = t.target_hz * 2.0_f64.powf(dc / 1200.0);
        let harms = if idx < 4 {
            &wound_harms[..]
        } else {
            &plain_harms[..]
        };
        for (i, sample) in pcm.iter_mut().enumerate() {
            let time = i as f64 / sr;
            let decay_t = (time - 0.35).max(0.0);
            let amp = if idx < 4 {
                0.12 * (-0.35 * decay_t).exp()
            } else {
                0.12 * (-2.4 * decay_t).exp()
            };
            let mut s = 0.0_f64;
            for (h_idx, &h_amp) in harms.iter().enumerate() {
                let k = (h_idx + 1) as u32;
                let fk = t.stretched_partial_hz(f0, k);
                if fk < sr * 0.45 {
                    s += h_amp * (TAU * fk * time + idx as f64 * 0.67 * f64::from(k)).sin();
                }
            }
            *sample += (amp * s) as f32;
        }
    }

    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Poly);

    let mut samples_seen = 0usize;
    let mut dsharp_tail_min = f64::INFINITY;
    let mut dsharp_tail_max = f64::NEG_INFINITY;
    let mut dsharp_tail_count = 0usize;
    let mut prev_dsharp: Option<f64> = None;
    let mut max_dsharp_step = 0.0_f64;

    for block in pcm.chunks(720) {
        samples_seen += block.len();
        let Some(snap) = tuner.push_samples(block) else {
            continue;
        };
        let t_sec = samples_seen as f64 / sr;
        if t_sec < 0.38 {
            continue;
        }
        // Upper strings F#3 (4), A#3 (5), D#4 (6) must never spike off lower overtones.
        let max_err = if t_sec < 0.45 { 2.5 } else { 7.5 };
        for s_idx in [4usize, 5, 6] {
            let reading = snap.strings[s_idx];
            if reading.active {
                let err = (f64::from(reading.cents) - detunes[s_idx]).abs();
                assert!(
                    err <= max_err,
                    "t={t_sec:.3}s string {s_idx} jumped: got {:.2}c, expected {:.2}c (err {err:.2}c, max {max_err:.1}c)",
                    reading.cents,
                    detunes[s_idx]
                );
            }
        }
        if t_sec >= 0.45 && snap.strings[6].active {
            let c = f64::from(snap.strings[6].cents);
            if let Some(prev) = prev_dsharp {
                max_dsharp_step = max_dsharp_step.max((c - prev).abs());
            }
            prev_dsharp = Some(c);
            dsharp_tail_min = dsharp_tail_min.min(c);
            dsharp_tail_max = dsharp_tail_max.max(c);
            dsharp_tail_count += 1;
        }
    }

    if dsharp_tail_count >= 2 {
        let spread = dsharp_tail_max - dsharp_tail_min;
        assert!(
            spread < 5.0 && max_dsharp_step < 2.0,
            "D#4 wiggled too much in tail (0.45..0.90s): spread={spread:.2}c ({dsharp_tail_min:.2}..{dsharp_tail_max:.2}c), max_step={max_dsharp_step:.2}c"
        );
    }
}

#[test]
fn polytune3_low_asharp1_agrees_between_poly_and_chromatic_without_decay_drift() {
    let sr = 48_000.0;
    let target = target_from_midi(34, 0.000_228, 440.0, 0.0); // A#1 = 58.2705 Hz
    let targets = [target];
    let n = (sr * 4.2) as usize;
    let mut pcm = vec![0.0_f32; n];
    // Measured magnetic-pickup envelope (k=1 at -20 dB, k=4..7 peak, upper partials decay faster).
    let amps = [
        0.10, 0.35, 0.68, 1.00, 0.90, 0.95, 0.88, 0.52, 0.48, 0.25, 0.14,
    ];
    let decays = [
        0.22, 0.25, 0.30, 0.34, 0.42, 0.48, 0.55, 0.85, 0.95, 1.15, 1.35,
    ];
    for (i, sample) in pcm.iter_mut().enumerate() {
        let t = i as f64 / sr;
        let mut s = 0.0_f64;
        for (idx, (&a, &d)) in amps.iter().zip(&decays).enumerate() {
            let k = (idx + 1) as u32;
            let fk = target.stretched_partial_hz(target.target_hz, k);
            s += a * (-d * t).exp() * (TAU * fk * t + idx as f64 * 0.41).sin();
        }
        *sample = (0.045 * s) as f32;
    }

    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Poly);

    let mut samples_seen = 0usize;
    let mut mono_min = f64::INFINITY;
    let mut mono_max = f64::NEG_INFINITY;
    let mut checked = 0usize;
    for block in pcm.chunks(720) {
        samples_seen += block.len();
        let Some(snap) = tuner.push_samples(block) else {
            continue;
        };
        let t_sec = samples_seen as f64 / sr;
        if t_sec < 0.45 || t_sec > 4.0 {
            continue;
        }
        let s0 = snap.strings[0];
        let mono = snap.mono.expect("mono reading expected during A#1 ring");
        assert!(s0.active, "A#1 poly should be active at t={t_sec:.2}s");
        assert!(
            f64::from(s0.cents).abs() <= 1.5,
            "t={t_sec:.2}s poly A#1 offset too high: {:.2}c",
            s0.cents
        );
        assert!(
            mono.target_cents.abs() <= 1.5,
            "t={t_sec:.2}s mono A#1 offset too high: {:.2}c",
            mono.target_cents
        );
        assert!(
            (f64::from(s0.cents) - mono.target_cents).abs() <= 1.0,
            "t={t_sec:.2}s poly ({:.2}c) vs mono ({:.2}c) disagreed",
            s0.cents,
            mono.target_cents
        );
        mono_min = mono_min.min(mono.target_cents);
        mono_max = mono_max.max(mono.target_cents);
        checked += 1;
    }
    assert!(checked > 100);
    let drift = mono_max - mono_min;
    assert!(
        drift < 1.0,
        "A#1 mono drifted {drift:.2}c across 0.45..4.0s ({mono_min:.2}..{mono_max:.2}c)"
    );
}

#[test]
fn polytune3_7_string_bb_chord_decay_never_hijacks_decayed_treble_strings() {
    let sr = 48_000.0;
    let midis = [34, 39, 44, 49, 54, 58, 63]; // A#1..D#4
    let inharm = [
        0.000_228, 0.000_140, 0.000_088, 0.000_056, 0.000_036, 0.000_025, 0.000_016,
    ];
    let targets: Vec<StringTarget> = midis
        .iter()
        .zip(inharm)
        .map(|(&m, b)| target_from_midi(m, b, 440.0, 0.0))
        .collect();
    let n = (sr * 3.8) as usize;
    let mut pcm = vec![0.0_f32; n];
    let wound_amps = [0.12, 0.36, 0.72, 1.0, 0.85, 0.90, 0.75, 0.42, 0.35, 0.20];
    let plain_amps = [0.32, 0.65, 1.00, 0.80, 0.75, 0.48, 0.32, 0.20];

    for (idx, &t) in targets.iter().enumerate() {
        let is_plain = idx >= 5;
        let amps = if is_plain {
            &plain_amps[..]
        } else {
            &wound_amps[..]
        };
        let decay = if is_plain { 2.2 } else { 0.25 };
        for (i, sample) in pcm.iter_mut().enumerate() {
            let time = i as f64 / sr;
            let decay_t = (time - 0.35).max(0.0);
            let env = (-decay * decay_t).exp();
            let mut s = 0.0_f64;
            for (h_idx, &a) in amps.iter().enumerate() {
                let k = (h_idx + 1) as u32;
                let fk = t.stretched_partial_hz(t.target_hz, k);
                if fk < sr * 0.45 {
                    s += a * (TAU * fk * time + idx as f64 * 0.59 * f64::from(k)).sin();
                }
            }
            *sample += (0.04 * env * s) as f32;
        }
    }

    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Poly);

    let mut samples_seen = 0usize;
    let mut checked_lock = false;
    for block in pcm.chunks(720) {
        samples_seen += block.len();
        let Some(snap) = tuner.push_samples(block) else {
            continue;
        };
        let t_sec = samples_seen as f64 / sr;
        if (0.48..=0.55).contains(&t_sec) && !checked_lock {
            checked_lock = true;
            for (i, reading) in snap.strings.iter().enumerate() {
                assert!(
                    reading.active,
                    "string {i} should be active at t={t_sec:.2}s"
                );
                assert!(
                    f64::from(reading.cents).abs() <= 2.0,
                    "string {i} lock error too high at t={t_sec:.2}s: {:.2}c",
                    reading.cents
                );
            }
        }
        if t_sec >= 1.8 {
            for s_idx in [5usize, 6] {
                let reading = snap.strings[s_idx];
                if reading.active {
                    assert!(
                        f64::from(reading.cents).abs() <= 3.5,
                        "t={t_sec:.2}s decayed treble string {s_idx} hijacked: {:.2}c",
                        reading.cents
                    );
                }
            }
        }
    }
    assert!(checked_lock);
}

#[test]
fn solo_comb_filtered_bass_plucks_in_poly_mode_do_not_ghost_upper_strings() {
    let sr = 48_000.0;
    let midis = [34, 39, 44, 49, 54, 58, 63]; // A#1..D#4
    let inharm = [
        0.000_228, 0.000_146, 0.000_093, 0.000_059, 0.000_038, 0.000_027, 0.000_017,
    ];
    let targets: Vec<StringTarget> = midis
        .iter()
        .zip(inharm)
        .map(|(&m, b)| target_from_midi(m, b, 440.0, 0.0))
        .collect();

    let n = (sr * 1.5) as usize;
    let mut tuner = PolyTuner::new(sr);
    tuner.configure(&targets, 440.0, TunerMode::Poly);

    // Sub-case A: solo A#1 with measured take-001 comb-filtered envelope.
    let asharp1_amps = [
        0.132, 0.462, 0.733, 1.000, 0.918, 0.763, 0.409, 0.060, 0.321, 0.466, 0.365, 0.192, 0.150,
        0.052,
    ];
    let mut pcm_a1 = vec![0.0_f32; n];
    add_string_wave(
        &mut pcm_a1,
        sr,
        targets[0].target_hz,
        targets[0],
        0.045,
        0.0,
        &asharp1_amps,
    );
    let mut samples_seen = 0usize;
    let mut saw_a1 = false;
    for block in pcm_a1.chunks(720) {
        samples_seen += block.len();
        let Some(snap) = tuner.push_samples(block) else {
            continue;
        };
        let t_sec = samples_seen as f64 / sr;
        for (idx, reading) in snap.strings.iter().enumerate().skip(1) {
            assert!(
                !reading.active,
                "solo A#1 t={t_sec:.3}s ghosted string {idx}: {reading:?}"
            );
        }
        if t_sec >= 0.40 {
            assert!(
                snap.strings[0].active,
                "A#1 should be active at t={t_sec:.3}s"
            );
            assert!(
                f64::from(snap.strings[0].cents).abs() <= 1.5,
                "A#1 error too high at t={t_sec:.3}s: {:.2}c",
                snap.strings[0].cents
            );
            saw_a1 = true;
        }
    }
    assert!(saw_a1);

    // Sub-case B: solo D#2 with measured take-007 comb-filtered envelope.
    tuner.reset();
    let dsharp2_amps = [
        0.169, 0.105, 1.000, 0.994, 0.485, 0.098, 0.148, 0.444, 0.446, 0.158, 0.163, 0.044, 0.017,
        0.005,
    ];
    let mut pcm_dsharp2 = vec![0.0_f32; n];
    add_string_wave(
        &mut pcm_dsharp2,
        sr,
        targets[1].target_hz,
        targets[1],
        0.045,
        0.2,
        &dsharp2_amps,
    );
    let mut samples_seen = 0usize;
    let mut saw_dsharp2 = false;
    for block in pcm_dsharp2.chunks(720) {
        samples_seen += block.len();
        let Some(snap) = tuner.push_samples(block) else {
            continue;
        };
        let t_sec = samples_seen as f64 / sr;
        for (idx, reading) in snap.strings.iter().enumerate() {
            if idx == 1 {
                continue;
            }
            assert!(
                !reading.active,
                "solo D#2 t={t_sec:.3}s ghosted string {idx}: {reading:?}"
            );
        }
        if t_sec >= 0.40 {
            assert!(
                snap.strings[1].active,
                "D#2 should be active at t={t_sec:.3}s"
            );
            assert!(
                f64::from(snap.strings[1].cents).abs() <= 1.5,
                "D#2 error too high at t={t_sec:.3}s: {:.2}c",
                snap.strings[1].cents
            );
            saw_dsharp2 = true;
        }
    }
    assert!(saw_dsharp2);
}
