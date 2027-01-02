//! Pure, deterministic two-way merge logic for `practice.json` and `tab-library.json`.
//!
//! Ensures statistics (`practiceActivities`, `bpmLogs`, `sessions`), routines (`customWorkouts`),
//! exercises (library, visibility, organization and notes), rigs, chord sequences, tabs, folders
//! and song markers merge cleanly between Desktop and Mobile.

use std::collections::{HashMap, HashSet};

use rig_core::metronome::ClickSound;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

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
    pub changed_tab_practice: usize,
    pub added_folders: usize,
    pub added_rigs: usize,
    pub added_rig_assets: usize,
    pub added_chord_sequences: usize,
    pub changed_exercises: usize,
    pub changed_saved_tunings: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub saved_tuning_limit: Option<usize>,
    pub changed_instrument_preferences: bool,
    pub instrument_sync_unavailable: bool,
}

/// Merges a `local` and `remote` `practice.json` document into a single unified document.
///
/// Library data (including saved tunings) always merges. Appearance, audio and other
/// preferences stay local. Instrument settings are negotiated separately by paired peers.
pub fn merge_practice_documents(local: &Value, remote: &Value) -> (Value, SyncMergeSummary) {
    let mut summary = SyncMergeSummary::default();
    let mut merged_document = local.clone();
    crate::storage::strip_provider_keys(&mut merged_document);
    let Some(remote_obj) = remote.as_object() else {
        return (merged_document, summary);
    };
    let empty_local = Map::new();
    let local_obj = local.as_object().unwrap_or(&empty_local);

    let mut merged = match merged_document {
        Value::Object(fields) => fields,
        _ => Map::new(),
    };
    if !merged.contains_key("version")
        && let Some(ver) = remote_obj.get("version")
    {
        merged.insert("version".to_string(), ver.clone());
    }

    merge_logs_and_activities(&mut merged, local_obj, remote_obj, &mut summary);
    merge_routines_section(&mut merged, local_obj, remote_obj, &mut summary);
    merge_library_and_progress(&mut merged, local_obj, remote_obj, &mut summary);
    match super::saved_tunings::merge_saved_tunings(&mut merged, local_obj, remote_obj) {
        Ok(changed) => summary.changed_saved_tunings = changed,
        Err(limit) => summary.saved_tuning_limit = Some(limit),
    }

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
    let mut changed = HashSet::new();
    for field in [
        ExerciseField::Library,
        ExerciseField::Visibility,
        ExerciseField::Organization,
        ExerciseField::Notes,
    ] {
        let key = match field {
            ExerciseField::Library => "exerciseLibrary",
            ExerciseField::Visibility => "exerciseVisibility",
            ExerciseField::Organization => "exerciseOrganization",
            ExerciseField::Notes => "exerciseNotes",
        };
        let records =
            merge_exercise_revisions(local_obj.get(key), remote_obj.get(key), field, &mut changed);
        merged.insert(key.to_string(), Value::Array(records));
    }
    let studies = merge_studies(
        local_obj.get("studies"),
        remote_obj.get("studies"),
        &mut changed,
    );
    merged.insert("studies".to_string(), Value::Array(studies));
    summary.changed_exercises = changed.len();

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

    let key = "tabPracticeById";
    if local_obj.contains_key(key) || remote_obj.contains_key(key) {
        merged.insert(
            key.to_string(),
            Value::Object(merge_tab_practice(
                local_obj.get(key),
                remote_obj.get(key),
                &mut summary.changed_tab_practice,
            )),
        );
    }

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
    merge_roadmaps_and_section_plans(merged, local_obj, remote_obj);
}

fn merge_roadmaps_and_section_plans(
    merged: &mut Map<String, Value>,
    local_obj: &Map<String, Value>,
    remote_obj: &Map<String, Value>,
) {
    let (roadmaps, _) = merge_array_by_id(
        local_obj.get("practiceRoadmaps"),
        remote_obj.get("practiceRoadmaps"),
        "updatedAtIso",
        None,
    );
    if !roadmaps.is_empty() {
        merged.insert("practiceRoadmaps".to_string(), Value::Array(roadmaps));
    }
    let local_rm_ts = local_obj
        .get("activeRoadmapUpdatedAt")
        .and_then(Value::as_str)
        .unwrap_or("");
    let remote_rm_ts = remote_obj
        .get("activeRoadmapUpdatedAt")
        .and_then(Value::as_str)
        .unwrap_or("");
    if remote_rm_ts > local_rm_ts {
        if let Some(id) = remote_obj.get("activeRoadmapId") {
            merged.insert("activeRoadmapId".to_string(), id.clone());
        } else {
            merged.remove("activeRoadmapId");
        }
        merged.insert(
            "activeRoadmapUpdatedAt".to_string(),
            Value::String(remote_rm_ts.to_string()),
        );
    }
    if let Some(plans) = merge_song_section_plans(
        local_obj.get("songSectionPlans"),
        remote_obj.get("songSectionPlans"),
    ) {
        merged.insert("songSectionPlans".to_string(), Value::Object(plans));
    }
}

fn merge_song_section_plans(
    local: Option<&Value>,
    remote: Option<&Value>,
) -> Option<Map<String, Value>> {
    let mut out = local
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(rem_map) = remote.and_then(Value::as_object) {
        for (key, rem_val) in rem_map {
            let replace = out.get(key).is_none_or(|loc_val| {
                timestamp_str(rem_val, "updatedAtIso") > timestamp_str(loc_val, "updatedAtIso")
            });
            if replace {
                out.insert(key.clone(), rem_val.clone());
            }
        }
    }
    if out.is_empty() { None } else { Some(out) }
}

// A simultaneous reset wins. Otherwise compare sorted JSON in JavaScript UTF-16 order.
fn compare_resettable_json(a: &Value, b: &Value) -> std::cmp::Ordering {
    a.is_null().cmp(&b.is_null()).then_with(|| {
        if a == b {
            return std::cmp::Ordering::Equal;
        }
        let sorted = |v: &Value| {
            let mut copy = v.clone();
            copy.sort_all_objects();
            copy.to_string()
        };
        sorted(a).encode_utf16().cmp(sorted(b).encode_utf16())
    })
}

// Match Number.isInteger and the reader's bounds, including JSON numbers such as 75.0.
fn practice_integer(raw: &Value, min: u16, max: u16) -> Option<u16> {
    let n = raw.as_f64()?;
    if n.fract() != 0.0 || !(f64::from(min)..=f64::from(max)).contains(&n) {
        return None;
    }
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "Integral value checked against u16 bounds above"
    )]
    Some(n as u16)
}

fn pulse_key(key: &str) -> Option<u16> {
    let n = key.parse::<u16>().ok()?;
    (n.to_string() == key).then_some(n)
}

fn reader_meter(meter: &str) -> Option<(u16, u16)> {
    let (beats, unit) = meter.split_once('/')?;
    match (pulse_key(beats)?, pulse_key(unit)?) {
        pair @ (1..=128, 1 | 2 | 4 | 8 | 16 | 32) => Some(pair),
        _ => None,
    }
}

fn reader_groups(meter: &str, raw: &Value) -> Option<Value> {
    let (mut remaining, _) = reader_meter(meter)?;
    let mut groups = Vec::new();
    for size in raw.as_array()? {
        let beats = practice_integer(size, 1, remaining)?;
        remaining -= beats;
        groups.push(Value::from(beats));
    }
    (remaining == 0).then_some(Value::Array(groups))
}

fn valid_pulse_overrides(meter: &str, dots: &Value) -> bool {
    let Some((beats, unit)) = reader_meter(meter) else {
        return false;
    };
    let bar_ticks = beats * 96 / unit;
    dots.as_object().is_some_and(|dots| {
        dots.iter().all(|(tick, state)| {
            pulse_key(tick).is_some_and(|tick| tick < bar_ticks)
                && matches!(state.as_str(), Some("off" | "normal" | "accent" | "on"))
        })
    })
}

fn reader_pattern(raw: &Value) -> Option<Value> {
    let sound = raw.get("sound")?.as_str()?;
    let note = raw.get("note")?.as_str()?;
    let accent = raw.get("accent")?;
    let overrides = raw.get("overrides")?.as_object()?;
    if ClickSound::from_web_key(sound).is_none()
        || !matches!(
            note,
            "beat"
                | "half"
                | "dotted-quarter"
                | "quarter"
                | "dotted-eighth"
                | "eighth"
                | "dotted-sixteenth"
                | "eighth-triplet"
                | "sixteenth"
                | "sixteenth-triplet"
        )
        || !overrides
            .iter()
            .all(|(meter, dots)| valid_pulse_overrides(meter, dots))
    {
        return None;
    }
    let accent = match accent.as_str() {
        Some("group" | "bar" | "none") => accent.clone(),
        _ => Value::from(practice_integer(accent, 1, 6)?),
    };
    let mut pattern =
        json!({ "sound": sound, "note": note, "accent": accent, "overrides": overrides });
    if let Some(key) = raw.get("accentSound") {
        let voice = ClickSound::from_web_key(key.as_str()?)?;
        pattern["accentSound"] = json!(voice.web_key());
    }
    Some(pattern)
}

fn reader_loop_range(raw: &Value) -> Option<Value> {
    let start_bar = practice_integer(&raw["startBar"], 0, 10_000)?;
    let end_bar = practice_integer(&raw["endBar"], start_bar, 10_000)?;
    let start_step = practice_integer(&raw["startStep"], 0, 4096)?;
    let end_step = practice_integer(&raw["endStep"], 0, 4096)?;
    if end_bar == start_bar && end_step < start_step {
        return None;
    }
    Some(json!({
        "startBar": start_bar,
        "startStep": start_step,
        "endBar": end_bar,
        "endStep": end_step
    }))
}

fn reader_ramp(raw: &Value) -> Option<Value> {
    let start_bpm = practice_integer(&raw["startBpm"], 20, 399)?;
    let target_bpm = practice_integer(&raw["targetBpm"], start_bpm + 1, 400)?;
    let step_bpm = practice_integer(&raw["stepBpm"], 1, 380)?;
    let every = practice_integer(&raw["every"], 1, 32)?;
    let unit @ ("bars" | "loops") = raw["unit"].as_str()? else {
        return None;
    };
    Some(json!({
        "startBpm": start_bpm,
        "targetBpm": target_bpm,
        "stepBpm": step_bpm,
        "every": every,
        "unit": unit
    }))
}

// Normalize before comparing revisions. The frontend discards rows with no usable settings.
fn reader_settings(raw: &Value) -> Option<Value> {
    if raw.is_null() {
        return Some(Value::Null);
    }
    let mut clean = Map::new();
    for key in ["click", "backing", "loop", "countInOnLoop"] {
        if let Some(flag) = raw[key].as_bool() {
            clean.insert(key.to_owned(), Value::Bool(flag));
        }
    }
    if let Some(view @ ("tab" | "staff" | "both")) = raw["scoreView"].as_str() {
        clean.insert("scoreView".to_owned(), Value::from(view));
    }
    if let Some(rig) = raw["playbackRig"].as_str()
        && (matches!(rig, "global" | "clean")
            || rig
                .strip_prefix("preset:")
                .is_some_and(|id| !id.trim().is_empty()))
    {
        clean.insert("playbackRig".to_owned(), Value::from(rig));
    }
    for (key, min, max) in [("countIn", 0, 8), ("bpm", 20, 400), ("speed", 25, 150)] {
        if let Some(n) = practice_integer(&raw[key], min, max) {
            clean.insert(key.to_owned(), Value::from(n));
        }
    }
    if let Some(ranges) = raw["loopRangeByTrack"].as_object() {
        let mut valid_ranges = Map::new();
        for (track_id, range) in ranges {
            if valid_ranges.len() >= 64 {
                break;
            }
            if track_id.trim().is_empty()
                || matches!(track_id.as_str(), "__proto__" | "constructor" | "prototype")
            {
                continue;
            }
            if let Some(clean_range) = reader_loop_range(range) {
                valid_ranges.insert(track_id.clone(), clean_range);
            }
        }
        if !valid_ranges.is_empty() {
            clean.insert("loopRangeByTrack".to_owned(), Value::Object(valid_ranges));
        }
    }
    if let Some(ramp) = reader_ramp(&raw["ramp"]) {
        clean.insert("ramp".to_owned(), ramp);
    }
    if let Some(pattern) = reader_pattern(&raw["metronome"]) {
        clean.insert("metronome".to_owned(), pattern);
    }
    if let Some(meters) = raw["groupsByMeter"].as_object() {
        let mut groups = Map::new();
        for (meter, sizes) in meters {
            if let Some(valid) = reader_groups(meter, sizes) {
                groups.insert(meter.clone(), valid);
            }
        }
        if !groups.is_empty() {
            clean.insert("groupsByMeter".to_owned(), Value::Object(groups));
        }
    }
    if let Some(notes) = raw["notes"].as_str()
        && !notes.is_empty()
        && notes.encode_utf16().count() <= 4_000
    {
        clean.insert("notes".to_owned(), Value::from(notes));
    }
    (!clean.is_empty()).then_some(Value::Object(clean))
}

/// Reader settings have their own clock. Practicing must never advance the score's timestamp.
fn merge_tab_practice(
    local: Option<&Value>,
    remote: Option<&Value>,
    changed: &mut usize,
) -> Map<String, Value> {
    let mut records: HashMap<&str, (i64, Value)> = HashMap::new();
    for (source, incoming) in [(local, false), (remote, true)] {
        for (id, row) in source.and_then(Value::as_object).into_iter().flatten() {
            let (Some(stamp), Some(settings)) = (
                row.get("updatedAtIso")
                    .and_then(Value::as_str)
                    .and_then(parse_iso_timestamp_ms),
                row.get("settings").and_then(reader_settings),
            ) else {
                continue;
            };
            if id.trim().is_empty() {
                continue;
            }
            if records.get(id.as_str()).is_none_or(|(old_stamp, old)| {
                stamp
                    .cmp(old_stamp)
                    .then_with(|| compare_resettable_json(&settings, &old["settings"]))
                    .then_with(|| {
                        row["updatedAtIso"]
                            .as_str()
                            .cmp(&old["updatedAtIso"].as_str())
                    })
                    .is_gt()
            }) {
                let clean = json!({ "updatedAtIso": row["updatedAtIso"], "settings": settings });
                records.insert(id, (stamp, clean));
                if incoming {
                    *changed += 1;
                }
            }
        }
    }
    records
        .into_iter()
        .map(|(id, (_, row))| (id.to_owned(), row))
        .collect()
}

/// Merge tab documents, folders and transcription projects by their update times.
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
    // Projects have their own IDs, including tombstones. Audio stays in the
    // Songs library or the device's local recording store.
    if local_obj.contains_key("transcriptions") || remote_obj.contains_key("transcriptions") {
        let (projects, _) = merge_array_by_id(
            local_obj.get("transcriptions"),
            remote_obj.get("transcriptions"),
            "editedAt",
            None,
        );
        merged.insert("transcriptions".to_string(), Value::Array(projects));
    }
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

/// Study revisions are immutable. Preserve every revision, including past
/// versions referenced by history and tombstones from concurrent devices.
fn parse_ascii_digits(bytes: &[u8], start: usize, len: usize) -> Option<i64> {
    let slice = bytes.get(start..start.checked_add(len)?)?;
    let mut acc: i64 = 0;
    for &b in slice {
        if !b.is_ascii_digit() {
            return None;
        }
        acc = acc * 10 + i64::from(b - b'0');
    }
    Some(acc)
}

const fn days_in_month(year: i64, month: i64) -> i64 {
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => 0,
    }
}

/// Howard Hinnant's civil-from-days inverse: days since 1970-01-01.
const fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Parses an ISO-8601 timestamp (`YYYY-MM-DDTHH:MM:SS[.fff...](Z|+HH:MM|-HH:MM)`) into UTC epoch
/// milliseconds, matching TypeScript `Date.parse` validation for canonical sync timestamps.
pub(super) fn parse_iso_timestamp_ms(iso: &str) -> Option<i64> {
    let bytes = iso.as_bytes();
    if bytes.len() < 20 {
        return None;
    }
    if bytes.get(4) != Some(&b'-')
        || bytes.get(7) != Some(&b'-')
        || !matches!(bytes.get(10), Some(b'T' | b't' | b' '))
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
    {
        return None;
    }
    let year = parse_ascii_digits(bytes, 0, 4)?;
    let month = parse_ascii_digits(bytes, 5, 2)?;
    let day = parse_ascii_digits(bytes, 8, 2)?;
    let hour = parse_ascii_digits(bytes, 11, 2)?;
    let minute = parse_ascii_digits(bytes, 14, 2)?;
    let second = parse_ascii_digits(bytes, 17, 2)?;

    if !(1..=12).contains(&month)
        || day < 1
        || day > days_in_month(year, month)
        || !(0..=23).contains(&hour)
        || !(0..=59).contains(&minute)
        || !(0..=59).contains(&second)
    {
        return None;
    }

    let mut idx = 19;
    let mut millis: i64 = 0;
    if bytes.get(idx) == Some(&b'.') {
        idx += 1;
        let frac_start = idx;
        let mut scale = 100;
        while let Some(&b) = bytes.get(idx) {
            if !b.is_ascii_digit() {
                break;
            }
            if scale > 0 {
                millis += i64::from(b - b'0') * scale;
                scale /= 10;
            }
            idx += 1;
        }
        if idx == frac_start {
            return None;
        }
    }

    let offset_ms: i64 = match bytes.get(idx) {
        Some(b'Z' | b'z') if idx + 1 == bytes.len() => 0,
        Some(&sign @ (b'+' | b'-')) => {
            idx += 1;
            let tz_hour = parse_ascii_digits(bytes, idx, 2)?;
            idx += 2;
            if bytes.get(idx) == Some(&b':') {
                idx += 1;
            }
            let tz_min = parse_ascii_digits(bytes, idx, 2)?;
            idx += 2;
            if idx != bytes.len() || tz_hour > 23 || tz_min > 59 {
                return None;
            }
            let total = (tz_hour * 60 + tz_min) * 60 * 1000;
            if sign == b'+' { total } else { -total }
        }
        _ => return None,
    };

    let days = days_from_civil(year, month, day);
    let secs = days
        .checked_mul(86_400)?
        .checked_add(hour * 3_600 + minute * 60 + second)?;
    secs.checked_mul(1_000)?
        .checked_add(millis)?
        .checked_sub(offset_ms)
}

fn merge_studies<'a>(
    local: Option<&'a Value>,
    remote: Option<&'a Value>,
    changed: &mut HashSet<&'a str>,
) -> Vec<Value> {
    let mut seen = HashSet::new();
    let mut records = Vec::new();
    for (source, incoming) in [(local, false), (remote, true)] {
        for record in source.and_then(Value::as_array).into_iter().flatten() {
            let (Some(id), Some(revision), Some(stamp), Some(value)) = (
                item_id(record),
                record.get("revision").and_then(Value::as_str),
                record
                    .get("updatedAtIso")
                    .and_then(Value::as_str)
                    .and_then(parse_iso_timestamp_ms),
                record.get("value"),
            ) else {
                continue;
            };
            if revision.is_empty()
                || (!value.is_null()
                    && (item_id(value) != Some(id) || value["revision"].as_str() != Some(revision)))
                || !seen.insert(revision)
            {
                continue;
            }
            if incoming {
                changed.insert(id);
            }
            records.push((stamp, revision, record));
        }
    }
    records.sort_unstable_by(|a, b| (b.0, b.1).cmp(&(a.0, a.1)));
    records
        .into_iter()
        .map(|(_, _, record)| record.clone())
        .collect()
}

#[derive(Clone, Copy)]
enum ExerciseField {
    Library,
    Visibility,
    Organization,
    Notes,
}

const MAX_EXERCISE_NOTE_LEN: usize = 4_000;
const MAX_ORGANIZATION_NAME_LEN: usize = 64;
const MAX_ORGANIZATION_RAW_NAME_LEN: usize = 256;
const MAX_ORGANIZATION_ID_LEN: usize = 512;
const MAX_EXERCISE_ID_SUFFIX_LEN: usize = 64;
const BUILTIN_EXERCISE_IDS: [&str; 18] = [
    "gallop-sync",
    "guide-tones",
    "rhythmic-displacement",
    "call-response",
    "open-chords",
    "barre-chords",
    "strumming",
    "bending",
    "legato",
    "caged-shapes",
    "scale-heatmap",
    "bass-patterns",
    "bass-arpeggios",
    "bass-3nps",
    "bass-horizontal",
    "bass-berklee",
    "heatmap-bass",
    "classic-heatmap",
];

fn is_valid_org_slug(suffix: &str, max_len: usize) -> bool {
    !suffix.is_empty()
        && suffix.len() <= max_len
        && suffix
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn is_valid_prefixed_id(key: &str, prefix: &str, max_total_len: usize) -> bool {
    key.len() <= max_total_len
        && key.strip_prefix(prefix).is_some_and(|suffix| {
            is_valid_org_slug(suffix, max_total_len.saturating_sub(prefix.len()))
        })
}

fn is_valid_exercise_definition_id(id: &str) -> bool {
    BUILTIN_EXERCISE_IDS.contains(&id)
        || id
            .strip_prefix("custom-")
            .or_else(|| id.strip_prefix("study-"))
            .is_some_and(|suffix| is_valid_org_slug(suffix, MAX_EXERCISE_ID_SUFFIX_LEN))
}

fn is_valid_organization_name(s: &str) -> bool {
    if s.encode_utf16().count() > MAX_ORGANIZATION_RAW_NAME_LEN {
        return false;
    }
    let mut cleaned_len = 0usize;
    let mut first = true;
    for part in s.split_whitespace() {
        if !first {
            cleaned_len += 1;
        }
        first = false;
        cleaned_len += part.encode_utf16().count();
        if cleaned_len > MAX_ORGANIZATION_NAME_LEN {
            return false;
        }
    }
    cleaned_len > 0
}

fn valid_organization_record(id: &str, value: &Value) -> bool {
    if is_valid_prefixed_id(id, "tag-", MAX_ORGANIZATION_ID_LEN)
        || is_valid_prefixed_id(id, "folder-", MAX_ORGANIZATION_ID_LEN)
    {
        return value.is_null() || value.as_str().is_some_and(is_valid_organization_name);
    }
    if let Some(exercise) = id.strip_prefix("location:") {
        return is_valid_exercise_definition_id(exercise)
            && (value.is_null()
                || value
                    .as_str()
                    .is_some_and(|s| is_valid_prefixed_id(s, "folder-", MAX_ORGANIZATION_ID_LEN)));
    }
    if let Some((exercise, tag)) = id
        .strip_prefix("member:")
        .and_then(|key| key.split_once(':'))
    {
        return is_valid_exercise_definition_id(exercise)
            && is_valid_prefixed_id(tag, "tag-", MAX_ORGANIZATION_ID_LEN)
            && (value.is_null() || value == "1");
    }
    false
}

impl ExerciseField {
    fn accepts(self, record: &Value, id: &str) -> bool {
        match self {
            Self::Library => record
                .get("definition")
                .is_some_and(|definition| definition.is_null() || item_id(definition) == Some(id)),
            Self::Visibility => record["hidden"].is_boolean(),
            Self::Organization => record
                .get("value")
                .is_some_and(|value| valid_organization_record(id, value)),
            Self::Notes => {
                is_valid_exercise_definition_id(id)
                    && match record.get("value") {
                        Some(Value::Null) => true,
                        Some(Value::String(text)) => {
                            !text.is_empty()
                                && text.encode_utf16().nth(MAX_EXERCISE_NOTE_LEN).is_none()
                        }
                        _ => false,
                    }
            }
        }
    }

    // Match exerciseLibrary.ts. A simultaneous hide, deletion or reset wins.
    fn wins(self, candidate: &Value, candidate_ms: i64, current: &Value, current_ms: i64) -> bool {
        candidate_ms
            .cmp(&current_ms)
            .then_with(|| match self {
                Self::Visibility => candidate["hidden"]
                    .as_bool()
                    .cmp(&current["hidden"].as_bool()),
                Self::Organization | Self::Notes => {
                    // A clear wins a tie, then compare strings in JS UTF-16 order.
                    let a = candidate["value"].as_str();
                    let b = current["value"].as_str();
                    a.is_none().cmp(&b.is_none()).then_with(|| {
                        a.unwrap_or_default()
                            .encode_utf16()
                            .cmp(b.unwrap_or_default().encode_utf16())
                    })
                }
                Self::Library => {
                    compare_resettable_json(&candidate["definition"], &current["definition"])
                }
            })
            .is_gt()
    }
}

/// Definitions, visibility, notes, locations and tag assignments have independent clocks.
/// Keep nulls and explicit `hidden: false` so stale peers cannot undo a deletion, reset or unhide.
fn merge_exercise_revisions<'a>(
    local: Option<&'a Value>,
    remote: Option<&'a Value>,
    field: ExerciseField,
    changed: &mut HashSet<&'a str>,
) -> Vec<Value> {
    let mut revisions: HashMap<&str, (i64, &Value)> = HashMap::new();
    for (source, incoming) in [(local, false), (remote, true)] {
        for record in source.and_then(Value::as_array).into_iter().flatten() {
            let (Some(id), Some(stamp_ms)) = (
                item_id(record),
                record
                    .get("updatedAtIso")
                    .and_then(Value::as_str)
                    .and_then(parse_iso_timestamp_ms),
            ) else {
                continue;
            };
            if !field.accepts(record, id) {
                continue;
            }
            if revisions
                .get(id)
                .is_none_or(|&(old_ms, old)| field.wins(record, stamp_ms, old, old_ms))
            {
                revisions.insert(id, (stamp_ms, record));
                if incoming {
                    changed.insert(id);
                }
            }
        }
    }
    let mut records: Vec<_> = revisions
        .into_values()
        .map(|(ms, record)| (ms, record.clone()))
        .collect();
    records.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| item_id(&a.1).cmp(&item_id(&b.1)))
    });
    records.into_iter().map(|(_, record)| record).collect()
}

pub(super) fn merge_tombstone_map(
    local: Option<&Value>,
    remote: Option<&Value>,
) -> HashMap<String, String> {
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

pub(super) fn tombstones_to_json_map(tombstones: &HashMap<String, String>) -> Map<String, Value> {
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
                        // Playback checkpoints advance updatedAt, never editedAt.
                        // A later listen must not replace a newer score or deletion.
                        let later_checkpoint = ts_key == "editedAt"
                            && remote_ts == existing_ts
                            && timestamp_str(item, "updatedAt")
                                > timestamp_str(existing, "updatedAt");
                        if remote_ts > existing_ts || later_checkpoint {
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

fn merge_synced_tab_pins(out: &mut Map<String, Value>, rem: &Map<String, Value>) {
    let mut combined_pins = Map::new();
    for source in [out.get("syncedTabPins"), rem.get("syncedTabPins")] {
        if let Some(map) = source.and_then(Value::as_object) {
            for (k, v) in map {
                if !k.starts_with('[') || k == "__proto__" {
                    continue;
                }
                if let Some(arr) = v.as_array()
                    && arr.iter().all(Value::is_object)
                {
                    combined_pins.entry(k.clone()).or_insert_with(|| v.clone());
                }
            }
        }
    }
    if !combined_pins.is_empty()
        || out.contains_key("syncedTabPins")
        || rem.contains_key("syncedTabPins")
    {
        out.insert("syncedTabPins".to_string(), Value::Object(combined_pins));
    }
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

    merge_synced_tab_pins(&mut out, rem);

    // Validate syncedTabScoreViewByJobId so corrupted local values cannot shadow valid remote values.
    let mut combined_views = Map::new();
    for source in [
        out.get("syncedTabScoreViewByJobId"),
        rem.get("syncedTabScoreViewByJobId"),
    ] {
        if let Some(map) = source.and_then(Value::as_object) {
            for (k, v) in map {
                if k.trim().is_empty() || k == "__proto__" {
                    continue;
                }
                if let Some(view @ ("tab" | "staff" | "both")) = v.as_str() {
                    combined_views
                        .entry(k.clone())
                        .or_insert_with(|| Value::from(view));
                }
            }
        }
    }
    out.insert(
        "syncedTabScoreViewByJobId".to_string(),
        Value::Object(combined_views),
    );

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
    fn legacy_provider_keys_are_excluded_in_both_sync_directions() {
        let local = json!({"version": 2, "geminiApiKey": "private"});
        let remote = json!({"version": 2, "openaiApiKey": { "old": true }});
        for (source, peer) in [
            (&local, &remote),
            (&remote, &local),
            (&local, &serde_json::Value::Null),
        ] {
            let (merged, _) = merge_practice_documents(source, peer);
            assert_eq!(merged["version"], 2);
            assert!(merged.get("geminiApiKey").is_none());
            assert!(merged.get("openaiApiKey").is_none());
        }
    }

    #[test]
    fn tab_practice_merges_each_tab_independently_and_preserves_resets() {
        let before = "2026-12-01T00:00:00Z";
        let now = "2026-12-01T00:00:00.001Z";
        let local = json!({ "tabPracticeById": {
            "local": {"updatedAtIso": before, "settings": {"loop": false, "scoreView": "both"}},
            "speed": {"updatedAtIso": before, "settings": {"speed": 75}},
            "reset": {"updatedAtIso": now, "settings": {"click": false}},
            "tie": {"updatedAtIso": now, "settings": {"click": true, "backing": false}},
            "invalid": {"updatedAtIso": "bad", "settings": null}
        }});
        let remote = json!({ "tabPracticeById": {
            "remote": {"updatedAtIso": before, "settings": {"bpm": 90}},
            "speed": {"updatedAtIso": now, "settings": {"speed": 100}},
            "reset": {"updatedAtIso": now, "settings": null},
            "tie": {"updatedAtIso": now, "settings": {"backing": true, "click": false}},
            "local": {"updatedAtIso": now, "settings": {"scoreView": "unknown"}}
        }});
        let expected = json!({
            "local": local["tabPracticeById"]["local"],
            "remote": remote["tabPracticeById"]["remote"],
            "speed": remote["tabPracticeById"]["speed"],
            "reset": remote["tabPracticeById"]["reset"],
            "tie": remote["tabPracticeById"]["tie"]
        });
        for (a, b, changes) in [(&local, &remote, 4), (&remote, &local, 1)] {
            let (merged, summary) = merge_practice_documents(a, b);
            assert_eq!(merged["tabPracticeById"], expected);
            assert_eq!(summary.added_tabs, 0);
            assert_eq!(summary.changed_exercises, 0);
            assert_eq!(summary.changed_tab_practice, changes);
            let (again, repeated) = merge_practice_documents(&merged, a);
            assert_eq!(again["tabPracticeById"], expected);
            assert_eq!(repeated.changed_tab_practice, 0);
        }
    }

    #[test]
    fn song_score_views_fill_missing_jobs_without_overriding_local_choices() {
        let local = json!({"trackStudio": {"syncedTabScoreViewByJobId": {"a": "tab"}}});
        let remote =
            json!({"trackStudio": {"syncedTabScoreViewByJobId": {"a": "both", "b": "staff"}}});
        let (merged, _) = merge_practice_documents(&local, &remote);
        assert_eq!(
            merged["trackStudio"]["syncedTabScoreViewByJobId"],
            json!({"a": "tab", "b": "staff"})
        );
    }

    #[test]
    fn tab_playback_rigs_sync_by_id_and_ignore_invalid_choices() {
        let before = "2026-12-01T00:00:00Z";
        let now = "2026-12-01T00:00:00.001Z";
        let prior = json!({ "tabPracticeById": {
            "a": {"updatedAtIso": before, "settings": {"playbackRig": "preset:user:1"}},
            "b": {"updatedAtIso": before, "settings": {"playbackRig": "clean"}}
        }});
        let next = json!({ "tabPracticeById": {
            "a": {"updatedAtIso": now, "settings": {"playbackRig": "preset: \t"}},
            "b": {"updatedAtIso": now, "settings": {"playbackRig": "global"}},
            "c": {"updatedAtIso": now, "settings": {"playbackRig": "clean", "backing": false}},
            "d": {"updatedAtIso": now, "settings": {"playbackRig": "preset:"}},
            "e": {"updatedAtIso": now, "settings": {"playbackRig": "other"}},
            "f": {"updatedAtIso": now, "settings": {"playbackRig": true, "click": false}}
        }});
        let expected = json!({
            "a": prior["tabPracticeById"]["a"],
            "b": next["tabPracticeById"]["b"],
            "c": next["tabPracticeById"]["c"],
            "f": {"updatedAtIso": now, "settings": {"click": false}}
        });
        for (a, b) in [(&prior, &next), (&next, &prior)] {
            let (merged, _) = merge_practice_documents(a, b);
            assert_eq!(merged["tabPracticeById"], expected);
        }
    }

    #[test]
    fn tab_accent_groups_sync_per_meter_without_reviving_a_reset_from_invalid_groups() {
        let before = "2026-12-01T00:00:00Z";
        let now = "2026-12-01T00:00:00.001Z";
        let prior = json!({ "tabPracticeById": {
            "reset": {"updatedAtIso": before, "settings": null}
        }});
        let next = json!({ "tabPracticeById": {
            "song": {"updatedAtIso": now, "settings": {"groupsByMeter": {
                "7/8": [3.0, 2, 2], "5/8": [3, 2], "07/8": [7], "7/08": [7],
                "4/3": [4], "129/4": [129], "4/4": [1, 2], "3/4": [3, 1],
                "6/8": [6, 0], "2/4": [1.5, 0.5], "3/8": "1+2", "6/4": ["6"]
            }}},
            "reset": {"updatedAtIso": now, "settings": {"groupsByMeter": {"7/8": []}}}
        }});
        let expected = json!({
            "song": {"updatedAtIso": now, "settings": {"groupsByMeter": {
                "7/8": [3, 2, 2], "5/8": [3, 2]
            }}},
            "reset": prior["tabPracticeById"]["reset"]
        });
        for (a, b) in [(&prior, &next), (&next, &prior)] {
            let (merged, _) = merge_practice_documents(a, b);
            assert_eq!(merged["tabPracticeById"], expected);
        }
    }

    #[test]
    fn tab_metronomes_preserve_every_click_voice_and_reject_unknown_keys() {
        let mut pattern = json!({
            "sound": "unknown", "note": "beat", "accent": "group", "overrides": {}
        });
        assert_eq!(super::reader_pattern(&pattern), None);
        for &sound in super::ClickSound::ALL {
            pattern["sound"] = json!(sound.web_key());
            assert_eq!(super::reader_pattern(&pattern), Some(pattern.clone()));
        }
        pattern["sound"] = json!("clave-low");
        for &sound in super::ClickSound::ALL {
            pattern["accentSound"] = json!(sound.web_key());
            assert_eq!(super::reader_pattern(&pattern), Some(pattern.clone()));
        }
        for invalid in [json!("unknown"), json!(null), json!(false)] {
            pattern["accentSound"] = invalid;
            assert_eq!(super::reader_pattern(&pattern), None);
        }
    }

    #[test]
    fn invalid_reader_settings_cannot_replace_a_valid_edit_or_reset() {
        let before = "2026-12-01T00:00:00Z";
        let now = "2026-12-01T00:00:00.001Z";
        let pattern = json!({
            "sound":"cowbell", "note":"eighth-triplet", "accent":2,
            "overrides":{"7/8":{"0":"off","36":"on","83":"accent"}}
        });
        let prior = json!({ "tabPracticeById": {
            "a": {"updatedAtIso": before, "settings": {"speed": 75}},
            "b": {"updatedAtIso": before, "settings": null}
        }});
        let mut bad = pattern.clone();
        bad["overrides"]["7/8"]["84"] = json!("normal");
        let mut extra = pattern.clone();
        extra["revision"] = json!("discard");
        let next = json!({ "tabPracticeById": {
            "a": {"updatedAtIso": now, "settings": {"speed":"75","bpm":401,"loop":0,"countIn":1.5}},
            "b": {"updatedAtIso": now, "settings": {"metronome": bad}},
            "c": {"updatedAtIso": now, "cursor": 3, "settings": {
                "speed":75.0, "countIn":0, "click":false, "backing":"yes", "metronome":extra
            }}
        }});
        let mut expected = prior["tabPracticeById"].clone();
        expected["c"] = json!({"updatedAtIso": now, "settings": {
            "speed":75, "countIn":0, "click":false, "metronome":pattern
        }});
        for (a, b) in [(&prior, &next), (&next, &prior)] {
            let (merged, _) = merge_practice_documents(a, b);
            assert_eq!(merged["tabPracticeById"], expected);
        }
    }

    #[test]
    fn tab_loop_ranges_ramp_and_notes_sync_and_reject_invalid_values() {
        let before = "2026-12-01T00:00:00Z";
        let now = "2026-12-01T00:00:00.001Z";
        let too_long = "x".repeat(4_001);
        let prior = json!({ "tabPracticeById": {
            "a": {"updatedAtIso": before, "settings": {
                "countInOnLoop": false,
                "loopRangeByTrack": {"lead": {"startBar": 0, "startStep": 0, "endBar": 2, "endStep": 8}},
                "ramp": {"startBpm": 80, "targetBpm": 120, "stepBpm": 5, "every": 2, "unit": "loops"},
                "notes": "Keep wrist relaxed."
            }},
            "reset": {"updatedAtIso": before, "settings": {"notes": "Old note"}}
        }});
        let next = json!({ "tabPracticeById": {
            "a": {"updatedAtIso": now, "settings": {
                "countInOnLoop": true,
                "loopRangeByTrack": {
                    "lead": {"startBar": 1, "startStep": 2, "endBar": 3, "endStep": 4, "extra": true},
                    "bad_order": {"startBar": 2, "startStep": 4, "endBar": 2, "endStep": 2},
                    "bad_bar": {"startBar": 3, "startStep": 0, "endBar": 2, "endStep": 0},
                    "__proto__": {"startBar": 0, "startStep": 0, "endBar": 1, "endStep": 0},
                    " ": {"startBar": 0, "startStep": 0, "endBar": 1, "endStep": 0}
                },
                "ramp": {"startBpm": 90, "targetBpm": 130, "stepBpm": 10, "every": 4, "unit": "bars", "extra": 1},
                "notes": "Updated note"
            }},
            "bad": {"updatedAtIso": now, "settings": {
                "countInOnLoop": "yes",
                "loopRangeByTrack": {"lead": {"startBar": 0, "startStep": 0, "endBar": 10_001, "endStep": 0}},
                "ramp": {"startBpm": 120, "targetBpm": 120, "stepBpm": 5, "every": 2, "unit": "loops"},
                "notes": too_long
            }},
            "reset": {"updatedAtIso": now, "settings": null}
        }});
        let expected = json!({
            "a": {"updatedAtIso": now, "settings": {
                "countInOnLoop": true,
                "loopRangeByTrack": {"lead": {"startBar": 1, "startStep": 2, "endBar": 3, "endStep": 4}},
                "ramp": {"startBpm": 90, "targetBpm": 130, "stepBpm": 10, "every": 4, "unit": "bars"},
                "notes": "Updated note"
            }},
            "reset": {"updatedAtIso": now, "settings": null}
        });
        for (a, b) in [(&prior, &next), (&next, &prior)] {
            let (merged, _) = merge_practice_documents(a, b);
            assert_eq!(merged["tabPracticeById"], expected);
        }
    }

    #[test]
    fn track_mix_presets_lww_preserve_per_song_click_count_in_ramp_and_notes() {
        let local = json!({
            "trackStudio": {
                "trackMixByJobId": {
                    "job-1": {
                        "masterVolume": 0.9,
                        "updatedAt": "2026-12-08T10:00:00Z",
                        "stemVolumes": {},
                        "countInEnabled": false
                    }
                }
            }
        });
        let remote = json!({
            "trackStudio": {
                "trackMixByJobId": {
                    "job-1": {
                        "masterVolume": 0.8,
                        "updatedAt": "2026-12-09T10:00:00Z",
                        "stemVolumes": {},
                        "countInEnabled": true,
                        "smartMetronomeEnabled": true,
                        "smartMetronomeSubdivision": 2,
                        "smartMetronomeAccentDownbeat": false,
                        "songSpeedRamp": {
                            "enabled": true,
                            "startValue": 70,
                            "targetValue": 100,
                            "stepValue": 5,
                            "passesPerStep": 2,
                            "minAccuracyPct": 0
                        },
                        "notes": "Watch the pickup bar"
                    }
                }
            }
        });
        let (merged, _) = merge_practice_documents(&local, &remote);
        assert_eq!(
            merged["trackStudio"]["trackMixByJobId"]["job-1"],
            remote["trackStudio"]["trackMixByJobId"]["job-1"]
        );
    }

    #[test]
    fn merges_study_history_by_revision_including_tombstones() {
        let stamp = "2026-12-01T00:00:00.000Z";
        let older = "2026-10-01T00:00:00.000Z";
        let first = json!({ "id": "study-a", "revision": "r1", "updatedAtIso": older,
            "value": { "id": "study-a", "revision": "r1" } });
        let local_edit = json!({ "id": "study-a", "revision": "r2", "updatedAtIso": stamp,
            "value": { "id": "study-a", "revision": "r2" } });
        let remote_edit = json!({ "id": "study-a", "revision": "r3", "updatedAtIso": stamp,
            "value": { "id": "study-a", "revision": "r3" } });
        let deletion = json!({ "id": "study-a", "revision": "r4", "updatedAtIso": stamp,
            "value": null });
        let local = json!({ "studies": [first, local_edit] });
        let remote = json!({ "studies": [remote_edit, first, deletion, null, { "id": "invalid" }],
            "exerciseVisibility": [{ "id": "study-a", "updatedAtIso": stamp, "hidden": true }] });
        let (merged, summary) = merge_practice_documents(&local, &remote);
        let (reverse, _) = merge_practice_documents(&remote, &local);
        assert_eq!(
            merged["studies"],
            json!([deletion, remote_edit, local_edit, first])
        );
        assert_eq!(merged["studies"], reverse["studies"]);
        assert_eq!(summary.changed_exercises, 1);
        for stale in [&remote, &local, &json!({ "version": 2 })] {
            let (again, delta) = merge_practice_documents(&merged, stale);
            assert_eq!(again["studies"], merged["studies"]);
            assert_eq!(delta.changed_exercises, 0);
        }
    }

    #[test]
    fn exercise_notes_converge_independently_and_keep_clears() {
        let old = "2026-03-01T00:00:00.000Z";
        let now = "2026-03-02T00:00:00.000Z";
        let local = json!({"exerciseNotes": [
            {"id": "custom-a", "value": "1234\n3214", "updatedAtIso": now},
            {"id": "study-a", "value": null, "updatedAtIso": old},
            {"id": "gallop-sync", "value": "🎸", "updatedAtIso": now}
        ]});
        let remote = json!({
            "exerciseVisibility": [{"id": "custom-a", "hidden": true, "updatedAtIso": old}],
            "exerciseNotes": [
                {"id": "custom-a", "value": null, "updatedAtIso": now},
                // A BMP private-use character sorts above the guitar's first UTF-16 surrogate.
                {"id": "gallop-sync", "value": "\u{e000}", "updatedAtIso": now},
                {"id": "study-a", "value": "Slow\nthen fast", "updatedAtIso": now}
            ]
        });
        let (merged, summary) = merge_practice_documents(&local, &remote);
        let (reverse, _) = merge_practice_documents(&remote, &local);
        assert_eq!(summary.changed_exercises, 3);
        assert_eq!(merged["exerciseNotes"], remote["exerciseNotes"]);
        assert_eq!(merged["exerciseNotes"], reverse["exerciseNotes"]);
        for stale in [local, remote, json!({"version": 2})] {
            let (again, delta) = merge_practice_documents(&merged, &stale);
            assert_eq!(again["exerciseNotes"], merged["exerciseNotes"]);
            assert_eq!(delta.changed_exercises, 0);
        }
    }

    #[test]
    fn exercise_notes_validate_ids_timestamps_and_utf16_length_before_merging() {
        let stamp = "2026-03-01T00:00:00.000Z";
        let limit = "🎸".repeat(2_000);
        let remote = json!({"exerciseNotes": [
            {"id": "custom-a", "value": limit, "updatedAtIso": stamp},
            {"id": "study-a", "value": " ", "updatedAtIso": stamp},
            {"id": "study-a", "value": format!("{limit}x"), "updatedAtIso": stamp},
            {"id": "unknown", "value": null, "updatedAtIso": stamp},
            {"id": "study-b", "value": "", "updatedAtIso": stamp},
            {"id": "study-c", "value": true, "updatedAtIso": stamp},
            {"id": "study-d", "updatedAtIso": stamp},
            {"id": "study-e", "value": "x", "updatedAtIso": "bad"}
        ]});
        let (merged, summary) = merge_practice_documents(&json!({}), &remote);
        assert_eq!(summary.changed_exercises, 2);
        assert_eq!(
            merged["exerciseNotes"],
            json!([remote["exerciseNotes"][0], remote["exerciseNotes"][1]])
        );
    }

    #[test]
    fn exercise_organization_merges_memberships_and_removals_independently() {
        let stamp = "2026-03-01T00:00:00.000Z";
        let local = json!({"exerciseOrganization": [
            {"id": "tag-a", "value": "Technique", "updatedAtIso": stamp},
            {"id": "member:custom-x:tag-a", "value": "1", "updatedAtIso": stamp},
            {"id": "location:custom-x", "value": "folder-a", "updatedAtIso": stamp},
            {"id": "member:custom-x:tag-b", "value": "1", "updatedAtIso": stamp}
        ]});
        let remote = json!({"exerciseOrganization": [
            {"id": "tag-a", "value": null, "updatedAtIso": stamp},
            {"id": "location:custom-x", "value": null, "updatedAtIso": stamp},
            {"id": "member:custom-x:tag-c", "value": "1", "updatedAtIso": stamp},
            {"id": "member:custom-x:tag-b", "value": false, "updatedAtIso": stamp},
            {"id": "bad", "value": "ignore", "updatedAtIso": stamp}
        ]});
        let (merged, _) = merge_practice_documents(&local, &remote);
        let (reverse, _) = merge_practice_documents(&remote, &local);
        let records = &merged["exerciseOrganization"];
        assert_eq!(records, &reverse["exerciseOrganization"]);
        assert_eq!(
            records,
            &json!([
                remote["exerciseOrganization"][1],
                local["exerciseOrganization"][1],
                local["exerciseOrganization"][3],
                remote["exerciseOrganization"][2],
                remote["exerciseOrganization"][0]
            ])
        );
        for stale in [local, remote] {
            let (again, delta) = merge_practice_documents(&merged, &stale);
            assert_eq!(*records, again["exerciseOrganization"]);
            assert_eq!(delta.changed_exercises, 0);
        }
    }

    #[test]
    fn exercise_organization_rejects_invalid_exercise_ids_oversized_names_and_unbounded_ids() {
        let stamp = "2026-03-01T00:00:00.000Z";
        let max_name = "a".repeat(64);
        let too_long_name = "a".repeat(65);
        let legacy_tag_id = format!("tag-legacy-{}", "ab".repeat(250)); // 511 chars <= 512
        let too_long_tag_id = format!("tag-legacy-{}", "ab".repeat(251)); // 513 chars > 512
        let long_custom_ok = format!("custom-{}", "x".repeat(64));
        let long_custom_bad = format!("custom-{}", "x".repeat(65));

        let local = json!({ "exerciseOrganization": [] });
        let remote = json!({
            "exerciseOrganization": [
                // Valid records that must be accepted
                { "id": "folder-ok", "value": max_name, "updatedAtIso": stamp },
                { "id": legacy_tag_id, "value": "Legacy Hex", "updatedAtIso": stamp },
                { "id": "location:gallop-sync", "value": "folder-ok", "updatedAtIso": stamp },
                { "id": "location:classic-heatmap", "value": "folder-ok", "updatedAtIso": stamp },
                { "id": "location:heatmap-bass", "value": "folder-ok", "updatedAtIso": stamp },
                { "id": format!("location:{long_custom_ok}"), "value": "folder-ok", "updatedAtIso": stamp },
                { "id": format!("member:study-guitar-comping:{legacy_tag_id}"), "value": "1", "updatedAtIso": stamp },
                // Invalid records that must be rejected
                { "id": "tag-too-long", "value": too_long_name, "updatedAtIso": stamp },
                { "id": "folder-blank", "value": "   \t  ", "updatedAtIso": stamp },
                { "id": "folder-padded-huge", "value": format!("{}ok", " ".repeat(260)), "updatedAtIso": stamp },
                { "id": too_long_tag_id, "value": "Too Long ID", "updatedAtIso": stamp },
                { "id": "location:not-a-trainer", "value": "folder-ok", "updatedAtIso": stamp },
                { "id": format!("location:{long_custom_bad}"), "value": "folder-ok", "updatedAtIso": stamp },
                { "id": "member:unknown-exercise:tag-a", "value": "1", "updatedAtIso": stamp },
                { "id": "member:gallop-sync:not-a-tag", "value": "1", "updatedAtIso": stamp },
                { "id": format!("member:gallop-sync:{too_long_tag_id}"), "value": "1", "updatedAtIso": stamp }
            ]
        });

        let (merged, _) = merge_practice_documents(&local, &remote);
        let ids: std::collections::HashSet<&str> = merged["exerciseOrganization"]
            .as_array()
            .expect("exerciseOrganization array")
            .iter()
            .filter_map(|r| r.get("id").and_then(serde_json::Value::as_str))
            .collect();

        assert_eq!(ids.len(), 7);
        assert!(ids.contains("folder-ok"));
        assert!(ids.contains(legacy_tag_id.as_str()));
        assert!(ids.contains("location:gallop-sync"));
        assert!(ids.contains("location:classic-heatmap"));
        assert!(ids.contains("location:heatmap-bass"));
        assert!(ids.contains(format!("location:{long_custom_ok}").as_str()));
        assert!(ids.contains(format!("member:study-guitar-comping:{legacy_tag_id}").as_str()));
    }

    #[test]
    fn exercise_edits_resets_and_offline_deletions_converge_in_both_directions() {
        let old = "2026-01-01T00:00:00.000Z";
        let now = "2026-02-02T00:00:00.000Z";
        let local = json!({ "exerciseLibrary": [
            { "id": "custom-a", "updatedAtIso": old, "definition": { "id": "custom-a", "title": "Old" } },
            { "id": "custom-b", "updatedAtIso": now, "definition": { "id": "custom-b", "title": "A" } },
            { "id": "gallop-sync", "updatedAtIso": now, "definition": { "id": "gallop-sync", "title": "Mine" } },
            { "id": "custom-c", "updatedAtIso": now, "definition": { "id": "custom-c", "title": "Local" } }
        ] });
        let remote = json!({ "exerciseLibrary": [
            { "id": "custom-a", "updatedAtIso": now, "definition": null },
            { "id": "custom-b", "updatedAtIso": now, "definition": { "title": "B", "id": "custom-b" } },
            { "id": "gallop-sync", "updatedAtIso": now, "definition": null },
            { "id": "custom-c", "updatedAtIso": old, "definition": { "id": "custom-c", "title": "Old" } },
            { "id": "custom-d", "updatedAtIso": old, "definition": { "id": "custom-d", "title": "Remote" } }
        ] });
        let (merged, summary) = merge_practice_documents(&local, &remote);
        let (reverse, _) = merge_practice_documents(&remote, &local);
        assert_eq!(summary.changed_exercises, 4);
        let library = &merged["exerciseLibrary"];
        assert_eq!(library, &reverse["exerciseLibrary"]);
        assert_eq!(library[0], remote["exerciseLibrary"][0]);
        assert_eq!(library[1], remote["exerciseLibrary"][1]);
        assert_eq!(library[2], local["exerciseLibrary"][3]);
        assert_eq!(library[3], remote["exerciseLibrary"][2]);
        assert_eq!(library[4], remote["exerciseLibrary"][4]);
        for stale in [&local, &remote, &json!({ "version": 2 })] {
            let (again, delta) = merge_practice_documents(&merged, stale);
            assert_eq!(again["exerciseLibrary"], *library);
            assert_eq!(delta.changed_exercises, 0);
        }
    }

    #[test]
    fn exercise_visibility_survives_concurrent_renames_resets_and_deletions() {
        let old = "2026-01-01T00:00:00.000Z";
        let now = "2026-02-02T00:00:00.000Z";
        let local = json!({
            "exerciseLibrary": [
                { "id": "custom-a", "updatedAtIso": now, "definition": { "id": "custom-a", "title": "Renamed" } }
            ],
            "exerciseVisibility": [
                { "id": "custom-a", "updatedAtIso": old, "hidden": false },
                { "id": "custom-b", "updatedAtIso": old, "hidden": true }
            ]
        });
        let remote = json!({
            "exerciseLibrary": [
                { "id": "custom-a", "updatedAtIso": old, "definition": { "id": "custom-a", "title": "Old" } },
                { "id": "custom-b", "updatedAtIso": now, "definition": null },
                { "id": "gallop-sync", "updatedAtIso": now, "definition": null }
            ],
            "exerciseVisibility": [
                { "id": "custom-a", "updatedAtIso": now, "hidden": true },
                { "id": "gallop-sync", "updatedAtIso": now, "hidden": true }
            ]
        });
        let (merged, summary) = merge_practice_documents(&local, &remote);
        let (reverse, reverse_summary) = merge_practice_documents(&remote, &local);
        // Gallop changed in both fields, but counts once.
        assert_eq!(summary.changed_exercises, 3);
        assert_eq!(reverse_summary.changed_exercises, 2);
        assert_eq!(merged["exerciseLibrary"], reverse["exerciseLibrary"]);
        assert_eq!(merged["exerciseVisibility"], reverse["exerciseVisibility"]);
        assert_eq!(merged["exerciseLibrary"][0], local["exerciseLibrary"][0]);
        assert_eq!(merged["exerciseLibrary"][1], remote["exerciseLibrary"][1]);
        assert_eq!(merged["exerciseLibrary"][2], remote["exerciseLibrary"][2]);
        assert_eq!(
            merged["exerciseVisibility"][0],
            remote["exerciseVisibility"][0]
        );
        assert_eq!(
            merged["exerciseVisibility"][1],
            remote["exerciseVisibility"][1]
        );
        assert_eq!(
            merged["exerciseVisibility"][2],
            local["exerciseVisibility"][1]
        );
    }

    #[test]
    fn explicit_unhide_beats_stale_hides_and_equal_clocks_favor_hidden() {
        let old = "2026-01-01T00:00:00.000Z";
        let now = "2026-02-02T00:00:00.000Z";
        let visible = json!({ "exerciseVisibility": [
            { "id": "legato", "updatedAtIso": now, "hidden": false },
            { "id": "bending", "updatedAtIso": now, "hidden": false }
        ] });
        let hidden = json!({ "exerciseVisibility": [
            { "id": "legato", "updatedAtIso": old, "hidden": true },
            { "id": "bending", "updatedAtIso": now, "hidden": true }
        ] });
        let (merged, summary) = merge_practice_documents(&visible, &hidden);
        let (reverse, reverse_summary) = merge_practice_documents(&hidden, &visible);
        assert_eq!(summary.changed_exercises, 1);
        assert_eq!(reverse_summary.changed_exercises, 1);
        let flags = &merged["exerciseVisibility"];
        assert_eq!(*flags, reverse["exerciseVisibility"]);
        assert_eq!(flags[0], hidden["exerciseVisibility"][1]);
        assert_eq!(flags[1], visible["exerciseVisibility"][0]);
        let legacy = json!({ "version": 2 });
        let (upgraded, changes) = merge_practice_documents(&legacy, &merged);
        assert_eq!(upgraded["exerciseVisibility"], *flags);
        assert_eq!(changes.changed_exercises, 2);
        for stale in [&legacy, &hidden, &visible, &merged] {
            let (again, delta) = merge_practice_documents(&merged, stale);
            assert_eq!(again["exerciseVisibility"], *flags);
            assert_eq!(delta.changed_exercises, 0);
        }
    }

    #[test]
    fn missing_or_invalid_visibility_does_not_hide_or_show_an_exercise() {
        let local = json!({ "version": 2 });
        let remote = json!({ "exerciseVisibility": [
            null,
            { "id": "legato", "updatedAtIso": "2026-02-02T00:00:00.000Z" },
            { "id": "legato", "updatedAtIso": "2026-02-02T00:00:00.000Z", "hidden": "false" },
            { "id": "legato", "updatedAtIso": "", "hidden": true },
            { "id": "", "updatedAtIso": "2026-02-02T00:00:00.000Z", "hidden": false }
        ] });
        let (merged, summary) = merge_practice_documents(&local, &remote);
        assert_eq!(merged["exerciseVisibility"], json!([]));
        assert_eq!(summary.changed_exercises, 0);
    }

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
    fn playback_only_advances_the_same_transcription_revision() {
        let initial =
            json!({"id":"p","editedAt":"2026-12-10","updatedAt":"2026-12-10","position":0});
        let replay =
            json!({"id":"p","editedAt":"2026-12-10","updatedAt":"2026-12-13","position":5});
        let edit =
            json!({"id":"p","editedAt":"2026-12-11","updatedAt":"2026-12-11","passages":[1]});
        let deleted = json!({"id":"p","updatedAt":"2026-12-12","deleted":true});
        for (older, newer) in [(&initial, &replay), (&replay, &edit), (&replay, &deleted)] {
            let a = json!({"transcriptions":[older]});
            let b = json!({"transcriptions":[newer]});
            for (local, remote) in [(&a, &b), (&b, &a)] {
                let (merged, _, _) = merge_tab_libraries(local, remote);
                assert_eq!(merged["transcriptions"][0], *newer);
            }
        }
    }

    #[test]
    fn transcription_updates_and_deletions_sync_independently_of_tabs() {
        let first = json!({"id":"a","updatedAt":"2026-12-10T00:00:00Z","position":2});
        let later = json!({"id":"a","updatedAt":"2026-12-11T00:00:00Z","position":4});
        let deleted = json!({"id":"b","updatedAt":"2026-12-12T00:00:00Z","deleted":true});
        let local = json!({"transcriptions":[first, deleted]});
        let remote =
            json!({"transcriptions":[later, {"id":"b","updatedAt":"2026-12-09T00:00:00Z"}]});
        for (a, b) in [(&local, &remote), (&remote, &local)] {
            let (merged, tabs, _) = merge_tab_libraries(a, b);
            assert_eq!(merged["transcriptions"], json!([later, deleted]));
            assert_eq!(tabs, 0);
        }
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

    #[test]
    fn merge_exercise_revisions_rejects_invalid_iso_and_compares_milliseconds_numerically() {
        let local = json!({
            "version": 2,
            "exerciseLibrary": [
                {
                    "id": "custom-1",
                    "updatedAtIso": "2026-12-01T00:00:00Z",
                    "definition": { "id": "custom-1", "title": "Original" }
                }
            ],
            "exerciseVisibility": [
                {
                    "id": "custom-1",
                    "updatedAtIso": "2026-12-01T00:00:00Z",
                    "hidden": false
                }
            ]
        });
        let remote = json!({
            "version": 2,
            "exerciseLibrary": [
                {
                    "id": "custom-1",
                    "updatedAtIso": "2026-12-01T00:00:00.500Z",
                    "definition": { "id": "custom-1", "title": "Newer Millis" }
                },
                {
                    "id": "custom-1",
                    "updatedAtIso": "not-a-date",
                    "definition": null
                }
            ],
            "exerciseVisibility": [
                {
                    "id": "custom-1",
                    "updatedAtIso": "not-a-date",
                    "hidden": true
                }
            ]
        });

        let (merged, _) = merge_practice_documents(&local, &remote);
        assert_eq!(
            merged["exerciseLibrary"][0]["definition"]["title"],
            "Newer Millis"
        );
        assert_eq!(merged["exerciseVisibility"][0]["hidden"], false);
    }

    #[test]
    fn merge_chord_sequences_propagates_lww_edits_bidirectionally_via_updated_at() {
        let older_seq = json!({
            "id": "seq-cadence",
            "name": "Minor ii-V (Old)",
            "updatedAt": "2026-12-10T10:00:00.000Z",
            "chords": [{ "id": "c1" }]
        });
        let newer_seq = json!({
            "id": "seq-cadence",
            "name": "Minor ii-V-i (Edited)",
            "updatedAt": "2026-12-10T12:30:00.000Z",
            "chords": [{ "id": "c1" }, { "id": "c2" }]
        });
        let remote_only_seq = json!({
            "id": "seq-blues",
            "name": "12-Bar Blues",
            "updatedAt": "2026-12-10T11:00:00.000Z",
            "chords": []
        });

        // Direction 1: remote has newer edit to existing sequence -> remote wins
        let local_doc = json!({ "version": 2, "chordSequences": [older_seq] });
        let remote_doc = json!({ "version": 2, "chordSequences": [newer_seq, remote_only_seq] });
        let (merged_forward, summary_forward) = merge_practice_documents(&local_doc, &remote_doc);
        assert_eq!(summary_forward.added_chord_sequences, 1);
        let fwd_list = merged_forward["chordSequences"]
            .as_array()
            .expect("chordSequences array");
        assert_eq!(fwd_list.len(), 2);
        let fwd_cadence = fwd_list
            .iter()
            .find(|s| s["id"] == "seq-cadence")
            .expect("cadence");
        assert_eq!(fwd_cadence["name"], "Minor ii-V-i (Edited)");
        assert_eq!(fwd_cadence["chords"].as_array().map(Vec::len), Some(2));

        // Direction 2: local has newer edit -> local wins over stale remote
        let (merged_reverse, summary_reverse) = merge_practice_documents(&remote_doc, &local_doc);
        assert_eq!(summary_reverse.added_chord_sequences, 0);
        let rev_cadence = merged_reverse["chordSequences"]
            .as_array()
            .expect("chordSequences array")
            .iter()
            .find(|s| s["id"] == "seq-cadence")
            .expect("cadence");
        assert_eq!(rev_cadence["name"], "Minor ii-V-i (Edited)");
    }

    #[test]
    fn merge_track_studio_validates_synced_tab_score_view_entries() {
        let local = json!({
            "version": 2,
            "trackStudio": {
                "syncedTabScoreViewByJobId": {
                    "song-1": "bogus-view",
                    "song-2": "staff",
                    "__proto__": "both",
                    "   ": "tab"
                }
            }
        });
        let remote = json!({
            "version": 2,
            "trackStudio": {
                "syncedTabScoreViewByJobId": {
                    "song-1": "both",
                    "song-2": "tab",
                    "song-3": "invalid",
                    "song-4": "staff"
                }
            }
        });

        let (merged, _) = merge_practice_documents(&local, &remote);
        let views = merged["trackStudio"]["syncedTabScoreViewByJobId"]
            .as_object()
            .expect("syncedTabScoreViewByJobId object");
        assert_eq!(
            views.get("song-1").and_then(serde_json::Value::as_str),
            Some("both")
        );
        assert_eq!(
            views.get("song-2").and_then(serde_json::Value::as_str),
            Some("staff")
        );
        assert_eq!(
            views.get("song-4").and_then(serde_json::Value::as_str),
            Some("staff")
        );
        assert!(!views.contains_key("song-3"));
        assert!(!views.contains_key("__proto__"));
        assert!(!views.contains_key("   "));
    }

    #[test]
    fn merge_track_studio_unions_and_validates_synced_tab_pins() {
        let local = json!({
            "version": 2,
            "trackStudio": {
                "syncedTabPins": {
                    "[\"song-1\",\"tab-a\"]": [{"occurrence": 0, "barIndex": 0, "barNumber": 1, "pass": 1, "time": 1.2}],
                    "__proto__": [{"occurrence": 0}],
                    "bad-key": [{"occurrence": 0}]
                }
            }
        });
        let remote = json!({
            "version": 2,
            "trackStudio": {
                "syncedTabPins": {
                    "[\"song-1\",\"tab-a\"]": [{"occurrence": 0, "barIndex": 0, "barNumber": 1, "pass": 1, "time": 9.9}],
                    "[\"song-2\",\"tab-b\"]": [{"occurrence": 1, "barIndex": 1, "barNumber": 2, "pass": 1, "time": 3.4}],
                    "[\"song-3\",\"tab-c\"]": "not-an-array"
                }
            }
        });

        let (merged, _) = merge_practice_documents(&local, &remote);
        let pins = merged["trackStudio"]["syncedTabPins"]
            .as_object()
            .expect("syncedTabPins object");
        assert_eq!(pins.len(), 2);
        assert_eq!(
            pins["[\"song-1\",\"tab-a\"]"][0]["time"].as_f64(),
            Some(1.2)
        );
        assert_eq!(
            pins["[\"song-2\",\"tab-b\"]"][0]["time"].as_f64(),
            Some(3.4)
        );
        assert!(!pins.contains_key("__proto__"));
        assert!(!pins.contains_key("bad-key"));
    }

    #[test]
    fn merges_practice_roadmaps_active_selection_and_song_section_plans() {
        let local = json!({
            "version": 2,
            "practiceRoadmaps": [
                {"id": "rm-1", "title": "Rhythm Goal v1", "updatedAtIso": "2026-12-27T10:00:00Z"}
            ],
            "activeRoadmapId": "rm-1",
            "activeRoadmapUpdatedAt": "2026-12-27T10:00:00Z",
            "songSectionPlans": {
                "plan-song-a": {"id": "plan-song-a", "songTitle": "Song A", "updatedAtIso": "2026-12-27T10:00:00Z"}
            }
        });
        let remote = json!({
            "version": 2,
            "practiceRoadmaps": [
                {"id": "rm-1", "title": "Rhythm Goal v2", "updatedAtIso": "2026-12-28T10:00:00Z"},
                {"id": "rm-2", "title": "Lead Focus", "updatedAtIso": "2026-12-28T11:00:00Z"}
            ],
            "activeRoadmapId": "rm-2",
            "activeRoadmapUpdatedAt": "2026-12-28T12:00:00Z",
            "songSectionPlans": {
                "plan-song-a": {"id": "plan-song-a", "songTitle": "Song A", "updatedAtIso": "2026-12-28T12:00:00Z"},
                "plan-song-b": {"id": "plan-song-b", "songTitle": "Song B", "updatedAtIso": "2026-12-28T12:00:00Z"}
            }
        });

        let (merged, _) = merge_practice_documents(&local, &remote);
        assert_eq!(merged["activeRoadmapId"], json!("rm-2"));
        let rms = merged["practiceRoadmaps"]
            .as_array()
            .expect("roadmaps array");
        assert_eq!(rms.len(), 2);
        assert_eq!(rms[0]["title"], json!("Rhythm Goal v2"));
        let plans = merged["songSectionPlans"].as_object().expect("plans obj");
        assert_eq!(plans.len(), 2);
        assert_eq!(
            plans["plan-song-a"]["updatedAtIso"],
            json!("2026-12-28T12:00:00Z")
        );
        assert!(plans.contains_key("plan-song-b"));
    }
}
