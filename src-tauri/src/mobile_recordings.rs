//! Mobile Recording Studio store, session manager, export, and Wi-Fi sync coordinator.
//!
//! Layout on both Mobile (capture source) and Desktop (synced receiver):
//! `<data_dir>/recordings/`
//! ├── `recordings.json`     — atomic index of all saved `RecordingTake` metadata
//! └── `<take-id>/`
//!     ├── `meta.json`       — per-take self-contained metadata (also synced to computer)
//!     ├── `wet.wav`         — lossless 24-bit stereo processed NAM rig recording
//!     ├── `dry_di.wav`      — optional 24-bit mono raw DI recording (re-amp ready)
//!     └── `mix.wav`         — optional 24-bit stereo Song + Rig mixdown bounce

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use rig_core::rig::engine::LiveRigEngine;
use rig_core::rig::recorder::RigRecordingStatus;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::mobile_recordings_dsp::{
    BounceStemInput, SongMixBounceParams, bounce_song_mix, trim_wav_to_path,
};
use crate::storage::DesktopStorage;
#[cfg(not(any(target_os = "ios", target_os = "android")))]
use crate::storage::reveal_path_in_os;
use crate::sync::http::{http_json_request, http_upload_file_with_progress, is_safe_segment};
use crate::sync::read_paired_credentials;

const RECORDINGS_INDEX_FILE: &str = "recordings.json";
const MAX_TITLE_LEN: usize = 120;
const MAX_MARKERS: usize = 128;

static RECORDING_SEQ: AtomicU64 = AtomicU64::new(0);
static RECORDINGS_INDEX_LOCK: Mutex<()> = Mutex::new(());

/// Where a recording was captured from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecordingSource {
    SongTake,
    RigJam,
}

/// Which audio tracks were captured for a take.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[expect(
    clippy::enum_variant_names,
    reason = "Wire-format snake_case names rig_mix/rig_only/rig_di match IPC and persisted meta.json"
)]
pub enum CaptureMode {
    RigMix,
    RigOnly,
    RigDi,
}

/// A timestamped riff/section marker dropped during live recording or review.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RiffMarker {
    pub id: String,
    pub time_sec: f64,
    pub label: String,
}

/// Stem mix snapshot passed from Mobile Song Studio for offline `Rig + Mix` bouncing.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StemMixEntry {
    pub stem_id: String,
    pub filename: String,
    pub effective_gain: f32,
}

/// Persisted metadata for one mobile recording take (shared between phone and desktop).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "Flat JSON schema for persisted recording metadata shared with TypeScript IPC"
)]
pub struct RecordingTake {
    pub id: String,
    pub title: String,
    pub source: RecordingSource,
    pub capture_mode: CaptureMode,
    pub created_at_iso: String,
    pub duration_sec: f64,
    pub sample_rate: u32,
    pub song_id: Option<String>,
    pub song_title: Option<String>,
    pub song_artist: Option<String>,
    pub song_start_sec: Option<f64>,
    pub playback_rate: Option<f64>,
    pub rig_name: Option<String>,
    pub bpm: Option<f64>,
    pub starred: bool,
    pub has_wet: bool,
    pub has_dry_di: bool,
    pub has_mix: bool,
    pub wet_peaks: Vec<f32>,
    pub mix_peaks: Vec<f32>,
    pub markers: Vec<RiffMarker>,
    pub total_bytes: u64,
    pub dropped_frames: u64,
    pub clipped: bool,
    pub synced_to_desktop: bool,
    pub synced_at_iso: Option<String>,
    pub source_device_name: Option<String>,
}

/// Input payload when starting a live mobile recording.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRecordingInput {
    pub source: RecordingSource,
    pub capture_mode: CaptureMode,
    pub title: Option<String>,
    pub song_id: Option<String>,
    pub song_title: Option<String>,
    pub song_artist: Option<String>,
    pub song_start_sec: Option<f64>,
    pub playback_rate: Option<f64>,
    pub rig_name: Option<String>,
    pub bpm: Option<f64>,
    pub guitar_gain_db: Option<f32>,
    pub backing_gain_db: Option<f32>,
    #[serde(default)]
    pub stem_mix: Vec<StemMixEntry>,
}

/// Input payload when stopping a live recording.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StopRecordingInput {
    #[serde(default)]
    pub markers: Vec<RiffMarker>,
}

/// Input payload for updating take metadata (title, star, markers).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateRecordingInput {
    pub id: String,
    pub title: Option<String>,
    pub starred: Option<bool>,
    pub markers: Option<Vec<RiffMarker>>,
}

/// Input payload for trimming a take destructively on disk.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimRecordingInput {
    pub id: String,
    pub start_sec: f64,
    pub end_sec: f64,
}

/// Progress event emitted while uploading a take to the paired computer over LAN.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSyncProgressEvent {
    pub recording_id: String,
    pub file_name: String,
    pub bytes_sent: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

/// Export result returning the saved path and display filename.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRecordingResult {
    pub saved_path: String,
    pub file_name: String,
}

struct ActiveSession {
    id: String,
    input: StartRecordingInput,
    take_dir: PathBuf,
    wet_path: PathBuf,
    dry_path: Option<PathBuf>,
}

/// Thread-safe coordinator for active recording state and atomic recordings index updates.
pub struct MobileRecordingsManager {
    active: Mutex<Option<ActiveSession>>,
}

impl Default for MobileRecordingsManager {
    fn default() -> Self {
        Self::new()
    }
}

#[expect(
    clippy::unused_self,
    reason = "Methods belong to MobileRecordingsManager IPC facade for uniform state calls"
)]
impl MobileRecordingsManager {
    pub const fn new() -> Self {
        Self {
            active: Mutex::new(None),
        }
    }

    pub fn start(
        &self,
        storage: &DesktopStorage,
        engine: &LiveRigEngine,
        input: StartRecordingInput,
    ) -> Result<String, String> {
        let mut active_guard = self
            .active
            .lock()
            .map_err(|_| "Recording session lock poisoned".to_string())?;
        if active_guard.is_some() {
            return Err("A recording is already active.".to_string());
        }

        let id = generate_take_id();
        let take_dir = storage.recordings_dir().join(&id);
        fs::create_dir_all(&take_dir)
            .map_err(|e| format!("Failed creating recording directory: {e}"))?;

        let wet_path = take_dir.join("wet.wav");
        let want_dry = input.capture_mode == CaptureMode::RigDi;
        let dry_path = want_dry.then(|| take_dir.join("dry_di.wav"));

        if let Err(err) = engine.start_recording(wet_path.clone(), dry_path.clone()) {
            let _ = fs::remove_dir_all(&take_dir);
            return Err(err);
        }

        *active_guard = Some(ActiveSession {
            id: id.clone(),
            input,
            take_dir,
            wet_path,
            dry_path,
        });
        Ok(id)
    }

    pub fn stop(
        &self,
        storage: &DesktopStorage,
        engine: &LiveRigEngine,
        stop_input: StopRecordingInput,
    ) -> Result<RecordingTake, String> {
        let session = {
            let mut active_guard = self
                .active
                .lock()
                .map_err(|_| "Recording session lock poisoned".to_string())?;
            active_guard
                .take()
                .ok_or_else(|| "No active recording session.".to_string())?
        };

        let result = match engine.stop_recording() {
            Ok(res) => res,
            Err(err) => {
                let _ = fs::remove_dir_all(&session.take_dir);
                return Err(err);
            }
        };

        let (has_mix, mix_peaks) = maybe_bounce_song_mix(storage, &session);
        let existing_count = self.list(storage).len();
        let title = build_take_title(&session.input, existing_count + 1);
        let markers = sanitize_markers(stop_input.markers, result.duration_sec);
        let total_bytes = compute_take_bytes(&session.take_dir);

        let take = RecordingTake {
            id: session.id.clone(),
            title,
            source: session.input.source,
            capture_mode: session.input.capture_mode,
            created_at_iso: current_iso_timestamp(),
            duration_sec: result.duration_sec,
            sample_rate: result.sample_rate,
            song_id: session.input.song_id,
            song_title: session.input.song_title,
            song_artist: session.input.song_artist,
            song_start_sec: session.input.song_start_sec,
            playback_rate: session.input.playback_rate,
            rig_name: session.input.rig_name,
            bpm: session.input.bpm,
            starred: false,
            has_wet: session.wet_path.is_file(),
            has_dry_di: session.dry_path.as_ref().is_some_and(|p| p.is_file()),
            has_mix,
            wet_peaks: result.wet_peaks,
            mix_peaks,
            markers,
            total_bytes,
            dropped_frames: result.dropped_frames,
            clipped: result.clipped,
            synced_to_desktop: false,
            synced_at_iso: None,
            source_device_name: Some(crate::sync::default_device_name()),
        };

        self.save_take(storage, &take)?;
        Ok(take)
    }

    pub fn discard(&self, engine: &LiveRigEngine) {
        engine.discard_recording();
        let session = self.active.lock().ok().and_then(|mut g| g.take());
        if let Some(s) = session {
            let _ = fs::remove_dir_all(&s.take_dir);
        }
    }

    pub fn list(&self, storage: &DesktopStorage) -> Vec<RecordingTake> {
        let _guard = RECORDINGS_INDEX_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        load_index_unlocked(storage)
    }

    pub fn save_take(&self, storage: &DesktopStorage, take: &RecordingTake) -> Result<(), String> {
        if !is_safe_segment(&take.id) {
            return Err("Invalid recording identifier.".to_string());
        }
        let _guard = RECORDINGS_INDEX_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        write_take_meta_file(storage, take)?;
        let mut list = load_index_unlocked(storage);
        if let Some(slot) = list.iter_mut().find(|item| item.id == take.id) {
            *slot = take.clone();
        } else {
            list.insert(0, take.clone());
        }
        save_index_unlocked(storage, &list)
    }

    pub fn update(
        &self,
        storage: &DesktopStorage,
        patch: UpdateRecordingInput,
    ) -> Result<RecordingTake, String> {
        if !is_safe_segment(&patch.id) {
            return Err("Invalid recording identifier.".to_string());
        }
        let _guard = RECORDINGS_INDEX_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut list = load_index_unlocked(storage);
        let Some(take) = list.iter_mut().find(|item| item.id == patch.id) else {
            return Err("Recording not found.".to_string());
        };
        if let Some(title) = patch.title {
            let clean: String = title.trim().chars().take(MAX_TITLE_LEN).collect();
            if !clean.is_empty() {
                take.title = clean;
            }
        }
        if let Some(starred) = patch.starred {
            take.starred = starred;
        }
        if let Some(markers) = patch.markers {
            take.markers = sanitize_markers(markers, take.duration_sec);
        }
        let updated = take.clone();
        write_take_meta_file(storage, &updated)?;
        save_index_unlocked(storage, &list)?;
        Ok(updated)
    }

    pub fn trim(
        &self,
        storage: &DesktopStorage,
        input: TrimRecordingInput,
    ) -> Result<RecordingTake, String> {
        if !is_safe_segment(&input.id) {
            return Err("Invalid recording identifier.".to_string());
        }
        if !input.start_sec.is_finite() || !input.end_sec.is_finite() {
            return Err("Trim range must be finite.".to_string());
        }

        let _guard = RECORDINGS_INDEX_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut list = load_index_unlocked(storage);
        if !list.iter().any(|item| item.id == input.id) {
            return Err("Recording not found.".to_string());
        }

        let take_dir = storage.recordings_dir().join(&input.id);
        let wet_path = take_dir.join("wet.wav");
        if !wet_path.is_file() {
            return Err("Recording audio file not found.".to_string());
        }

        let mut staged: Vec<(crate::temp_file::TempFileGuard, PathBuf)> = Vec::new();
        let stage_path = |target: &Path| -> PathBuf {
            let mut os = target.as_os_str().to_os_string();
            os.push(".trim.part");
            PathBuf::from(os)
        };

        let wet_staged = stage_path(&wet_path);
        let wet_guard = crate::temp_file::TempFileGuard::new(wet_staged.clone());
        let (new_duration, wet_peaks) =
            trim_wav_to_path(&wet_path, &wet_staged, input.start_sec, input.end_sec)?;
        staged.push((wet_guard, wet_path));

        let dry_path = take_dir.join("dry_di.wav");
        if dry_path.is_file() {
            let dry_staged = stage_path(&dry_path);
            let dry_guard = crate::temp_file::TempFileGuard::new(dry_staged.clone());
            let _ = trim_wav_to_path(&dry_path, &dry_staged, input.start_sec, input.end_sec)?;
            staged.push((dry_guard, dry_path));
        }

        let mix_path = take_dir.join("mix.wav");
        let mix_peaks = if mix_path.is_file() {
            let mix_staged = stage_path(&mix_path);
            let mix_guard = crate::temp_file::TempFileGuard::new(mix_staged.clone());
            let (_, peaks) =
                trim_wav_to_path(&mix_path, &mix_staged, input.start_sec, input.end_sec)?;
            staged.push((mix_guard, mix_path));
            peaks
        } else {
            Vec::new()
        };

        // All stems trimmed successfully; atomically promote every staged `.trim.part` into place.
        for (tmp_guard, final_path) in staged {
            fs::rename(tmp_guard.path(), &final_path).map_err(|e| {
                format!(
                    "Failed committing trimmed audio {}: {e}",
                    final_path.display()
                )
            })?;
            tmp_guard.defuse();
        }

        let Some(take) = list.iter_mut().find(|item| item.id == input.id) else {
            return Err("Recording not found.".to_string());
        };
        take.duration_sec = new_duration;
        take.wet_peaks = wet_peaks;
        if !mix_peaks.is_empty() {
            take.mix_peaks = mix_peaks;
        }
        take.markers = shift_markers_after_trim(&take.markers, input.start_sec, new_duration);
        take.total_bytes = compute_take_bytes(&take_dir);
        take.synced_to_desktop = false;
        let updated = take.clone();
        write_take_meta_file(storage, &updated)?;
        save_index_unlocked(storage, &list)?;
        Ok(updated)
    }

    pub fn delete(&self, storage: &DesktopStorage, id: &str) -> Result<(), String> {
        if !is_safe_segment(id) {
            return Err("Invalid recording identifier.".to_string());
        }
        let _guard = RECORDINGS_INDEX_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut list = load_index_unlocked(storage);
        list.retain(|item| item.id != id);
        save_index_unlocked(storage, &list)?;
        let take_dir = storage.recordings_dir().join(id);
        if take_dir.exists() {
            let _ = fs::remove_dir_all(&take_dir);
        }
        Ok(())
    }

    pub fn mark_synced(&self, storage: &DesktopStorage, id: &str) -> Result<RecordingTake, String> {
        let _guard = RECORDINGS_INDEX_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut list = load_index_unlocked(storage);
        let Some(take) = list.iter_mut().find(|item| item.id == id) else {
            return Err("Recording not found.".to_string());
        };
        take.synced_to_desktop = true;
        take.synced_at_iso = Some(current_iso_timestamp());
        let updated = take.clone();
        write_take_meta_file(storage, &updated)?;
        save_index_unlocked(storage, &list)?;
        Ok(updated)
    }
}

/// Validates allowed WAV stem filenames for loopback audio streaming and LAN binary `PUT` uploads.
pub fn is_allowed_recording_audio_filename(name: &str) -> bool {
    matches!(name, "wet.wav" | "dry_di.wav" | "mix.wav")
}

/// Persists an incoming synced take metadata payload on the Desktop LAN sync server.
pub fn upsert_incoming_desktop_recording(
    storage: &DesktopStorage,
    mut take: RecordingTake,
) -> Result<RecordingTake, String> {
    if !is_safe_segment(&take.id) {
        return Err("Invalid recording identifier.".to_string());
    }
    let _guard = RECORDINGS_INDEX_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let take_dir = storage.recordings_dir().join(&take.id);
    take.has_wet = take_dir.join("wet.wav").is_file();
    take.has_dry_di = take_dir.join("dry_di.wav").is_file();
    take.has_mix = take_dir.join("mix.wav").is_file();
    take.total_bytes = compute_take_bytes(&take_dir);
    take.synced_to_desktop = true;
    take.synced_at_iso = Some(current_iso_timestamp());

    write_take_meta_file(storage, &take)?;
    let mut list = load_index_unlocked(storage);
    if let Some(slot) = list.iter_mut().find(|item| item.id == take.id) {
        *slot = take.clone();
    } else {
        list.insert(0, take.clone());
    }
    save_index_unlocked(storage, &list)?;
    Ok(take)
}

/// Lists all saved recordings directly from `<data_dir>/recordings/recordings.json`.
pub fn load_recordings_index(storage: &DesktopStorage) -> Vec<RecordingTake> {
    let _guard = RECORDINGS_INDEX_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    load_index_unlocked(storage)
}

/// Uploads a single take's audio files and metadata to the paired computer over LAN Wi-Fi.
pub fn sync_take_to_computer(
    app: &AppHandle,
    storage: &DesktopStorage,
    mgr: &MobileRecordingsManager,
    id: &str,
) -> Result<RecordingTake, String> {
    if !is_safe_segment(id) {
        return Err("Invalid recording identifier.".to_string());
    }
    let (host, token) = read_paired_credentials(storage)?;
    let take = mgr
        .list(storage)
        .into_iter()
        .find(|item| item.id == id)
        .ok_or_else(|| "Recording not found.".to_string())?;
    let take_dir = storage.recordings_dir().join(id);

    let files: Vec<(&str, PathBuf)> = ["wet.wav", "dry_di.wav", "mix.wav"]
        .into_iter()
        .filter_map(|name| {
            let path = take_dir.join(name);
            path.is_file().then_some((name, path))
        })
        .collect();
    if files.is_empty() {
        return Err("No audio files exist for this recording.".to_string());
    }

    let grand_total: u64 = files
        .iter()
        .map(|(_, p)| fs::metadata(p).map_or(0, |m| m.len()))
        .sum::<u64>()
        .max(1);
    let mut completed_before = 0u64;

    for (name, path) in &files {
        let upload_path = format!("/sync/recordings/{id}/file/{name}");
        let mut last_pct = 255u8;
        let (code, resp) = http_upload_file_with_progress(
            &host,
            &upload_path,
            &token,
            path,
            |sent, _file_total| {
                let aggregate = completed_before.saturating_add(sent);
                let pct = ((aggregate.saturating_mul(100)) / grand_total).min(99) as u8;
                if pct != last_pct {
                    last_pct = pct;
                    let _ = app.emit(
                        "sync:recording-progress",
                        &RecordingSyncProgressEvent {
                            recording_id: id.to_string(),
                            file_name: (*name).to_string(),
                            bytes_sent: aggregate,
                            total_bytes: grand_total,
                            percent: pct,
                        },
                    );
                }
            },
        )?;
        if code != 200 {
            let detail = resp
                .get("detail")
                .and_then(Value::as_str)
                .unwrap_or("Failed uploading recording audio to computer");
            return Err(detail.to_string());
        }
        completed_before =
            completed_before.saturating_add(fs::metadata(path).map_or(0, |m| m.len()));
    }

    let meta_val = serde_json::to_value(&take)
        .map_err(|e| format!("Failed serializing recording metadata: {e}"))?;
    let (code, resp) = http_json_request(
        &host,
        "POST",
        &format!("/sync/recordings/{id}/meta"),
        Some(&token),
        Some(&meta_val),
    )?;
    if code != 200 {
        let detail = resp
            .get("detail")
            .and_then(Value::as_str)
            .unwrap_or("Failed finalizing recording metadata on computer");
        return Err(detail.to_string());
    }

    let _ = app.emit(
        "sync:recording-progress",
        &RecordingSyncProgressEvent {
            recording_id: id.to_string(),
            file_name: "meta.json".to_string(),
            bytes_sent: grand_total,
            total_bytes: grand_total,
            percent: 100,
        },
    );
    mgr.mark_synced(storage, id)
}

fn maybe_bounce_song_mix(storage: &DesktopStorage, session: &ActiveSession) -> (bool, Vec<f32>) {
    if session.input.capture_mode != CaptureMode::RigMix {
        return (false, Vec::new());
    }
    let Some(song_id) = session.input.song_id.as_deref() else {
        return (false, Vec::new());
    };
    if !is_safe_segment(song_id) {
        return (false, Vec::new());
    }
    let stems_dir = storage.synced_tracks_dir().join(song_id).join("stems");
    let stems: Vec<BounceStemInput> = session
        .input
        .stem_mix
        .iter()
        .filter(|entry| is_safe_segment(&entry.filename) && entry.effective_gain > 0.001)
        .map(|entry| BounceStemInput {
            path: stems_dir.join(&entry.filename),
            gain: entry.effective_gain,
        })
        .collect();
    if stems.is_empty() {
        return (false, Vec::new());
    }

    let mix_out_path = session.take_dir.join("mix.wav");
    bounce_song_mix(&SongMixBounceParams {
        wet_wav_path: session.wet_path.clone(),
        mix_out_path,
        stems,
        song_start_sec: session.input.song_start_sec.unwrap_or(0.0),
        playback_rate: session.input.playback_rate.unwrap_or(1.0),
        guitar_gain_db: session.input.guitar_gain_db.unwrap_or(0.0),
        backing_gain_db: session.input.backing_gain_db.unwrap_or(0.0),
    })
    .map_or_else(|_| (false, Vec::new()), |peaks| (true, peaks))
}

fn build_take_title(input: &StartRecordingInput, take_number: usize) -> String {
    if let Some(custom) = input.title.as_deref() {
        let trimmed: String = custom.trim().chars().take(MAX_TITLE_LEN).collect();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    match input.source {
        RecordingSource::SongTake => {
            let song = input.song_title.as_deref().unwrap_or("Song");
            format!("{song} — Take {take_number}")
        }
        RecordingSource::RigJam => {
            let rig = input.rig_name.as_deref().unwrap_or("Rig Jam");
            format!("{rig} Jam #{take_number}")
        }
    }
}

fn sanitize_markers(markers: Vec<RiffMarker>, duration_sec: f64) -> Vec<RiffMarker> {
    let mut cleaned: Vec<RiffMarker> = markers
        .into_iter()
        .take(MAX_MARKERS)
        .map(|mut m| {
            m.time_sec = if m.time_sec.is_finite() {
                m.time_sec.clamp(0.0, duration_sec.max(0.0))
            } else {
                0.0
            };
            m.label = m.label.trim().chars().take(64).collect();
            if m.label.is_empty() {
                m.label = "Riff".to_string();
            }
            m
        })
        .collect();
    cleaned.sort_by(|a, b| a.time_sec.total_cmp(&b.time_sec));
    cleaned
}

fn shift_markers_after_trim(
    markers: &[RiffMarker],
    trim_start: f64,
    new_duration: f64,
) -> Vec<RiffMarker> {
    markers
        .iter()
        .filter_map(|m| {
            let shifted = m.time_sec - trim_start;
            (shifted >= 0.0 && shifted <= new_duration).then(|| RiffMarker {
                id: m.id.clone(),
                time_sec: shifted,
                label: m.label.clone(),
            })
        })
        .collect()
}

fn generate_take_id() -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let seq = RECORDING_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("rec-{ms:x}-{seq}")
}

fn current_iso_timestamp() -> String {
    crate::sync::now_iso_utc()
}

fn compute_take_bytes(dir: &Path) -> u64 {
    ["wet.wav", "dry_di.wav", "mix.wav", "meta.json"]
        .into_iter()
        .map(|name| fs::metadata(dir.join(name)).map_or(0, |m| m.len()))
        .sum()
}

fn load_index_unlocked(storage: &DesktopStorage) -> Vec<RecordingTake> {
    let path = storage.recordings_dir().join(RECORDINGS_INDEX_FILE);
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_index_unlocked(storage: &DesktopStorage, list: &[RecordingTake]) -> Result<(), String> {
    let dir = storage.recordings_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating recordings dir: {e}"))?;
    let json_text = serde_json::to_string_pretty(list)
        .map_err(|e| format!("Failed serializing recordings index: {e}"))?;
    atomic_write(&dir.join(RECORDINGS_INDEX_FILE), json_text.as_bytes())
}

fn write_take_meta_file(storage: &DesktopStorage, take: &RecordingTake) -> Result<(), String> {
    let take_dir = storage.recordings_dir().join(&take.id);
    fs::create_dir_all(&take_dir).map_err(|e| format!("Failed creating take dir: {e}"))?;
    let json_text = serde_json::to_string_pretty(take)
        .map_err(|e| format!("Failed serializing take metadata: {e}"))?;
    atomic_write(&take_dir.join("meta.json"), json_text.as_bytes())
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let seq = RECORDING_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("tmp.{}.{seq}", std::process::id()));
    fs::write(&tmp, bytes).map_err(|e| format!("Failed writing {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Failed committing {}: {e}", path.display())
    })
}

fn sanitize_export_stem(title: &str) -> String {
    let clean: String = title
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = clean.trim_matches('_');
    if trimmed.is_empty() {
        "guitarist_take".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

// ---------------------------------------------------------------------------
// Tauri IPC Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn mobile_rec_start(
    storage: State<'_, Arc<DesktopStorage>>,
    engine: State<'_, Arc<LiveRigEngine>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
    input: StartRecordingInput,
) -> Result<String, String> {
    let storage = Arc::clone(storage.inner());
    let engine = Arc::clone(engine.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.start(&storage, &engine, input))
        .await
        .map_err(|e| format!("Failed starting recording: {e}"))?
}

#[tauri::command]
pub async fn mobile_rec_stop(
    storage: State<'_, Arc<DesktopStorage>>,
    engine: State<'_, Arc<LiveRigEngine>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
    input: Option<StopRecordingInput>,
) -> Result<RecordingTake, String> {
    let storage = Arc::clone(storage.inner());
    let engine = Arc::clone(engine.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        mgr.stop(&storage, &engine, input.unwrap_or_default())
    })
    .await
    .map_err(|e| format!("Failed stopping recording: {e}"))?
}

#[tauri::command]
pub async fn mobile_rec_discard(
    engine: State<'_, Arc<LiveRigEngine>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
) -> Result<(), String> {
    let engine = Arc::clone(engine.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.discard(&engine))
        .await
        .map_err(|e| format!("Failed discarding recording: {e}"))
}

#[tauri::command]
pub fn mobile_rec_status(engine: State<'_, Arc<LiveRigEngine>>) -> RigRecordingStatus {
    engine.recording_status()
}

#[tauri::command]
pub async fn mobile_rec_list(
    storage: State<'_, Arc<DesktopStorage>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
) -> Result<Vec<RecordingTake>, String> {
    let storage = Arc::clone(storage.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.list(&storage))
        .await
        .map_err(|e| format!("Failed listing recordings: {e}"))
}

#[tauri::command]
pub async fn mobile_rec_update(
    storage: State<'_, Arc<DesktopStorage>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
    patch: UpdateRecordingInput,
) -> Result<RecordingTake, String> {
    let storage = Arc::clone(storage.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.update(&storage, patch))
        .await
        .map_err(|e| format!("Failed updating recording: {e}"))?
}

#[tauri::command]
pub async fn mobile_rec_trim(
    storage: State<'_, Arc<DesktopStorage>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
    input: TrimRecordingInput,
) -> Result<RecordingTake, String> {
    let storage = Arc::clone(storage.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.trim(&storage, input))
        .await
        .map_err(|e| format!("Failed trimming recording: {e}"))?
}

#[tauri::command]
pub async fn mobile_rec_delete(
    storage: State<'_, Arc<DesktopStorage>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
    id: String,
) -> Result<(), String> {
    let storage = Arc::clone(storage.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.delete(&storage, &id))
        .await
        .map_err(|e| format!("Failed deleting recording: {e}"))?
}

fn prepare_wav_copy(
    storage: &DesktopStorage,
    mgr: &MobileRecordingsManager,
    dest_dir: &Path,
    id: &str,
    track: &str,
) -> Result<(PathBuf, String), String> {
    if !is_safe_segment(id) {
        return Err("Invalid recording identifier.".to_string());
    }
    let src_name = match track {
        "mix" => "mix.wav",
        "dry_di" => "dry_di.wav",
        _ => "wet.wav",
    };
    let take = mgr
        .list(storage)
        .into_iter()
        .find(|item| item.id == id)
        .ok_or_else(|| "Recording not found.".to_string())?;
    let src_path = storage.recordings_dir().join(id).join(src_name);
    if !src_path.is_file() {
        return Err(format!(
            "Track '{track}' is not available for this recording."
        ));
    }
    fs::create_dir_all(dest_dir).map_err(|e| format!("Failed creating export folder: {e}"))?;
    let stem = sanitize_export_stem(&take.title);
    let suffix = match track {
        "mix" => "Mix",
        "dry_di" => "DI",
        _ => "Guitar",
    };
    let file_name = format!("{stem}_{suffix}.wav");
    let dest = dest_dir.join(&file_name);
    fs::copy(&src_path, &dest).map_err(|e| format!("Failed exporting WAV: {e}"))?;
    Ok((dest, file_name))
}

fn resolve_export_documents_dir(app: &AppHandle, storage: &DesktopStorage) -> PathBuf {
    if let Some(ios_docs) = crate::ios_share::ios_documents_dir() {
        return ios_docs.join("Recordings");
    }
    app.path()
        .document_dir()
        .unwrap_or_else(|_| storage.recordings_dir())
        .join("Recordings")
}

#[tauri::command]
pub async fn mobile_rec_export(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
    id: String,
    track: String,
) -> Result<ExportRecordingResult, String> {
    let storage = Arc::clone(storage.inner());
    let mgr = Arc::clone(mgr.inner());
    let docs_dir = resolve_export_documents_dir(&app, &storage);

    let (dest, file_name) = tauri::async_runtime::spawn_blocking(move || {
        let (dest, file_name) = prepare_wav_copy(&storage, &mgr, &docs_dir, &id, &track)?;
        crate::ios_share::present_export_picker(&dest)?;
        Ok::<_, String>((dest, file_name))
    })
    .await
    .map_err(|e| format!("Recording export failed: {e}"))??;

    Ok(ExportRecordingResult {
        saved_path: dest.to_string_lossy().to_string(),
        file_name,
    })
}

fn resolve_share_staging_dir(app: &AppHandle, storage: &DesktopStorage) -> PathBuf {
    app.path()
        .app_cache_dir()
        .or_else(|_| app.path().temp_dir())
        .unwrap_or_else(|_| resolve_export_documents_dir(app, storage))
        .join("gt-share")
}

#[tauri::command]
pub async fn mobile_rec_share(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
    id: String,
    track: String,
) -> Result<ExportRecordingResult, String> {
    let storage = Arc::clone(storage.inner());
    let mgr = Arc::clone(mgr.inner());
    let share_dir = resolve_share_staging_dir(&app, &storage);

    let (dest, file_name) = tauri::async_runtime::spawn_blocking(move || {
        let (dest, file_name) = prepare_wav_copy(&storage, &mgr, &share_dir, &id, &track)?;
        crate::ios_share::present_share_sheet(&dest)?;
        Ok::<_, String>((dest, file_name))
    })
    .await
    .map_err(|e| format!("Recording share failed: {e}"))??;

    Ok(ExportRecordingResult {
        saved_path: dest.to_string_lossy().to_string(),
        file_name,
    })
}

#[tauri::command]
pub async fn mobile_rec_sync_take(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
    id: String,
) -> Result<RecordingTake, String> {
    let storage = Arc::clone(storage.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || sync_take_to_computer(&app, &storage, &mgr, &id))
        .await
        .map_err(|e| format!("Recording sync failed: {e}"))?
}

#[tauri::command]
pub async fn mobile_rec_sync_all(
    app: AppHandle,
    storage: State<'_, Arc<DesktopStorage>>,
    mgr: State<'_, Arc<MobileRecordingsManager>>,
) -> Result<Value, String> {
    let storage = Arc::clone(storage.inner());
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let unsynced: Vec<String> = mgr
            .list(&storage)
            .into_iter()
            .filter(|t| !t.synced_to_desktop)
            .map(|t| t.id)
            .collect();
        let mut synced_count = 0usize;
        for id in &unsynced {
            sync_take_to_computer(&app, &storage, &mgr, id)?;
            synced_count += 1;
        }
        Ok(json!({ "syncedCount": synced_count }))
    })
    .await
    .map_err(|e| format!("Sync all recordings failed: {e}"))?
}

#[tauri::command]
pub async fn desktop_reveal_recording(
    storage: State<'_, Arc<DesktopStorage>>,
    id: Option<String>,
) -> Result<(), String> {
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        let _ = (storage, id);
        Err("Opening local folders is only supported on Desktop.".to_string())
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let storage = Arc::clone(storage.inner());
        tauri::async_runtime::spawn_blocking(move || {
            let target = match id {
                Some(ref seg) if is_safe_segment(seg) => storage.recordings_dir().join(seg),
                Some(_) => return Err("Invalid recording identifier.".to_string()),
                None => {
                    let dir = storage.recordings_dir();
                    let _ = fs::create_dir_all(&dir);
                    dir
                }
            };
            reveal_path_in_os(&target)
        })
        .await
        .map_err(|e| format!("Failed revealing recording folder: {e}"))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mobile_recordings_dsp::write_pcm24_wav_atomic;

    fn temp_storage(label: &str) -> (PathBuf, DesktopStorage) {
        let root =
            std::env::temp_dir().join(format!("gt-mob-rec-test-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let storage =
            DesktopStorage::new(root.join("cfg"), root.join("data"), false).expect("init storage");
        (root, storage)
    }

    #[test]
    fn crud_update_trim_and_delete_recordings_safely() {
        let (root, storage) = temp_storage("crud");
        let mgr = MobileRecordingsManager::new();
        let take_id = "rec-test-1".to_string();
        let take_dir = storage.recordings_dir().join(&take_id);
        let samples = vec![0.35_f32; 48_000 * 2]; // 1.0s stereo
        write_pcm24_wav_atomic(&take_dir.join("wet.wav"), 48_000, 2, &samples).expect("write wav");

        let take = RecordingTake {
            id: take_id.clone(),
            title: "The Trooper — Take 1".to_string(),
            source: RecordingSource::SongTake,
            capture_mode: CaptureMode::RigOnly,
            created_at_iso: "1700000000".to_string(),
            duration_sec: 1.0,
            sample_rate: 48_000,
            song_id: Some("song-1".to_string()),
            song_title: Some("The Trooper".to_string()),
            song_artist: Some("Iron Maiden".to_string()),
            song_start_sec: Some(12.0),
            playback_rate: Some(1.0),
            rig_name: Some("5153 Rhythm".to_string()),
            bpm: Some(160.0),
            starred: false,
            has_wet: true,
            has_dry_di: false,
            has_mix: false,
            wet_peaks: vec![0.35; 12],
            mix_peaks: Vec::new(),
            markers: vec![RiffMarker {
                id: "m1".to_string(),
                time_sec: 0.4,
                label: "Solo".to_string(),
            }],
            total_bytes: compute_take_bytes(&take_dir),
            dropped_frames: 0,
            clipped: false,
            synced_to_desktop: false,
            synced_at_iso: None,
            source_device_name: Some("iPhone".to_string()),
        };

        mgr.save_take(&storage, &take).expect("save");
        assert_eq!(mgr.list(&storage).len(), 1);

        let updated = mgr
            .update(
                &storage,
                UpdateRecordingInput {
                    id: take_id.clone(),
                    title: Some("Clean Gallop Take".to_string()),
                    starred: Some(true),
                    markers: None,
                },
            )
            .expect("update");
        assert_eq!(updated.title, "Clean Gallop Take");
        assert!(updated.starred);

        let trimmed = mgr
            .trim(
                &storage,
                TrimRecordingInput {
                    id: take_id.clone(),
                    start_sec: 0.2,
                    end_sec: 0.8,
                },
            )
            .expect("trim");
        assert!((trimmed.duration_sec - 0.6).abs() < 0.02);
        assert_eq!(trimmed.markers.len(), 1);
        assert!((trimmed.markers[0].time_sec - 0.2).abs() < 0.02);

        // Path traversal and single-dot directory references must always be rejected
        assert!(mgr.delete(&storage, "../escape").is_err());
        assert!(mgr.delete(&storage, ".").is_err());

        mgr.delete(&storage, &take_id).expect("delete");
        assert_eq!(mgr.list(&storage).len(), 0);
        assert!(!take_dir.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn prepare_wav_copy_stages_export_file_with_sanitized_filename() {
        let (root, storage) = temp_storage("export-copy");
        let mgr = MobileRecordingsManager::new();
        let take_id = "rec-export-1".to_string();
        let take_dir = storage.recordings_dir().join(&take_id);
        let samples = vec![0.25_f32; 48_000 * 2];
        write_pcm24_wav_atomic(&take_dir.join("wet.wav"), 48_000, 2, &samples).expect("write wav");

        let take = RecordingTake {
            id: take_id.clone(),
            title: "Master/Riff: Take #1".to_string(),
            source: RecordingSource::RigJam,
            capture_mode: CaptureMode::RigOnly,
            created_at_iso: "1700000000".to_string(),
            duration_sec: 1.0,
            sample_rate: 48_000,
            song_id: None,
            song_title: None,
            song_artist: None,
            song_start_sec: None,
            playback_rate: None,
            rig_name: Some("5153".to_string()),
            bpm: Some(120.0),
            starred: false,
            has_wet: true,
            has_dry_di: false,
            has_mix: false,
            wet_peaks: vec![0.25; 8],
            mix_peaks: Vec::new(),
            markers: Vec::new(),
            total_bytes: compute_take_bytes(&take_dir),
            dropped_frames: 0,
            clipped: false,
            synced_to_desktop: false,
            synced_at_iso: None,
            source_device_name: Some("Android".to_string()),
        };
        mgr.save_take(&storage, &take).expect("save");

        let export_dir = root.join("exports");
        let (dest, file_name) =
            prepare_wav_copy(&storage, &mgr, &export_dir, &take_id, "wet").expect("copy wav");
        assert!(dest.is_file());
        assert_eq!(file_name, "Master_Riff__Take__1_Guitar.wav");
        assert!(prepare_wav_copy(&storage, &mgr, &export_dir, "../escape", "wet").is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn staged_trim_leaves_wet_wav_and_meta_intact_and_cleans_parts_when_mix_wav_is_corrupt() {
        let (root, storage) = temp_storage("staged-trim-atomic");
        let mgr = MobileRecordingsManager::new();
        let take_id = "rec-atomic-1".to_string();
        let take_dir = storage.recordings_dir().join(&take_id);
        let samples = vec![0.4_f32; 48_000 * 2]; // 1.0s stereo
        write_pcm24_wav_atomic(&take_dir.join("wet.wav"), 48_000, 2, &samples).expect("write wet");
        // Write corrupt non-WAV garbage as mix.wav so trimming mix.wav fails after wet.wav stages.
        fs::write(take_dir.join("mix.wav"), b"NOT_A_VALID_WAV_FILE").expect("write corrupt mix");

        let take = RecordingTake {
            id: take_id.clone(),
            title: "Atomic Trim Test".to_string(),
            source: RecordingSource::SongTake,
            capture_mode: CaptureMode::RigMix,
            created_at_iso: "2026-12-10T00:00:00Z".to_string(),
            duration_sec: 1.0,
            sample_rate: 48_000,
            song_id: Some("song-1".to_string()),
            song_title: Some("Song".to_string()),
            song_artist: None,
            song_start_sec: Some(0.0),
            playback_rate: Some(1.0),
            rig_name: Some("5153".to_string()),
            bpm: Some(120.0),
            starred: false,
            has_wet: true,
            has_dry_di: false,
            has_mix: true,
            wet_peaks: vec![0.4; 8],
            mix_peaks: vec![0.5; 8],
            markers: Vec::new(),
            total_bytes: compute_take_bytes(&take_dir),
            dropped_frames: 0,
            clipped: false,
            synced_to_desktop: true,
            synced_at_iso: Some("2026-12-10T00:01:00Z".to_string()),
            source_device_name: Some("iPhone".to_string()),
        };
        mgr.save_take(&storage, &take).expect("save take");

        let original_wet_bytes = fs::read(take_dir.join("wet.wav")).expect("read wet before");
        let original_meta_bytes = fs::read(take_dir.join("meta.json")).expect("read meta before");

        let err = mgr
            .trim(
                &storage,
                TrimRecordingInput {
                    id: take_id,
                    start_sec: 0.2,
                    end_sec: 0.7,
                },
            )
            .expect_err("corrupt mix.wav must fail trim");
        assert_ne!(err, "");

        // Original wet.wav and meta.json must be completely untouched
        assert_eq!(
            fs::read(take_dir.join("wet.wav")).expect("read wet after"),
            original_wet_bytes
        );
        assert_eq!(
            fs::read(take_dir.join("meta.json")).expect("read meta after"),
            original_meta_bytes
        );
        // Zero leftover .trim.part files
        assert!(!take_dir.join("wet.wav.trim.part").exists());
        assert!(!take_dir.join("dry_di.wav.trim.part").exists());
        assert!(!take_dir.join("mix.wav.trim.part").exists());

        let _ = fs::remove_dir_all(&root);
    }
}
