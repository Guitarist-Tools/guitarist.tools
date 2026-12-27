//! End-to-end Tauri v2 IPC integration tests running real `#[tauri::command]` handlers
//! through `tauri::test::mock_builder()` across macOS, Linux, and Windows.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::json;
use tauri::ipc::{InvokeBody, InvokeResponseBody};
use tauri::test::{MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets};
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewWindow, WebviewWindowBuilder};

use crate::audio::engine::CoreAudioEngine;
use crate::audio::rig::commands as live_rig;
use crate::audio::rig::engine::LiveRigEngine;
use crate::dropped_files::DroppedFilesAllowlist;
use crate::jam::JamEngineManager;
use crate::portable;
use crate::storage::{DesktopStorage, DesktopStorageInfo};
use crate::tracks::TracksEngineManager;
use crate::ui_scale;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
use crate::updater::{self, DesktopUpdaterState};
use crate::{
    configure_audio_tuner, get_audio_status, get_desktop_storage_info, get_jam_engine_status,
    list_audio_devices, open_release_url, read_desktop_document, read_dropped_file,
    reveal_desktop_data_dir, set_desktop_data_dir, set_metronome_running, stop_audio_engine,
    stop_jam_session, stop_tracks_engine, update_audio_params, write_desktop_document,
};

struct TempTestDir {
    path: PathBuf,
}

impl TempTestDir {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let path = std::env::temp_dir().join(format!(
            "gt-ipc-e2e-{prefix}-{}-{nanos}",
            std::process::id()
        ));
        let _ = std::fs::create_dir_all(&path);
        Self { path }
    }
}

impl Drop for TempTestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn build_test_app(temp: &TempTestDir) -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let config_dir = temp.path.join("config");
    let data_dir = temp.path.join("data");
    let storage = Arc::new(
        DesktopStorage::new(config_dir, data_dir, false)
            .expect("test DesktopStorage should initialize in temp dir"),
    );

    let live_rig = Arc::new(LiveRigEngine::new());
    let app = mock_builder()
        .manage(storage)
        .manage(Arc::new(CoreAudioEngine::new(Arc::clone(&live_rig))))
        .manage(live_rig)
        .manage(Arc::new(TracksEngineManager::new()))
        .manage(Arc::new(JamEngineManager::new()))
        .manage(Arc::new(crate::sync::DeviceSyncManager::new()))
        .manage(Arc::new(DroppedFilesAllowlist::new()))
        .manage(Arc::new(DesktopUpdaterState::default()))
        .invoke_handler(tauri::generate_handler![
            list_audio_devices,
            stop_audio_engine,
            set_metronome_running,
            update_audio_params,
            configure_audio_tuner,
            get_audio_status,
            live_rig::live_rig_start,
            live_rig::live_rig_stop,
            live_rig::live_rig_set_params,
            live_rig::live_rig_load_model,
            live_rig::live_rig_set_ir,
            live_rig::live_rig_set_pedals,
            live_rig::live_rig_set_input_channel,
            live_rig::live_rig_set_output_pair,
            live_rig::live_rig_set_output_open,
            live_rig::live_rig_status,
            live_rig::live_rig_set_tuner_active,
            live_rig::live_rig_configure_tuner,
            live_rig::live_rig_set_tuner_mute,
            live_rig::live_rig_tuner_snapshot,
            live_rig::live_rig_list_drivers,
            live_rig::live_rig_get_os_input_gain,
            live_rig::live_rig_set_os_input_gain,
            get_desktop_storage_info,
            read_desktop_document,
            write_desktop_document,
            set_desktop_data_dir,
            ui_scale::get_ui_scale_prefs,
            ui_scale::set_ui_scale_prefs,
            updater::get_desktop_update_capability,
            updater::check_desktop_update,
            updater::install_desktop_update,
            open_release_url,
            reveal_desktop_data_dir,
            stop_tracks_engine,
            read_dropped_file,
            get_jam_engine_status,
            stop_jam_session,
        ])
        .build(mock_context(noop_assets()))
        .expect("mock Tauri app should build cleanly");

    let webview = WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
        .build()
        .expect("mock webview window should build");

    (app, webview)
}

fn invoke_ipc(
    webview: &WebviewWindow<MockRuntime>,
    cmd: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, serde_json::Value> {
    let url = webview
        .url()
        .expect("mock webview should have trusted origin URL");
    let req = InvokeRequest {
        cmd: cmd.to_string(),
        callback: tauri::ipc::CallbackFn(0),
        error: tauri::ipc::CallbackFn(1),
        url,
        body: InvokeBody::Json(body),
        headers: tauri::http::HeaderMap::new(),
        invoke_key: tauri::test::INVOKE_KEY.to_string(),
    };
    let raw = get_ipc_response(webview, req);
    match raw {
        Ok(resp) => Ok(resp
            .deserialize::<serde_json::Value>()
            .expect("IPC success response should deserialize to JSON")),
        Err(err) => Err(err),
    }
}

#[test]
fn desktop_storage_ipc_roundtrip_and_directory_migration() {
    let temp = TempTestDir::new("storage");
    let (_app, webview) = build_test_app(&temp);

    // 1. Initial read returns null before any document is saved
    let initial = invoke_ipc(
        &webview,
        "read_desktop_document",
        json!({ "docKey": "tab-library" }),
    )
    .expect("read_desktop_document should succeed");
    assert!(initial.is_null());

    // 2. Write tab-library and practice documents via real IPC commands
    let tab_doc = r#"{"folders":[],"tabs":[{"id":"tab-1","title":"Rust IPC Riff"}]}"#;
    invoke_ipc(
        &webview,
        "write_desktop_document",
        json!({ "docKey": "tab-library", "jsonContent": tab_doc }),
    )
    .expect("write_desktop_document should succeed");

    let read_back = invoke_ipc(
        &webview,
        "read_desktop_document",
        json!({ "docKey": "tab-library" }),
    )
    .expect("read_desktop_document should read saved tab-library");
    let expected_json: serde_json::Value =
        serde_json::from_str(tab_doc).expect("fixture JSON should parse");
    let actual_json: serde_json::Value = serde_json::from_str(
        read_back
            .as_str()
            .expect("read_desktop_document should return a JSON string"),
    )
    .expect("returned JSON should parse");
    assert_eq!(actual_json, expected_json);

    // 3. Storage info reflects non-zero tabLibraryBytes on disk
    let info_json = invoke_ipc(&webview, "get_desktop_storage_info", json!({}))
        .expect("get_desktop_storage_info should succeed");
    let info: DesktopStorageInfo =
        serde_json::from_value(info_json).expect("DesktopStorageInfo should deserialize");
    assert!(!info.is_custom_dir);
    assert!(info.tab_library_bytes > 0);

    // 4. Switch to a custom data directory with migration and verify tab-library migrated cleanly
    let custom_dir = temp.path.join("migrated-cloud-folder");
    let migrated_json = invoke_ipc(
        &webview,
        "set_desktop_data_dir",
        json!({
            "newDir": custom_dir.to_string_lossy(),
            "migrateExisting": true
        }),
    )
    .expect("set_desktop_data_dir should migrate cleanly");
    let migrated: DesktopStorageInfo =
        serde_json::from_value(migrated_json).expect("migrated info should deserialize");
    assert!(migrated.is_custom_dir);
    assert!(migrated.tab_library_bytes > 0);

    let migrated_read = invoke_ipc(
        &webview,
        "read_desktop_document",
        json!({ "docKey": "tab-library" }),
    )
    .expect("read_desktop_document should work from custom dir");
    let migrated_actual: serde_json::Value = serde_json::from_str(
        migrated_read
            .as_str()
            .expect("migrated read should return a JSON string"),
    )
    .expect("migrated JSON should parse");
    assert_eq!(migrated_actual, expected_json);
}

#[test]
fn security_ipc_rejects_path_traversal_and_untrusted_release_urls() {
    let temp = TempTestDir::new("security");
    let (_app, webview) = build_test_app(&temp);

    // Path traversal on document key must be rejected
    let bad_doc = invoke_ipc(
        &webview,
        "read_desktop_document",
        json!({ "docKey": "../../etc/passwd" }),
    );
    assert!(bad_doc.is_err(), "path traversal docKey must be rejected");

    let bad_write = invoke_ipc(
        &webview,
        "write_desktop_document",
        json!({ "docKey": "../escape", "jsonContent": "{}" }),
    );
    assert!(bad_write.is_err(), "path traversal write must be rejected");

    // Path traversal on reveal_desktop_data_dir subpath must be rejected
    let bad_reveal = invoke_ipc(
        &webview,
        "reveal_desktop_data_dir",
        json!({ "subpath": "../../secret" }),
    );
    assert!(
        bad_reveal.is_err(),
        "path traversal reveal subpath must be rejected"
    );

    // Untrusted external URL on open_release_url must be rejected
    let bad_url = invoke_ipc(
        &webview,
        "open_release_url",
        json!({ "url": "https://evil.example/phish" }),
    );
    assert!(bad_url.is_err(), "non-GitHub release URL must be rejected");
}

#[test]
fn live_rig_and_audio_engine_ipc_commands_handle_state_and_dsp_updates() {
    let temp = TempTestDir::new("rig");
    let (_app, webview) = build_test_app(&temp);

    // 1. Audio status & drivers list succeed even on headless CI runners without hardware interfaces
    let audio_status = invoke_ipc(&webview, "get_audio_status", json!({}))
        .expect("get_audio_status should succeed");
    assert_eq!(audio_status["running"], json!(false));

    let drivers = invoke_ipc(&webview, "live_rig_list_drivers", json!({}))
        .expect("live_rig_list_drivers should succeed");
    assert!(drivers.is_array());

    // 2. Live rig initial status reports not running with zero underruns
    let rig_status =
        invoke_ipc(&webview, "live_rig_status", json!({})).expect("live_rig_status should succeed");
    assert_eq!(rig_status["running"], json!(false));
    assert_eq!(rig_status["underruns"], json!(0));

    // 3. Updating rig params, pedals, IR (unload), and amp model (unload) via IPC succeeds cleanly
    invoke_ipc(
        &webview,
        "live_rig_set_params",
        json!({
            "params": {
                "trimDb": 1.5,
                "inputGateDb": -54.0,
                "namEnabled": true,
                "inputDb": 0.0,
                "outputDb": 0.0,
                "normalize": true,
                "gateThresholdDb": -60.0,
                "eqEnabled": true,
                "bass": 55.0,
                "mid": 60.0,
                "treble": 65.0,
                "cabEnabled": true,
                "volume": 0.85,
                "voicing": "bass"
            }
        }),
    )
    .expect("live_rig_set_params should accept valid RigParams JSON");

    invoke_ipc(
        &webview,
        "live_rig_set_pedals",
        json!({
            "pedals": [
                {
                    "type": "overdrive",
                    "position": "pre",
                    "params": { "drive": 60.0, "tone": 55.0, "level": 75.0 },
                    "voicing": "bass"
                },
                {
                    "type": "delay",
                    "position": "post",
                    "params": { "timeMs": 320.0, "feedback": 35.0, "mix": 25.0 }
                }
            ]
        }),
    )
    .expect("live_rig_set_pedals should build overdrive + delay chain");

    invoke_ipc(
        &webview,
        "update_audio_params",
        json!({
            "patch": {
                "pitchWindowMs": 115,
                "minPitchHz": 20.0,
                "onsetProfile": "bass",
                "monitorEnabled": true,
                "monitorGain": 1.25
            }
        }),
    )
    .expect("update_audio_params should accept bass DSP + headphone monitor patch");

    let status_after_monitor = invoke_ipc(&webview, "get_audio_status", json!({}))
        .expect("get_audio_status should report updated monitor settings");
    assert_eq!(status_after_monitor["monitorEnabled"], true);
    assert!(
        (status_after_monitor["monitorGain"].as_f64().unwrap_or(0.0) - 1.25).abs() < 0.01,
        "expected monitorGain ~= 1.25, got {status_after_monitor}"
    );

    invoke_ipc(
        &webview,
        "update_audio_params",
        json!({ "patch": { "monitorEnabled": false } }),
    )
    .expect("update_audio_params should disable headphone monitoring");

    invoke_ipc(
        &webview,
        "live_rig_load_model",
        json!({ "modelJson": null }),
    )
    .expect("unloading NAM model should succeed");
    invoke_ipc(
        &webview,
        "live_rig_set_ir",
        json!({ "samples": null, "sampleRate": 48000.0 }),
    )
    .expect("clearing cab IR should succeed");
    invoke_ipc(
        &webview,
        "live_rig_set_input_channel",
        json!({ "channel": 1 }),
    )
    .expect("live_rig_set_input_channel should succeed");
    invoke_ipc(&webview, "live_rig_set_output_pair", json!({ "pair": 0 }))
        .expect("live_rig_set_output_pair should succeed");
    invoke_ipc(
        &webview,
        "live_rig_set_output_open",
        json!({ "open": false }),
    )
    .expect("live_rig_set_output_open should succeed");
    let os_gain = invoke_ipc(
        &webview,
        "live_rig_get_os_input_gain",
        json!({ "deviceName": "__nonexistent_test_device__" }),
    )
    .expect("live_rig_get_os_input_gain should succeed gracefully for missing device");
    assert_eq!(os_gain["available"], json!(false));
    invoke_ipc(&webview, "live_rig_stop", json!({})).expect("live_rig_stop should be idempotent");

    // 4. Stopping tracks engine when not running is cleanly idempotent
    invoke_ipc(&webview, "stop_tracks_engine", json!({}))
        .expect("stop_tracks_engine should be idempotent");
}

#[test]
fn portable_mode_redirects_tauri_app_directories_and_reports_portable_ipc_flag() {
    let temp = TempTestDir::new("portable");
    let portable_data = temp.path.join("portable-data");
    let storage = Arc::new(
        DesktopStorage::new(portable_data.clone(), portable_data, true)
            .expect("portable DesktopStorage should initialize"),
    );

    let mut context = mock_context(noop_assets());
    context.config_mut().app.app_directories_override =
        Some(portable::build_app_directories_override());

    let app = mock_builder()
        .manage(storage)
        .invoke_handler(tauri::generate_handler![get_desktop_storage_info])
        .build(context)
        .expect("portable mock Tauri app should build cleanly");

    let current_bin = tauri::process::current_binary(&app.env())
        .or_else(|_| std::env::current_exe())
        .expect("test binary path");
    let exe_dir = current_bin
        .parent()
        .expect("test binary parent")
        .to_path_buf();
    let base_dir = portable::resolve_portable_base_dir(&current_bin).unwrap_or(exe_dir);
    let expected_sub = |sub: &str| -> PathBuf { base_dir.join(sub).components().collect() };

    assert_eq!(
        app.path().app_config_dir().unwrap(),
        expected_sub(portable::PORTABLE_DATA_SUBDIR)
    );
    assert_eq!(
        app.path().app_data_dir().unwrap(),
        expected_sub(portable::PORTABLE_DATA_SUBDIR)
    );
    assert_eq!(
        app.path().app_local_data_dir().unwrap(),
        expected_sub(portable::PORTABLE_WEBVIEW_SUBDIR)
    );
    assert_eq!(
        app.path().app_cache_dir().unwrap(),
        expected_sub(portable::PORTABLE_CACHES_SUBDIR)
    );
    assert_eq!(
        app.path().app_log_dir().unwrap(),
        expected_sub(portable::PORTABLE_LOGS_SUBDIR)
    );

    let webview = WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
        .build()
        .expect("mock webview window should build");

    let info_json = invoke_ipc(&webview, "get_desktop_storage_info", json!({}))
        .expect("get_desktop_storage_info should succeed in portable mode");
    let info: DesktopStorageInfo =
        serde_json::from_value(info_json).expect("DesktopStorageInfo should deserialize");
    assert!(info.is_portable);
    assert!(!info.is_custom_dir);
}

#[test]
fn dropped_file_ipc_enforces_os_drop_allowlist() {
    let temp = TempTestDir::new("drop-ipc");
    let (app, webview) = build_test_app(&temp);

    let song_path = temp.path.join("track.mp3");
    let secret_path = temp.path.join("unlisted.mp3");
    std::fs::write(&song_path, b"ID3-audio-bytes").expect("write song");
    std::fs::write(&secret_path, b"should-not-be-readable").expect("write secret");

    // Non-dropped file must be rejected via IPC
    let denied = invoke_ipc(
        &webview,
        "read_dropped_file",
        json!({ "path": secret_path.to_string_lossy() }),
    );
    assert!(denied.is_err(), "unlisted file read must be rejected");

    // Record OS drop into the allowlist state and verify binary response succeeds
    let allowlist = app.state::<Arc<DroppedFilesAllowlist>>();
    allowlist.record_drop(std::slice::from_ref(&song_path));

    let url = webview.url().expect("mock webview url");
    let req = InvokeRequest {
        cmd: "read_dropped_file".to_string(),
        callback: tauri::ipc::CallbackFn(0),
        error: tauri::ipc::CallbackFn(1),
        url,
        body: InvokeBody::Json(json!({ "path": song_path.to_string_lossy() })),
        headers: tauri::http::HeaderMap::new(),
        invoke_key: tauri::test::INVOKE_KEY.to_string(),
    };
    let resp = get_ipc_response(&webview, req).expect("allowed dropped file should succeed");
    match resp {
        InvokeResponseBody::Raw(bytes) => assert_eq!(bytes, b"ID3-audio-bytes"),
        InvokeResponseBody::Json(other) => {
            panic!("expected raw binary response from read_dropped_file, got JSON: {other}")
        }
    }
}

#[test]
fn jam_engine_ipc_reports_idle_status_and_handles_stop() {
    let temp = TempTestDir::new("jam-ipc");
    let (_app, webview) = build_test_app(&temp);

    let jam_status = invoke_ipc(&webview, "get_jam_engine_status", json!({}))
        .expect("get_jam_engine_status should succeed");
    assert_eq!(jam_status["running"], false);
    assert_eq!(jam_status["modelInstalled"], false);

    invoke_ipc(&webview, "stop_jam_session", json!({ "unloadModel": true }))
        .expect("stop_jam_session should succeed even when idle");
}

#[test]
fn ui_scale_ipc_persists_clamped_preferences() {
    let temp = TempTestDir::new("ui-scale-ipc");
    let (_app, webview) = build_test_app(&temp);

    let initial = invoke_ipc(&webview, "get_ui_scale_prefs", json!({}))
        .expect("get_ui_scale_prefs should return defaults");
    assert_eq!(initial["uiScale"], 1.0);
    assert_eq!(initial["wheelZoomEnabled"], true);

    let updated = invoke_ipc(
        &webview,
        "set_ui_scale_prefs",
        json!({ "uiScale": 1.16, "wheelZoomEnabled": false }),
    )
    .expect("set_ui_scale_prefs should succeed");
    assert_eq!(updated["uiScale"], 1.15);
    assert_eq!(updated["wheelZoomEnabled"], false);

    let reloaded = invoke_ipc(&webview, "get_ui_scale_prefs", json!({}))
        .expect("get_ui_scale_prefs should reload persisted prefs");
    assert_eq!(reloaded["uiScale"], 1.15);
    assert_eq!(reloaded["wheelZoomEnabled"], false);
}

#[test]
fn rig_user_presets_ipc_crud_persists_inside_sandboxed_app_data_dir() {
    let temp = TempTestDir::new("rig-presets-ipc");
    let app_data = temp.path.join("sandbox-app-data");
    let storage = Arc::new(
        DesktopStorage::new(temp.path.join("cfg"), app_data.clone(), true)
            .expect("sandboxed DesktopStorage should initialize"),
    );

    let mut context = mock_context(noop_assets());
    context.config_mut().app.app_directories_override =
        Some(tauri::utils::config::AppDirectoriesOverride::Directories(
            tauri::utils::config::AppDirectoryOverrides {
                config: Some(temp.path.join("cfg")),
                data: Some(app_data.clone()),
                local_data: Some(temp.path.join("local")),
                cache: Some(temp.path.join("cache")),
                log: Some(temp.path.join("log")),
            },
        ));

    let app = mock_builder()
        .manage(storage)
        .invoke_handler(tauri::generate_handler![
            live_rig::rig_list_user_presets,
            live_rig::rig_save_new_user_preset,
            live_rig::rig_overwrite_user_preset,
            live_rig::rig_delete_user_preset,
        ])
        .build(context)
        .expect("mock Tauri app for user presets should build");

    let webview = WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
        .build()
        .expect("mock webview window should build");

    let preset_json = json!({
        "name": "Sandboxed Metal Rig",
        "params": {
            "trimDb": 0.0,
            "inputGateDb": -56.0,
            "namEnabled": true,
            "inputDb": 1.0,
            "outputDb": 0.0,
            "normalize": true,
            "gateThresholdDb": -70.0,
            "eqEnabled": true,
            "bass": 55.0,
            "mid": 50.0,
            "treble": 65.0,
            "cabEnabled": true,
            "volume": 0.85,
            "voicing": "guitar"
        },
        "pedals": [],
        "plugins": [],
        "model_path": null,
        "ir_path": null
    });

    let saved = invoke_ipc(
        &webview,
        "rig_save_new_user_preset",
        json!({ "preset": preset_json }),
    )
    .expect("rig_save_new_user_preset should succeed in sandboxed app_data_dir");
    let saved_path = saved["path"]
        .as_str()
        .expect("saved entry should return string path")
        .to_string();
    assert!(
        PathBuf::from(&saved_path).starts_with(app_data.join("presets")),
        "expected preset path inside sandboxed app_data_dir/presets, got {saved_path}"
    );

    let listed = invoke_ipc(&webview, "rig_list_user_presets", json!({}))
        .expect("rig_list_user_presets should succeed");
    assert_eq!(listed.as_array().map(Vec::len), Some(1));

    let mut updated_preset = preset_json;
    updated_preset["name"] = json!("Sandboxed Metal Rig v2");
    let overwritten = invoke_ipc(
        &webview,
        "rig_overwrite_user_preset",
        json!({ "path": saved_path, "preset": updated_preset }),
    )
    .expect("rig_overwrite_user_preset should succeed inside presets dir");
    assert_eq!(overwritten["name"], json!("Sandboxed Metal Rig v2"));

    // Path traversal outside presets dir must be refused
    let outside = temp.path.join("outside.json");
    std::fs::write(&outside, "{}").expect("write outside");
    let bad_delete = invoke_ipc(
        &webview,
        "rig_delete_user_preset",
        json!({ "path": outside.to_string_lossy() }),
    );
    assert!(
        bad_delete.is_err(),
        "must reject deleting outside presets dir"
    );

    invoke_ipc(
        &webview,
        "rig_delete_user_preset",
        json!({ "path": saved_path }),
    )
    .expect("rig_delete_user_preset should succeed");
    let after_delete = invoke_ipc(&webview, "rig_list_user_presets", json!({}))
        .expect("rig_list_user_presets after delete");
    assert_eq!(after_delete.as_array().map(Vec::len), Some(0));
}

#[test]
fn desktop_updater_ipc_reports_capability_and_falls_back_in_debug_and_portable_builds() {
    let temp = TempTestDir::new("updater-ipc");
    let (_app, webview) = build_test_app(&temp);

    // Under `cargo test` (debug assertions enabled), in-app updates gracefully report unavailable.
    let cap = invoke_ipc(&webview, "get_desktop_update_capability", json!({}))
        .expect("get_desktop_update_capability should succeed");
    assert_eq!(cap["canAutoUpdate"], json!(false));
    assert!(cap["unavailableReason"].is_string());

    let check = invoke_ipc(&webview, "check_desktop_update", json!({}))
        .expect("check_desktop_update should return graceful non-auto-update info");
    assert_eq!(check["canAutoUpdate"], json!(false));
    assert_eq!(check["updateAvailable"], json!(false));
    assert!(check["currentVersion"].is_string());

    // Attempting install_desktop_update in debug/portable build rejects cleanly instead of crashing
    let install_err = invoke_ipc(
        &webview,
        "install_desktop_update",
        json!({ "onProgress": "__CHANNEL__:999" }),
    );
    assert!(
        install_err.is_err(),
        "install_desktop_update must reject cleanly when auto-update is ineligible"
    );
}

#[test]
fn tauri_config_enforces_explicit_webview_csp() {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json"))
        .expect("read tauri.conf.json");
    let conf: serde_json::Value = serde_json::from_str(&raw).expect("parse tauri.conf.json");
    let csp = conf["app"]["security"]["csp"]
        .as_str()
        .expect("app.security.csp must be a non-null string");

    for required in [
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
        "'wasm-unsafe-eval'",
    ] {
        assert!(
            csp.contains(required),
            "app.security.csp missing required directive `{required}`: {csp}"
        );
    }
}

#[test]
fn live_rig_poly_tuner_ipc_roundtrip_and_mute_cleanup() {
    let temp = TempTestDir::new("poly-tuner-ipc");
    let (_app, webview) = build_test_app(&temp);

    invoke_ipc(
        &webview,
        "live_rig_configure_tuner",
        json!({
            "targets": [
                { "targetHz": 82.41, "inharmonicityB": 0.00007, "captureCents": 75.0 },
                { "targetHz": 110.0, "inharmonicityB": 0.00005, "captureCents": 75.0 }
            ],
            "a4Hz": 432.0,
            "mode": "poly"
        }),
    )
    .expect("live_rig_configure_tuner should succeed");

    invoke_ipc(
        &webview,
        "live_rig_set_tuner_active",
        json!({ "active": true }),
    )
    .expect("live_rig_set_tuner_active(true) should succeed");

    invoke_ipc(
        &webview,
        "live_rig_set_tuner_mute",
        json!({ "muted": true }),
    )
    .expect("live_rig_set_tuner_mute(true) should succeed");

    let snap = invoke_ipc(&webview, "live_rig_tuner_snapshot", json!({}))
        .expect("live_rig_tuner_snapshot should succeed");
    assert!(snap.is_null(), "snapshot stays null with no active stream");

    invoke_ipc(
        &webview,
        "live_rig_set_tuner_active",
        json!({ "active": false }),
    )
    .expect("live_rig_set_tuner_active(false) should succeed");

    let status =
        invoke_ipc(&webview, "live_rig_status", json!({})).expect("live_rig_status should succeed");
    assert_eq!(status["tunerMuted"], json!(false));

    invoke_ipc(
        &webview,
        "configure_audio_tuner",
        json!({
            "active": false,
            "targets": [],
            "a4Hz": 440.0,
            "mode": "auto"
        }),
    )
    .expect("configure_audio_tuner should succeed");
}
