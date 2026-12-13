//! Linux `AppImage` host-environment isolation for launching external host tools
//! (`xdg-open` / `gio open`) and isolating bundled `GStreamer` plugins/registry
//! from host libraries.

use std::path::PathBuf;

/// Environment variables injected or overwritten by AppImage `AppRun` that
/// poison external host tools (such as `/bin/sh`, `kde-open`, or browsers)
/// with bundled Ubuntu libraries and runtime paths.
const APPIMAGE_REMOVE_KEYS: &[&str] = &[
    "APPDIR",
    "APPIMAGE",
    "ARGV0",
    "OWD",
    "QT_PLUGIN_PATH",
    "QT_QPA_PLATFORM_PLUGIN_PATH",
    "QML2_IMPORT_PATH",
    "GTK_PATH",
    "GTK_IM_MODULE_FILE",
    "GTK_EXE_PREFIX",
    "GTK_DATA_PREFIX",
    "GDK_PIXBUF_MODULE_FILE",
    "GDK_PIXBUF_MODULEDIR",
    "GIO_MODULE_DIR",
    "GIO_EXTRA_MODULES",
    "GSETTINGS_SCHEMA_DIR",
    "GST_PLUGIN_PATH",
    "GST_PLUGIN_PATH_1_0",
    "GST_PLUGIN_SYSTEM_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0",
    "GST_PLUGIN_SCANNER",
    "GST_PLUGIN_SCANNER_1_0",
    "GST_REGISTRY",
    "GST_REGISTRY_1_0",
    "PYTHONHOME",
    "PYTHONPATH",
    "PERLLIB",
    "PERL5LIB",
    "WEBKIT_DISABLE_DMABUF_RENDERER",
];

/// Colon-separated path variables from which `$APPDIR`-prefixed entries should
/// be stripped (preserving any user-configured host paths).
const APPIMAGE_PATH_LIST_KEYS: &[&str] = &[
    "LD_LIBRARY_PATH",
    "LD_PRELOAD",
    "PATH",
    "XDG_DATA_DIRS",
    "XDG_CONFIG_DIRS",
];

fn path_belongs_to_appdir(entry: &str, appdir: &str) -> bool {
    let trimmed = entry.trim();
    if trimmed.is_empty() {
        return false;
    }
    let normalized_appdir = appdir.trim_end_matches('/');
    if normalized_appdir.is_empty() {
        return false;
    }
    if trimmed == normalized_appdir {
        return true;
    }
    trimmed
        .strip_prefix(normalized_appdir)
        .is_some_and(|rest| rest.starts_with('/'))
}

fn strip_appdir_entries(value: &str, appdir: &str) -> Option<String> {
    let kept: Vec<&str> = value
        .split(':')
        .filter(|segment| !segment.is_empty() && !path_belongs_to_appdir(segment, appdir))
        .collect();
    if kept.is_empty() {
        None
    } else {
        Some(kept.join(":"))
    }
}

/// Returns a host-safe copy of `entries` with AppImage-injected library paths,
/// runtime plugin variables, and `$APPDIR`-prefixed segments removed.
#[must_use]
pub fn sanitize_appimage_env(entries: &[(String, String)], appdir: &str) -> Vec<(String, String)> {
    let normalized_appdir = appdir.trim_end_matches('/');
    if normalized_appdir.is_empty() {
        return entries.to_vec();
    }

    let mut out = Vec::with_capacity(entries.len());
    for (key, value) in entries {
        if APPIMAGE_REMOVE_KEYS.contains(&key.as_str()) {
            continue;
        }
        if APPIMAGE_PATH_LIST_KEYS.contains(&key.as_str()) {
            if let Some(cleaned) = strip_appdir_entries(value, normalized_appdir) {
                out.push((key.clone(), cleaned));
            }
            continue;
        }
        out.push((key.clone(), value.clone()));
    }
    out
}

/// Picks a writable host working directory (`OWD` saved by AppImage, falling
/// back to `HOME`) so child host commands never run with CWD inside read-only
/// `$APPDIR/usr`.
#[must_use]
pub fn resolve_host_working_dir(owd: Option<&str>, home: Option<&str>) -> Option<PathBuf> {
    for candidate in [owd, home].into_iter().flatten() {
        let trimmed = candidate.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    None
}

/// Builds the isolated `GStreamer` registry path for Linux `AppImage` runs so
/// `WebKitGTK` never reads or poisons the host distro's `GStreamer` registry.
#[must_use]
pub fn resolve_appimage_gst_registry_path(
    xdg_cache_home: Option<&str>,
    home: Option<&str>,
) -> Option<PathBuf> {
    let cache_root = xdg_cache_home
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            home.map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|h| PathBuf::from(h).join(".cache"))
        })?;
    Some(
        cache_root
            .join("tools.guitarist.studio")
            .join("gstreamer-1.0-appimage-registry.bin"),
    )
}

/// Configures `GStreamer` environment variables once at startup when running
/// inside a Linux `AppImage` so `WebKitGTK` uses only bundled `GStreamer` plugins
/// and an isolated registry rather than dlopening incompatible host plugins.
#[cfg(target_os = "linux")]
pub fn configure_linux_appimage_gstreamer() {
    let Ok(appdir_raw) = std::env::var("APPDIR") else {
        return;
    };
    let appdir_trimmed = appdir_raw.trim();
    if appdir_trimmed.is_empty() {
        return;
    }
    let appdir = PathBuf::from(appdir_trimmed);

    let plugin_candidates = [
        appdir.join("usr/lib/gstreamer-1.0"),
        appdir.join("usr/lib/x86_64-linux-gnu/gstreamer-1.0"),
        appdir.join("usr/lib/aarch64-linux-gnu/gstreamer-1.0"),
    ];
    if let Some(plugin_dir) = plugin_candidates.into_iter().find(|p| p.is_dir()) {
        // SAFETY: Called once at the very start of `run()` before any background threads
        // or WebKitGTK child processes are spawned.
        unsafe {
            std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", &plugin_dir);
            std::env::set_var("GST_PLUGIN_PATH_1_0", &plugin_dir);
            std::env::remove_var("GST_PLUGIN_SYSTEM_PATH");
            std::env::remove_var("GST_PLUGIN_PATH");
        }
    }

    let scanner_candidates = [
        appdir.join("usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner"),
        appdir.join("usr/libexec/gstreamer-1.0/gst-plugin-scanner"),
        appdir.join("usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner"),
        appdir.join("usr/lib/aarch64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner"),
    ];
    if let Some(scanner) = scanner_candidates.into_iter().find(|p| p.is_file()) {
        // SAFETY: Called once at the very start of `run()` before any background threads
        // or WebKitGTK child processes are spawned.
        unsafe {
            std::env::set_var("GST_PLUGIN_SCANNER_1_0", &scanner);
        }
    }

    let xdg_cache = std::env::var("XDG_CACHE_HOME").ok();
    let home = std::env::var("HOME").ok();
    if let Some(registry_path) =
        resolve_appimage_gst_registry_path(xdg_cache.as_deref(), home.as_deref())
    {
        if let Some(parent) = registry_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        // SAFETY: Called once at the very start of `run()` before any background threads
        // or WebKitGTK child processes are spawned.
        unsafe {
            std::env::set_var("GST_REGISTRY_1_0", &registry_path);
        }
    }
}

#[cfg(all(
    unix,
    not(target_os = "macos"),
    not(target_os = "ios"),
    not(target_os = "android")
))]
pub fn configure_host_command(cmd: &mut std::process::Command) {
    let Ok(appdir) = std::env::var("APPDIR") else {
        return;
    };
    if appdir.trim().is_empty() {
        return;
    }

    let current_env: Vec<(String, String)> = std::env::vars().collect();
    let sanitized = sanitize_appimage_env(&current_env, &appdir);
    cmd.env_clear().envs(sanitized);

    let owd = std::env::var("OWD").ok();
    let home = std::env::var("HOME").ok();
    if let Some(dir) = resolve_host_working_dir(owd.as_deref(), home.as_deref())
        && dir.is_dir()
    {
        cmd.current_dir(dir);
    }
}

#[cfg(any(
    all(test, unix),
    all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    )
))]
fn spawn_child_reaper(mut child: std::process::Child) {
    let _ = std::thread::Builder::new()
        .name("linux-open-reaper".into())
        .spawn(move || {
            let _ = child.wait();
        });
}

#[cfg(any(
    all(test, unix),
    all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    )
))]
fn wait_child_briefly(
    mut child: std::process::Child,
    program: &str,
    poll_attempts: usize,
    poll_interval: std::time::Duration,
) -> Result<(), String> {
    for _ in 0..poll_attempts {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(status)) => return Err(format!("{program} exited with status {status}")),
            Ok(None) => std::thread::sleep(poll_interval),
            Err(err) => {
                spawn_child_reaper(child);
                return Err(format!("Failed checking {program} status: {err}"));
            }
        }
    }

    // If the child is still running after the brief poll window (e.g. browser foregrounded),
    // detach a reaper thread so the child PID is never left as an unreaped zombie.
    match child.try_wait() {
        Ok(Some(status)) if status.success() => Ok(()),
        Ok(Some(status)) => Err(format!("{program} exited with status {status}")),
        Ok(None) => {
            spawn_child_reaper(child);
            Ok(())
        }
        Err(err) => {
            spawn_child_reaper(child);
            Err(format!("Failed checking {program} status: {err}"))
        }
    }
}

#[cfg(all(
    unix,
    not(target_os = "macos"),
    not(target_os = "ios"),
    not(target_os = "android")
))]
fn spawn_and_wait_briefly(mut cmd: std::process::Command, program: &str) -> Result<(), String> {
    let child = cmd
        .spawn()
        .map_err(|err| format!("Could not run {program}: {err}"))?;
    wait_child_briefly(child, program, 5, std::time::Duration::from_millis(50))
}

/// Opens a URL or local path on Linux desktop using `xdg-open`, falling back to
/// `gio open`, with AppImage environment sanitization applied.
///
/// When `wait_briefly` is `true`, spawns non-blocking and polls briefly (~250ms)
/// to catch immediate linker/launch failures (e.g. exit code 127) without
/// blocking on a long-lived browser process.
#[cfg(all(
    unix,
    not(target_os = "macos"),
    not(target_os = "ios"),
    not(target_os = "android")
))]
pub fn open_linux_target(target: &std::ffi::OsStr, wait_briefly: bool) -> Result<(), String> {
    let openers: [(&str, &[&str]); 2] = [("xdg-open", &[]), ("gio", &["open"])];
    let mut last_error = String::new();

    for (program, prefix_args) in openers {
        let mut cmd = std::process::Command::new(program);
        cmd.args(prefix_args).arg(target);
        configure_host_command(&mut cmd);

        if wait_briefly {
            match spawn_and_wait_briefly(cmd, program) {
                Ok(()) => return Ok(()),
                Err(err) => last_error = err,
            }
        } else {
            match cmd.status() {
                Ok(status) if status.success() => return Ok(()),
                Ok(status) => {
                    last_error = format!("{program} exited with status {status}");
                }
                Err(err) => {
                    last_error = format!("Could not run {program}: {err}");
                }
            }
        }
    }

    Err(if last_error.is_empty() {
        "Could not launch host desktop opener (xdg-open / gio open)".to_string()
    } else {
        last_error
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_appimage_env_strips_appdir_and_preserves_host_entries() {
        let appdir = "/tmp/.mount_GuitaABC";
        let env = vec![
            ("APPDIR".to_string(), appdir.to_string()),
            (
                "APPIMAGE".to_string(),
                "/home/u/Guitarist.AppImage".to_string(),
            ),
            ("OWD".to_string(), "/home/u/music".to_string()),
            (
                "LD_LIBRARY_PATH".to_string(),
                format!("{appdir}/usr/lib:{appdir}/usr/lib/x86_64-linux-gnu:/opt/custom/lib"),
            ),
            (
                "PATH".to_string(),
                format!("{appdir}/usr/bin:/usr/local/bin:/usr/bin"),
            ),
            (
                "XDG_DATA_DIRS".to_string(),
                format!("{appdir}/usr/share:/usr/local/share:/usr/share"),
            ),
            (
                "QT_PLUGIN_PATH".to_string(),
                format!("{appdir}/usr/plugins"),
            ),
            (
                "GST_PLUGIN_SYSTEM_PATH_1_0".to_string(),
                format!("{appdir}/usr/lib/gstreamer-1.0:"),
            ),
            (
                "WEBKIT_DISABLE_DMABUF_RENDERER".to_string(),
                "1".to_string(),
            ),
            ("DISPLAY".to_string(), ":0".to_string()),
            ("HOME".to_string(), "/home/u".to_string()),
        ];

        let cleaned = sanitize_appimage_env(&env, appdir);
        let lookup = |k: &str| {
            cleaned
                .iter()
                .find(|(key, _)| key == k)
                .map(|(_, v)| v.as_str())
        };

        assert_eq!(lookup("APPDIR"), None);
        assert_eq!(lookup("APPIMAGE"), None);
        assert_eq!(lookup("OWD"), None);
        assert_eq!(lookup("QT_PLUGIN_PATH"), None);
        assert_eq!(lookup("GST_PLUGIN_SYSTEM_PATH_1_0"), None);
        assert_eq!(lookup("WEBKIT_DISABLE_DMABUF_RENDERER"), None);
        assert_eq!(lookup("LD_LIBRARY_PATH"), Some("/opt/custom/lib"));
        assert_eq!(lookup("PATH"), Some("/usr/local/bin:/usr/bin"));
        assert_eq!(lookup("XDG_DATA_DIRS"), Some("/usr/local/share:/usr/share"));
        assert_eq!(lookup("DISPLAY"), Some(":0"));
        assert_eq!(lookup("HOME"), Some("/home/u"));
    }

    #[test]
    fn sanitize_appimage_env_drops_path_list_vars_when_only_appdir_present() {
        let appdir = "/tmp/.mount_GuitaXYZ";
        let env = vec![
            ("LD_LIBRARY_PATH".to_string(), format!("{appdir}/usr/lib")),
            (
                "LD_PRELOAD".to_string(),
                format!("{appdir}/usr/lib/libfoo.so"),
            ),
        ];
        let cleaned = sanitize_appimage_env(&env, appdir);
        assert_eq!(cleaned, Vec::<(String, String)>::new());
    }

    #[test]
    fn resolve_host_working_dir_prefers_owd_then_home() {
        assert_eq!(
            resolve_host_working_dir(Some("/home/u/work"), Some("/home/u")),
            Some(PathBuf::from("/home/u/work"))
        );
        assert_eq!(
            resolve_host_working_dir(Some("  "), Some("/home/u")),
            Some(PathBuf::from("/home/u"))
        );
        assert_eq!(resolve_host_working_dir(None, None), None);
    }

    #[test]
    fn resolve_appimage_gst_registry_path_isolates_cache() {
        assert_eq!(
            resolve_appimage_gst_registry_path(Some("/xdg/cache"), Some("/home/u")),
            Some(PathBuf::from(
                "/xdg/cache/tools.guitarist.studio/gstreamer-1.0-appimage-registry.bin"
            ))
        );
        assert_eq!(
            resolve_appimage_gst_registry_path(None, Some("/home/u")),
            Some(PathBuf::from(
                "/home/u/.cache/tools.guitarist.studio/gstreamer-1.0-appimage-registry.bin"
            ))
        );
        assert_eq!(resolve_appimage_gst_registry_path(None, None), None);
    }

    #[cfg(unix)]
    #[test]
    fn wait_child_briefly_reaps_short_lived_child_without_zombie() {
        let child = std::process::Command::new("sleep")
            .arg("0.25")
            .spawn()
            .expect("spawn sleep child");
        let pid = child.id().to_string();

        // Poll briefly (<250ms) so the child is still running and gets handed off to the reaper thread.
        wait_child_briefly(child, "sleep", 2, std::time::Duration::from_millis(25))
            .expect("still-running child should return Ok(())");

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
        let mut last_stat = String::new();
        let mut reaped = false;
        while std::time::Instant::now() < deadline {
            let output = std::process::Command::new("ps")
                .args(["-o", "stat=", "-p", &pid])
                .output()
                .expect("run ps");
            let stat = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if stat.is_empty() {
                reaped = true;
                break;
            }
            last_stat = stat;
            std::thread::sleep(std::time::Duration::from_millis(30));
        }

        assert!(
            reaped,
            "child PID {pid} was not reaped cleanly (last ps stat: {last_stat:?})"
        );
    }

    #[cfg(unix)]
    #[test]
    fn wait_child_briefly_reports_immediate_nonzero_exit() {
        let child = std::process::Command::new("false")
            .spawn()
            .expect("spawn false");
        let err = wait_child_briefly(child, "false", 5, std::time::Duration::from_millis(10))
            .expect_err("nonzero child exit should return Err");
        assert!(err.contains("exited with status"), "unexpected err: {err}");
    }
}
