//! Local Magenta `RealTime` 3 (MRT3) full-duplex AI Jam Engine for Desktop.

mod audio_bridge;
mod manager;
mod protocol;
mod setup;

use serde::{Deserialize, Serialize};

pub use manager::JamEngineManager;

pub const MRT3_SAMPLE_RATE: u32 = 48_000;
pub const MRT3_FRAME_SAMPLES: usize = 1920;
pub const MRT3_CHANNELS: usize = 2;
pub const MRT3_FRAME_FLOATS: usize = MRT3_FRAME_SAMPLES * MRT3_CHANNELS;

const APPLE_SILICON_REQUIREMENT: &str = "Real-time Magenta MRT3 requires an Apple Silicon Mac (M2 Max / M3 Max / M4 Pro or newer recommended).";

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

pub fn detect_chip_name() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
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
    {
        None
    }
}
