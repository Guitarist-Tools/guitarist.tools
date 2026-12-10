//! Multi-track 4–8 string tablature model, Drive folder hierarchy, techniques, and ASCII export.

use serde::{Deserialize, Serialize};

/// Musical note duration in a tablature beat.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum NoteDuration {
    Whole,
    Half,
    Quarter,
    #[default]
    Eighth,
    Sixteenth,
}

impl NoteDuration {
    pub const ALL: [Self; 5] = [
        Self::Whole,
        Self::Half,
        Self::Quarter,
        Self::Eighth,
        Self::Sixteenth,
    ];

    pub const fn short_label(self) -> &'static str {
        match self {
            Self::Whole => "1",
            Self::Half => "1/2",
            Self::Quarter => "1/4",
            Self::Eighth => "1/8",
            Self::Sixteenth => "1/16",
        }
    }

    pub const fn beats(self) -> f32 {
        match self {
            Self::Whole => 4.0,
            Self::Half => 2.0,
            Self::Quarter => 1.0,
            Self::Eighth => 0.5,
            Self::Sixteenth => 0.25,
        }
    }
}

/// Guitar/Bass playing technique annotation on a tab note.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TabTechnique {
    HammerOn,
    PullOff,
    Slide,
    Bend,
    Vibrato,
    PalmMute,
    Harmonic,
    Tap,
    Ghost,
}

impl TabTechnique {
    pub const ALL: [Self; 9] = [
        Self::HammerOn,
        Self::PullOff,
        Self::Slide,
        Self::Bend,
        Self::Vibrato,
        Self::PalmMute,
        Self::Harmonic,
        Self::Tap,
        Self::Ghost,
    ];

    pub const fn badge(self) -> &'static str {
        match self {
            Self::HammerOn => "h",
            Self::PullOff => "p",
            Self::Slide => "/",
            Self::Bend => "b",
            Self::Vibrato => "~",
            Self::PalmMute => "PM",
            Self::Harmonic => "<>",
            Self::Tap => "T",
            Self::Ghost => "()",
        }
    }
}

/// Single fretted note inside a beat (`string_index = 0` is highest string).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabNote {
    pub string_index: usize,
    pub fret: u8,
    pub technique: Option<TabTechnique>,
}

/// Single vertical chord/note column inside a measure.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabBeat {
    pub duration: NoteDuration,
    pub notes: Vec<TabNote>,
    pub palm_mute: bool,
}

/// Single measure with optional section marker (e.g. `"Intro"`, `"Main Riff"`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TabMeasure {
    pub section: Option<String>,
    pub beats: Vec<TabBeat>,
}

/// Folder inside the Tabs Drive tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabFolder {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
}

/// Complete Tab Builder document supporting 4–8 strings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabDocument {
    pub id: String,
    pub folder_id: String,
    pub title: String,
    pub artist: String,
    pub bpm: u32,
    pub time_sig_num: u8,
    pub time_sig_den: u8,
    pub string_labels: Vec<String>,
    pub starred: bool,
    pub measures: Vec<TabMeasure>,
}

impl TabDocument {
    /// Renders clean ASCII tablature text for clipboard/export parity.
    pub fn to_ascii(&self) -> String {
        use std::fmt::Write as _;
        let mut out = format!("{} — {} ({} BPM)\n\n", self.title, self.artist, self.bpm);
        let strings = self.string_labels.len();
        for (m_idx, measure) in self.measures.iter().enumerate() {
            if let Some(ref sec) = measure.section {
                let _ = writeln!(out, "[{sec}] (Bar {})", m_idx + 1);
            }
            for s in 0..strings {
                let label = self.string_labels.get(s).map_or("e", String::as_str);
                let _ = write!(out, "{label:<2}|");
                for beat in &measure.beats {
                    if let Some(note) = beat.notes.iter().find(|n| n.string_index == s) {
                        let _ = write!(out, "-{:->2}-", note.fret);
                    } else {
                        out.push_str("----");
                    }
                }
                out.push_str("|\n");
            }
            out.push('\n');
        }
        out
    }
}

/// Default folder hierarchy matching `Tabs` drive screenshot 1:1.
pub fn default_tab_folders() -> Vec<TabFolder> {
    vec![
        TabFolder {
            id: "songs".to_string(),
            name: "Songs".to_string(),
            parent_id: None,
        },
        TabFolder {
            id: "blues-leads".to_string(),
            name: "Blues & Leads".to_string(),
            parent_id: None,
        },
        TabFolder {
            id: "riffs-drills".to_string(),
            name: "Riffs & Drills".to_string(),
            parent_id: None,
        },
        TabFolder {
            id: "metal-gallops".to_string(),
            name: "Metal Gallops".to_string(),
            parent_id: Some("riffs-drills".to_string()),
        },
    ]
}

/// Default built-in tabs matching the initial Drive counts (`Blues & Leads: 1`, `Metal Gallops: 1`).
pub fn default_tab_documents() -> Vec<TabDocument> {
    vec![
        TabDocument {
            id: "tab-trooper-gallop".to_string(),
            folder_id: "metal-gallops".to_string(),
            title: "NWOBHM E-Minor Gallop Study".to_string(),
            artist: "Guitarist Tools Studio".to_string(),
            bpm: 156,
            time_sig_num: 4,
            time_sig_den: 4,
            string_labels: vec!["e", "B", "G", "D", "A", "E"]
                .into_iter()
                .map(String::from)
                .collect(),
            starred: true,
            measures: vec![
                gallop_demo_measure(Some("Main Riff"), 7, 5),
                gallop_demo_measure(None, 5, 3),
                gallop_demo_measure(Some("Turnaround"), 3, 2),
                gallop_demo_measure(None, 0, 2),
            ],
        },
        TabDocument {
            id: "tab-blues-turnaround".to_string(),
            folder_id: "blues-leads".to_string(),
            title: "E Minor Pentatonic Blues Phrase".to_string(),
            artist: "Guitarist Tools Studio".to_string(),
            bpm: 96,
            time_sig_num: 4,
            time_sig_den: 4,
            string_labels: vec!["e", "B", "G", "D", "A", "E"]
                .into_iter()
                .map(String::from)
                .collect(),
            starred: false,
            measures: vec![
                blues_demo_measure(Some("Lead Lick")),
                blues_demo_measure(None),
            ],
        },
    ]
}

fn gallop_demo_measure(section: Option<&str>, root_fret: u8, fifth_fret: u8) -> TabMeasure {
    let make_beat = |fret: u8, dur: NoteDuration, pm: bool| TabBeat {
        duration: dur,
        palm_mute: pm,
        notes: vec![
            TabNote {
                string_index: 4,
                fret,
                technique: pm.then_some(TabTechnique::PalmMute),
            },
            TabNote {
                string_index: 3,
                fret: fret + 2,
                technique: None,
            },
        ],
    };
    TabMeasure {
        section: section.map(String::from),
        beats: vec![
            make_beat(root_fret, NoteDuration::Eighth, true),
            make_beat(root_fret, NoteDuration::Sixteenth, true),
            make_beat(root_fret, NoteDuration::Sixteenth, true),
            make_beat(root_fret, NoteDuration::Eighth, true),
            make_beat(fifth_fret, NoteDuration::Sixteenth, false),
            make_beat(fifth_fret, NoteDuration::Sixteenth, false),
            make_beat(root_fret, NoteDuration::Eighth, true),
            make_beat(root_fret, NoteDuration::Eighth, false),
        ],
    }
}

fn blues_demo_measure(section: Option<&str>) -> TabMeasure {
    TabMeasure {
        section: section.map(String::from),
        beats: vec![
            TabBeat {
                duration: NoteDuration::Eighth,
                palm_mute: false,
                notes: vec![TabNote {
                    string_index: 2,
                    fret: 14,
                    technique: Some(TabTechnique::Bend),
                }],
            },
            TabBeat {
                duration: NoteDuration::Eighth,
                palm_mute: false,
                notes: vec![TabNote {
                    string_index: 1,
                    fret: 12,
                    technique: None,
                }],
            },
            TabBeat {
                duration: NoteDuration::Eighth,
                palm_mute: false,
                notes: vec![TabNote {
                    string_index: 0,
                    fret: 12,
                    technique: Some(TabTechnique::HammerOn),
                }],
            },
            TabBeat {
                duration: NoteDuration::Eighth,
                palm_mute: false,
                notes: vec![TabNote {
                    string_index: 0,
                    fret: 15,
                    technique: Some(TabTechnique::PullOff),
                }],
            },
            TabBeat {
                duration: NoteDuration::Quarter,
                palm_mute: false,
                notes: vec![TabNote {
                    string_index: 1,
                    fret: 15,
                    technique: Some(TabTechnique::Vibrato),
                }],
            },
            TabBeat {
                duration: NoteDuration::Quarter,
                palm_mute: false,
                notes: vec![TabNote {
                    string_index: 1,
                    fret: 12,
                    technique: None,
                }],
            },
        ],
    }
}
