//! Desktop in-app updater backed by `tauri-plugin-updater` and `tauri-plugin-process`.
//!
//! Supports macOS (`.app.tar.gz`), Windows (NSIS/MSI), and Linux (`.AppImage`).
//! Portable ZIP builds, Linux distro packages (`.deb`/`.rpm`), and debug dev builds
//! cleanly report `canAutoUpdate: false` so the frontend falls back to opening the
//! official GitHub Release page.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

use crate::audio::engine::CoreAudioEngine;
use crate::audio::rig::engine::LiveRigEngine;
use crate::jam::JamEngineManager;
use crate::mcp;
use crate::recording::VideoRecordingManager;
use crate::recording_audio::PlayAlongAudioCapture;
use crate::storage::DesktopStorage;
use crate::sync::DeviceSyncManager;
use crate::tone3000::Tone3000Manager;
use crate::tracks::TracksEngineManager;

const UPDATER_CHECK_TIMEOUT: Duration = Duration::from_secs(12);

/// Eligibility of the running desktop package for in-app self-updates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateEligibility {
    pub can_auto_update: bool,
    pub unavailable_reason: Option<String>,
}

/// Result returned by `check_desktop_update`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateInfo {
    pub can_auto_update: bool,
    pub unavailable_reason: Option<String>,
    pub update_available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub date: Option<String>,
    pub body: Option<String>,
}

/// Result returned by `install_desktop_update`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateInstallResult {
    pub version: String,
    pub requires_restart: bool,
}

/// Streaming progress events emitted over the Tauri IPC channel during download.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "event")]
pub enum DesktopUpdateProgress {
    Started {
        content_length: Option<u64>,
    },
    Progress {
        chunk_length: usize,
        downloaded_bytes: u64,
        content_length: Option<u64>,
    },
    Finished {
        downloaded_bytes: u64,
    },
}

struct StagedWindowsUpdate {
    update: Update,
    bytes: Vec<u8>,
}

/// Managed desktop updater state holding the latest checked update and preventing overlapping installs.
#[derive(Default)]
pub struct DesktopUpdaterState {
    pending_update: Mutex<Option<Update>>,
    staged_windows_update: Mutex<Option<StagedWindowsUpdate>>,
    is_installing: AtomicBool,
}

struct InstallFlagGuard<'a> {
    flag: &'a AtomicBool,
}

impl Drop for InstallFlagGuard<'_> {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::Release);
    }
}

/// Platform packaging family used to determine whether Tauri's in-app updater can replace the binary.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DesktopPackageKind {
    MacOsOrWindows,
    LinuxAppImage,
    LinuxDistroPackage,
}

/// Snapshot of runtime packaging facts used to determine self-update eligibility.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UpdateRuntimeEnv {
    pub package_kind: DesktopPackageKind,
    pub is_portable: bool,
    pub is_debug_build: bool,
}

/// Pure packaging-eligibility check across desktop OSes and distribution formats.
pub fn detect_auto_update_eligibility(env: UpdateRuntimeEnv) -> DesktopUpdateEligibility {
    if env.is_portable {
        return DesktopUpdateEligibility {
            can_auto_update: false,
            unavailable_reason: Some("portable".to_string()),
        };
    }
    if env.package_kind == DesktopPackageKind::LinuxDistroPackage {
        return DesktopUpdateEligibility {
            can_auto_update: false,
            unavailable_reason: Some("linux_package".to_string()),
        };
    }
    if env.is_debug_build {
        return DesktopUpdateEligibility {
            can_auto_update: false,
            unavailable_reason: Some("dev_build".to_string()),
        };
    }
    DesktopUpdateEligibility {
        can_auto_update: true,
        unavailable_reason: None,
    }
}

fn current_eligibility(is_portable: bool) -> DesktopUpdateEligibility {
    let package_kind = if cfg!(target_os = "linux") {
        if std::env::var_os("APPIMAGE").is_some_and(|val| !val.is_empty()) {
            DesktopPackageKind::LinuxAppImage
        } else {
            DesktopPackageKind::LinuxDistroPackage
        }
    } else {
        DesktopPackageKind::MacOsOrWindows
    };
    detect_auto_update_eligibility(UpdateRuntimeEnv {
        package_kind,
        is_portable,
        is_debug_build: cfg!(debug_assertions),
    })
}

fn stop_sidecars_and_audio(
    live_rig: &LiveRigEngine,
    core_audio: &CoreAudioEngine,
    tracks_mgr: &TracksEngineManager,
    jam_mgr: &JamEngineManager,
) {
    live_rig.stop();
    core_audio.stop();
    tracks_mgr.stop();
    jam_mgr.stop(true);
}

async fn fetch_available_update<R: Runtime>(app: &AppHandle<R>) -> Result<Option<Update>, String> {
    let updater = app
        .updater_builder()
        .timeout(UPDATER_CHECK_TIMEOUT)
        .build()
        .map_err(|err| format!("Failed to initialize desktop updater: {err}"))?;
    updater
        .check()
        .await
        .map_err(|err| format!("Failed to check for desktop updates: {err}"))
}

async fn download_with_progress(
    update: &Update,
    on_progress: &Channel<DesktopUpdateProgress>,
) -> Result<Vec<u8>, String> {
    let version = update.version.clone();
    let mut started = false;
    let downloaded_bytes = AtomicU64::new(0);

    update
        .download(
            |chunk_length, content_length| {
                if !started {
                    started = true;
                    let _ = on_progress.send(DesktopUpdateProgress::Started { content_length });
                }
                let total = downloaded_bytes
                    .fetch_add(chunk_length as u64, Ordering::Relaxed)
                    .saturating_add(chunk_length as u64);
                let _ = on_progress.send(DesktopUpdateProgress::Progress {
                    chunk_length,
                    downloaded_bytes: total,
                    content_length,
                });
            },
            || {
                let total = downloaded_bytes.load(Ordering::Relaxed);
                let _ = on_progress.send(DesktopUpdateProgress::Finished {
                    downloaded_bytes: total,
                });
            },
        )
        .await
        .map_err(|err| format!("Failed to download or verify update {version}: {err}"))
}

/// Reports whether the running desktop installation supports in-app self-updates.
#[tauri::command]
pub fn get_desktop_update_capability(
    storage: State<'_, Arc<DesktopStorage>>,
) -> DesktopUpdateEligibility {
    current_eligibility(storage.info().is_portable)
}

/// Checks the configured Tauri updater endpoint (`latest.json`) for a signed update.
#[tauri::command]
pub async fn check_desktop_update<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, Arc<DesktopStorage>>,
    updater_state: State<'_, Arc<DesktopUpdaterState>>,
) -> Result<DesktopUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let eligibility = current_eligibility(storage.info().is_portable);
    if !eligibility.can_auto_update {
        return Ok(DesktopUpdateInfo {
            can_auto_update: false,
            unavailable_reason: eligibility.unavailable_reason,
            update_available: false,
            current_version,
            version: None,
            date: None,
            body: None,
        });
    }

    let Some(update) = fetch_available_update(&app).await? else {
        *updater_state.pending_update.lock().await = None;
        return Ok(DesktopUpdateInfo {
            can_auto_update: true,
            unavailable_reason: None,
            update_available: false,
            current_version,
            version: None,
            date: None,
            body: None,
        });
    };

    let info = DesktopUpdateInfo {
        can_auto_update: true,
        unavailable_reason: None,
        update_available: true,
        current_version,
        version: Some(update.version.clone()),
        date: update.date.map(|dt| dt.to_string()),
        body: update.body.clone(),
    };
    *updater_state.pending_update.lock().await = Some(update);
    Ok(info)
}

/// Downloads, cryptographically verifies, and prepares/installs the pending desktop update.
///
/// On macOS and Linux, replaces the application bundle in place and returns `requiresRestart: true`.
/// On Windows, stages the verified installer bytes until `relaunch_desktop_app` runs so the user
/// can save open work before the installer exits the running application.
#[tauri::command]
#[expect(
    clippy::too_many_arguments,
    reason = "Tauri command receives managed audio/sidecar states so they can be stopped cleanly before installing"
)]
pub async fn install_desktop_update<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, Arc<DesktopStorage>>,
    updater_state: State<'_, Arc<DesktopUpdaterState>>,
    live_rig: State<'_, Arc<LiveRigEngine>>,
    core_audio: State<'_, Arc<CoreAudioEngine>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
    jam_mgr: State<'_, Arc<JamEngineManager>>,
    on_progress: Channel<DesktopUpdateProgress>,
) -> Result<DesktopUpdateInstallResult, String> {
    let eligibility = current_eligibility(storage.info().is_portable);
    if !eligibility.can_auto_update {
        return Err(
            "In-app updates are not supported for this installation package. Download the release manually."
                .to_string(),
        );
    }
    if updater_state
        .is_installing
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("An update download is already in progress.".to_string());
    }
    let _guard = InstallFlagGuard {
        flag: &updater_state.is_installing,
    };

    let cached = updater_state.pending_update.lock().await.take();
    let update = match cached {
        Some(found) => found,
        None => fetch_available_update(&app)
            .await?
            .ok_or_else(|| "No newer desktop update is available.".to_string())?,
    };

    let version = update.version.clone();
    let bytes = match download_with_progress(&update, &on_progress).await {
        Ok(bytes) => bytes,
        Err(err) => {
            *updater_state.pending_update.lock().await = Some(update);
            return Err(err);
        }
    };

    if cfg!(target_os = "windows") {
        *updater_state.staged_windows_update.lock().await =
            Some(StagedWindowsUpdate { update, bytes });
    } else {
        stop_sidecars_and_audio(
            live_rig.inner(),
            core_audio.inner(),
            tracks_mgr.inner(),
            jam_mgr.inner(),
        );
        let install_res = tauri::async_runtime::spawn_blocking(move || update.install(bytes))
            .await
            .map_err(|err| format!("Update installer task failed: {err}"))?;
        install_res.map_err(|err| format!("Failed to install update {version}: {err}"))?;
    }

    Ok(DesktopUpdateInstallResult {
        version,
        requires_restart: true,
    })
}

/// Cleanly stops audio streams, sidecars, sync servers, and MCP, then restarts into the updated app.
#[tauri::command]
#[expect(
    clippy::too_many_arguments,
    reason = "Tauri command cleanly shuts down all managed desktop subsystems before process restart"
)]
pub async fn relaunch_desktop_app(
    app: AppHandle,
    updater_state: State<'_, Arc<DesktopUpdaterState>>,
    live_rig: State<'_, Arc<LiveRigEngine>>,
    core_audio: State<'_, Arc<CoreAudioEngine>>,
    play_along_capture: State<'_, Arc<PlayAlongAudioCapture>>,
    recording_manager: State<'_, Arc<VideoRecordingManager>>,
    tracks_mgr: State<'_, Arc<TracksEngineManager>>,
    jam_mgr: State<'_, Arc<JamEngineManager>>,
    sync_mgr: State<'_, Arc<DeviceSyncManager>>,
    tone3000_mgr: State<'_, Arc<Tone3000Manager>>,
) -> Result<(), String> {
    mcp::shutdown(&app);
    stop_sidecars_and_audio(
        live_rig.inner(),
        core_audio.inner(),
        tracks_mgr.inner(),
        jam_mgr.inner(),
    );
    play_along_capture.stop();
    recording_manager.cancel_all();
    sync_mgr.shutdown();
    tone3000_mgr.cancel_sign_in();

    let staged = updater_state.staged_windows_update.lock().await.take();
    if let Some(staged_windows) = staged {
        let install_res = tauri::async_runtime::spawn_blocking(move || {
            staged_windows.update.install(staged_windows.bytes)
        })
        .await
        .map_err(|err| format!("Windows update installer task failed: {err}"))?;
        install_res.map_err(|err| format!("Failed to launch Windows update installer: {err}"))?;
        return Ok(());
    }

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eligibility_blocks_portable_linux_packages_and_dev_builds() {
        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::MacOsOrWindows,
                is_portable: true,
                is_debug_build: false,
            }),
            DesktopUpdateEligibility {
                can_auto_update: false,
                unavailable_reason: Some("portable".to_string()),
            }
        );

        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::LinuxDistroPackage,
                is_portable: false,
                is_debug_build: false,
            }),
            DesktopUpdateEligibility {
                can_auto_update: false,
                unavailable_reason: Some("linux_package".to_string()),
            }
        );

        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::MacOsOrWindows,
                is_portable: false,
                is_debug_build: true,
            }),
            DesktopUpdateEligibility {
                can_auto_update: false,
                unavailable_reason: Some("dev_build".to_string()),
            }
        );
    }

    #[test]
    fn eligibility_allows_release_macos_windows_and_linux_appimage() {
        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::MacOsOrWindows,
                is_portable: false,
                is_debug_build: false,
            }),
            DesktopUpdateEligibility {
                can_auto_update: true,
                unavailable_reason: None,
            }
        );

        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::LinuxAppImage,
                is_portable: false,
                is_debug_build: false,
            }),
            DesktopUpdateEligibility {
                can_auto_update: true,
                unavailable_reason: None,
            }
        );
    }

    #[test]
    fn tauri_config_enables_updater_artifacts_pubkey_and_github_endpoint() {
        let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let raw = std::fs::read_to_string(manifest_dir.join("tauri.conf.json"))
            .expect("reads src-tauri/tauri.conf.json");
        let parsed: serde_json::Value =
            serde_json::from_str(&raw).expect("parses src-tauri/tauri.conf.json");

        assert_eq!(parsed["bundle"]["createUpdaterArtifacts"], true);
        let updater = &parsed["plugins"]["updater"];
        assert!(
            updater["pubkey"].as_str().is_some_and(|key| key.len() > 40),
            "updater pubkey must be configured"
        );
        let endpoints = updater["endpoints"]
            .as_array()
            .expect("updater endpoints must be an array");
        assert!(
            endpoints.iter().any(|ep| {
                ep.as_str()
                    == Some(
                        "https://github.com/Guitarist-Tools/guitarist.tools/releases/latest/download/latest.json",
                    )
            }),
            "updater endpoints must include GitHub releases latest.json"
        );
    }
}
