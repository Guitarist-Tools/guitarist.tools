//! Live AI Jam Mode domain types, band roles, genre presets, and settings
//! matching `src/jam/types.ts` and `src-tauri/src/jam/protocol.rs` 1:1.

use serde::{Deserialize, Serialize};

/// Accompaniment band instrument roles supported by Magenta `RealTime` 3 (MRT3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum JamRole {
    #[serde(rename = "bass")]
    Bass,
    #[serde(rename = "drums")]
    Drums,
    #[serde(rename = "other")]
    Other,
    #[default]
    #[serde(rename = "bass+drums")]
    BassDrums,
    #[serde(rename = "bass+other")]
    BassOther,
    #[serde(rename = "drums+other")]
    DrumsOther,
    #[serde(rename = "bass+drums+other")]
    BassDrumsOther,
}

impl JamRole {
    pub const ALL: [Self; 7] = [
        Self::BassDrums,
        Self::Drums,
        Self::Bass,
        Self::Other,
        Self::BassOther,
        Self::DrumsOther,
        Self::BassDrumsOther,
    ];

    pub const fn api_id(self) -> &'static str {
        match self {
            Self::Bass => "bass",
            Self::Drums => "drums",
            Self::Other => "other",
            Self::BassDrums => "bass+drums",
            Self::BassOther => "bass+other",
            Self::DrumsOther => "drums+other",
            Self::BassDrumsOther => "bass+drums+other",
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::BassDrums => "Bass + Drums",
            Self::Drums => "Drums Only",
            Self::Bass => "Bass Only",
            Self::Other => "Keys & Pads",
            Self::BassOther => "Bass + Keys",
            Self::DrumsOther => "Drums + Keys",
            Self::BassDrumsOther => "Full Band",
        }
    }

    pub const fn short_desc(self) -> &'static str {
        match self {
            Self::BassDrums => "Rhythm section pocket",
            Self::Drums => "Live drummer",
            Self::Bass => "Harmonic bassline",
            Self::Other => "Chords, keys & textures",
            Self::BassOther => "Drumless duo",
            Self::DrumsOther => "Groove & harmony",
            Self::BassDrumsOther => "Complete trio backing",
        }
    }
}

/// Curated musical style preset for steering Magenta `RealTime` 3 live.
#[derive(Debug, Clone, Copy)]
pub struct JamStylePreset {
    pub id: &'static str,
    pub label: &'static str,
    pub prompt: &'static str,
    pub suggested_role: JamRole,
}

pub const JAM_STYLE_PRESETS: &[JamStylePreset] = &[
    JamStylePreset {
        id: "jazz-trio",
        label: "Warm Jazz Trio",
        prompt: "warm jazz trio, upright bass, brushed acoustic drums, subtle swing",
        suggested_role: JamRole::BassDrums,
    },
    JamStylePreset {
        id: "funk-pocket",
        label: "Funk Pocket",
        prompt: "tight funk groove, punchy bass, crisp pocket drums, clavinet",
        suggested_role: JamRole::BassDrums,
    },
    JamStylePreset {
        id: "smoky-blues",
        label: "Blues Shuffle",
        prompt: "smoky blues shuffle, Hammond B3 organ, walking bass, warm drums",
        suggested_role: JamRole::BassDrumsOther,
    },
    JamStylePreset {
        id: "lofi-chill",
        label: "Lo-Fi Chillhop",
        prompt: "relaxed lo-fi chillhop beat, dusty drums, warm Rhodes electric piano",
        suggested_role: JamRole::DrumsOther,
    },
    JamStylePreset {
        id: "classic-rock",
        label: "Classic Rock",
        prompt: "energetic classic rock rhythm section, punchy acoustic drums, warm bass",
        suggested_role: JamRole::BassDrums,
    },
    JamStylePreset {
        id: "ambient-postrock",
        label: "Ambient Post-Rock",
        prompt: "atmospheric post-rock synth pads, deep sub bass, cinematic reverb",
        suggested_role: JamRole::BassOther,
    },
    JamStylePreset {
        id: "bossa-nova",
        label: "Bossa Nova",
        prompt: "smooth bossa nova groove, soft upright bass, light rimshot percussion",
        suggested_role: JamRole::BassDrums,
    },
    JamStylePreset {
        id: "neo-soul",
        label: "Neo-Soul",
        prompt: "deep neo-soul pocket groove, warm electric keys, syncopated drums",
        suggested_role: JamRole::BassDrumsOther,
    },
];

/// Persistent AI Jam session preferences matching `DEFAULT_JAM_SETTINGS` in `src/jam/types.ts`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JamSessionSettings {
    pub prompt: String,
    pub role: JamRole,
    pub input_gain_db: i32,
    pub dry_monitor_level: f32,
    pub accompaniment_level: f32,
    pub temperature: f32,
    pub top_k: u32,
    pub cfg_musiccoca: f32,
    pub cfg_audio: f32,
    pub cfg_role: f32,
    pub input_channel_mode: String,
}

impl Default for JamSessionSettings {
    fn default() -> Self {
        Self {
            prompt: JAM_STYLE_PRESETS[0].prompt.to_string(),
            role: JamRole::BassDrums,
            input_gain_db: 6,
            dry_monitor_level: 0.0,
            accompaniment_level: 1.0,
            temperature: 1.0,
            top_k: 30,
            cfg_musiccoca: 1.4,
            cfg_audio: 0.6,
            cfg_role: 3.6,
            input_channel_mode: "auto".to_string(),
        }
    }
}

/// Runtime installation & execution status for the on-device Magenta `RealTime` 3 Jam engine.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "Mirrors JamEngineStatus IPC payload flags from src-tauri/src/jam/protocol.rs"
)]
pub struct JamEngineStatus {
    pub supported: bool,
    pub platform_note: Option<String>,
    pub chip_name: Option<String>,
    pub python_ready: bool,
    pub model_installed: bool,
    pub model_bytes: u64,
    pub running: bool,
    pub warming_up: bool,
    pub worker_warm: bool,
    pub is_setting_up: bool,
    pub error: Option<String>,
}

impl JamEngineStatus {
    /// Probes the local host platform & desktop data directory to detect Apple Silicon +
    /// pre-installed `jam-engine` runtime and `magenta_mrt3_base` model weights.
    #[must_use]
    pub fn detect_local(desktop_capable: bool) -> Self {
        let _ = desktop_capable;
        #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
        let (supported, chip_name, platform_note) = (
            desktop_capable,
            Some("Apple Silicon".to_string()),
            if desktop_capable {
                None
            } else {
                Some("AI Jam requires the Desktop app on Apple Silicon Macs.".to_string())
            },
        );
        #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
        let (supported, chip_name, platform_note) = (
            false,
            None,
            Some(
                "On-device Magenta RealTime 3 (MLX) currently requires an Apple Silicon Mac (M1/M2/M3/M4)."
                    .to_string(),
            ),
        );

        let (python_ready, model_installed, model_bytes) = probe_installed_jam_assets();

        Self {
            supported,
            platform_note,
            chip_name,
            python_ready,
            model_installed,
            model_bytes,
            running: false,
            warming_up: false,
            worker_warm: python_ready && model_installed,
            is_setting_up: false,
            error: None,
        }
    }

    #[must_use]
    pub const fn is_ready(&self) -> bool {
        self.supported && self.python_ready && self.model_installed
    }
}

fn probe_installed_jam_assets() -> (bool, bool, u64) {
    #[cfg(not(target_family = "wasm"))]
    {
        let app_dir = if let Some(home) = std::env::var_os("HOME") {
            #[cfg(target_os = "macos")]
            {
                std::path::PathBuf::from(home)
                    .join("Library/Application Support/tools.guitarist.studio")
            }
            #[cfg(not(target_os = "macos"))]
            {
                std::path::PathBuf::from(home).join(".local/share/tools.guitarist.studio")
            }
        } else if let Some(appdata) = std::env::var_os("APPDATA") {
            std::path::PathBuf::from(appdata).join("tools.guitarist.studio")
        } else {
            return (false, false, 0);
        };
        let py = app_dir.join("jam-venv/bin/python");
        let model_dir = app_dir.join("models_cache/magenta_mrt3_base");
        let py_ok = py.exists();
        let model_ok = model_dir.exists();
        let bytes = if model_ok { 3_400_000_000 } else { 0 };
        (py_ok, model_ok, bytes)
    }
    #[cfg(target_family = "wasm")]
    (false, false, 0)
}

/// Real-time audio & inference budget telemetry for the Jam Meter Strip.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JamMetrics {
    pub input_rms_db: f32,
    pub output_rms_db: f32,
    pub step_ms: f32,
    pub rtf: f32,
    pub frames_generated: u64,
    pub underruns: u32,
}

impl JamMetrics {
    /// Maps `-60 dBFS..0 dBFS` onto `0.0..1.0` matching `dbToPercent` in `JamMeterStrip.tsx`.
    #[must_use]
    pub fn db_to_fraction(db: f32) -> f32 {
        if !db.is_finite() {
            return 0.0;
        }
        ((db + 60.0) / 60.0).clamp(0.0, 1.0)
    }

    #[must_use]
    pub fn format_db(db: f32) -> String {
        if !db.is_finite() || db <= -90.0 {
            "-∞ dB".to_string()
        } else {
            format!("{db:.1} dB")
        }
    }
}
