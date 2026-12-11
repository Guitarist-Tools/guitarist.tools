//! Pure, deterministic two-way merge logic for `practice.json` and `tab-library.json`.
//!
//! Ensures statistics (`practiceActivities`, `bpmLogs`, `sessions`), routines (`customWorkouts`),
//! saved rigs (`savedRigs`), chord sequences (`chordSequences`), tabs (`tabs`, `folders`), and
//! song markers merge cleanly between Desktop and Mobile without ever overwriting progress from
//! the other device.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const MAX_LOG_HISTORY: usize = 5_000;
const MAX_SYNC_TOMBSTONES: usize = 500;
const DEFAULT_CLASSIC_PRESET_ID: &str = "preset-classic-daily";
const DEFAULT_PRESET_SEED_UPDATED_AT: &str = "1970-01-01T00:00:00.000Z";
const DEFAULT_CLASSIC_EXERCISE_IDS: [&str; 5] = [
    "warmup-caged-eminor",
    "tech-nwobhm-gallop",
    "tech-gshape-legato",
    "tech-unison-bends",
    "song-seek-and-destroy-rhythm",
];
const DEFAULT_CLASSIC_DURATIONS: [u64; 5] = [10, 10, 10, 10, 15];
const DEFAULT_CLASSIC_BPMS: [u64; 5] = [210, 160, 120, 100, 136];
const DEFAULT_CLASSIC_SUBDIVISIONS: [u64; 5] = [1, 4, 2, 1, 2];

/// Summary counts returned after merging two devices' practice and tab libraries.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SyncMergeSummary {
    pub added_activities: usize,
    pub total_activities: usize,
    pub added_bpm_logs: usize,
    pub added_sessions: usize,
    pub added_workouts: usize,
    pub updated_workouts: usize,
    pub total_workouts: usize,
    pub total_routine_exercises: usize,
    pub added_tabs: usize,
    pub added_folders: usize,
    pub added_rigs: usize,
    pub added_rig_assets: usize,
    pub added_chord_sequences: usize,
}

/// Merges a `local` and `remote` `practice.json` document into a single unified document.
///
/// Device-local UI/audio preferences (`workspaceMode`, `leftHandedMode`, `guitarTuning`, `locale`)
/// remain anchored to `local`, while all progress, statistics, routines (and their exercises),
/// rigs, chord sequences, and song markers are unioned / LWW-merged so both devices end up with
/// complete combined history.
pub fn merge_practice_documents(local: &Value, remote: &Value) -> (Value, SyncMergeSummary) {
    let mut summary = SyncMergeSummary::default();
    let Some(remote_obj) = remote.as_object() else {
        return (local.clone(), summary);
    };
    let empty_local = Map::new();
    let local_obj = local.as_object().unwrap_or(&empty_local);

    let mut merged = local_obj.clone();
    if !merged.contains_key("version")
        && let Some(ver) = remote_obj.get("version")
    {
        merged.insert("version".to_string(), ver.clone());
    }

    merge_logs_and_activities(&mut merged, local_obj, remote_obj, &mut summary);
    merge_routines_section(&mut merged, local_obj, remote_obj, &mut summary);
    merge_library_and_progress(&mut merged, local_obj, remote_obj, &mut summary);

    (Value::Object(merged), summary)
}

fn merge_logs_and_activities(
    merged: &mut Map<String, Value>,
    local_obj: &Map<String, Value>,
    remote_obj: &Map<String, Value>,
    summary: &mut SyncMergeSummary,
) {
    let deleted_activities = merge_tombstone_map(
        local_obj.get("deletedPracticeActivityIds"),
        remote_obj.get("deletedPracticeActivityIds"),
    );
    let (activities, added_act) = merge_array_by_id_with_tombstones(
        local_obj.get("practiceActivities"),
        remote_obj.get("practiceActivities"),
        "endedAtIso",
        Some(MAX_LOG_HISTORY),
        &deleted_activities,
    );
    if !deleted_activities.is_empty() {
        merged.insert(
            "deletedPracticeActivityIds".to_string(),
            Value::Object(tombstones_to_json_map(&deleted_activities)),
        );
    }
    summary.added_activities = added_act;
    summary.total_activities = activities.len();
    merged.insert("practiceActivities".to_string(), Value::Array(activities));

    let (bpm_logs, added_bpm) = merge_array_by_id(
        local_obj.get("bpmLogs"),
        remote_obj.get("bpmLogs"),
        "dateIso",
        Some(MAX_LOG_HISTORY),
    );
    summary.added_bpm_logs = added_bpm;
    merged.insert("bpmLogs".to_string(), Value::Array(bpm_logs));

    let (sessions, added_sess) = merge_array_by_id(
        local_obj.get("sessions"),
        remote_obj.get("sessions"),
        "dateIso",
        Some(MAX_LOG_HISTORY),
    );
    summary.added_sessions = added_sess;
    merged.insert("sessions".to_string(), Value::Array(sessions));
}

fn merge_routines_section(
    merged: &mut Map<String, Value>,
    local_obj: &Map<String, Value>,
    remote_obj: &Map<String, Value>,
    summary: &mut SyncMergeSummary,
) {
    let deleted_workouts = merge_tombstone_map(
        local_obj.get("deletedWorkoutIds"),
        remote_obj.get("deletedWorkoutIds"),
    );
    let (workouts, added_workouts, updated_workouts, total_routine_exercises) = merge_workouts(
        local_obj.get("customWorkouts"),
        remote_obj.get("customWorkouts"),
        &deleted_workouts,
    );
    summary.added_workouts = added_workouts;
    summary.updated_workouts = updated_workouts;
    summary.total_workouts = workouts.len();
    summary.total_routine_exercises = total_routine_exercises;
    if !deleted_workouts.is_empty() {
        merged.insert(
            "deletedWorkoutIds".to_string(),
            Value::Object(tombstones_to_json_map(&deleted_workouts)),
        );
    }
    merge_active_today_workout(merged, local_obj, remote_obj, &workouts);
    merged.insert("customWorkouts".to_string(), Value::Array(workouts));
}

fn merge_library_and_progress(
    merged: &mut Map<String, Value>,
    local_obj: &Map<String, Value>,
    remote_obj: &Map<String, Value>,
    summary: &mut SyncMergeSummary,
) {
    let (rigs, added_rigs) =
        merge_saved_rigs(local_obj.get("savedRigs"), remote_obj.get("savedRigs"));
    summary.added_rigs = added_rigs;
    merged.insert("savedRigs".to_string(), Value::Array(rigs));

    let (chords, added_chords) = merge_array_by_id(
        local_obj.get("chordSequences"),
        remote_obj.get("chordSequences"),
        "updatedAt",
        None,
    );
    summary.added_chord_sequences = added_chords;
    merged.insert("chordSequences".to_string(), Value::Array(chords));

    let (tab_songs, _) = merge_array_by_id(
        local_obj.get("tabSongs"),
        remote_obj.get("tabSongs"),
        "createdAt",
        None,
    );
    merged.insert("tabSongs".to_string(), Value::Array(tab_songs));

    merged.insert(
        "graduatedStageIds".to_string(),
        Value::Array(merge_string_set(
            local_obj.get("graduatedStageIds"),
            remote_obj.get("graduatedStageIds"),
        )),
    );
    if let Some(best_stage) = merge_active_stage_id(
        local_obj.get("activeStageId"),
        remote_obj.get("activeStageId"),
    ) {
        merged.insert("activeStageId".to_string(), Value::String(best_stage));
    }

    merged.insert(
        "lastBpmByExercise".to_string(),
        Value::Object(merge_max_number_map(
            local_obj.get("lastBpmByExercise"),
            remote_obj.get("lastBpmByExercise"),
        )),
    );
    merged.insert(
        "lastSubdivisionByExercise".to_string(),
        Value::Object(merge_fill_missing_map(
            local_obj.get("lastSubdivisionByExercise"),
            remote_obj.get("lastSubdivisionByExercise"),
        )),
    );
    merged.insert(
        "stageOverrides".to_string(),
        Value::Object(merge_stage_overrides(
            local_obj.get("stageOverrides"),
            remote_obj.get("stageOverrides"),
        )),
    );
    merged.insert(
        "songProgress".to_string(),
        Value::Object(merge_song_progress(
            local_obj.get("songProgress"),
            remote_obj.get("songProgress"),
        )),
    );
    if let Some(merged_ts) =
        merge_track_studio(local_obj.get("trackStudio"), remote_obj.get("trackStudio"))
    {
        merged.insert("trackStudio".to_string(), merged_ts);
    }
}

/// Merges two `tab-library.json` documents (`folders` and `tabs` arrays, LWW by `updatedAt`).
pub fn merge_tab_libraries(local: &Value, remote: &Value) -> (Value, usize, usize) {
    let Some(local_obj) = local.as_object() else {
        let added_tabs = remote
            .get("tabs")
            .and_then(Value::as_array)
            .map_or(0, Vec::len);
        let added_folders = remote
            .get("folders")
            .and_then(Value::as_array)
            .map_or(0, Vec::len);
        return (remote.clone(), added_tabs, added_folders);
    };
    let Some(remote_obj) = remote.as_object() else {
        return (local.clone(), 0, 0);
    };

    let mut merged = local_obj.clone();
    let (folders, added_folders) = merge_array_by_id(
        local_obj.get("folders"),
        remote_obj.get("folders"),
        "updatedAt",
        None,
    );
    let (tabs, added_tabs) = merge_array_by_id(
        local_obj.get("tabs"),
        remote_obj.get("tabs"),
        "updatedAt",
        None,
    );
    merged.insert("folders".to_string(), Value::Array(folders));
    merged.insert("tabs".to_string(), Value::Array(tabs));
    (Value::Object(merged), added_tabs, added_folders)
}

fn item_id(val: &Value) -> Option<&str> {
    val.as_object()
        .and_then(|o| o.get("id"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}

fn timestamp_str<'a>(val: &'a Value, ts_key: &str) -> &'a str {
    val.as_object()
        .and_then(|o| {
            o.get(ts_key)
                .or_else(|| o.get("updatedAtIso"))
                .or_else(|| o.get("updatedAt"))
                .or_else(|| o.get("endedAtIso"))
                .or_else(|| o.get("startedAtIso"))
                .or_else(|| o.get("dateIso"))
                .or_else(|| o.get("createdAt"))
                .or_else(|| o.get("date"))
        })
        .and_then(Value::as_str)
        .unwrap_or("")
}

fn merge_tombstone_map(local: Option<&Value>, remote: Option<&Value>) -> HashMap<String, String> {
    let mut combined: HashMap<String, String> = HashMap::new();
    for source in [local, remote] {
        if let Some(obj) = source.and_then(Value::as_object) {
            for (k, v) in obj {
                if !k.is_empty()
                    && let Some(iso) = v.as_str()
                    && !iso.is_empty()
                {
                    let replace = combined
                        .get(k)
                        .is_none_or(|existing| iso > existing.as_str());
                    if replace {
                        combined.insert(k.clone(), iso.to_string());
                    }
                }
            }
        }
    }
    if combined.len() > MAX_SYNC_TOMBSTONES {
        let mut pairs: Vec<(String, String)> = combined.into_iter().collect();
        pairs.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        pairs.truncate(MAX_SYNC_TOMBSTONES);
        return pairs.into_iter().collect();
    }
    combined
}

fn tombstones_to_json_map(tombstones: &HashMap<String, String>) -> Map<String, Value> {
    let mut pairs: Vec<(&String, &String)> = tombstones.iter().collect();
    pairs.sort_by(|a, b| b.1.cmp(a.1).then_with(|| a.0.cmp(b.0)));
    let mut out = Map::new();
    for (k, v) in pairs {
        out.insert(k.clone(), Value::String(v.clone()));
    }
    out
}

fn effective_workout_ts(item: &Value) -> &str {
    if is_untouched_default_classic_routine(item) {
        DEFAULT_PRESET_SEED_UPDATED_AT
    } else {
        timestamp_str(item, "updatedAt")
    }
}

fn is_deleted_by_tombstone(
    item: &Value,
    ts_key: &str,
    tombstones: &HashMap<String, String>,
) -> bool {
    let Some(id) = item_id(item) else {
        return false;
    };
    let Some(deleted_iso) = tombstones.get(id) else {
        return false;
    };
    let item_ts = if ts_key == "updatedAt" && is_untouched_default_classic_routine(item) {
        DEFAULT_PRESET_SEED_UPDATED_AT
    } else {
        timestamp_str(item, ts_key)
    };
    deleted_iso.as_str() >= item_ts
}

/// Detects the factory-seeded `"My Classic Daily Routine"` before the user has customized its
/// name or exercise blocks, so a freshly installed second device never clobbers edited exercises.
fn is_untouched_default_classic_routine(val: &Value) -> bool {
    let Some(obj) = val.as_object() else {
        return false;
    };
    if obj.get("id").and_then(Value::as_str) != Some(DEFAULT_CLASSIC_PRESET_ID) {
        return false;
    }
    if obj.get("name").and_then(Value::as_str) != Some("My Classic Daily Routine") {
        return false;
    }
    let Some(blocks) = obj.get("blocks").and_then(Value::as_array) else {
        return false;
    };
    if blocks.len() != DEFAULT_CLASSIC_EXERCISE_IDS.len() {
        return false;
    }
    for (idx, blk) in blocks.iter().enumerate() {
        let Some(b) = blk.as_object() else {
            return false;
        };
        if b.get("exerciseId").and_then(Value::as_str) != Some(DEFAULT_CLASSIC_EXERCISE_IDS[idx]) {
            return false;
        }
        let dur_matches = b
            .get("durationMin")
            .and_then(Value::as_u64)
            .is_some_and(|d| d == DEFAULT_CLASSIC_DURATIONS[idx]);
        let bpm_matches = b
            .get("defaultBpm")
            .and_then(Value::as_u64)
            .is_none_or(|bpm| bpm == DEFAULT_CLASSIC_BPMS[idx]);
        let sub_matches = b
            .get("subdivision")
            .and_then(Value::as_u64)
            .is_none_or(|sub| sub == DEFAULT_CLASSIC_SUBDIVISIONS[idx]);
        if !dur_matches || !bpm_matches || !sub_matches {
            return false;
        }
        if b.get("widget").is_some_and(|v| !v.is_null())
            || b.get("updatedAt")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty())
            || b.get("notes")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.trim().is_empty())
            || b.get("tabId")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty())
            || b.get("tabBars")
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty())
        {
            return false;
        }
    }
    true
}

fn merge_array_by_id_with_tombstones(
    local: Option<&Value>,
    remote: Option<&Value>,
    ts_key: &str,
    cap: Option<usize>,
    tombstones: &HashMap<String, String>,
) -> (Vec<Value>, usize) {
    let mut by_id: HashMap<String, Value> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    if let Some(arr) = local.and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item_id(item)
                && !is_deleted_by_tombstone(item, ts_key, tombstones)
            {
                let id_owned = id.to_string();
                if !by_id.contains_key(&id_owned) {
                    order.push(id_owned.clone());
                }
                by_id.insert(id_owned, item.clone());
            }
        }
    }

    let mut added_count = 0usize;
    if let Some(arr) = remote.and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item_id(item)
                && !is_deleted_by_tombstone(item, ts_key, tombstones)
            {
                let id_owned = id.to_string();
                match by_id.get(&id_owned) {
                    None => {
                        added_count += 1;
                        order.push(id_owned.clone());
                        by_id.insert(id_owned, item.clone());
                    }
                    Some(existing) => {
                        if timestamp_str(item, ts_key) > timestamp_str(existing, ts_key) {
                            by_id.insert(id_owned, item.clone());
                        }
                    }
                }
            }
        }
    }

    let mut out: Vec<Value> = order
        .into_iter()
        .filter_map(|id| by_id.remove(&id))
        .collect();

    if let Some(limit) = cap {
        out.sort_by(|a, b| timestamp_str(b, ts_key).cmp(timestamp_str(a, ts_key)));
        if out.len() > limit {
            out.truncate(limit);
        }
    }

    (out, added_count)
}

fn merge_array_by_id(
    local: Option<&Value>,
    remote: Option<&Value>,
    ts_key: &str,
    cap: Option<usize>,
) -> (Vec<Value>, usize) {
    let mut by_id: HashMap<String, Value> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    let mut local_ids: HashSet<String> = HashSet::new();

    if let Some(arr) = local.and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item_id(item) {
                let id_owned = id.to_string();
                if local_ids.insert(id_owned.clone()) {
                    order.push(id_owned.clone());
                }
                by_id.insert(id_owned, item.clone());
            }
        }
    }

    let mut added_count = 0usize;
    if let Some(arr) = remote.and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item_id(item) {
                let id_owned = id.to_string();
                match by_id.get(&id_owned) {
                    None => {
                        added_count += 1;
                        order.push(id_owned.clone());
                        by_id.insert(id_owned, item.clone());
                    }
                    Some(existing) => {
                        let existing_ts = timestamp_str(existing, ts_key);
                        let remote_ts = timestamp_str(item, ts_key);
                        if remote_ts > existing_ts {
                            by_id.insert(id_owned, item.clone());
                        }
                    }
                }
            }
        }
    }

    let mut out: Vec<Value> = order
        .into_iter()
        .filter_map(|id| by_id.remove(&id))
        .collect();

    if let Some(limit) = cap {
        out.sort_by(|a, b| timestamp_str(b, ts_key).cmp(timestamp_str(a, ts_key)));
        if out.len() > limit {
            out.truncate(limit);
        }
    }

    (out, added_count)
}

fn sanitize_remote_rig(remote_rig: &Value, local_preset_path: Option<&Value>) -> Value {
    let Some(obj) = remote_rig.as_object() else {
        return remote_rig.clone();
    };
    let mut clean = obj.clone();
    clean.remove("externalPresetPath");
    if let Some(path_val) = local_preset_path {
        clean.insert("externalPresetPath".to_string(), path_val.clone());
    }
    Value::Object(clean)
}

fn merge_saved_rigs(local: Option<&Value>, remote: Option<&Value>) -> (Vec<Value>, usize) {
    let mut by_id: HashMap<String, Value> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    let mut local_ids: HashSet<String> = HashSet::new();

    if let Some(arr) = local.and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item_id(item) {
                let id_owned = id.to_string();
                if local_ids.insert(id_owned.clone()) {
                    order.push(id_owned.clone());
                }
                by_id.insert(id_owned, item.clone());
            }
        }
    }

    let mut added_count = 0usize;
    if let Some(arr) = remote.and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item_id(item) {
                let id_owned = id.to_string();
                match by_id.get(&id_owned) {
                    None => {
                        added_count += 1;
                        order.push(id_owned.clone());
                        by_id.insert(id_owned, sanitize_remote_rig(item, None));
                    }
                    Some(existing) => {
                        let existing_ts = timestamp_str(existing, "updatedAt");
                        let remote_ts = timestamp_str(item, "updatedAt");
                        if remote_ts > existing_ts {
                            let local_path = existing.get("externalPresetPath");
                            by_id.insert(id_owned, sanitize_remote_rig(item, local_path));
                        }
                    }
                }
            }
        }
    }

    let out = order
        .into_iter()
        .filter_map(|id| by_id.remove(&id))
        .collect();
    (out, added_count)
}

/// Merges two versions of the same routine when both sides were customized independently.
/// Keeps the winning routine's metadata and block ordering, merges shared blocks by `updatedAt`,
/// appends non-tombstoned blocks that have explicit `updatedAt` timestamps from the losing side
/// so concurrent exercise additions across Mac and iPhone never clobber each other, and merges
/// `deletedBlockIds` tombstones.
fn merge_two_workouts(local_w: &Value, remote_w: &Value) -> Value {
    let local_ts = effective_workout_ts(local_w);
    let remote_ts = effective_workout_ts(remote_w);
    let (winner, loser) = if remote_ts > local_ts {
        (remote_w, local_w)
    } else {
        (local_w, remote_w)
    };

    // If the loser is an untouched default classic preset, never pull its factory blocks back in.
    if is_untouched_default_classic_routine(loser) {
        return winner.clone();
    }

    let Some(mut out_obj) = winner.as_object().cloned() else {
        return winner.clone();
    };
    let Some(loser_obj) = loser.as_object() else {
        return winner.clone();
    };

    let deleted_blocks = merge_tombstone_map(
        out_obj.get("deletedBlockIds"),
        loser_obj.get("deletedBlockIds"),
    );

    let winner_blocks = out_obj
        .get("blocks")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let loser_blocks = loser_obj
        .get("blocks")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut loser_by_id: HashMap<String, Value> = HashMap::new();
    for blk in &loser_blocks {
        if let Some(id) = item_id(blk) {
            loser_by_id.insert(id.to_string(), blk.clone());
        }
    }

    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut merged_blocks: Vec<Value> = Vec::new();
    for blk in winner_blocks {
        if is_deleted_by_tombstone(&blk, "updatedAt", &deleted_blocks) {
            continue;
        }
        let Some(id) = item_id(&blk).map(str::to_string) else {
            merged_blocks.push(blk);
            continue;
        };
        seen_ids.insert(id.clone());
        if let Some(l_blk) = loser_by_id.get(&id)
            && !is_deleted_by_tombstone(l_blk, "updatedAt", &deleted_blocks)
            && timestamp_str(l_blk, "updatedAt") > timestamp_str(&blk, "updatedAt")
        {
            merged_blocks.push(l_blk.clone());
        } else {
            merged_blocks.push(blk);
        }
    }

    // Preserve concurrent exercise additions on the losing side when per-block timestamps exist
    // (avoid resurrecting blocks that were explicitly removed by an older client lacking tombstones).
    for blk in loser_blocks {
        let Some(id) = item_id(&blk) else {
            continue;
        };
        if seen_ids.contains(id) || is_deleted_by_tombstone(&blk, "updatedAt", &deleted_blocks) {
            continue;
        }
        if !timestamp_str(&blk, "updatedAt").is_empty() {
            seen_ids.insert(id.to_string());
            merged_blocks.push(blk);
        }
    }

    out_obj.insert("blocks".to_string(), Value::Array(merged_blocks));
    if !deleted_blocks.is_empty() {
        out_obj.insert(
            "deletedBlockIds".to_string(),
            Value::Object(tombstones_to_json_map(&deleted_blocks)),
        );
    }
    Value::Object(out_obj)
}

fn merge_workouts(
    local: Option<&Value>,
    remote: Option<&Value>,
    deleted_workouts: &HashMap<String, String>,
) -> (Vec<Value>, usize, usize, usize) {
    let mut by_id: HashMap<String, Value> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    let mut local_by_id: HashMap<String, Map<String, Value>> = HashMap::new();
    let mut remote_by_id: HashMap<String, Map<String, Value>> = HashMap::new();

    if let Some(arr) = local.and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item_id(item)
                && !is_deleted_by_tombstone(item, "updatedAt", deleted_workouts)
            {
                let id_owned = id.to_string();
                if let Some(obj) = item.as_object() {
                    local_by_id.insert(id_owned.clone(), obj.clone());
                }
                if !by_id.contains_key(&id_owned) {
                    order.push(id_owned.clone());
                }
                by_id.insert(id_owned, item.clone());
            }
        }
    }

    let mut added = 0usize;
    let mut updated = 0usize;
    if let Some(arr) = remote.and_then(Value::as_array) {
        for item in arr {
            if let Some(id) = item_id(item)
                && !is_deleted_by_tombstone(item, "updatedAt", deleted_workouts)
            {
                let id_owned = id.to_string();
                if let Some(obj) = item.as_object() {
                    remote_by_id.insert(id_owned.clone(), obj.clone());
                }
                match by_id.get(&id_owned) {
                    None => {
                        added += 1;
                        order.push(id_owned.clone());
                        by_id.insert(id_owned, item.clone());
                    }
                    Some(existing) => {
                        let merged_w = merge_two_workouts(existing, item);
                        if merged_w != *existing {
                            updated += 1;
                            by_id.insert(id_owned, merged_w);
                        }
                    }
                }
            }
        }
    }

    let mut items: Vec<Value> = order
        .into_iter()
        .filter_map(|id| by_id.remove(&id))
        .collect();

    let mut total_exercises = 0usize;
    for item in &mut items {
        let Some(id) = item_id(item).map(str::to_string) else {
            continue;
        };
        let l_plays = local_by_id
            .get(id.as_str())
            .and_then(|o| o.get("timesPlayed"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let r_plays = remote_by_id
            .get(id.as_str())
            .and_then(|o| o.get("timesPlayed"))
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let max_plays = l_plays.max(r_plays);
        let l_last = local_by_id
            .get(id.as_str())
            .and_then(|o| o.get("lastPlayedAt"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let r_last = remote_by_id
            .get(id.as_str())
            .and_then(|o| o.get("lastPlayedAt"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let best_last = if r_last > l_last { r_last } else { l_last };

        if let Some(obj) = item.as_object_mut() {
            if max_plays > 0 {
                obj.insert("timesPlayed".to_string(), Value::from(max_plays));
            }
            if !best_last.is_empty() {
                obj.insert("lastPlayedAt".to_string(), Value::from(best_last));
            }
            total_exercises += obj
                .get("blocks")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
        }
    }

    (items, added, updated, total_exercises)
}

fn merge_active_today_workout(
    merged: &mut Map<String, Value>,
    local_obj: &Map<String, Value>,
    remote_obj: &Map<String, Value>,
    merged_workouts: &[Value],
) {
    let valid_ids: HashSet<&str> = merged_workouts.iter().filter_map(item_id).collect();
    let local_ts = local_obj
        .get("activeTodayWorkoutUpdatedAt")
        .and_then(Value::as_str)
        .unwrap_or("");
    let remote_ts = remote_obj
        .get("activeTodayWorkoutUpdatedAt")
        .and_then(Value::as_str)
        .unwrap_or("");

    let local_raw = local_obj
        .get("activeTodayWorkoutId")
        .and_then(Value::as_str);
    let remote_raw = remote_obj
        .get("activeTodayWorkoutId")
        .and_then(Value::as_str);
    let local_valid = local_raw.filter(|id| valid_ids.contains(*id));
    let remote_valid = remote_raw.filter(|id| valid_ids.contains(*id));

    let chosen = match remote_ts.cmp(local_ts) {
        std::cmp::Ordering::Greater => {
            // Respect intentional clear when remote has a newer timestamp and omitted `activeTodayWorkoutId`.
            if remote_raw.is_none() {
                None
            } else {
                remote_valid.or(local_valid)
            }
        }
        std::cmp::Ordering::Less => {
            if local_raw.is_none() {
                None
            } else {
                local_valid.or(remote_valid)
            }
        }
        std::cmp::Ordering::Equal => local_valid.or(remote_valid),
    };

    if let Some(id) = chosen {
        merged.insert(
            "activeTodayWorkoutId".to_string(),
            Value::String(id.to_string()),
        );
    } else {
        merged.remove("activeTodayWorkoutId");
    }

    let best_ts = if remote_ts > local_ts {
        remote_ts
    } else {
        local_ts
    };
    if !best_ts.is_empty() {
        merged.insert(
            "activeTodayWorkoutUpdatedAt".to_string(),
            Value::String(best_ts.to_string()),
        );
    }
}

fn stage_rank(stage_id: &str) -> u32 {
    stage_id
        .strip_prefix("stage-")
        .and_then(|n| n.parse::<u32>().ok())
        .unwrap_or(0)
}

fn merge_active_stage_id(local: Option<&Value>, remote: Option<&Value>) -> Option<String> {
    let l = local.and_then(Value::as_str).unwrap_or("");
    let r = remote.and_then(Value::as_str).unwrap_or("");
    match (l.is_empty(), r.is_empty()) {
        (true, true) => None,
        (true, false) => Some(r.to_string()),
        (false, true) => Some(l.to_string()),
        (false, false) => {
            if stage_rank(r) > stage_rank(l) {
                Some(r.to_string())
            } else {
                Some(l.to_string())
            }
        }
    }
}

fn merge_fill_missing_map(local: Option<&Value>, remote: Option<&Value>) -> Map<String, Value> {
    let mut out = local
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(rem) = remote.and_then(Value::as_object) {
        for (k, v) in rem {
            out.entry(k.clone()).or_insert_with(|| v.clone());
        }
    }
    out
}

fn merge_stage_overrides(local: Option<&Value>, remote: Option<&Value>) -> Map<String, Value> {
    let mut out = local
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(rem) = remote.and_then(Value::as_object) {
        for (ex_id, r_val) in rem {
            match out.get_mut(ex_id).and_then(Value::as_object_mut) {
                None => {
                    out.insert(ex_id.clone(), r_val.clone());
                }
                Some(l_obj) => {
                    if let Some(r_obj) = r_val.as_object() {
                        for (k, v) in r_obj {
                            l_obj.entry(k.clone()).or_insert_with(|| v.clone());
                        }
                    }
                }
            }
        }
    }
    out
}

fn merge_string_set(local: Option<&Value>, remote: Option<&Value>) -> Vec<Value> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<Value> = Vec::new();
    for source in [local, remote] {
        if let Some(arr) = source.and_then(Value::as_array) {
            for val in arr {
                if let Some(s) = val.as_str()
                    && seen.insert(s.to_string())
                {
                    out.push(Value::String(s.to_string()));
                }
            }
        }
    }
    out
}

fn merge_max_number_map(local: Option<&Value>, remote: Option<&Value>) -> Map<String, Value> {
    let mut out = local
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(rem) = remote.and_then(Value::as_object) {
        for (k, v) in rem {
            let Some(rv) = v.as_f64().filter(|n| n.is_finite()) else {
                continue;
            };
            let lv = out.get(k).and_then(Value::as_f64).unwrap_or(0.0);
            if rv > lv || !out.contains_key(k) {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    out
}

fn status_rank(s: &str) -> u8 {
    match s {
        "mastered" => 3,
        "in-progress" | "learning" => 2,
        _ => 1,
    }
}

fn merge_song_progress(local: Option<&Value>, remote: Option<&Value>) -> Map<String, Value> {
    let mut out = local
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(rem) = remote.and_then(Value::as_object) {
        for (song_id, r_val) in rem {
            match out.get_mut(song_id).and_then(Value::as_object_mut) {
                None => {
                    out.insert(song_id.clone(), r_val.clone());
                }
                Some(l_obj) => {
                    if let Some(r_obj) = r_val.as_object() {
                        for key in ["rhythmStatus", "soloStatus"] {
                            let l_s = l_obj.get(key).and_then(Value::as_str).unwrap_or("");
                            let r_s = r_obj.get(key).and_then(Value::as_str).unwrap_or("");
                            if status_rank(r_s) > status_rank(l_s) {
                                l_obj.insert(key.to_string(), Value::String(r_s.to_string()));
                            }
                        }
                        for text_key in ["rhythmTab", "soloTab", "notes"] {
                            let l_empty = l_obj
                                .get(text_key)
                                .and_then(Value::as_str)
                                .is_none_or(|s| s.trim().is_empty());
                            if l_empty
                                && let Some(r_text) = r_obj
                                    .get(text_key)
                                    .and_then(Value::as_str)
                                    .filter(|s| !s.trim().is_empty())
                            {
                                l_obj.insert(
                                    text_key.to_string(),
                                    Value::String(r_text.to_string()),
                                );
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

fn merge_track_studio(local: Option<&Value>, remote: Option<&Value>) -> Option<Value> {
    let mut out = local
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let Some(rem) = remote.and_then(Value::as_object) else {
        return if out.is_empty() {
            None
        } else {
            Some(Value::Object(out))
        };
    };

    // Union map-based per-job preferences (remote fills missing jobs)
    for map_key in ["syncedTabOffsetByJobId", "syncedTabKeyByJobId"] {
        let mut combined = out
            .get(map_key)
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        if let Some(r_map) = rem.get(map_key).and_then(Value::as_object) {
            for (k, v) in r_map {
                combined.entry(k.clone()).or_insert_with(|| v.clone());
            }
        }
        out.insert(map_key.to_string(), Value::Object(combined));
    }

    // LWW-merge per-song mix presets (`trackMixByJobId`) by `updatedAt` so volume/speed/auto-balance syncs both ways
    let mut combined_mix = out
        .get("trackMixByJobId")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(r_mix) = rem.get("trackMixByJobId").and_then(Value::as_object) {
        for (job_id, r_preset) in r_mix {
            match combined_mix.get(job_id) {
                None => {
                    combined_mix.insert(job_id.clone(), r_preset.clone());
                }
                Some(l_preset) => {
                    if timestamp_str(r_preset, "updatedAt") > timestamp_str(l_preset, "updatedAt") {
                        combined_mix.insert(job_id.clone(), r_preset.clone());
                    }
                }
            }
        }
    }
    out.insert("trackMixByJobId".to_string(), Value::Object(combined_mix));

    // Deep-merge songPracticeByJobId markers & sections by id
    let mut practice_map = out
        .get("songPracticeByJobId")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(r_map) = rem.get("songPracticeByJobId").and_then(Value::as_object) {
        for (job_id, r_entry) in r_map {
            match practice_map.get_mut(job_id).and_then(Value::as_object_mut) {
                None => {
                    practice_map.insert(job_id.clone(), r_entry.clone());
                }
                Some(l_entry) => {
                    if let Some(r_obj) = r_entry.as_object() {
                        let (markers, _) = merge_array_by_id(
                            l_entry.get("markers"),
                            r_obj.get("markers"),
                            "updatedAt",
                            None,
                        );
                        let (sections, _) = merge_array_by_id(
                            l_entry.get("sections"),
                            r_obj.get("sections"),
                            "updatedAt",
                            None,
                        );
                        l_entry.insert("markers".to_string(), Value::Array(markers));
                        l_entry.insert("sections".to_string(), Value::Array(sections));
                    }
                }
            }
        }
    }
    out.insert(
        "songPracticeByJobId".to_string(),
        Value::Object(practice_map),
    );

    Some(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{merge_practice_documents, merge_tab_libraries};

    #[test]
    fn merges_statistics_two_way_without_losing_either_device() {
        let computer = json!({
            "version": 2,
            "leftHandedMode": false,
            "practiceActivities": [
                { "id": "act-mac-1", "endedAtIso": "2026-12-09T10:00:00Z", "durationSeconds": 600 },
                { "id": "act-shared", "endedAtIso": "2026-12-08T10:00:00Z", "durationSeconds": 300 }
            ],
            "bpmLogs": [
                { "id": "bpm-mac-1", "date": "2026-12-09", "bpm": 140 }
            ],
            "lastBpmByExercise": { "gallop": 140, "legato": 110 }
        });

        let iphone = json!({
            "version": 2,
            "leftHandedMode": true,
            "practiceActivities": [
                { "id": "act-ios-1", "endedAtIso": "2026-12-10T11:00:00Z", "durationSeconds": 420 },
                { "id": "act-shared", "endedAtIso": "2026-12-08T10:00:00Z", "durationSeconds": 300 }
            ],
            "bpmLogs": [
                { "id": "bpm-ios-1", "date": "2026-12-10", "bpm": 152 }
            ],
            "lastBpmByExercise": { "gallop": 152, "caged": 95 }
        });

        let (merged, summary) = merge_practice_documents(&computer, &iphone);
        assert_eq!(summary.added_activities, 1);
        assert_eq!(summary.total_activities, 3);
        assert_eq!(summary.added_bpm_logs, 1);
        // Local device preference preserved
        assert_eq!(merged["leftHandedMode"], json!(false));
        // Newest activity sorted first
        assert_eq!(merged["practiceActivities"][0]["id"], json!("act-ios-1"));
        assert_eq!(merged["practiceActivities"][1]["id"], json!("act-mac-1"));
        assert_eq!(merged["lastBpmByExercise"]["gallop"], json!(152));
        assert_eq!(merged["lastBpmByExercise"]["legato"], json!(110));
        assert_eq!(merged["lastBpmByExercise"]["caged"], json!(95));
    }

    #[test]
    fn merges_tab_libraries_using_lww_timestamps() {
        let local = json!({
            "version": 1,
            "folders": [{ "id": "f1", "name": "Old Name", "updatedAt": "2026-12-01T00:00:00Z" }],
            "tabs": [{ "id": "t1", "title": "Riff A", "updatedAt": "2026-12-05T00:00:00Z" }]
        });
        let remote = json!({
            "version": 1,
            "folders": [
                { "id": "f1", "name": "Renamed on Phone", "updatedAt": "2026-12-10T00:00:00Z" },
                { "id": "f2", "name": "Phone Folder", "updatedAt": "2026-12-10T01:00:00Z" }
            ],
            "tabs": [
                { "id": "t1", "title": "Stale Title", "updatedAt": "2026-12-02T00:00:00Z" },
                { "id": "t2", "title": "Phone Riff", "updatedAt": "2026-12-10T02:00:00Z" }
            ]
        });

        let (merged, added_tabs, added_folders) = merge_tab_libraries(&local, &remote);
        assert_eq!(added_tabs, 1);
        assert_eq!(added_folders, 1);
        assert_eq!(merged["folders"][0]["name"], json!("Renamed on Phone"));
        assert_eq!(merged["tabs"][0]["title"], json!("Riff A"));
        assert_eq!(merged["tabs"][1]["title"], json!("Phone Riff"));
    }

    #[test]
    fn merges_saved_rigs_stripping_remote_external_preset_paths_while_preserving_local() {
        let local = json!({
            "savedRigs": [
                {
                    "id": "rig-shared",
                    "name": "Old Rig",
                    "updatedAt": "2026-12-01T00:00:00Z",
                    "externalPresetPath": "/local/device/shared.json"
                }
            ]
        });
        let remote = json!({
            "savedRigs": [
                {
                    "id": "rig-shared",
                    "name": "Updated Rig",
                    "updatedAt": "2026-12-10T00:00:00Z",
                    "externalPresetPath": "/remote/mac/shared.json"
                },
                {
                    "id": "rig-desktop-only",
                    "name": "TONE3000 5150",
                    "updatedAt": "2026-12-10T01:00:00Z",
                    "externalPresetPath": "/remote/mac/5150.json"
                }
            ]
        });

        let (merged, summary) = merge_practice_documents(&local, &remote);
        assert_eq!(summary.added_rigs, 1);
        let rigs = merged["savedRigs"].as_array().expect("savedRigs array");
        assert_eq!(rigs.len(), 2);
        assert_eq!(rigs[0]["name"], json!("Updated Rig"));
        assert_eq!(
            rigs[0]["externalPresetPath"],
            json!("/local/device/shared.json")
        );
        assert_eq!(rigs[1]["id"], json!("rig-desktop-only"));
        assert!(rigs[1].get("externalPresetPath").is_none());
    }

    #[test]
    fn untouched_default_classic_routine_never_overwrites_customized_exercises() {
        // Simulates Desktop with customized exercises saved last week vs fresh iPhone install today
        let fresh_iphone = json!({
            "version": 2,
            "customWorkouts": [
                {
                    "id": "preset-classic-daily",
                    "name": "My Classic Daily Routine",
                    "updatedAt": "2026-12-10T23:00:00Z",
                    "blocks": [
                        { "id": "b1", "exerciseId": "warmup-caged-eminor", "durationMin": 10 },
                        { "id": "b2", "exerciseId": "tech-nwobhm-gallop", "durationMin": 10 },
                        { "id": "b3", "exerciseId": "tech-gshape-legato", "durationMin": 10 },
                        { "id": "b4", "exerciseId": "tech-unison-bends", "durationMin": 10 },
                        { "id": "b5", "exerciseId": "song-seek-and-destroy-rhythm", "durationMin": 15 }
                    ]
                }
            ]
        });
        let customized_mac = json!({
            "version": 2,
            "customWorkouts": [
                {
                    "id": "preset-classic-daily",
                    "name": "My Classic Daily Routine",
                    "updatedAt": "2026-12-05T10:00:00Z",
                    "blocks": [
                        { "id": "b1", "exerciseId": "warmup-caged-eminor", "durationMin": 10 },
                        { "id": "b-custom", "exerciseId": "widget-gallop", "title": "16th Gallop", "durationMin": 12, "widget": { "type": "gallop", "patternId": "gallop-e", "bpm": 155 } }
                    ]
                }
            ]
        });

        // Merging Mac into fresh iPhone must pull Mac's customized exercises and count `updated_workouts = 1`
        let (merged_on_iphone, summary_iphone) =
            merge_practice_documents(&fresh_iphone, &customized_mac);
        assert_eq!(summary_iphone.added_workouts, 0);
        assert_eq!(summary_iphone.updated_workouts, 1);
        assert_eq!(summary_iphone.total_workouts, 1);
        assert_eq!(summary_iphone.total_routine_exercises, 2);
        assert_eq!(
            merged_on_iphone["customWorkouts"][0]["blocks"][1]["id"],
            json!("b-custom")
        );

        // Merging fresh iPhone into Mac must KEEP Mac's customized exercises (never clobber them!)
        let (merged_on_mac, summary_mac) = merge_practice_documents(&customized_mac, &fresh_iphone);
        assert_eq!(summary_mac.updated_workouts, 0);
        assert_eq!(summary_mac.total_routine_exercises, 2);
        assert_eq!(
            merged_on_mac["customWorkouts"][0]["blocks"][1]["id"],
            json!("b-custom")
        );
    }

    #[test]
    fn propagates_routine_deletions_active_today_selection_and_date_iso_logs() {
        let local = json!({
            "version": 2,
            "activeStageId": "stage-1",
            "activeTodayWorkoutId": "w-keep",
            "activeTodayWorkoutUpdatedAt": "2026-12-08T10:00:00Z",
            "customWorkouts": [
                { "id": "w-keep", "name": "Keep Me", "updatedAt": "2026-12-08T10:00:00Z", "blocks": [{ "id": "e1" }] },
                { "id": "w-deleted", "name": "Old Routine", "updatedAt": "2026-12-07T10:00:00Z", "blocks": [] }
            ],
            "bpmLogs": [
                { "id": "bpm-1", "exerciseId": "gallop", "bpm": 130, "dateIso": "2026-12-08T10:00:00Z" }
            ],
            "sessions": [
                { "id": "sess-1", "workoutId": "w-keep", "dateIso": "2026-12-08T11:00:00Z" }
            ],
            "songProgress": {
                "seek": { "rhythmStatus": "learning", "soloStatus": "not-started" }
            },
            "trackStudio": {
                "trackMixByJobId": {
                    "job-1": { "masterVolume": 0.9, "updatedAt": "2026-12-08T10:00:00Z", "stemVolumes": {} }
                }
            }
        });
        let remote = json!({
            "version": 2,
            "activeStageId": "stage-3",
            "activeTodayWorkoutId": "w-new",
            "activeTodayWorkoutUpdatedAt": "2026-12-10T12:00:00Z",
            "deletedWorkoutIds": {
                "w-deleted": "2026-12-09T10:00:00Z"
            },
            "customWorkouts": [
                {
                    "id": "w-new",
                    "name": "Shred Builder",
                    "updatedAt": "2026-12-10T12:00:00Z",
                    "blocks": [{ "id": "e2" }, { "id": "e3" }]
                }
            ],
            "bpmLogs": [
                { "id": "bpm-2", "exerciseId": "gallop", "bpm": 150, "dateIso": "2026-12-10T12:00:00Z" }
            ],
            "sessions": [
                { "id": "sess-2", "workoutId": "w-new", "dateIso": "2026-12-10T12:30:00Z" }
            ],
            "stageOverrides": {
                "warmup-caged": { "defaultBpm": 145 }
            },
            "songProgress": {
                "seek": { "rhythmStatus": "mastered", "soloStatus": "learning", "notes": "Downpick intro" }
            },
            "trackStudio": {
                "trackMixByJobId": {
                    "job-1": { "masterVolume": 0.65, "autoBalance": true, "updatedAt": "2026-12-10T12:00:00Z", "stemVolumes": {} }
                }
            }
        });

        let (merged, summary) = merge_practice_documents(&local, &remote);
        assert_eq!(summary.added_workouts, 1);
        assert_eq!(summary.total_workouts, 2);
        assert_eq!(summary.total_routine_exercises, 3);
        assert_eq!(summary.added_bpm_logs, 1);
        assert_eq!(summary.added_sessions, 1);
        assert_eq!(merged["activeStageId"], json!("stage-3"));
        assert_eq!(merged["activeTodayWorkoutId"], json!("w-new"));
        // Newest bpmLog & session sorted first using `dateIso`
        assert_eq!(merged["bpmLogs"][0]["id"], json!("bpm-2"));
        assert_eq!(merged["sessions"][0]["id"], json!("sess-2"));
        // Deleted routine stays deleted
        let ids: Vec<&str> = merged["customWorkouts"]
            .as_array()
            .expect("customWorkouts")
            .iter()
            .filter_map(|w| w.get("id").and_then(serde_json::Value::as_str))
            .collect();
        assert_eq!(ids, vec!["w-keep", "w-new"]);
        // Stage overrides, song notes, and song mix LWW preserved
        assert_eq!(
            merged["stageOverrides"]["warmup-caged"]["defaultBpm"],
            json!(145)
        );
        assert_eq!(
            merged["songProgress"]["seek"]["notes"],
            json!("Downpick intro")
        );
        assert_eq!(
            merged["songProgress"]["seek"]["rhythmStatus"],
            json!("mastered")
        );
        assert_eq!(
            merged["trackStudio"]["trackMixByJobId"]["job-1"]["masterVolume"],
            json!(0.65)
        );
    }

    #[test]
    fn merges_concurrent_exercise_blocks_within_same_routine_and_sanitizes_null_local() {
        let mac = json!({
            "version": 2,
            "leftHandedMode": true,
            "customWorkouts": [
                {
                    "id": "routine-shared",
                    "name": "Daily Shred",
                    "updatedAt": "2026-12-10T10:00:00Z",
                    "blocks": [
                        { "id": "blk-1", "title": "CAGED", "updatedAt": "2026-12-10T09:00:00Z" },
                        { "id": "blk-mac", "title": "Gallop 16ths", "updatedAt": "2026-12-10T10:00:00Z" }
                    ]
                }
            ],
            "savedRigs": [
                {
                    "id": "rig-1",
                    "name": "5150",
                    "updatedAt": "2026-12-10T10:00:00Z",
                    "externalPresetPath": "/Users/mac/5150.json"
                }
            ]
        });
        let iphone = json!({
            "version": 2,
            "customWorkouts": [
                {
                    "id": "routine-shared",
                    "name": "Daily Shred",
                    "updatedAt": "2026-12-10T10:05:00Z",
                    "blocks": [
                        { "id": "blk-1", "title": "CAGED", "updatedAt": "2026-12-10T09:00:00Z" },
                        { "id": "blk-ios", "title": "Bend Intonation", "updatedAt": "2026-12-10T10:05:00Z" }
                    ]
                }
            ]
        });

        // Both Mac's `blk-mac` and iPhone's `blk-ios` survive concurrent edits to the same routine
        let (merged, summary) = merge_practice_documents(&mac, &iphone);
        assert_eq!(summary.updated_workouts, 1);
        assert_eq!(summary.total_routine_exercises, 3);
        let blk_ids: Vec<&str> = merged["customWorkouts"][0]["blocks"]
            .as_array()
            .expect("blocks")
            .iter()
            .filter_map(|b| b.get("id").and_then(serde_json::Value::as_str))
            .collect();
        assert_eq!(blk_ids, vec!["blk-1", "blk-ios", "blk-mac"]);

        // Merging into a brand-new device (`local = null`) still sanitizes rigs and counts summary
        let (fresh_merged, fresh_summary) =
            merge_practice_documents(&serde_json::Value::Null, &mac);
        assert_eq!(fresh_summary.added_workouts, 1);
        assert_eq!(fresh_summary.added_rigs, 1);
        assert_eq!(fresh_summary.total_routine_exercises, 2);
        assert!(
            fresh_merged["savedRigs"][0]
                .get("externalPresetPath")
                .is_none()
        );
        assert!(fresh_merged.get("leftHandedMode").is_none());
    }
}
