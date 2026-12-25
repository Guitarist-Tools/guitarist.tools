//! Desktop in-app updater backed by `tauri-plugin-updater`.
//!
//! Supports macOS (`.app.tar.gz`), Windows (NSIS/MSI), and Linux (`.AppImage`).
//! Portable ZIP builds, Linux distro packages (`.deb`/`.rpm`), translocated/read-only
//! macOS bundles, and debug dev builds cleanly report `canAutoUpdate: false` so the
//! frontend falls back to opening the official GitHub Release page.

#[cfg(any(test, target_os = "macos"))]
use std::ffi::OsStr;
#[cfg(any(test, target_os = "macos", target_os = "linux"))]
use std::path::Path;
#[cfg(any(test, target_os = "macos"))]
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

use crate::audio::engine::CoreAudioEngine;
use crate::audio::rig::engine::LiveRigEngine;
use crate::jam::JamEngineManager;
use crate::mcp;
use crate::portable;
use crate::recording::VideoRecordingManager;
use crate::recording_audio::PlayAlongAudioCapture;
use crate::storage::DesktopStorage;
use crate::sync::DeviceSyncManager;
use crate::tone3000::Tone3000Manager;
use crate::tracks::TracksEngineManager;

const UPDATER_CHECK_TIMEOUT: Duration = Duration::from_secs(12);
const PROGRESS_EMIT_MIN_INTERVAL: Duration = Duration::from_millis(60);

/// Canonical updater manifest endpoint for the Stable release channel.
pub const STABLE_UPDATER_ENDPOINT: &str =
    "https://github.com/Guitarist-Tools/guitarist.tools/releases/latest/download/latest.json";

/// Canonical updater manifest endpoint for the opt-in Beta prerelease channel.
pub const BETA_UPDATER_ENDPOINT: &str =
    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/beta-channel/beta.json";

/// Desktop update release channel selected by the user (persisted machine-locally).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    #[default]
    Stable,
    Beta,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PrereleaseIdent {
    Numeric(u64),
    AlphaNumeric(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SemverVersion {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Vec<PrereleaseIdent>,
}

fn parse_semver_version(raw: &str) -> Option<SemverVersion> {
    let trimmed = raw.trim();
    let without_v = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let without_build = without_v
        .split_once('+')
        .map_or(without_v, |(core, _)| core);
    let (core, pre_opt) = without_build
        .split_once('-')
        .map_or((without_build, None), |(c, p)| (c, Some(p)));

    let mut core_parts = core.split('.');
    let major = core_parts.next()?.parse::<u64>().ok()?;
    let minor = core_parts.next()?.parse::<u64>().ok()?;
    let patch = core_parts.next()?.parse::<u64>().ok()?;
    if core_parts.next().is_some() {
        return None;
    }

    let mut prerelease = Vec::new();
    if let Some(pre) = pre_opt {
        if pre.is_empty() {
            return None;
        }
        for part in pre.split('.') {
            if part.is_empty() {
                return None;
            }
            if part.bytes().all(|b| b.is_ascii_digit()) {
                prerelease.push(PrereleaseIdent::Numeric(part.parse::<u64>().ok()?));
            } else if part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
                prerelease.push(PrereleaseIdent::AlphaNumeric(part.to_string()));
            } else {
                return None;
            }
        }
    }

    Some(SemverVersion {
        major,
        minor,
        patch,
        prerelease,
    })
}

/// Compares two `SemVer` 2.0.0 version strings (with optional leading `v` and prerelease suffix).
pub fn compare_semver_versions(left: &str, right: &str) -> Option<std::cmp::Ordering> {
    use std::cmp::Ordering;
    let a = parse_semver_version(left)?;
    let b = parse_semver_version(right)?;
    let core_ord = (a.major, a.minor, a.patch).cmp(&(b.major, b.minor, b.patch));
    if core_ord != Ordering::Equal {
        return Some(core_ord);
    }
    match (a.prerelease.is_empty(), b.prerelease.is_empty()) {
        (true, true) => return Some(Ordering::Equal),
        (true, false) => return Some(Ordering::Greater),
        (false, true) => return Some(Ordering::Less),
        (false, false) => {}
    }
    for (ai, bi) in a.prerelease.iter().zip(b.prerelease.iter()) {
        let ord = match (ai, bi) {
            (PrereleaseIdent::Numeric(an), PrereleaseIdent::Numeric(bn)) => an.cmp(bn),
            (PrereleaseIdent::Numeric(_), PrereleaseIdent::AlphaNumeric(_)) => Ordering::Less,
            (PrereleaseIdent::AlphaNumeric(_), PrereleaseIdent::Numeric(_)) => Ordering::Greater,
            (PrereleaseIdent::AlphaNumeric(as_), PrereleaseIdent::AlphaNumeric(bs)) => as_.cmp(bs),
        };
        if ord != Ordering::Equal {
            return Some(ord);
        }
    }
    Some(a.prerelease.len().cmp(&b.prerelease.len()))
}

/// Platform packaging family used to determine whether Tauri's in-app updater can replace the binary.
/// Each OS target constructs only its own platform variants at runtime while unit tests cover all of them.
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DesktopPackageKind {
    MacOsBundle,
    MacOsTranslocated,
    MacOsReadOnlyBundle,
    MacOsNonBundle,
    WindowsInstaller,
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
    pending_update: Mutex<Option<(UpdateChannel, Update)>>,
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

struct ProgressThrottle {
    last_emit: Option<Instant>,
    last_percent: Option<u64>,
}

impl ProgressThrottle {
    const fn new() -> Self {
        Self {
            last_emit: None,
            last_percent: None,
        }
    }

    fn should_emit(&mut self, now: Instant, downloaded: u64, total: Option<u64>) -> bool {
        let percent = total
            .filter(|&len| len > 0)
            .map(|len| downloaded.saturating_mul(100).saturating_div(len).min(100));
        let percent_changed = percent.is_some() && percent != self.last_percent;
        let interval_elapsed = self
            .last_emit
            .is_none_or(|prev| now.saturating_duration_since(prev) >= PROGRESS_EMIT_MIN_INTERVAL);
        if percent_changed || interval_elapsed {
            self.last_emit = Some(now);
            self.last_percent = percent;
            return true;
        }
        false
    }
}

/// Pure packaging-eligibility check across desktop OSes and distribution formats.
pub fn detect_auto_update_eligibility(env: UpdateRuntimeEnv) -> DesktopUpdateEligibility {
    if env.is_portable {
        return DesktopUpdateEligibility {
            can_auto_update: false,
            unavailable_reason: Some("portable".to_string()),
        };
    }
    if env.is_debug_build {
        return DesktopUpdateEligibility {
            can_auto_update: false,
            unavailable_reason: Some("dev_build".to_string()),
        };
    }
    match env.package_kind {
        DesktopPackageKind::MacOsBundle
        | DesktopPackageKind::WindowsInstaller
        | DesktopPackageKind::LinuxAppImage => DesktopUpdateEligibility {
            can_auto_update: true,
            unavailable_reason: None,
        },
        DesktopPackageKind::LinuxDistroPackage => DesktopUpdateEligibility {
            can_auto_update: false,
            unavailable_reason: Some("linux_package".to_string()),
        },
        DesktopPackageKind::MacOsTranslocated | DesktopPackageKind::MacOsReadOnlyBundle => {
            DesktopUpdateEligibility {
                can_auto_update: false,
                unavailable_reason: Some("read_only_bundle".to_string()),
            }
        }
        DesktopPackageKind::MacOsNonBundle => DesktopUpdateEligibility {
            can_auto_update: false,
            unavailable_reason: Some("dev_build".to_string()),
        },
    }
}

/// Classifies a macOS executable path into bundle / translocated / read-only / non-bundle.
///
/// `is_read_only_fs` reflects a read-only filesystem (e.g. a mounted DMG under `/Volumes`), NOT
/// standard user permissions on `/Applications` (where `tauri-plugin-updater` elevates cleanly).
#[cfg(any(test, target_os = "macos"))]
pub fn classify_macos_bundle_path(exe_path: &Path, is_read_only_fs: bool) -> DesktopPackageKind {
    if exe_path
        .components()
        .any(|c| c.as_os_str() == OsStr::new("AppTranslocation"))
    {
        return DesktopPackageKind::MacOsTranslocated;
    }
    if resolve_macos_bundle_parent(exe_path).is_none() {
        return DesktopPackageKind::MacOsNonBundle;
    }
    if is_read_only_fs {
        return DesktopPackageKind::MacOsReadOnlyBundle;
    }
    DesktopPackageKind::MacOsBundle
}

#[cfg(any(test, target_os = "macos"))]
fn resolve_macos_bundle_parent(exe_path: &Path) -> Option<PathBuf> {
    let macos_dir = exe_path.parent()?;
    if macos_dir.file_name() != Some(OsStr::new("MacOS")) {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name() != Some(OsStr::new("Contents")) {
        return None;
    }
    let bundle_dir = contents_dir.parent()?;
    if bundle_dir.extension() != Some(OsStr::new("app")) {
        return None;
    }
    bundle_dir.parent().map(Path::to_path_buf)
}

/// Returns `true` strictly for read-only filesystem errors (`EROFS`), treating `PermissionDenied`
/// on `/Applications` as updatable because `tauri-plugin-updater` supports admin elevation.
#[cfg(any(test, target_os = "macos"))]
fn is_read_only_io_error(err: &std::io::Error) -> bool {
    const EROFS: i32 = 30;
    err.kind() == std::io::ErrorKind::ReadOnlyFilesystem || err.raw_os_error() == Some(EROFS)
}

#[cfg(target_os = "macos")]
fn is_read_only_filesystem(dir: &Path) -> bool {
    let probe = dir.join(format!(".gt-updater-probe-{}", std::process::id()));
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            false
        }
        Err(err) => {
            is_read_only_io_error(&err)
                || (dir.starts_with("/Volumes")
                    && err.kind() == std::io::ErrorKind::PermissionDenied)
        }
    }
}

fn detect_current_package_kind() -> DesktopPackageKind {
    static CACHED_KIND: OnceLock<DesktopPackageKind> = OnceLock::new();
    *CACHED_KIND.get_or_init(|| {
        #[cfg(target_os = "macos")]
        {
            let Ok(exe_path) = std::env::current_exe() else {
                return DesktopPackageKind::MacOsNonBundle;
            };
            if exe_path
                .components()
                .any(|c| c.as_os_str() == OsStr::new("AppTranslocation"))
            {
                return DesktopPackageKind::MacOsTranslocated;
            }
            let Some(parent) = resolve_macos_bundle_parent(&exe_path) else {
                return DesktopPackageKind::MacOsNonBundle;
            };
            let read_only = is_read_only_filesystem(&parent);
            classify_macos_bundle_path(&exe_path, read_only)
        }
        #[cfg(target_os = "linux")]
        {
            let has_appimage = std::env::var_os("APPIMAGE")
                .is_some_and(|val| !val.is_empty() && Path::new(&val).is_file());
            if has_appimage {
                DesktopPackageKind::LinuxAppImage
            } else {
                DesktopPackageKind::LinuxDistroPackage
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        {
            DesktopPackageKind::WindowsInstaller
        }
    })
}

fn current_eligibility(storage: &DesktopStorage) -> DesktopUpdateEligibility {
    let is_portable = storage.is_portable() || portable::has_portable_marker_beside_exe();
    detect_auto_update_eligibility(UpdateRuntimeEnv {
        package_kind: detect_current_package_kind(),
        is_portable,
        is_debug_build: cfg!(debug_assertions),
    })
}

async fn check_single_endpoint<R: Runtime>(
    app: &AppHandle<R>,
    endpoint_url: &str,
) -> Result<Option<Update>, String> {
    let parsed_url = url::Url::parse(endpoint_url)
        .map_err(|err| format!("Invalid updater endpoint URL {endpoint_url}: {err}"))?;
    let updater = app
        .updater_builder()
        .timeout(UPDATER_CHECK_TIMEOUT)
        .endpoints(vec![parsed_url])
        .map_err(|err| format!("Failed to configure updater endpoint: {err}"))?
        .build()
        .map_err(|err| format!("Failed to initialize desktop updater: {err}"))?;
    updater
        .check()
        .await
        .map_err(|err| format!("Failed to check for desktop updates: {err}"))
}

fn select_higher_version<T>(
    stable: Option<T>,
    beta: Option<T>,
    version_of: impl Fn(&T) -> &str,
) -> Option<T> {
    match (stable, beta) {
        (Some(s), Some(b)) => {
            if compare_semver_versions(version_of(&b), version_of(&s))
                == Some(std::cmp::Ordering::Greater)
            {
                Some(b)
            } else {
                Some(s)
            }
        }
        (Some(s), None) => Some(s),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    }
}

async fn fetch_available_update<R: Runtime>(
    app: &AppHandle<R>,
    channel: UpdateChannel,
) -> Result<Option<Update>, String> {
    match channel {
        UpdateChannel::Stable => check_single_endpoint(app, STABLE_UPDATER_ENDPOINT).await,
        UpdateChannel::Beta => {
            let (stable_res, beta_res) = tokio::join!(
                check_single_endpoint(app, STABLE_UPDATER_ENDPOINT),
                check_single_endpoint(app, BETA_UPDATER_ENDPOINT),
            );
            match (stable_res, beta_res) {
                (Ok(stable_opt), Ok(beta_opt)) => {
                    Ok(select_higher_version(stable_opt, beta_opt, |u| &u.version))
                }
                (Ok(stable_opt), Err(_)) => Ok(stable_opt),
                (Err(_), Ok(beta_opt)) => Ok(beta_opt),
                (Err(stable_err), Err(_)) => Err(stable_err),
            }
        }
    }
}

async fn download_with_progress(
    update: &Update,
    on_progress: &Channel<DesktopUpdateProgress>,
) -> Result<Vec<u8>, String> {
    let version = update.version.clone();
    let mut started = false;
    let mut throttle = ProgressThrottle::new();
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
                if throttle.should_emit(Instant::now(), total, content_length) {
                    let _ = on_progress.send(DesktopUpdateProgress::Progress {
                        chunk_length,
                        downloaded_bytes: total,
                        content_length,
                    });
                }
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
    current_eligibility(storage.inner())
}

/// Checks the configured updater channel endpoint (`latest.json` or `beta.json`) for a signed update.
#[tauri::command]
pub async fn check_desktop_update<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, Arc<DesktopStorage>>,
    updater_state: State<'_, Arc<DesktopUpdaterState>>,
    channel: Option<UpdateChannel>,
) -> Result<DesktopUpdateInfo, String> {
    let target_channel = channel.unwrap_or_default();
    let current_version = app.package_info().version.to_string();
    let eligibility = current_eligibility(storage.inner());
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

    let Some(update) = fetch_available_update(&app, target_channel).await? else {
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
    *updater_state.pending_update.lock().await = Some((target_channel, update));
    Ok(info)
}

/// Downloads, cryptographically verifies, and prepares/installs the pending desktop update.
///
/// On macOS and Linux, replaces the application bundle in place without interrupting active audio
/// or sidecars, returning `requiresRestart: true`. On Windows, stages the verified installer bytes
/// until `relaunch_desktop_app` runs so users can save open work before the installer exits.
#[tauri::command]
pub async fn install_desktop_update<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, Arc<DesktopStorage>>,
    updater_state: State<'_, Arc<DesktopUpdaterState>>,
    on_progress: Channel<DesktopUpdateProgress>,
    channel: Option<UpdateChannel>,
) -> Result<DesktopUpdateInstallResult, String> {
    let target_channel = channel.unwrap_or_default();
    let eligibility = current_eligibility(storage.inner());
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

    let cached = updater_state
        .pending_update
        .lock()
        .await
        .take()
        .and_then(|(cached_channel, update)| (cached_channel == target_channel).then_some(update));
    let update = match cached {
        Some(found) => found,
        None => fetch_available_update(&app, target_channel)
            .await?
            .ok_or_else(|| "No newer desktop update is available.".to_string())?,
    };

    let version = update.version.clone();
    let bytes = match download_with_progress(&update, &on_progress).await {
        Ok(bytes) => bytes,
        Err(err) => {
            *updater_state.pending_update.lock().await = Some((target_channel, update));
            return Err(err);
        }
    };

    if cfg!(target_os = "windows") {
        *updater_state.staged_windows_update.lock().await =
            Some(StagedWindowsUpdate { update, bytes });
    } else {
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
    if updater_state.is_installing.load(Ordering::Acquire) {
        return Err("Cannot restart while an update download is still in progress.".to_string());
    }

    mcp::shutdown(&app);
    live_rig.stop();
    core_audio.stop();
    tracks_mgr.stop();
    jam_mgr.stop(true);
    play_along_capture.stop();
    recording_manager.cancel_all();
    sync_mgr.shutdown();
    tone3000_mgr.cancel_sign_in();

    let staged = updater_state.staged_windows_update.lock().await.take();
    if let Some(staged_windows) = staged {
        let outcome = tauri::async_runtime::spawn_blocking(move || {
            let res = staged_windows.update.install(&staged_windows.bytes);
            match res {
                Ok(()) => Ok(()),
                Err(err) => Err(Box::new((
                    staged_windows,
                    format!("Failed to launch Windows update installer: {err}"),
                ))),
            }
        })
        .await
        .map_err(|err| format!("Windows update installer task failed: {err}"))?;

        if let Err(boxed) = outcome {
            let (preserved, msg) = *boxed;
            *updater_state.staged_windows_update.lock().await = Some(preserved);
            return Err(msg);
        }
        return Ok(());
    }

    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eligibility_blocks_portable_linux_packages_dev_and_readonly_macos_bundles() {
        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::WindowsInstaller,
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
                package_kind: DesktopPackageKind::MacOsBundle,
                is_portable: false,
                is_debug_build: true,
            }),
            DesktopUpdateEligibility {
                can_auto_update: false,
                unavailable_reason: Some("dev_build".to_string()),
            }
        );

        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::MacOsTranslocated,
                is_portable: false,
                is_debug_build: false,
            }),
            DesktopUpdateEligibility {
                can_auto_update: false,
                unavailable_reason: Some("read_only_bundle".to_string()),
            }
        );

        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::MacOsReadOnlyBundle,
                is_portable: false,
                is_debug_build: false,
            }),
            DesktopUpdateEligibility {
                can_auto_update: false,
                unavailable_reason: Some("read_only_bundle".to_string()),
            }
        );

        assert_eq!(
            detect_auto_update_eligibility(UpdateRuntimeEnv {
                package_kind: DesktopPackageKind::MacOsNonBundle,
                is_portable: false,
                is_debug_build: false,
            }),
            DesktopUpdateEligibility {
                can_auto_update: false,
                unavailable_reason: Some("dev_build".to_string()),
            }
        );
    }

    #[test]
    fn eligibility_allows_release_macos_windows_and_linux_appimage() {
        for kind in [
            DesktopPackageKind::MacOsBundle,
            DesktopPackageKind::WindowsInstaller,
            DesktopPackageKind::LinuxAppImage,
        ] {
            assert_eq!(
                detect_auto_update_eligibility(UpdateRuntimeEnv {
                    package_kind: kind,
                    is_portable: false,
                    is_debug_build: false,
                }),
                DesktopUpdateEligibility {
                    can_auto_update: true,
                    unavailable_reason: None,
                }
            );
        }
    }

    #[test]
    fn classifies_macos_bundle_translocation_and_readonly_paths() {
        let app_exe = Path::new("/Applications/Guitarist Tools.app/Contents/MacOS/guitarist");
        // Writable or admin-elevatable /Applications bundle (is_read_only_fs = false) -> updatable
        assert_eq!(
            classify_macos_bundle_path(app_exe, false),
            DesktopPackageKind::MacOsBundle
        );
        // Read-only mounted filesystem (is_read_only_fs = true) -> MacOsReadOnlyBundle
        assert_eq!(
            classify_macos_bundle_path(app_exe, true),
            DesktopPackageKind::MacOsReadOnlyBundle
        );

        let translocated = Path::new(
            "/private/var/folders/xx/yy/T/AppTranslocation/ABC-123/d/Guitarist Tools.app/Contents/MacOS/guitarist",
        );
        assert_eq!(
            classify_macos_bundle_path(translocated, false),
            DesktopPackageKind::MacOsTranslocated
        );

        let dmg_exe =
            Path::new("/Volumes/Guitarist Tools/Guitarist Tools.app/Contents/MacOS/guitarist");
        assert_eq!(
            classify_macos_bundle_path(dmg_exe, true),
            DesktopPackageKind::MacOsReadOnlyBundle
        );

        let cargo_exe = Path::new("/Users/dev/project/target/release/guitarist-tools-desktop");
        assert_eq!(
            classify_macos_bundle_path(cargo_exe, false),
            DesktopPackageKind::MacOsNonBundle
        );

        // EROFS is treated as read-only filesystem; PermissionDenied in /Applications is NOT
        let erofs_err = std::io::Error::from_raw_os_error(30);
        assert!(is_read_only_io_error(&erofs_err));
        let perm_err = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "admin required");
        assert!(!is_read_only_io_error(&perm_err));
    }

    #[test]
    fn progress_throttle_limits_high_frequency_chunks_while_tracking_percent_steps() {
        let mut throttle = ProgressThrottle::new();
        let t0 = Instant::now();
        assert!(throttle.should_emit(t0, 100, Some(100_000)));
        // Same 0% and within 60ms -> throttled
        assert!(!throttle.should_emit(t0 + Duration::from_millis(10), 200, Some(100_000)));
        // Integer percent moved from 0% -> 1% -> emits even within 60ms
        assert!(throttle.should_emit(t0 + Duration::from_millis(20), 1_000, Some(100_000)));
        // Same 1% after 65ms -> emits because interval elapsed
        assert!(throttle.should_emit(t0 + Duration::from_millis(85), 1_100, Some(100_000)));
    }

    #[test]
    fn tauri_config_enables_updater_artifacts_pubkey_and_github_endpoint() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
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

    #[test]
    fn compares_semver_versions_with_prerelease_precedence() {
        use std::cmp::Ordering;
        assert_eq!(
            compare_semver_versions("v2.41.0-beta.1", "2.40.0"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_semver_versions("2.41.0-beta.2", "2.41.0-beta.1"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_semver_versions("2.41.0-beta.10", "2.41.0-beta.2"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_semver_versions("2.41.0", "2.41.0-beta.10"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_semver_versions("2.41.0-rc.1", "2.41.0-beta.99"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_semver_versions("2.41.0-beta.1", "2.41.0-beta.1"),
            Some(Ordering::Equal)
        );
        assert_eq!(compare_semver_versions("beta-channel", "2.40.0"), None);
    }

    #[test]
    fn selects_higher_update_and_prefers_stable_on_tie() {
        assert_eq!(
            select_higher_version(Some("2.40.0"), Some("2.41.0-beta.1"), |s| s),
            Some("2.41.0-beta.1")
        );
        assert_eq!(
            select_higher_version(Some("2.41.0"), Some("2.41.0-beta.2"), |s| s),
            Some("2.41.0")
        );
        assert_eq!(
            select_higher_version(Some("2.41.0"), Some("2.41.0"), |s| s),
            Some("2.41.0")
        );
        assert_eq!(
            select_higher_version(Some("2.40.0"), None::<&str>, |s| s),
            Some("2.40.0")
        );
        assert_eq!(
            select_higher_version(None::<&str>, Some("2.41.0-beta.1"), |s| s),
            Some("2.41.0-beta.1")
        );
    }

    #[test]
    fn serializes_update_channel_lowercase() {
        assert_eq!(
            serde_json::to_string(&UpdateChannel::Stable).unwrap(),
            "\"stable\""
        );
        assert_eq!(
            serde_json::to_string(&UpdateChannel::Beta).unwrap(),
            "\"beta\""
        );
        assert_eq!(
            serde_json::from_str::<UpdateChannel>("\"beta\"").unwrap(),
            UpdateChannel::Beta
        );
    }
}
