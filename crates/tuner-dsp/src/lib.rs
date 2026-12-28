//! Pure-Rust zero-allocation polyphonic, strobe, and multi-temperament tuner DSP core.
//!
//! Designed with zero OS, clock, thread, or audio-device dependencies so the exact same engine
//! runs natively on Desktop/iOS (inside `rig-core` and `src-tauri`) and compiled to
//! `wasm32-unknown-unknown` with `+simd128` inside a Web `AudioWorkletProcessor`.

mod fft;
mod poly;
#[cfg(target_arch = "wasm32")]
mod wasm_ffi;
mod yin;

#[cfg(test)]
mod tests;

pub use poly::PolyTuner;

/// Maximum simultaneously tracked open strings (covers 4–12 string instruments).
pub const MAX_STRINGS: usize = 12;

/// Maximum harmonic partials probed per target string.
pub const MAX_PARTIALS: usize = 8;

/// Default polyphonic capture corridor around each target string, in cents.
pub const DEFAULT_CAPTURE_CENTS: f32 = 75.0;

/// Minimum tracked fundamental frequency (below 7-string bass `F#0` = 23.12 Hz).
pub const HARD_MIN_FREQ_HZ: f64 = 18.0;

/// Maximum tracked fundamental frequency (high E fret 24 + full-step bend headroom).
pub const HARD_MAX_FREQ_HZ: f64 = 1500.0;

/// Target descriptor for a single open string.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct StringTarget {
    /// Exact target fundamental frequency in Hz (after A4, capo, temperament, and user trim).
    pub target_hz: f64,
    /// Wound-string stiffness inharmonicity coefficient `B_s` (`0.0..=0.0015`).
    pub inharmonicity_b: f64,
    /// Search corridor around `target_hz` in cents (typically `±75¢` poly, `±100¢` isolated).
    pub capture_cents: f32,
}

impl StringTarget {
    /// Constructs a sanitized `StringTarget` clamped to safe DSP bounds.
    #[must_use]
    pub const fn sanitized(self) -> Self {
        let target_hz = if self.target_hz.is_finite() {
            self.target_hz.clamp(HARD_MIN_FREQ_HZ, HARD_MAX_FREQ_HZ)
        } else {
            110.0
        };
        let inharmonicity_b = if self.inharmonicity_b.is_finite() {
            self.inharmonicity_b.clamp(0.0, 0.0015)
        } else {
            0.0
        };
        let capture_cents = if self.capture_cents.is_finite() {
            self.capture_cents.clamp(15.0, 200.0)
        } else {
            DEFAULT_CAPTURE_CENTS
        };
        Self {
            target_hz,
            inharmonicity_b,
            capture_cents,
        }
    }

    /// Dominant perceptual and magnetic-pickup harmonic order `k_ref` (`1.0..=7.3`) at which
    /// hardware tuners and human pitch perception anchor `0.0¢` on stiff wound strings.
    #[inline]
    pub fn perceptual_k_ref(reference_hz: f64) -> f64 {
        let hz = if reference_hz.is_finite() {
            reference_hz.max(HARD_MIN_FREQ_HZ)
        } else {
            110.0
        };
        if hz < 55.0 {
            5.8 + 1.5 * ((hz - 23.0) / 32.0).clamp(0.0, 1.0)
        } else {
            (660.0 / hz).clamp(1.0, 7.3)
        }
    }

    /// Stretched frequency of harmonic partial `k` for a string at perceived pitch `base_hz`.
    #[inline]
    pub fn stretched_partial_hz(self, base_hz: f64, k: u32) -> f64 {
        let kf = f64::from(k);
        let kr = Self::perceptual_k_ref(self.target_hz);
        let num = 1.0 + self.inharmonicity_b * kf * kf;
        let den = 1.0 + self.inharmonicity_b * kr * kr;
        kf * base_hz * (num / den).sqrt()
    }

    /// Returns the perceived fundamental pitch corresponding to a measured `k`-th partial frequency.
    #[inline]
    pub fn fundamental_from_partial(self, partial_hz: f64, k: u32) -> f64 {
        let kf = f64::from(k);
        let kr = Self::perceptual_k_ref(self.target_hz);
        let num = 1.0 + self.inharmonicity_b * kr * kr;
        let den = 1.0 + self.inharmonicity_b * kf * kf;
        (partial_hz / kf) * (num / den).sqrt()
    }
}

/// Requested user tuner mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "lowercase"))]
pub enum TunerMode {
    #[default]
    Auto,
    Poly,
    Chromatic,
}

impl TunerMode {
    /// Decodes a compact integer code (`0 = Auto, 1 = Poly, 2 = Chromatic`).
    pub const fn from_code(code: u32) -> Self {
        match code {
            1 => Self::Poly,
            2 => Self::Chromatic,
            _ => Self::Auto,
        }
    }

    /// Encodes this mode as a compact integer (`0 = Auto, 1 = Poly, 2 = Chromatic`).
    pub const fn as_code(self) -> u32 {
        match self {
            Self::Auto => 0,
            Self::Poly => 1,
            Self::Chromatic => 2,
        }
    }
}

/// Active view chosen by the classifier (`Poly` strum vs single-string `Chromatic` focus).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "lowercase"))]
pub enum ActiveTunerView {
    #[default]
    Poly,
    Chromatic,
}

impl ActiveTunerView {
    pub const fn as_code(self) -> u32 {
        match self {
            Self::Poly => 0,
            Self::Chromatic => 1,
        }
    }
}

/// Per-string reading emitted in a [`PolyTunerSnapshot`], ordered to match configured targets.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct PolyStringReading {
    /// Whether this string has an active, confident detection in the current analysis window.
    pub active: bool,
    /// Deviation from the configured target frequency in cents (`-capture..+capture`).
    pub cents: f32,
    /// Estimated fundamental frequency in Hz (`0.0` when inactive).
    pub frequency: f64,
    /// Detection confidence (`0.0..=1.0`).
    pub confidence: f32,
    /// Normalized partial energy indicator (`0.0..=1.0`) for UI metering.
    pub level: f32,
    /// True when this string collides closely (`< 35¢`) with another configured open-string target.
    pub masked: bool,
}

/// High-precision monophonic YIN pitch reading emitted alongside polyphonic string readings.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct MonoPitchReading {
    /// Nearest 12-TET MIDI note relative to configured `a4_hz`.
    pub midi_note: i32,
    /// Detected fundamental frequency in Hz.
    pub frequency: f64,
    /// Deviation from nearest 12-TET MIDI pitch (relative to `a4_hz`) in cents.
    pub cents: f64,
    /// YIN harmonic clarity (`0.0..=1.0`).
    pub clarity: f64,
    /// Index of matched configured string target (`-1` if outside all capture corridors).
    pub matched_string: i32,
    /// Deviation in cents from `targets[matched_string].target_hz` when matched (else `cents`).
    pub target_cents: f64,
}

/// Complete analysis frame emitted roughly every 15 ms (~66 Hz) from [`PolyTuner`].
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct PolyTunerSnapshot {
    pub active_view: ActiveTunerView,
    pub rms: f32,
    pub peak: f32,
    pub mono: Option<MonoPitchReading>,
    pub strings: Vec<PolyStringReading>,
}

impl PolyTunerSnapshot {
    pub(crate) fn empty(string_count: usize, mode: TunerMode) -> Self {
        let active_view = match mode {
            TunerMode::Chromatic => ActiveTunerView::Chromatic,
            TunerMode::Auto | TunerMode::Poly => ActiveTunerView::Poly,
        };
        Self {
            active_view,
            rms: 0.0,
            peak: 0.0,
            mono: None,
            strings: vec![PolyStringReading::default(); string_count],
        }
    }
}

/// Estimates physical steel-core guitar/bass string stiffness `B_s` from nominal frequency in Hz.
#[inline]
pub fn default_inharmonicity_b_for_hz(freq_hz: f64) -> f64 {
    let hz = if freq_hz.is_finite() {
        freq_hz.max(HARD_MIN_FREQ_HZ)
    } else {
        110.0
    };
    (0.000_245 * (58.270_5 / hz).powf(1.55)).clamp(0.000_012, 0.000_85)
}

/// Standard 6-string guitar E2–E4 targets at `A4 = 440 Hz` (low-to-high).
pub fn default_guitar_targets() -> Vec<StringTarget> {
    const MIDI: [i32; 6] = [40, 45, 50, 55, 59, 64];
    MIDI.iter()
        .map(|&midi| {
            let target_hz = 440.0 * 2.0_f64.powf(f64::from(midi - 69) / 12.0);
            StringTarget {
                target_hz,
                inharmonicity_b: default_inharmonicity_b_for_hz(target_hz),
                capture_cents: DEFAULT_CAPTURE_CENTS,
            }
        })
        .collect()
}

/// Computes `(midi_note, cents_offset, target_hz)` relative to `a4_hz`.
#[inline]
pub fn pitch_relative_to_a4(frequency: f64, a4_hz: f64) -> (i32, f64, f64) {
    let a4 = if a4_hz.is_finite() {
        a4_hz.clamp(400.0, 480.0)
    } else {
        440.0
    };
    let midi_float = 69.0 + 12.0 * (frequency / a4).log2();
    let midi_note = midi_float.round() as i32;
    let target_hz = a4 * 2.0_f64.powf(f64::from(midi_note - 69) / 12.0);
    let cents = 1200.0 * (frequency / target_hz).log2();
    (midi_note, cents, target_hz)
}
