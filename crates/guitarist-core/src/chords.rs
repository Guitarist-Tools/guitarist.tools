//! Chord Builder, Chord Sequence, and Playable Guitar Voicing Generator matching
//! `src/domain/chordCatalog.ts`, `chordVoicings.ts`, and `ChordsPage.tsx` 1:1.

use serde::{Deserialize, Serialize};

use crate::music::{InstrumentKind, tuning_by_id};

pub const CHORD_NOTE_NAMES: [&str; 12] = [
    "C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "G♯", "A", "B♭", "B",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum ChordPalette {
    #[default]
    Classic,
    Jazz,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum ChordBuildMode {
    #[default]
    Chord,
    SlashChord,
    Polychord,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum ChordSpacing {
    #[default]
    Any,
    Close,
    Spread,
}

#[derive(Debug, Clone, Copy)]
pub struct ChordQualityDef {
    pub id: &'static str,
    pub label: &'static str,
    pub symbol: &'static str,
    pub intervals: &'static [u8],
    pub classic: bool,
}

pub const CHORD_QUALITIES: &[ChordQualityDef] = &[
    ChordQualityDef {
        id: "major",
        label: "Major",
        symbol: "",
        intervals: &[0, 4, 7],
        classic: true,
    },
    ChordQualityDef {
        id: "minor",
        label: "Minor",
        symbol: "m",
        intervals: &[0, 3, 7],
        classic: true,
    },
    ChordQualityDef {
        id: "dim",
        label: "Diminished",
        symbol: "dim",
        intervals: &[0, 3, 6],
        classic: true,
    },
    ChordQualityDef {
        id: "aug",
        label: "Augmented",
        symbol: "+",
        intervals: &[0, 4, 8],
        classic: true,
    },
    ChordQualityDef {
        id: "sus2",
        label: "Suspended 2",
        symbol: "sus2",
        intervals: &[0, 2, 7],
        classic: true,
    },
    ChordQualityDef {
        id: "sus4",
        label: "Suspended 4",
        symbol: "sus4",
        intervals: &[0, 5, 7],
        classic: true,
    },
    ChordQualityDef {
        id: "7",
        label: "Dominant 7",
        symbol: "7",
        intervals: &[0, 4, 7, 10],
        classic: true,
    },
    ChordQualityDef {
        id: "maj7",
        label: "Major 7",
        symbol: "maj7",
        intervals: &[0, 4, 7, 11],
        classic: true,
    },
    ChordQualityDef {
        id: "m7",
        label: "Minor 7",
        symbol: "m7",
        intervals: &[0, 3, 7, 10],
        classic: true,
    },
    ChordQualityDef {
        id: "add9",
        label: "Add 9",
        symbol: "add9",
        intervals: &[0, 4, 7, 14],
        classic: true,
    },
    ChordQualityDef {
        id: "m7b5",
        label: "Half-diminished",
        symbol: "ø7",
        intervals: &[0, 3, 6, 10],
        classic: false,
    },
    ChordQualityDef {
        id: "dim7",
        label: "Diminished 7",
        symbol: "dim7",
        intervals: &[0, 3, 6, 9],
        classic: false,
    },
    ChordQualityDef {
        id: "mMaj7",
        label: "Minor-major 7",
        symbol: "m(maj7)",
        intervals: &[0, 3, 7, 11],
        classic: false,
    },
    ChordQualityDef {
        id: "7sus4",
        label: "Dominant 7 sus4",
        symbol: "7sus4",
        intervals: &[0, 5, 7, 10],
        classic: false,
    },
    ChordQualityDef {
        id: "6",
        label: "Major 6",
        symbol: "6",
        intervals: &[0, 4, 7, 9],
        classic: false,
    },
    ChordQualityDef {
        id: "m6",
        label: "Minor 6",
        symbol: "m6",
        intervals: &[0, 3, 7, 9],
        classic: false,
    },
    ChordQualityDef {
        id: "9",
        label: "Dominant 9",
        symbol: "9",
        intervals: &[0, 4, 7, 10, 14],
        classic: false,
    },
    ChordQualityDef {
        id: "maj9",
        label: "Major 9",
        symbol: "maj9",
        intervals: &[0, 4, 7, 11, 14],
        classic: false,
    },
    ChordQualityDef {
        id: "m9",
        label: "Minor 9",
        symbol: "m9",
        intervals: &[0, 3, 7, 10, 14],
        classic: false,
    },
    ChordQualityDef {
        id: "13",
        label: "Dominant 13",
        symbol: "13",
        intervals: &[0, 4, 7, 10, 14, 21],
        classic: false,
    },
    ChordQualityDef {
        id: "7alt",
        label: "Altered dominant",
        symbol: "7alt",
        intervals: &[0, 4, 6, 10, 13],
        classic: false,
    },
];

pub fn chord_quality_by_id(id: &str) -> &'static ChordQualityDef {
    CHORD_QUALITIES
        .iter()
        .find(|q| q.id == id)
        .unwrap_or(&CHORD_QUALITIES[0])
}

/// A single chord step inside a Chord Sequence (stored low-to-high string frets).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SequenceChordStep {
    pub id: String,
    pub root_pc: u8,
    pub quality_id: String,
    pub inversion: usize,
    pub spacing: ChordSpacing,
    pub bass_pc: Option<u8>,
    /// Low-to-high string frets (`None` = muted `x`, `Some(0)` = open, `Some(n)` = fret `n`).
    pub frets: Vec<Option<u8>>,
    pub shape_index: usize,
}

impl SequenceChordStep {
    #[must_use]
    pub fn bass_pitch_class(&self) -> u8 {
        if let Some(b) = self.bass_pc {
            return b % 12;
        }
        let q = chord_quality_by_id(&self.quality_id);
        let interval = q.intervals.get(self.inversion).copied().unwrap_or(0);
        (self.root_pc + interval) % 12
    }

    #[must_use]
    pub fn symbol(&self) -> String {
        let q = chord_quality_by_id(&self.quality_id);
        let root = CHORD_NOTE_NAMES[usize::from(self.root_pc % 12)];
        let bass = self.bass_pitch_class();
        if bass == self.root_pc % 12 {
            format!("{root}{}", q.symbol)
        } else {
            format!("{root}{}/{}", q.symbol, CHORD_NOTE_NAMES[usize::from(bass)])
        }
    }

    #[must_use]
    pub fn fret_tab_string(&self) -> String {
        self.frets
            .iter()
            .map(|f| f.map_or_else(|| "x".to_string(), |n| n.to_string()))
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[must_use]
    pub fn inversion_label(&self) -> String {
        let bass = CHORD_NOTE_NAMES[usize::from(self.bass_pitch_class())];
        if self.inversion == 0 {
            format!("Root position · {bass} bass")
        } else {
            format!("Inversion {} · {bass} bass", self.inversion)
        }
    }
}

/// Named chord progression sequence matching `ChordsPage.tsx`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChordSequence {
    pub id: String,
    pub name: String,
    pub key_root: Option<u8>,
    pub tuning_id: String,
    pub steps: Vec<SequenceChordStep>,
}

/// Starter `Dm/F` sequence matching the default state of `ChordsPage.tsx` on `main`.
#[must_use]
pub fn default_dm_f_sequence() -> ChordSequence {
    ChordSequence {
        id: "seq-dm-f".to_string(),
        name: "Dm/F".to_string(),
        key_root: None,
        tuning_id: "standard".to_string(),
        steps: vec![SequenceChordStep {
            id: "step-dm-f-1".to_string(),
            root_pc: 2, // D
            quality_id: "minor".to_string(),
            inversion: 1, // F bass
            spacing: ChordSpacing::Spread,
            bass_pc: None,
            frets: vec![Some(1), None, None, Some(2), Some(3), None],
            shape_index: 0,
        }],
    }
}

/// Jazz `F♯m · iiø–V` example sequence matching `ChordsPage.tsx` examples menu.
#[must_use]
pub fn example_minor_ii_v_sequence() -> ChordSequence {
    ChordSequence {
        id: "seq-minor-ii-v".to_string(),
        name: "F♯m · iiø–V".to_string(),
        key_root: Some(6),
        tuning_id: "standard".to_string(),
        steps: vec![
            SequenceChordStep {
                id: "step-iim7b5".to_string(),
                root_pc: 8, // G#m7b5
                quality_id: "m7b5".to_string(),
                inversion: 0,
                spacing: ChordSpacing::Close,
                bass_pc: None,
                frets: vec![Some(4), None, Some(4), Some(4), Some(3), None],
                shape_index: 0,
            },
            SequenceChordStep {
                id: "step-v7alt".to_string(),
                root_pc: 1, // C#7alt
                quality_id: "7alt".to_string(),
                inversion: 0,
                spacing: ChordSpacing::Close,
                bass_pc: None,
                frets: vec![None, Some(4), Some(3), Some(4), Some(5), None],
                shape_index: 0,
            },
            SequenceChordStep {
                id: "step-im7".to_string(),
                root_pc: 6, // F#m7
                quality_id: "m7".to_string(),
                inversion: 0,
                spacing: ChordSpacing::Spread,
                bass_pc: None,
                frets: vec![Some(2), None, Some(2), Some(2), Some(2), None],
                shape_index: 0,
            },
        ],
    }
}

/// Generates playable 4-fret-span voicings (low-to-high string order) for the given chord spec.
#[must_use]
pub fn generate_chord_shapes(step: &SequenceChordStep, tuning_id: &str) -> Vec<Vec<Option<u8>>> {
    let tuning = tuning_by_id(tuning_id, InstrumentKind::Guitar);
    // `tuning.open_midi` is high-to-low (e.g. e4..E2); reverse to low-to-high (E2..e4) for chord boxes.
    let low_to_high: Vec<u8> = tuning.open_midi_high_to_low.iter().copied().rev().collect();
    let q = chord_quality_by_id(&step.quality_id);
    let allowed: Vec<u8> = q
        .intervals
        .iter()
        .map(|&iv| (step.root_pc + iv) % 12)
        .collect();
    let bass_pc = step.bass_pitch_class();

    let mut shapes = Vec::new();
    // Always preserve the classic curated Dm/F voicing first when matching Dm/F.
    if step.root_pc == 2 && step.quality_id == "minor" && bass_pc == 5 {
        shapes.push(vec![Some(1), None, None, Some(2), Some(3), None]);
    }

    for base_fret in 0_u8..=12 {
        let mut voicing = vec![None; low_to_high.len()];
        let mut found_bass = false;
        let mut covered = Vec::new();
        let hi_fret = (base_fret + 3).min(15);

        for (s_idx, &open_midi) in low_to_high.iter().enumerate() {
            let mut chosen = None;
            for f in base_fret..=hi_fret {
                let pc = (open_midi + f) % 12;
                if !found_bass {
                    if pc == bass_pc {
                        chosen = Some(f);
                        found_bass = true;
                        covered.push(pc);
                        break;
                    }
                } else if allowed.contains(&pc) && (!covered.contains(&pc) || chosen.is_none()) {
                    chosen = Some(f);
                    if !covered.contains(&pc) {
                        covered.push(pc);
                        break;
                    }
                }
            }
            voicing[s_idx] = chosen;
        }

        let sounding = voicing.iter().filter(|f| f.is_some()).count();
        if found_bass && sounding >= 3 && covered.len() >= allowed.len().min(3) {
            if !shapes.contains(&voicing) {
                shapes.push(voicing);
            }
            if shapes.len() >= 16 {
                break;
            }
        }
    }

    if shapes.is_empty() {
        shapes.push(step.frets.clone());
    }
    shapes
}
