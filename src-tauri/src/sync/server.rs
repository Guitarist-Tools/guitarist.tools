//! Desktop LAN Pairing & Two-Way Sync HTTP server.
//!
//! Runs on `0.0.0.0:<ephemeral_port>` only when the user enables Pairing / Sync on Desktop.
//! Enforces constant-time 6-digit PIN verification (max 5 failed attempts, 10-minute expiry),
//! 256-bit Bearer token auth for all data/song endpoints, and strict path-segment validation.

use std::fs;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};

use crate::storage::DesktopStorage;
use crate::tracks::TracksEngineManager;

use super::http::{
    content_type_for_name, http_json_request, is_safe_segment, percent_decode, read_http_request,
    stream_file_response, write_cors_preflight, write_json_response,
};
use super::merge::{merge_practice_documents, merge_tab_libraries};
use super::{ct_eq, generate_hex_token, generate_six_digit_pin};

const PIN_TTL: Duration = Duration::from_secs(600);
const MAX_PIN_ATTEMPTS: u32 = 5;

/// Shared mutable state for an active Desktop LAN sync server.
pub struct LanServerState {
    pub device_name: String,
    pub active_pin: Option<String>,
    pub pin_expires_at: Option<Instant>,
    pub failed_pin_attempts: u32,
    pub authorized_tokens: Vec<String>,
    pub paired_clients: Vec<String>,
    pub last_sync_iso: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairRequest {
    pin: String,
    device_name: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeRequest {
    practice: Option<Value>,
    tab_library: Option<Value>,
}

/// Summary of an extracted Desktop song advertised to paired mobile devices.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSongSummary {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub duration_seconds: f64,
    pub stem_count: usize,
    pub total_bytes: u64,
    pub has_artwork: bool,
    pub has_beat_map: bool,
    pub mode: String,
    pub synced_locally: bool,
}

/// Spawns the LAN Pairing & Sync HTTP server and returns the bound TCP port.
pub fn spawn_lan_server(
    app: AppHandle,
    storage: Arc<DesktopStorage>,
    tracks_mgr: Arc<TracksEngineManager>,
    state: Arc<Mutex<LanServerState>>,
    stop_flag: Arc<AtomicBool>,
) -> Result<u16, String> {
    let listener = TcpListener::bind("0.0.0.0:0")
        .map_err(|e| format!("Failed binding LAN sync server: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed reading LAN sync port: {e}"))?
        .port();
    let _ = listener.set_nonblocking(true);

    thread::spawn(move || {
        while !stop_flag.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let app_c = app.clone();
                    let st = Arc::clone(&storage);
                    let tr = Arc::clone(&tracks_mgr);
                    let shared = Arc::clone(&state);
                    thread::spawn(move || {
                        handle_lan_request(&mut stream, &app_c, &st, &tr, &shared);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(35));
                }
                Err(_) => break,
            }
        }
    });

    Ok(port)
}

/// Issues a fresh 6-digit pairing PIN valid for 10 minutes.
pub fn rotate_pairing_pin(state: &Mutex<LanServerState>) -> Result<String, String> {
    let pin = generate_six_digit_pin()?;
    let mut guard = state
        .lock()
        .map_err(|_| "Sync server state lock poisoned".to_string())?;
    guard.active_pin = Some(pin.clone());
    guard.pin_expires_at = Some(Instant::now() + PIN_TTL);
    guard.failed_pin_attempts = 0;
    Ok(pin)
}

fn handle_lan_request(
    stream: &mut TcpStream,
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
    state: &Mutex<LanServerState>,
) {
    let Ok(req) = read_http_request(stream) else {
        return;
    };
    if req.method == "OPTIONS" {
        write_cors_preflight(stream);
        return;
    }

    let path = req.path.trim_end_matches('/');

    if req.method == "GET" && path == "/sync/ping" {
        let device_name = state.lock().map_or_else(
            |_| "Guitarist Tools Desktop".to_string(),
            |g| g.device_name.clone(),
        );
        write_json_response(
            stream,
            200,
            "OK",
            &json!({
                "app": "guitarist.tools",
                "deviceName": device_name,
                "version": env!("CARGO_PKG_VERSION"),
            }),
        );
        return;
    }

    if req.method == "POST" && path == "/sync/pair" {
        handle_pair(stream, &req.body, state);
        return;
    }

    if !verify_bearer(req.headers.get("authorization").map(String::as_str), state) {
        write_json_response(
            stream,
            401,
            "Unauthorized",
            &json!({ "detail": "Invalid or expired pairing token. Pair your device again." }),
        );
        return;
    }

    if req.method == "POST" && path == "/sync/merge" {
        handle_merge(stream, &req.body, app, storage, state);
        return;
    }

    if req.method == "GET" && path == "/sync/songs" {
        let songs = collect_desktop_songs(app, storage, tracks_mgr);
        write_json_response(stream, 200, "OK", &songs);
        return;
    }

    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    if segments.len() >= 4 && segments[0] == "sync" && segments[1] == "songs" {
        let job_id = percent_decode(segments[2]);
        if !is_safe_segment(&job_id) {
            write_json_response(
                stream,
                400,
                "Bad Request",
                &json!({ "detail": "Invalid song id" }),
            );
            return;
        }
        handle_song_subroute(stream, app, storage, tracks_mgr, &job_id, &segments[3..]);
        return;
    }

    write_json_response(
        stream,
        404,
        "Not Found",
        &json!({ "detail": "Sync endpoint not found" }),
    );
}

fn handle_pair(stream: &mut TcpStream, body: &[u8], state: &Mutex<LanServerState>) {
    let Ok(payload) = serde_json::from_slice::<PairRequest>(body) else {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Expected JSON body with 6-digit pin" }),
        );
        return;
    };

    let clean_pin: String = payload.pin.chars().filter(char::is_ascii_digit).collect();

    let Ok(mut guard) = state.lock() else {
        write_json_response(
            stream,
            500,
            "Internal Server Error",
            &json!({ "detail": "Sync lock error" }),
        );
        return;
    };

    let expired = guard.pin_expires_at.is_none_or(|exp| Instant::now() > exp);
    let Some(expected_pin) = guard.active_pin.clone() else {
        write_json_response(
            stream,
            403,
            "Forbidden",
            &json!({ "detail": "Pairing PIN is not active. Generate a new PIN on your computer." }),
        );
        return;
    };
    if expired || guard.failed_pin_attempts >= MAX_PIN_ATTEMPTS {
        guard.active_pin = None;
        write_json_response(
            stream,
            403,
            "Forbidden",
            &json!({ "detail": "Pairing PIN expired. Generate a fresh PIN on your computer." }),
        );
        return;
    }
    if !ct_eq(clean_pin.as_bytes(), expected_pin.as_bytes()) {
        guard.failed_pin_attempts += 1;
        if guard.failed_pin_attempts >= MAX_PIN_ATTEMPTS {
            guard.active_pin = None;
        }
        write_json_response(
            stream,
            401,
            "Unauthorized",
            &json!({ "detail": "Incorrect 6-digit pairing PIN." }),
        );
        return;
    }

    let Ok(token) = generate_hex_token() else {
        write_json_response(
            stream,
            500,
            "Internal Server Error",
            &json!({ "detail": "Failed generating pairing token" }),
        );
        return;
    };

    // Consume the one-time PIN and register the paired device token.
    guard.active_pin = None;
    guard.failed_pin_attempts = 0;
    guard.authorized_tokens.push(token.clone());
    let client_name = payload
        .device_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "iPhone / Mobile".to_string());
    if !guard.paired_clients.contains(&client_name) {
        guard.paired_clients.push(client_name);
    }
    let device_name = guard.device_name.clone();
    drop(guard);

    write_json_response(
        stream,
        200,
        "OK",
        &json!({
            "token": token,
            "deviceName": device_name,
            "version": env!("CARGO_PKG_VERSION"),
        }),
    );
}

fn handle_merge(
    stream: &mut TcpStream,
    body: &[u8],
    app: &AppHandle,
    storage: &DesktopStorage,
    state: &Mutex<LanServerState>,
) {
    let Ok(req) = serde_json::from_slice::<MergeRequest>(body) else {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid sync merge payload" }),
        );
        return;
    };

    let local_practice = storage
        .read_document("practice")
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or(Value::Null);
    let local_tabs = storage
        .read_document("tab-library")
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or(Value::Null);

    let (merged_practice, mut summary) = match req.practice {
        Some(ref remote_p) if !remote_p.is_null() => {
            merge_practice_documents(&local_practice, remote_p)
        }
        _ => (local_practice, super::merge::SyncMergeSummary::default()),
    };

    let (merged_tabs, added_tabs, added_folders) = match req.tab_library {
        Some(ref remote_t) if !remote_t.is_null() => merge_tab_libraries(&local_tabs, remote_t),
        _ => (local_tabs, 0, 0),
    };
    summary.added_tabs = added_tabs;
    summary.added_folders = added_folders;

    if merged_practice.is_object()
        && let Ok(serialized) = serde_json::to_string(&merged_practice)
    {
        let _ = storage.write_document("practice", &serialized);
    }
    if merged_tabs.is_object()
        && let Ok(serialized) = serde_json::to_string(&merged_tabs)
    {
        let _ = storage.write_document("tab-library", &serialized);
    }

    let now_epoch = super::now_iso_utc();
    if let Ok(mut guard) = state.lock() {
        guard.last_sync_iso = Some(now_epoch);
    }
    let _ = app.emit("sync:data-updated", &summary);

    write_json_response(
        stream,
        200,
        "OK",
        &json!({
            "practice": merged_practice,
            "tabLibrary": merged_tabs,
            "summary": summary,
        }),
    );
}

fn verify_bearer(header: Option<&str>, state: &Mutex<LanServerState>) -> bool {
    let Some(raw) = header else {
        return false;
    };
    let Some(token) = raw.strip_prefix("Bearer ").map(str::trim) else {
        return false;
    };
    if token.is_empty() {
        return false;
    }
    state.lock().is_ok_and(|guard| {
        guard
            .authorized_tokens
            .iter()
            .any(|t| ct_eq(t.as_bytes(), token.as_bytes()))
    })
}

fn fetch_tracks_api_jobs(
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
) -> Option<(String, Vec<Value>)> {
    let status = tracks_mgr.status(app, storage);
    let api_url = if status.running {
        status.api_url?
    } else {
        tracks_mgr.ensure_started(app, storage).ok()?.api_url?
    };
    let (code, val) = http_json_request(&api_url, "GET", "/jobs", None, None).ok()?;
    if code != 200 {
        return None;
    }
    Some((api_url, val.as_array().cloned().unwrap_or_default()))
}

fn collect_desktop_songs(
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
) -> Vec<RemoteSongSummary> {
    let Some((_, jobs)) = fetch_tracks_api_jobs(app, storage, tracks_mgr) else {
        return Vec::new();
    };
    let tracks_dir = storage.tracks_dir();
    let mut out = Vec::new();
    for job in jobs {
        if job.get("status").and_then(Value::as_str) != Some("completed") {
            continue;
        }
        let Some(id) = job.get("id").and_then(Value::as_str) else {
            continue;
        };
        if !is_safe_segment(id) {
            continue;
        }
        let title = job
            .get("song_title")
            .or_else(|| job.get("title"))
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                job.get("original_filename")
                    .or_else(|| job.get("originalFilename"))
                    .and_then(Value::as_str)
            })
            .unwrap_or("Untitled Song")
            .to_string();
        let artist = job
            .get("artist")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let duration_seconds = job
            .get("duration_seconds")
            .or_else(|| job.get("durationSeconds"))
            .and_then(Value::as_f64)
            .unwrap_or(0.0);
        let stems = job.get("stems").and_then(Value::as_array);
        let stem_count = stems.map_or(0, Vec::len);
        let job_dir = tracks_dir.join(id);
        let total_bytes = dir_file_bytes(&job_dir.join("stems"));
        let has_artwork = job
            .get("has_artwork")
            .and_then(Value::as_bool)
            .unwrap_or(false)
            || find_file_in_dir(
                &job_dir,
                &["cover.jpg", "cover.jpeg", "cover.png", "cover.webp"],
            )
            .is_some();
        let has_beat_map = job
            .get("beat_map_status")
            .and_then(Value::as_str)
            .is_some_and(|s| s == "ready")
            || job_dir.join("beat_map.json").is_file()
            || job_dir.join("beat-map.json").is_file();
        let mode = job
            .get("mode")
            .and_then(Value::as_str)
            .unwrap_or("fast")
            .to_string();

        out.push(RemoteSongSummary {
            id: id.to_string(),
            title,
            artist,
            duration_seconds,
            stem_count,
            total_bytes,
            has_artwork,
            has_beat_map,
            mode,
            synced_locally: false,
        });
    }
    out
}

fn handle_song_subroute(
    stream: &mut TcpStream,
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
    job_id: &str,
    rest: &[&str],
) {
    let job_dir = storage.tracks_dir().join(job_id);
    match rest {
        ["manifest"] => {
            if let Some((api_url, jobs)) = fetch_tracks_api_jobs(app, storage, tracks_mgr)
                && let Some(job) = jobs
                    .into_iter()
                    .find(|j| j.get("id").and_then(Value::as_str) == Some(job_id))
            {
                let beat_map = http_json_request(
                    &api_url,
                    "GET",
                    &format!("/jobs/{job_id}/beat-map"),
                    None,
                    None,
                )
                .ok()
                .filter(|(code, _)| *code == 200)
                .map(|(_, v)| v);
                write_json_response(
                    stream,
                    200,
                    "OK",
                    &json!({ "job": job, "beatMap": beat_map }),
                );
                return;
            }
            write_json_response(
                stream,
                404,
                "Not Found",
                &json!({ "detail": "Song manifest not found" }),
            );
        }
        ["artwork"] => {
            if let Some(art) = find_file_in_dir(
                &job_dir,
                &["cover.jpg", "cover.jpeg", "cover.png", "cover.webp"],
            ) {
                let name = art
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("cover.jpg");
                stream_file_response(stream, &art, content_type_for_name(name), None);
            } else {
                write_json_response(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Artwork not found" }),
                );
            }
        }
        ["stems", raw_name] => {
            let stem_name = percent_decode(raw_name);
            if !is_safe_segment(&stem_name) {
                write_json_response(
                    stream,
                    400,
                    "Bad Request",
                    &json!({ "detail": "Invalid stem filename" }),
                );
                return;
            }
            let stem_path = resolve_stem_file(&job_dir, &stem_name);
            match stem_path {
                Some(path) => {
                    stream_file_response(stream, &path, content_type_for_name(&stem_name), None);
                }
                None => write_json_response(
                    stream,
                    404,
                    "Not Found",
                    &json!({ "detail": "Stem file not found" }),
                ),
            }
        }
        _ => write_json_response(
            stream,
            404,
            "Not Found",
            &json!({ "detail": "Unknown song sync resource" }),
        ),
    }
}

fn resolve_stem_file(job_dir: &Path, stem_name: &str) -> Option<PathBuf> {
    let direct = job_dir.join("stems").join(stem_name);
    if direct.is_file() {
        return Some(direct);
    }
    let root_direct = job_dir.join(stem_name);
    if root_direct.is_file() {
        return Some(root_direct);
    }
    // Some tracks-engine routes pass logical stem name ("drums") while file is "drums.mp3" / "drums.wav".
    for ext in ["mp3", "wav", "flac", "ogg"] {
        let candidate = job_dir.join("stems").join(format!("{stem_name}.{ext}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn find_file_in_dir(dir: &Path, candidates: &[&str]) -> Option<PathBuf> {
    for name in candidates {
        let p = dir.join(name);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn dir_file_bytes(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter_map(|e| e.metadata().ok())
        .filter(fs::Metadata::is_file)
        .map(|m| m.len())
        .sum()
}
