//! Portable distribution mode for desktop builds (primarily Windows ZIP archives).
//!
//! When a `portable.txt` marker file sits next to the executable (or `GUITARIST_TOOLS_PORTABLE=1`
//! is set), all Tauri app directories — config, desktop storage (`practice.json`,
//! `tab-library.json`, `tracks/`, `models_cache/`, `runtime/`), `WebView2` user data, caches,
//! and logs — are redirected into a self-contained `data/` folder beside the executable.

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

use tauri::utils::config::{AppDirectoriesOverride, AppDirectoryOverrides};

/// Marker filename shipped beside the executable in portable ZIP distributions.
pub const PORTABLE_MARKER_FILE: &str = "portable.txt";

/// Optional environment variable to explicitly enable (`1`/`true`/`on`) or disable
/// (`0`/`false`/`off`) portable mode regardless of the marker file.
pub const PORTABLE_ENV_VAR: &str = "GUITARIST_TOOLS_PORTABLE";

/// Relative subdirectory beside the executable holding all portable user data.
pub const PORTABLE_DATA_SUBDIR: &str = "data";

/// Relative subdirectory for `WebView2` / `WebKitGTK` local profile data.
pub const PORTABLE_WEBVIEW_SUBDIR: &str = "data/webview";

/// Relative subdirectory for portable caches.
pub const PORTABLE_CACHES_SUBDIR: &str = "data/caches";

/// Relative subdirectory for portable logs.
pub const PORTABLE_LOGS_SUBDIR: &str = "data/logs";

/// Detects portable mode for the running executable and applies Tauri's
/// `app_directories_override` when active and writable.
///
/// Returns `true` when portable mode is enabled for this launch.
pub fn configure_context<R: tauri::Runtime>(context: &mut tauri::Context<R>) -> bool {
    let Ok(exe_path) = std::env::current_exe() else {
        return false;
    };
    let Some(base_dir) = resolve_portable_base_dir(&exe_path) else {
        return false;
    };
    let env_override = std::env::var(PORTABLE_ENV_VAR).ok();
    if !should_enable_portable(&base_dir, env_override.as_deref()) {
        return false;
    }

    let data_dir = base_dir.join(PORTABLE_DATA_SUBDIR);
    if !is_dir_writable(&data_dir) {
        eprintln!(
            "Portable mode requested via `{}` but `{}` is not writable; falling back to OS app directories.",
            base_dir.display(),
            data_dir.display()
        );
        return false;
    }

    context.config_mut().app.app_directories_override = Some(build_app_directories_override());
    true
}

/// Builds the Tauri `AppDirectoriesOverride` mapping all app directories under `./data`.
///
/// Uses dedicated subdirectories inside `data/` (never `./`) so `WebView` scopes and user data
/// stay cleanly isolated from the executable and bundled sidecars.
pub fn build_app_directories_override() -> AppDirectoriesOverride {
    AppDirectoriesOverride::Directories(AppDirectoryOverrides {
        config: Some(PathBuf::from(PORTABLE_DATA_SUBDIR)),
        data: Some(PathBuf::from(PORTABLE_DATA_SUBDIR)),
        local_data: Some(PathBuf::from(PORTABLE_WEBVIEW_SUBDIR)),
        cache: Some(PathBuf::from(PORTABLE_CACHES_SUBDIR)),
        log: Some(PathBuf::from(PORTABLE_LOGS_SUBDIR)),
    })
}

/// Resolves the directory against which portable markers and relative overrides are anchored.
///
/// Matches Tauri's `app_binary_dir()` convention: the executable's parent directory on Windows
/// and Linux, or the parent of the `.app` bundle on macOS.
pub fn resolve_portable_base_dir(exe_path: &Path) -> Option<PathBuf> {
    let exe_dir = exe_path.parent()?;
    if let Some(bundle_parent) = macos_bundle_parent(exe_dir) {
        return Some(bundle_parent);
    }
    Some(exe_dir.to_path_buf())
}

/// Decides whether portable mode should activate for `base_dir` given an optional env override.
pub fn should_enable_portable(base_dir: &Path, env_override: Option<&str>) -> bool {
    if let Some(explicit) = env_override.and_then(parse_env_bool) {
        return explicit;
    }
    base_dir.join(PORTABLE_MARKER_FILE).is_file()
}

/// Returns `true` when the running executable sits beside a `portable.txt` marker file
/// (or has `GUITARIST_TOOLS_PORTABLE` explicitly enabled), even if the data directory was read-only.
#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub fn has_portable_marker_beside_exe() -> bool {
    let Ok(exe_path) = std::env::current_exe() else {
        return false;
    };
    let Some(base_dir) = resolve_portable_base_dir(&exe_path) else {
        return false;
    };
    let env_override = std::env::var(PORTABLE_ENV_VAR).ok();
    should_enable_portable(&base_dir, env_override.as_deref())
}

fn parse_env_bool(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Some(true),
        "0" | "false" | "no" | "off" => Some(false),
        _ => None,
    }
}

fn macos_bundle_parent(exe_dir: &Path) -> Option<PathBuf> {
    if exe_dir.file_name() != Some(OsStr::new("MacOS")) {
        return None;
    }
    let contents_dir = exe_dir.parent()?;
    if contents_dir.file_name() != Some(OsStr::new("Contents")) {
        return None;
    }
    let bundle_dir = contents_dir.parent()?;
    if bundle_dir.extension() != Some(OsStr::new("app")) {
        return None;
    }
    bundle_dir.parent().map(Path::to_path_buf)
}

fn is_dir_writable(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".gt-portable-probe-{}", std::process::id()));
    let write_ok = fs::write(&probe, b"").is_ok();
    let _ = fs::remove_file(&probe);
    write_ok
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "gt_portable_test_{label}_{}_{nanos}",
            std::process::id()
        ))
    }

    #[test]
    fn enables_portable_mode_when_marker_file_exists_and_honors_env_overrides() {
        let root = temp_dir("marker");
        fs::create_dir_all(&root).unwrap();

        assert!(!should_enable_portable(&root, None));
        assert!(should_enable_portable(&root, Some("1")));
        assert!(should_enable_portable(&root, Some("true")));

        fs::write(root.join(PORTABLE_MARKER_FILE), "portable mode\n").unwrap();
        assert!(should_enable_portable(&root, None));
        assert!(should_enable_portable(&root, Some("invalid-value")));
        assert!(!should_enable_portable(&root, Some("0")));
        assert!(!should_enable_portable(&root, Some("false")));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn builds_isolated_data_subdirectories_override() {
        let override_cfg = build_app_directories_override();
        let AppDirectoriesOverride::Directories(dirs) = override_cfg else {
            panic!("expected per-directory portable overrides");
        };

        assert_eq!(dirs.config, Some(PathBuf::from(PORTABLE_DATA_SUBDIR)));
        assert_eq!(dirs.data, Some(PathBuf::from(PORTABLE_DATA_SUBDIR)));
        assert_eq!(
            dirs.local_data,
            Some(PathBuf::from(PORTABLE_WEBVIEW_SUBDIR))
        );
        assert_eq!(dirs.cache, Some(PathBuf::from(PORTABLE_CACHES_SUBDIR)));
        assert_eq!(dirs.log, Some(PathBuf::from(PORTABLE_LOGS_SUBDIR)));
    }

    #[test]
    fn resolves_base_dir_for_plain_executables_and_macos_bundles() {
        let win_like = Path::new("/apps/GuitaristTools/Guitarist Tools.exe");
        assert_eq!(
            resolve_portable_base_dir(win_like),
            Some(PathBuf::from("/apps/GuitaristTools"))
        );

        let mac_bundle = Path::new("/Volumes/USB/Guitarist Tools.app/Contents/MacOS/guitarist");
        assert_eq!(
            resolve_portable_base_dir(mac_bundle),
            Some(PathBuf::from("/Volumes/USB"))
        );
    }

    #[test]
    fn verifies_writable_directory_and_cleans_up_probe_file() {
        let root = temp_dir("writable");
        let data_dir = root.join(PORTABLE_DATA_SUBDIR);

        assert!(is_dir_writable(&data_dir));
        assert!(data_dir.is_dir());
        let remaining: Vec<_> = fs::read_dir(&data_dir).unwrap().flatten().collect();
        assert!(remaining.is_empty(), "probe file should be cleaned up");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn windows_portable_packager_uses_valid_powershell_zip_invocation() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let script = fs::read_to_string(
            manifest_dir
                .parent()
                .expect("repo root")
                .join("scripts/package-windows-portable.mjs"),
        )
        .expect("reads scripts/package-windows-portable.mjs");

        assert!(
            script.contains("System.IO.Compression.FileSystem")
                && script.contains("System.IO.Compression,"),
            "package-windows-portable.mjs must load both System.IO.Compression and System.IO.Compression.FileSystem"
        );
        let call_start = script
            .find("CreateFromDirectory(")
            .expect("finds CreateFromDirectory invocation");
        let after_start = script.get(call_start..).expect("valid UTF-8 slice");
        let call_end = after_start
            .find(')')
            .expect("finds closing paren for CreateFromDirectory");
        let call_expr = after_start.get(..=call_end).expect("valid UTF-8 slice");
        assert!(
            !call_expr.contains(';'),
            "CreateFromDirectory arguments must not contain semicolons: {call_expr}"
        );
        assert!(call_expr.contains("$env:PORTABLE_STAGE_ROOT"));
        assert!(call_expr.contains("$env:PORTABLE_ZIP_OUT"));
        assert!(call_expr.contains("[System.IO.Compression.CompressionLevel]::Optimal"));
        assert!(call_expr.contains("$false"));
    }
}
