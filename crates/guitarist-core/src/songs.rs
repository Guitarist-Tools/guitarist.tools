//! Songs Studio (multi-track stem mixer, A/B loop, speed/pitch control, markers & saved sections).

use serde::{Deserialize, Serialize};

/// Single isolated audio stem track in the Desktop Songs Studio.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StemTrack {
    pub id: String,
    pub label: String,
    pub color_hex: u32,
    pub volume: f32,
    pub muted: bool,
    pub soloed: bool,
    pub peaks: Vec<f32>,
}

/// Named song marker or saved A/B practice loop section.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SongSection {
    pub id: String,
    pub name: String,
    pub start_secs: f32,
    pub end_secs: f32,
}

/// Loaded separated song entry in the Songs Studio library.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SongProject {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub bpm: u32,
    pub duration_secs: f32,
    pub playback_rate: f32,
    pub pitch_semitones: i32,
    pub loop_enabled: bool,
    pub loop_start_secs: f32,
    pub loop_end_secs: f32,
    pub playhead_secs: f32,
    pub playing: bool,
    pub stems: Vec<StemTrack>,
    pub sections: Vec<SongSection>,
}

/// Builds a rich default Song Studio session for desktop testing and demonstration.
pub fn demo_song_project() -> SongProject {
    let make_peaks = |seed: f32| -> Vec<f32> {
        (0..64)
            .map(|i| {
                let x = i as f32 * 0.31 + seed;
                (0.25 + 0.65 * (x.sin().abs() * 0.7 + (x * 2.3).cos().abs() * 0.3)).clamp(0.08, 1.0)
            })
            .collect()
    };

    SongProject {
        id: "song-seek-destroy".to_string(),
        title: "Seek & Destroy — Rhythm Study".to_string(),
        artist: "Studio Stem Demo".to_string(),
        bpm: 104,
        duration_secs: 214.0,
        playback_rate: 1.0,
        pitch_semitones: 0,
        loop_enabled: true,
        loop_start_secs: 18.0,
        loop_end_secs: 42.0,
        playhead_secs: 24.5,
        playing: false,
        stems: vec![
            StemTrack {
                id: "guitar".to_string(),
                label: "Guitar".to_string(),
                color_hex: 0x007a_85ff,
                volume: 0.90,
                muted: false,
                soloed: false,
                peaks: make_peaks(0.4),
            },
            StemTrack {
                id: "bass".to_string(),
                label: "Bass".to_string(),
                color_hex: 0x0034_d399,
                volume: 0.82,
                muted: false,
                soloed: false,
                peaks: make_peaks(1.2),
            },
            StemTrack {
                id: "drums".to_string(),
                label: "Drums".to_string(),
                color_hex: 0x00fb_bf24,
                volume: 0.88,
                muted: false,
                soloed: false,
                peaks: make_peaks(2.7),
            },
            StemTrack {
                id: "vocals".to_string(),
                label: "Vocals".to_string(),
                color_hex: 0x0038_bdf8,
                volume: 0.75,
                muted: false,
                soloed: false,
                peaks: make_peaks(3.9),
            },
            StemTrack {
                id: "piano".to_string(),
                label: "Piano / Keys".to_string(),
                color_hex: 0x00c0_84fc,
                volume: 0.65,
                muted: true,
                soloed: false,
                peaks: make_peaks(5.1),
            },
            StemTrack {
                id: "other".to_string(),
                label: "Other".to_string(),
                color_hex: 0x00a1_a1aa,
                volume: 0.60,
                muted: false,
                soloed: false,
                peaks: make_peaks(6.3),
            },
        ],
        sections: vec![
            SongSection {
                id: "sec-intro".to_string(),
                name: "Intro Riff".to_string(),
                start_secs: 0.0,
                end_secs: 18.0,
            },
            SongSection {
                id: "sec-main".to_string(),
                name: "Main Verse Gallop".to_string(),
                start_secs: 18.0,
                end_secs: 42.0,
            },
            SongSection {
                id: "sec-solo".to_string(),
                name: "Solo Breakdown".to_string(),
                start_secs: 112.0,
                end_secs: 148.0,
            },
        ],
    }
}
