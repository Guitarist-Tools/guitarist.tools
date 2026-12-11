//! Local Magenta `RealTime` 3 (MRT3) full-duplex AI Jam Engine for Desktop.

mod audio_bridge;
mod manager;
mod protocol;
mod setup;

use serde::{Deserialize, Serialize};

use crate::models_manager::{
    MAGENTA_MRT3_MIXED_MODEL_ID, MAGENTA_MRT3_MODEL_ID, MAGENTA_MRT3_Q4_MODEL_ID,
    MAGENTA_MRT3_Q6_MODEL_ID, MAGENTA_MRT3_Q8_CB8_MODEL_ID,
};

pub use manager::JamEngineManager;

pub const MRT3_SAMPLE_RATE: u32 = 48_000;
pub const MRT3_FRAME_SAMPLES: usize = 1920;
pub const MRT3_CHANNELS: usize = 2;
pub const MRT3_FRAME_FLOATS: usize = MRT3_FRAME_SAMPLES * MRT3_CHANNELS;

const APPLE_SILICON_REQUIREMENT: &str = "Real-time Magenta MRT3 requires an Apple Silicon Mac (M1 Pro+ for 8-bit Compact / 6-bit / Mixed / 4-bit; M2 Max / M3 Max / M4 Pro+ for 8-bit Studio 12-codebook).";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "IPC status DTO mirrors independent frontend capability flags"
)]
pub struct JamEngineStatus {
    pub supported: bool,
    pub platform_note: Option<String>,
    pub chip_name: Option<String>,
    pub realtime_recommended: bool,
    pub realtime_recommended_q4: bool,
    pub recommended_model_id: String,
    pub installed_models: Vec<String>,
    pub active_model_id: Option<String>,
    pub python_ready: bool,
    pub model_installed: bool,
    pub model_bytes: u64,
    pub running: bool,
    pub warming_up: bool,
    pub worker_warm: bool,
    pub is_setting_up: bool,
    pub error: Option<String>,
    pub active_role: Option<String>,
    pub active_prompt: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JamStartConfig {
    pub model_id: Option<String>,
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    pub channel_mode: String,
    pub input_gain_db: f32,
    pub dry_monitor_level: f32,
    pub accompaniment_level: f32,
    pub prompt: String,
    pub role: Option<String>,
    pub temperature: f32,
    pub top_k: u32,
    pub cfg_musiccoca: f32,
    pub cfg_audio: f32,
    pub cfg_role: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JamParamPatch {
    pub prompt: Option<String>,
    pub role: Option<String>,
    pub input_gain_db: Option<f32>,
    pub dry_monitor_level: Option<f32>,
    pub accompaniment_level: Option<f32>,
    pub temperature: Option<f32>,
    pub top_k: Option<u32>,
    pub cfg_musiccoca: Option<f32>,
    pub cfg_audio: Option<f32>,
    pub cfg_role: Option<f32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JamMetricsEvent {
    pub input_rms_db: f32,
    pub output_rms_db: f32,
    pub step_ms: f32,
    pub rtf: f32,
    pub frames_generated: u64,
    pub buffered_frames: usize,
    pub underruns: u64,
    pub stage: String,
    pub message: Option<String>,
}

pub const fn is_apple_silicon_macos() -> bool {
    cfg!(all(target_os = "macos", target_arch = "aarch64"))
}

pub fn platform_support_note() -> Option<String> {
    if is_apple_silicon_macos() {
        None
    } else {
        Some(APPLE_SILICON_REQUIREMENT.to_string())
    }
}

#[cfg(target_os = "macos")]
pub fn detect_chip_name() -> Option<String> {
    let output = std::process::Command::new("sysctl")
        .args(["-n", "machdep.cpu.brand_string"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() { None } else { Some(text) }
}

#[cfg(not(target_os = "macos"))]
pub const fn detect_chip_name() -> Option<String> {
    None
}

/// Returns true when the Apple Silicon GPU matches Magenta's `< 40 ms/frame` real-time tier
/// for 8-bit `mrt3_base` (Max/Ultra chips, or M4 Pro and newer).
pub fn is_realtime_recommended_chip(chip_name: Option<&str>) -> bool {
    let Some(raw) = chip_name else {
        return false;
    };
    let lower = raw.to_ascii_lowercase();
    if lower.contains("max") || lower.contains("ultra") {
        return true;
    }
    // M4 Pro and M5+ Pro/Max meet real-time streaming per Magenta's benchmark matrix.
    for generation in 4_u32..=9 {
        let pro_tag = format!("m{generation} pro");
        if lower.contains(&pro_tag) {
            return true;
        }
    }
    false
}

/// Returns true when the Apple Silicon GPU sustains `< 40 ms/frame` real-time streaming
/// with GPTQ 4-bit `mrt3_base_q4_g64` (any Apple Silicon Pro, Max, or Ultra chip).
pub fn is_realtime_recommended_q4_chip(chip_name: Option<&str>) -> bool {
    if is_realtime_recommended_chip(chip_name) {
        return true;
    }
    let Some(raw) = chip_name else {
        return false;
    };
    raw.to_ascii_lowercase().contains("pro")
}

/// Picks the best default MRT3 model variant for the detected Apple Silicon chip:
/// - Max / Ultra / M4 Pro+: full 12-codebook 8-bit Studio (`magenta_mrt3_base`)
/// - M1/M2/M3 Pro: true 8-bit 8-codebook Compact (`magenta_mrt3_q8_cb8`, <40 ms on M1 Pro)
/// - Base non-Pro Apple Silicon / unknown: 4-bit Fast GPTQ (`magenta_mrt3_q4`)
pub fn recommended_jam_model_id(chip_name: Option<&str>) -> &'static str {
    if is_realtime_recommended_chip(chip_name) {
        MAGENTA_MRT3_MODEL_ID
    } else if is_realtime_recommended_q4_chip(chip_name) {
        MAGENTA_MRT3_Q8_CB8_MODEL_ID
    } else {
        MAGENTA_MRT3_Q4_MODEL_ID
    }
}

/// Resolves an optional user-selected model ID to a strict `(catalog_model_id, mlxfn_name)` pair.
pub fn resolve_jam_model(
    model_id: Option<&str>,
    chip_name: Option<&str>,
) -> Result<(&'static str, &'static str), String> {
    let selected = model_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| recommended_jam_model_id(chip_name));
    match selected.to_ascii_lowercase().as_str() {
        MAGENTA_MRT3_Q8_CB8_MODEL_ID | "mrt3_q8_cb8" => {
            Ok((MAGENTA_MRT3_Q8_CB8_MODEL_ID, "mrt3_q8_cb8"))
        }
        MAGENTA_MRT3_Q6_MODEL_ID | "mrt3_q6_g64" => Ok((MAGENTA_MRT3_Q6_MODEL_ID, "mrt3_q6_g64")),
        MAGENTA_MRT3_MIXED_MODEL_ID | "mrt3_mixed_d8_b5" => {
            Ok((MAGENTA_MRT3_MIXED_MODEL_ID, "mrt3_mixed_d8_b5"))
        }
        MAGENTA_MRT3_Q4_MODEL_ID | "mrt3_base_q4_g64" => {
            Ok((MAGENTA_MRT3_Q4_MODEL_ID, "mrt3_base_q4_g64"))
        }
        MAGENTA_MRT3_MODEL_ID | "mrt3_base" => Ok((MAGENTA_MRT3_MODEL_ID, "mrt3_base")),
        other => Err(format!("Unsupported AI Jam model variant: '{other}'.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_apple_silicon_chips_against_mrt3_realtime_tier() {
        assert!(!is_realtime_recommended_chip(Some("Apple M1 Pro")));
        assert!(!is_realtime_recommended_chip(Some("Apple M2 Pro")));
        assert!(!is_realtime_recommended_chip(Some("Apple M3")));
        assert!(!is_realtime_recommended_chip(Some("Apple M4")));
        assert!(is_realtime_recommended_chip(Some("Apple M2 Max")));
        assert!(is_realtime_recommended_chip(Some("Apple M3 Max")));
        assert!(is_realtime_recommended_chip(Some("Apple M4 Pro")));
        assert!(is_realtime_recommended_chip(Some("Apple M5 Max")));
        assert!(!is_realtime_recommended_chip(None));

        assert!(is_realtime_recommended_q4_chip(Some("Apple M1 Pro")));
        assert!(is_realtime_recommended_q4_chip(Some("Apple M2 Pro")));
        assert!(is_realtime_recommended_q4_chip(Some("Apple M3 Max")));
        assert!(!is_realtime_recommended_q4_chip(Some("Apple M1")));
        assert_eq!(
            recommended_jam_model_id(Some("Apple M1 Pro")),
            MAGENTA_MRT3_Q8_CB8_MODEL_ID
        );
        assert_eq!(
            recommended_jam_model_id(Some("Apple M1")),
            MAGENTA_MRT3_Q4_MODEL_ID
        );
        assert_eq!(
            recommended_jam_model_id(Some("Apple M3 Max")),
            MAGENTA_MRT3_MODEL_ID
        );
        assert_eq!(
            resolve_jam_model(Some("magenta_mrt3_q8_cb8"), Some("Apple M3 Max")),
            Ok((MAGENTA_MRT3_Q8_CB8_MODEL_ID, "mrt3_q8_cb8"))
        );
        assert_eq!(
            resolve_jam_model(Some("magenta_mrt3_q6"), Some("Apple M1 Pro")),
            Ok((MAGENTA_MRT3_Q6_MODEL_ID, "mrt3_q6_g64"))
        );
        assert_eq!(
            resolve_jam_model(Some("magenta_mrt3_mixed"), Some("Apple M1 Pro")),
            Ok((MAGENTA_MRT3_MIXED_MODEL_ID, "mrt3_mixed_d8_b5"))
        );
        assert_eq!(
            resolve_jam_model(Some("magenta_mrt3_q4"), Some("Apple M3 Max")),
            Ok((MAGENTA_MRT3_Q4_MODEL_ID, "mrt3_base_q4_g64"))
        );
        assert!(resolve_jam_model(Some("../evil"), None).is_err());
    }
}
