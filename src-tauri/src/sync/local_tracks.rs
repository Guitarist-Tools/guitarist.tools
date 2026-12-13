//! Localhost HTTP media server serving synced offline songs from `<data_dir>/synced-tracks/`.
//!
//! Exposes the exact same REST endpoints as the desktop `tracks-engine` (`/health`, `/jobs`,
//! `/jobs/:id/stems/:name`, `/jobs/:id/artwork`, `/jobs/:id/beat-map`, `DELETE /jobs/:id`) so
//! `TrackLibraryView` and `StemMixer` work natively and offline on iPhone and Android.

use std::fs;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread;

use serde_json::{Value, json};

use crate::storage::DesktopStorage;

use super::http::{
    content_type_for_name, find_artwork_in_dir, is_safe_segment, percent_decode, read_http_request,
    stream_file_response, write_cors_preflight, write_json_response,
};

const SYNCED_INDEX_FILE: &str = "jobs.json";
const MAX_LOCAL_TRACK_CONNS: usize = 32;

struct ActiveLocalConnGuard {
    counter: Arc<AtomicUsize>,
}

impl Drop for ActiveLocalConnGuard {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Starts a lightweight localhost HTTP server (`127.0.0.1:0`) serving synced offline songs.
pub fn spawn_local_tracks_server(
    storage: Arc<DesktopStorage>,
    stop_flag: Arc<AtomicBool>,
) -> Result<String, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed binding local synced tracks server: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed reading local synced tracks port: {e}"))?
        .port();
    let _ = listener.set_nonblocking(true);
    let active_conns = Arc::new(AtomicUsize::new(0));

    thread::spawn(move || {
        while !stop_flag.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let prev = active_conns.fetch_add(1, Ordering::AcqRel);
                    if prev >= MAX_LOCAL_TRACK_CONNS {
                        active_conns.fetch_sub(1, Ordering::AcqRel);
                        drop(stream);
                        continue;
                    }
                    let _ = stream.set_nonblocking(false);
                    let st = Arc::clone(&storage);
                    let guard = ActiveLocalConnGuard {
                        counter: Arc::clone(&active_conns),
                    };
                    thread::spawn(move || {
                        let _guard = guard;
                        handle_local_request(&mut stream, &st);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(std::time::Duration::from_millis(35));
                }
                Err(_) => break,
            }
        }
    });

    Ok(format!("http://127.0.0.1:{port}"))
}

/// Reads all locally synced `TrackJobRecord` JSON objects from `<data_dir>/synced-tracks/jobs.json`.
pub fn load_synced_jobs(storage: &DesktopStorage) -> Vec<Value> {
    let index_path = storage.synced_tracks_dir().join(SYNCED_INDEX_FILE);
    let Ok(raw) = fs::read_to_string(index_path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<Value>>(&raw).unwrap_or_default()
}

/// Inserts or updates a synced `TrackJobRecord` in `<data_dir>/synced-tracks/jobs.json`.
pub fn upsert_synced_job(storage: &DesktopStorage, job: Value) -> Result<(), String> {
    let dir = storage.synced_tracks_dir();
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed creating synced-tracks directory: {e}"))?;
    let Some(job_id) = job.get("id").and_then(Value::as_str) else {
        return Err("Synced job record is missing id".to_string());
    };

    let mut jobs = load_synced_jobs(storage);
    if let Some(existing) = jobs
        .iter_mut()
        .find(|j| j.get("id").and_then(Value::as_str) == Some(job_id))
    {
        *existing = job;
    } else {
        jobs.insert(0, job);
    }
    write_jobs_index(&dir, &jobs)
}

/// Removes a locally synced song (both its audio directory and its `jobs.json` entry).
pub fn delete_synced_job(storage: &DesktopStorage, job_id: &str) -> Result<(), String> {
    if !is_safe_segment(job_id) {
        return Err("Invalid song id".to_string());
    }
    let dir = storage.synced_tracks_dir();
    let job_dir = dir.join(job_id);
    if job_dir.is_dir() {
        let _ = fs::remove_dir_all(&job_dir);
    }
    let jobs: Vec<Value> = load_synced_jobs(storage)
        .into_iter()
        .filter(|j| j.get("id").and_then(Value::as_str) != Some(job_id))
        .collect();
    write_jobs_index(&dir, &jobs)
}

fn write_jobs_index(dir: &Path, jobs: &[Value]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("Failed creating {}: {e}", dir.display()))?;
    let path = dir.join(SYNCED_INDEX_FILE);
    let tmp_guard = crate::temp_file::TempFileGuard::new(dir.join("jobs.json.tmp"));
    let serialized =
        serde_json::to_string_pretty(jobs).map_err(|e| format!("Serialize jobs failed: {e}"))?;
    fs::write(tmp_guard.path(), serialized).map_err(|e| format!("Write temp jobs failed: {e}"))?;
    fs::rename(tmp_guard.path(), &path).map_err(|e| format!("Commit jobs index failed: {e}"))?;
    tmp_guard.defuse();
    Ok(())
}

fn handle_local_request(stream: &mut TcpStream, storage: &DesktopStorage) {
    let Ok(req) = read_http_request(stream) else {
        return;
    };
    if req.method == "OPTIONS" {
        write_cors_preflight(stream);
        return;
    }

    let path = req.path.trim_end_matches('/');
    let range = req.headers.get("range").map(String::as_str);

    if req.method == "GET" && path == "/health" {
        write_json_response(
            stream,
            200,
            "OK",
            &json!({
                "status": "ok",
                "device": "iOS / Offline Synced Library",
                "ffmpegAvailable": false,
                "beatTrackerAvailable": true,
                "guitarSplitAvailable": true,
                "version": env!("CARGO_PKG_VERSION"),
            }),
        );
        return;
    }

    if req.method == "GET" && path == "/jobs" {
        let jobs = load_synced_jobs(storage);
        write_json_response(stream, 200, "OK", &jobs);
        return;
    }

    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    if segments.first() == Some(&"recordings") && segments.len() == 3 && req.method == "GET" {
        handle_recording_file_route(stream, storage, segments[1], segments[2], range);
        return;
    }
    if segments.first() != Some(&"jobs") || segments.len() < 2 {
        write_json_response(
            stream,
            404,
            "Not Found",
            &json!({ "detail": "Route not found" }),
        );
        return;
    }

    handle_job_route(stream, storage, &req.method, &segments, range);
}

fn handle_recording_file_route(
    stream: &mut TcpStream,
    storage: &DesktopStorage,
    raw_id: &str,
    raw_file: &str,
    range: Option<&str>,
) {
    let rec_id = percent_decode(raw_id);
    let file_name = percent_decode(raw_file);
    if !is_safe_segment(&rec_id)
        || !is_safe_segment(&file_name)
        || !crate::mobile_recordings::is_allowed_recording_audio_filename(&file_name)
    {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid recording path" }),
        );
        return;
    }
    let path = storage.recordings_dir().join(&rec_id).join(&file_name);
    if !path.is_file() {
        write_json_response(
            stream,
            404,
            "Not Found",
            &json!({ "detail": "Recording audio not found" }),
        );
        return;
    }
    stream_file_response(stream, &path, content_type_for_name(&file_name), range);
}

fn handle_job_route(
    stream: &mut TcpStream,
    storage: &DesktopStorage,
    method: &str,
    segments: &[&str],
    range: Option<&str>,
) {
    let job_id = percent_decode(segments[1]);
    if !is_safe_segment(&job_id) {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid song identifier" }),
        );
        return;
    }

    match (method, segments.len()) {
        ("GET", 2) => {
            let found = load_synced_jobs(storage)
                .into_iter()
                .find(|j| j.get("id").and_then(Value::as_str) == Some(job_id.as_str()));
            match found {
                Some(job) => write_json_response(stream, 200, "OK", &job),
                None => write_json_response(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Synced song not found" }),
                ),
            }
        }
        ("DELETE", 2) => match delete_synced_job(storage, &job_id) {
            Ok(()) => write_json_response(stream, 200, "OK", &json!({ "deleted": true })),
            Err(err) => write_json_response(stream, 400, "Bad Request", &json!({ "detail": err })),
        },
        ("GET", 3) if segments[2] == "artwork" => {
            if let Some(art_path) = find_artwork_in_dir(&storage.synced_tracks_dir().join(&job_id))
            {
                let name = art_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("artwork.jpg");
                stream_file_response(stream, &art_path, content_type_for_name(name), range);
            } else {
                write_json_response(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Artwork not found" }),
                );
            }
        }
        ("GET", 3) if segments[2] == "beat-map" => {
            let job_dir = storage.synced_tracks_dir().join(&job_id);
            let beat_path = ["beat-map.json", "beat_map.json"]
                .iter()
                .map(|name| job_dir.join(name))
                .find(|path| path.is_file());
            if let Some(path) = beat_path {
                stream_file_response(stream, &path, "application/json; charset=utf-8", None);
            } else {
                write_json_response(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Beat map not available for this song" }),
                );
            }
        }
        ("GET", 4) if segments[2] == "stems" => {
            let stem_key = percent_decode(segments[3]);
            if !is_safe_segment(&stem_key) {
                write_json_response(
                    stream,
                    400,
                    "Bad Request",
                    &json!({ "detail": "Invalid stem identifier" }),
                );
                return;
            }
            let stems_dir = storage.synced_tracks_dir().join(&job_id).join("stems");
            let resolved = resolve_local_stem(&stems_dir, &stem_key);
            match resolved {
                Some(path) => {
                    let fname = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("stem.mp3");
                    stream_file_response(stream, &path, content_type_for_name(fname), range);
                }
                None => write_json_response(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Stem file not found" }),
                ),
            }
        }
        _ => {
            write_json_response(
                stream,
                404,
                "Not Found",
                &json!({ "detail": "Endpoint not found" }),
            );
        }
    }
}

fn resolve_local_stem(stems_dir: &Path, stem_key: &str) -> Option<PathBuf> {
    let exact = stems_dir.join(stem_key);
    if exact.is_file() {
        return Some(exact);
    }
    for ext in ["mp3", "wav", "flac", "ogg"] {
        let candidate = stems_dir.join(format!("{stem_key}.{ext}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    use super::*;

    fn http_raw(port: u16, req: &str) -> String {
        let mut s = TcpStream::connect(format!("127.0.0.1:{port}")).expect("connect");
        s.write_all(req.as_bytes()).expect("write");
        let mut out = Vec::new();
        s.read_to_end(&mut out).expect("read");
        String::from_utf8_lossy(&out).to_string()
    }

    #[test]
    fn loopback_server_streams_recording_wav_with_range_and_rejects_bad_paths() {
        let root =
            std::env::temp_dir().join(format!("gt-local-tracks-rec-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let storage = Arc::new(
            DesktopStorage::new(root.join("cfg"), root.join("data"), false).expect("storage"),
        );
        let take_dir = storage.recordings_dir().join("rec-loop-1");
        fs::create_dir_all(&take_dir).expect("mkdir");
        fs::write(
            take_dir.join("wet.wav"),
            b"0123456789ABCDEF0123456789ABCDEF",
        )
        .expect("wav");
        fs::write(take_dir.join("meta.json"), b"{}").expect("meta");

        let stop = Arc::new(AtomicBool::new(false));
        let url = spawn_local_tracks_server(Arc::clone(&storage), Arc::clone(&stop)).expect("srv");
        let port: u16 = url
            .rsplit(':')
            .next()
            .expect("port")
            .parse()
            .expect("parse port");

        let ok = http_raw(
            port,
            "GET /recordings/rec-loop-1/wet.wav HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        );
        assert!(ok.starts_with("HTTP/1.1 200 OK"), "unexpected: {ok}");
        assert!(ok.contains("Cache-Control: no-store"));
        assert!(ok.ends_with("0123456789ABCDEF0123456789ABCDEF"));

        let partial = http_raw(
            port,
            "GET /recordings/rec-loop-1/wet.wav HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=0-15\r\nConnection: close\r\n\r\n",
        );
        assert!(partial.starts_with("HTTP/1.1 206 Partial Content"));
        assert!(partial.ends_with("0123456789ABCDEF"));

        let bad_meta = http_raw(
            port,
            "GET /recordings/rec-loop-1/meta.json HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        );
        assert!(bad_meta.starts_with("HTTP/1.1 400 Bad Request"));

        let bad_dot = http_raw(
            port,
            "GET /recordings/./wet.wav HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
        );
        assert!(bad_dot.starts_with("HTTP/1.1 400 Bad Request"));

        stop.store(true, Ordering::Relaxed);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_jobs_index_cleans_temp_file_when_rename_fails() {
        let dir = std::env::temp_dir().join(format!("gt-jobs-rename-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let blocker = dir.join(SYNCED_INDEX_FILE).join("blocker");
        fs::create_dir_all(&blocker).expect("mkdir blocker");
        fs::write(blocker.join("keep"), b"1").expect("write blocker");

        let err = write_jobs_index(&dir, &[]).unwrap_err();
        assert!(err.contains("Commit jobs index failed"), "err={err}");
        assert!(!dir.join("jobs.json.tmp").exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
