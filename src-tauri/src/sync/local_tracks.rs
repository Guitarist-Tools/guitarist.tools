//! Localhost HTTP media server serving synced offline songs from `<data_dir>/synced-tracks/`.
//!
//! Exposes the exact same REST endpoints as the desktop `tracks-engine` (`/health`, `/jobs`,
//! `/jobs/:id/stems/:name`, `/jobs/:id/artwork`, `/jobs/:id/beat-map`, `DELETE /jobs/:id`) so
//! `TrackLibraryView` and `StemMixer` work natively and offline on iPhone and Android.

use std::fs;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use serde_json::{Value, json};

use crate::storage::DesktopStorage;

use super::http::{
    content_type_for_name, find_artwork_in_dir, is_allowed_webview_origin, is_loopback_host,
    is_safe_segment, percent_decode, read_http_request, stream_file_response_cors,
    write_cors_preflight_for_origin, write_json_response_cors,
};

const SYNCED_INDEX_FILE: &str = "jobs.json";
const MAX_LOCAL_TRACK_CONNS: usize = 32;

static SYNCED_JOBS_LOCK: Mutex<()> = Mutex::new(());
static SYNCED_JOBS_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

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
                        handle_local_request(&mut stream, &st, port);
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

fn load_synced_jobs_unlocked(storage: &DesktopStorage) -> Vec<Value> {
    let index_path = storage.synced_tracks_dir().join(SYNCED_INDEX_FILE);
    let Ok(raw) = fs::read_to_string(index_path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<Value>>(&raw).unwrap_or_default()
}

/// Reads all locally synced `TrackJobRecord` JSON objects from `<data_dir>/synced-tracks/jobs.json`.
pub fn load_synced_jobs(storage: &DesktopStorage) -> Vec<Value> {
    let _guard = SYNCED_JOBS_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    load_synced_jobs_unlocked(storage)
}

/// Inserts or updates a synced `TrackJobRecord` in `<data_dir>/synced-tracks/jobs.json`.
pub fn upsert_synced_job(storage: &DesktopStorage, job: Value) -> Result<(), String> {
    let dir = storage.synced_tracks_dir();
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed creating synced-tracks directory: {e}"))?;
    let Some(job_id) = job.get("id").and_then(Value::as_str).map(str::to_string) else {
        return Err("Synced job record is missing id".to_string());
    };

    let _guard = SYNCED_JOBS_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut jobs = load_synced_jobs_unlocked(storage);
    if let Some(existing) = jobs
        .iter_mut()
        .find(|j| j.get("id").and_then(Value::as_str) == Some(job_id.as_str()))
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
    let _guard = SYNCED_JOBS_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let dir = storage.synced_tracks_dir();
    let job_dir = dir.join(job_id);
    if job_dir.is_dir() {
        let _ = fs::remove_dir_all(&job_dir);
    }
    let jobs: Vec<Value> = load_synced_jobs_unlocked(storage)
        .into_iter()
        .filter(|j| j.get("id").and_then(Value::as_str) != Some(job_id))
        .collect();
    write_jobs_index(&dir, &jobs)
}

fn write_jobs_index(dir: &Path, jobs: &[Value]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("Failed creating {}: {e}", dir.display()))?;
    let path = dir.join(SYNCED_INDEX_FILE);
    let seq = SYNCED_JOBS_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!("jobs.{}.{seq}.tmp", std::process::id());
    let tmp_guard = crate::temp_file::TempFileGuard::new(dir.join(tmp_name));
    let serialized =
        serde_json::to_string_pretty(jobs).map_err(|e| format!("Serialize jobs failed: {e}"))?;
    fs::write(tmp_guard.path(), serialized).map_err(|e| format!("Write temp jobs failed: {e}"))?;
    fs::rename(tmp_guard.path(), &path).map_err(|e| format!("Commit jobs index failed: {e}"))?;
    tmp_guard.defuse();
    Ok(())
}

fn handle_local_request(stream: &mut TcpStream, storage: &DesktopStorage, bound_port: u16) {
    let Ok(req) = read_http_request(stream) else {
        return;
    };
    if let Some(host) = req.headers.get("host").map(String::as_str)
        && !is_loopback_host(host, Some(bound_port))
    {
        write_json_response_cors(
            stream,
            403,
            "Forbidden",
            &json!({ "detail": "Non-loopback Host header rejected" }),
            None,
        );
        return;
    }
    let cors_origin = match req.headers.get("origin").map(String::as_str) {
        Some(origin) if is_allowed_webview_origin(origin) => Some(origin),
        Some(_) => {
            write_json_response_cors(
                stream,
                403,
                "Forbidden",
                &json!({ "detail": "Untrusted Origin rejected" }),
                None,
            );
            return;
        }
        None => None,
    };
    if req.method == "OPTIONS" {
        if let Some(origin) = cors_origin {
            write_cors_preflight_for_origin(stream, origin);
        } else {
            write_json_response_cors(
                stream,
                403,
                "Forbidden",
                &json!({ "detail": "Preflight requires an allowed Origin" }),
                None,
            );
        }
        return;
    }

    let path = req.path.trim_end_matches('/');
    let range = req.headers.get("range").map(String::as_str);

    if req.method == "GET" && path == "/health" {
        write_json_response_cors(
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
            cors_origin,
        );
        return;
    }

    if req.method == "GET" && path == "/jobs" {
        let jobs = load_synced_jobs(storage);
        write_json_response_cors(stream, 200, "OK", &jobs, cors_origin);
        return;
    }

    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    if segments.first() == Some(&"recordings") && segments.len() == 3 && req.method == "GET" {
        handle_recording_file_route(
            stream,
            storage,
            segments[1],
            segments[2],
            range,
            cors_origin,
        );
        return;
    }
    if segments.first() != Some(&"jobs") || segments.len() < 2 {
        write_json_response_cors(
            stream,
            404,
            "Not Found",
            &json!({ "detail": "Route not found" }),
            cors_origin,
        );
        return;
    }

    handle_job_route(stream, storage, &req.method, &segments, range, cors_origin);
}

fn handle_recording_file_route(
    stream: &mut TcpStream,
    storage: &DesktopStorage,
    raw_id: &str,
    raw_file: &str,
    range: Option<&str>,
    cors_origin: Option<&str>,
) {
    let rec_id = percent_decode(raw_id);
    let file_name = percent_decode(raw_file);
    if !is_safe_segment(&rec_id)
        || !is_safe_segment(&file_name)
        || !crate::mobile_recordings::is_allowed_recording_audio_filename(&file_name)
    {
        write_json_response_cors(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid recording path" }),
            cors_origin,
        );
        return;
    }
    let path = storage.recordings_dir().join(&rec_id).join(&file_name);
    if !path.is_file() {
        write_json_response_cors(
            stream,
            404,
            "Not Found",
            &json!({ "detail": "Recording audio not found" }),
            cors_origin,
        );
        return;
    }
    stream_file_response_cors(
        stream,
        &path,
        content_type_for_name(&file_name),
        range,
        cors_origin,
    );
}

fn handle_job_route(
    stream: &mut TcpStream,
    storage: &DesktopStorage,
    method: &str,
    segments: &[&str],
    range: Option<&str>,
    cors_origin: Option<&str>,
) {
    let job_id = percent_decode(segments[1]);
    if !is_safe_segment(&job_id) {
        write_json_response_cors(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid song identifier" }),
            cors_origin,
        );
        return;
    }

    match (method, segments.len()) {
        ("GET", 2) => {
            let found = load_synced_jobs(storage)
                .into_iter()
                .find(|j| j.get("id").and_then(Value::as_str) == Some(job_id.as_str()));
            match found {
                Some(job) => write_json_response_cors(stream, 200, "OK", &job, cors_origin),
                None => write_json_response_cors(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Synced song not found" }),
                    cors_origin,
                ),
            }
        }
        ("DELETE", 2) => match delete_synced_job(storage, &job_id) {
            Ok(()) => write_json_response_cors(
                stream,
                200,
                "OK",
                &json!({ "deleted": true }),
                cors_origin,
            ),
            Err(err) => write_json_response_cors(
                stream,
                400,
                "Bad Request",
                &json!({ "detail": err }),
                cors_origin,
            ),
        },
        ("GET", 3) if segments[2] == "artwork" => {
            if let Some(art_path) = find_artwork_in_dir(&storage.synced_tracks_dir().join(&job_id))
            {
                let name = art_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("artwork.jpg");
                stream_file_response_cors(
                    stream,
                    &art_path,
                    content_type_for_name(name),
                    range,
                    cors_origin,
                );
            } else {
                write_json_response_cors(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Artwork not found" }),
                    cors_origin,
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
                stream_file_response_cors(
                    stream,
                    &path,
                    "application/json; charset=utf-8",
                    None,
                    cors_origin,
                );
            } else {
                write_json_response_cors(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Beat map not available for this song" }),
                    cors_origin,
                );
            }
        }
        ("GET", 4) if segments[2] == "stems" => {
            handle_job_stem_route(stream, storage, &job_id, segments[3], range, cors_origin);
        }
        _ => {
            write_json_response_cors(
                stream,
                404,
                "Not Found",
                &json!({ "detail": "Endpoint not found" }),
                cors_origin,
            );
        }
    }
}

fn handle_job_stem_route(
    stream: &mut TcpStream,
    storage: &DesktopStorage,
    job_id: &str,
    raw_stem: &str,
    range: Option<&str>,
    cors_origin: Option<&str>,
) {
    let stem_key = percent_decode(raw_stem);
    if !is_safe_segment(&stem_key) {
        write_json_response_cors(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid stem identifier" }),
            cors_origin,
        );
        return;
    }
    let stems_dir = storage.synced_tracks_dir().join(job_id).join("stems");
    match resolve_local_stem(&stems_dir, &stem_key) {
        Some(path) => {
            let fname = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("stem.mp3");
            stream_file_response_cors(
                stream,
                &path,
                content_type_for_name(fname),
                range,
                cors_origin,
            );
        }
        None => write_json_response_cors(
            stream,
            404,
            "Not Found",
            &json!({ "detail": "Stem file not found" }),
            cors_origin,
        ),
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

        let bad_host = http_raw(
            port,
            "GET /jobs HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n",
        );
        assert!(bad_host.starts_with("HTTP/1.1 403 Forbidden"));

        let bad_origin = http_raw(
            port,
            "GET /jobs HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n",
        );
        assert!(bad_origin.starts_with("HTTP/1.1 403 Forbidden"));
        assert!(!bad_origin.contains("Access-Control-Allow-Origin: *"));

        let allowed_origin = http_raw(
            port,
            "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: tauri://localhost\r\nConnection: close\r\n\r\n",
        );
        assert!(allowed_origin.starts_with("HTTP/1.1 200 OK"));
        assert!(allowed_origin.contains("Access-Control-Allow-Origin: tauri://localhost"));
        assert!(!allowed_origin.contains("Access-Control-Allow-Origin: *"));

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
        let leftover_tmps: Vec<_> = fs::read_dir(&dir)
            .expect("read_dir")
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(
            leftover_tmps.is_empty(),
            "expected no leftover .tmp files, found {leftover_tmps:?}"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_upserts_and_deletes_preserve_valid_json_without_lost_updates() {
        use std::collections::HashSet;

        let root =
            std::env::temp_dir().join(format!("gt-local-tracks-conc-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let storage = Arc::new(
            DesktopStorage::new(root.join("cfg"), root.join("data"), false).expect("storage"),
        );

        // Seed 8 jobs that will be deleted concurrently by worker threads
        for idx in 0..8 {
            upsert_synced_job(
                &storage,
                json!({ "id": format!("del-{idx}"), "song_title": format!("Delete {idx}") }),
            )
            .expect("seed delete job");
        }

        let mut handles = Vec::new();
        // 4 writer threads each inserting 10 unique persistent jobs (40 total)
        for t in 0..4 {
            let st = Arc::clone(&storage);
            handles.push(thread::spawn(move || {
                for j in 0..10 {
                    let id = format!("keep-{t}-{j}");
                    upsert_synced_job(
                        &st,
                        json!({ "id": id, "song_title": format!("Keep {t}-{j}") }),
                    )
                    .expect("concurrent upsert");
                }
            }));
        }
        // 2 deleter threads removing the 8 seeded jobs concurrently
        for d in 0..2 {
            let st = Arc::clone(&storage);
            handles.push(thread::spawn(move || {
                for idx in (d * 4)..((d + 1) * 4) {
                    delete_synced_job(&st, &format!("del-{idx}")).expect("concurrent delete");
                }
            }));
        }

        for h in handles {
            h.join().expect("worker joined");
        }

        // Index on disk must be valid JSON containing all 40 kept jobs and zero deleted jobs
        let raw = fs::read_to_string(storage.synced_tracks_dir().join(SYNCED_INDEX_FILE))
            .expect("read jobs.json");
        let parsed: Vec<Value> = serde_json::from_str(&raw).expect("valid JSON");
        let ids: HashSet<String> = parsed
            .iter()
            .filter_map(|v| v.get("id").and_then(Value::as_str).map(str::to_string))
            .collect();
        assert_eq!(parsed.len(), 40);
        assert_eq!(ids.len(), 40);
        for t in 0..4 {
            for j in 0..10 {
                assert!(ids.contains(&format!("keep-{t}-{j}")));
            }
        }
        for idx in 0..8 {
            assert!(!ids.contains(&format!("del-{idx}")));
        }

        let _ = fs::remove_dir_all(&root);
    }
}
