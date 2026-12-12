//! Native desktop `HiDPI` interface scaling (`WebviewWindow::set_zoom`) and persistence.
//!
//! Stores machine-local preferences in `config_dir/ui-scale-prefs.json` so each computer
//! keeps display-appropriate scaling even when practice data is synced across monitors,
//! while Portable Mode automatically keeps the file inside `./data/`.

use std::fs;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime, State};

use crate::storage::{DesktopStorage, atomic_write_string};

/// Minimum allowed native interface scale factor (75%).
pub const MIN_UI_SCALE: f64 = 0.75;
/// Maximum allowed native interface scale factor (150%).
pub const MAX_UI_SCALE: f64 = 1.50;
/// Default unscaled interface factor (100%).
pub const DEFAULT_UI_SCALE: f64 = 1.0;
/// Discrete step size (5%) matching presets, stepper buttons, shortcuts, and scrollwheel zoom.
pub const UI_SCALE_STEP: f64 = 0.05;

const UI_SCALE_PREFS_FILE: &str = "ui-scale-prefs.json";

const fn default_ui_scale() -> f64 {
    DEFAULT_UI_SCALE
}

const fn default_wheel_zoom_enabled() -> bool {
    true
}

/// Persisted desktop interface scale preferences.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedUiScalePrefs {
    #[serde(default = "default_ui_scale")]
    pub ui_scale: f64,
    #[serde(default = "default_wheel_zoom_enabled")]
    pub wheel_zoom_enabled: bool,
}

impl Default for PersistedUiScalePrefs {
    fn default() -> Self {
        Self {
            ui_scale: DEFAULT_UI_SCALE,
            wheel_zoom_enabled: true,
        }
    }
}

impl PersistedUiScalePrefs {
    /// Returns a copy with `ui_scale` snapped and clamped to the safe desktop range.
    pub fn sanitized(self) -> Self {
        Self {
            ui_scale: clamp_ui_scale(self.ui_scale),
            wheel_zoom_enabled: self.wheel_zoom_enabled,
        }
    }
}

/// Snaps a raw zoom factor to the nearest 5% increment and clamps it to `[0.75, 1.50]`.
pub fn clamp_ui_scale(raw: f64) -> f64 {
    if !raw.is_finite() {
        return DEFAULT_UI_SCALE;
    }
    let stepped = (raw / UI_SCALE_STEP).round() * UI_SCALE_STEP;
    let clamped = stepped.clamp(MIN_UI_SCALE, MAX_UI_SCALE);
    (clamped * 100.0).round() / 100.0
}

/// Reads persisted UI scale preferences, falling back cleanly to defaults when absent or corrupt.
pub fn read_ui_scale_prefs(storage: &DesktopStorage) -> PersistedUiScalePrefs {
    let path = storage.config_dir().join(UI_SCALE_PREFS_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<PersistedUiScalePrefs>(&raw).ok())
        .map_or_else(
            PersistedUiScalePrefs::default,
            PersistedUiScalePrefs::sanitized,
        )
}

/// Atomically persists sanitized UI scale preferences under `storage.config_dir()`.
pub fn write_ui_scale_prefs(
    storage: &DesktopStorage,
    prefs: PersistedUiScalePrefs,
) -> Result<PersistedUiScalePrefs, String> {
    let sanitized = prefs.sanitized();
    let formatted = serde_json::to_string_pretty(&sanitized)
        .map_err(|e| format!("Failed to serialize UI scale preferences: {e}"))?;
    let path = storage.config_dir().join(UI_SCALE_PREFS_FILE);
    storage.with_document_lock(|| atomic_write_string(&path, &formatted))?;
    Ok(sanitized)
}

/// Applies native `WebView` zoom to the primary desktop window (no-op on mobile OS targets).
pub fn apply_window_zoom<R: Runtime>(app: &AppHandle<R>, scale: f64) -> Result<(), String> {
    let clamped = clamp_ui_scale(scale);
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            window
                .set_zoom(clamped)
                .map_err(|e| format!("Failed to apply interface scale: {e}"))?;
        }
    }
    #[cfg(any(target_os = "ios", target_os = "android"))]
    let _ = (app, clamped);
    Ok(())
}

/// Restores saved desktop interface scaling during Tauri `setup()` before first paint.
#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub fn apply_persisted_on_startup<R: Runtime>(app: &AppHandle<R>, storage: &DesktopStorage) {
    let prefs = read_ui_scale_prefs(storage);
    if (prefs.ui_scale - DEFAULT_UI_SCALE).abs() > f64::EPSILON
        && let Err(error) = apply_window_zoom(app, prefs.ui_scale)
    {
        eprintln!("Unable to restore persisted interface scale: {error}");
    }
}

/// Returns the saved desktop interface scale preferences.
#[tauri::command]
pub fn get_ui_scale_prefs(storage: State<'_, Arc<DesktopStorage>>) -> PersistedUiScalePrefs {
    read_ui_scale_prefs(&storage)
}

/// Applies native desktop zoom and persists the updated scale preferences.
#[tauri::command]
pub fn set_ui_scale_prefs<R: Runtime>(
    app: AppHandle<R>,
    storage: State<'_, Arc<DesktopStorage>>,
    ui_scale: f64,
    wheel_zoom_enabled: bool,
) -> Result<PersistedUiScalePrefs, String> {
    let next = PersistedUiScalePrefs {
        ui_scale,
        wheel_zoom_enabled,
    }
    .sanitized();
    apply_window_zoom(&app, next.ui_scale)?;
    write_ui_scale_prefs(&storage, next)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    fn temp_storage(label: &str) -> (PathBuf, DesktopStorage) {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let root = std::env::temp_dir().join(format!(
            "gt_ui_scale_test_{label}_{}_{nanos}",
            std::process::id()
        ));
        let storage = DesktopStorage::new(root.join("config"), root.join("data"), false)
            .expect("temp storage should initialize");
        (root, storage)
    }

    #[test]
    fn clamps_and_snaps_scale_values_cleanly() {
        assert!((clamp_ui_scale(f64::NAN) - 1.0).abs() < f64::EPSILON);
        assert!((clamp_ui_scale(f64::INFINITY) - 1.0).abs() < f64::EPSILON);
        assert!((clamp_ui_scale(0.1) - 0.75).abs() < f64::EPSILON);
        assert!((clamp_ui_scale(3.0) - 1.50).abs() < f64::EPSILON);
        assert!((clamp_ui_scale(1.14) - 1.15).abs() < f64::EPSILON);
        assert!((clamp_ui_scale(0.92) - 0.90).abs() < f64::EPSILON);
        assert!((clamp_ui_scale(1.25) - 1.25).abs() < f64::EPSILON);
    }

    #[test]
    fn persists_and_recovers_ui_scale_prefs() {
        let (root, storage) = temp_storage("roundtrip");

        assert_eq!(
            read_ui_scale_prefs(&storage),
            PersistedUiScalePrefs {
                ui_scale: 1.0,
                wheel_zoom_enabled: true,
            }
        );

        let saved = write_ui_scale_prefs(
            &storage,
            PersistedUiScalePrefs {
                ui_scale: 1.16,
                wheel_zoom_enabled: false,
            },
        )
        .expect("should write prefs");

        assert_eq!(
            saved,
            PersistedUiScalePrefs {
                ui_scale: 1.15,
                wheel_zoom_enabled: false,
            }
        );
        assert_eq!(read_ui_scale_prefs(&storage), saved);

        // Corrupt JSON falls back cleanly to defaults without panicking.
        fs::write(storage.config_dir().join(UI_SCALE_PREFS_FILE), "{not valid").unwrap();
        assert_eq!(
            read_ui_scale_prefs(&storage),
            PersistedUiScalePrefs::default()
        );

        let _ = fs::remove_dir_all(&root);
    }
}
