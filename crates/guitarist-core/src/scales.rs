//! 3-layer scale catalog, CAGED 5-shape boxes, pentatonic/triad/blue-note overlays, and intervals.

use serde::{Deserialize, Serialize};

/// Scale layer classification matching Classic vs Advanced theory modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ScaleCategory {
    Classic,
    Modes,
    HarmonicMelodic,
    SymmetricBebop,
}

/// Immutable scale definition with semitone intervals relative to root `0`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScaleDef {
    pub id: &'static str,
    pub name: &'static str,
    pub category: ScaleCategory,
    pub intervals: &'static [u8],
    pub pentatonic_subset: &'static [u8],
    pub triad_intervals: &'static [u8],
    pub blue_note: Option<u8>,
}

pub const SCALE_CATALOG: &[ScaleDef] = &[
    ScaleDef {
        id: "natural-minor",
        name: "Natural Minor",
        category: ScaleCategory::Classic,
        intervals: &[0, 2, 3, 5, 7, 8, 10],
        pentatonic_subset: &[0, 3, 5, 7, 10],
        triad_intervals: &[0, 3, 7],
        blue_note: Some(6),
    },
    ScaleDef {
        id: "minor-pentatonic",
        name: "Minor Pentatonic",
        category: ScaleCategory::Classic,
        intervals: &[0, 3, 5, 7, 10],
        pentatonic_subset: &[0, 3, 5, 7, 10],
        triad_intervals: &[0, 3, 7],
        blue_note: Some(6),
    },
    ScaleDef {
        id: "major",
        name: "Major (Ionian)",
        category: ScaleCategory::Classic,
        intervals: &[0, 2, 4, 5, 7, 9, 11],
        pentatonic_subset: &[0, 2, 4, 7, 9],
        triad_intervals: &[0, 4, 7],
        blue_note: Some(3),
    },
    ScaleDef {
        id: "major-pentatonic",
        name: "Major Pentatonic",
        category: ScaleCategory::Classic,
        intervals: &[0, 2, 4, 7, 9],
        pentatonic_subset: &[0, 2, 4, 7, 9],
        triad_intervals: &[0, 4, 7],
        blue_note: Some(3),
    },
    ScaleDef {
        id: "blues",
        name: "Minor Blues",
        category: ScaleCategory::Classic,
        intervals: &[0, 3, 5, 6, 7, 10],
        pentatonic_subset: &[0, 3, 5, 7, 10],
        triad_intervals: &[0, 3, 7],
        blue_note: Some(6),
    },
    ScaleDef {
        id: "dorian",
        name: "Dorian",
        category: ScaleCategory::Modes,
        intervals: &[0, 2, 3, 5, 7, 9, 10],
        pentatonic_subset: &[0, 3, 5, 7, 10],
        triad_intervals: &[0, 3, 7],
        blue_note: Some(6),
    },
    ScaleDef {
        id: "phrygian",
        name: "Phrygian",
        category: ScaleCategory::Modes,
        intervals: &[0, 1, 3, 5, 7, 8, 10],
        pentatonic_subset: &[0, 3, 5, 7, 10],
        triad_intervals: &[0, 3, 7],
        blue_note: Some(6),
    },
    ScaleDef {
        id: "lydian",
        name: "Lydian",
        category: ScaleCategory::Modes,
        intervals: &[0, 2, 4, 6, 7, 9, 11],
        pentatonic_subset: &[0, 2, 4, 7, 9],
        triad_intervals: &[0, 4, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "mixolydian",
        name: "Mixolydian",
        category: ScaleCategory::Modes,
        intervals: &[0, 2, 4, 5, 7, 9, 10],
        pentatonic_subset: &[0, 2, 4, 7, 9],
        triad_intervals: &[0, 4, 7],
        blue_note: Some(3),
    },
    ScaleDef {
        id: "locrian",
        name: "Locrian",
        category: ScaleCategory::Modes,
        intervals: &[0, 1, 3, 5, 6, 8, 10],
        pentatonic_subset: &[0, 3, 5, 6, 10],
        triad_intervals: &[0, 3, 6],
        blue_note: None,
    },
    ScaleDef {
        id: "harmonic-minor",
        name: "Harmonic Minor",
        category: ScaleCategory::HarmonicMelodic,
        intervals: &[0, 2, 3, 5, 7, 8, 11],
        pentatonic_subset: &[0, 3, 5, 7, 11],
        triad_intervals: &[0, 3, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "phrygian-dominant",
        name: "Phrygian Dominant",
        category: ScaleCategory::HarmonicMelodic,
        intervals: &[0, 1, 4, 5, 7, 8, 10],
        pentatonic_subset: &[0, 4, 5, 7, 10],
        triad_intervals: &[0, 4, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "melodic-minor",
        name: "Melodic Minor",
        category: ScaleCategory::HarmonicMelodic,
        intervals: &[0, 2, 3, 5, 7, 9, 11],
        pentatonic_subset: &[0, 2, 3, 7, 9],
        triad_intervals: &[0, 3, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "harmonic-major",
        name: "Harmonic Major",
        category: ScaleCategory::HarmonicMelodic,
        intervals: &[0, 2, 4, 5, 7, 8, 11],
        pentatonic_subset: &[0, 2, 4, 7, 8],
        triad_intervals: &[0, 4, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "altered",
        name: "Altered (Super Locrian)",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 1, 3, 4, 6, 8, 10],
        pentatonic_subset: &[0, 3, 6, 8, 10],
        triad_intervals: &[0, 4, 8],
        blue_note: None,
    },
    ScaleDef {
        id: "half-whole-dim",
        name: "Diminished (Half–Whole)",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 1, 3, 4, 6, 7, 9, 10],
        pentatonic_subset: &[0, 3, 6, 9],
        triad_intervals: &[0, 4, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "whole-half-dim",
        name: "Diminished (Whole–Half)",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 2, 3, 5, 6, 8, 9, 11],
        pentatonic_subset: &[0, 3, 6, 9],
        triad_intervals: &[0, 3, 6],
        blue_note: None,
    },
    ScaleDef {
        id: "whole-tone",
        name: "Whole Tone",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 2, 4, 6, 8, 10],
        pentatonic_subset: &[0, 2, 4, 6, 8],
        triad_intervals: &[0, 4, 8],
        blue_note: None,
    },
    ScaleDef {
        id: "augmented",
        name: "Augmented",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 3, 4, 7, 8, 11],
        pentatonic_subset: &[0, 4, 8],
        triad_intervals: &[0, 4, 8],
        blue_note: None,
    },
    ScaleDef {
        id: "bebop-dominant",
        name: "Bebop Dominant",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 2, 4, 5, 7, 9, 10, 11],
        pentatonic_subset: &[0, 2, 4, 7, 9],
        triad_intervals: &[0, 4, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "bebop-major",
        name: "Bebop Major",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 2, 4, 5, 7, 8, 9, 11],
        pentatonic_subset: &[0, 2, 4, 7, 9],
        triad_intervals: &[0, 4, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "major-blues",
        name: "Major Blues",
        category: ScaleCategory::Classic,
        intervals: &[0, 2, 3, 4, 7, 9],
        pentatonic_subset: &[0, 2, 4, 7, 9],
        triad_intervals: &[0, 4, 7],
        blue_note: Some(3),
    },
    ScaleDef {
        id: "ryukyu",
        name: "Ryukyu (Okinawan)",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 4, 5, 7, 11],
        pentatonic_subset: &[0, 4, 5, 7, 11],
        triad_intervals: &[0, 4, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "inaka-bushi",
        name: "Inaka-bushi (In Sen)",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 1, 5, 7, 8],
        pentatonic_subset: &[0, 1, 5, 7, 8],
        triad_intervals: &[0, 5, 7],
        blue_note: None,
    },
    ScaleDef {
        id: "iwato",
        name: "Iwato",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 1, 5, 6, 10],
        pentatonic_subset: &[0, 1, 5, 6, 10],
        triad_intervals: &[0, 6, 10],
        blue_note: None,
    },
    ScaleDef {
        id: "kumoi",
        name: "Kumoi",
        category: ScaleCategory::SymmetricBebop,
        intervals: &[0, 2, 3, 7, 9],
        pentatonic_subset: &[0, 2, 3, 7, 9],
        triad_intervals: &[0, 3, 7],
        blue_note: None,
    },
];

/// Looks up a scale definition by ID, defaulting to Natural Minor.
pub fn scale_by_id(id: &str) -> &'static ScaleDef {
    SCALE_CATALOG
        .iter()
        .find(|s| s.id == id)
        .unwrap_or(&SCALE_CATALOG[0])
}

/// CAGED shape selection filter on the fretboard.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum CagedShape {
    All,
    C,
    A,
    #[default]
    G,
    E,
    D,
}

impl CagedShape {
    pub const ALL_VARIANTS: [Self; 6] = [Self::All, Self::C, Self::A, Self::G, Self::E, Self::D];

    pub const fn label(self) -> &'static str {
        match self {
            Self::All => "All",
            Self::C => "C",
            Self::A => "A",
            Self::G => "G",
            Self::E => "E",
            Self::D => "D",
        }
    }

    pub const fn full_label(self) -> &'static str {
        match self {
            Self::All => "All Positions",
            Self::C => "C Shape",
            Self::A => "A Shape",
            Self::G => "G Shape",
            Self::E => "E Shape",
            Self::D => "D Shape",
        }
    }

    /// Returns the fret anchor offset relative to the key root on the low E string (E = 0).
    pub const fn box_offset(self) -> u8 {
        match self {
            Self::All | Self::G => 0,
            Self::E => 2,
            Self::D => 5,
            Self::C => 7,
            Self::A => 9,
        }
    }
}

/// Computes the primary `(start_fret, end_fret)` box for `shape` in `key_root` (0=C .. 4=E .. 11=B).
pub const fn caged_fret_window(key_root: u8, shape: CagedShape) -> Option<(u8, u8)> {
    if matches!(shape, CagedShape::All) {
        return None;
    }
    let e_offset = (key_root + 12 - 4) % 12;
    let start = (e_offset + shape.box_offset()) % 12;
    let end = start + 4;
    Some((start, end))
}

/// Returns true if `fret` falls inside the primary, octave-down wrap, or octave-up CAGED box window.
pub const fn is_fret_in_caged_box(fret: u8, key_root: u8, shape: CagedShape) -> bool {
    let Some((start, end)) = caged_fret_window(key_root, shape) else {
        return true;
    };
    let in_primary = fret >= start && fret <= end;
    let in_octave_up = fret >= start + 12 && fret <= end + 12;
    let in_octave_down = end >= 12 && fret <= end - 12;
    in_primary || in_octave_up || in_octave_down
}

/// Human-readable interval degree label (`R`, `b2`, `2`, `b3`, `3`, `4`, `b5`, `5`, `b6`, `6`, `b7`, `7`).
pub const fn interval_label(semitones: u8) -> &'static str {
    match semitones % 12 {
        0 => "R",
        1 => "b2",
        2 => "2",
        3 => "b3",
        4 => "3",
        5 => "4",
        6 => "b5",
        7 => "5",
        8 => "b6",
        9 => "6",
        10 => "b7",
        _ => "7",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_e_natural_minor_g_shape_and_c_shape_windows() {
        // E = pitch class 4
        assert_eq!(caged_fret_window(4, CagedShape::G), Some((0, 4)));
        assert_eq!(caged_fret_window(4, CagedShape::C), Some((7, 11)));
        assert!(is_fret_in_caged_box(0, 4, CagedShape::G));
        assert!(is_fret_in_caged_box(12, 4, CagedShape::G));
        assert!(!is_fret_in_caged_box(6, 4, CagedShape::G));
    }
}
