//! Practice routines, Builder widget catalog, and active guided Session state.

use serde::{Deserialize, Serialize};

use crate::exercises::ExerciseId;
use crate::music::InstrumentKind;

/// Widget category tag displayed on Today, Builder, and Session badges.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RoutineWidgetKind {
    CagedShapes,
    CagedHeatmap,
    Gallop,
    Legato,
    Bend,
    Chords,
    Song,
    BassGroove,
}

impl RoutineWidgetKind {
    pub const fn badge_label(self) -> &'static str {
        match self {
            Self::CagedShapes => "CAGED Shapes",
            Self::CagedHeatmap => "CAGED Heatmap",
            Self::Gallop => "Gallop",
            Self::Legato => "Legato",
            Self::Bend => "Bend",
            Self::Chords => "Chords",
            Self::Song => "Song",
            Self::BassGroove => "Bass Groove",
        }
    }

    pub const fn default_exercise(self) -> ExerciseId {
        match self {
            Self::CagedShapes => ExerciseId::CagedShapes,
            Self::CagedHeatmap => ExerciseId::ScaleHeatmap,
            Self::Gallop | Self::Song => ExerciseId::GallopRhythmSync,
            Self::Legato => ExerciseId::LegatoPractice,
            Self::Bend => ExerciseId::BendIntonation,
            Self::Chords => ExerciseId::OpenChords,
            Self::BassGroove => ExerciseId::BassGrooveLock,
        }
    }
}

/// Single configured step inside a practice routine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineStep {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub kind: RoutineWidgetKind,
    pub duration_min: u32,
    pub bpm: u32,
    pub target_bpm: u32,
}

/// Saved practice routine (Today active routine or custom Builder routine).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PracticeRoutine {
    pub id: String,
    pub name: String,
    pub instrument: InstrumentKind,
    pub times_played: u32,
    pub steps: Vec<RoutineStep>,
}

impl PracticeRoutine {
    /// Total duration in minutes across all steps.
    pub fn total_minutes(&self) -> u32 {
        self.steps.iter().map(|s| s.duration_min).sum()
    }
}

/// Builder library template item shown in the right-hand Exercise Library column.
#[derive(Debug, Clone, Copy)]
pub struct BuilderLibraryTemplate {
    pub id: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub kind: RoutineWidgetKind,
    pub duration_min: u32,
    pub default_bpm: u32,
}

pub const BUILDER_LIBRARY: &[BuilderLibraryTemplate] = &[
    BuilderLibraryTemplate {
        id: "caged",
        title: "CAGED",
        description: "10m · Fretboard shapes & scale mastery",
        kind: RoutineWidgetKind::CagedShapes,
        duration_min: 10,
        default_bpm: 120,
    },
    BuilderLibraryTemplate {
        id: "caged-shapes",
        title: "CAGED Shapes",
        description: "10m · 5-shape C → A → G → E → D stepper",
        kind: RoutineWidgetKind::CagedShapes,
        duration_min: 10,
        default_bpm: 140,
    },
    BuilderLibraryTemplate {
        id: "caged-heatmap",
        title: "CAGED Heatmap",
        description: "10m · Live pitch free-play note density heatmap",
        kind: RoutineWidgetKind::CagedHeatmap,
        duration_min: 10,
        default_bpm: 100,
    },
    BuilderLibraryTemplate {
        id: "galloping",
        title: "Galloping",
        description: "10m · Gallop, reverse gallop & picking sync",
        kind: RoutineWidgetKind::Gallop,
        duration_min: 10,
        default_bpm: 135,
    },
    BuilderLibraryTemplate {
        id: "legato",
        title: "Legato",
        description: "10m · Hammer-ons, pull-offs, trills & 3NPS",
        kind: RoutineWidgetKind::Legato,
        duration_min: 10,
        default_bpm: 105,
    },
    BuilderLibraryTemplate {
        id: "bending",
        title: "Bending",
        description: "10m · Regular & unison bend pitch intonation",
        kind: RoutineWidgetKind::Bend,
        duration_min: 10,
        default_bpm: 100,
    },
    BuilderLibraryTemplate {
        id: "song",
        title: "Song",
        description: "15m · Multi-track Songs player & speed control",
        kind: RoutineWidgetKind::Song,
        duration_min: 15,
        default_bpm: 104,
    },
];

/// Returns the default `My Classic Daily Routine` matching `guitarist.tools` Today screen 1:1.
pub fn default_guitar_routine() -> PracticeRoutine {
    PracticeRoutine {
        id: "classic-daily".to_string(),
        name: "My Classic Daily Routine".to_string(),
        instrument: InstrumentKind::Guitar,
        times_played: 0,
        steps: vec![
            RoutineStep {
                id: "step-1".to_string(),
                title: "CAGED Scale Warm-up — E Minor".to_string(),
                subtitle: "10m · E Natural Minor · 5-Shape".to_string(),
                kind: RoutineWidgetKind::CagedShapes,
                duration_min: 10,
                bpm: 210,
                target_bpm: 250,
            },
            RoutineStep {
                id: "step-2".to_string(),
                title: "NWOBHM Gallop Endurance".to_string(),
                subtitle: "10m · Gallop (1 · & a) · 135 BPM".to_string(),
                kind: RoutineWidgetKind::Gallop,
                duration_min: 10,
                bpm: 135,
                target_bpm: 165,
            },
            RoutineStep {
                id: "step-3".to_string(),
                title: "G-Shape Minor Pentatonic Legato".to_string(),
                subtitle: "10m · E Minor Pentatonic · 5-Shape".to_string(),
                kind: RoutineWidgetKind::CagedShapes,
                duration_min: 10,
                bpm: 105,
                target_bpm: 130,
            },
            RoutineStep {
                id: "step-4".to_string(),
                title: "Unison Bends & Pitch Bend Intonation".to_string(),
                subtitle: "10m · Regular · full step · Random".to_string(),
                kind: RoutineWidgetKind::Bend,
                duration_min: 10,
                bpm: 100,
                target_bpm: 120,
            },
            RoutineStep {
                id: "step-5".to_string(),
                title: "Seek & Destroy — Rhythm".to_string(),
                subtitle: "15m · 104 BPM".to_string(),
                kind: RoutineWidgetKind::Song,
                duration_min: 15,
                bpm: 104,
                target_bpm: 138,
            },
        ],
    }
}

/// Returns the default Bass Daily Routine when switching Instrument to Bass.
pub fn default_bass_routine() -> PracticeRoutine {
    PracticeRoutine {
        id: "bass-daily".to_string(),
        name: "Bass Pocket & Groove Routine".to_string(),
        instrument: InstrumentKind::Bass,
        times_played: 0,
        steps: vec![
            RoutineStep {
                id: "bass-1".to_string(),
                title: "Four-Finger Spider Warm-up — 4-String".to_string(),
                subtitle: "8m · E Standard Bass · Alternate Pluck".to_string(),
                kind: RoutineWidgetKind::CagedShapes,
                duration_min: 8,
                bpm: 96,
                target_bpm: 124,
            },
            RoutineStep {
                id: "bass-2".to_string(),
                title: "Root-Fifth Groove Lock".to_string(),
                subtitle: "12m · 8th-Note Pocket · 108 BPM".to_string(),
                kind: RoutineWidgetKind::BassGroove,
                duration_min: 12,
                bpm: 108,
                target_bpm: 132,
            },
            RoutineStep {
                id: "bass-3".to_string(),
                title: "Walking Jazz ii–V–I Triads".to_string(),
                subtitle: "10m · Quarter-Note Swing · 112 BPM".to_string(),
                kind: RoutineWidgetKind::CagedHeatmap,
                duration_min: 10,
                bpm: 112,
                target_bpm: 140,
            },
        ],
    }
}
