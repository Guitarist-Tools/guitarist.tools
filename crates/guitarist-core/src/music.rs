//! Chromatic pitch, tuning, instrument, and fretboard note calculation utilities.

use serde::{Deserialize, Serialize};

/// Supported primary instruments in `guitarist.tools`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum InstrumentKind {
    #[default]
    Guitar,
    Bass,
}

impl InstrumentKind {
    pub const fn label(self) -> &'static str {
        match self {
            Self::Guitar => "Guitar",
            Self::Bass => "Bass",
        }
    }

    /// Minimum tracked pitch frequency in Hz for YIN pitch detection.
    pub const fn min_pitch_hz(self) -> f64 {
        match self {
            Self::Guitar => 60.0,
            Self::Bass => 25.0,
        }
    }
}

/// Workspace theory complexity mode (`Classic` CAGED vs `Advanced` Scale Explorer).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceMode {
    #[default]
    Classic,
    Advanced,
}

impl WorkspaceMode {
    pub const fn label(self) -> &'static str {
        match self {
            Self::Classic => "Classic",
            Self::Advanced => "Advanced",
        }
    }
}

/// Twelve chromatic pitch classes (`C = 0` .. `B = 11`).
pub const CHROMATIC_SHARPS: [&str; 12] = [
    "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];

pub const CHROMATIC_FLATS: [&str; 12] = [
    "C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B",
];

/// Keys that canonically spell accidentals with flats.
const FLAT_KEY_ROOTS: [u8; 5] = [5, 10, 3, 8, 1]; // F, Bb, Eb, Ab, Db

/// Returns the enharmonically appropriate note name for `pitch_class` in `key_root`.
pub fn spell_note(pitch_class: u8, key_root: u8) -> &'static str {
    let idx = usize::from(pitch_class % 12);
    if FLAT_KEY_ROOTS.contains(&(key_root % 12)) {
        CHROMATIC_FLATS[idx]
    } else {
        CHROMATIC_SHARPS[idx]
    }
}

/// Converts a MIDI note number to frequency in Hz (`A4 = MIDI 69 = 440 Hz`).
pub fn midi_to_hz(midi: f64) -> f64 {
    440.0 * 2.0_f64.powf((midi - 69.0) / 12.0)
}

/// Converts a frequency in Hz to `(nearest_midi, cents_offset)`.
pub fn hz_to_midi_and_cents(hz: f64) -> Option<(i32, f32)> {
    if !hz.is_finite() || hz <= 15.0 {
        return None;
    }
    let exact = 69.0 + 12.0 * (hz / 440.0).log2();
    let nearest = exact.round() as i32;
    let cents = ((exact - f64::from(nearest)) * 100.0) as f32;
    Some((nearest, cents))
}

/// Formats a MIDI note number as e.g. `"E2"`, `"A4"`, `"B0"`.
pub fn format_midi_note(midi: i32) -> String {
    let pc = midi.rem_euclid(12) as usize;
    let octave = midi.div_euclid(12) - 1;
    format!("{}{octave}", CHROMATIC_SHARPS[pc])
}

/// Named instrument tuning preset (open-string MIDI notes ordered high-to-low for display).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TuningPreset {
    pub id: &'static str,
    pub label: &'static str,
    pub short_strings: &'static str,
    pub instrument: InstrumentKind,
    /// Open string MIDI notes ordered from highest pitch string (index 0) to lowest pitch string.
    pub open_midi_high_to_low: &'static [u8],
}

pub const TUNING_PRESETS: &[TuningPreset] = &[
    TuningPreset {
        id: "standard-e",
        label: "Standard E",
        short_strings: "E A D G B E",
        instrument: InstrumentKind::Guitar,
        open_midi_high_to_low: &[64, 59, 55, 50, 45, 40],
    },
    TuningPreset {
        id: "drop-d",
        label: "Drop D",
        short_strings: "D A D G B E",
        instrument: InstrumentKind::Guitar,
        open_midi_high_to_low: &[64, 59, 55, 50, 45, 38],
    },
    TuningPreset {
        id: "eb-standard",
        label: "Eb Standard",
        short_strings: "Eb Ab Db Gb Bb Eb",
        instrument: InstrumentKind::Guitar,
        open_midi_high_to_low: &[63, 58, 54, 49, 44, 39],
    },
    TuningPreset {
        id: "d-standard",
        label: "D Standard",
        short_strings: "D G C F A D",
        instrument: InstrumentKind::Guitar,
        open_midi_high_to_low: &[62, 57, 53, 48, 43, 38],
    },
    TuningPreset {
        id: "seven-string-b",
        label: "7-String B",
        short_strings: "B E A D G B E",
        instrument: InstrumentKind::Guitar,
        open_midi_high_to_low: &[64, 59, 55, 50, 45, 40, 35],
    },
    TuningPreset {
        id: "bass-standard-4",
        label: "4-String Bass E",
        short_strings: "E A D G",
        instrument: InstrumentKind::Bass,
        open_midi_high_to_low: &[43, 38, 33, 28],
    },
    TuningPreset {
        id: "bass-drop-d-4",
        label: "4-String Bass Drop D",
        short_strings: "D A D G",
        instrument: InstrumentKind::Bass,
        open_midi_high_to_low: &[43, 38, 33, 26],
    },
    TuningPreset {
        id: "bass-standard-5",
        label: "5-String Bass B",
        short_strings: "B E A D G",
        instrument: InstrumentKind::Bass,
        open_midi_high_to_low: &[43, 38, 33, 28, 23],
    },
];

/// Looks up a tuning preset by ID, falling back to the default preset for `instrument`.
pub fn tuning_by_id(id: &str, instrument: InstrumentKind) -> &'static TuningPreset {
    TUNING_PRESETS
        .iter()
        .find(|t| t.id == id)
        .unwrap_or_else(|| default_tuning_for(instrument))
}

/// Returns the default tuning preset for `instrument`.
pub const fn default_tuning_for(instrument: InstrumentKind) -> &'static TuningPreset {
    match instrument {
        InstrumentKind::Guitar => &TUNING_PRESETS[0],
        InstrumentKind::Bass => &TUNING_PRESETS[5],
    }
}

/// Computes the MIDI note at `(string_index_high_to_low, fret)` for a tuning.
pub fn fret_midi(tuning: &TuningPreset, string_idx: usize, fret: u8) -> Option<u8> {
    tuning
        .open_midi_high_to_low
        .get(string_idx)
        .map(|&open| open.saturating_add(fret))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_midi_and_frequency_accurately() {
        let a4 = midi_to_hz(69.0);
        assert!((a4 - 440.0).abs() < 1e-6);
        let (midi, cents) = hz_to_midi_and_cents(82.41).unwrap_or((0, 99.0));
        assert_eq!(midi, 40);
        assert!(cents.abs() < 2.0);
        assert_eq!(format_midi_note(40), "E2");
        assert_eq!(format_midi_note(23), "B0");
    }
}
