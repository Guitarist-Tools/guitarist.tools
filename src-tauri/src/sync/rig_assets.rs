//! Portable rig asset storage (`.nam` amp captures & `.wav` cabinet IRs) and LAN rig sync helpers.
//!
//! Mirrors custom and TONE3000 assets stored in browser `IndexedDB` (`namLibraryDb`) into
//! `<data_dir>/rig-assets/` so the Desktop LAN sync server can stream them to paired phones,
//! and phones can hydrate synced assets back into `IndexedDB` for immediate Web Audio and Native
//! Live Rig playback.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::storage::DesktopStorage;

use super::http::is_safe_segment;

const INDEX_FILE: &str = "index.json";
const MAX_ASSET_BYTES: usize = 32 * 1024 * 1024; // 32 MiB ceiling per .nam / .wav asset

/// Metadata describing one mirrored `.nam` amp capture or `.wav` cabinet IR on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigAssetEntry {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub filename: String,
    pub byte_length: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tone3000: Option<Value>,
}

/// Full rig asset payload returned when hydrating a synced disk asset back into `IndexedDB`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigAssetPayload {
    pub entry: RigAssetEntry,
    pub data_base64: String,
}

/// Summary of one user rig available on the paired computer for LAN sync.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRigSummary {
    pub id: String,
    pub name: String,
    pub tagline: String,
    pub voicing: String,
    pub amp_name: Option<String>,
    pub ir_name: Option<String>,
    pub is_tone3000: bool,
    pub asset_count: usize,
    pub total_bytes: u64,
    pub updated_at: String,
    pub synced_locally: bool,
}

/// Payload served by Desktop `GET /sync/rigs`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRigsCatalog {
    pub rigs: Vec<Value>,
    pub assets: Vec<RigAssetEntry>,
}

/// Validates that `kind` is `"nam"` or `"ir"` and returns the canonical file extension.
pub fn extension_for_kind(kind: &str) -> Result<&'static str, String> {
    match kind {
        "nam" => Ok("nam"),
        "ir" => Ok("wav"),
        _ => Err(format!("Unsupported rig asset kind: '{kind}'")),
    }
}

/// Returns the MIME content type for a validated rig asset kind (`"nam"` or `"ir"`).
pub fn content_type_for_kind(kind: &str) -> &'static str {
    if kind == "nam" {
        "application/json"
    } else {
        "audio/wav"
    }
}

/// Builds a safe deterministic filename (`<kind>_<id>.<ext>`) after validating both segments.
pub fn asset_filename(kind: &str, id: &str) -> Result<String, String> {
    let ext = extension_for_kind(kind)?;
    if !is_safe_segment(id) {
        return Err("Invalid rig asset id".to_string());
    }
    Ok(format!("{kind}_{id}.{ext}"))
}

/// Loads all mirrored rig asset metadata records from `<data_dir>/rig-assets/index.json`.
pub fn load_rig_asset_index(storage: &DesktopStorage) -> Vec<RigAssetEntry> {
    let path = storage.rig_assets_dir().join(INDEX_FILE);
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<RigAssetEntry>>(&raw).unwrap_or_default()
}

/// Atomically persists `<data_dir>/rig-assets/index.json`.
pub fn save_rig_asset_index(
    storage: &DesktopStorage,
    entries: &[RigAssetEntry],
) -> Result<(), String> {
    let dir = storage.rig_assets_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating rig-assets directory: {e}"))?;
    let serialized = serde_json::to_string_pretty(entries)
        .map_err(|e| format!("Failed serializing rig-assets index: {e}"))?;
    let path = dir.join(INDEX_FILE);
    let tmp = dir.join("index.json.tmp");
    fs::write(&tmp, serialized)
        .map_err(|e| format!("Failed writing temp rig-assets index: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed committing rig-assets index: {e}"))
}

/// Writes or updates a local rig asset from base64-encoded bytes.
pub fn upsert_local_rig_asset(
    storage: &DesktopStorage,
    id: &str,
    kind: &str,
    name: &str,
    data_base64: &str,
    tone3000: Option<Value>,
) -> Result<RigAssetEntry, String> {
    let bytes = BASE64_STANDARD
        .decode(data_base64.trim())
        .map_err(|e| format!("Invalid base64 rig asset payload: {e}"))?;
    upsert_local_rig_asset_bytes(storage, id, kind, name, &bytes, tone3000)
}

/// Writes or updates a local rig asset from raw bytes and updates `index.json`.
pub fn upsert_local_rig_asset_bytes(
    storage: &DesktopStorage,
    id: &str,
    kind: &str,
    name: &str,
    bytes: &[u8],
    tone3000: Option<Value>,
) -> Result<RigAssetEntry, String> {
    if bytes.is_empty() {
        return Err("Rig asset file is empty".to_string());
    }
    if bytes.len() > MAX_ASSET_BYTES {
        return Err("Rig asset exceeds 32 MiB limit".to_string());
    }
    let filename = asset_filename(kind, id)?;
    let dir = storage.rig_assets_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating rig-assets directory: {e}"))?;

    let dest = dir.join(&filename);
    let tmp = dir.join(format!("{filename}.tmp"));
    fs::write(&tmp, bytes).map_err(|e| format!("Failed writing rig asset temp file: {e}"))?;
    fs::rename(&tmp, &dest).map_err(|e| format!("Failed committing rig asset file: {e}"))?;

    let entry = RigAssetEntry {
        id: id.to_string(),
        kind: kind.to_string(),
        name: name.trim().to_string(),
        filename,
        byte_length: bytes.len() as u64,
        tone3000,
    };
    upsert_index_entry(storage, &entry)?;
    Ok(entry)
}

/// Registers an already-downloaded file in `<data_dir>/rig-assets/` inside `index.json`.
pub fn upsert_index_entry(storage: &DesktopStorage, entry: &RigAssetEntry) -> Result<(), String> {
    let mut entries = load_rig_asset_index(storage);
    if let Some(slot) = entries
        .iter_mut()
        .find(|e| e.kind == entry.kind && e.id == entry.id)
    {
        *slot = entry.clone();
    } else {
        entries.push(entry.clone());
    }
    save_rig_asset_index(storage, &entries)
}

/// Reads one local rig asset and returns its metadata plus base64-encoded payload.
pub fn read_local_rig_asset(
    storage: &DesktopStorage,
    id: &str,
    kind: &str,
) -> Result<Option<RigAssetPayload>, String> {
    let Some((entry, path)) = resolve_rig_asset_file(storage, kind, id) else {
        return Ok(None);
    };
    let bytes = fs::read(&path).map_err(|e| format!("Failed reading rig asset file: {e}"))?;
    Ok(Some(RigAssetPayload {
        entry,
        data_base64: BASE64_STANDARD.encode(&bytes),
    }))
}

/// Deletes a mirrored rig asset file and removes it from `index.json`.
pub fn delete_local_rig_asset(
    storage: &DesktopStorage,
    id: &str,
    kind: &str,
) -> Result<(), String> {
    let filename = asset_filename(kind, id)?;
    let path = storage.rig_assets_dir().join(filename);
    if path.is_file() {
        let _ = fs::remove_file(path);
    }
    let mut entries = load_rig_asset_index(storage);
    entries.retain(|e| !(e.kind == kind && e.id == id));
    save_rig_asset_index(storage, &entries)
}

/// Resolves a validated `(kind, id)` to its manifest entry and verified on-disk file path.
pub fn resolve_rig_asset_file(
    storage: &DesktopStorage,
    kind: &str,
    id: &str,
) -> Option<(RigAssetEntry, PathBuf)> {
    let expected_filename = asset_filename(kind, id).ok()?;
    let entry = load_rig_asset_index(storage)
        .into_iter()
        .find(|e| e.kind == kind && e.id == id)?;
    let path = storage.rig_assets_dir().join(&expected_filename);
    if !path.is_file() {
        return None;
    }
    Some((entry, path))
}

/// Strips device-local filesystem paths (`externalPresetPath`) before transmitting or saving a synced rig.
pub fn strip_external_preset_path(rig: &Value) -> Value {
    let Some(obj) = rig.as_object() else {
        return rig.clone();
    };
    let mut clean: Map<String, Value> = obj.clone();
    clean.remove("externalPresetPath");
    Value::Object(clean)
}

/// Extracts `(kind, asset_id)` references (`"nam"` / `"ir"`) from a `SavedRigPreset` JSON value,
/// including both the main amp/cab slot and any `type: "nam"` pedal blocks on either rail.
pub fn extract_rig_asset_ids(rig: &Value) -> Vec<(String, String)> {
    let mut refs = Vec::new();
    let mut seen = HashSet::new();
    let mut push_unique = |kind: &str, id: &str| {
        let trimmed = id.trim();
        if !trimmed.is_empty() && seen.insert((kind.to_string(), trimmed.to_string())) {
            refs.push((kind.to_string(), trimmed.to_string()));
        }
    };
    let Some(board) = rig.get("board") else {
        return refs;
    };
    if let Some(nam) = board.get("nam") {
        if let Some(nam_id) = nam.get("activeProfileId").and_then(Value::as_str) {
            push_unique("nam", nam_id);
        }
        if let Some(ir_id) = nam.get("activeIrId").and_then(Value::as_str) {
            push_unique("ir", ir_id);
        }
    }
    if let Some(pedals) = board.get("pedals").and_then(Value::as_array) {
        for pedal in pedals {
            if pedal.get("type").and_then(Value::as_str) == Some("nam")
                && let Some(nam_id) = pedal.get("namProfileId").and_then(Value::as_str)
            {
                push_unique("nam", nam_id);
            }
        }
    }
    refs
}

fn read_practice_json(storage: &DesktopStorage) -> Option<Value> {
    let raw = storage.read_document("practice").ok()??;
    serde_json::from_str::<Value>(&raw).ok()
}

fn collect_user_rigs_from_doc(parsed: &Value) -> Vec<Value> {
    let Some(rigs) = parsed.get("savedRigs").and_then(Value::as_array) else {
        return Vec::new();
    };
    rigs.iter()
        .filter(|r| !r.get("isFactory").and_then(Value::as_bool).unwrap_or(false))
        .map(strip_external_preset_path)
        .collect()
}

fn load_existing_rig_assets(storage: &DesktopStorage) -> Vec<RigAssetEntry> {
    let dir = storage.rig_assets_dir();
    load_rig_asset_index(storage)
        .into_iter()
        .filter(|entry| {
            asset_filename(&entry.kind, &entry.id).is_ok_and(|fname| dir.join(fname).is_file())
        })
        .collect()
}

fn looks_like_full_rig_capture(entry: &RigAssetEntry) -> bool {
    if let Some(gear) = entry
        .tone3000
        .as_ref()
        .and_then(|t| t.get("gear"))
        .and_then(Value::as_str)
    {
        let g = gear.to_ascii_lowercase();
        if g.contains("cab") || g.contains("full") {
            return true;
        }
    }
    let lower = entry.name.to_ascii_lowercase();
    lower.contains(" cab")
        || lower.contains("_cab")
        || lower.contains("-cab")
        || lower.contains("full rig")
        || lower.contains("full-rig")
        || lower.contains("full_rig")
}

fn synthesize_active_pedalboard_rig(
    parsed: &Value,
    asset_map: &HashMap<(&str, &str), &RigAssetEntry>,
    covered_assets: &HashSet<(String, String)>,
    seen_rig_ids: &HashSet<String>,
) -> Option<Value> {
    let board = parsed.get("pedalboard")?.as_object()?;
    let nam = board.get("nam")?.as_object()?;
    let active_nam_id = nam
        .get("activeProfileId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let active_ir_id = nam
        .get("activeIrId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let custom_nam = active_nam_id
        .and_then(|id| asset_map.get(&("nam", id)).copied())
        .filter(|e| !covered_assets.contains(&("nam".to_string(), e.id.clone())));
    let custom_ir = active_ir_id
        .and_then(|id| asset_map.get(&("ir", id)).copied())
        .filter(|e| !covered_assets.contains(&("ir".to_string(), e.id.clone())));

    if custom_nam.is_none() && custom_ir.is_none() {
        return None;
    }

    let (rig_id, name) = if let Some(nam_entry) = custom_nam {
        let display = nam
            .get("activeProfileName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(nam_entry.name.as_str())
            .to_string();
        (format!("asset-rig-{}", nam_entry.id), display)
    } else {
        let ir_entry = custom_ir?;
        let amp_label = nam
            .get("activeProfileName")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let display = amp_label.map_or_else(
            || ir_entry.name.clone(),
            |amp| format!("{amp} + {}", ir_entry.name),
        );
        (format!("asset-rig-{}", ir_entry.id), display)
    };

    if seen_rig_ids.contains(&rig_id) {
        return None;
    }

    let voicing = board
        .get("voicing")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("guitar");
    let tagline = custom_nam
        .and_then(|e| {
            e.tone3000
                .as_ref()
                .and_then(|t| t.get("tone_title"))
                .and_then(Value::as_str)
        })
        .unwrap_or("Active Computer Rig");

    Some(serde_json::json!({
        "id": rig_id,
        "name": name,
        "tagline": tagline,
        "isFactory": false,
        "voicing": voicing,
        "board": Value::Object(board.clone()),
        "updatedAt": "",
    }))
}

fn synthesize_rig_for_nam_asset(entry: &RigAssetEntry) -> Value {
    let display_name = if entry.name.trim().is_empty() {
        entry.id.as_str()
    } else {
        entry.name.trim()
    };
    let tagline = entry
        .tone3000
        .as_ref()
        .and_then(|t| t.get("tone_title"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("NAM Amp Capture");
    let cab_enabled = !looks_like_full_rig_capture(entry);
    let model_t3k = entry.tone3000.clone().unwrap_or(Value::Null);

    serde_json::json!({
        "id": format!("asset-rig-{}", entry.id),
        "name": display_name,
        "tagline": tagline,
        "isFactory": false,
        "voicing": "guitar",
        "board": {
            "pickup": "humbucker-bridge",
            "voicing": "guitar",
            "pedals": [],
            "nam": {
                "enabled": true,
                "activeProfileId": entry.id,
                "activeProfileName": display_name,
                "inputDb": 0,
                "outputDb": 0,
                "normalize": true,
                "gateThresholdDb": -60,
                "eqEnabled": false,
                "bass": 50,
                "mid": 50,
                "treble": 50,
                "cabEnabled": cab_enabled,
                "activeIrId": "ir-mesa-v30",
                "activeIrName": "Mesa 4x12 V30 (SM57)",
                "doubleTrack": true,
                "modelTone3000": model_t3k,
                "irTone3000": Value::Null
            }
        },
        "updatedAt": "",
    })
}

fn synthesize_rig_for_ir_asset(entry: &RigAssetEntry) -> Value {
    let display_name = if entry.name.trim().is_empty() {
        entry.id.as_str()
    } else {
        entry.name.trim()
    };
    let tagline = entry
        .tone3000
        .as_ref()
        .and_then(|t| t.get("tone_title"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Cabinet IR Capture");
    let ir_t3k = entry.tone3000.clone().unwrap_or(Value::Null);

    serde_json::json!({
        "id": format!("asset-rig-{}", entry.id),
        "name": display_name,
        "tagline": tagline,
        "isFactory": false,
        "voicing": "guitar",
        "board": {
            "pickup": "humbucker-bridge",
            "voicing": "guitar",
            "pedals": [],
            "nam": {
                "enabled": true,
                "activeProfileId": "nam-5153",
                "activeProfileName": "EVH 5150 III High-Gain (NAM)",
                "inputDb": 0,
                "outputDb": 0,
                "normalize": true,
                "gateThresholdDb": -60,
                "eqEnabled": false,
                "bass": 50,
                "mid": 50,
                "treble": 50,
                "cabEnabled": true,
                "activeIrId": entry.id,
                "activeIrName": display_name,
                "doubleTrack": true,
                "modelTone3000": Value::Null,
                "irTone3000": ir_t3k
            }
        },
        "updatedAt": "",
    })
}

/// Builds the full Desktop `/sync/rigs` catalog from `practice.json` and `<data_dir>/rig-assets/`.
///
/// Includes:
/// 1. Explicitly saved non-factory rigs from `practice.json`'s `savedRigs`.
/// 2. The active `pedalboard` when it uses downloaded/custom `.nam` or `.wav` assets not yet saved as a preset.
/// 3. Any remaining downloaded/custom `.nam` captures and standalone `.wav` IRs mirrored in `<data_dir>/rig-assets/`.
pub fn build_desktop_rigs_catalog(storage: &DesktopStorage) -> RemoteRigsCatalog {
    let assets = load_existing_rig_assets(storage);
    let asset_map: HashMap<(&str, &str), &RigAssetEntry> = assets
        .iter()
        .map(|a| ((a.kind.as_str(), a.id.as_str()), a))
        .collect();

    let parsed = read_practice_json(storage);
    let mut rigs = parsed
        .as_ref()
        .map_or_else(Vec::new, collect_user_rigs_from_doc);

    let mut covered_assets: HashSet<(String, String)> = HashSet::new();
    let mut seen_rig_ids: HashSet<String> = HashSet::new();
    for rig in &rigs {
        if let Some(id) = rig.get("id").and_then(Value::as_str) {
            seen_rig_ids.insert(id.to_string());
        }
        for pair in extract_rig_asset_ids(rig) {
            covered_assets.insert(pair);
        }
    }

    if let Some(ref doc) = parsed
        && let Some(active_rig) =
            synthesize_active_pedalboard_rig(doc, &asset_map, &covered_assets, &seen_rig_ids)
    {
        if let Some(id) = active_rig.get("id").and_then(Value::as_str) {
            seen_rig_ids.insert(id.to_string());
        }
        for pair in extract_rig_asset_ids(&active_rig) {
            covered_assets.insert(pair);
        }
        rigs.push(active_rig);
    }

    for entry in &assets {
        if entry.kind != "nam" || covered_assets.contains(&("nam".to_string(), entry.id.clone())) {
            continue;
        }
        let synth = synthesize_rig_for_nam_asset(entry);
        if let Some(id) = synth.get("id").and_then(Value::as_str)
            && !seen_rig_ids.contains(id)
        {
            seen_rig_ids.insert(id.to_string());
            covered_assets.insert(("nam".to_string(), entry.id.clone()));
            rigs.push(synth);
        }
    }

    for entry in &assets {
        if entry.kind != "ir" || covered_assets.contains(&("ir".to_string(), entry.id.clone())) {
            continue;
        }
        let synth = synthesize_rig_for_ir_asset(entry);
        if let Some(id) = synth.get("id").and_then(Value::as_str)
            && !seen_rig_ids.contains(id)
        {
            seen_rig_ids.insert(id.to_string());
            covered_assets.insert(("ir".to_string(), entry.id.clone()));
            rigs.push(synth);
        }
    }

    RemoteRigsCatalog { rigs, assets }
}

/// Summarizes remote computer rigs and marks `synced_locally` true only when both the rig preset
/// and every referenced custom/TONE3000 asset exist locally.
pub fn summarize_remote_rigs(
    catalog: &RemoteRigsCatalog,
    local_practice: &Value,
    local_assets: &[RigAssetEntry],
) -> Vec<RemoteRigSummary> {
    let remote_asset_map: HashMap<(&str, &str), &RigAssetEntry> = catalog
        .assets
        .iter()
        .map(|a| ((a.kind.as_str(), a.id.as_str()), a))
        .collect();
    let local_asset_keys: HashSet<(&str, &str)> = local_assets
        .iter()
        .map(|a| (a.kind.as_str(), a.id.as_str()))
        .collect();
    let local_rig_ids: HashSet<&str> = local_practice
        .get("savedRigs")
        .and_then(Value::as_array)
        .map_or_default(|arr| {
            arr.iter()
                .filter_map(|r| r.get("id").and_then(Value::as_str))
                .collect()
        });

    catalog
        .rigs
        .iter()
        .filter_map(|rig| {
            summarize_single_rig(rig, &remote_asset_map, &local_rig_ids, &local_asset_keys)
        })
        .collect()
}

fn summarize_single_rig(
    rig: &Value,
    remote_asset_map: &HashMap<(&str, &str), &RigAssetEntry>,
    local_rig_ids: &HashSet<&str>,
    local_asset_keys: &HashSet<(&str, &str)>,
) -> Option<RemoteRigSummary> {
    let id = rig.get("id").and_then(Value::as_str)?.to_string();
    let name = rig
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Custom Rig")
        .to_string();
    let tagline = rig
        .get("tagline")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let voicing = rig
        .get("voicing")
        .and_then(Value::as_str)
        .unwrap_or("guitar")
        .to_string();
    let updated_at = rig
        .get("updatedAt")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let nam = rig.get("board").and_then(|b| b.get("nam"));
    let amp_name = nam
        .and_then(|n| n.get("activeProfileName"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let ir_name = nam
        .and_then(|n| n.get("activeIrName"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let is_tone3000 = nam.is_some_and(|n| {
        n.get("modelTone3000").is_some_and(|v| !v.is_null())
            || n.get("irTone3000").is_some_and(|v| !v.is_null())
    });

    let refs = extract_rig_asset_ids(rig);
    let mut asset_count = 0usize;
    let mut total_bytes = 0u64;
    let mut all_assets_local = true;

    for (kind, asset_id) in &refs {
        if let Some(remote_asset) = remote_asset_map.get(&(kind.as_str(), asset_id.as_str())) {
            asset_count += 1;
            total_bytes = total_bytes.saturating_add(remote_asset.byte_length);
            if !local_asset_keys.contains(&(kind.as_str(), asset_id.as_str())) {
                all_assets_local = false;
            }
        }
    }

    let synced_locally = local_rig_ids.contains(id.as_str()) && all_assets_local;

    Some(RemoteRigSummary {
        id,
        name,
        tagline,
        voicing,
        amp_name,
        ir_name,
        is_tone3000,
        asset_count,
        total_bytes,
        updated_at,
        synced_locally,
    })
}

/// Inserts or updates a single synced rig inside local `practice.json` (stripping `externalPresetPath`).
pub fn upsert_rig_into_practice(
    storage: &DesktopStorage,
    remote_rig: &Value,
) -> Result<(), String> {
    let clean_rig = strip_external_preset_path(remote_rig);
    let Some(rig_id) = clean_rig.get("id").and_then(Value::as_str) else {
        return Err("Remote rig is missing an id".to_string());
    };

    let mut doc = storage
        .read_document("practice")
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Map::new()));

    let Some(obj) = doc.as_object_mut() else {
        return Err("Local practice document is not a JSON object".to_string());
    };

    let mut rigs = obj
        .get("savedRigs")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    if let Some(existing) = rigs
        .iter_mut()
        .find(|r| r.get("id").and_then(Value::as_str) == Some(rig_id))
    {
        // Preserve this device's own local externalPresetPath if it has one.
        let local_path = existing.get("externalPresetPath").cloned();
        let mut updated = clean_rig;
        if let (Some(path_val), Some(map)) = (local_path, updated.as_object_mut()) {
            map.insert("externalPresetPath".to_string(), path_val);
        }
        *existing = updated;
    } else {
        rigs.insert(0, clean_rig);
    }

    obj.insert("savedRigs".to_string(), Value::Array(rigs));
    let serialized = serde_json::to_string(&doc)
        .map_err(|e| format!("Failed serializing practice document: {e}"))?;
    storage.write_document("practice", &serialized)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn temp_storage(label: &str) -> (PathBuf, DesktopStorage) {
        let root = std::env::temp_dir().join(format!(
            "gt_rig_assets_{label}_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let storage = DesktopStorage::new(root.join("cfg"), root.join("data"), false)
            .expect("create temp storage");
        (root, storage)
    }

    #[test]
    fn roundtrips_upserts_reads_and_deletes_rig_assets() {
        let (root, storage) = temp_storage("roundtrip");
        let nam_json = r#"{"version":"0.5.4","architecture":"WaveNet","weights":[]}"#;
        let b64 = BASE64_STANDARD.encode(nam_json.as_bytes());
        let t3k = json!({ "tone_id": 42, "model_id": 9912, "model_name": "5150 Red" });

        let entry = upsert_local_rig_asset(
            &storage,
            "t3k-nam-9912",
            "nam",
            "5150 Red",
            &b64,
            Some(t3k.clone()),
        )
        .expect("upsert succeeds");

        assert_eq!(entry.filename, "nam_t3k-nam-9912.nam");
        assert_eq!(entry.byte_length, nam_json.len() as u64);
        assert_eq!(entry.tone3000, Some(t3k));

        let loaded = read_local_rig_asset(&storage, "t3k-nam-9912", "nam")
            .expect("read succeeds")
            .expect("asset exists");
        assert_eq!(loaded.data_base64, b64);

        delete_local_rig_asset(&storage, "t3k-nam-9912", "nam").expect("delete succeeds");
        assert!(
            read_local_rig_asset(&storage, "t3k-nam-9912", "nam")
                .expect("read after delete")
                .is_none()
        );
        assert_eq!(load_rig_asset_index(&storage), Vec::<RigAssetEntry>::new());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_path_traversal_and_invalid_kinds() {
        let (root, storage) = temp_storage("security");
        let b64 = BASE64_STANDARD.encode(b"hello");
        assert!(upsert_local_rig_asset(&storage, "../escape", "nam", "bad", &b64, None).is_err());
        assert!(upsert_local_rig_asset(&storage, "ok-id", "exe", "bad", &b64, None).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn marks_remote_rig_synced_only_when_both_preset_and_assets_exist_locally() {
        let rig = json!({
            "id": "rig-t3k-1",
            "name": "5150 Lead",
            "tagline": "OD -> 5150 -> 4x12",
            "voicing": "guitar",
            "isFactory": false,
            "updatedAt": "2026-12-10T10:00:00Z",
            "externalPresetPath": "/Users/mac/presets/5150.json",
            "board": {
                "nam": {
                    "activeProfileId": "t3k-nam-9912",
                    "activeProfileName": "5150 Red",
                    "modelTone3000": { "tone_id": 42, "model_id": 9912 },
                    "activeIrId": "t3k-ir-7777",
                    "activeIrName": "Mesa V30"
                }
            }
        });
        let nam_asset = RigAssetEntry {
            id: "t3k-nam-9912".to_string(),
            kind: "nam".to_string(),
            name: "5150 Red".to_string(),
            filename: "nam_t3k-nam-9912.nam".to_string(),
            byte_length: 120_000,
            tone3000: Some(json!({ "tone_id": 42, "model_id": 9912 })),
        };
        let ir_asset = RigAssetEntry {
            id: "t3k-ir-7777".to_string(),
            kind: "ir".to_string(),
            name: "Mesa V30".to_string(),
            filename: "ir_t3k-ir-7777.wav".to_string(),
            byte_length: 48_000,
            tone3000: None,
        };
        let catalog = RemoteRigsCatalog {
            rigs: vec![strip_external_preset_path(&rig)],
            assets: vec![nam_asset.clone(), ir_asset.clone()],
        };

        // Rig exists in local practice.json, but .nam/.wav assets are missing -> NOT synced yet!
        let local_practice = json!({ "savedRigs": [{ "id": "rig-t3k-1" }] });
        let before = summarize_remote_rigs(&catalog, &local_practice, &[]);
        assert_eq!(before.len(), 1);
        assert!(before[0].is_tone3000);
        assert_eq!(before[0].asset_count, 2);
        assert_eq!(before[0].total_bytes, 168_000);
        assert!(!before[0].synced_locally);

        // Once both assets exist locally -> synced_locally becomes true.
        let after = summarize_remote_rigs(&catalog, &local_practice, &[nam_asset, ir_asset]);
        assert!(after[0].synced_locally);
    }

    #[test]
    fn exposes_active_pedalboard_and_downloaded_tone3000_assets_even_without_saved_user_rigs() {
        let (root, storage) = temp_storage("active_t3k");
        upsert_local_rig_asset_bytes(
            &storage,
            "t3k-nam-929406",
            "nam",
            "PV 5050 LD Gain II FAT T9 CAB",
            br#"{"version":"0.5.4","architecture":"WaveNet"}"#,
            Some(json!({
                "tone_id": 115_002,
                "model_id": 929_406,
                "tone_title": "Peavey 5150 Block Letter",
                "model_name": "PV 5050 LD Gain II FAT T9 CAB"
            })),
        )
        .expect("mirror active nam");
        upsert_local_rig_asset_bytes(
            &storage,
            "t3k-ir-762692",
            "ir",
            "Orange V30 4x12",
            b"RIFF....WAVEfmt ",
            Some(json!({
                "tone_id": 90_730,
                "model_id": 762_692,
                "tone_title": "Orange V30 4x12"
            })),
        )
        .expect("mirror active ir");
        upsert_local_rig_asset_bytes(
            &storage,
            "t3k-nam-111111",
            "nam",
            "Friedman BE100 Head",
            br#"{"version":"0.5.4","architecture":"WaveNet"}"#,
            Some(json!({
                "tone_id": 500,
                "model_id": 111_111,
                "tone_title": "Friedman BE-100"
            })),
        )
        .expect("mirror extra nam");

        let practice = json!({
            "savedRigs": [
                {
                    "id": "metal-5153",
                    "name": "Modern Metal (5150 III + Mesa)",
                    "isFactory": true,
                    "board": { "nam": { "activeProfileId": "nam-5153" } }
                }
            ],
            "pedalboard": {
                "pickup": "humbucker-bridge",
                "voicing": "guitar",
                "pedals": [],
                "nam": {
                    "enabled": true,
                    "activeProfileId": "t3k-nam-929406",
                    "activeProfileName": "PV 5050 LD Gain II FAT T9 CAB",
                    "activeIrId": "t3k-ir-762692",
                    "activeIrName": "Orange V30 4x12",
                    "cabEnabled": false,
                    "modelTone3000": { "tone_id": 115_002, "model_id": 929_406 },
                    "irTone3000": { "tone_id": 90_730, "model_id": 762_692 }
                }
            }
        });
        storage
            .write_document("practice", &practice.to_string())
            .expect("write practice");

        let catalog = build_desktop_rigs_catalog(&storage);
        assert_eq!(catalog.assets.len(), 3);
        // Active board covers t3k-nam-929406 + t3k-ir-762692; extra NAM becomes a second rig.
        assert_eq!(catalog.rigs.len(), 2);
        assert_eq!(catalog.rigs[0]["id"], "asset-rig-t3k-nam-929406");
        assert_eq!(catalog.rigs[0]["name"], "PV 5050 LD Gain II FAT T9 CAB");
        assert_eq!(catalog.rigs[0]["board"]["nam"]["cabEnabled"], false);
        assert_eq!(catalog.rigs[1]["id"], "asset-rig-t3k-nam-111111");
        assert_eq!(catalog.rigs[1]["name"], "Friedman BE100 Head");
        assert_eq!(catalog.rigs[1]["board"]["nam"]["cabEnabled"], true);

        let summaries = summarize_remote_rigs(&catalog, &json!({ "savedRigs": [] }), &[]);
        assert_eq!(summaries.len(), 2);
        assert_eq!(summaries[0].asset_count, 2);
        assert!(summaries[0].is_tone3000);
        assert!(!summaries[0].synced_locally);
        assert_eq!(summaries[1].asset_count, 1);
        assert!(summaries[1].is_tone3000);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn does_not_duplicate_assets_already_covered_by_saved_user_rig() {
        let (root, storage) = temp_storage("no_dup");
        upsert_local_rig_asset_bytes(
            &storage,
            "t3k-nam-929406",
            "nam",
            "PV 5050",
            br#"{"version":"0.5.4"}"#,
            Some(json!({ "tone_id": 115_002, "model_id": 929_406 })),
        )
        .expect("mirror nam");

        let practice = json!({
            "savedRigs": [
                {
                    "id": "my-custom-5150",
                    "name": "My 5150 Preset",
                    "isFactory": false,
                    "board": {
                        "nam": {
                            "activeProfileId": "t3k-nam-929406",
                            "activeProfileName": "PV 5050"
                        }
                    }
                }
            ],
            "pedalboard": {
                "nam": {
                    "activeProfileId": "t3k-nam-929406",
                    "activeProfileName": "PV 5050"
                }
            }
        });
        storage
            .write_document("practice", &practice.to_string())
            .expect("write practice");

        let catalog = build_desktop_rigs_catalog(&storage);
        assert_eq!(catalog.rigs.len(), 1);
        assert_eq!(catalog.rigs[0]["id"], "my-custom-5150");

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn extract_rig_asset_ids_includes_nam_pedal_blocks_and_deduplicates() {
        let rig = json!({
            "board": {
                "nam": {
                    "activeProfileId": "t3k-nam-amp-1",
                    "activeIrId": "t3k-ir-cab-1"
                },
                "pedals": [
                    { "id": "p1", "type": "ts808" },
                    { "id": "p2", "type": "nam", "namProfileId": "t3k-nam-odr1" },
                    { "id": "p3", "type": "nam", "namProfileId": "t3k-nam-amp-1" },
                    { "id": "p4", "type": "nam", "namProfileId": "t3k-nam-odr1" },
                    { "id": "p5", "type": "nam", "namProfileId": "   " },
                    { "id": "p6", "type": "nam", "namProfileId": "t3k-nam-post-eq" }
                ]
            }
        });
        let refs = extract_rig_asset_ids(&rig);
        assert_eq!(
            refs,
            vec![
                ("nam".to_string(), "t3k-nam-amp-1".to_string()),
                ("ir".to_string(), "t3k-ir-cab-1".to_string()),
                ("nam".to_string(), "t3k-nam-odr1".to_string()),
                ("nam".to_string(), "t3k-nam-post-eq".to_string()),
            ]
        );
    }
}
