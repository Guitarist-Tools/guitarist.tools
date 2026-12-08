//! Resolution of bundled standalone sidecar binaries (`ffmpeg`, `ffprobe`).
//!
//! Search precedence:
//!   1. Bundled app resources (`<resource_dir>/sidecars/`)
//!   2. Local dev checkout (`<manifest_dir>/sidecars/`)
//!   3. App-managed data directory (`<app_data_dir>/bin/`)
//!   4. System `PATH` fallback

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use tauri::{AppHandle, Manager};

use crate::python_env;
use crate::storage::DesktopStorage;

#[cfg_attr(
    not(target_os = "windows"),
    allow(clippy::missing_const_for_fn, clippy::needless_pass_by_ref_mut)
)]
fn apply_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

/// Returns the platform-appropriate executable filename (appending `.exe` on Windows).
pub fn binary_filename(base_name: &str) -> String {
    if cfg!(target_os = "windows") && !base_name.to_ascii_lowercase().ends_with(".exe") {
        format!("{base_name}.exe")
    } else {
        base_name.to_string()
    }
}

/// Returns candidate directories containing bundled or app-managed sidecar binaries, highest priority first.
pub fn sidecar_search_dirs(app: &AppHandle, storage: &DesktopStorage) -> Vec<PathBuf> {
    let mut dirs = Vec::new();

    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("sidecars");
        if bundled.is_dir() {
            dirs.push(bundled);
        }
    }

    let dev_sidecars = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("sidecars");
    if dev_sidecars.is_dir() && !dirs.iter().any(|d| d == &dev_sidecars) {
        dirs.push(dev_sidecars);
    }

    let app_bin = storage.data_dir().join("bin");
    if app_bin.is_dir() {
        dirs.push(app_bin);
    }

    dirs
}

/// Resolves a sidecar executable (e.g. `ffmpeg`, `ffprobe`, `llama-server`) from bundled resources
/// or app-local bin directories before falling back to system PATH.
pub fn resolve_bundled_sidecar(
    app: &AppHandle,
    storage: &DesktopStorage,
    base_name: &str,
) -> Option<PathBuf> {
    let bin_name = binary_filename(base_name);
    for dir in sidecar_search_dirs(app, storage) {
        let candidate = dir.join(&bin_name);
        if is_valid_binary(&candidate) {
            return Some(candidate);
        }
    }
    None
}

/// Prepends any discovered bundled sidecar directories to an existing PATH string.
pub fn prepend_sidecar_dirs_to_path(base_path: &str, dirs: &[PathBuf]) -> String {
    let sep = if cfg!(target_os = "windows") {
        ';'
    } else {
        ':'
    };
    let mut parts: Vec<String> = Vec::new();
    for dir in dirs {
        let rendered = dir.to_string_lossy().to_string();
        if !rendered.is_empty() && !parts.iter().any(|p| p.eq_ignore_ascii_case(&rendered)) {
            parts.push(rendered);
        }
    }
    if !base_path.is_empty() {
        parts.push(base_path.to_string());
    }
    parts.join(&sep.to_string())
}

/// Returns candidate sidecar directories whose bundled `ffmpeg`/`ffprobe` binaries (if present)
/// actually execute.
///
/// Skipping directories containing non-executable or incompatible static binaries prevents them
/// from shadowing a working system `/usr/bin/ffmpeg` or `/usr/bin/ffprobe` when prepended to `PATH`.
pub fn runnable_sidecar_search_dirs(app: &AppHandle, storage: &DesktopStorage) -> Vec<PathBuf> {
    let ffmpeg_name = binary_filename("ffmpeg");
    let ffprobe_name = binary_filename("ffprobe");
    sidecar_search_dirs(app, storage)
        .into_iter()
        .filter(|dir| {
            for bin_name in [&ffmpeg_name, &ffprobe_name] {
                let bundled = dir.join(bin_name);
                if bundled.exists() && !is_runnable_sidecar(&bundled) {
                    return false;
                }
            }
            true
        })
        .collect()
}

/// Returns true when the given path points to a readable, non-empty executable file.
pub fn is_valid_binary(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    let non_empty_file = meta.is_file() && meta.len() > 0;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        non_empty_file && (meta.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        non_empty_file
    }
}

/// Verifies a bundled `ffmpeg`/`ffprobe` binary is executable and exits 0 on `-version`.
pub fn is_runnable_sidecar(path: &Path) -> bool {
    if !is_valid_binary(path) {
        return false;
    }
    let mut cmd = Command::new(path);
    python_env::sanitize(&mut cmd);
    cmd.arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    cmd.status().is_ok_and(|s| s.success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepends_sidecar_dirs_before_existing_path() {
        let dirs = vec![PathBuf::from("/app/sidecars"), PathBuf::from("/app/bin")];
        let joined = prepend_sidecar_dirs_to_path("/usr/bin:/bin", &dirs);
        let sep = if cfg!(target_os = "windows") {
            ';'
        } else {
            ':'
        };
        assert_eq!(
            joined,
            format!("/app/sidecars{sep}/app/bin{sep}/usr/bin:/bin")
        );
    }

    #[test]
    fn binary_filename_respects_platform() {
        let name = binary_filename("ffmpeg");
        #[cfg(target_os = "windows")]
        assert_eq!(name, "ffmpeg.exe");
        #[cfg(not(target_os = "windows"))]
        assert_eq!(name, "ffmpeg");
    }

    #[cfg(unix)]
    #[test]
    fn is_valid_binary_requires_executable_bit_on_unix() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!(
            "guitarist-sidecar-perm-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let bin = dir.join("ffmpeg");
        std::fs::write(&bin, b"#!/bin/sh\nexit 0\n").expect("write stub");
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o644)).expect("chmod 644");
        assert!(
            !is_valid_binary(&bin),
            "non-executable file must be rejected"
        );

        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
        assert!(is_valid_binary(&bin), "executable file must be accepted");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
