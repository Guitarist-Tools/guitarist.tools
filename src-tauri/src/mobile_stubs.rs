//! Lightweight mobile-safe stubs for desktop-only Python sidecars, AI models, and TONE3000 OAuth.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::storage::DesktopStorage;

pub fn is_jam_model_id(id: &str) -> bool {
    matches!(
        id.trim().to_ascii_lowercase().as_str(),
        "magenta_mrt3_base"
            | "magenta_mrt3_q8_cb8"
            | "magenta_mrt3_q6"
            | "magenta_mrt3_mixed"
            | "magenta_mrt3_q4"
    )
}

/// Serialized status DTO matching `tracks::TracksEngineStatus` on desktop.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "IPC status DTO mirrors independent frontend capability flags"
)]
pub struct TracksEngineStatus {
    pub running: bool,
    pub api_url: Option<String>,
    pub python_ready: bool,
    pub beat_tracker_ready: bool,
    pub stt_ready: bool,
    pub ffmpeg_ready: bool,
    pub native_decoder_ready: bool,
    pub uv_ready: bool,
    pub python_path: Option<String>,
    pub engine_dir: Option<String>,
    pub storage_dir: String,
    pub models_cache_dir: String,
    pub is_setting_up: bool,
    pub error: Option<String>,
}

/// Mobile no-op handle matching `tracks::TracksEngineManager`.
pub struct TracksEngineManager;

#[expect(
    clippy::unused_self,
    reason = "Matches desktop TracksEngineManager method signatures on mobile"
)]
impl TracksEngineManager {
    pub const fn new() -> Self {
        Self
    }

    pub fn status(&self, _app: &AppHandle, storage: &DesktopStorage) -> TracksEngineStatus {
        TracksEngineStatus {
            running: false,
            api_url: None,
            python_ready: false,
            beat_tracker_ready: false,
            stt_ready: false,
            ffmpeg_ready: false,
            native_decoder_ready: true,
            uv_ready: false,
            python_path: None,
            engine_dir: None,
            storage_dir: storage.tracks_dir().to_string_lossy().to_string(),
            models_cache_dir: storage.models_cache_dir().to_string_lossy().to_string(),
            is_setting_up: false,
            error: Some(
                "Local Python AI stem separation requires the Desktop app (macOS/Windows/Linux)."
                    .to_string(),
            ),
        }
    }

    pub fn ensure_started(
        &self,
        _app: &AppHandle,
        _storage: &DesktopStorage,
    ) -> Result<TracksEngineStatus, String> {
        Err("Local Python AI stem separation is only available on Desktop.".to_string())
    }

    pub fn setup_engine(
        &self,
        _app: &AppHandle,
        _storage: &DesktopStorage,
    ) -> Result<TracksEngineStatus, String> {
        Err("Local Python AI stem separation setup is only available on Desktop.".to_string())
    }

    pub const fn stop(&self) {}
}

/// Serialized status DTO matching `models_manager::LocalModelStatus` on desktop.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelStatus {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub approx_size_mb: u64,
    pub recommended: bool,
    pub supported: bool,
    pub platform_note: Option<String>,
    pub installed: bool,
    pub installed_bytes: u64,
}

/// Serialized summary DTO matching `models_manager::StandaloneEnvironmentSummary` on desktop.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StandaloneEnvironmentSummary {
    pub ffmpeg_bundled: bool,
    pub models_cache_dir: String,
    pub total_installed_bytes: u64,
    pub models: Vec<LocalModelStatus>,
}

pub fn list_local_models(
    _app: &AppHandle,
    storage: &DesktopStorage,
) -> StandaloneEnvironmentSummary {
    StandaloneEnvironmentSummary {
        ffmpeg_bundled: false,
        models_cache_dir: storage.models_cache_dir().to_string_lossy().to_string(),
        total_installed_bytes: 0,
        models: Vec::new(),
    }
}

pub fn download_local_model(
    _app: &AppHandle,
    _storage: &DesktopStorage,
    _model_id: &str,
) -> Result<LocalModelStatus, String> {
    Err("Local AI separation model downloads are only available on Desktop.".to_string())
}

pub fn delete_local_model(
    _storage: &DesktopStorage,
    _model_id: &str,
) -> Result<LocalModelStatus, String> {
    Err("Local AI separation models are only available on Desktop.".to_string())
}

// ---------------------------------------------------------------------------
// AI Jam Engine Mobile Stubs (Desktop Apple Silicon only)
// ---------------------------------------------------------------------------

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
    pub recommended_model_id: Option<String>,
    pub python_ready: bool,
    pub model_installed: bool,
    pub model_bytes: u64,
    pub installed_models: Vec<String>,
    pub active_model_id: Option<String>,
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
    #[expect(dead_code, reason = "IPC payload field kept for desktop parity")]
    pub prompt: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JamParamPatch {
    #[expect(dead_code, reason = "IPC payload field kept for desktop parity")]
    pub prompt: Option<String>,
}

pub struct JamEngineManager;

#[expect(
    clippy::unused_self,
    reason = "Matches desktop JamEngineManager method signatures on mobile"
)]
impl JamEngineManager {
    pub const fn new() -> Self {
        Self
    }

    pub fn status(&self, _storage: &DesktopStorage) -> JamEngineStatus {
        JamEngineStatus {
            supported: false,
            platform_note: Some(
                "Real-time AI Jam (Magenta RealTime 3) runs locally on Apple Silicon Macs. Pair with your computer to sync practice sessions and extracted songs."
                    .to_string(),
            ),
            chip_name: None,
            realtime_recommended: false,
            realtime_recommended_q4: false,
            recommended_model_id: None,
            python_ready: false,
            model_installed: false,
            model_bytes: 0,
            installed_models: Vec::new(),
            active_model_id: None,
            running: false,
            warming_up: false,
            worker_warm: false,
            is_setting_up: false,
            error: None,
            active_role: None,
            active_prompt: None,
        }
    }

    pub fn setup_engine(
        &self,
        _app: &AppHandle,
        _storage: &DesktopStorage,
    ) -> Result<JamEngineStatus, String> {
        Err("Local AI Jam setup is only available on Desktop (Apple Silicon Mac).".to_string())
    }

    pub fn start_session(
        &self,
        _app: &AppHandle,
        _storage: &DesktopStorage,
        _config: JamStartConfig,
    ) -> Result<JamEngineStatus, String> {
        Err("Local AI Jam requires an Apple Silicon Mac.".to_string())
    }

    pub fn update_params(&self, _patch: JamParamPatch) {}

    pub const fn reset_context(&self) {}

    pub const fn stop(&self, _unload_model: bool) {}
}

// ---------------------------------------------------------------------------
// TONE3000 Desktop OAuth Mobile Stubs
// ---------------------------------------------------------------------------

pub struct Tone3000Manager;

#[expect(
    clippy::unused_self,
    reason = "Matches desktop Tone3000Manager method signatures on mobile"
)]
impl Tone3000Manager {
    pub const fn new() -> Self {
        Self
    }

    pub const fn cancel_sign_in(&self) {}
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct T3kConfig {
    pub publishable_key: String,
    pub redirect_uri: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct T3kStatusResponse {
    pub signed_in: bool,
    pub user: Option<serde_json::Value>,
    pub config: T3kConfig,
}

#[tauri::command]
pub async fn t3k_status(
    _mgr: State<'_, Arc<Tone3000Manager>>,
) -> Result<T3kStatusResponse, String> {
    Ok(T3kStatusResponse {
        signed_in: false,
        user: None,
        config: T3kConfig {
            publishable_key: String::new(),
            redirect_uri: String::new(),
        },
    })
}

#[tauri::command]
pub async fn t3k_update_config(
    _mgr: State<'_, Arc<Tone3000Manager>>,
    config: T3kConfig,
) -> Result<T3kConfig, String> {
    Ok(config)
}

#[tauri::command]
pub async fn t3k_sign_in(
    _mgr: State<'_, Arc<Tone3000Manager>>,
) -> Result<serde_json::Value, String> {
    Err("TONE3000 desktop OAuth is unavailable on mobile. Import .nam/.wav files directly or sync rigs from your computer.".to_string())
}

#[tauri::command]
pub const fn t3k_cancel_sign_in(_mgr: State<'_, Arc<Tone3000Manager>>) {}

#[tauri::command]
pub async fn t3k_sign_out(_mgr: State<'_, Arc<Tone3000Manager>>) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub async fn t3k_select_tone(
    _mgr: State<'_, Arc<Tone3000Manager>>,
    _format: String,
) -> Result<serde_json::Value, String> {
    Err("TONE3000 picker is unavailable on mobile.".to_string())
}

#[tauri::command]
pub async fn t3k_fetch_feed(
    _mgr: State<'_, Arc<Tone3000Manager>>,
    _query: serde_json::Value,
) -> Result<serde_json::Value, String> {
    Err("TONE3000 cloud browser is unavailable on mobile.".to_string())
}

#[tauri::command]
pub async fn t3k_fetch_models(
    _mgr: State<'_, Arc<Tone3000Manager>>,
    _tone_id: u64,
    _include_a2: bool,
) -> Result<Vec<serde_json::Value>, String> {
    Err("TONE3000 cloud browser is unavailable on mobile.".to_string())
}

#[tauri::command]
pub async fn t3k_toggle_favorite(
    _mgr: State<'_, Arc<Tone3000Manager>>,
    _tone_id: u64,
    _favorite: bool,
) -> Result<bool, String> {
    Err("TONE3000 favorites require the Desktop app.".to_string())
}

#[tauri::command]
pub async fn t3k_download_model(
    _mgr: State<'_, Arc<Tone3000Manager>>,
    _model_url: String,
) -> Result<serde_json::Value, String> {
    Err("TONE3000 downloads require the Desktop app.".to_string())
}
