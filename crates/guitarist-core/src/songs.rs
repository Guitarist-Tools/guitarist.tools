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
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub is_sub_stem: bool,
    #[serde(default)]
    pub size_bytes: u64,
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
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub pipeline_label: String,
    #[serde(default)]
    pub output_format: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub has_lead_rhythm_split: bool,
    #[serde(default)]
    pub beats_per_bar: u8,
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

/// Maps a stem ID (`guitar`, `lead_guitar`, `rhythm_guitar`, `bass`, `drums`, `vocals`, `piano`, `other`)
/// to its Studio Precision accent color hex.
pub fn stem_color_hex(stem_id: &str) -> u32 {
    match stem_id {
        "guitar" => 0x007a_85ff,
        "lead_guitar" => 0x00a7_8bfa,
        "rhythm_guitar" => 0x0060_a5fa,
        "bass" => 0x0034_d399,
        "drums" => 0x00fb_bf24,
        "vocals" => 0x0038_bdf8,
        "piano" => 0x00c0_84fc,
        _ => 0x00a1_a1aa,
    }
}

/// Builds deterministic placeholder waveform peaks while real stem PCM peaks are being decoded.
pub fn placeholder_stem_peaks(seed: f32, bins: usize) -> Vec<f32> {
    (0..bins)
        .map(|i| {
            let x = i as f32 * 0.27 + seed;
            (0.22 + 0.68 * (x.sin().abs() * 0.7 + (x * 2.1).cos().abs() * 0.3)).clamp(0.08, 1.0)
        })
        .collect()
}

/// Builds a rich default Song Studio session for web/mobile demo or when no local songs exist yet.
pub fn demo_song_project() -> SongProject {
    let make_peaks = |seed: f32| placeholder_stem_peaks(seed, 64);

    SongProject {
        id: "song-seek-destroy".to_string(),
        title: "Seek & Destroy — Rhythm Study".to_string(),
        artist: "Studio Stem Demo".to_string(),
        album: "Desktop Multi-Track Demo".to_string(),
        pipeline_label: "MDX-Net HQ4 + HT-Demucs 6s".to_string(),
        output_format: "WAV".to_string(),
        status: "Ready".to_string(),
        created_at: "Demo".to_string(),
        has_lead_rhythm_split: true,
        beats_per_bar: 4,
        bpm: 104,
        duration_secs: 214.0,
        playback_rate: 1.0,
        pitch_semitones: 0,
        loop_enabled: false,
        loop_start_secs: 18.0,
        loop_end_secs: 42.0,
        playhead_secs: 0.0,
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
                file_path: None,
                is_sub_stem: false,
                size_bytes: 0,
            },
            StemTrack {
                id: "bass".to_string(),
                label: "Bass".to_string(),
                color_hex: 0x0034_d399,
                volume: 0.82,
                muted: false,
                soloed: false,
                peaks: make_peaks(1.2),
                file_path: None,
                is_sub_stem: false,
                size_bytes: 0,
            },
            StemTrack {
                id: "drums".to_string(),
                label: "Drums".to_string(),
                color_hex: 0x00fb_bf24,
                volume: 0.88,
                muted: false,
                soloed: false,
                peaks: make_peaks(2.7),
                file_path: None,
                is_sub_stem: false,
                size_bytes: 0,
            },
            StemTrack {
                id: "vocals".to_string(),
                label: "Vocals".to_string(),
                color_hex: 0x0038_bdf8,
                volume: 0.75,
                muted: false,
                soloed: false,
                peaks: make_peaks(3.9),
                file_path: None,
                is_sub_stem: false,
                size_bytes: 0,
            },
            StemTrack {
                id: "piano".to_string(),
                label: "Piano / Keys".to_string(),
                color_hex: 0x00c0_84fc,
                volume: 0.65,
                muted: true,
                soloed: false,
                peaks: make_peaks(5.1),
                file_path: None,
                is_sub_stem: false,
                size_bytes: 0,
            },
            StemTrack {
                id: "other".to_string(),
                label: "Other".to_string(),
                color_hex: 0x00a1_a1aa,
                volume: 0.60,
                muted: false,
                soloed: false,
                peaks: make_peaks(6.3),
                file_path: None,
                is_sub_stem: false,
                size_bytes: 0,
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
