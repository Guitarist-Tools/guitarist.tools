mod audio;
mod audio_decode;
mod dropped_files;
#[cfg(any(
    test,
    all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    )
))]
mod host_env;
mod ios_share;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod jam;
#[cfg(any(test, target_os = "linux"))]
mod linux_media;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod mcp;
mod mobile_oauth;
mod mobile_recordings;
mod mobile_recordings_dsp;
#[cfg(any(target_os = "ios", target_os = "android"))]
mod mobile_stubs;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod models_manager;
mod portable;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod python_env;
mod recording;
mod recording_audio;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod runtime_pack;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod sidecars;
mod stem_io;
mod storage;
mod sync;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod tab_ai;
mod temp_file;
mod tone3000;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod tracks;
mod ui_scale;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod updater;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod uv_bootstrap;
mod webview_debug;

#[cfg(any(target_os = "ios", target_os = "android"))]
use mobile_stubs as jam;
#[cfg(any(target_os = "ios", target_os = "android"))]
use mobile_stubs as models_manager;
#[cfg(any(target_os = "ios", target_os = "android"))]
use mobile_stubs as tracks;

use std::path::PathBuf;
use std::sync::Arc;

use audio::diagnostics::RhythmDiagnosticSummary;
use audio::engine::{
    AudioDeviceList, CoreAudioEngine, EngineParamPatch, EngineStartConfig, EngineStatusSnapshot,
};
use audio::loopback::LoopbackTestResult;
use audio::rig::commands as live_rig;
use audio::rig::engine::LiveRigEngine;
use dropped_files::DroppedFilesAllowlist;
use jam::{JamEngineManager, JamEngineStatus, JamParamPatch, JamStartConfig};
use mobile_recordings::MobileRecordingsManager;
use models_manager::{LocalModelStatus, StandaloneEnvironmentSummary};
use recording::{RecordingSaveResult, RecordingSessionStart, VideoRecordingManager};
use recording_audio::{PlayAlongAudioCapture, PlayAlongCaptureInfo};
use storage::{DesktopStorage, DesktopStorageInfo};
use sync::discovery::DiscoveredLanPeer;
use sync::rig_assets::{RemoteRigSummary, RigAssetEntry, RigAssetPayload};
use sync::server::RemoteSongSummary;
use sync::{DeviceSyncManager, DeviceSyncStatus, TwoWaySyncResult};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tracks::{TracksEngineManager, TracksEngineStatus};

/// Non-blocking native audio device enumeration (off main UI thread to prevent tab-switch freezes).
#[tauri::command]
async fn list_audio_devices(
    _engine: State<'_, Arc<CoreAudioEngine>>,
) -> Result<AudioDeviceList, String> {
    tauri::async_runtime::spawn_blocking(CoreAudioEngine::list_devices)
        .await
        .map_err(|e| format!("Audio device scan failed: {e}"))
}

/// Non-blocking native dual-stream audio startup (runs on background worker pool).
#[tauri::command]
async fn start_audio_engine(
    app: AppHandle,
    engine: State<'_, Arc<CoreAudioEngine>>,
    config: EngineStartConfig,
) -> Result<EngineStatusSnapshot, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.start(app, config))
        .await
        .map_err(|e| format!("Audio engine startup failed: {e}"))?
}

/// Non-blocking stream teardown when navigating away from Exercises.
#[tauri::command]
async fn stop_audio_engine(engine: State<'_, Arc<CoreAudioEngine>>) -> Result<(), String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.stop())
        .await
        .map_err(|e| format!("Audio engine stop failed: {e}"))
}

#[tauri::command]
fn set_metronome_running(engine: State<'_, Arc<CoreAudioEngine>>, playing: bool) {
    engine.set_metronome_playing(playing);
}

#[tauri::command]
fn update_audio_params(engine: State<'_, Arc<CoreAudioEngine>>, patch: EngineParamPatch) {
    engine.update_params(patch);
}

#[tauri::command]
fn configure_audio_tuner(
    engine: State<'_, Arc<CoreAudioEngine>>,
    active: bool,
    targets: Vec<tuner_dsp::StringTarget>,
    a4_hz: f64,
    mode: tuner_dsp::TunerMode,
) {
    engine.configure_poly_tuner(active, targets, a4_hz, mode);
}

#[tauri::command]
fn get_audio_status(engine: State<'_, Arc<CoreAudioEngine>>) -> EngineStatusSnapshot {
    engine.status()
}

#[tauri::command]
async fn run_loopback_test(
    engine: State<'_, Arc<CoreAudioEngine>>,
) -> Result<LoopbackTestResult, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || engine.run_loopback_test())
        .await
        .map_err(|e| format!("Loopback test failed: {e}"))?
}

#[tauri::command]
async fn start_rhythm_diagnostics(
    engine: State<'_, Arc<CoreAudioEngine>>,
    pattern_id: String,
    duration_secs: Option<f64>,
) -> Result<(), String> {
    let engine = Arc::clone(engine.inner());
    let secs = duration_secs.unwrap_or(10.0);
    tauri::async_runtime::spawn_blocking(move || engine.start_diagnostics(pattern_id, secs))
        .await
        .map_err(|e| format!("Failed to start rhythm diagnostics: {e}"))?
}

#[tauri::command]
async fn stop_rhythm_diagnostics(
    engine: State<'_, Arc<CoreAudioEngine>>,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<RhythmDiagnosticSummary, String> {
    let engine = Arc::clone(engine.inner());
    let out_dir = storage.data_dir().join("rhythm-debug");
    tauri::async_runtime::spawn_blocking(move || engine.stop_diagnostics(&out_dir))
        .await
        .map_err(|e| format!("Failed to save rhythm diagnostics: {e}"))?
}

// ---------------------------------------------------------------------------
// Portable Desktop Filesystem Storage Commands
// ---------------------------------------------------------------------------

#[tauri::command]
async fn get_desktop_storage_info(
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<DesktopStorageInfo, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || storage.info())
        .await
        .map_err(|e| format!("Failed to inspect desktop storage: {e}"))
}

#[tauri::command]
async fn read_desktop_document(
    storage: State<'_, Arc<DesktopStorage>>,
    doc_key: String,
) -> Result<Option<String>, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || storage.read_document(&doc_key))
        .await
        .map_err(|e| format!("Failed to read desktop document: {e}"))?
}

#[tauri::command]
async fn write_desktop_document(
    storage: State<'_, Arc<DesktopStorage>>,
    doc_key: String,
    json_content: String,
) -> Result<(), String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || storage.write_document(&doc_key, &json_content))
        .await
        .map_err(|e| format!("Failed to write desktop document: {e}"))?
}

#[tauri::command]
async fn set_desktop_data_dir<R: tauri::Runtime>(
    app: AppHandle<R>,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
    jam_mgr: State<'_, Arc<JamEngineManager>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    new_dir: Option<String>,
    migrate_existing: bool,
) -> Result<DesktopStorageInfo, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    let jam_mgr = Arc::clone(jam_mgr.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        // Stop sidecars and LAN pairing server first so locks, sockets & model memory
        // are released cleanly before switching folders.
        tracks_mgr.stop();
        jam_mgr.stop(true);
        sync_mgr.stop_lan_server(&storage);
        let _ = app.emit(
            "sync:status-updated",
            &serde_json::json!({ "event": "stopped" }),
        );
        let info = storage.set_custom_data_dir(new_dir, migrate_existing)?;
        let _ = app.emit("storage:data-dir-changed", &info);
        Ok(info)
    })
    .await
    .map_err(|e| format!("Failed to update desktop data directory: {e}"))?
}

const ALLOWED_RELEASE_URL_PREFIX: &str =
    "https://github.com/Guitarist-Tools/guitarist.tools/releases";

fn validate_release_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    let Some(suffix) = trimmed.strip_prefix(ALLOWED_RELEASE_URL_PREFIX) else {
        return Err("Only official guitarist.tools GitHub release URLs can be opened.".to_string());
    };
    let is_valid_suffix = suffix.is_empty()
        || (suffix.starts_with('/')
            && !suffix.contains("..")
            && suffix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'-' | b'_')));
    if is_valid_suffix {
        Ok(trimmed)
    } else {
        Err("Only official guitarist.tools GitHub release URLs can be opened.".to_string())
    }
}

fn open_url_in_system_browser(url: &str) -> Result<(), String> {
    let safe_url = validate_release_url(url)?;

    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(safe_url).status();

    #[cfg(target_os = "windows")]
    let status = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // Use rundll32 FileProtocolHandler directly instead of `cmd /C start` so no shell metacharacters are parsed.
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", safe_url])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
    };

    #[cfg(all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    ))]
    {
        host_env::open_linux_target(std::ffi::OsStr::new(safe_url), false)
    }

    #[cfg(not(all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    )))]
    {
        #[cfg(any(target_os = "ios", target_os = "android"))]
        let status: std::io::Result<std::process::ExitStatus> = {
            let _ = safe_url;
            Err(std::io::Error::new(
                std::io::ErrorKind::Unsupported,
                "External browser launch is handled by the mobile OS webview",
            ))
        };

        match status {
            Ok(exit) if exit.success() => Ok(()),
            Ok(exit) => Err(format!("System browser exited with status {exit}")),
            Err(err) => Err(format!("Could not launch system browser: {err}")),
        }
    }
}

#[tauri::command]
#[cfg_attr(
    not(target_os = "ios"),
    expect(
        clippy::missing_const_for_fn,
        reason = "calls non-const iOS UIApplication idle-timer FFI on target_os = \"ios\""
    )
)]
fn set_screen_wake_lock(enabled: bool) -> Result<bool, String> {
    ios_share::set_screen_idle_timer_disabled(enabled)
}

#[tauri::command]
async fn open_release_url(url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_url_in_system_browser(&url))
        .await
        .map_err(|e| format!("Failed to open release page: {e}"))?
}

#[tauri::command]
async fn reveal_desktop_data_dir(
    storage: State<'_, Arc<DesktopStorage>>,
    subpath: Option<String>,
) -> Result<(), String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let base = storage.data_dir();
        let target: PathBuf = match subpath.as_deref() {
            None | Some("") => base,
            Some("tracks") => storage.tracks_dir(),
            Some("models") => storage.models_cache_dir(),
            Some(job_id)
                if job_id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') =>
            {
                let stems = storage.tracks_dir().join(job_id).join("stems");
                if stems.is_dir() {
                    stems
                } else {
                    storage.tracks_dir().join(job_id)
                }
            }
            Some(invalid) => {
                return Err(format!("Invalid storage subpath requested: '{invalid}'"));
            }
        };
        storage::reveal_path_in_os(&target)
    })
    .await
    .map_err(|e| format!("Failed to open folder: {e}"))?
}

#[tauri::command]
async fn save_exported_pdf(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    filename: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let base_dir = app
        .path()
        .download_dir()
        .unwrap_or_else(|_| storage.data_dir().join("exports"));
    tauri::async_runtime::spawn_blocking(move || save_pdf_to_dir(&base_dir, &filename, &bytes))
        .await
        .map_err(|e| format!("Failed to export PDF: {e}"))?
}

fn save_pdf_to_dir(dir: &std::path::Path, raw_name: &str, bytes: &[u8]) -> Result<String, String> {
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("Could not prepare export directory {}: {e}", dir.display()))?;
    let clean_name = sanitize_pdf_filename(raw_name);
    let target = resolve_unique_pdf_path(dir, &clean_name);
    std::fs::write(&target, bytes)
        .map_err(|e| format!("Failed to write PDF {}: {e}", target.display()))?;
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    let _ = storage::reveal_path_in_os(&target);
    Ok(target.to_string_lossy().to_string())
}

fn sanitize_pdf_filename(raw_name: &str) -> String {
    let base = std::path::Path::new(raw_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("guitar-tab.pdf");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ' ' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        return "guitar-tab.pdf".to_string();
    }
    if trimmed.to_ascii_lowercase().ends_with(".pdf") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.pdf")
    }
}

fn resolve_unique_pdf_path(dir: &std::path::Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let stem = candidate
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("guitar-tab");
    for idx in 2..=999 {
        let next = dir.join(format!("{stem} ({idx}).pdf"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-{}.pdf", std::process::id()))
}

// ---------------------------------------------------------------------------
// Play-Along Video Recording Commands (Auto-Save to OS Movies Directory)
// ---------------------------------------------------------------------------

fn resolve_movies_dir(app: &AppHandle, storage: &DesktopStorage) -> PathBuf {
    app.path()
        .video_dir()
        .unwrap_or_else(|_| storage.data_dir().join("recordings"))
}

fn resolve_music_dir(app: &AppHandle, storage: &DesktopStorage) -> PathBuf {
    app.path()
        .audio_dir()
        .unwrap_or_else(|_| storage.data_dir().join("recordings"))
}

#[tauri::command]
async fn get_movies_directory(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<String, String> {
    let dir = resolve_movies_dir(&app, storage.inner());
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
async fn get_music_directory(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<String, String> {
    let dir = resolve_music_dir(&app, storage.inner());
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
async fn begin_video_recording(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    recorder: State<'_, Arc<VideoRecordingManager>>,
    filename: String,
    media_kind: Option<String>,
) -> Result<RecordingSessionStart, String> {
    let target_dir = if media_kind.as_deref() == Some("audio") {
        resolve_music_dir(&app, storage.inner())
    } else {
        resolve_movies_dir(&app, storage.inner())
    };
    let recorder = Arc::clone(recorder.inner());
    tauri::async_runtime::spawn_blocking(move || recorder.begin_session(&target_dir, &filename))
        .await
        .map_err(|e| format!("Failed to start recording file: {e}"))?
}

#[tauri::command]
async fn append_video_recording_chunk(
    request: tauri::ipc::Request<'_>,
    recorder: State<'_, Arc<VideoRecordingManager>>,
) -> Result<u64, String> {
    let session_id = request
        .headers()
        .get("x-recording-session-id")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .ok_or_else(|| "Missing x-recording-session-id header.".to_string())?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => raw.clone(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Expected raw binary video chunk body.".to_string());
        }
    };
    let recorder = Arc::clone(recorder.inner());
    tauri::async_runtime::spawn_blocking(move || recorder.append_chunk(&session_id, &bytes))
        .await
        .map_err(|e| format!("Failed to write recording chunk: {e}"))?
}

#[tauri::command]
async fn finish_video_recording(
    recorder: State<'_, Arc<VideoRecordingManager>>,
    session_id: String,
) -> Result<RecordingSaveResult, String> {
    let recorder = Arc::clone(recorder.inner());
    tauri::async_runtime::spawn_blocking(move || recorder.finish_session(&session_id))
        .await
        .map_err(|e| format!("Failed to finish video recording: {e}"))?
}

#[tauri::command]
async fn cancel_video_recording(
    recorder: State<'_, Arc<VideoRecordingManager>>,
    session_id: String,
) -> Result<(), String> {
    let recorder = Arc::clone(recorder.inner());
    tauri::async_runtime::spawn_blocking(move || recorder.cancel_session(&session_id))
        .await
        .map_err(|e| format!("Failed to cancel video recording: {e}"))
}

#[tauri::command]
async fn reveal_saved_video(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    path: String,
) -> Result<(), String> {
    let movies_dir = resolve_movies_dir(&app, storage.inner());
    let music_dir = resolve_music_dir(&app, storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let target = PathBuf::from(&path);
        if !recording::is_path_inside_dir(&target, &movies_dir)
            && !recording::is_path_inside_dir(&target, &music_dir)
        {
            return Err(
                "Refusing to reveal path outside the Movies or Music directory.".to_string(),
            );
        }
        storage::reveal_path_in_os(&target)
    })
    .await
    .map_err(|e| format!("Failed to reveal saved recording: {e}"))?
}

#[tauri::command]
async fn start_play_along_audio_capture(
    capture: State<'_, Arc<PlayAlongAudioCapture>>,
    live_rig: State<'_, Arc<LiveRigEngine>>,
    device_name: Option<String>,
    channel_mode: String,
    on_packet: tauri::ipc::Channel<tauri::ipc::InvokeResponseBody>,
) -> Result<PlayAlongCaptureInfo, String> {
    let capture = Arc::clone(capture.inner());
    let live_rig = Arc::clone(live_rig.inner());
    tauri::async_runtime::spawn_blocking(move || {
        capture.start(device_name, &channel_mode, live_rig, on_packet)
    })
    .await
    .map_err(|e| format!("Failed to start native audio capture: {e}"))?
}

#[tauri::command]
async fn stop_play_along_audio_capture(
    capture: State<'_, Arc<PlayAlongAudioCapture>>,
) -> Result<(), String> {
    let capture = Arc::clone(capture.inner());
    tauri::async_runtime::spawn_blocking(move || capture.stop())
        .await
        .map_err(|e| format!("Failed to stop native audio capture: {e}"))
}

#[tauri::command]
fn set_play_along_audio_channel_mode(
    capture: State<'_, Arc<PlayAlongAudioCapture>>,
    channel_mode: String,
) {
    capture.set_channel_mode(&channel_mode);
}

#[tauri::command]
fn set_play_along_audio_streaming(capture: State<'_, Arc<PlayAlongAudioCapture>>, enabled: bool) {
    capture.set_streaming(enabled);
}

// ---------------------------------------------------------------------------
// Local AI Track Extraction Sidecar Commands
// ---------------------------------------------------------------------------

#[tauri::command]
async fn get_tracks_engine_status(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
) -> Result<TracksEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.status(&app, &storage))
        .await
        .map_err(|e| format!("Failed to query Track Extraction engine: {e}"))
}

#[tauri::command]
async fn start_tracks_engine(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
) -> Result<TracksEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.ensure_started(&app, &storage))
        .await
        .map_err(|e| format!("Failed to start Track Extraction engine: {e}"))?
}

#[tauri::command]
async fn setup_tracks_engine(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
) -> Result<TracksEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.setup_engine(&app, &storage))
        .await
        .map_err(|e| format!("Failed to set up Track Extraction engine: {e}"))?
}

#[tauri::command]
async fn stop_tracks_engine(tracks_mgr: State<'_, Arc<TracksEngineManager>>) -> Result<(), String> {
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || tracks_mgr.stop())
        .await
        .map_err(|e| format!("Failed to stop Track Extraction engine: {e}"))
}

/// Decodes MP3/M4A/MP4/AAC/FLAC/OGG/WAV audio natively in Rust (`symphonia`) to 16-bit PCM WAV,
/// removing any requirement for external `ffmpeg` binaries during song import.
#[tauri::command]
async fn decode_audio_to_wav(
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response, String> {
    let ext_hint = request
        .headers()
        .get("x-audio-ext")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let raw_bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(raw) => raw.clone(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Expected raw binary audio payload.".to_string());
        }
    };
    let wav_bytes = tauri::async_runtime::spawn_blocking(move || {
        audio_decode::decode_audio_bytes_to_wav(raw_bytes, ext_hint.as_deref())
    })
    .await
    .map_err(|e| format!("Native audio decode task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(wav_bytes))
}

/// Reads a file that was genuinely dropped onto the application window via Tauri's native OS
/// drag-and-drop event (bypassing WebKitGTK's HTML5 `dataTransfer.files` restrictions on Linux).
#[tauri::command]
async fn read_dropped_file(
    path: String,
    allowlist: State<'_, Arc<DroppedFilesAllowlist>>,
) -> Result<tauri::ipc::Response, String> {
    let allowlist = Arc::clone(allowlist.inner());
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        dropped_files::read_dropped_file_bytes(&allowlist, &path)
    })
    .await
    .map_err(|e| format!("Dropped file read task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Reads a separated audio stem directly from local `DesktopStorage` as raw binary IPC
/// so Desktop and Mobile `WebViews` bypass chunked localhost HTTP transfers.
#[tauri::command]
async fn read_local_track_stem(
    job_id: String,
    stem_id: String,
    filename: Option<String>,
    expected_size_bytes: Option<u64>,
    decode_compressed: Option<bool>,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<tauri::ipc::Response, String> {
    let storage = Arc::clone(storage.inner());
    let decode = decode_compressed.unwrap_or(false);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        stem_io::read_local_stem_bytes(
            &storage,
            &job_id,
            &stem_id,
            filename.as_deref(),
            expected_size_bytes,
            decode,
        )
    })
    .await
    .map_err(|e| format!("Local stem read task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

// ---------------------------------------------------------------------------
// Standalone Local Separation & Beat Models
// ---------------------------------------------------------------------------

#[tauri::command]
async fn list_local_models(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<StandaloneEnvironmentSummary, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || models_manager::list_local_models(&app, &storage))
        .await
        .map_err(|e| format!("Failed to list local models: {e}"))
}

#[tauri::command]
async fn download_local_model(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    model_id: String,
) -> Result<LocalModelStatus, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        models_manager::download_local_model(&app, &storage, &model_id)
    })
    .await
    .map_err(|e| format!("Failed to download local model: {e}"))?
}

#[tauri::command]
async fn delete_local_model(
    storage: State<'_, Arc<DesktopStorage>>,
    jam_mgr: State<'_, Arc<JamEngineManager>>,
    model_id: String,
) -> Result<LocalModelStatus, String> {
    let storage = Arc::clone(storage.inner());
    let jam_mgr = Arc::clone(jam_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        if models_manager::is_jam_model_id(&model_id) {
            jam_mgr.stop(true);
        }
        models_manager::delete_local_model(&storage, &model_id)
    })
    .await
    .map_err(|e| format!("Failed to delete local model: {e}"))?
}

// ---------------------------------------------------------------------------
// Live AI Jam Mode (Google Magenta RealTime 3)
// ---------------------------------------------------------------------------

#[tauri::command]
async fn get_jam_engine_status(
    storage: State<'_, Arc<DesktopStorage>>,
    jam_mgr: State<'_, Arc<JamEngineManager>>,
) -> Result<JamEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let jam_mgr = Arc::clone(jam_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || jam_mgr.status(&storage))
        .await
        .map_err(|e| format!("Failed to inspect AI Jam engine status: {e}"))
}

#[tauri::command]
async fn setup_jam_engine(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    jam_mgr: State<'_, Arc<JamEngineManager>>,
) -> Result<JamEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let jam_mgr = Arc::clone(jam_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || jam_mgr.setup_engine(&app, &storage))
        .await
        .map_err(|e| format!("Failed to set up AI Jam engine: {e}"))?
}

#[tauri::command]
async fn start_jam_session(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    jam_mgr: State<'_, Arc<JamEngineManager>>,
    config: JamStartConfig,
) -> Result<JamEngineStatus, String> {
    let storage = Arc::clone(storage.inner());
    let jam_mgr = Arc::clone(jam_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || jam_mgr.start_session(&app, &storage, config))
        .await
        .map_err(|e| format!("Failed to start AI Jam session: {e}"))?
}

#[tauri::command]
fn update_jam_params(jam_mgr: State<'_, Arc<JamEngineManager>>, patch: JamParamPatch) {
    jam_mgr.update_params(patch);
}

#[tauri::command]
fn reset_jam_context(jam_mgr: State<'_, Arc<JamEngineManager>>) {
    jam_mgr.reset_context();
}

#[tauri::command]
async fn stop_jam_session(
    jam_mgr: State<'_, Arc<JamEngineManager>>,
    unload_model: Option<bool>,
) -> Result<(), String> {
    let jam_mgr = Arc::clone(jam_mgr.inner());
    let unload = unload_model.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || jam_mgr.stop(unload))
        .await
        .map_err(|e| format!("Failed to stop AI Jam session: {e}"))
}

// ---------------------------------------------------------------------------
// Two-Way LAN Device Pairing & Sync (Desktop <-> iPhone / Android)
// ---------------------------------------------------------------------------

#[tauri::command]
async fn get_device_sync_status(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || sync_mgr.status(&storage))
        .await
        .map_err(|e| format!("Failed reading device sync status: {e}"))
}

#[tauri::command]
async fn start_device_pairing_server(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let tracks_mgr = Arc::clone(tracks_mgr.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.start_pairing_server(&app, &storage, &tracks_mgr)
    })
    .await
    .map_err(|e| format!("Failed starting pairing server: {e}"))?
}

#[tauri::command]
async fn stop_device_pairing_server(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || sync_mgr.stop_pairing_server(&app, &storage))
        .await
        .map_err(|e| format!("Failed stopping pairing server: {e}"))
}

#[tauri::command]
async fn set_auto_sync_recordings(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    enabled: bool,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.set_auto_sync_recordings(&storage, enabled)
    })
    .await
    .map_err(|e| format!("Failed updating auto-sync setting: {e}"))?
}

#[tauri::command]
async fn set_sync_instrument_preferences(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    enabled: bool,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.set_sync_instrument_preferences(&storage, enabled)
    })
    .await
    .map_err(|e| format!("Failed updating instrument sync: {e}"))?
}

#[tauri::command]
async fn pair_with_desktop(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    host_port: String,
    pin: String,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.pair_with_desktop(&storage, &host_port, &pin)
    })
    .await
    .map_err(|e| format!("Device pairing failed: {e}"))?
}

#[tauri::command]
async fn discover_lan_peers(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
) -> Result<Vec<DiscoveredLanPeer>, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || sync_mgr.discover_lan_peers(&storage))
        .await
        .map_err(|e| format!("LAN peer discovery failed: {e}"))?
}

#[tauri::command]
async fn unpair_desktop(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    peer_id: Option<String>,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.unpair_desktop(&storage, peer_id.as_deref())
    })
    .await
    .map_err(|e| format!("Device unpair failed: {e}"))?
}

#[tauri::command]
async fn forget_paired_clients(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || sync_mgr.forget_paired_clients(&app, &storage))
        .await
        .map_err(|e| format!("Failed forgetting paired devices: {e}"))?
}

#[tauri::command]
async fn sync_progress_two_way(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    peer_id: Option<String>,
) -> Result<TwoWaySyncResult, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.sync_progress_two_way(&app, &storage, peer_id.as_deref())
    })
    .await
    .map_err(|e| format!("Two-way sync failed: {e}"))?
}

#[tauri::command]
async fn list_remote_songs(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    peer_id: Option<String>,
) -> Result<Vec<RemoteSongSummary>, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.list_remote_songs(&storage, peer_id.as_deref())
    })
    .await
    .map_err(|e| format!("Failed listing remote songs: {e}"))?
}

#[tauri::command]
async fn download_remote_song(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    job_id: String,
    peer_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.download_remote_song(&app, &storage, &job_id, peer_id.as_deref())
    })
    .await
    .map_err(|e| format!("Song download failed: {e}"))?
}

#[tauri::command]
async fn delete_synced_song(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    job_id: String,
) -> Result<DeviceSyncStatus, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || sync_mgr.remove_synced_song(&storage, &job_id))
        .await
        .map_err(|e| format!("Delete synced song failed: {e}"))?
}

#[tauri::command]
async fn list_remote_rigs(
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    peer_id: Option<String>,
) -> Result<Vec<RemoteRigSummary>, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.list_remote_rigs(&storage, peer_id.as_deref())
    })
    .await
    .map_err(|e| format!("Failed listing remote rigs: {e}"))?
}

#[tauri::command]
async fn download_remote_rig(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    rig_id: String,
    peer_id: Option<String>,
) -> Result<RemoteRigSummary, String> {
    let storage = Arc::clone(storage.inner());
    let sync_mgr = Arc::clone(sync_mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync_mgr.download_remote_rig(&app, &storage, &rig_id, peer_id.as_deref())
    })
    .await
    .map_err(|e| format!("Rig download failed: {e}"))?
}

#[tauri::command]
async fn upsert_local_rig_asset(
    storage: State<'_, Arc<DesktopStorage>>,
    id: String,
    kind: String,
    name: String,
    data_base64: String,
    tone3000: Option<serde_json::Value>,
) -> Result<RigAssetEntry, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync::rig_assets::upsert_local_rig_asset(
            &storage,
            &id,
            &kind,
            &name,
            &data_base64,
            tone3000,
        )
    })
    .await
    .map_err(|e| format!("Failed storing rig asset: {e}"))?
}

#[tauri::command]
async fn delete_local_rig_asset(
    storage: State<'_, Arc<DesktopStorage>>,
    id: String,
    kind: String,
) -> Result<(), String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync::rig_assets::delete_local_rig_asset(&storage, &id, &kind)
    })
    .await
    .map_err(|e| format!("Failed deleting rig asset: {e}"))?
}

#[tauri::command]
async fn list_local_rig_assets(
    storage: State<'_, Arc<DesktopStorage>>,
) -> Result<Vec<RigAssetEntry>, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || sync::rig_assets::load_rig_asset_index(&storage))
        .await
        .map_err(|e| format!("Failed listing rig assets: {e}"))
}

#[tauri::command]
async fn read_local_rig_asset(
    storage: State<'_, Arc<DesktopStorage>>,
    id: String,
    kind: String,
) -> Result<Option<RigAssetPayload>, String> {
    let storage = Arc::clone(storage.inner());
    tauri::async_runtime::spawn_blocking(move || {
        sync::rig_assets::read_local_rig_asset(&storage, &id, &kind)
    })
    .await
    .map_err(|e| format!("Failed reading rig asset: {e}"))?
}

#[cfg(all(target_os = "linux", webkit_needs_dmabuf_workaround))]
fn configure_webkit_rendering() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        // WebKitGTK before 2.54 can spin the web process indefinitely with its
        // DMA-BUF renderer on some Mesa/GBM stacks (seen with the Ubuntu 22.04
        // AppImage on NixOS). The GLX fallback still uses the GPU.
        // SAFETY: Called once at the very start of `run()` before any background threads are spawned.
        unsafe {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }
}

#[cfg(not(all(target_os = "linux", webkit_needs_dmabuf_workaround)))]
const fn configure_webkit_rendering() {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[expect(
    clippy::too_many_lines,
    reason = "Tauri entry point wires plugins, managed state, and the full IPC command handler list"
)]
pub fn run() {
    configure_webkit_rendering();
    #[cfg(target_os = "linux")]
    host_env::configure_linux_appimage_gstreamer();

    let live_rig_engine = Arc::new(LiveRigEngine::new());
    let live_rig_engine_for_setup = Arc::clone(&live_rig_engine);
    let live_rig_engine_for_exit = Arc::clone(&live_rig_engine);
    let core_audio_engine = Arc::new(CoreAudioEngine::new(Arc::clone(&live_rig_engine)));
    let core_audio_engine_for_exit = Arc::clone(&core_audio_engine);
    let tracks_manager = Arc::new(TracksEngineManager::new());
    let tracks_manager_for_boot = Arc::clone(&tracks_manager);
    let tracks_manager_for_exit = Arc::clone(&tracks_manager);
    let jam_manager = Arc::new(JamEngineManager::new());
    let jam_manager_for_exit = Arc::clone(&jam_manager);
    let sync_manager = Arc::new(DeviceSyncManager::new());
    let sync_manager_for_boot = Arc::clone(&sync_manager);
    let sync_manager_for_exit = Arc::clone(&sync_manager);
    let recording_manager = Arc::new(VideoRecordingManager::new());
    let recording_manager_for_exit = Arc::clone(&recording_manager);
    let mobile_recordings_manager = Arc::new(MobileRecordingsManager::new());
    let mobile_recordings_for_exit = Arc::clone(&mobile_recordings_manager);
    let tone3000_manager = Arc::new(tone3000::Tone3000Manager::new());
    #[cfg(any(target_os = "ios", target_os = "android"))]
    let tone3000_manager_for_setup = Arc::clone(&tone3000_manager);
    let tone3000_manager_for_exit = Arc::clone(&tone3000_manager);
    let play_along_capture = Arc::new(PlayAlongAudioCapture::new());
    let play_along_capture_for_exit = Arc::clone(&play_along_capture);
    let dropped_files = Arc::new(DroppedFilesAllowlist::new());
    let dropped_files_for_window = Arc::clone(&dropped_files);
    let dropped_files_for_run = Arc::clone(&dropped_files);

    let mut context = tauri::generate_context!();
    let is_portable = portable::configure_context(&mut context);
    webview_debug::configure_context(&mut context);

    let builder = tauri::Builder::default();
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::new(updater::DesktopUpdaterState::default()))
        .manage(tab_ai::TabAi::default())
        .on_page_load(mcp::page_load);

    let app = match builder
        .on_window_event(move |window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                dropped_files_for_window.record_drop(paths);
            }
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            if matches!(event, tauri::WindowEvent::Destroyed) {
                mcp::window_destroyed(window);
            }
            #[cfg(any(target_os = "ios", target_os = "android"))]
            let _ = window;
        })
        .setup(move |app| {
            let _ = rig_core::mobile_audio::configure_playback_session();
            let route_app_handle = app.handle().clone();
            let route_live_rig = Arc::clone(&live_rig_engine_for_setup);
            if let Some(route_guard) =
                rig_core::mobile_audio::install_ios_route_change_observer(move |event| {
                    route_live_rig.sync_mobile_route(
                        event.active_input.as_deref(),
                        event.active_output.as_deref(),
                        event.is_usb_audio,
                        event.output_is_headphones,
                    );
                    let _ = route_app_handle
                        .emit(rig_core::mobile_audio::AUDIO_ROUTE_CHANGED_EVENT, &event);
                })
            {
                app.manage(route_guard);
            }
            let devices_app_handle = app.handle().clone();
            if let Some(device_observer_guard) =
                rig_core::audio_device_observer::install_audio_device_observer(move |catalog| {
                    let _ = devices_app_handle.emit(
                        rig_core::audio_device_observer::AUDIO_DEVICES_CHANGED_EVENT,
                        &catalog,
                    );
                })
            {
                app.manage(device_observer_guard);
            }
            let config_dir = app
                .path()
                .app_config_dir()
                .map_err(|e| format!("Unable to resolve OS config directory: {e}"))?;
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            {
                // Keep the revocable MCP token in a machine-local directory outside Roaming AppData
                // and Portable Mode's practice backup folder.
                let mcp_dir = app
                    .path()
                    .app_local_data_dir()
                    .unwrap_or_else(|_| config_dir.clone());
                mcp::setup(app, &mcp_dir);
            }
            let default_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Unable to resolve OS data directory: {e}"))?;
            #[cfg(target_os = "windows")]
            let local_sync_dir = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| config_dir.clone());
            let desktop_storage = DesktopStorage::new(config_dir, default_data_dir, is_portable)?;
            #[cfg(target_os = "windows")]
            let desktop_storage = desktop_storage.with_sync_config_dir(local_sync_dir)?;
            let storage = Arc::new(desktop_storage);
            app.manage(Arc::clone(&storage));

            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            ui_scale::apply_persisted_on_startup(app.handle(), &storage);

            // Pre-warm the local Songs sidecar and auto-resume LAN sync for previously paired phones on desktop.
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            {
                let boot_handle = app.handle().clone();
                let boot_storage = Arc::clone(&storage);
                let boot_tracks = Arc::clone(&tracks_manager_for_boot);
                let boot_sync = Arc::clone(&sync_manager_for_boot);
                std::thread::spawn(move || {
                    let _ =
                        boot_sync.auto_start_if_paired(&boot_handle, &boot_storage, &boot_tracks);
                    let _ = boot_tracks.ensure_started(&boot_handle, &boot_storage);
                });
            }
            #[cfg(any(target_os = "ios", target_os = "android"))]
            {
                tone3000_manager_for_setup
                    .configure_state_dir(storage.config_dir().join("tone3000"));
                let _ = &tracks_manager_for_boot;
                let _ = &sync_manager_for_boot;
            }
            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main")
                && let Err(error) = window.with_webview(linux_media::configure)
            {
                eprintln!("Unable to enable camera and microphone capture: {error}");
            }
            Ok(())
        })
        .manage(core_audio_engine)
        .manage(live_rig_engine)
        .manage(Arc::clone(&tone3000_manager))
        .manage(recording_manager)
        .manage(mobile_recordings_manager)
        .manage(play_along_capture)
        .manage(tracks_manager)
        .manage(jam_manager)
        .manage(sync_manager)
        .manage(dropped_files)
        .invoke_handler(tauri::generate_handler![
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            tab_ai::tab_ai_has_key,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            tab_ai::tab_ai_key_status,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            tab_ai::tab_ai_set_key,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            tab_ai::tab_ai_forget_key,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            tab_ai::tab_ai_stream,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            tab_ai::tab_ai_cancel,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            mcp::desktop_mcp_status,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            mcp::desktop_mcp_set_enabled,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            mcp::desktop_mcp_rotate_token,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            mcp::desktop_mcp_set_ready,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            mcp::desktop_mcp_complete_request,
            list_audio_devices,
            start_audio_engine,
            stop_audio_engine,
            set_metronome_running,
            update_audio_params,
            configure_audio_tuner,
            get_audio_status,
            live_rig::live_rig_start,
            live_rig::live_rig_stop,
            live_rig::live_rig_set_params,
            live_rig::live_rig_load_model,
            live_rig::live_rig_load_nam_slot,
            live_rig::live_rig_set_ir,
            live_rig::live_rig_set_pedals,
            live_rig::live_rig_set_input_channel,
            live_rig::live_rig_set_output_pair,
            live_rig::live_rig_set_output_open,
            live_rig::live_rig_set_dsp_block_meters,
            live_rig::live_rig_status,
            live_rig::live_rig_set_tuner_active,
            live_rig::live_rig_configure_tuner,
            live_rig::live_rig_set_tuner_mute,
            live_rig::live_rig_tuner_snapshot,
            live_rig::live_rig_list_drivers,
            live_rig::live_rig_get_os_input_gain,
            live_rig::live_rig_set_os_input_gain,
            live_rig::rig_list_user_presets,
            live_rig::rig_save_new_user_preset,
            live_rig::rig_overwrite_user_preset,
            live_rig::rig_delete_user_preset,
            run_loopback_test,
            start_rhythm_diagnostics,
            stop_rhythm_diagnostics,
            get_desktop_storage_info,
            read_desktop_document,
            write_desktop_document,
            set_desktop_data_dir,
            ui_scale::get_ui_scale_prefs,
            ui_scale::set_ui_scale_prefs,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            updater::get_desktop_update_capability,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            updater::check_desktop_update,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            updater::install_desktop_update,
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            updater::relaunch_desktop_app,
            open_release_url,
            set_screen_wake_lock,
            reveal_desktop_data_dir,
            save_exported_pdf,
            get_movies_directory,
            get_music_directory,
            begin_video_recording,
            append_video_recording_chunk,
            finish_video_recording,
            cancel_video_recording,
            reveal_saved_video,
            start_play_along_audio_capture,
            stop_play_along_audio_capture,
            set_play_along_audio_channel_mode,
            set_play_along_audio_streaming,
            get_tracks_engine_status,
            start_tracks_engine,
            setup_tracks_engine,
            stop_tracks_engine,
            decode_audio_to_wav,
            read_dropped_file,
            read_local_track_stem,
            list_local_models,
            download_local_model,
            delete_local_model,
            tone3000::t3k_status,
            tone3000::t3k_update_config,
            tone3000::t3k_sign_in,
            tone3000::t3k_cancel_sign_in,
            tone3000::t3k_sign_out,
            tone3000::t3k_select_tone,
            tone3000::t3k_fetch_feed,
            tone3000::t3k_fetch_models,
            tone3000::t3k_toggle_favorite,
            tone3000::t3k_download_model,
            get_jam_engine_status,
            setup_jam_engine,
            start_jam_session,
            update_jam_params,
            reset_jam_context,
            stop_jam_session,
            get_device_sync_status,
            set_auto_sync_recordings,
            set_sync_instrument_preferences,
            start_device_pairing_server,
            stop_device_pairing_server,
            pair_with_desktop,
            discover_lan_peers,
            unpair_desktop,
            forget_paired_clients,
            sync_progress_two_way,
            list_remote_songs,
            download_remote_song,
            delete_synced_song,
            list_remote_rigs,
            download_remote_rig,
            upsert_local_rig_asset,
            delete_local_rig_asset,
            list_local_rig_assets,
            read_local_rig_asset,
            mobile_recordings::mobile_rec_start,
            mobile_recordings::mobile_rec_stop,
            mobile_recordings::mobile_rec_discard,
            mobile_recordings::mobile_rec_status,
            mobile_recordings::mobile_rec_list,
            mobile_recordings::mobile_rec_update,
            mobile_recordings::mobile_rec_trim,
            mobile_recordings::mobile_rec_delete,
            mobile_recordings::mobile_rec_export,
            mobile_recordings::mobile_rec_share,
            mobile_recordings::mobile_rec_sync_take,
            mobile_recordings::mobile_rec_sync_all,
            mobile_recordings::desktop_reveal_recording,
        ])
        .build(context)
    {
        Ok(app) => app,
        Err(err) => {
            eprintln!("error while building Guitarist Tools desktop application: {err}");
            return;
        }
    };

    let exit_handles = ExitHandles {
        core_audio_engine: core_audio_engine_for_exit,
        live_rig_engine: live_rig_engine_for_exit,
        play_along_capture: play_along_capture_for_exit,
        recording_manager: recording_manager_for_exit,
        mobile_recordings: mobile_recordings_for_exit,
        tracks_manager: tracks_manager_for_exit,
        jam_manager: jam_manager_for_exit,
        sync_manager: sync_manager_for_exit,
        tone3000_manager: tone3000_manager_for_exit,
    };

    app.run(move |app_handle, event| {
        #[cfg(any(target_os = "ios", target_os = "android"))]
        let _ = app_handle;
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        if matches!(event, RunEvent::Exit) {
            mcp::shutdown(app_handle);
        }
        handle_run_event(event, &dropped_files_for_run, &exit_handles);
    });
}

struct ExitHandles {
    core_audio_engine: Arc<CoreAudioEngine>,
    live_rig_engine: Arc<LiveRigEngine>,
    play_along_capture: Arc<PlayAlongAudioCapture>,
    recording_manager: Arc<VideoRecordingManager>,
    mobile_recordings: Arc<MobileRecordingsManager>,
    tracks_manager: Arc<TracksEngineManager>,
    jam_manager: Arc<JamEngineManager>,
    sync_manager: Arc<DeviceSyncManager>,
    tone3000_manager: Arc<tone3000::Tone3000Manager>,
}

fn handle_run_event(
    event: RunEvent,
    dropped_files: &DroppedFilesAllowlist,
    exit_handles: &ExitHandles,
) {
    match event {
        RunEvent::WindowEvent {
            event: tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }),
            ..
        }
        | RunEvent::WebviewEvent {
            event: tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }),
            ..
        } => {
            dropped_files.record_drop(&paths);
        }
        RunEvent::Exit => {
            // Stop LiveRigEngine before CoreAudioEngine so detaching the external host on exit
            // never tries to reopen LiveRigEngine streams while the app is shutting down.
            exit_handles.live_rig_engine.stop();
            exit_handles.core_audio_engine.stop();
            exit_handles.play_along_capture.stop();
            exit_handles.recording_manager.cancel_all();
            exit_handles
                .mobile_recordings
                .discard(&exit_handles.live_rig_engine);
            exit_handles.tracks_manager.stop();
            exit_handles.jam_manager.stop(true);
            exit_handles.sync_manager.shutdown();
            exit_handles.tone3000_manager.cancel_sign_in();
        }
        _ => {}
    }
}

#[cfg(test)]
mod ipc_e2e_tests;

#[cfg(test)]
mod tests {
    use super::validate_release_url;

    #[test]
    fn accepts_official_github_release_urls_and_rejects_arbitrary_urls() {
        assert!(
            validate_release_url(
                "https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.11.0"
            )
            .is_ok()
        );
        assert!(
            validate_release_url(
                "https://github.com/Guitarist-Tools/guitarist.tools/releases/latest"
            )
            .is_ok()
        );
        assert!(validate_release_url("https://example.com/evil").is_err());
        assert!(validate_release_url("javascript:alert(1)").is_err());
        assert!(
            validate_release_url(
                "https://github.com/Guitarist-Tools/guitarist.tools/releases/tag/v2.11.0&calc.exe"
            )
            .is_err()
        );
        assert!(
            validate_release_url(
                "https://github.com/Guitarist-Tools/guitarist.tools/releases-evil/tag/v2.11.0"
            )
            .is_err()
        );
        assert!(
            validate_release_url(
                "https://github.com/Guitarist-Tools/guitarist.tools/releases/../../other/repo"
            )
            .is_err()
        );
    }
}
