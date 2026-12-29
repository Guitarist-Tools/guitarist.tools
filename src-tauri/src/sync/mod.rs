//! Two-way LAN Device Pairing & Sync (Desktop ↔ iPhone / Android).
//!
//! - On **Desktop**: hosts an on-demand Wi-Fi pairing & merge server with a 6-digit PIN + 256-bit
//!   Bearer token, merging incoming mobile `practice.json` + `tab-library.json` atomically and
//!   streaming extracted stem audio files to paired phones.
//! - On **Mobile (and Desktop clients)**: pairs with a computer over LAN, performs conflict-free
//!   two-way progress & statistics sync, downloads extracted songs into `<data_dir>/synced-tracks/`,
//!   and serves them offline via a local loopback media server so Song Studio works natively.

pub mod discovery;
pub mod http;
mod instrument;
pub mod local_tracks;
pub mod merge;
pub mod peers;
pub mod rig_assets;
mod saved_tunings;
pub mod server;

use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter};

use crate::storage::DesktopStorage;
use crate::tracks::TracksEngineManager;

use self::discovery::{DiscoveredLanPeer, discover_lan_peers as probe_lan_peers};
use self::http::{detect_local_lan_ip, http_download_to_file, http_json_request, is_safe_segment};
use self::local_tracks::{
    delete_synced_job, load_synced_jobs, spawn_local_tracks_server, upsert_synced_job,
};
use self::merge::{SyncMergeSummary, merge_practice_documents, merge_tab_libraries};
use self::peers::{
    PairedPeer, PairedPeerSummary, clear_all_instrument_baselines, ensure_device_id,
    normalize_peers, peer_summaries, remove_peer, resolve_peer, sync_legacy_fields_from_primary,
    upsert_peer,
};
use self::rig_assets::{
    RemoteRigSummary, RemoteRigsCatalog, RigAssetEntry, asset_filename, extract_rig_asset_ids,
    load_rig_asset_index, read_local_rig_asset, summarize_remote_rigs, upsert_index_entry,
    upsert_rig_into_practice,
};
use self::server::{LanServerState, RemoteSongSummary, rotate_pairing_pin, spawn_lan_server};

const SYNC_CONFIG_FILE: &str = "sync-config.json";
/// Deterministic default TCP port for Desktop LAN sync so paired mobile devices
/// reconnect seamlessly across computer restarts without re-pairing.
pub const DEFAULT_LAN_SYNC_PORT: u16 = 47_832;

static SYNC_CONFIG_LOCK: Mutex<()> = Mutex::new(());
static SYNC_CONFIG_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PersistedSyncConfig {
    pub device_id: Option<String>,
    pub paired_host: Option<String>,
    pub paired_device_name: Option<String>,
    pub paired_token: Option<String>,
    pub paired_peers: Vec<PairedPeer>,
    pub authorized_client_tokens: Vec<String>,
    pub paired_clients: Vec<String>,
    pub preferred_server_port: Option<u16>,
    pub last_sync_iso: Option<String>,
    pub auto_sync_recordings: bool,
    // Only present while opted in. Changing the ID invalidates clients' old baselines.
    instrument_sync_id: Option<String>,
    instrument_sync_base: Option<Value>,
}

/// Complete sync status snapshot returned to the Settings / Song Studio / Jam UI.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "The wire format reports independent host, pairing and sync options"
)]
pub struct DeviceSyncStatus {
    pub server_running: bool,
    pub server_host: Option<String>,
    pub server_port: Option<u16>,
    pub pairing_pin: Option<String>,
    pub pairing_uri: Option<String>,
    pub device_id: String,
    pub device_name: String,
    pub paired_clients: Vec<String>,
    pub paired_peers: Vec<PairedPeerSummary>,
    pub paired_host: Option<String>,
    pub paired_device_name: Option<String>,
    pub is_paired: bool,
    pub last_sync_iso: Option<String>,
    pub synced_tracks_api_url: Option<String>,
    pub synced_song_count: usize,
    pub auto_sync_recordings: bool,
    pub sync_instrument_preferences: bool,
}

/// Live progress event emitted while downloading song stems from the paired computer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SongSyncProgressEvent {
    pub job_id: String,
    pub song_title: String,
    pub current_file: String,
    pub completed_files: usize,
    pub total_files: usize,
    pub bytes_downloaded: u64,
}

/// Result of a two-way progress & statistics sync operation.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TwoWaySyncResult {
    pub synced_at_iso: String,
    pub computer_name: String,
    /// Items received and merged onto this device from the computer.
    pub summary: SyncMergeSummary,
    /// Items pushed from this device and merged onto the computer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pushed_summary: Option<SyncMergeSummary>,
}

struct ServerHandle {
    port: u16,
    stop_flag: Arc<AtomicBool>,
    state: Arc<Mutex<LanServerState>>,
    join_handle: Option<JoinHandle<()>>,
}

/// Thread-safe coordinator for LAN pairing server, mobile client, and offline synced songs server.
pub struct DeviceSyncManager {
    lan_server: Mutex<Option<ServerHandle>>,
    local_tracks_url: Mutex<Option<String>>,
    local_tracks_stop: Arc<AtomicBool>,
}

#[expect(
    clippy::unused_self,
    reason = "Methods belong to DeviceSyncManager IPC facade for uniform state calls"
)]
impl DeviceSyncManager {
    pub fn new() -> Self {
        Self {
            lan_server: Mutex::new(None),
            local_tracks_url: Mutex::new(None),
            local_tracks_stop: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Ensures the localhost synced-tracks loopback HTTP server is running and returns its base URL.
    pub fn ensure_local_tracks_server(
        &self,
        storage: &Arc<DesktopStorage>,
    ) -> Result<String, String> {
        let mut guard = self
            .local_tracks_url
            .lock()
            .map_err(|_| "Local tracks server lock poisoned".to_string())?;
        if let Some(url) = guard.as_ref() {
            return Ok(url.clone());
        }
        let url =
            spawn_local_tracks_server(Arc::clone(storage), Arc::clone(&self.local_tracks_stop))?;
        *guard = Some(url.clone());
        Ok(url)
    }

    /// Returns the current sync & pairing status for both host and peer-client roles.
    pub fn status(&self, storage: &Arc<DesktopStorage>) -> DeviceSyncStatus {
        let mut cfg = read_sync_config(storage);
        normalize_peers(&mut cfg);
        let device_id = cfg.device_id.clone().unwrap_or_default();
        let paired_peers = peer_summaries(&cfg);
        let synced_song_count = load_synced_jobs(storage).len();
        let synced_tracks_api_url = self.ensure_local_tracks_server(storage).ok();

        let (server_running, server_host, server_port, pairing_pin, pairing_uri, paired_clients) =
            if let Ok(guard) = self.lan_server.lock()
                && let Some(handle) = guard.as_ref()
            {
                let ip = detect_local_lan_ip();
                let (pin, clients, srv_last_sync) = handle.state.lock().map_or_else(
                    |_| (None, Vec::new(), None),
                    |s| {
                        (
                            s.active_pin.clone(),
                            s.paired_clients.clone(),
                            s.last_sync_iso.clone(),
                        )
                    },
                );
                if srv_last_sync.is_some() {
                    cfg.last_sync_iso = srv_last_sync;
                }
                let host_port = format!("{ip}:{}", handle.port);
                let uri = pin
                    .as_ref()
                    .map(|p| format!("gt-pair://{host_port}?pin={p}"));
                (true, Some(host_port), Some(handle.port), pin, uri, clients)
            } else {
                (false, None, None, None, None, cfg.paired_clients.clone())
            };

        DeviceSyncStatus {
            server_running,
            server_host,
            server_port,
            pairing_pin,
            pairing_uri,
            device_id,
            device_name: default_device_name(),
            paired_clients,
            is_paired: !paired_peers.is_empty(),
            paired_peers,
            paired_host: cfg.paired_host,
            paired_device_name: cfg.paired_device_name,
            last_sync_iso: cfg.last_sync_iso,
            synced_tracks_api_url,
            synced_song_count,
            auto_sync_recordings: cfg.auto_sync_recordings,
            sync_instrument_preferences: cfg.instrument_sync_id.is_some(),
        }
    }

    /// Starts the Desktop LAN pairing server (or rotates its 6-digit PIN if already running).
    pub fn start_pairing_server(
        &self,
        app: &AppHandle,
        storage: &Arc<DesktopStorage>,
        tracks_mgr: &Arc<TracksEngineManager>,
    ) -> Result<DeviceSyncStatus, String> {
        self.ensure_lan_server_running(app, storage, tracks_mgr, true)
    }

    /// Automatically resumes the Desktop LAN sync server on app startup if at least one phone
    /// has already been paired previously. Runs without an open pairing PIN (`active_pin = None`)
    /// so only previously authorized 256-bit Bearer tokens can connect.
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    pub fn auto_start_if_paired(
        &self,
        app: &AppHandle,
        storage: &Arc<DesktopStorage>,
        tracks_mgr: &Arc<TracksEngineManager>,
    ) -> Result<bool, String> {
        let cfg = read_sync_config(storage);
        if cfg.authorized_client_tokens.is_empty() {
            return Ok(false);
        }
        self.ensure_lan_server_running(app, storage, tracks_mgr, false)?;
        let _ = app.emit("sync:status-updated", &json!({ "event": "started" }));
        Ok(true)
    }

    fn ensure_lan_server_running(
        &self,
        app: &AppHandle,
        storage: &Arc<DesktopStorage>,
        tracks_mgr: &Arc<TracksEngineManager>,
        issue_pin: bool,
    ) -> Result<DeviceSyncStatus, String> {
        let mut guard = self
            .lan_server
            .lock()
            .map_err(|_| "LAN server lock poisoned".to_string())?;
        if let Some(handle) = guard.as_ref() {
            if issue_pin {
                rotate_pairing_pin(&handle.state)?;
            }
            drop(guard);
            return Ok(self.status(storage));
        }

        let device_id = ensure_persisted_device_id(storage)?;
        let cfg = read_sync_config(storage);
        let preferred_port = cfg.preferred_server_port;
        let state = Arc::new(Mutex::new(LanServerState {
            device_id,
            device_name: default_device_name(),
            active_pin: None,
            pin_expires_at: None,
            failed_pin_attempts: 0,
            authorized_tokens: cfg.authorized_client_tokens,
            paired_clients: cfg.paired_clients,
            last_sync_iso: cfg.last_sync_iso,
        }));
        if issue_pin {
            rotate_pairing_pin(&state)?;
        }

        let stop_flag = Arc::new(AtomicBool::new(false));
        let (port, join_handle) = spawn_lan_server(
            app.clone(),
            Arc::clone(storage),
            Arc::clone(tracks_mgr),
            Arc::clone(&state),
            Arc::clone(&stop_flag),
            preferred_port,
        )?;
        let _ = update_sync_config(storage, |persisted| {
            persisted.preferred_server_port = Some(port);
        });
        *guard = Some(ServerHandle {
            port,
            stop_flag,
            state,
            join_handle: Some(join_handle),
        });
        drop(guard);
        Ok(self.status(storage))
    }

    /// Stops the Desktop LAN pairing server cleanly without requiring a concrete `AppHandle`,
    /// preserving paired phones on disk before joining the listener thread.
    pub fn stop_lan_server(&self, storage: &Arc<DesktopStorage>) {
        let stopped = if let Ok(mut guard) = self.lan_server.lock()
            && let Some(mut handle) = guard.take()
        {
            handle.stop_flag.store(true, Ordering::Relaxed);
            // Hold `state` lock across disk persistence to maintain strict lock order
            // (`lan_server -> state -> SYNC_CONFIG_LOCK`) and avoid resurrecting cleared tokens.
            if let Ok(s) = handle.state.lock()
                && !s.authorized_tokens.is_empty()
            {
                let _ = persist_lan_server_snapshot(
                    storage,
                    &s.authorized_tokens,
                    &s.paired_clients,
                    s.last_sync_iso.as_deref(),
                    Some(handle.port),
                );
            }
            Some(handle.join_handle.take())
        } else {
            None
        };
        if let Some(Some(jh)) = stopped {
            let _ = jh.join();
        }
    }

    /// Stops the Desktop LAN pairing server cleanly while preserving paired phones on disk.
    pub fn stop_pairing_server(
        &self,
        app: &AppHandle,
        storage: &Arc<DesktopStorage>,
    ) -> DeviceSyncStatus {
        self.stop_lan_server(storage);
        let _ = app.emit("sync:status-updated", &json!({ "event": "stopped" }));
        self.status(storage)
    }

    /// Revokes all previously paired mobile devices on this Desktop host and stops the LAN server.
    pub fn forget_paired_clients(
        &self,
        app: &AppHandle,
        storage: &Arc<DesktopStorage>,
    ) -> Result<DeviceSyncStatus, String> {
        let status = self.clear_paired_clients_inner(storage)?;
        let _ = app.emit("sync:status-updated", &json!({ "event": "unpaired" }));
        Ok(status)
    }

    /// Pairs this device with any peer running the Guitarist Tools LAN sync server via Host + 6-digit PIN.
    pub fn pair_with_desktop(
        &self,
        storage: &Arc<DesktopStorage>,
        host_port: &str,
        pin: &str,
    ) -> Result<DeviceSyncStatus, String> {
        let (clean_host, clean_pin) = parse_host_and_pin(host_port, pin);
        if clean_host.is_empty() {
            return Err(
                "Enter the other device's Wi-Fi address (e.g. 192.168.1.42:47832).".to_string(),
            );
        }
        if clean_host.contains('/')
            || clean_host.contains('@')
            || clean_host
                .bytes()
                .any(|b| b.is_ascii_whitespace() || b < 0x20 || b == 0x7f)
        {
            return Err(
                "Enter only host:port (e.g. 192.168.1.42:47832) without paths or spaces."
                    .to_string(),
            );
        }
        if clean_pin.len() != 6 {
            return Err("Enter the 6-digit pairing PIN shown on the other device.".to_string());
        }

        let local_device_id = ensure_persisted_device_id(storage)?;
        let (code, resp) = http_json_request(
            &clean_host,
            "POST",
            "/sync/pair",
            None,
            Some(&json!({
                "pin": clean_pin,
                "deviceName": default_device_name(),
                "deviceId": local_device_id,
            })),
        )?;
        if code != 200 {
            let msg = resp
                .get("detail")
                .and_then(Value::as_str)
                .unwrap_or("Pairing failed");
            return Err(msg.to_string());
        }

        let token = resp
            .get("token")
            .and_then(Value::as_str)
            .ok_or_else(|| "Pairing response missing token".to_string())?
            .to_string();
        let remote_device_id = resp
            .get("deviceId")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        if remote_device_id.as_deref() == Some(local_device_id.as_str()) {
            return Err(
                "Cannot pair a device with itself. Enter the address shown on another device."
                    .to_string(),
            );
        }
        let remote_name = resp
            .get("deviceName")
            .and_then(Value::as_str)
            .unwrap_or("Paired Device")
            .to_string();
        let peer_id = remote_device_id.unwrap_or_else(|| clean_host.clone());

        update_sync_config(storage, |cfg| {
            upsert_peer(
                cfg,
                PairedPeer {
                    id: peer_id,
                    device_name: remote_name,
                    host: clean_host,
                    token,
                    last_sync_iso: None,
                    instrument_sync_base: None,
                },
            );
        })?;

        Ok(self.status(storage))
    }

    /// Scans the local Wi-Fi network for nearby Guitarist Tools devices running the sync server.
    pub fn discover_lan_peers(
        &self,
        storage: &Arc<DesktopStorage>,
    ) -> Result<Vec<DiscoveredLanPeer>, String> {
        let local_device_id = ensure_persisted_device_id(storage)?;
        let mut cfg = read_sync_config(storage);
        normalize_peers(&mut cfg);
        let known_ids: HashSet<String> = cfg.paired_peers.iter().map(|p| p.id.clone()).collect();
        let known_hosts: HashSet<String> =
            cfg.paired_peers.iter().map(|p| p.host.clone()).collect();
        probe_lan_peers(&local_device_id, &known_ids, &known_hosts)
    }

    /// Persists whether new mobile recordings should auto-sync to the paired computer on Wi-Fi.
    pub fn set_auto_sync_recordings(
        &self,
        storage: &Arc<DesktopStorage>,
        enabled: bool,
    ) -> Result<DeviceSyncStatus, String> {
        update_sync_config(storage, |cfg| {
            cfg.auto_sync_recordings = enabled;
        })?;
        Ok(self.status(storage))
    }

    /// Store the local opt-in separately so a practice backup cannot enable it.
    pub fn set_sync_instrument_preferences(
        &self,
        storage: &Arc<DesktopStorage>,
        enabled: bool,
    ) -> Result<DeviceSyncStatus, String> {
        let session = enabled.then(generate_hex_token).transpose()?;
        update_sync_config(storage, |cfg| {
            if cfg.instrument_sync_id.is_some() != enabled {
                cfg.instrument_sync_id = session;
                clear_all_instrument_baselines(cfg);
            }
        })?;
        Ok(self.status(storage))
    }

    /// Clears saved credentials for a single paired peer (or all outbound peers if `peer_id` is `None`).
    pub fn unpair_desktop(
        &self,
        storage: &Arc<DesktopStorage>,
        peer_id: Option<&str>,
    ) -> Result<DeviceSyncStatus, String> {
        update_sync_config(storage, |cfg| {
            remove_peer(cfg, peer_id);
        })?;
        Ok(self.status(storage))
    }

    /// Performs true two-way sync of `practice.json` (all statistics, sessions, routines, rigs, chords)
    /// and `tab-library.json` (folders & tabs) with a paired peer device.
    pub fn sync_progress_two_way(
        &self,
        app: &AppHandle,
        storage: &Arc<DesktopStorage>,
        peer_id: Option<&str>,
    ) -> Result<TwoWaySyncResult, String> {
        let mut cfg = read_sync_config(storage);
        normalize_peers(&mut cfg);
        let peer = resolve_peer(&cfg, peer_id)?.clone();
        let host = peer.host.clone();
        let token = peer.token.clone();
        let computer_name = peer.device_name.clone();

        let local_practice = storage.read_practice()?.unwrap_or(Value::Null);
        let local_tabs = storage
            .read_document("tab-library")
            .ok()
            .flatten()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or(Value::Null);

        let (code, resp) = http_json_request(
            &host,
            "POST",
            "/sync/merge",
            Some(&token),
            Some(&json!({
                "practice": local_practice,
                "tabLibrary": local_tabs,
                "syncInstrumentPreferences": cfg.instrument_sync_id.is_some(),
                "instrumentSyncBase": peer.instrument_sync_base,
            })),
        )?;
        if code != 200 {
            let msg = resp
                .get("detail")
                .and_then(Value::as_str)
                .unwrap_or("Two-way sync failed");
            return Err(msg.to_string());
        }

        let mut pushed_summary: Option<SyncMergeSummary> = resp
            .get("summary")
            .cloned()
            .and_then(|v| serde_json::from_value(v).ok());

        let (final_practice, mut local_summary, baseline) = apply_two_way_merge_response(
            storage,
            &peer,
            cfg.instrument_sync_id.as_deref(),
            &local_practice,
            local_tabs,
            &resp,
        )?;

        // Sync missing custom/TONE3000 .nam/.wav assets in both directions (non-fatal on older peers).
        if let Ok((downloaded_assets, uploaded_assets)) =
            sync_rig_assets_two_way(&host, &token, storage, &final_practice)
        {
            local_summary.added_rig_assets = downloaded_assets;
            if uploaded_assets > 0 {
                let pushed = pushed_summary.get_or_insert_with(SyncMergeSummary::default);
                pushed.added_rig_assets = pushed.added_rig_assets.saturating_add(uploaded_assets);
            }
        }

        let synced_at = now_iso_utc();
        let saved_config = update_sync_config(storage, |persisted| {
            normalize_peers(persisted);
            if let Some(slot) = persisted
                .paired_peers
                .iter_mut()
                .find(|p| p.id == peer.id && p.token == token)
            {
                slot.last_sync_iso = Some(synced_at.clone());
                if persisted.instrument_sync_id == cfg.instrument_sync_id {
                    slot.instrument_sync_base = baseline;
                }
                persisted.last_sync_iso = Some(synced_at.clone());
                sync_legacy_fields_from_primary(persisted);
            }
        });
        let _ = app.emit("sync:data-updated", &local_summary);
        // The next sync needs this snapshot to distinguish edits from conflicts.
        if cfg.instrument_sync_id.is_some() {
            saved_config?;
        }

        Ok(TwoWaySyncResult {
            synced_at_iso: synced_at,
            computer_name,
            summary: local_summary,
            pushed_summary,
        })
    }

    /// Lists all completed extracted songs available on a paired peer, marking those already available locally.
    pub fn list_remote_songs(
        &self,
        storage: &Arc<DesktopStorage>,
        peer_id: Option<&str>,
    ) -> Result<Vec<RemoteSongSummary>, String> {
        let (host, token) = paired_credentials_for(storage, peer_id)?;

        let (code, resp) = http_json_request(&host, "GET", "/sync/songs", Some(&token), None)?;
        if code != 200 {
            let msg = resp
                .get("detail")
                .and_then(Value::as_str)
                .unwrap_or("Could not list songs on paired device");
            return Err(msg.to_string());
        }

        let mut songs: Vec<RemoteSongSummary> =
            serde_json::from_value(resp).map_err(|e| format!("Invalid remote songs list: {e}"))?;
        let local_ids: HashSet<String> = load_synced_jobs(storage)
            .into_iter()
            .filter_map(|j| j.get("id").and_then(Value::as_str).map(str::to_string))
            .collect();
        let tracks_dir = storage.tracks_dir();
        for song in &mut songs {
            song.synced_locally = local_ids.contains(&song.id)
                || (is_safe_segment(&song.id) && tracks_dir.join(&song.id).join("stems").is_dir());
        }
        Ok(songs)
    }

    /// Downloads a song's manifest, stem audio files, cover artwork, and beat map to `<data_dir>/synced-tracks/`.
    pub fn download_remote_song(
        &self,
        app: &AppHandle,
        storage: &Arc<DesktopStorage>,
        job_id: &str,
        peer_id: Option<&str>,
    ) -> Result<Value, String> {
        if !is_safe_segment(job_id) {
            return Err("Invalid song id".to_string());
        }
        let (host, token) = paired_credentials_for(storage, peer_id)?;

        let (code, manifest) = http_json_request(
            &host,
            "GET",
            &format!("/sync/songs/{job_id}/manifest"),
            Some(&token),
            None,
        )?;
        if code != 200 {
            return Err("Could not fetch song manifest from computer.".to_string());
        }

        let mut job = manifest
            .get("job")
            .cloned()
            .ok_or_else(|| "Song manifest missing job metadata".to_string())?;
        let song_title = resolve_song_title(&job);

        let job_dir = storage.synced_tracks_dir().join(job_id);
        let stems_dir = job_dir.join("stems");
        fs::create_dir_all(&stems_dir)
            .map_err(|e| format!("Failed creating synced stems folder: {e}"))?;

        let stem_files = extract_stem_download_list(&job);
        let total_files = stem_files.len().max(1);
        let mut total_bytes = 0u64;

        for (idx, (stem_key, filename)) in stem_files.iter().enumerate() {
            let _ = app.emit(
                "sync:song-progress",
                &SongSyncProgressEvent {
                    job_id: job_id.to_string(),
                    song_title: song_title.clone(),
                    current_file: filename.clone(),
                    completed_files: idx,
                    total_files,
                    bytes_downloaded: total_bytes,
                },
            );
            let dest = stems_dir.join(filename);
            let downloaded = http_download_to_file(
                &host,
                &format!("/sync/songs/{job_id}/stems/{filename}"),
                &token,
                &dest,
            )
            .or_else(|first_err| {
                if !is_safe_segment(stem_key) {
                    return Err(first_err);
                }
                http_download_to_file(
                    &host,
                    &format!("/sync/songs/{job_id}/stems/{stem_key}"),
                    &token,
                    &dest,
                )
            })?;
            total_bytes += downloaded;
        }

        // Rewrite stem URLs in the saved job record to point at our local loopback media server routes.
        if let Some(stems_arr) = job.get_mut("stems").and_then(Value::as_array_mut) {
            for (i, stem) in stems_arr.iter_mut().enumerate() {
                if let Some((_, filename)) = stem_files.get(i)
                    && let Some(obj) = stem.as_object_mut()
                {
                    obj.insert(
                        "url".to_string(),
                        Value::String(format!("/jobs/{job_id}/stems/{filename}")),
                    );
                }
            }
        }

        // Download artwork if available (non-fatal if missing).
        let art_dest = job_dir.join("cover.jpg");
        if http_download_to_file(
            &host,
            &format!("/sync/songs/{job_id}/artwork"),
            &token,
            &art_dest,
        )
        .is_ok()
            && let Some(obj) = job.as_object_mut()
        {
            obj.insert("has_artwork".to_string(), Value::Bool(true));
        }

        // Save beat map JSON if present.
        if let Some(beat_map) = manifest.get("beatMap").filter(|v| v.is_object())
            && let Ok(serialized) = serde_json::to_string(beat_map)
        {
            let _ = fs::write(job_dir.join("beat-map.json"), serialized);
        }

        upsert_synced_job(storage, job.clone())?;
        let _ = app.emit(
            "sync:song-progress",
            &SongSyncProgressEvent {
                job_id: job_id.to_string(),
                song_title,
                current_file: "Done".to_string(),
                completed_files: total_files,
                total_files,
                bytes_downloaded: total_bytes,
            },
        );
        Ok(job)
    }

    pub fn remove_synced_song(
        &self,
        storage: &Arc<DesktopStorage>,
        job_id: &str,
    ) -> Result<DeviceSyncStatus, String> {
        delete_synced_job(storage, job_id)?;
        Ok(self.status(storage))
    }

    /// Lists all user-saved rigs (including TONE3000 rigs) available on a paired peer.
    pub fn list_remote_rigs(
        &self,
        storage: &Arc<DesktopStorage>,
        peer_id: Option<&str>,
    ) -> Result<Vec<RemoteRigSummary>, String> {
        let (host, token) = paired_credentials_for(storage, peer_id)?;
        let catalog = fetch_remote_rigs_catalog(&host, &token)?;
        let local_practice = read_local_practice_value(storage);
        let local_assets = load_rig_asset_index(storage);
        Ok(summarize_remote_rigs(
            &catalog,
            &local_practice,
            &local_assets,
        ))
    }

    /// Downloads one rig preset and all of its referenced custom/TONE3000 `.nam` / `.wav` assets
    /// from a paired peer into local storage.
    pub fn download_remote_rig(
        &self,
        app: &AppHandle,
        storage: &Arc<DesktopStorage>,
        rig_id: &str,
        peer_id: Option<&str>,
    ) -> Result<RemoteRigSummary, String> {
        if rig_id.trim().is_empty() {
            return Err("Invalid rig id".to_string());
        }
        let (host, token) = paired_credentials_for(storage, peer_id)?;
        let catalog = fetch_remote_rigs_catalog(&host, &token)?;
        let target_rig = catalog
            .rigs
            .iter()
            .find(|r| r.get("id").and_then(Value::as_str) == Some(rig_id))
            .ok_or_else(|| "Rig not found on paired computer.".to_string())?;

        let _ = download_assets_for_rig(&host, &token, storage, target_rig, &catalog.assets)?;
        upsert_rig_into_practice(storage, target_rig)?;

        let summary = SyncMergeSummary {
            added_rigs: 1,
            ..Default::default()
        };
        let _ = app.emit("sync:data-updated", &summary);

        let local_practice = read_local_practice_value(storage);
        let local_assets = load_rig_asset_index(storage);
        summarize_remote_rigs(&catalog, &local_practice, &local_assets)
            .into_iter()
            .find(|r| r.id == rig_id)
            .ok_or_else(|| "Synced rig summary unavailable".to_string())
    }

    /// Revokes all previously paired mobile devices on disk and stops any running server
    /// (internal helper shared by IPC and tests).
    fn clear_paired_clients_inner(
        &self,
        storage: &Arc<DesktopStorage>,
    ) -> Result<DeviceSyncStatus, String> {
        let mut join_to_await: Option<JoinHandle<()>> = None;
        if let Ok(mut guard) = self.lan_server.lock() {
            if let Some(mut handle) = guard.take() {
                handle.stop_flag.store(true, Ordering::Relaxed);
                join_to_await = handle.join_handle.take();
                if let Ok(mut s) = handle.state.lock() {
                    s.active_pin = None;
                    s.authorized_tokens.clear();
                    s.paired_clients.clear();
                    update_sync_config(storage, |cfg| {
                        cfg.authorized_client_tokens.clear();
                        cfg.paired_clients.clear();
                        cfg.preferred_server_port = None;
                    })?;
                } else {
                    update_sync_config(storage, |cfg| {
                        cfg.authorized_client_tokens.clear();
                        cfg.paired_clients.clear();
                        cfg.preferred_server_port = None;
                    })?;
                }
            } else {
                update_sync_config(storage, |cfg| {
                    cfg.authorized_client_tokens.clear();
                    cfg.paired_clients.clear();
                    cfg.preferred_server_port = None;
                })?;
            }
        } else {
            update_sync_config(storage, |cfg| {
                cfg.authorized_client_tokens.clear();
                cfg.paired_clients.clear();
                cfg.preferred_server_port = None;
            })?;
        }
        if let Some(jh) = join_to_await {
            let _ = jh.join();
        }
        Ok(self.status(storage))
    }

    pub fn shutdown(&self) {
        self.local_tracks_stop.store(true, Ordering::Relaxed);
        let join_to_await = if let Ok(mut guard) = self.lan_server.lock()
            && let Some(mut handle) = guard.take()
        {
            handle.stop_flag.store(true, Ordering::Relaxed);
            handle.join_handle.take()
        } else {
            None
        };
        if let Some(jh) = join_to_await {
            let _ = jh.join();
        }
    }
}

/// Reads primary paired host and Bearer token for LAN sync requests (used by mobile recordings).
pub fn read_paired_credentials(storage: &DesktopStorage) -> Result<(String, String), String> {
    paired_credentials_for(storage, None)
}

fn apply_two_way_merge_response(
    storage: &DesktopStorage,
    peer: &PairedPeer,
    instrument_sync_id: Option<&str>,
    local_practice: &Value,
    local_tabs: Value,
    resp: &Value,
) -> Result<(Value, SyncMergeSummary, Option<Value>), String> {
    let mut baseline = None;
    let (final_practice, local_summary) =
        storage.with_document_lock(|| -> Result<(Value, SyncMergeSummary), String> {
            let latest_local_practice = storage
                .read_practice_unlocked()?
                .unwrap_or_else(|| local_practice.clone());
            let latest_local_tabs = storage
                .read_document_unlocked("tab-library")
                .ok()
                .flatten()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .unwrap_or(local_tabs);

            let (mut final_practice, mut local_summary) = match resp.get("practice") {
                Some(remote_p) if remote_p.is_object() => {
                    merge_practice_documents(&latest_local_practice, remote_p)
                }
                _ => (latest_local_practice.clone(), SyncMergeSummary::default()),
            };
            let mut current = read_sync_config(storage);
            normalize_peers(&mut current);
            let peer_still_matches = current
                .paired_peers
                .iter()
                .any(|p| p.id == peer.id && p.token == peer.token);
            if instrument_sync_id.is_some()
                && instrument_sync_id == current.instrument_sync_id.as_deref()
                && peer_still_matches
            {
                baseline = instrument::receive(
                    &mut final_practice,
                    &latest_local_practice,
                    local_practice,
                    resp,
                    &mut local_summary,
                );
            }
            let (final_tabs, added_tabs, added_folders) = match resp.get("tabLibrary") {
                Some(remote_t) if remote_t.is_object() => {
                    merge_tab_libraries(&latest_local_tabs, remote_t)
                }
                _ => (latest_local_tabs, 0, 0),
            };
            local_summary.added_tabs = added_tabs;
            local_summary.added_folders = added_folders;

            if final_practice.is_object() {
                let serialized = serde_json::to_string(&final_practice)
                    .map_err(|e| format!("Failed serializing merged practice: {e}"))?;
                storage.write_document_unlocked("practice", &serialized)?;
            }
            if final_tabs.is_object() {
                let serialized = serde_json::to_string(&final_tabs)
                    .map_err(|e| format!("Failed serializing merged tab library: {e}"))?;
                storage.write_document_unlocked("tab-library", &serialized)?;
            }
            Ok((final_practice, local_summary))
        })?;
    Ok((final_practice, local_summary, baseline))
}

fn paired_credentials_for(
    storage: &DesktopStorage,
    peer_id: Option<&str>,
) -> Result<(String, String), String> {
    let mut cfg = read_sync_config(storage);
    normalize_peers(&mut cfg);
    let peer = resolve_peer(&cfg, peer_id)?;
    Ok((peer.host.clone(), peer.token.clone()))
}

fn ensure_persisted_device_id(storage: &DesktopStorage) -> Result<String, String> {
    let existing = read_sync_config(storage);
    if let Some(id) = existing
        .device_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Ok(id.to_string());
    }
    let mut generated = String::new();
    let mut gen_err: Option<String> = None;
    update_sync_config(storage, |cfg| match ensure_device_id(cfg) {
        Ok(id) => generated = id,
        Err(err) => gen_err = Some(err),
    })?;
    if let Some(err) = gen_err {
        return Err(err);
    }
    Ok(generated)
}

fn read_local_practice_value(storage: &DesktopStorage) -> Value {
    storage
        .read_document("practice")
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or(Value::Null)
}

fn fetch_remote_rigs_catalog(host: &str, token: &str) -> Result<RemoteRigsCatalog, String> {
    let (code, resp) = http_json_request(host, "GET", "/sync/rigs", Some(token), None)?;
    if code != 200 {
        let msg = resp
            .get("detail")
            .and_then(Value::as_str)
            .unwrap_or("Could not list rigs on computer");
        return Err(msg.to_string());
    }
    serde_json::from_value(resp).map_err(|e| format!("Invalid remote rigs catalog: {e}"))
}

fn download_assets_for_rig(
    host: &str,
    token: &str,
    storage: &DesktopStorage,
    rig: &Value,
    remote_assets: &[RigAssetEntry],
) -> Result<usize, String> {
    let refs = extract_rig_asset_ids(rig);
    let local_keys: HashSet<(String, String)> = load_rig_asset_index(storage)
        .into_iter()
        .map(|a| (a.kind, a.id))
        .collect();
    let mut downloaded = 0usize;

    for (kind, id) in refs {
        if local_keys.contains(&(kind.clone(), id.clone())) {
            continue;
        }
        let Some(remote_entry) = remote_assets.iter().find(|a| a.kind == kind && a.id == id) else {
            continue;
        };
        download_single_rig_asset(host, token, storage, remote_entry)?;
        downloaded += 1;
    }
    Ok(downloaded)
}

const MAX_RIG_ASSET_JSON_PUSH_BYTES: u64 = 20 * 1024 * 1024;

fn sync_rig_assets_two_way(
    host: &str,
    token: &str,
    storage: &DesktopStorage,
    merged_practice: &Value,
) -> Result<(usize, usize), String> {
    let catalog = fetch_remote_rigs_catalog(host, token)?;
    let local_assets = load_rig_asset_index(storage);
    let local_keys: HashSet<(String, String)> = local_assets
        .iter()
        .map(|a| (a.kind.clone(), a.id.clone()))
        .collect();
    let remote_keys: HashSet<(String, String)> = catalog
        .assets
        .iter()
        .map(|a| (a.kind.clone(), a.id.clone()))
        .collect();
    let mut needed: HashSet<(String, String)> = HashSet::new();
    if let Some(rigs) = merged_practice.get("savedRigs").and_then(Value::as_array) {
        for rig in rigs {
            for pair in extract_rig_asset_ids(rig) {
                needed.insert(pair);
            }
        }
    }

    let mut downloaded = 0usize;
    for remote_entry in &catalog.assets {
        let key = (remote_entry.kind.clone(), remote_entry.id.clone());
        if !needed.contains(&key) || local_keys.contains(&key) {
            continue;
        }
        if download_single_rig_asset(host, token, storage, remote_entry).is_ok() {
            downloaded += 1;
        }
    }

    let mut uploaded = 0usize;
    for local_entry in &local_assets {
        let key = (local_entry.kind.clone(), local_entry.id.clone());
        if !needed.contains(&key)
            || remote_keys.contains(&key)
            || local_entry.byte_length > MAX_RIG_ASSET_JSON_PUSH_BYTES
        {
            continue;
        }
        if upload_single_rig_asset(host, token, storage, local_entry).is_ok() {
            uploaded += 1;
        }
    }

    Ok((downloaded, uploaded))
}

fn upload_single_rig_asset(
    host: &str,
    token: &str,
    storage: &DesktopStorage,
    entry: &RigAssetEntry,
) -> Result<(), String> {
    let Some(payload) = read_local_rig_asset(storage, &entry.id, &entry.kind)? else {
        return Err("Local rig asset missing".to_string());
    };
    let (code, _) = http_json_request(
        host,
        "POST",
        "/sync/rig-assets",
        Some(token),
        Some(&json!({
            "id": payload.entry.id,
            "kind": payload.entry.kind,
            "name": payload.entry.name,
            "dataBase64": payload.data_base64,
            "tone3000": payload.entry.tone3000,
        })),
    )?;
    if code == 200 {
        Ok(())
    } else {
        Err(format!("Peer rejected rig asset upload (HTTP {code})"))
    }
}

fn download_single_rig_asset(
    host: &str,
    token: &str,
    storage: &DesktopStorage,
    remote_entry: &RigAssetEntry,
) -> Result<(), String> {
    let filename = asset_filename(&remote_entry.kind, &remote_entry.id)?;
    let dir = storage.rig_assets_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating rig-assets folder: {e}"))?;
    let dest = dir.join(&filename);
    let url_path = format!("/sync/rig-assets/{}/{}", remote_entry.kind, remote_entry.id);
    let bytes = http_download_to_file(host, &url_path, token, &dest)?;
    let saved = RigAssetEntry {
        filename,
        byte_length: bytes,
        ..remote_entry.clone()
    };
    upsert_index_entry(storage, &saved)
}

fn resolve_song_title(job: &Value) -> String {
    job.get("song_title")
        .or_else(|| job.get("title"))
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            job.get("original_filename")
                .or_else(|| job.get("originalFilename"))
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
        })
        .unwrap_or("Song")
        .to_string()
}

fn extract_stem_download_list(job: &Value) -> Vec<(String, String)> {
    let mut out = Vec::new();
    if let Some(stems) = job.get("stems").and_then(Value::as_array) {
        for stem in stems {
            let name = stem
                .get("name")
                .and_then(Value::as_str)
                .or_else(|| stem.get("id").and_then(Value::as_str))
                .unwrap_or("stem");
            let filename = stem
                .get("filename")
                .and_then(Value::as_str)
                .filter(|s| is_safe_segment(s))
                .map(str::to_string)
                .or_else(|| {
                    stem.get("url")
                        .and_then(Value::as_str)
                        .and_then(|u| u.rsplit('/').next())
                        .filter(|s| is_safe_segment(s))
                        .map(str::to_string)
                })
                .unwrap_or_else(|| format!("{name}.mp3"));
            if is_safe_segment(&filename) {
                out.push((name.to_string(), filename));
            }
        }
    }
    out
}

/// Parses either plain `host:port` + `pin` OR a pasted `gt-pair://host:port?pin=123456` URI.
pub fn parse_host_and_pin(host_input: &str, pin_input: &str) -> (String, String) {
    let trimmed = host_input.trim();
    if let Some(rest) = trimmed.strip_prefix("gt-pair://") {
        let (host_part, query) = rest.split_once('?').unwrap_or((rest, ""));
        let uri_pin = query
            .split('&')
            .find_map(|kv| kv.strip_prefix("pin="))
            .unwrap_or("");
        let pin = if pin_input.trim().is_empty() {
            uri_pin
        } else {
            pin_input
        };
        return (
            host_part.trim().to_string(),
            pin.chars().filter(char::is_ascii_digit).collect(),
        );
    }
    (
        trimmed
            .trim_start_matches("http://")
            .trim_start_matches("https://")
            .trim_end_matches('/')
            .to_string(),
        pin_input.chars().filter(char::is_ascii_digit).collect(),
    )
}

pub fn read_sync_config(storage: &DesktopStorage) -> PersistedSyncConfig {
    let _lock = SYNC_CONFIG_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    read_sync_config_unlocked(storage)
}

fn read_sync_config_unlocked(storage: &DesktopStorage) -> PersistedSyncConfig {
    let target = storage.sync_config_dir().join(SYNC_CONFIG_FILE);
    let legacy = storage.data_dir().join(SYNC_CONFIG_FILE);
    let has_distinct_legacy =
        legacy.is_file() && !crate::storage::same_normalized_path(&target, &legacy);

    if target.is_file() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = fs::metadata(&target)
                && (meta.permissions().mode() & 0o777) != 0o600
            {
                let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o600));
            }
        }
        return fs::read_to_string(&target)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersistedSyncConfig>(&raw).ok())
            .map_or_else(PersistedSyncConfig::default, |cfg| {
                if has_distinct_legacy {
                    let _ = fs::remove_file(&legacy);
                }
                cfg
            });
    }

    if has_distinct_legacy {
        let Some(cfg) = fs::read_to_string(&legacy)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersistedSyncConfig>(&raw).ok())
        else {
            return PersistedSyncConfig::default();
        };
        if write_sync_config_unlocked(storage, &cfg).is_ok() {
            let _ = fs::remove_file(&legacy);
        }
        return cfg;
    }

    PersistedSyncConfig::default()
}

pub fn update_sync_config<F>(
    storage: &DesktopStorage,
    mutate: F,
) -> Result<PersistedSyncConfig, String>
where
    F: FnOnce(&mut PersistedSyncConfig),
{
    let _lock = SYNC_CONFIG_LOCK
        .lock()
        .map_err(|_| "Sync config lock poisoned".to_string())?;
    let mut cfg = read_sync_config_unlocked(storage);
    mutate(&mut cfg);
    write_sync_config_unlocked(storage, &cfg)?;
    Ok(cfg)
}

pub fn persist_lan_server_snapshot(
    storage: &DesktopStorage,
    tokens: &[String],
    clients: &[String],
    last_sync_iso: Option<&str>,
    port: Option<u16>,
) -> Result<(), String> {
    update_sync_config(storage, |cfg| {
        cfg.authorized_client_tokens = tokens.to_vec();
        cfg.paired_clients = clients.to_vec();
        if let Some(ts) = last_sync_iso {
            cfg.last_sync_iso = Some(ts.to_string());
        }
        if let Some(p) = port
            && p > 0
        {
            cfg.preferred_server_port = Some(p);
        }
    })
    .map(|_| ())
}

fn write_sync_config_unlocked(
    storage: &DesktopStorage,
    cfg: &PersistedSyncConfig,
) -> Result<(), String> {
    let dir = storage.sync_config_dir();
    fs::create_dir_all(dir).map_err(|e| format!("Failed creating sync dir: {e}"))?;
    let path = dir.join(SYNC_CONFIG_FILE);
    let seq = SYNC_CONFIG_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!("sync-config.{}.{seq}.tmp", std::process::id()));
    let raw = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Failed serializing sync config: {e}"))?;

    let mut open_opts = OpenOptions::new();
    open_opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open_opts.mode(0o600);
    }
    let write_res = open_opts.open(&tmp).and_then(|mut f| {
        f.write_all(raw.as_bytes())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600))?;
        }
        f.sync_all()
    });
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Failed writing sync config: {err}"));
    }
    if let Err(err) = fs::rename(&tmp, &path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Failed saving sync config: {err}"));
    }
    Ok(())
}

pub fn default_device_name() -> String {
    #[cfg(target_os = "ios")]
    {
        "iPhone".to_string()
    }
    #[cfg(target_os = "android")]
    {
        "Android Phone".to_string()
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var("HOSTNAME")
            .or_else(|_| std::env::var("USER").map(|u| format!("{u}'s Mac")))
            .unwrap_or_else(|_| "Mac".to_string())
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows PC".to_string())
    }
    #[cfg(not(any(
        target_os = "ios",
        target_os = "android",
        target_os = "macos",
        target_os = "windows"
    )))]
    {
        std::env::var("HOSTNAME").unwrap_or_else(|_| "Linux Desktop".to_string())
    }
}

/// Constant-time byte comparison to prevent timing side-channels on PIN and Bearer token checks.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn generate_six_digit_pin() -> Result<String, String> {
    let mut bytes = [0u8; 4];
    getrandom::fill(&mut bytes).map_err(|e| format!("RNG error: {e}"))?;
    let val = u32::from_le_bytes(bytes) % 1_000_000;
    Ok(format!("{val:06}"))
}

pub fn generate_hex_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("RNG error: {e}"))?;
    let mut hex = String::with_capacity(64);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

/// Returns an RFC-3339-like UTC timestamp string using only `std::time::SystemTime`.
pub fn now_iso_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let days = (secs / 86_400).cast_signed();
    let rem = secs % 86_400;
    let h = rem / 3_600;
    let m = (rem % 3_600) / 60;
    let s = rem % 60;
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02}T{h:02}:{m:02}:{s:02}Z")
}

/// Howard Hinnant's civil-from-days algorithm (exact proleptic Gregorian calendar).
const fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097).cast_unsigned();
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe.cast_signed() + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    use serde_json::json;

    use crate::storage::DesktopStorage;

    use super::{
        DeviceSyncManager, PersistedSyncConfig, SYNC_CONFIG_FILE, ct_eq,
        extract_stem_download_list, generate_hex_token, generate_six_digit_pin,
        http::is_safe_segment, parse_host_and_pin, persist_lan_server_snapshot, read_sync_config,
        resolve_song_title,
    };

    fn make_temp_storage(prefix: &str) -> (Arc<DesktopStorage>, std::path::PathBuf) {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let root = std::env::temp_dir().join(format!("{prefix}_{}_{nanos}", std::process::id()));
        let cfg_dir = root.join("config");
        let data_dir = root.join("data");
        fs::create_dir_all(&cfg_dir).expect("cfg dir");
        fs::create_dir_all(&data_dir).expect("data dir");
        let storage =
            Arc::new(DesktopStorage::new(cfg_dir, data_dir, false).expect("desktop storage"));
        (storage, root)
    }

    #[test]
    fn instrument_consent_persists_and_stale_baselines_are_cleared() {
        let (storage, root) = make_temp_storage("gt_instrument_sync");
        let manager = DeviceSyncManager::new();
        assert!(!manager.status(&storage).sync_instrument_preferences);
        manager
            .set_sync_instrument_preferences(&storage, true)
            .expect("enable");
        assert!(
            DeviceSyncManager::new()
                .status(&storage)
                .sync_instrument_preferences
        );
        let enabled = super::update_sync_config(&storage, |cfg| {
            cfg.instrument_sync_base = Some(json!({"id":"old"}));
        })
        .expect("seed baseline");
        manager
            .set_sync_instrument_preferences(&storage, true)
            .expect("unchanged");
        assert_eq!(
            read_sync_config(&storage).instrument_sync_base,
            enabled.instrument_sync_base
        );
        manager.unpair_desktop(&storage, None).expect("unpair");
        assert!(read_sync_config(&storage).instrument_sync_base.is_none());
        manager
            .set_sync_instrument_preferences(&storage, false)
            .expect("disable");
        assert!(!manager.status(&storage).sync_instrument_preferences);
        manager
            .set_sync_instrument_preferences(&storage, true)
            .expect("re-enable");
        assert_ne!(
            read_sync_config(&storage).instrument_sync_id,
            enabled.instrument_sync_id
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn persists_paired_clients_and_preferred_port_across_restart() {
        let (storage, root) = make_temp_storage("gt_sync_persist_restart");

        // 1. Legacy sync-config.json without `preferredServerPort` must still deserialize cleanly.
        let legacy_json = json!({
            "pairedHost": null,
            "pairedDeviceName": null,
            "pairedToken": null,
            "authorizedClientTokens": ["tok-legacy"],
            "pairedClients": ["Old iPhone"],
            "lastSyncIso": "2026-12-10T10:00:00Z"
        });
        fs::write(
            storage.data_dir().join(SYNC_CONFIG_FILE),
            serde_json::to_string(&legacy_json).expect("serialize legacy"),
        )
        .expect("write legacy");

        let loaded_legacy: PersistedSyncConfig = read_sync_config(&storage);
        assert_eq!(loaded_legacy.authorized_client_tokens, vec!["tok-legacy"]);
        assert_eq!(loaded_legacy.paired_clients, vec!["Old iPhone"]);
        assert_eq!(loaded_legacy.preferred_server_port, None);

        // 2. Persisting a live server snapshot immediately writes tokens, clients, timestamp & port.
        persist_lan_server_snapshot(
            &storage,
            &["tok-1".to_string(), "tok-2".to_string()],
            &["iPhone".to_string()],
            Some("2026-12-11T14:20:00Z"),
            Some(47_832),
        )
        .expect("persist snapshot");

        let after_restart = DeviceSyncManager::new();
        let status = after_restart.status(&storage);
        assert_eq!(status.paired_clients, vec!["iPhone"]);
        assert_eq!(
            status.last_sync_iso.as_deref(),
            Some("2026-12-11T14:20:00Z")
        );
        let persisted = read_sync_config(&storage);
        assert_eq!(persisted.preferred_server_port, Some(47_832));
        assert_eq!(persisted.authorized_client_tokens, vec!["tok-1", "tok-2"]);

        // 3. Forgetting paired clients clears all host tokens, client names & port on disk.
        let cleared = after_restart
            .clear_paired_clients_inner(&storage)
            .expect("forget paired clients");
        assert_eq!(cleared.paired_clients, Vec::<String>::new());
        assert!(!cleared.server_running);
        let cleared_cfg = read_sync_config(&storage);
        assert_eq!(cleared_cfg.authorized_client_tokens, Vec::<String>::new());
        assert_eq!(cleared_cfg.paired_clients, Vec::<String>::new());
        assert_eq!(cleared_cfg.preferred_server_port, None);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn validates_pairing_uri_and_plain_inputs() {
        let (h, p) = parse_host_and_pin("gt-pair://192.168.1.42:54321?pin=482917", "");
        assert_eq!(h, "192.168.1.42:54321");
        assert_eq!(p, "482917");

        let (h2, p2) = parse_host_and_pin("http://10.0.0.5:9000/", "482 917");
        assert_eq!(h2, "10.0.0.5:9000");
        assert_eq!(p2, "482917");
    }

    #[test]
    fn resolves_snake_case_and_camel_case_song_titles() {
        assert_eq!(
            resolve_song_title(&json!({
                "song_title": "The Trooper",
                "original_filename": "trooper.mp4"
            })),
            "The Trooper"
        );
        assert_eq!(
            resolve_song_title(&json!({
                "song_title": "   ",
                "original_filename": "Holy Diver.mp3"
            })),
            "Holy Diver.mp3"
        );
        assert_eq!(
            resolve_song_title(&json!({
                "title": "Run To The Hills"
            })),
            "Run To The Hills"
        );
        assert_eq!(resolve_song_title(&json!({})), "Song");
    }

    #[test]
    fn extracts_tracks_engine_stem_download_list() {
        let job = json!({
            "stems": [
                { "id": "lead_guitar", "filename": "lead_guitar.wav", "format": "wav" },
                { "id": "rhythm_guitar", "filename": "rhythm_guitar.wav", "format": "wav" },
                { "id": "bad", "filename": "../escape.wav" }
            ]
        });
        let stems = extract_stem_download_list(&job);
        assert_eq!(
            stems,
            vec![
                ("lead_guitar".to_string(), "lead_guitar.wav".to_string()),
                ("rhythm_guitar".to_string(), "rhythm_guitar.wav".to_string()),
                ("bad".to_string(), "bad.mp3".to_string()),
            ]
        );
    }

    #[test]
    fn enforces_safe_segments_and_crypto_random_credentials() {
        assert!(is_safe_segment("job-123_abc.mp3"));
        assert!(!is_safe_segment("../secret.json"));
        assert!(!is_safe_segment("a/b"));
        assert!(!is_safe_segment(""));

        let pin = generate_six_digit_pin().expect("pin");
        assert_eq!(pin.len(), 6);
        assert!(pin.chars().all(|c| c.is_ascii_digit()));

        let tok = generate_hex_token().expect("token");
        assert_eq!(tok.len(), 64);
        assert!(ct_eq(tok.as_bytes(), tok.as_bytes()));
        assert!(!ct_eq(b"123456", b"123457"));
    }

    #[test]
    fn writes_sync_config_to_machine_local_dir_with_owner_only_mode() {
        let (storage, root) = make_temp_storage("gt_sync_local_dir");
        persist_lan_server_snapshot(
            &storage,
            &["tok-secret".to_string()],
            &["iPhone".to_string()],
            Some("2026-12-26T00:00:00Z"),
            Some(47_832),
        )
        .expect("persist snapshot");

        let local_path = storage.sync_config_dir().join(SYNC_CONFIG_FILE);
        assert!(local_path.is_file());
        assert!(!storage.data_dir().join(SYNC_CONFIG_FILE).exists());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&local_path)
                .expect("metadata")
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600, "expected 0o600, got {mode:#o}");
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn migrates_legacy_sync_config_from_data_dir_and_removes_source() {
        let (storage, root) = make_temp_storage("gt_sync_migrate_legacy");
        let legacy_path = storage.data_dir().join(SYNC_CONFIG_FILE);
        let local_path = storage.sync_config_dir().join(SYNC_CONFIG_FILE);

        let legacy_json = json!({
            "pairedHost": "192.168.1.10:47832",
            "pairedDeviceName": "Studio Mac",
            "pairedToken": "bearer-client-tok",
            "authorizedClientTokens": ["host-tok-1"],
            "pairedClients": ["iPhone 16"],
            "preferredServerPort": 47_832,
            "lastSyncIso": "2026-12-20T12:00:00Z",
            "autoSyncRecordings": true
        });
        fs::write(
            &legacy_path,
            serde_json::to_string(&legacy_json).expect("serialize"),
        )
        .expect("write legacy");

        let loaded = read_sync_config(&storage);
        assert_eq!(loaded.paired_host.as_deref(), Some("192.168.1.10:47832"));
        assert_eq!(loaded.paired_device_name.as_deref(), Some("Studio Mac"));
        assert_eq!(loaded.paired_token.as_deref(), Some("bearer-client-tok"));
        assert_eq!(loaded.authorized_client_tokens, vec!["host-tok-1"]);
        assert_eq!(loaded.paired_clients, vec!["iPhone 16"]);
        assert_eq!(loaded.preferred_server_port, Some(47_832));
        assert_eq!(
            loaded.last_sync_iso.as_deref(),
            Some("2026-12-20T12:00:00Z")
        );
        assert!(loaded.auto_sync_recordings);

        assert!(local_path.is_file());
        assert!(!legacy_path.exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&local_path)
                .expect("metadata")
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600, "expected 0o600, got {mode:#o}");
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn preserves_sync_config_when_sync_config_dir_equals_data_dir() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let shared =
            std::env::temp_dir().join(format!("gt_sync_same_dir_{}_{nanos}", std::process::id()));
        fs::create_dir_all(&shared).expect("mkdir shared");
        let storage =
            Arc::new(DesktopStorage::new(shared.clone(), shared.clone(), true).expect("storage"));

        let path = shared.join(SYNC_CONFIG_FILE);
        fs::write(
            &path,
            r#"{"pairedToken":"keep-me","pairedClients":["iPad"]}"#,
        )
        .expect("write shared config");

        let loaded = read_sync_config(&storage);
        assert_eq!(loaded.paired_token.as_deref(), Some("keep-me"));
        assert_eq!(loaded.paired_clients, vec!["iPad"]);
        assert!(path.is_file(), "must not delete file when target == legacy");

        let _ = fs::remove_dir_all(&shared);
    }

    #[test]
    fn prefers_machine_local_sync_config_over_stale_legacy_file() {
        let (storage, root) = make_temp_storage("gt_sync_precedence");
        let local_path = storage.sync_config_dir().join(SYNC_CONFIG_FILE);
        let legacy_path = storage.data_dir().join(SYNC_CONFIG_FILE);

        fs::write(&local_path, r#"{"pairedToken":"fresh-local"}"#).expect("write local");
        fs::write(&legacy_path, r#"{"pairedToken":"stale-legacy"}"#).expect("write legacy");

        let loaded = read_sync_config(&storage);
        assert_eq!(loaded.paired_token.as_deref(), Some("fresh-local"));
        assert!(local_path.is_file());
        assert!(
            !legacy_path.exists(),
            "stale legacy sync-config.json should be removed when local config is valid"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&local_path)
                .expect("metadata")
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600, "expected 0o600, got {mode:#o}");
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn leaves_corrupt_legacy_sync_config_untouched() {
        let (storage, root) = make_temp_storage("gt_sync_corrupt_legacy");
        let legacy_path = storage.data_dir().join(SYNC_CONFIG_FILE);
        let corrupt = r#"{"pairedToken":"broken"#;
        fs::write(&legacy_path, corrupt).expect("write corrupt");

        let loaded = read_sync_config(&storage);
        assert!(loaded.paired_token.is_none());
        assert_eq!(
            fs::read_to_string(&legacy_path).expect("read corrupt"),
            corrupt
        );
        assert!(!storage.sync_config_dir().join(SYNC_CONFIG_FILE).exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn excludes_sync_config_from_portable_data_dir_migration() {
        let (storage, root) = make_temp_storage("gt_sync_portable_exclusion");
        let new_dir = root.join("portable_copy");

        persist_lan_server_snapshot(
            &storage,
            &["tok-keep".to_string()],
            &["iPhone".to_string()],
            Some("2026-12-26T01:00:00Z"),
            Some(47_832),
        )
        .expect("persist snapshot");

        storage
            .set_custom_data_dir(Some(new_dir.to_string_lossy().to_string()), true)
            .expect("migrate data_dir");

        assert!(!new_dir.join(SYNC_CONFIG_FILE).exists());
        let loaded = read_sync_config(&storage);
        assert_eq!(loaded.authorized_client_tokens, vec!["tok-keep"]);
        assert_eq!(loaded.paired_clients, vec!["iPhone"]);
        let _ = fs::remove_dir_all(&root);
    }

    fn spawn_mock_p2p_peer(
        peer_storage_dir: std::path::PathBuf,
    ) -> (u16, std::thread::JoinHandle<()>) {
        use std::net::TcpListener;
        use std::thread;

        use super::http::{read_http_request, write_bytes_response_cors, write_json_response};

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock peer");
        let port = listener.local_addr().expect("addr").port();
        let handle = thread::spawn(move || {
            for step in 0..5 {
                let (mut stream, _) = listener.accept().expect("accept");
                let req = read_http_request(&mut stream).expect("read req");
                match (step, req.method.as_str(), req.path.as_str()) {
                    (0, "POST", "/sync/pair") => {
                        let body: serde_json::Value =
                            serde_json::from_slice(&req.body).expect("pair json");
                        let echoed_id = body["deviceId"].as_str().unwrap_or("").to_string();
                        write_json_response(
                            &mut stream,
                            200,
                            "OK",
                            &json!({ "token": "tok-self", "deviceId": echoed_id, "deviceName": "Self Mac" }),
                        );
                    }
                    (1, "POST", "/sync/pair") => write_json_response(
                        &mut stream,
                        200,
                        "OK",
                        &json!({ "token": "tok-peer-a", "deviceId": "peer-a-id", "deviceName": "Studio Laptop" }),
                    ),
                    (2, "GET", "/sync/rigs") => write_json_response(
                        &mut stream,
                        200,
                        "OK",
                        &json!({
                            "rigs": [],
                            "assets": [{
                                "id": "remote-ir-1",
                                "kind": "ir",
                                "name": "Greenback 4x12",
                                "filename": "ir_remote-ir-1.wav",
                                "byteLength": 12
                            }]
                        }),
                    ),
                    (3, "GET", "/sync/rig-assets/ir/remote-ir-1") => write_bytes_response_cors(
                        &mut stream,
                        200,
                        "OK",
                        "audio/wav",
                        b"RIFF_IR_DATA",
                        None,
                    ),
                    (4, "POST", "/sync/rig-assets") => {
                        let body: serde_json::Value =
                            serde_json::from_slice(&req.body).expect("upload json");
                        assert_eq!(body["id"], "local-nam-1");
                        assert_eq!(body["kind"], "nam");
                        fs::write(peer_storage_dir.join("uploaded.txt"), b"ok")
                            .expect("mark uploaded");
                        write_json_response(&mut stream, 200, "OK", &json!({ "saved": true }));
                    }
                    other => panic!("unexpected mock peer request: {other:?}"),
                }
            }
        });
        (port, handle)
    }

    #[test]
    fn pairs_multiple_peers_rejects_self_pairing_and_syncs_rig_assets_two_way() {
        use super::rig_assets::{read_local_rig_asset, upsert_local_rig_asset_bytes};

        let (storage, root) = make_temp_storage("gt_p2p_multi_peer");
        let manager = DeviceSyncManager::new();
        upsert_local_rig_asset_bytes(
            &storage,
            "local-nam-1",
            "nam",
            "Local Crunch",
            br#"{"version":"0.5.4","weights":[]}"#,
            None,
        )
        .expect("seed local nam");

        let peer_storage_dir = root.join("peer_received");
        fs::create_dir_all(&peer_storage_dir).expect("peer dir");
        let (port, server) = spawn_mock_p2p_peer(peer_storage_dir.clone());
        let host = format!("127.0.0.1:{port}");

        let self_err = manager
            .pair_with_desktop(&storage, &host, "123456")
            .unwrap_err();
        assert!(self_err.contains("itself"), "unexpected error: {self_err}");

        let status = manager
            .pair_with_desktop(&storage, &host, "123456")
            .expect("pair peer A");
        assert!(status.is_paired);
        assert_eq!(status.paired_peers.len(), 1);
        assert_eq!(status.paired_peers[0].id, "peer-a-id");
        assert_eq!(status.paired_peers[0].device_name, "Studio Laptop");

        let merged_practice = json!({
            "savedRigs": [{
                "id": "rig-1",
                "board": { "nam": { "activeProfileId": "local-nam-1", "activeIrId": "remote-ir-1" } }
            }]
        });
        let (downloaded, uploaded) =
            super::sync_rig_assets_two_way(&host, "tok-peer-a", &storage, &merged_practice)
                .expect("two-way rig assets");
        assert_eq!(downloaded, 1);
        assert_eq!(uploaded, 1);
        assert!(
            read_local_rig_asset(&storage, "remote-ir-1", "ir")
                .expect("read downloaded ir")
                .is_some()
        );
        assert!(peer_storage_dir.join("uploaded.txt").is_file());

        server.join().expect("server thread");

        let after_unpair = manager
            .unpair_desktop(&storage, Some("peer-a-id"))
            .expect("unpair peer A");
        assert!(!after_unpair.is_paired);
        assert_eq!(after_unpair.paired_peers, Vec::new());

        let _ = fs::remove_dir_all(&root);
    }
}
