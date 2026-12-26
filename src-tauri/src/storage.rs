use std::fs;
use std::path::{Path, PathBuf};
#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, RwLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const STORAGE_CONFIG_FILE: &str = "storage-config.json";
const MANIFEST_FILE: &str = "manifest.json";

/// Optional environment variable to override the active data directory for a single launch
/// without modifying `storage-config.json`. Ignored in portable mode.
pub const DATA_DIR_ENV_VAR: &str = "GUITARIST_TOOLS_DATA_DIR";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct StorageConfig {
    custom_data_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStorageInfo {
    pub data_dir: String,
    pub default_data_dir: String,
    pub is_custom_dir: bool,
    #[serde(default)]
    pub is_portable: bool,
    pub tracks_dir: String,
    pub models_cache_dir: String,
    pub practice_bytes: u64,
    pub tab_library_bytes: u64,
    pub tracks_bytes: u64,
    pub tracks_job_count: usize,
    pub models_bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DataDirManifest {
    app: &'static str,
    format_version: u32,
    description: &'static str,
    files: Vec<&'static str>,
}

/// Manages a portable, human-readable desktop data directory for guitarist.tools.
///
/// Layout:
/// - `manifest.json` — directory format overview
/// - `practice.json` — BPM logs, sessions, curriculum progress, routines, pedalboard, pasted tabs
/// - `studies.json` — immutable musical material and exercise revisions
/// - `tab-library.json` — nested Tab Builder folders & custom tablature documents
/// - `audio-prefs.json` — preferred USB audio interface / amp modeler & channel routing
/// - `tracks/` — SQLite job index + extracted WAV/MP3 stems per song
/// - `models_cache/` — cached open-source ML stem separation weights
/// - `tracks-venv/` — local Python virtual environment for Track Extraction
pub struct DesktopStorage {
    config_dir: PathBuf,
    sync_config_dir: PathBuf,
    default_data_dir: PathBuf,
    active_data_dir: RwLock<PathBuf>,
    doc_lock: Mutex<()>,
    is_portable: bool,
}

static ATOMIC_WRITE_SEQ: AtomicU64 = AtomicU64::new(0);

impl DesktopStorage {
    pub fn new(
        config_dir: PathBuf,
        default_data_dir: PathBuf,
        is_portable: bool,
    ) -> Result<Self, String> {
        fs::create_dir_all(&config_dir)
            .map_err(|e| format!("Failed to create config directory: {e}"))?;

        let env_data_dir = std::env::var(DATA_DIR_ENV_VAR).ok();
        let initial_dir = resolve_initial_data_dir(
            &config_dir,
            &default_data_dir,
            is_portable,
            env_data_dir.as_deref(),
        );
        ensure_layout(&initial_dir)?;
        // Migrate before the sync server starts. A damaged document must still
        // reach the normal read error path without preventing app startup.
        let _ = read_practice_file(&initial_dir);

        Ok(Self {
            sync_config_dir: config_dir.clone(),
            config_dir,
            default_data_dir,
            active_data_dir: RwLock::new(initial_dir),
            doc_lock: Mutex::new(()),
            is_portable,
        })
    }

    #[cfg(target_os = "windows")]
    pub fn with_sync_config_dir(mut self, dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create sync config directory: {e}"))?;
        self.sync_config_dir = dir;
        Ok(self)
    }

    pub fn config_dir(&self) -> &Path {
        &self.config_dir
    }

    pub fn sync_config_dir(&self) -> &Path {
        &self.sync_config_dir
    }

    pub const fn is_portable(&self) -> bool {
        self.is_portable
    }

    pub fn data_dir(&self) -> PathBuf {
        self.active_data_dir
            .read()
            .map_or_else(|_| self.default_data_dir.clone(), |guard| guard.clone())
    }

    pub fn tracks_dir(&self) -> PathBuf {
        self.data_dir().join("tracks")
    }

    pub fn synced_tracks_dir(&self) -> PathBuf {
        self.data_dir().join("synced-tracks")
    }

    pub fn rig_assets_dir(&self) -> PathBuf {
        self.data_dir().join("rig-assets")
    }

    pub fn recordings_dir(&self) -> PathBuf {
        self.data_dir().join("recordings")
    }

    pub fn models_cache_dir(&self) -> PathBuf {
        self.data_dir().join("models_cache")
    }

    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    pub fn tracks_venv_dir(&self) -> PathBuf {
        self.data_dir().join("tracks-venv")
    }

    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    pub fn jam_venv_dir(&self) -> PathBuf {
        self.data_dir().join("jam-venv")
    }

    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    pub fn jam_dir(&self) -> PathBuf {
        self.data_dir().join("jam")
    }

    /// Serializes multi-step read-modify-write document operations (such as two-way LAN sync merge).
    pub fn with_document_lock<F, R>(&self, f: F) -> R
    where
        F: FnOnce() -> R,
    {
        let _guard = self
            .doc_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        f()
    }

    /// Practice and studies travel together over IPC and LAN sync, but ordinary
    /// autosaves can leave the larger immutable score collection untouched.
    pub fn read_practice(&self) -> Result<Option<Value>, String> {
        self.with_document_lock(|| self.read_practice_unlocked())
    }

    /// Reads the combined practice + studies document assuming the caller already
    /// holds `with_document_lock`.
    pub fn read_practice_unlocked(&self) -> Result<Option<Value>, String> {
        let dir = self.data_dir();
        let Some(mut practice) = read_practice_file(&dir)? else {
            return Ok(None);
        };
        if let Some(text) = read_optional_file(&dir.join("studies.json"))? {
            let records: Vec<Value> =
                serde_json::from_str(&text).map_err(|e| format!("Invalid studies.json: {e}"))?;
            let Some(obj) = practice.as_object_mut() else {
                return Err("Invalid practice.json document".to_string());
            };
            obj.insert("studies".to_string(), Value::Array(records));
        }
        Ok(Some(practice))
    }

    pub fn read_document(&self, doc_key: &str) -> Result<Option<String>, String> {
        self.with_document_lock(|| self.read_document_unlocked(doc_key))
    }

    /// Reads a portable JSON document assuming the caller already holds `with_document_lock`.
    pub fn read_document_unlocked(&self, doc_key: &str) -> Result<Option<String>, String> {
        if doc_key == "practice" {
            return self
                .read_practice_unlocked()?
                .map(|doc| {
                    serde_json::to_string(&doc)
                        .map_err(|e| format!("Failed to read practice document: {e}"))
                })
                .transpose();
        }
        read_optional_file(&self.data_dir().join(resolve_document_filename(doc_key)?))
    }

    pub fn write_document(&self, doc_key: &str, json_content: &str) -> Result<(), String> {
        let _guard = self
            .doc_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.write_document_unlocked(doc_key, json_content)
    }

    /// Writes a portable JSON document assuming the caller already holds `with_document_lock`.
    pub fn write_document_unlocked(&self, doc_key: &str, json_content: &str) -> Result<(), String> {
        let filename = resolve_document_filename(doc_key)?;
        let mut parsed: Value = serde_json::from_str(json_content)
            .map_err(|e| format!("Invalid JSON payload for {filename}: {e}"))?;
        let dir = self.data_dir();
        ensure_layout(&dir)?;
        if doc_key == "practice" {
            strip_provider_keys(&mut parsed);
        }
        if doc_key == "practice"
            && let Some(records) = parsed.as_object_mut().and_then(|obj| obj.remove("studies"))
        {
            if !records.is_array() {
                return Err("Invalid studies collection".to_string());
            }
            // Write referenced revisions before publishing links to them in practice.json.
            write_json_file(&dir.join("studies.json"), &records)?;
        }
        write_json_file(&dir.join(filename), &parsed)
    }

    pub fn info(&self) -> DesktopStorageInfo {
        let dir = self.data_dir();
        let tracks_dir = dir.join("tracks");
        let models_dir = dir.join("models_cache");

        let practice_bytes = file_len_or_zero(&dir.join("practice.json"))
            + file_len_or_zero(&dir.join("studies.json"));
        let tab_library_bytes = file_len_or_zero(&dir.join("tab-library.json"));
        let audio_prefs_bytes = file_len_or_zero(&dir.join("audio-prefs.json"));
        let tracks_bytes = dir_size_bytes(&tracks_dir);
        let models_bytes = dir_size_bytes(&models_dir);
        let tracks_job_count = count_track_job_dirs(&tracks_dir);

        DesktopStorageInfo {
            data_dir: dir.to_string_lossy().to_string(),
            default_data_dir: self.default_data_dir.to_string_lossy().to_string(),
            is_custom_dir: dir != self.default_data_dir,
            is_portable: self.is_portable,
            tracks_dir: tracks_dir.to_string_lossy().to_string(),
            models_cache_dir: models_dir.to_string_lossy().to_string(),
            practice_bytes,
            tab_library_bytes,
            tracks_bytes,
            tracks_job_count,
            models_bytes,
            total_bytes: practice_bytes
                + tab_library_bytes
                + audio_prefs_bytes
                + tracks_bytes
                + models_bytes,
        }
    }

    /// Switches the active data directory (or resets to default when `new_dir` is `None`).
    /// Optionally copies portable documents and extracted tracks to the new location.
    pub fn set_custom_data_dir(
        &self,
        new_dir: Option<String>,
        migrate_existing: bool,
    ) -> Result<DesktopStorageInfo, String> {
        let trimmed = new_dir.and_then(|s| {
            let clean = s.trim().to_string();
            if clean.is_empty() { None } else { Some(clean) }
        });

        let target = trimmed.as_ref().map_or_else(
            || self.default_data_dir.clone(),
            |path_str| expand_tilde(path_str),
        );

        let current = self.data_dir();
        let norm_current = normalize_path_for_comparison(&current);
        let norm_target = normalize_path_for_comparison(&target);

        if migrate_existing
            && norm_current != norm_target
            && is_nested_or_parent_path(&norm_current, &norm_target)
        {
            return Err(
                "Cannot migrate data into a nested or parent directory of the current data folder."
                    .to_string(),
            );
        }

        ensure_layout(&target)?;

        if migrate_existing && norm_current != norm_target {
            migrate_portable_data(&current, &target)?;
        }
        let _ = read_practice_file(&target);

        let cfg = StorageConfig {
            custom_data_dir: trimmed.map(|_| target.to_string_lossy().to_string()),
        };
        write_storage_config(&self.config_dir, &cfg)?;

        if let Ok(mut guard) = self.active_data_dir.write() {
            *guard = target;
        }
        Ok(self.info())
    }
}

/// Opens a file or directory in the native OS file manager (Finder / Explorer / xdg-open).
pub fn reveal_path_in_os(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("Path does not exist: {}", path.display()));
    }

    #[cfg(target_os = "macos")]
    let status = if path.is_file() {
        Command::new("open").args(["-R"]).arg(path).status()
    } else {
        Command::new("open").arg(path).status()
    };

    #[cfg(target_os = "windows")]
    let status = if path.is_file() {
        Command::new("explorer")
            .arg(format!("/select,{}", path.display()))
            .status()
    } else {
        Command::new("explorer").arg(path).status()
    };

    #[cfg(all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    ))]
    {
        let target = if path.is_file() {
            path.parent().unwrap_or(path)
        } else {
            path
        };
        crate::host_env::open_linux_target(target.as_os_str(), false)
            .map_err(|e| format!("Could not open file manager: {e}"))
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
            let _ = path;
            Err(std::io::Error::new(
                std::io::ErrorKind::Unsupported,
                "Opening local folders is not supported on mobile",
            ))
        };

        match status {
            Ok(exit) if exit.success() => Ok(()),
            // Windows explorer.exe routinely exits with code 1 even after successfully opening a window
            #[cfg(target_os = "windows")]
            Ok(exit) if exit.code() == Some(1) => Ok(()),
            Ok(exit) => Err(format!("File manager exited with status {exit}")),
            Err(err) => Err(format!("Could not open file manager: {err}")),
        }
    }
}

fn resolve_initial_data_dir(
    config_dir: &Path,
    default_data_dir: &Path,
    is_portable: bool,
    env_data_dir: Option<&str>,
) -> PathBuf {
    if !is_portable && let Some(raw) = env_data_dir.map(str::trim).filter(|s| !s.is_empty()) {
        return expand_tilde(raw);
    }
    read_storage_config(config_dir)
        .custom_data_dir
        .map(|raw| raw.trim().to_string())
        .filter(|s| !s.is_empty())
        .map_or_else(|| default_data_dir.to_path_buf(), |s| expand_tilde(&s))
}

fn resolve_document_filename(doc_key: &str) -> Result<&'static str, String> {
    match doc_key {
        "practice" => Ok("practice.json"),
        "tab-library" => Ok("tab-library.json"),
        "audio-prefs" => Ok("audio-prefs.json"),
        _ => Err(format!(
            "Unsupported desktop storage document key: '{doc_key}'"
        )),
    }
}

fn ensure_layout(data_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(data_dir).map_err(|e| {
        format!(
            "Failed to create data directory {}: {e}",
            data_dir.display()
        )
    })?;
    fs::create_dir_all(data_dir.join("tracks"))
        .map_err(|e| format!("Failed to create tracks directory: {e}"))?;
    fs::create_dir_all(data_dir.join("models_cache"))
        .map_err(|e| format!("Failed to create models_cache directory: {e}"))?;

    let manifest_path = data_dir.join(MANIFEST_FILE);
    if !manifest_path.exists() {
        let manifest = DataDirManifest {
            app: "guitarist.tools",
            format_version: 1,
            description: "Portable Guitarist Tools Desktop data folder. Back up or sync this entire folder to preserve practice history, custom tabs, audio settings, and extracted stems.",
            files: vec![
                "practice.json",
                "studies.json",
                "tab-library.json",
                "audio-prefs.json",
                "tracks/",
                "models_cache/",
            ],
        };
        if let Ok(text) = serde_json::to_string_pretty(&manifest) {
            let _ = atomic_write_string(&manifest_path, &text);
        }
    }
    Ok(())
}

/// Practice settings used to include a Gemini key. Drop it regardless of
/// value type, including when a legacy peer restores a malformed snapshot.
pub fn strip_provider_keys(practice: &mut Value) -> bool {
    let Some(fields) = practice.as_object_mut() else {
        return false;
    };
    let before = fields.len();
    for key in [
        "geminiApiKey",
        "openaiApiKey",
        "openAiApiKey",
        "openAIApiKey",
    ] {
        fields.remove(key);
    }
    fields.len() != before
}

fn read_practice_file(dir: &Path) -> Result<Option<Value>, String> {
    let path = dir.join("practice.json");
    let Some(raw) = read_optional_file(&path)? else {
        return Ok(None);
    };
    let mut practice: Value =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid practice.json: {e}"))?;
    if strip_provider_keys(&mut practice) {
        // Even a read-only portable folder must yield clean IPC and sync data.
        if write_json_file(&path, &practice).is_err() {
            eprintln!("Could not remove legacy API credentials from practice.json");
        }
    }
    Ok(Some(practice))
}

fn read_optional_file(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(raw) => Ok(Some(raw)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("Failed to read {}: {err}", path.display())),
    }
}

fn write_json_file(path: &Path, value: &Value) -> Result<(), String> {
    let formatted = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed to format {}: {e}", path.display()))?;
    atomic_write_string(path, &formatted)
}

pub fn atomic_write_string(path: &Path, content: &str) -> Result<(), String> {
    let seq = ATOMIC_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let base_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document.json");
    let tmp_path = path.with_file_name(format!(".{base_name}.{pid}.{seq}.tmp"));
    fs::write(&tmp_path, content)
        .map_err(|e| format!("Failed to write temporary file {}: {e}", tmp_path.display()))?;
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to replace {}: {err}", path.display()));
    }
    Ok(())
}

fn read_storage_config(config_dir: &Path) -> StorageConfig {
    let path = config_dir.join(STORAGE_CONFIG_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<StorageConfig>(&raw).ok())
        .unwrap_or_default()
}

fn write_storage_config(config_dir: &Path, config: &StorageConfig) -> Result<(), String> {
    let formatted = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize storage config: {e}"))?;
    atomic_write_string(&config_dir.join(STORAGE_CONFIG_FILE), &formatted)
}

fn expand_tilde(input: &str) -> PathBuf {
    if let Some(rest) = input.strip_prefix("~/")
        && let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))
    {
        return PathBuf::from(home).join(rest);
    }
    PathBuf::from(input)
}

fn normalize_path_for_comparison(path: &Path) -> PathBuf {
    if let Ok(canonical) = fs::canonicalize(path) {
        return canonical;
    }
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().map_or_else(|_| path.to_path_buf(), |cwd| cwd.join(path))
    };

    let mut lexical = PathBuf::new();
    for component in abs.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                lexical.pop();
            }
            other => lexical.push(other.as_os_str()),
        }
    }

    let mut existing = lexical.as_path();
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name() else {
            break;
        };
        tail.push(name.to_os_string());
        let Some(parent) = existing.parent() else {
            break;
        };
        existing = parent;
    }

    let mut base = fs::canonicalize(existing).unwrap_or_else(|_| existing.to_path_buf());
    for segment in tail.into_iter().rev() {
        base.push(segment);
    }
    base
}

pub fn same_normalized_path(a: &Path, b: &Path) -> bool {
    normalize_path_for_comparison(a) == normalize_path_for_comparison(b)
}

fn is_nested_or_parent_path(a: &Path, b: &Path) -> bool {
    a.starts_with(b) || b.starts_with(a)
}

fn migrate_portable_data(from_dir: &Path, to_dir: &Path) -> Result<(), String> {
    let norm_from = normalize_path_for_comparison(from_dir);
    let norm_to = normalize_path_for_comparison(to_dir);
    if norm_from == norm_to {
        return Ok(());
    }
    if is_nested_or_parent_path(&norm_from, &norm_to) {
        return Err(
            "Cannot migrate data into a nested or parent directory of the current data folder."
                .to_string(),
        );
    }

    let destination = to_dir.join("practice.json");
    if !destination.exists()
        && let Some(practice) = read_practice_file(from_dir)?
    {
        write_json_file(&destination, &practice)?;
    }
    for filename in ["studies.json", "tab-library.json", "audio-prefs.json"] {
        let src = from_dir.join(filename);
        let dst = to_dir.join(filename);
        if src.is_file() && !dst.exists() {
            fs::copy(&src, &dst).map_err(|e| format!("Failed to migrate {filename}: {e}"))?;
        }
    }

    copy_dir_missing(&from_dir.join("tracks"), &to_dir.join("tracks"))?;
    copy_dir_missing(&from_dir.join("models_cache"), &to_dir.join("models_cache"))?;
    copy_dir_missing(&from_dir.join("rig-assets"), &to_dir.join("rig-assets"))?;
    copy_dir_missing(&from_dir.join("recordings"), &to_dir.join("recordings"))?;
    copy_dir_missing(
        &from_dir.join("synced-tracks"),
        &to_dir.join("synced-tracks"),
    )?;
    Ok(())
}

fn copy_dir_missing(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dst)
        .map_err(|e| format!("Failed to create destination {}: {e}", dst.display()))?;

    let entries =
        fs::read_dir(src).map_err(|e| format!("Failed to scan {}: {e}", src.display()))?;

    for entry in entries.flatten() {
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if src_path.is_dir() {
            copy_dir_missing(&src_path, &dst_path)?;
        } else if src_path.is_file() && !dst_path.exists() {
            fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("Failed to copy {}: {e}", src_path.display()))?;
        }
    }
    Ok(())
}

fn file_len_or_zero(path: &Path) -> u64 {
    fs::metadata(path).map_or(0, |m| m.len())
}

fn dir_size_bytes(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| {
            let path = entry.path();
            if path.is_dir() {
                dir_size_bytes(&path)
            } else {
                entry.metadata().map_or(0, |m| m.len())
            }
        })
        .sum()
}

fn count_track_job_dirs(tracks_dir: &Path) -> usize {
    let Ok(entries) = fs::read_dir(tracks_dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| entry.path().join("stems").is_dir())
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(label: &str) -> PathBuf {
        let unique = format!(
            "gt_storage_test_{}_{}_{}",
            label,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        );
        std::env::temp_dir().join(unique)
    }

    #[test]
    fn removes_provider_keys_before_ipc_sync_and_portable_copy() {
        let root = temp_test_dir("provider-keys");
        let dir = root.join("data");
        let path = dir.join("practice.json");
        let clean = serde_json::json!({"version": 2, "custom": {"setting": 42}});
        let mut legacy = clean.clone();
        legacy["geminiApiKey"] = serde_json::json!("old");
        legacy["openaiApiKey"] = serde_json::json!({"bad": true});
        legacy["openAiApiKey"] = serde_json::json!(false);
        legacy["openAIApiKey"] = Value::Null;
        let raw = legacy.to_string();
        let on_disk = |file: &Path| {
            serde_json::from_str::<Value>(&fs::read_to_string(file).unwrap()).unwrap()
        };
        fs::create_dir_all(&dir).unwrap();
        fs::write(&path, &raw).unwrap();
        let storage = DesktopStorage::new(root.join("config"), dir, true).unwrap();
        assert_eq!(on_disk(&path), clean);
        fs::write(&path, &raw).unwrap();
        assert_eq!(storage.read_practice().unwrap().as_ref(), Some(&clean));
        fs::write(&path, &raw).unwrap();
        assert_eq!(
            storage.read_document("practice").unwrap(),
            Some(clean.to_string())
        );
        storage.write_document("practice", &raw).unwrap();
        assert_eq!(on_disk(&path), clean);
        fs::write(&path, &raw).unwrap();
        let target = root.join("target");
        storage
            .set_custom_data_dir(Some(target.to_string_lossy().to_string()), true)
            .unwrap();
        assert_eq!(on_disk(&target.join("practice.json")), clean);
        fs::write(&path, &raw).unwrap();
        storage.set_custom_data_dir(None, false).unwrap();
        assert_eq!(on_disk(&path), clean);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn provider_migration_leaves_unreadable_practice_intact() {
        let root = temp_test_dir("provider-corrupt");
        let dir = root.join("data");
        let path = dir.join("practice.json");
        let partial = r#"{"geminiApiKey":"broken""#;
        fs::create_dir_all(&dir).unwrap();
        fs::write(&path, partial).unwrap();
        let storage = DesktopStorage::new(root.join("config"), dir, false).unwrap();
        assert!(storage.read_practice().is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), partial);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn studies_are_portable_and_survive_compact_autosaves_and_explicit_restores() {
        let root = temp_test_dir("study-storage");
        let dir = root.join("data");
        let storage = DesktopStorage::new(root.join("config"), dir.clone(), false).unwrap();
        let records = serde_json::json!([
            { "id": "study-a", "revision": "r1", "value": { "title": "Section A" } },
            { "id": "study-a", "revision": "r2", "value": null }
        ]);
        let initial = serde_json::json!({ "version": 2, "studies": records });
        storage
            .write_document("practice", &initial.to_string())
            .unwrap();
        let compact = fs::read_to_string(dir.join("practice.json")).unwrap();
        assert!(!compact.contains("studies"));
        assert_eq!(storage.read_practice().unwrap(), Some(initial));
        storage
            .write_document("practice", r#"{"version":2,"bpmLogs":[]}"#)
            .unwrap();
        assert_eq!(
            storage.read_practice().unwrap().unwrap()["studies"],
            records
        );
        let target = root.join("moved");
        storage
            .set_custom_data_dir(Some(target.to_string_lossy().to_string()), true)
            .unwrap();
        assert!(target.join("studies.json").is_file());
        assert_eq!(
            storage.read_practice().unwrap().unwrap()["studies"],
            records
        );
        storage
            .write_document("practice", r#"{"version":2,"studies":[]}"#)
            .unwrap();
        assert_eq!(
            storage.read_practice().unwrap().unwrap()["studies"],
            serde_json::json!([])
        );
        fs::write(target.join("studies.json"), "bad json").unwrap();
        assert!(storage.read_practice().is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn writes_reads_and_migrates_portable_desktop_documents() {
        let root = temp_test_dir("roundtrip");
        let config_dir = root.join("config");
        let default_dir = root.join("default_data");
        let custom_dir = root.join("custom_backup_folder");

        let storage = DesktopStorage::new(config_dir.clone(), default_dir.clone(), false)
            .expect("storage initializes cleanly");

        assert!(storage.read_document("practice").unwrap().is_none());
        storage
            .write_document("practice", r#"{"version":2,"bpmLogs":[]}"#)
            .expect("writes practice.json");
        storage
            .write_document("tab-library", r#"{"version":1,"folders":[],"tabs":[]}"#)
            .expect("writes tab-library.json");

        assert!(
            storage
                .read_document("practice")
                .unwrap()
                .unwrap()
                .contains("\"version\":2")
        );
        assert!(storage.write_document("../escape", "{}").is_err());

        let migrated_info = storage
            .set_custom_data_dir(Some(custom_dir.to_string_lossy().to_string()), true)
            .expect("migrates to custom folder");

        assert!(migrated_info.is_custom_dir);
        assert_eq!(PathBuf::from(&migrated_info.data_dir), custom_dir);
        assert!(custom_dir.join("practice.json").is_file());
        assert!(custom_dir.join("tab-library.json").is_file());
        assert!(custom_dir.join("manifest.json").is_file());

        // Reloading storage from config remembers the custom data directory
        let reloaded =
            DesktopStorage::new(config_dir, default_dir, false).expect("reloads custom dir");
        assert_eq!(reloaded.data_dir(), custom_dir);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn migrates_recordings_synced_tracks_excludes_sync_config_and_rejects_nested_paths() {
        let root = temp_test_dir("migrate-full-and-guard");
        let config_dir = root.join("config");
        let default_dir = root.join("data");
        let target_dir = root.join("migrated_data");

        let storage =
            DesktopStorage::new(config_dir, default_dir.clone(), false).expect("init storage");

        // Seed recordings/, synced-tracks/, and legacy sync-config.json with bearer tokens
        fs::create_dir_all(default_dir.join("recordings/take-1")).expect("mkdir recordings");
        fs::write(default_dir.join("recordings/recordings.json"), "[]").expect("write rec index");
        fs::write(default_dir.join("recordings/take-1/wet.wav"), b"RIFF").expect("write rec wav");
        fs::create_dir_all(default_dir.join("synced-tracks/song-1/stems"))
            .expect("mkdir synced-tracks");
        fs::write(default_dir.join("synced-tracks/jobs.json"), "[]").expect("write synced jobs");
        fs::write(
            default_dir.join("synced-tracks/song-1/stems/guitar.wav"),
            b"RIFF",
        )
        .expect("write synced stem");
        fs::write(
            default_dir.join("sync-config.json"),
            r#"{"pairedClients":["iPhone"],"pairedToken":"secret"}"#,
        )
        .expect("write sync-config");

        // Reject nested child destination when migrating existing data
        let nested_child = default_dir.join("nested_backup");
        let child_err = storage
            .set_custom_data_dir(Some(nested_child.to_string_lossy().to_string()), true)
            .expect_err("nested child migration must be rejected");
        assert!(child_err.contains("nested or parent"), "err={child_err}");
        assert!(!nested_child.exists());

        // Reject parent destination when migrating existing data
        let parent_err = storage
            .set_custom_data_dir(Some(root.to_string_lossy().to_string()), true)
            .expect_err("parent directory migration must be rejected");
        assert!(parent_err.contains("nested or parent"), "err={parent_err}");

        // Sibling destination migrates recordings/ and synced-tracks/, but NEVER sync-config.json
        storage
            .set_custom_data_dir(Some(target_dir.to_string_lossy().to_string()), true)
            .expect("sibling migration succeeds");
        assert!(target_dir.join("recordings/recordings.json").is_file());
        assert!(target_dir.join("recordings/take-1/wet.wav").is_file());
        assert!(target_dir.join("synced-tracks/jobs.json").is_file());
        assert!(
            target_dir
                .join("synced-tracks/song-1/stems/guitar.wav")
                .is_file()
        );
        assert!(!target_dir.join("sync-config.json").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn env_data_dir_override_precedence_and_portable_mode() {
        let root = temp_test_dir("env-data-dir");
        let config_dir = root.join("config");
        let default_dir = root.join("default");
        let configured_dir = root.join("configured");
        let override_dir = root.join("override");
        fs::create_dir_all(&config_dir).expect("mkdir config");

        write_storage_config(
            &config_dir,
            &StorageConfig {
                custom_data_dir: Some(configured_dir.to_string_lossy().to_string()),
            },
        )
        .expect("write storage config");
        let raw_before =
            fs::read_to_string(config_dir.join(STORAGE_CONFIG_FILE)).expect("read config");

        // Non-empty env var overrides storage-config.json without mutating it.
        assert_eq!(
            resolve_initial_data_dir(
                &config_dir,
                &default_dir,
                false,
                Some(&format!("  {}  ", override_dir.to_string_lossy())),
            ),
            override_dir
        );
        assert_eq!(
            fs::read_to_string(config_dir.join(STORAGE_CONFIG_FILE)).expect("re-read config"),
            raw_before
        );

        // Blank/whitespace env var falls back to storage-config.json.
        assert_eq!(
            resolve_initial_data_dir(&config_dir, &default_dir, false, Some("   ")),
            configured_dir
        );
        assert_eq!(
            resolve_initial_data_dir(&config_dir, &default_dir, false, None),
            configured_dir
        );

        // Portable mode ignores GUITARIST_TOOLS_DATA_DIR.
        let portable_config_dir = root.join("portable-config");
        fs::create_dir_all(&portable_config_dir).expect("mkdir portable config");
        assert_eq!(
            resolve_initial_data_dir(
                &portable_config_dir,
                &default_dir,
                true,
                Some(&override_dir.to_string_lossy()),
            ),
            default_dir
        );

        // Tilde expansion works when HOME/USERPROFILE is available.
        let expanded =
            resolve_initial_data_dir(&config_dir, &default_dir, false, Some("~/gt-copy"));
        assert!(
            expanded.ends_with("gt-copy"),
            "expected expanded path ending in gt-copy, got {}",
            expanded.display()
        );

        let _ = fs::remove_dir_all(&root);
    }
}
