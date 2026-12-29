//! Desktop LAN Pairing & Two-Way Sync HTTP server.
//!
//! Runs on `0.0.0.0:<ephemeral_port>` only when the user enables Pairing / Sync on Desktop.
//! Enforces constant-time 6-digit PIN verification (max 5 failed attempts, 10-minute expiry),
//! 256-bit Bearer token auth for all data/song endpoints, and strict path-segment validation.

use std::fs;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};

use crate::mobile_recordings::{
    RecordingTake, is_allowed_recording_audio_filename, load_recordings_index,
    upsert_incoming_desktop_recording,
};
use crate::storage::DesktopStorage;
use crate::tracks::TracksEngineManager;

use super::discovery::spawn_discovery_responder;
use super::http::{
    HttpRequestHead, content_type_for_name, find_artwork_in_dir, http_json_request,
    is_safe_segment, percent_decode, read_bounded_body, read_http_request_head,
    stream_body_to_file, stream_file_response, write_json_response,
};
use super::local_tracks::load_synced_jobs;
use super::merge::{SyncMergeSummary, merge_practice_documents, merge_tab_libraries};
use super::rig_assets::{
    build_desktop_rigs_catalog, content_type_for_kind, resolve_rig_asset_file,
    upsert_local_rig_asset,
};
use super::{
    DEFAULT_LAN_SYNC_PORT, ct_eq, generate_hex_token, generate_six_digit_pin,
    persist_lan_server_snapshot,
};

const PIN_TTL: Duration = Duration::from_secs(600);
const MAX_PIN_ATTEMPTS: u32 = 5;

/// Shared mutable state for an active P2P LAN sync server.
pub struct LanServerState {
    pub device_id: String,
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
    device_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RigAssetUploadRequest {
    id: String,
    kind: String,
    name: String,
    data_base64: String,
    #[serde(default)]
    tone3000: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeRequest {
    practice: Option<Value>,
    tab_library: Option<Value>,
    #[serde(default)]
    sync_instrument_preferences: bool,
    instrument_sync_base: Option<Value>,
}

impl MergeRequest {
    fn merge_practice(
        &self,
        host: Value,
        enabled_id: Option<String>,
    ) -> (Value, SyncMergeSummary, Option<String>) {
        let session = enabled_id.filter(|_| self.sync_instrument_preferences);
        let Some(client) = self.practice.as_ref().filter(|p| p.is_object()) else {
            return (host, SyncMergeSummary::default(), session);
        };
        let (mut merged, mut summary) = merge_practice_documents(&host, client);
        if let Some(id) = &session {
            summary.changed_instrument_preferences = super::instrument::merge_on_host(
                &mut merged,
                &host,
                client,
                self.instrument_sync_base.as_ref(),
                id,
            );
        }
        (merged, summary, session)
    }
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

const MAX_LAN_CONCURRENT_CONNS: usize = 32;

struct ActiveConnGuard(Arc<std::sync::atomic::AtomicUsize>);

impl Drop for ActiveConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Binds the LAN sync TCP listener, preferring the previously persisted port, then
/// `DEFAULT_LAN_SYNC_PORT`, and falling back to an OS-assigned ephemeral port only if both are busy.
pub(super) fn bind_lan_listener(preferred_port: Option<u16>) -> Result<(TcpListener, u16), String> {
    let mut candidates = Vec::with_capacity(3);
    if let Some(p) = preferred_port
        && p > 0
    {
        candidates.push(p);
    }
    if !candidates.contains(&DEFAULT_LAN_SYNC_PORT) {
        candidates.push(DEFAULT_LAN_SYNC_PORT);
    }
    candidates.push(0);

    let mut last_err = None;
    for candidate in candidates {
        match TcpListener::bind(("0.0.0.0", candidate)) {
            Ok(listener) => {
                let port = listener
                    .local_addr()
                    .map_err(|e| format!("Failed reading LAN sync port: {e}"))?
                    .port();
                return Ok((listener, port));
            }
            Err(err) => {
                last_err = Some(err);
            }
        }
    }
    Err(format!(
        "Failed binding LAN sync server: {}",
        last_err.map_or_else(|| "unknown bind error".to_string(), |e| e.to_string())
    ))
}

/// Spawns the LAN Pairing & Sync HTTP server and returns the bound TCP port plus accept-loop handle.
pub fn spawn_lan_server(
    app: AppHandle,
    storage: Arc<DesktopStorage>,
    tracks_mgr: Arc<TracksEngineManager>,
    state: Arc<Mutex<LanServerState>>,
    stop_flag: Arc<AtomicBool>,
    preferred_port: Option<u16>,
) -> Result<(u16, thread::JoinHandle<()>), String> {
    let (listener, port) = bind_lan_listener(preferred_port)?;
    let _ = listener.set_nonblocking(true);
    let active_conns = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let discovery_handle =
        spawn_discovery_responder(Arc::clone(&state), port, Arc::clone(&stop_flag));

    let join_handle = thread::spawn(move || {
        while !stop_flag.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let prev = active_conns.fetch_add(1, Ordering::AcqRel);
                    if prev >= MAX_LAN_CONCURRENT_CONNS {
                        active_conns.fetch_sub(1, Ordering::AcqRel);
                        drop(stream);
                        continue;
                    }
                    let _ = stream.set_nonblocking(false);
                    let app_c = app.clone();
                    let st = Arc::clone(&storage);
                    let tr = Arc::clone(&tracks_mgr);
                    let shared = Arc::clone(&state);
                    let guard = ActiveConnGuard(Arc::clone(&active_conns));
                    thread::spawn(move || {
                        let _conn_guard = guard;
                        handle_lan_request(&mut stream, &app_c, &st, &tr, &shared, port);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(35));
                }
                Err(_) => break,
            }
        }
        if let Some(handle) = discovery_handle {
            let _ = handle.join();
        }
    });

    Ok((port, join_handle))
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
    bound_port: u16,
) {
    let Ok((head, mut reader)) = read_http_request_head(stream) else {
        return;
    };
    // LAN Sync is native-to-native only; reject cross-origin browser requests and CORS preflights.
    if head.headers.contains_key("origin") || head.method == "OPTIONS" {
        let stream_ref = reader.into_inner();
        write_json_response(
            stream_ref,
            403,
            "Forbidden",
            &json!({ "detail": "Cross-origin browser requests are not permitted on LAN sync." }),
        );
        return;
    }

    let path = head.path.trim_end_matches('/');
    let segments: Vec<&str> = path.trim_start_matches('/').split('/').collect();

    // Streaming binary recording upload: verify auth before reading any body bytes, then stream to disk.
    if head.method == "PUT"
        && segments.len() == 5
        && segments[0] == "sync"
        && segments[1] == "recordings"
        && segments[3] == "file"
    {
        handle_recording_file_upload(&head, reader, storage, state, segments[2], segments[4]);
        return;
    }

    let Ok(body) = read_bounded_body(&mut reader, &head.headers) else {
        return;
    };
    let stream = reader.into_inner();

    if head.method == "GET" && path == "/sync/ping" {
        let (device_id, device_name) = state.lock().map_or_else(
            |_| (String::new(), "Guitarist Tools".to_string()),
            |g| (g.device_id.clone(), g.device_name.clone()),
        );
        write_json_response(
            stream,
            200,
            "OK",
            &json!({
                "app": "guitarist.tools",
                "deviceId": device_id,
                "deviceName": device_name,
                "version": env!("CARGO_PKG_VERSION"),
            }),
        );
        return;
    }

    if head.method == "POST" && path == "/sync/pair" {
        handle_pair(stream, &body, app, storage, state, bound_port);
        return;
    }

    if !verify_bearer(head.headers.get("authorization").map(String::as_str), state) {
        write_json_response(
            stream,
            401,
            "Unauthorized",
            &json!({ "detail": "Invalid or expired pairing token. Pair your device again." }),
        );
        return;
    }

    dispatch_authenticated_lan_request(
        stream,
        &head.method,
        path,
        &segments,
        &body,
        app,
        storage,
        tracks_mgr,
        state,
    );
}

#[expect(
    clippy::too_many_arguments,
    reason = "Internal HTTP route dispatcher forwards borrowed request and Tauri state handles"
)]
fn dispatch_authenticated_lan_request(
    stream: &mut TcpStream,
    method: &str,
    path: &str,
    segments: &[&str],
    body: &[u8],
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
    state: &Mutex<LanServerState>,
) {
    if method == "POST" && path == "/sync/merge" {
        handle_merge(stream, body, app, storage, state);
        return;
    }

    if method == "GET" && path == "/sync/songs" {
        let songs = collect_desktop_songs(app, storage, tracks_mgr);
        write_json_response(stream, 200, "OK", &songs);
        return;
    }

    if method == "GET" && path == "/sync/rigs" {
        let catalog = build_desktop_rigs_catalog(storage);
        write_json_response(stream, 200, "OK", &catalog);
        return;
    }

    if method == "GET" && path == "/sync/recordings" {
        let ids: Vec<String> = load_recordings_index(storage)
            .into_iter()
            .map(|item| item.id)
            .collect();
        write_json_response(stream, 200, "OK", &json!({ "ids": ids }));
        return;
    }

    if method == "POST"
        && segments.len() == 4
        && segments[0] == "sync"
        && segments[1] == "recordings"
        && segments[3] == "meta"
    {
        let rec_id = percent_decode(segments[2]);
        handle_recording_meta_upload(stream, app, storage, &rec_id, body);
        return;
    }

    if method == "POST" && path == "/sync/rig-assets" {
        handle_rig_asset_upload(stream, app, storage, body);
        return;
    }

    if method == "GET"
        && segments.len() == 4
        && segments[0] == "sync"
        && segments[1] == "rig-assets"
    {
        let kind = percent_decode(segments[2]);
        let asset_id = percent_decode(segments[3]);
        handle_rig_asset_download(stream, storage, &kind, &asset_id);
        return;
    }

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

fn finish_early_reject(stream: &mut TcpStream) {
    let _ = stream.flush();
    let _ = stream.shutdown(Shutdown::Write);
    let _ = stream.set_read_timeout(Some(Duration::from_millis(50)));
    let mut drain = [0u8; 512];
    for _ in 0..8 {
        match stream.read(&mut drain) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
    }
}

fn handle_recording_file_upload(
    head: &HttpRequestHead,
    mut reader: std::io::BufReader<&mut TcpStream>,
    storage: &DesktopStorage,
    state: &Mutex<LanServerState>,
    raw_id: &str,
    raw_file: &str,
) {
    if !verify_bearer(head.headers.get("authorization").map(String::as_str), state) {
        let stream_ref = reader.into_inner();
        write_json_response(
            stream_ref,
            401,
            "Unauthorized",
            &json!({ "detail": "Invalid or expired pairing token. Pair your device again." }),
        );
        finish_early_reject(stream_ref);
        return;
    }
    let rec_id = percent_decode(raw_id);
    let file_name = percent_decode(raw_file);
    if !is_safe_segment(&rec_id)
        || !is_safe_segment(&file_name)
        || !is_allowed_recording_audio_filename(&file_name)
    {
        let stream_ref = reader.into_inner();
        write_json_response(
            stream_ref,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid recording upload path" }),
        );
        finish_early_reject(stream_ref);
        return;
    }
    let dest = storage.recordings_dir().join(&rec_id).join(&file_name);
    let result = stream_body_to_file(&mut reader, &head.headers, &dest);
    let stream_ref = reader.into_inner();
    match result {
        Ok(bytes) => {
            write_json_response(
                stream_ref,
                200,
                "OK",
                &json!({ "saved": true, "bytes": bytes }),
            );
        }
        Err(err) => {
            write_json_response(stream_ref, 400, "Bad Request", &json!({ "detail": err }));
        }
    }
}

fn handle_recording_meta_upload(
    stream: &mut TcpStream,
    app: &AppHandle,
    storage: &DesktopStorage,
    rec_id: &str,
    body: &[u8],
) {
    if !is_safe_segment(rec_id) {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid recording id" }),
        );
        return;
    }
    let Ok(mut take) = serde_json::from_slice::<RecordingTake>(body) else {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid recording metadata JSON" }),
        );
        return;
    };
    take.id = rec_id.to_string();
    match upsert_incoming_desktop_recording(storage, take) {
        Ok(saved) => {
            let _ = app.emit("sync:recordings-updated", &json!({ "id": saved.id }));
            write_json_response(stream, 200, "OK", &saved);
        }
        Err(err) => {
            write_json_response(stream, 400, "Bad Request", &json!({ "detail": err }));
        }
    }
}

fn handle_rig_asset_upload(
    stream: &mut TcpStream,
    app: &AppHandle,
    storage: &DesktopStorage,
    body: &[u8],
) {
    let Ok(payload) = serde_json::from_slice::<RigAssetUploadRequest>(body) else {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid rig asset upload payload" }),
        );
        return;
    };
    match upsert_local_rig_asset(
        storage,
        &payload.id,
        &payload.kind,
        &payload.name,
        &payload.data_base64,
        payload.tone3000,
    ) {
        Ok(saved) => {
            let summary = SyncMergeSummary {
                added_rig_assets: 1,
                ..Default::default()
            };
            let _ = app.emit("sync:data-updated", &summary);
            write_json_response(stream, 200, "OK", &saved);
        }
        Err(err) => {
            write_json_response(stream, 400, "Bad Request", &json!({ "detail": err }));
        }
    }
}

fn handle_rig_asset_download(
    stream: &mut TcpStream,
    storage: &DesktopStorage,
    kind: &str,
    asset_id: &str,
) {
    if !matches!(kind, "nam" | "ir") || !is_safe_segment(asset_id) {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Invalid rig asset request" }),
        );
        return;
    }
    let Some((_entry, path)) = resolve_rig_asset_file(storage, kind, asset_id) else {
        write_json_response(
            stream,
            404,
            "Not Found",
            &json!({ "detail": "Rig asset not found" }),
        );
        return;
    };
    stream_file_response(stream, &path, content_type_for_kind(kind), None);
}

struct PairSuccess {
    token: String,
    device_id: String,
    device_name: String,
    client_name: String,
}

#[derive(Debug)]
struct PairError {
    status: u16,
    reason: &'static str,
    detail: String,
}

/// Validates a pairing PIN, registers a new 256-bit Bearer token, and atomically persists it
/// to `sync-config.json` while holding `state.lock()` (strict lock order: `state -> SYNC_CONFIG_LOCK`).
/// Rolls back in-memory mutations if disk persistence fails so callers never receive an unpersisted token.
fn complete_pair_registration(
    storage: &DesktopStorage,
    state: &Mutex<LanServerState>,
    raw_pin: &str,
    requested_device_name: Option<String>,
    requested_device_id: Option<&str>,
    bound_port: u16,
) -> Result<PairSuccess, PairError> {
    let clean_pin: String = raw_pin.chars().filter(char::is_ascii_digit).collect();

    let Ok(mut guard) = state.lock() else {
        return Err(PairError {
            status: 500,
            reason: "Internal Server Error",
            detail: "Sync lock error".to_string(),
        });
    };

    if let Some(req_id) = requested_device_id.map(str::trim).filter(|s| !s.is_empty())
        && !guard.device_id.is_empty()
        && req_id == guard.device_id
    {
        return Err(PairError {
            status: 400,
            reason: "Bad Request",
            detail: "Cannot pair a device with itself. Enter the address shown on another device."
                .to_string(),
        });
    }

    let expired = guard.pin_expires_at.is_none_or(|exp| Instant::now() > exp);
    let Some(expected_pin) = guard.active_pin.clone() else {
        return Err(PairError {
            status: 403,
            reason: "Forbidden",
            detail: "Pairing PIN is not active. Generate a new PIN on the other device."
                .to_string(),
        });
    };
    if expired || guard.failed_pin_attempts >= MAX_PIN_ATTEMPTS {
        guard.active_pin = None;
        return Err(PairError {
            status: 403,
            reason: "Forbidden",
            detail: "Pairing PIN expired. Generate a fresh PIN on the other device.".to_string(),
        });
    }
    if !ct_eq(clean_pin.as_bytes(), expected_pin.as_bytes()) {
        guard.failed_pin_attempts += 1;
        if guard.failed_pin_attempts >= MAX_PIN_ATTEMPTS {
            guard.active_pin = None;
        }
        return Err(PairError {
            status: 401,
            reason: "Unauthorized",
            detail: "Incorrect 6-digit pairing PIN.".to_string(),
        });
    }

    let Ok(token) = generate_hex_token() else {
        return Err(PairError {
            status: 500,
            reason: "Internal Server Error",
            detail: "Failed generating pairing token".to_string(),
        });
    };

    let client_name = requested_device_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Paired Device".to_string());
    let added_client = !guard.paired_clients.contains(&client_name);

    // Tentatively register the paired device while holding `state.lock()` across disk write.
    guard.active_pin = None;
    guard.failed_pin_attempts = 0;
    guard.authorized_tokens.push(token.clone());
    if added_client {
        guard.paired_clients.push(client_name.clone());
    }

    if let Err(err) = persist_lan_server_snapshot(
        storage,
        &guard.authorized_tokens,
        &guard.paired_clients,
        guard.last_sync_iso.as_deref(),
        Some(bound_port),
    ) {
        // Roll back in-memory state so a failed disk write never leaves an unpersisted token active.
        guard.authorized_tokens.pop();
        if added_client {
            guard.paired_clients.pop();
        }
        guard.active_pin = Some(expected_pin);
        return Err(PairError {
            status: 500,
            reason: "Internal Server Error",
            detail: format!("Failed persisting paired device: {err}"),
        });
    }

    let device_id = guard.device_id.clone();
    let device_name = guard.device_name.clone();
    drop(guard);

    Ok(PairSuccess {
        token,
        device_id,
        device_name,
        client_name,
    })
}

fn handle_pair(
    stream: &mut TcpStream,
    body: &[u8],
    app: &AppHandle,
    storage: &DesktopStorage,
    state: &Mutex<LanServerState>,
    bound_port: u16,
) {
    let Ok(payload) = serde_json::from_slice::<PairRequest>(body) else {
        write_json_response(
            stream,
            400,
            "Bad Request",
            &json!({ "detail": "Expected JSON body with 6-digit pin" }),
        );
        return;
    };

    match complete_pair_registration(
        storage,
        state,
        &payload.pin,
        payload.device_name,
        payload.device_id.as_deref(),
        bound_port,
    ) {
        Ok(paired) => {
            let _ = app.emit(
                "sync:status-updated",
                &json!({
                    "event": "paired",
                    "clientName": paired.client_name,
                }),
            );
            write_json_response(
                stream,
                200,
                "OK",
                &json!({
                    "token": paired.token,
                    "deviceId": paired.device_id,
                    "deviceName": paired.device_name,
                    "version": env!("CARGO_PKG_VERSION"),
                }),
            );
        }
        Err(err) => {
            write_json_response(
                stream,
                err.status,
                err.reason,
                &json!({ "detail": err.detail }),
            );
        }
    }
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

    let merge_result = storage.with_document_lock(|| -> Result<_, String> {
        let local_practice = storage.read_practice_unlocked()?.unwrap_or(Value::Null);
        let local_tabs = storage
            .read_document_unlocked("tab-library")
            .ok()
            .flatten()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or(Value::Null);

        let (merged_practice, mut summary, instrument_sync_id) = req.merge_practice(
            local_practice,
            super::read_sync_config(storage).instrument_sync_id,
        );
        let (merged_tabs, added_tabs, added_folders) = match req.tab_library {
            Some(ref remote_t) if !remote_t.is_null() => merge_tab_libraries(&local_tabs, remote_t),
            _ => (local_tabs, 0, 0),
        };
        summary.added_tabs = added_tabs;
        summary.added_folders = added_folders;

        if merged_practice.is_object() {
            let serialized = serde_json::to_string(&merged_practice)
                .map_err(|e| format!("Failed serializing merged practice: {e}"))?;
            storage.write_document_unlocked("practice", &serialized)?;
        }
        if merged_tabs.is_object() {
            let serialized = serde_json::to_string(&merged_tabs)
                .map_err(|e| format!("Failed serializing merged tab library: {e}"))?;
            storage.write_document_unlocked("tab-library", &serialized)?;
        }

        Ok((merged_practice, merged_tabs, summary, instrument_sync_id))
    });

    let (merged_practice, merged_tabs, summary, instrument_sync_id) = match merge_result {
        Ok(result) => result,
        Err(err) => {
            write_json_response(
                stream,
                500,
                "Internal Server Error",
                &json!({ "detail": format!("Failed persisting merged sync state: {err}") }),
            );
            return;
        }
    };

    let now_epoch = super::now_iso_utc();
    if let Ok(mut guard) = state.lock() {
        guard.last_sync_iso = Some(now_epoch);
        // Hold `state.lock()` across persistence and skip if paired tokens were concurrently revoked.
        if !guard.authorized_tokens.is_empty() {
            let _ = persist_lan_server_snapshot(
                storage,
                &guard.authorized_tokens,
                &guard.paired_clients,
                guard.last_sync_iso.as_deref(),
                None,
            );
        }
    }
    let _ = app.emit("sync:data-updated", &summary);

    write_json_response(
        stream,
        200,
        "OK",
        &json!({
            "practice": merged_practice,
            "instrumentSyncId": instrument_sync_id,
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

const TRACKS_JOBS_PAGE_SIZE: usize = 100;
const TRACKS_JOBS_MAX_PAGES: usize = 50;

fn fetch_jobs_from_tracks_api(api_url: &str) -> Result<Vec<Value>, String> {
    let mut all_jobs = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    for page_idx in 0..TRACKS_JOBS_MAX_PAGES {
        let offset = page_idx * TRACKS_JOBS_PAGE_SIZE;
        let path =
            format!("/jobs?limit={TRACKS_JOBS_PAGE_SIZE}&offset={offset}&job_status=completed");
        let (code, val) = http_json_request(api_url, "GET", &path, None, None)?;
        if code != 200 {
            return Err(format!("Tracks API /jobs returned HTTP {code}"));
        }
        let page = val.as_array().cloned().unwrap_or_default();
        let page_len = page.len();
        let prev_count = all_jobs.len();
        for job in page {
            if let Some(id) = job.get("id").and_then(Value::as_str).map(str::to_string) {
                if seen_ids.insert(id) {
                    all_jobs.push(job);
                }
            } else {
                all_jobs.push(job);
            }
        }
        if page_len < TRACKS_JOBS_PAGE_SIZE || all_jobs.len() == prev_count {
            break;
        }
    }
    Ok(all_jobs)
}

fn fetch_single_job_from_tracks_api(api_url: &str, job_id: &str) -> Option<Value> {
    let path = format!("/jobs/{job_id}");
    match http_json_request(api_url, "GET", &path, None, None) {
        Ok((200, job)) if job.is_object() => Some(job),
        Ok((404, _)) => None,
        Ok((code, _)) => {
            eprintln!("[sync] Tracks API {path} returned HTTP {code}");
            None
        }
        Err(err) => {
            eprintln!("[sync] Failed fetching song manifest {path}: {err}");
            None
        }
    }
}

fn ensure_tracks_api_url(
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
) -> Option<String> {
    let status = tracks_mgr.status(app, storage);
    if status.running {
        return status.api_url;
    }
    match tracks_mgr.ensure_started(app, storage) {
        Ok(started) => started.api_url,
        Err(err) => {
            eprintln!("[sync] Failed starting tracks engine for song sync: {err}");
            None
        }
    }
}

fn fetch_tracks_api_jobs(
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
) -> Option<(String, Vec<Value>)> {
    let api_url = ensure_tracks_api_url(app, storage, tracks_mgr)?;
    match fetch_jobs_from_tracks_api(&api_url) {
        Ok(jobs) => Some((api_url, jobs)),
        Err(err) => {
            eprintln!("[sync] Failed fetching desktop songs from {api_url}: {err}");
            None
        }
    }
}

fn collect_desktop_songs(
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
) -> Vec<RemoteSongSummary> {
    let mut combined = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();

    if let Some((_, jobs)) = fetch_tracks_api_jobs(app, storage, tracks_mgr) {
        for summary in summarize_desktop_jobs(&jobs, &storage.tracks_dir()) {
            if seen_ids.insert(summary.id.clone()) {
                combined.push(summary);
            }
        }
    }

    let synced_jobs = load_synced_jobs(storage);
    for summary in summarize_desktop_jobs(&synced_jobs, &storage.synced_tracks_dir()) {
        if seen_ids.insert(summary.id.clone()) {
            combined.push(summary);
        }
    }

    combined
}

/// Converts raw `tracks-engine` job records and on-disk track directories into syncable song summaries.
pub fn summarize_desktop_jobs(jobs: &[Value], tracks_dir: &Path) -> Vec<RemoteSongSummary> {
    jobs.iter()
        .filter_map(|job| summarize_single_job(job, tracks_dir))
        .collect()
}

fn summarize_single_job(job: &Value, tracks_dir: &Path) -> Option<RemoteSongSummary> {
    if job.get("status").and_then(Value::as_str) != Some("completed") {
        return None;
    }
    let id = job.get("id").and_then(Value::as_str)?;
    if !is_safe_segment(id) {
        return None;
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
                .filter(|s| !s.trim().is_empty())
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
    let disk_bytes = dir_file_bytes(&job_dir.join("stems"));
    let total_bytes = if disk_bytes > 0 {
        disk_bytes
    } else {
        stems.map_or(0, |list| {
            list.iter()
                .filter_map(|s| s.get("size_bytes").and_then(Value::as_u64))
                .sum()
        })
    };
    let has_artwork = job
        .get("has_artwork")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || find_artwork_in_dir(&job_dir).is_some();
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

    Some(RemoteSongSummary {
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
    })
}

fn load_job_beat_map(api_url: &str, job_id: &str, job_dir: &Path) -> Option<Value> {
    http_json_request(
        api_url,
        "GET",
        &format!("/jobs/{job_id}/beat-map"),
        None,
        None,
    )
    .ok()
    .filter(|(code, _)| *code == 200)
    .map(|(_, v)| v)
    .or_else(|| read_beat_map_from_disk(job_dir))
}

fn read_beat_map_from_disk(job_dir: &Path) -> Option<Value> {
    ["beat_map.json", "beat-map.json"].iter().find_map(|name| {
        let raw = fs::read_to_string(job_dir.join(name)).ok()?;
        serde_json::from_str::<Value>(&raw).ok()
    })
}

fn find_synced_job_by_id(storage: &DesktopStorage, job_id: &str) -> Option<Value> {
    load_synced_jobs(storage)
        .into_iter()
        .find(|j| j.get("id").and_then(Value::as_str) == Some(job_id))
}

fn handle_song_subroute(
    stream: &mut TcpStream,
    app: &AppHandle,
    storage: &DesktopStorage,
    tracks_mgr: &TracksEngineManager,
    job_id: &str,
    rest: &[&str],
) {
    let tracks_job_dir = storage.tracks_dir().join(job_id);
    let synced_job_dir = storage.synced_tracks_dir().join(job_id);
    match rest {
        ["manifest"] => {
            if let Some(api_url) = ensure_tracks_api_url(app, storage, tracks_mgr)
                && let Some(job) = fetch_single_job_from_tracks_api(&api_url, job_id)
            {
                let beat_map = load_job_beat_map(&api_url, job_id, &tracks_job_dir);
                write_json_response(
                    stream,
                    200,
                    "OK",
                    &json!({ "job": job, "beatMap": beat_map }),
                );
                return;
            }
            if let Some(job) = find_synced_job_by_id(storage, job_id) {
                let beat_map = read_beat_map_from_disk(&synced_job_dir);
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
            if let Some(art) = find_artwork_in_dir(&tracks_job_dir)
                .or_else(|| find_artwork_in_dir(&synced_job_dir))
            {
                let name = art
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("artwork.jpg");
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
            let stem_path = resolve_stem_file(&tracks_job_dir, &stem_name)
                .or_else(|| resolve_stem_file(&synced_job_dir, &stem_name));
            match stem_path {
                Some(path) => {
                    let resolved_name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(&stem_name);
                    stream_file_response(stream, &path, content_type_for_name(resolved_name), None);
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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::net::TcpListener;
    use std::sync::Mutex;
    use std::thread;

    use serde_json::json;

    use super::{
        LanServerState, fetch_jobs_from_tracks_api, fetch_single_job_from_tracks_api,
        load_job_beat_map, resolve_stem_file, summarize_desktop_jobs,
    };
    use crate::storage::DesktopStorage;
    use crate::sync::http::{read_http_request, write_json_response};

    #[test]
    fn old_clients_and_one_sided_consent_never_enable_instrument_sync() {
        let host = json!({
            "workspaceMode":{"instrument":"guitar","profile":"classic"},
            "guitarTuning":{"stringCount":6,"presetId":"6-standard","midiNotes":[64,59,55,50,45,40]}
        });
        let mut client = host.clone();
        client["workspaceMode"]["profile"] = json!("advanced");
        let mut payload = json!({"practice":client});
        for (opt_in, enabled) in [
            (None, true),
            (Some(false), true),
            (Some(true), false),
            (Some(true), true),
        ] {
            if let Some(choice) = opt_in {
                payload["syncInstrumentPreferences"] = json!(choice);
                payload["instrumentSyncBase"] = json!({"id":"host", "preferences":host});
            }
            let request: super::MergeRequest =
                serde_json::from_value(payload.clone()).expect("request");
            let (merged, summary, id) =
                request.merge_practice(host.clone(), enabled.then(|| "host".into()));
            let accepted = enabled && opt_in == Some(true);
            assert_eq!(id.is_some(), accepted);
            assert_eq!(summary.changed_instrument_preferences, accepted);
            assert_eq!(
                merged["workspaceMode"],
                if accepted { &client } else { &host }["workspaceMode"]
            );
        }
    }

    fn make_temp_dir(prefix: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "{prefix}_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("time")
                .as_nanos()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn summarizes_completed_tracks_engine_jobs_with_artwork_stems_and_beat_map() {
        let tracks_dir = make_temp_dir("gt_sync_songs");
        let trooper_dir = tracks_dir.join("18f83bf0f054");
        fs::create_dir_all(trooper_dir.join("stems")).expect("mkdir stems");
        fs::write(trooper_dir.join("artwork.jpg"), b"fakejpg").expect("write artwork");
        fs::write(trooper_dir.join("beat_map.json"), r#"{"median_bpm":160.0}"#)
            .expect("write beat_map");
        fs::write(trooper_dir.join("stems/lead_guitar.wav"), vec![0u8; 1024]).expect("write stem");
        fs::write(trooper_dir.join("stems/drums.wav"), vec![0u8; 2048]).expect("write stem");

        let jobs = vec![
            json!({
                "id": "18f83bf0f054",
                "status": "completed",
                "song_title": "The Trooper",
                "artist": "Iron Maiden",
                "original_filename": "Iron Maiden - The Trooper.mp4",
                "duration_seconds": 252.5,
                "mode": "ensemble",
                "has_artwork": false,
                "beat_map_status": "none",
                "stems": [
                    { "id": "lead_guitar", "filename": "lead_guitar.wav", "size_bytes": 1024 },
                    { "id": "drums", "filename": "drums.wav", "size_bytes": 2048 }
                ]
            }),
            json!({
                "id": "fallback01",
                "status": "completed",
                "song_title": "   ",
                "original_filename": "Holy Diver.mp3",
                "duration_seconds": 351.0,
                "mode": "fast_6stem",
                "has_artwork": true,
                "beat_map_status": "ready",
                "stems": [
                    { "id": "guitar", "filename": "guitar.mp3", "size_bytes": 4096 }
                ]
            }),
            json!({
                "id": "queued01",
                "status": "queued",
                "song_title": "Still Processing"
            }),
            json!({
                "id": "../escape",
                "status": "completed",
                "song_title": "Unsafe"
            }),
        ];

        let summaries = summarize_desktop_jobs(&jobs, &tracks_dir);
        assert_eq!(summaries.len(), 2);

        let first = &summaries[0];
        assert_eq!(first.id, "18f83bf0f054");
        assert_eq!(first.title, "The Trooper");
        assert_eq!(first.artist, "Iron Maiden");
        assert_eq!(first.stem_count, 2);
        assert_eq!(first.total_bytes, 3072);
        assert!(first.has_artwork);
        assert!(first.has_beat_map);
        assert_eq!(first.mode, "ensemble");
        assert!(!first.synced_locally);

        let second = &summaries[1];
        assert_eq!(second.id, "fallback01");
        assert_eq!(second.title, "Holy Diver.mp3");
        assert_eq!(second.total_bytes, 4096);
        assert!(second.has_artwork);
        assert!(second.has_beat_map);

        let _ = fs::remove_dir_all(&tracks_dir);
    }

    #[test]
    fn fetch_jobs_from_tracks_api_hits_prefixed_api_jobs_endpoint() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock tracks-engine");
        let port = listener.local_addr().expect("addr").port();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let req = read_http_request(&mut stream).expect("read req");
            if req.path == "/api/jobs" {
                write_json_response(
                    &mut stream,
                    200,
                    "OK",
                    &json!([
                        {
                            "id": "song1",
                            "status": "completed",
                            "song_title": "Paranoid",
                            "artist": "Black Sabbath",
                            "original_filename": "paranoid.mp3",
                            "duration_seconds": 170.0,
                            "mode": "ensemble",
                            "stems": [{ "id": "guitar", "filename": "guitar.wav", "size_bytes": 512 }]
                        }
                    ]),
                );
            } else {
                write_json_response(
                    &mut stream,
                    404,
                    "Not Found",
                    &json!({ "detail": format!("Unexpected path {}", req.path) }),
                );
            }
        });

        let api_url = format!("http://127.0.0.1:{port}/api");
        let jobs = fetch_jobs_from_tracks_api(&api_url).expect("fetch from /api/jobs");
        server.join().expect("server thread");

        let tracks_dir = make_temp_dir("gt_sync_api_jobs");
        let summaries = summarize_desktop_jobs(&jobs, &tracks_dir);
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].title, "Paranoid");
        assert_eq!(summaries[0].artist, "Black Sabbath");
        assert_eq!(summaries[0].total_bytes, 512);

        let _ = fs::remove_dir_all(&tracks_dir);
    }

    #[test]
    fn load_job_beat_map_uses_prefixed_api_and_falls_back_to_disk() {
        let job_dir = make_temp_dir("gt_sync_beatmap");
        fs::write(job_dir.join("beat_map.json"), r#"{"median_bpm":128.0}"#)
            .expect("write beat_map.json");

        // Case 1: API serves /api/jobs/{id}/beat-map -> returns API payload.
        let listener_ok = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port_ok = listener_ok.local_addr().expect("addr").port();
        let server_ok = thread::spawn(move || {
            let (mut stream, _) = listener_ok.accept().expect("accept");
            let req = read_http_request(&mut stream).expect("req");
            assert_eq!(req.path, "/api/jobs/abc/beat-map");
            write_json_response(&mut stream, 200, "OK", &json!({ "median_bpm": 144.0 }));
        });
        let from_api =
            load_job_beat_map(&format!("http://127.0.0.1:{port_ok}/api"), "abc", &job_dir)
                .expect("beat map from api");
        server_ok.join().expect("join ok");
        assert_eq!(from_api["median_bpm"], 144.0);

        // Case 2: API returns 404 -> falls back to disk beat_map.json.
        let listener_404 = TcpListener::bind("127.0.0.1:0").expect("bind 404");
        let port_404 = listener_404.local_addr().expect("addr 404").port();
        let server_404 = thread::spawn(move || {
            let (mut stream, _) = listener_404.accept().expect("accept");
            let _ = read_http_request(&mut stream).expect("req");
            write_json_response(
                &mut stream,
                404,
                "Not Found",
                &json!({ "detail": "missing" }),
            );
        });
        let from_disk =
            load_job_beat_map(&format!("http://127.0.0.1:{port_404}/api"), "abc", &job_dir)
                .expect("beat map from disk fallback");
        server_404.join().expect("join 404");
        assert_eq!(from_disk["median_bpm"], 128.0);

        let _ = fs::remove_dir_all(&job_dir);
    }

    #[test]
    fn resolve_stem_file_handles_exact_filename_and_logical_stem_id() {
        let job_dir = make_temp_dir("gt_sync_stem_resolve");
        fs::create_dir_all(job_dir.join("stems")).expect("mkdir");
        fs::write(job_dir.join("stems/lead_guitar.wav"), b"wav").expect("write wav");

        assert!(resolve_stem_file(&job_dir, "lead_guitar.wav").is_some());
        assert_eq!(
            resolve_stem_file(&job_dir, "lead_guitar")
                .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())),
            Some("lead_guitar.wav".to_string())
        );
        assert!(resolve_stem_file(&job_dir, "missing_stem").is_none());

        let _ = fs::remove_dir_all(&job_dir);
    }

    #[test]
    fn bind_lan_listener_reuses_preferred_port_and_falls_back_when_occupied() {
        // Reserve a free port, release it, then verify bind_lan_listener binds that exact port.
        let probe = TcpListener::bind("0.0.0.0:0").expect("probe bind");
        let preferred = probe.local_addr().expect("probe addr").port();
        drop(probe);

        let (rebound, bound_port) =
            super::bind_lan_listener(Some(preferred)).expect("bind preferred");
        assert_eq!(bound_port, preferred);

        // Keep `rebound` alive so `preferred` is occupied; verify graceful fallback to another port.
        let (_fallback, fallback_port) =
            super::bind_lan_listener(Some(preferred)).expect("bind fallback");
        assert_ne!(fallback_port, preferred);
        assert!(fallback_port > 0);
        drop(rebound);
    }

    #[test]
    fn complete_pair_registration_persists_immediately_and_survives_restart_with_bearer_only_auth()
    {
        let root = make_temp_dir("gt_sync_pair_persist");
        let cfg_dir = root.join("config");
        let data_dir = root.join("data");
        fs::create_dir_all(&cfg_dir).expect("cfg");
        fs::create_dir_all(&data_dir).expect("data");
        let storage = DesktopStorage::new(cfg_dir, data_dir, false).expect("storage");

        let state = Mutex::new(LanServerState {
            device_id: "host-mac-id".to_string(),
            device_name: "Minko's Mac".to_string(),
            active_pin: None,
            pin_expires_at: None,
            failed_pin_attempts: 0,
            authorized_tokens: Vec::new(),
            paired_clients: Vec::new(),
            last_sync_iso: None,
        });
        let pin = super::rotate_pairing_pin(&state).expect("pin");

        // Self-pairing attempt with the same device_id is rejected with 400 and does NOT consume the PIN.
        let self_pair = super::complete_pair_registration(
            &storage,
            &state,
            &pin,
            Some("Minko's Mac".to_string()),
            Some("host-mac-id"),
            47_832,
        );
        assert_eq!(self_pair.err().map(|e| e.status), Some(400));

        // Pairing succeeds, consumes one-time PIN, and writes token + client + port to disk.
        let paired = super::complete_pair_registration(
            &storage,
            &state,
            &pin,
            Some("iPhone 16 Pro".to_string()),
            Some("client-iphone-id"),
            47_832,
        )
        .expect("pair ok");
        assert_eq!(paired.client_name, "iPhone 16 Pro");
        assert_eq!(paired.device_id, "host-mac-id");
        assert_eq!(paired.device_name, "Minko's Mac");
        assert_eq!(paired.token.len(), 64);

        // Second attempt with the consumed PIN is rejected with 403.
        let second = super::complete_pair_registration(
            &storage,
            &state,
            &pin,
            Some("Other Phone".to_string()),
            Some("other-id"),
            47_832,
        );
        assert_eq!(second.err().map(|e| e.status), Some(403));

        // Simulate app restart: reload `sync-config.json` into a fresh Bearer-only `LanServerState`
        // (`active_pin: None`), verify new pairing attempts fail (403) while the saved token passes!
        let persisted = super::super::read_sync_config(&storage);
        assert_eq!(persisted.preferred_server_port, Some(47_832));
        assert_eq!(persisted.paired_clients, vec!["iPhone 16 Pro"]);
        assert_eq!(
            persisted.authorized_client_tokens,
            vec![paired.token.clone()]
        );

        let restarted_state = Mutex::new(LanServerState {
            device_id: "host-mac-id".to_string(),
            device_name: "Minko's Mac".to_string(),
            active_pin: None,
            pin_expires_at: None,
            failed_pin_attempts: 0,
            authorized_tokens: persisted.authorized_client_tokens,
            paired_clients: persisted.paired_clients,
            last_sync_iso: persisted.last_sync_iso,
        });
        assert!(super::verify_bearer(
            Some(&format!("Bearer {}", paired.token)),
            &restarted_state
        ));
        assert!(!super::verify_bearer(
            Some("Bearer wrong"),
            &restarted_state
        ));
        let blocked_pair = super::complete_pair_registration(
            &storage,
            &restarted_state,
            &pin,
            Some("Attacker".to_string()),
            Some("attacker-id"),
            47_832,
        );
        assert_eq!(blocked_pair.err().map(|e| e.status), Some(403));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recording_upload_enforces_bearer_auth_and_wav_allowlist_and_persists() {
        use std::sync::Arc;

        use serde_json::Value;

        use super::RecordingTake;

        let root =
            std::env::temp_dir().join(format!("gt-lan-rec-upload-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let storage = Arc::new(
            DesktopStorage::new(root.join("cfg"), root.join("data"), false).expect("storage"),
        );
        let state = Arc::new(Mutex::new(LanServerState {
            device_id: "studio-mac-id".to_string(),
            device_name: "Studio Mac".to_string(),
            active_pin: None,
            pin_expires_at: None,
            failed_pin_attempts: 0,
            authorized_tokens: vec!["valid-token-hex".to_string()],
            paired_clients: vec!["iPhone".to_string()],
            last_sync_iso: None,
        }));

        let run_upload_case = |path: &str, token: Option<&str>, body: &[u8]| -> (u16, Value) {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
            let port = listener.local_addr().expect("addr").port();
            let st_srv = Arc::clone(&storage);
            let state_srv = Arc::clone(&state);
            let server = thread::spawn(move || {
                let (mut stream, _) = listener.accept().expect("accept");
                let (head, reader) = super::read_http_request_head(&mut stream).expect("head");
                let segs: Vec<&str> = head.path.trim_matches('/').split('/').collect();
                super::handle_recording_file_upload(
                    &head, reader, &st_srv, &state_srv, segs[2], segs[4],
                );
            });

            let tmp_src = root.join(format!("upload-{port}.bin"));
            fs::write(&tmp_src, body).expect("write src");
            let auth = token.unwrap_or("wrong-token");
            let res = super::super::http::http_upload_file_with_progress(
                &format!("127.0.0.1:{port}"),
                path,
                auth,
                &tmp_src,
                |_, _| {},
            )
            .expect("upload roundtrip");
            server.join().expect("join");
            res
        };

        // 1. Unauthorized PUT rejected with 401 and must NOT write file on disk
        let (code_401, _) =
            run_upload_case("/sync/recordings/rec-u1/file/wet.wav", None, b"RIFFDATA");
        assert_eq!(code_401, 401);
        assert!(!storage.recordings_dir().join("rec-u1/wet.wav").exists());

        // 2. Non-WAV meta.json PUT and "." segment PUT rejected with 400
        let (code_meta, _) = run_upload_case(
            "/sync/recordings/rec-u1/file/meta.json",
            Some("valid-token-hex"),
            b"{}",
        );
        assert_eq!(code_meta, 400);
        let (code_dot, _) = run_upload_case(
            "/sync/recordings/./file/wet.wav",
            Some("valid-token-hex"),
            b"RIFF",
        );
        assert_eq!(code_dot, 400);

        // 3. Authorized WAV PUT succeeds and persists exact bytes + metadata index
        let payload = b"RIFF_VALID_WAV_BYTES";
        let (code_200, resp) = run_upload_case(
            "/sync/recordings/rec-u1/file/wet.wav",
            Some("valid-token-hex"),
            payload,
        );
        assert_eq!(code_200, 200);
        assert_eq!(resp["bytes"], payload.len());
        assert_eq!(
            fs::read(storage.recordings_dir().join("rec-u1/wet.wav")).expect("read wav"),
            payload
        );

        let take: RecordingTake = serde_json::from_value(json!({
            "id": "rec-u1",
            "title": "LAN Synced Take",
            "source": "rig_jam",
            "captureMode": "rig_only",
            "createdAtIso": "2026-01-01T00:00:00Z",
            "durationSec": 4.2,
            "sampleRate": 48_000,
            "songId": null,
            "songTitle": null,
            "songArtist": null,
            "songStartSec": null,
            "playbackRate": null,
            "rigName": "5153",
            "bpm": 120.0,
            "starred": false,
            "hasWet": true,
            "hasDryDi": false,
            "hasMix": false,
            "wetPeaks": [0.4],
            "mixPeaks": [],
            "markers": [],
            "totalBytes": 0,
            "droppedFrames": 0,
            "clipped": false,
            "syncedToDesktop": false,
            "syncedAtIso": null,
            "sourceDeviceName": "iPhone"
        }))
        .expect("parse take");
        let saved = super::upsert_incoming_desktop_recording(&storage, take).expect("upsert");
        assert!(saved.synced_to_desktop);
        assert!(saved.has_wet);
        let indexed = super::load_recordings_index(&storage);
        assert_eq!(indexed.len(), 1);
        assert_eq!(indexed[0].id, "rec-u1");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn fetch_jobs_from_tracks_api_paginates_past_25_and_100_songs_and_fetches_manifest_directly() {
        use std::io::{BufRead, BufReader};

        let total_songs = 125usize;
        let all_jobs: Vec<serde_json::Value> = (0..total_songs)
            .map(|idx| {
                json!({
                    "id": format!("song-{idx:03}"),
                    "status": "completed",
                    "song_title": format!("Track #{idx}"),
                    "artist": "Test Band",
                    "original_filename": format!("track_{idx}.mp3"),
                    "duration_seconds": 180.0,
                    "mode": "fast_6stem",
                    "stems": [{ "id": "guitar", "filename": "guitar.mp3", "size_bytes": 100 }]
                })
            })
            .collect();

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind paginated mock");
        let port = listener.local_addr().expect("addr").port();
        let jobs_for_server = all_jobs;

        // Expect 2 paginated list requests (offset=0, offset=100) + 1 direct GET /api/jobs/song-124
        let server = thread::spawn(move || {
            for _ in 0..3 {
                let (mut stream, _) = listener.accept().expect("accept");
                let target = {
                    let mut reader = BufReader::new(&mut stream);
                    let mut first_line = String::new();
                    reader
                        .read_line(&mut first_line)
                        .expect("read request line");
                    let mut line = String::new();
                    loop {
                        line.clear();
                        let n = reader.read_line(&mut line).expect("read header");
                        if n == 0 || line == "\r\n" || line == "\n" {
                            break;
                        }
                    }
                    first_line
                        .split_whitespace()
                        .nth(1)
                        .unwrap_or("")
                        .to_string()
                };

                if let Some(query) = target.strip_prefix("/api/jobs?") {
                    let mut limit = 25usize;
                    let mut offset = 0usize;
                    let mut status_filter = None;
                    for pair in query.split('&') {
                        if let Some((k, v)) = pair.split_once('=') {
                            match k {
                                "limit" => limit = v.parse().unwrap_or(25),
                                "offset" => offset = v.parse().unwrap_or(0),
                                "job_status" => status_filter = Some(v),
                                _ => {}
                            }
                        }
                    }
                    assert_eq!(status_filter, Some("completed"));
                    let slice: Vec<serde_json::Value> = jobs_for_server
                        .iter()
                        .skip(offset)
                        .take(limit)
                        .cloned()
                        .collect();
                    write_json_response(&mut stream, 200, "OK", &slice);
                } else if target == "/api/jobs/song-124" {
                    write_json_response(&mut stream, 200, "OK", &jobs_for_server[124]);
                } else {
                    write_json_response(
                        &mut stream,
                        404,
                        "Not Found",
                        &json!({ "detail": format!("Unexpected target {target}") }),
                    );
                }
            }
        });

        let api_url = format!("http://127.0.0.1:{port}/api");
        let fetched = fetch_jobs_from_tracks_api(&api_url).expect("paginated fetch");
        assert_eq!(fetched.len(), total_songs);
        assert_eq!(fetched[0]["id"], "song-000");
        assert_eq!(fetched[124]["id"], "song-124");

        let direct = fetch_single_job_from_tracks_api(&api_url, "song-124")
            .expect("direct manifest fetch for 125th song");
        assert_eq!(direct["song_title"], "Track #124");

        server.join().expect("server thread");
    }
}
