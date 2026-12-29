//! Direct, validated local stem file reader for Tauri binary IPC.
//!
//! Lets Desktop and Mobile `WebViews` read separated stem files directly from
//! `DesktopStorage` via `tauri::ipc::Response` without routing hundreds of
//! megabytes through Python ASGI chunked loopback HTTP.

use std::fs;
use std::path::{Path, PathBuf};

use crate::storage::DesktopStorage;

const MAX_JOB_ID_LEN: usize = 128;
const MAX_STEM_ID_LEN: usize = 64;
const MAX_LOCAL_STEM_BYTES: u64 = 256 * 1024 * 1024;
const ALLOWED_STEM_EXTENSIONS: &[&str] = &["wav", "mp3", "flac", "ogg", "oga", "opus", "m4a"];
const PROBE_EXTENSIONS: &[&str] = &["wav", "mp3", "flac", "ogg"];

fn is_valid_job_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_JOB_ID_LEN
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn is_valid_stem_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_STEM_ID_LEN
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn is_valid_expected_filename(stem_id: &str, filename: &str) -> bool {
    let Some(rest) = filename.strip_prefix(stem_id) else {
        return false;
    };
    let Some(ext) = rest.strip_prefix('.') else {
        return false;
    };
    ALLOWED_STEM_EXTENSIONS
        .iter()
        .any(|allowed| ext.eq_ignore_ascii_case(allowed))
}

fn candidate_track_roots(storage: &DesktopStorage) -> [PathBuf; 2] {
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        [storage.synced_tracks_dir(), storage.tracks_dir()]
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        [storage.tracks_dir(), storage.synced_tracks_dir()]
    }
}

fn resolve_candidate_in_dir(
    stems_dir: &Path,
    stem_id: &str,
    expected_filename: Option<&str>,
) -> Option<PathBuf> {
    if let Some(filename) = expected_filename {
        let candidate = stems_dir.join(filename);
        return candidate.exists().then_some(candidate);
    }
    for ext in PROBE_EXTENSIONS {
        let candidate = stems_dir.join(format!("{stem_id}.{ext}"));
        if candidate.exists() {
            return Some(candidate);
        }
    }
    None
}

fn read_validated_stem_file(
    stems_dir: &Path,
    candidate: &Path,
    expected_size_bytes: Option<u64>,
) -> Result<Vec<u8>, String> {
    let dir_meta = fs::symlink_metadata(stems_dir)
        .map_err(|e| format!("Failed inspecting stems directory: {e}"))?;
    if dir_meta.file_type().is_symlink() || !dir_meta.is_dir() {
        return Err("Refusing to read stem from non-directory or symlink.".to_string());
    }

    let file_meta =
        fs::symlink_metadata(candidate).map_err(|e| format!("Failed inspecting stem file: {e}"))?;
    if file_meta.file_type().is_symlink() || !file_meta.is_file() {
        return Err("Refusing to read stem symlink or non-regular file.".to_string());
    }

    let canon_dir = fs::canonicalize(stems_dir)
        .map_err(|e| format!("Failed canonicalizing stems directory: {e}"))?;
    let canon_file =
        fs::canonicalize(candidate).map_err(|e| format!("Failed canonicalizing stem path: {e}"))?;
    if !canon_file.starts_with(&canon_dir) {
        return Err("Resolved stem path escaped tracks storage directory.".to_string());
    }

    let file_len = file_meta.len();
    if file_len == 0 {
        return Err("Stem audio file is empty.".to_string());
    }
    if file_len > MAX_LOCAL_STEM_BYTES {
        return Err("Stem audio file exceeds the 256 MB local read limit.".to_string());
    }
    if let Some(expected) = expected_size_bytes
        && expected > 0
        && file_len != expected
    {
        return Err("Stem file size did not match expected metadata.".to_string());
    }

    fs::read(&canon_file).map_err(|e| format!("Failed reading stem file: {e}"))
}

/// Validates identifiers and reads a separated audio stem directly from local `DesktopStorage`.
pub fn read_local_stem_bytes(
    storage: &DesktopStorage,
    job_id: &str,
    stem_id: &str,
    expected_filename: Option<&str>,
    expected_size_bytes: Option<u64>,
) -> Result<Vec<u8>, String> {
    if !is_valid_job_id(job_id) {
        return Err("Invalid job identifier.".to_string());
    }
    if !is_valid_stem_id(stem_id) {
        return Err("Invalid stem identifier.".to_string());
    }
    if let Some(filename) = expected_filename
        && !is_valid_expected_filename(stem_id, filename)
    {
        return Err("Invalid stem filename.".to_string());
    }

    let mut last_error: Option<String> = None;
    for root in candidate_track_roots(storage) {
        let stems_dir = root.join(job_id).join("stems");
        let Some(candidate) = resolve_candidate_in_dir(&stems_dir, stem_id, expected_filename)
        else {
            continue;
        };
        match read_validated_stem_file(&stems_dir, &candidate, expected_size_bytes) {
            Ok(bytes) => return Ok(bytes),
            Err(err) => last_error = Some(err),
        }
    }

    Err(last_error.unwrap_or_else(|| "Local stem file not found.".to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_storage() -> (PathBuf, DesktopStorage) {
        let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let root =
            std::env::temp_dir().join(format!("gt-stem-io-test-{}-{seq}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let storage =
            DesktopStorage::new(root.join("cfg"), root.join("data"), false).expect("storage");
        (root, storage)
    }

    #[test]
    fn reads_valid_desktop_wav_and_mp3_stems_with_size_verification() {
        let (root, storage) = temp_storage();
        let stems_dir = storage.tracks_dir().join("job_abc123").join("stems");
        fs::create_dir_all(&stems_dir).expect("mkdir");
        let payload = b"RIFF0000WAVEfmt data12345678";
        fs::write(stems_dir.join("lead_guitar.wav"), payload).expect("write wav");
        fs::write(stems_dir.join("drums.mp3"), b"ID3dummy").expect("write mp3");

        let wav = read_local_stem_bytes(
            &storage,
            "job_abc123",
            "lead_guitar",
            Some("lead_guitar.wav"),
            Some(payload.len() as u64),
        )
        .expect("read wav");
        assert_eq!(wav, payload);

        let mp3 =
            read_local_stem_bytes(&storage, "job_abc123", "drums", None, None).expect("probe mp3");
        assert_eq!(mp3, b"ID3dummy");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_traversal_and_invalid_filenames() {
        let (root, storage) = temp_storage();
        assert!(read_local_stem_bytes(&storage, "../etc", "drums", None, None).is_err());
        assert!(read_local_stem_bytes(&storage, "job1", "../drums", None, None).is_err());
        assert!(read_local_stem_bytes(&storage, "job1", "Drums", None, None).is_err());
        assert!(read_local_stem_bytes(&storage, "job1", "drums", Some("bass.wav"), None).is_err());
        assert!(read_local_stem_bytes(&storage, "job1", "drums", Some("drums.exe"), None).is_err());
        assert!(
            read_local_stem_bytes(&storage, "job1", "drums", Some("../drums.wav"), None).is_err()
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_size_mismatch_so_caller_can_fall_back_to_http() {
        let (root, storage) = temp_storage();
        let stems_dir = storage.tracks_dir().join("job_size").join("stems");
        fs::create_dir_all(&stems_dir).expect("mkdir");
        fs::write(stems_dir.join("bass.wav"), b"12345678").expect("write wav");

        let err = read_local_stem_bytes(&storage, "job_size", "bass", Some("bass.wav"), Some(999))
            .expect_err("size mismatch must fail");
        assert!(err.contains("size did not match"));

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_stem_files() {
        use std::os::unix::fs::symlink;

        let (root, storage) = temp_storage();
        let secret = root.join("secret.wav");
        fs::write(&secret, b"top-secret-audio").expect("write secret");
        let stems_dir = storage.tracks_dir().join("job_sym").join("stems");
        fs::create_dir_all(&stems_dir).expect("mkdir");
        symlink(&secret, stems_dir.join("vocals.wav")).expect("symlink");

        let err = read_local_stem_bytes(&storage, "job_sym", "vocals", Some("vocals.wav"), None)
            .expect_err("symlink must be rejected");
        assert!(err.contains("symlink"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn falls_back_to_synced_tracks_dir_when_tracks_dir_has_no_match() {
        let (root, storage) = temp_storage();
        let stems_dir = storage.synced_tracks_dir().join("synced_1").join("stems");
        fs::create_dir_all(&stems_dir).expect("mkdir");
        fs::write(stems_dir.join("guitar.mp3"), b"synced-mp3-bytes").expect("write");

        let bytes = read_local_stem_bytes(&storage, "synced_1", "guitar", Some("guitar.mp3"), None)
            .expect("read synced stem");
        assert_eq!(bytes, b"synced-mp3-bytes");

        let _ = fs::remove_dir_all(&root);
    }
}
