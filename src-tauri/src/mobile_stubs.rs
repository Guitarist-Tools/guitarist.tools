//! Lightweight mobile-safe stubs for desktop-only Python sidecar and local AI model managers.

use serde::Serialize;
use tauri::AppHandle;

use crate::storage::DesktopStorage;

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
