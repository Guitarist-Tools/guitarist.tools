//! Complete Guitar & Bass interactive exercise catalog across all skill pillars.

use serde::{Deserialize, Serialize};

use crate::music::InstrumentKind;

/// Skill pillar grouping used in the Exercises sidebar and Statistics SkillRadar.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ExercisePillar {
    ChordsAndStrumming,
    RhythmAndTiming,
    LeadTechnique,
    FretboardAndScales,
    BassGroove,
}

impl ExercisePillar {
    pub const fn header_label(self) -> &'static str {
        match self {
            Self::ChordsAndStrumming => "CHORDS & STRUMMING",
            Self::RhythmAndTiming => "RHYTHM & TIMING",
            Self::LeadTechnique => "LEAD TECHNIQUE",
            Self::FretboardAndScales => "FRETBOARD & SCALES",
            Self::BassGroove => "BASS GROOVE & ARTICULATION",
        }
    }

    pub const fn radar_label(self) -> &'static str {
        match self {
            Self::ChordsAndStrumming => "Chords & Strumming",
            Self::RhythmAndTiming => "Rhythm & Picking",
            Self::LeadTechnique => "Lead Technique",
            Self::FretboardAndScales => "Fretboard & Scales",
            Self::BassGroove => "Groove & Pocket",
        }
    }
}

/// Interactive exercise identifier.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum ExerciseId {
    OpenChords,
    BarreChords,
    StrummingPatterns,
    #[default]
    GallopRhythmSync,
    CallAndResponse,
    BendIntonation,
    LegatoPractice,
    CagedShapes,
    ScaleHeatmap,
    BassGrooveLock,
    BassWalkingLines,
    BassSlapPop,
}

/// Static exercise catalog entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExerciseSpec {
    pub id: ExerciseId,
    pub pillar: ExercisePillar,
    pub instrument: InstrumentKind,
    pub title: &'static str,
    pub icon: &'static str,
    pub eyebrow: &'static str,
    pub subtitle: &'static str,
    pub badge: &'static str,
    pub goal_bpm: u32,
    pub default_bpm: u32,
}

pub const EXERCISE_CATALOG: &[ExerciseSpec] = &[
    ExerciseSpec {
        id: ExerciseId::OpenChords,
        pillar: ExercisePillar::ChordsAndStrumming,
        instrument: InstrumentKind::Guitar,
        title: "Open Chords",
        icon: "♪",
        eyebrow: "Chords & Strumming · Real-Time Mic",
        subtitle: "Most common open-chord progressions in beat with a metronome, live fretboard feedback, and auto-speed ramp.",
        badge: "Polyphonic Chord Lock",
        goal_bpm: 110,
        default_bpm: 72,
    },
    ExerciseSpec {
        id: ExerciseId::BarreChords,
        pillar: ExercisePillar::ChordsAndStrumming,
        instrument: InstrumentKind::Guitar,
        title: "Barre Chords",
        icon: "▤",
        eyebrow: "Chords & Strumming · Real-Time Mic",
        subtitle: "Movable E-shape and A-shape barre chord progressions with live fretboard feedback and auto-speed ramp.",
        badge: "Movable Shapes",
        goal_bpm: 105,
        default_bpm: 64,
    },
    ExerciseSpec {
        id: ExerciseId::StrummingPatterns,
        pillar: ExercisePillar::ChordsAndStrumming,
        instrument: InstrumentKind::Guitar,
        title: "Strumming Patterns",
        icon: "⇅",
        eyebrow: "Chords & Strumming · Real-Time Mic",
        subtitle: "Most common guitar strumming patterns across open or barre chord progressions with progressive speedup.",
        badge: "Strum Sync",
        goal_bpm: 120,
        default_bpm: 84,
    },
    ExerciseSpec {
        id: ExerciseId::GallopRhythmSync,
        pillar: ExercisePillar::RhythmAndTiming,
        instrument: InstrumentKind::Guitar,
        title: "Gallop & Rhythm Sync",
        icon: "‖",
        eyebrow: "Rhythm & Timing · Real-Time Mic",
        subtitle: "Real-time onset detection for gallops, reverse gallops, downpicking, and 16ths.",
        badge: "Live Audio Rhythm Sync",
        goal_bpm: 165,
        default_bpm: 135,
    },
    ExerciseSpec {
        id: ExerciseId::CallAndResponse,
        pillar: ExercisePillar::RhythmAndTiming,
        instrument: InstrumentKind::Guitar,
        title: "Call & Response",
        icon: "↻",
        eyebrow: "Rhythm & Timing · Real-Time Mic",
        subtitle: "Listen to a 1–2 bar rhythmic guitar motif and echo it back with millisecond timing grading.",
        badge: "Interactive Call/Response",
        goal_bpm: 130,
        default_bpm: 96,
    },
    ExerciseSpec {
        id: ExerciseId::BendIntonation,
        pillar: ExercisePillar::LeadTechnique,
        instrument: InstrumentKind::Guitar,
        title: "Bend Intonation",
        icon: "↗",
        eyebrow: "Lead Technique · Real-Time Mic",
        subtitle: "Live cent-accurate pitch tracker for regular, unison, and continuous bend curves.",
        badge: "Live Pitch Curve",
        goal_bpm: 100,
        default_bpm: 80,
    },
    ExerciseSpec {
        id: ExerciseId::LegatoPractice,
        pillar: ExercisePillar::LeadTechnique,
        instrument: InstrumentKind::Guitar,
        title: "Legato Practice",
        icon: "≈",
        eyebrow: "Lead Technique · Real-Time Mic",
        subtitle: "Hammer-on, pull-off, trill, and 3NPS legato purity and speed trainer.",
        badge: "Even Articulation",
        goal_bpm: 140,
        default_bpm: 105,
    },
    ExerciseSpec {
        id: ExerciseId::CagedShapes,
        pillar: ExercisePillar::FretboardAndScales,
        instrument: InstrumentKind::Guitar,
        title: "CAGED Shapes",
        icon: "⊞",
        eyebrow: "Fretboard & Scales · Real-Time Mic",
        subtitle: "Interactive 5-shape C → A → G → E → D fretboard stepper with live pitch recognition.",
        badge: "5-Shape Stepper",
        goal_bpm: 250,
        default_bpm: 210,
    },
    ExerciseSpec {
        id: ExerciseId::ScaleHeatmap,
        pillar: ExercisePillar::FretboardAndScales,
        instrument: InstrumentKind::Guitar,
        title: "Scale Heatmap",
        icon: "◉",
        eyebrow: "Fretboard & Scales · Real-Time Mic",
        subtitle: "Free-play live pitch density heatmap across the full neck or any CAGED box.",
        badge: "Live Pitch Heatmap",
        goal_bpm: 250,
        default_bpm: 210,
    },
    ExerciseSpec {
        id: ExerciseId::BassGrooveLock,
        pillar: ExercisePillar::BassGroove,
        instrument: InstrumentKind::Bass,
        title: "Bass Groove Lock",
        icon: "‖",
        eyebrow: "Bass · Low-End Pocket & 20 Hz Onset Sync",
        subtitle: "Lock root-fifth eighth-note and syncopated funk basslines with bass-voiced onset detection.",
        badge: "Bass Pocket Sync",
        goal_bpm: 130,
        default_bpm: 98,
    },
    ExerciseSpec {
        id: ExerciseId::BassWalkingLines,
        pillar: ExercisePillar::BassGroove,
        instrument: InstrumentKind::Bass,
        title: "Walking Basslines",
        icon: "≈",
        eyebrow: "Bass · Chord-Tone Navigation",
        subtitle: "Connect ii–V–I arpeggios and chromatic approach tones across 4- and 5-string necks.",
        badge: "25 Hz Pitch Tracking",
        goal_bpm: 145,
        default_bpm: 110,
    },
    ExerciseSpec {
        id: ExerciseId::BassSlapPop,
        pillar: ExercisePillar::BassGroove,
        instrument: InstrumentKind::Bass,
        title: "Slap & Pop Sync",
        icon: "⇅",
        eyebrow: "Bass · Percussive Thumb & Pop Transients",
        subtitle: "Alternate octave thumb slaps and dead-note pops cleanly on the 16th-note grid.",
        badge: "Transient Sync",
        goal_bpm: 120,
        default_bpm: 92,
    },
];

/// Rhythm sync sub-patterns selectable inside Gallop & Rhythm Sync.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum RhythmPattern {
    #[default]
    Gallop,
    ReverseGallop,
    Eighths,
    Sixteenths,
}

impl RhythmPattern {
    pub const ALL: [Self; 4] = [
        Self::Gallop,
        Self::ReverseGallop,
        Self::Eighths,
        Self::Sixteenths,
    ];

    pub const fn tab_label(self) -> &'static str {
        match self {
            Self::Gallop => "Gallop (1 · & a)",
            Self::ReverseGallop => "Reverse (1 e & ·)",
            Self::Eighths => "8ths (1 & 2 &)",
            Self::Sixteenths => "16ths (1 e & a)",
        }
    }

    pub const fn headline(self) -> &'static str {
        match self {
            Self::Gallop => "NWOBHM Gallop",
            Self::ReverseGallop => "Reverse Gallop",
            Self::Eighths => "Downpicked Eighths",
            Self::Sixteenths => "16th-Note Alternate Picking",
        }
    }

    pub const fn default_bpm(self) -> u32 {
        match self {
            Self::Gallop => 135,
            Self::ReverseGallop => 125,
            Self::Eighths => 140,
            Self::Sixteenths => 80,
        }
    }

    pub const fn goal_bpm(self) -> u32 {
        match self {
            Self::Gallop => 165,
            Self::ReverseGallop => 160,
            Self::Eighths => 180,
            Self::Sixteenths => 110,
        }
    }

    pub const fn description(self) -> &'static str {
        match self {
            Self::Gallop => {
                "Iron Maiden signature gallop: Down (8th), then Down-Up (two 16ths) per beat."
            }
            Self::ReverseGallop => {
                "Thrash & Maiden gallop inversion: two 16ths followed by an 8th (D-U-D ·)."
            }
            Self::Eighths => "Relentless downpicked 8th-note stamina with zero pick-slant drift.",
            Self::Sixteenths => "Continuous four-notes-per-beat alternate picking synchronization.",
        }
    }

    pub const fn grid_hint(self) -> &'static str {
        match self {
            Self::Gallop => {
                "Watch your waveform peaks align on slots 1, &, and a — keep the gap after beat 1 clean and snappy."
            }
            Self::ReverseGallop => {
                "Snap the quick D-U pair right on the downbeat, then leave a crisp 16th-note pocket before the next beat."
            }
            Self::Eighths => {
                "Keep every down-up 8th-note pair locked squarely on the beat and the &."
            }
            Self::Sixteenths => {
                "Check that all four spikes per beat have equal spacing and height — zero lopsided triplet feel."
            }
        }
    }

    /// Active 16th-note slots inside a 4/4 bar (`0..16`).
    pub const fn active_slots(self) -> &'static [usize] {
        match self {
            Self::Gallop => &[0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15],
            Self::ReverseGallop => &[0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14],
            Self::Eighths => &[0, 2, 4, 6, 8, 10, 12, 14],
            Self::Sixteenths => &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        }
    }
}

/// Returns the catalog spec for `id`.
pub fn exercise_spec(id: ExerciseId) -> &'static ExerciseSpec {
    EXERCISE_CATALOG
        .iter()
        .find(|e| e.id == id)
        .unwrap_or(&EXERCISE_CATALOG[3])
}

/// Returns all exercises matching `instrument` (or Guitar fallback).
pub fn exercises_for_instrument(instrument: InstrumentKind) -> Vec<&'static ExerciseSpec> {
    EXERCISE_CATALOG
        .iter()
        .filter(|e| e.instrument == instrument)
        .collect()
}
