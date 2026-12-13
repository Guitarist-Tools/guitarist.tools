use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;

const ALLOWED_VIDEO_EXTENSIONS: &[&str] = &["mp4", "webm", "mov", "mkv", "wav"];
const WAV_HEADER_LEN: u64 = 44;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSessionStart {
    pub session_id: String,
    pub target_path: String,
    pub movies_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSaveResult {
    pub saved_path: String,
    pub bytes_written: u64,
}

struct ActiveRecording {
    part_path: PathBuf,
    final_path: PathBuf,
    writer: BufWriter<File>,
    bytes_written: u64,
}

/// Manages chunked streaming writes of play-along video recordings directly into the OS Movies directory.
pub struct VideoRecordingManager {
    next_id: AtomicU64,
    sessions: Mutex<HashMap<String, ActiveRecording>>,
}

impl VideoRecordingManager {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            sessions: Mutex::new(HashMap::new()),
        }
    }

    pub fn begin_session(
        &self,
        movies_dir: &Path,
        raw_filename: &str,
    ) -> Result<RecordingSessionStart, String> {
        fs::create_dir_all(movies_dir).map_err(|e| {
            format!(
                "Could not prepare Movies directory {}: {e}",
                movies_dir.display()
            )
        })?;

        let clean_name = sanitize_video_filename(raw_filename);
        let final_path = resolve_unique_video_path(movies_dir, &clean_name);
        let part_path = build_part_path(&final_path);

        let file = File::create(&part_path).map_err(|e| {
            format!(
                "Failed to create recording file {}: {e}",
                part_path.display()
            )
        })?;

        let seq = self.next_id.fetch_add(1, Ordering::Relaxed);
        let session_id = format!("rec-{}-{seq}", std::process::id());

        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Recording session lock poisoned".to_string())?;
        guard.insert(
            session_id.clone(),
            ActiveRecording {
                part_path,
                final_path: final_path.clone(),
                writer: BufWriter::new(file),
                bytes_written: 0,
            },
        );

        Ok(RecordingSessionStart {
            session_id,
            target_path: final_path.to_string_lossy().to_string(),
            movies_dir: movies_dir.to_string_lossy().to_string(),
        })
    }

    pub fn append_chunk(&self, session_id: &str, chunk: &[u8]) -> Result<u64, String> {
        if chunk.is_empty() {
            return Ok(0);
        }
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Recording session lock poisoned".to_string())?;
        let active = guard
            .get_mut(session_id)
            .ok_or_else(|| format!("Recording session '{session_id}' is not active."))?;
        active
            .writer
            .write_all(chunk)
            .map_err(|e| format!("Failed writing recording chunk: {e}"))?;
        active.bytes_written += chunk.len() as u64;
        Ok(active.bytes_written)
    }

    pub fn finish_session(&self, session_id: &str) -> Result<RecordingSaveResult, String> {
        let active = {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Recording session lock poisoned".to_string())?;
            guard
                .remove(session_id)
                .ok_or_else(|| format!("Recording session '{session_id}' is not active."))?
        };

        let ActiveRecording {
            part_path,
            final_path,
            writer,
            bytes_written,
        } = active;
        let part_guard = crate::temp_file::TempFileGuard::new(part_path);
        // Bind `writer` after `part_guard` so any early `?` closes the file handle before Drop removes `.part` (required on Windows).
        let mut writer = writer;

        writer
            .flush()
            .map_err(|e| format!("Failed to flush video recording: {e}"))?;
        drop(writer);

        if bytes_written == 0 {
            return Err("No recording data was captured before stopping.".to_string());
        }

        if final_path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("wav"))
        {
            patch_wav_chunk_sizes(part_guard.path(), bytes_written)?;
        }

        fs::rename(part_guard.path(), &final_path)
            .map_err(|e| format!("Failed to finalize recording {}: {e}", final_path.display()))?;
        part_guard.defuse();

        Ok(RecordingSaveResult {
            saved_path: final_path.to_string_lossy().to_string(),
            bytes_written,
        })
    }

    pub fn cancel_session(&self, session_id: &str) {
        let active = {
            let Ok(mut guard) = self.sessions.lock() else {
                return;
            };
            guard.remove(session_id)
        };
        if let Some(recording) = active {
            drop(recording.writer);
            let _ = fs::remove_file(&recording.part_path);
        }
    }

    pub fn cancel_all(&self) {
        let drained: Vec<ActiveRecording> = {
            let Ok(mut guard) = self.sessions.lock() else {
                return;
            };
            guard.drain().map(|(_, v)| v).collect()
        };
        for recording in drained {
            drop(recording.writer);
            let _ = fs::remove_file(&recording.part_path);
        }
    }
}

pub fn sanitize_video_filename(raw_name: &str) -> String {
    let base = Path::new(raw_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("guitar-session.mp4");

    let ext = Path::new(base)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .filter(|e| ALLOWED_VIDEO_EXTENSIONS.contains(&e.as_str()))
        .unwrap_or_else(|| "mp4".to_string());

    let raw_stem = Path::new(base)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("guitar-session");

    let cleaned: String = raw_stem
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let compact: String = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = compact.trim().trim_matches('-').trim();
    let stem = if trimmed.is_empty() {
        "guitar-session"
    } else {
        trimmed
    };
    format!("{stem}.{ext}")
}

pub fn resolve_unique_video_path(dir: &Path, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let stem = candidate
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("guitar-session");
    let ext = candidate
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("mp4");
    for idx in 2..=999 {
        let next = dir.join(format!("{stem} ({idx}).{ext}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-{}.{ext}", std::process::id()))
}

fn patch_wav_chunk_sizes(part_path: &Path, total_bytes: u64) -> Result<(), String> {
    if total_bytes <= WAV_HEADER_LEN {
        return Err("No audio samples were captured before stopping.".to_string());
    }
    let riff_size = u32::try_from(total_bytes - 8).unwrap_or(u32::MAX);
    let data_size = u32::try_from(total_bytes - WAV_HEADER_LEN).unwrap_or(u32::MAX);
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .open(part_path)
        .map_err(|e| format!("Failed opening WAV recording to finalize header: {e}"))?;
    file.seek(SeekFrom::Start(4))
        .and_then(|_| file.write_all(&riff_size.to_le_bytes()))
        .and_then(|()| file.seek(SeekFrom::Start(40)))
        .and_then(|_| file.write_all(&data_size.to_le_bytes()))
        .and_then(|()| file.flush())
        .map_err(|e| format!("Failed finalizing WAV header sizes: {e}"))
}

fn build_part_path(final_path: &Path) -> PathBuf {
    let mut name = final_path.file_name().map_or_else(
        || "guitar-session.mp4".into(),
        std::ffi::OsStr::to_os_string,
    );
    name.push(".part");
    final_path.with_file_name(name)
}

pub fn is_path_inside_dir(candidate: &Path, base_dir: &Path) -> bool {
    let Ok(canon_base) = fs::canonicalize(base_dir) else {
        return false;
    };
    let Ok(canon_candidate) = fs::canonicalize(candidate) else {
        return false;
    };
    canon_candidate.starts_with(&canon_base)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_video_filenames_and_enforces_allowed_extensions() {
        assert_eq!(
            sanitize_video_filename("../Seek & Destroy (2026-11-30).mp4"),
            "Seek - Destroy -2026-11-30.mp4"
        );
        assert_eq!(sanitize_video_filename("my-take.webm"), "my-take.webm");
        assert_eq!(sanitize_video_filename("my-take.wav"), "my-take.wav");
        assert_eq!(sanitize_video_filename("bad.exe"), "bad.mp4");
        assert_eq!(sanitize_video_filename("..."), "guitar-session.mp4");
    }

    #[test]
    fn streams_chunks_atomically_into_movies_dir_and_handles_collisions() {
        let dir =
            std::env::temp_dir().join(format!("guitarist-tools-rec-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mgr = VideoRecordingManager::new();

        let s1 = mgr
            .begin_session(&dir, "Run To The Hills.mp4")
            .expect("begin s1");
        assert!(s1.target_path.ends_with("Run To The Hills.mp4"));
        assert_eq!(
            mgr.append_chunk(&s1.session_id, b"hello ")
                .expect("chunk 1"),
            6
        );
        assert_eq!(
            mgr.append_chunk(&s1.session_id, b"video").expect("chunk 2"),
            11
        );
        let saved1 = mgr.finish_session(&s1.session_id).expect("finish s1");
        assert_eq!(saved1.bytes_written, 11);
        assert_eq!(
            fs::read(&saved1.saved_path).expect("read s1"),
            b"hello video"
        );

        // Second recording with same name gets unique suffix (2)
        let s2 = mgr
            .begin_session(&dir, "Run To The Hills.mp4")
            .expect("begin s2");
        assert!(s2.target_path.ends_with("Run To The Hills (2).mp4"));
        mgr.cancel_session(&s2.session_id);
        assert!(!Path::new(&s2.target_path).exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn finalizes_wav_recordings_with_exact_riff_and_data_sizes() {
        let dir = std::env::temp_dir().join(format!(
            "guitarist-tools-wav-rec-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let mgr = VideoRecordingManager::new();

        let session = mgr.begin_session(&dir, "5150 Lead Jam.wav").expect("begin");
        let mut header = [0u8; 44];
        header[0..4].copy_from_slice(b"RIFF");
        header[8..12].copy_from_slice(b"WAVE");
        header[12..16].copy_from_slice(b"fmt ");
        header[36..40].copy_from_slice(b"data");
        mgr.append_chunk(&session.session_id, &header)
            .expect("header");
        let pcm = vec![0x42u8; 96];
        mgr.append_chunk(&session.session_id, &pcm).expect("pcm");

        let saved = mgr.finish_session(&session.session_id).expect("finish");
        assert_eq!(saved.bytes_written, 140);
        let bytes = fs::read(&saved.saved_path).expect("read wav");
        assert_eq!(bytes.len(), 140);
        assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()), 132);
        assert_eq!(u32::from_le_bytes(bytes[40..44].try_into().unwrap()), 96);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn finish_session_deletes_part_file_when_rename_or_wav_header_fails() {
        let dir = std::env::temp_dir().join(format!(
            "guitarist-tools-rec-fail-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let mgr = VideoRecordingManager::new();

        // Case 1: fs::rename fails because a non-empty directory sits at target_path
        let s1 = mgr.begin_session(&dir, "blocked.mp4").expect("begin s1");
        mgr.append_chunk(&s1.session_id, b"video-data")
            .expect("chunk");
        let blocker = Path::new(&s1.target_path).join("blocker");
        fs::create_dir_all(&blocker).expect("mkdir blocker");
        fs::write(blocker.join("keep"), b"1").expect("write blocker");

        let err = mgr.finish_session(&s1.session_id).unwrap_err();
        assert!(err.contains("Failed to finalize recording"), "err={err}");
        let part1 = build_part_path(Path::new(&s1.target_path));
        assert!(!part1.exists(), "part file leaked at {}", part1.display());

        // Case 2: WAV validation fails (< 44 bytes) -> .part file is cleaned up
        let s2 = mgr.begin_session(&dir, "short.wav").expect("begin s2");
        mgr.append_chunk(&s2.session_id, b"RIFF1234")
            .expect("short chunk");
        let wav_err = mgr.finish_session(&s2.session_id).unwrap_err();
        assert!(wav_err.contains("No audio samples"), "err={wav_err}");
        let part2 = build_part_path(Path::new(&s2.target_path));
        assert!(!part2.exists(), "wav part leaked at {}", part2.display());

        let _ = fs::remove_dir_all(&dir);
    }
}
