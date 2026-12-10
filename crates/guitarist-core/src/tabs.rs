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
    /// Returns open-string MIDI pitches matching `self.string_labels` (top string to bottom string).
    pub fn open_string_midis(&self) -> Vec<u8> {
        let n = self.string_labels.len();
        match n {
            4 => vec![43, 38, 33, 28],                 // 4-string bass G2 D2 A1 E1
            5 => vec![43, 38, 33, 28, 23],             // 5-string bass G2 D2 A1 E1 B0
            7 => vec![64, 59, 55, 50, 45, 40, 35],     // 7-string guitar e4..B1
            8 => vec![64, 59, 55, 50, 45, 40, 35, 30], // 8-string guitar e4..F#1
            _ => vec![64, 59, 55, 50, 45, 40],         // Standard 6-string guitar e4 B3 G3 D3 A2 E2
        }
    }

    /// Sets or updates a fretted note at `(measure_idx, beat_idx, string_idx)`.
    pub fn set_note(&mut self, measure_idx: usize, beat_idx: usize, string_idx: usize, fret: u8) {
        let clamped_fret = fret.min(24);
        if let Some(beat) = self
            .measures
            .get_mut(measure_idx)
            .and_then(|m| m.beats.get_mut(beat_idx))
        {
            if let Some(existing) = beat.notes.iter_mut().find(|n| n.string_index == string_idx) {
                existing.fret = clamped_fret;
            } else {
                beat.notes.push(TabNote {
                    string_index: string_idx,
                    fret: clamped_fret,
                    technique: beat.palm_mute.then_some(TabTechnique::PalmMute),
                });
            }
        }
    }

    /// Clears the note at `(measure_idx, beat_idx, string_idx)` if present.
    pub fn clear_note(&mut self, measure_idx: usize, beat_idx: usize, string_idx: usize) {
        if let Some(beat) = self
            .measures
            .get_mut(measure_idx)
            .and_then(|m| m.beats.get_mut(beat_idx))
        {
            beat.notes.retain(|n| n.string_index != string_idx);
        }
    }

    /// Updates the rhythmic duration of the beat at `(measure_idx, beat_idx)`.
    pub fn set_beat_duration(&mut self, measure_idx: usize, beat_idx: usize, dur: NoteDuration) {
        if let Some(beat) = self
            .measures
            .get_mut(measure_idx)
            .and_then(|m| m.beats.get_mut(beat_idx))
        {
            beat.duration = dur;
        }
    }

    /// Toggles a playing technique on the note at `(measure_idx, beat_idx, string_idx)`.
    /// If `TabTechnique::PalmMute` is toggled, also updates the beat's `palm_mute` flag.
    pub fn toggle_technique(
        &mut self,
        measure_idx: usize,
        beat_idx: usize,
        string_idx: usize,
        tech: TabTechnique,
    ) {
        if let Some(beat) = self
            .measures
            .get_mut(measure_idx)
            .and_then(|m| m.beats.get_mut(beat_idx))
        {
            if tech == TabTechnique::PalmMute {
                beat.palm_mute = !beat.palm_mute;
            }
            if let Some(note) = beat.notes.iter_mut().find(|n| n.string_index == string_idx) {
                note.technique = if note.technique == Some(tech) {
                    None
                } else {
                    Some(tech)
                };
            }
        }
    }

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

/// Parses standard 4-to-8-string ASCII guitar/bass tablature text into a multi-measure `TabDocument`.
#[expect(
    clippy::too_many_lines,
    reason = "Self-contained ASCII guitar tablature parser handling barlines and multi-digit frets"
)]
pub fn parse_ascii_tab(
    id: String,
    folder_id: String,
    title: String,
    artist: String,
    raw: &str,
) -> TabDocument {
    // Collect lines that look like tab staff rows (`e|---0---2---|`, `B|...`, etc.)
    let mut blocks: Vec<Vec<(String, String)>> = Vec::new();
    let mut current_block: Vec<(String, String)> = Vec::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        let is_tab_line = trimmed.contains('|')
            && trimmed.contains('-')
            && trimmed
                .split_once('|')
                .is_some_and(|(lhs, rhs)| lhs.trim().len() <= 3 && rhs.contains('-'));
        if is_tab_line && let Some((lhs, rhs)) = trimmed.split_once('|') {
            let label = lhs.trim();
            let s_label = if label.is_empty() {
                "e".to_string()
            } else {
                label.to_string()
            };
            current_block.push((s_label, rhs.to_string()));
        } else if !current_block.is_empty() {
            if current_block.len() >= 4 {
                blocks.push(std::mem::take(&mut current_block));
            } else {
                current_block.clear();
            }
        }
    }
    if current_block.len() >= 4 {
        blocks.push(current_block);
    }

    let string_labels: Vec<String> = blocks.first().map_or_else(
        || {
            vec!["e", "B", "G", "D", "A", "E"]
                .into_iter()
                .map(String::from)
                .collect()
        },
        |b| b.iter().map(|(lbl, _)| lbl.clone()).collect(),
    );
    let string_count = string_labels.len().clamp(4, 8);
    let mut measures: Vec<TabMeasure> = Vec::new();

    for block in &blocks {
        let rows: Vec<Vec<char>> = block
            .iter()
            .take(string_count)
            .map(|(_, r)| r.chars().collect())
            .collect();
        let max_len = rows.iter().map(Vec::len).max().unwrap_or(0);
        if max_len == 0 {
            continue;
        }

        // Split block by vertical barlines `|` across the first string
        let mut seg_starts = vec![0usize];
        for col in 0..max_len {
            let is_bar = rows
                .first()
                .and_then(|r| r.get(col))
                .is_some_and(|&c| c == '|');
            if is_bar {
                seg_starts.push(col + 1);
            }
        }
        seg_starts.push(max_len);

        for pair in seg_starts.windows(2) {
            let start = pair[0];
            let end = pair[1].saturating_sub(1).max(start);
            if end <= start + 1 {
                continue;
            }
            let mut beats: Vec<TabBeat> = Vec::new();
            let mut col = start;
            while col < end {
                let mut col_notes: Vec<TabNote> = Vec::new();
                let mut consumed_two = false;
                for (s_idx, row) in rows.iter().enumerate() {
                    let ch = row.get(col).copied().unwrap_or('-');
                    if let Some(d1) = ch.to_digit(10) {
                        let next_ch = row.get(col + 1).copied().unwrap_or('-');
                        let fret = if col + 1 < end
                            && let Some(d2) = next_ch.to_digit(10)
                        {
                            consumed_two = true;
                            ((d1 * 10 + d2) as u8).min(24)
                        } else {
                            d1 as u8
                        };
                        col_notes.push(TabNote {
                            string_index: s_idx,
                            fret,
                            technique: None,
                        });
                    }
                }
                if !col_notes.is_empty() {
                    beats.push(TabBeat {
                        duration: NoteDuration::Eighth,
                        notes: col_notes,
                        palm_mute: false,
                    });
                }
                col += if consumed_two { 2 } else { 1 };
            }
            if !beats.is_empty() {
                while beats.len() < 8 {
                    beats.push(TabBeat {
                        duration: NoteDuration::Eighth,
                        notes: Vec::new(),
                        palm_mute: false,
                    });
                }
                measures.push(TabMeasure {
                    section: if measures.is_empty() {
                        Some("Imported".to_string())
                    } else {
                        None
                    },
                    beats,
                });
            }
        }
    }

    if measures.is_empty() {
        measures.push(TabMeasure {
            section: Some("Main Riff".to_string()),
            beats: vec![
                TabBeat {
                    duration: NoteDuration::Eighth,
                    notes: Vec::new(),
                    palm_mute: false,
                };
                8
            ],
        });
    }

    TabDocument {
        id,
        folder_id,
        title,
        artist,
        bpm: 120,
        time_sig_num: 4,
        time_sig_den: 4,
        string_labels,
        starred: false,
        measures,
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ascii_tab_with_two_digit_frets_and_barlines() {
        let ascii = "\
e|---0---12---|---14---15---|
B|---0---12---|---14---15---|
G|---1---13---|---14---16---|
D|---2---14---|-------------|
A|---2--------|-------------|
E|---0--------|-------------|
";
        let doc = parse_ascii_tab(
            "t-1".to_string(),
            "folder-songs".to_string(),
            "Test Riff".to_string(),
            "Tester".to_string(),
            ascii,
        );
        assert_eq!(doc.string_labels.len(), 6);
        assert_eq!(doc.measures.len(), 2);
        let m0_frets: Vec<u8> = doc.measures[0]
            .beats
            .iter()
            .flat_map(|b| b.notes.iter().map(|n| n.fret))
            .collect();
        assert!(m0_frets.contains(&12));
        assert!(m0_frets.contains(&14));
    }

    #[test]
    fn edits_tab_notes_durations_and_techniques() {
        let mut doc = default_tab_documents().remove(0);
        doc.set_note(0, 0, 0, 17);
        assert!(
            doc.measures[0].beats[0]
                .notes
                .iter()
                .any(|n| n.string_index == 0 && n.fret == 17)
        );
        doc.toggle_technique(0, 0, 0, TabTechnique::Bend);
        assert!(
            doc.measures[0].beats[0]
                .notes
                .iter()
                .any(|n| n.string_index == 0 && n.technique == Some(TabTechnique::Bend))
        );
        doc.set_beat_duration(0, 0, NoteDuration::Quarter);
        assert_eq!(doc.measures[0].beats[0].duration, NoteDuration::Quarter);
        doc.clear_note(0, 0, 0);
        assert!(
            !doc.measures[0].beats[0]
                .notes
                .iter()
                .any(|n| n.string_index == 0)
        );
    }
}
