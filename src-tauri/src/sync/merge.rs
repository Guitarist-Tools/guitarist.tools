//! Pure, deterministic two-way merge logic for `practice.json` and `tab-library.json`.
//!
//! Ensures statistics (`practiceActivities`, `bpmLogs`, `sessions`), routines (`customWorkouts`),
//! saved rigs (`savedRigs`), chord sequences (`chordSequences`), tabs (`tabs`, `folders`), and
//! song markers merge cleanly between Desktop and Mobile without ever overwriting progress from
//! the other device.

use std::collections::{HashMap, HashSet};

use serde::Serialize;
use serde_json::{Map, Value};

const MAX_LOG_HISTORY: usize = 5_000;

/// Summary counts returned after merging two devices' practice and tab libraries.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncMergeSummary {
    pub added_activities: usize,
    pub total_activities: usize,
    pub added_bpm_logs: usize,
    pub added_sessions: usize,
    pub added_workouts: usize,
    pub added_tabs: usize,
    pub added_folders: usize,
    pub added_rigs: usize,
    pub added_rig_assets: usize,
    pub added_chord_sequences: usize,
}

/// Merges a `local` and `remote` `practice.json` document into a single unified document.
///
/// Device-local UI/audio preferences (`workspaceMode`, `leftHandedMode`, `guitarTuning`, `locale`)
/// remain anchored to `local`, while all progress, statistics, routines, rigs, chord sequences,
/// and song markers are unioned / LWW-merged so both devices end up with complete combined history.
pub fn merge_practice_documents(local: &Value, remote: &Value) -> (Value, SyncMergeSummary) {
    let mut summary = SyncMergeSummary::default();
    let Some(local_obj) = local.as_object() else {
        return (remote.clone(), summary);
    };
    let Some(remote_obj) = remote.as_object() else {
        return (local.clone(), summary);
    };

    let mut merged = local_obj.clone();

    // 1. Practice Activities (Statistics) — union by `id`, sorted newest-first
    let (activities, added_act) = merge_array_by_id(
        local_obj.get("practiceActivities"),
        remote_obj.get("practiceActivities"),
        "endedAtIso",
        Some(MAX_LOG_HISTORY),
    );
    summary.added_activities = added_act;
    summary.total_activities = activities.len();
    merged.insert("practiceActivities".to_string(), Value::Array(activities));

    // 2. BPM Logs — union by `id`
    let (bpm_logs, added_bpm) = merge_array_by_id(
        local_obj.get("bpmLogs"),
        remote_obj.get("bpmLogs"),
        "date",
        Some(MAX_LOG_HISTORY),
    );
    summary.added_bpm_logs = added_bpm;
    merged.insert("bpmLogs".to_string(), Value::Array(bpm_logs));

    // 3. Sessions — union by `id`
    let (sessions, added_sess) = merge_array_by_id(
        local_obj.get("sessions"),
        remote_obj.get("sessions"),
        "date",
        Some(MAX_LOG_HISTORY),
    );
    summary.added_sessions = added_sess;
    merged.insert("sessions".to_string(), Value::Array(sessions));

    // 4. Custom Workouts / Routines — LWW by `updatedAt` with max(timesPlayed)
    let (workouts, added_workouts) = merge_workouts(
        local_obj.get("customWorkouts"),
        remote_obj.get("customWorkouts"),
    );
    summary.added_workouts = added_workouts;
    merged.insert("customWorkouts".to_string(), Value::Array(workouts));

    // 5. Saved Rigs — LWW by `updatedAt`, stripping remote device-local `externalPresetPath`
    let (rigs, added_rigs) =
        merge_saved_rigs(local_obj.get("savedRigs"), remote_obj.get("savedRigs"));
    summary.added_rigs = added_rigs;
    merged.insert("savedRigs".to_string(), Value::Array(rigs));

    // 6. Chord Sequences — LWW by `updatedAt`
    let (chords, added_chords) = merge_array_by_id(
        local_obj.get("chordSequences"),
        remote_obj.get("chordSequences"),
        "updatedAt",
        None,
    );
    summary.added_chord_sequences = added_chords;
    merged.insert("chordSequences".to_string(), Value::Array(chords));

    // 7. Legacy uploaded tabSongs — union by `id`
    let (tab_songs, _) = merge_array_by_id(
        local_obj.get("tabSongs"),
        remote_obj.get("tabSongs"),
        "createdAt",
        None,
    );
    merged.insert("tabSongs".to_string(), Value::Array(tab_songs));

    // 8. Graduated curriculum stages — set union
    merged.insert(
        "graduatedStageIds".to_string(),
        Value::Array(merge_string_set(
            local_obj.get("graduatedStageIds"),
            remote_obj.get("graduatedStageIds"),
        )),
    );

    // 9. Personal-best BPM map — per-key max
    merged.insert(
        "lastBpmByExercise".to_string(),
        Value::Object(merge_max_number_map(
            local_obj.get("lastBpmByExercise"),
            remote_obj.get("lastBpmByExercise"),
        )),
    );

    // 10. Song ladder progress — highest status wins
    merged.insert(
        "songProgress".to_string(),
        Value::Object(merge_song_progress(
            local_obj.get("songProgress"),
            remote_obj.get("songProgress"),
        )),
    );

    // 11. Track Studio markers/sections & mix presets
    if let Some(merged_ts) =
        merge_track_studio(local_obj.get("trackStudio"), remote_obj.get("trackStudio"))
    {
        merged.insert("trackStudio".to_string(), merged_ts);
    }

    (Value::Object(merged), summary)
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
                .or_else(|| o.get("createdAt"))
                .or_else(|| o.get("date"))
        })
        .and_then(Value::as_str)
        .unwrap_or("")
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

fn merge_workouts(local: Option<&Value>, remote: Option<&Value>) -> (Vec<Value>, usize) {
    let (mut items, added) = merge_array_by_id(local, remote, "updatedAt", None);
    let mut remote_by_id: HashMap<&str, &Map<String, Value>> = HashMap::new();
    if let Some(arr) = remote.and_then(Value::as_array) {
        for item in arr {
            if let (Some(id), Some(obj)) = (item_id(item), item.as_object()) {
                remote_by_id.insert(id, obj);
            }
        }
    }
    let mut local_by_id: HashMap<&str, &Map<String, Value>> = HashMap::new();
    if let Some(arr) = local.and_then(Value::as_array) {
        for item in arr {
            if let (Some(id), Some(obj)) = (item_id(item), item.as_object()) {
                local_by_id.insert(id, obj);
            }
        }
    }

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
        }
    }

    (items, added)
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
            let rv = v.as_f64().unwrap_or(0.0);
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
    for map_key in [
        "syncedTabOffsetByJobId",
        "syncedTabKeyByJobId",
        "trackMixByJobId",
    ] {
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
}
