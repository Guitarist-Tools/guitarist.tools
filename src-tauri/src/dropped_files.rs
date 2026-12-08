//! Security allowlist and binary reader for OS-dropped files delivered via Tauri drag-and-drop.
//!
//! Tauri's native drag-and-drop handler (`dragDropEnabled: true`) intercepts OS file drops on
//! Linux (WebKitGTK / GNOME), macOS, and Windows and delivers native filesystem paths to the
//! frontend. Rather than exposing arbitrary filesystem reads to the webview, this module records
//! only paths genuinely dropped onto the window via OS events and allows reading those exact
//! regular files within a strict size cap.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Maximum dropped file size allowed to be read into memory (250 MiB).
pub const MAX_DROPPED_FILE_BYTES: u64 = 250 * 1024 * 1024;

/// Maximum number of recently dropped file paths retained in memory.
const MAX_ALLOWLIST_ENTRIES: usize = 64;

/// Thread-safe bounded allowlist of OS-dropped file paths.
#[derive(Default)]
pub struct DroppedFilesAllowlist {
    entries: Mutex<VecDeque<PathBuf>>,
}

impl DroppedFilesAllowlist {
    pub fn new() -> Self {
        Self::default()
    }

    /// Records paths delivered by an OS `DragDropEvent::Drop` event.
    pub fn record_drop(&self, paths: &[PathBuf]) {
        let mut guard = self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        for raw in paths {
            let normalized = normalize_dropped_path(raw);
            let canonical = std::fs::canonicalize(&normalized).unwrap_or(normalized);
            if let Some(pos) = guard.iter().position(|p| p == &canonical) {
                guard.remove(pos);
            }
            guard.push_back(canonical);
            while guard.len() > MAX_ALLOWLIST_ENTRIES {
                guard.pop_front();
            }
        }
    }

    /// Returns `Ok(canonical_path)` when `raw_path` matches a previously OS-dropped file.
    pub fn verify_allowed(&self, raw_path: &str) -> Result<PathBuf, String> {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err("Dropped file path is empty.".to_string());
        }
        let candidate = normalize_dropped_path(Path::new(trimmed));
        let canonical = std::fs::canonicalize(&candidate)
            .map_err(|_| "Dropped file could not be accessed on disk.".to_string())?;

        let guard = self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if guard.iter().any(|allowed| allowed == &canonical) {
            Ok(canonical)
        } else {
            Err("Access denied: file was not dropped into the application window.".to_string())
        }
    }
}

/// Normalizes edge-case `file://` URI prefixes (e.g. `file://localhost/...` on some Linux desktops).
fn normalize_dropped_path(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    let stripped = raw
        .strip_prefix("file://localhost")
        .or_else(|| raw.strip_prefix("file://"))
        .or_else(|| {
            raw.strip_prefix("localhost")
                .filter(|rest| rest.starts_with('/'))
        })
        .unwrap_or_else(|| raw.as_ref());
    PathBuf::from(stripped)
}

/// Reads an OS-dropped regular file after verifying allowlist membership and size limits.
pub fn read_dropped_file_bytes(
    allowlist: &DroppedFilesAllowlist,
    raw_path: &str,
) -> Result<Vec<u8>, String> {
    read_dropped_file_bytes_with_limit(allowlist, raw_path, MAX_DROPPED_FILE_BYTES)
}

fn read_dropped_file_bytes_with_limit(
    allowlist: &DroppedFilesAllowlist,
    raw_path: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, String> {
    let canonical = allowlist.verify_allowed(raw_path)?;
    let meta = std::fs::metadata(&canonical)
        .map_err(|e| format!("Could not inspect dropped file: {e}"))?;
    if !meta.is_file() {
        return Err("Dropped item is not a regular file.".to_string());
    }
    if meta.len() > max_bytes {
        let limit_mb = max_bytes / (1024 * 1024);
        return Err(format!(
            "Dropped file is too large (maximum supported size is {limit_mb} MB)."
        ));
    }
    std::fs::read(&canonical).map_err(|e| format!("Failed reading dropped file: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "guitarist-dropped-files-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create test dir");
        dir
    }

    #[test]
    fn allows_reading_os_dropped_file_and_rejects_unlisted_files() {
        let dir = temp_test_dir("allow");
        let allowed_file = dir.join("song.flac");
        let secret_file = dir.join("secret.txt");
        std::fs::write(&allowed_file, b"fLaC-payload").expect("write allowed");
        std::fs::write(&secret_file, b"top-secret").expect("write secret");

        let allowlist = DroppedFilesAllowlist::new();
        allowlist.record_drop(std::slice::from_ref(&allowed_file));

        let bytes = read_dropped_file_bytes(&allowlist, &allowed_file.to_string_lossy())
            .expect("dropped file should be readable");
        assert_eq!(bytes, b"fLaC-payload");

        let err = read_dropped_file_bytes(&allowlist, &secret_file.to_string_lossy())
            .expect_err("non-dropped file must be rejected");
        assert!(err.contains("Access denied"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_dropped_directories_and_oversized_files() {
        let dir = temp_test_dir("limits");
        let big_file = dir.join("huge.mp3");
        std::fs::write(&big_file, vec![0u8; 64]).expect("write file");

        let allowlist = DroppedFilesAllowlist::new();
        allowlist.record_drop(&[dir.clone(), big_file.clone()]);

        let dir_err = read_dropped_file_bytes(&allowlist, &dir.to_string_lossy())
            .expect_err("directory must be rejected");
        assert!(dir_err.contains("regular file"));

        let size_err =
            read_dropped_file_bytes_with_limit(&allowlist, &big_file.to_string_lossy(), 32)
                .expect_err("oversized file must be rejected");
        assert!(size_err.contains("too large"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn normalizes_file_localhost_uris() {
        let normalized = normalize_dropped_path(Path::new("file://localhost/home/user/song.mp3"));
        assert_eq!(normalized, PathBuf::from("/home/user/song.mp3"));
    }
}
