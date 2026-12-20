//! Named presets sync independently of the instrument or tuning in use on either device.

use std::collections::HashSet;

use serde_json::{Map, Value, json};

use super::instrument::valid_pitches;
use super::merge::{merge_tombstone_map, parse_iso_timestamp_ms, tombstones_to_json_map};

const PRESETS: &str = "savedTunings";
const DELETIONS: &str = "deletedSavedTuningIds";
// Match src/domain/savedTunings.ts.
const MAX_PRESETS: usize = 100;
const MAX_NAME: usize = 64;

// Latest edit first. The remaining fields break ties, including legacy presets without clocks.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Preset<'a> {
    edited: Option<i64>,
    id: &'a str,
    name: &'a str,
    instrument: &'a str,
    notes: Vec<u64>,
    explicit: bool,
    timestamp: Option<&'a str>,
}

fn read_preset(row: &Value) -> Option<Preset<'_>> {
    let id = row.get("id")?.as_str()?.trim();
    let name = row.get("name")?.as_str()?.trim();
    if id.is_empty()
        || name.is_empty()
        || id.encode_utf16().count() > 128
        || name.encode_utf16().count() > MAX_NAME
    {
        return None;
    }
    let tuning = row.get("tuning")?;
    if tuning.get("presetId")?.as_str()? != "custom" {
        return None;
    }
    let notes = tuning.get("midiNotes")?.as_array()?;
    let instrument = match tuning.get("instrument") {
        Some(value) => value.as_str()?,
        None if notes.len() < 6 => "bass",
        // Legacy six-string bass presets can lack an instrument discriminator.
        None if notes.len() == 6 && notes[0].as_u64()? <= 52 && notes[5].as_u64()? <= 31 => "bass",
        None => "guitar",
    };
    if !valid_pitches(tuning, instrument) {
        return None;
    }
    let timestamp = row.get("updatedAtIso").and_then(Value::as_str);
    let edited = timestamp.and_then(parse_iso_timestamp_ms);
    if row.get("updatedAtIso").is_some() && edited.is_none() {
        return None;
    }
    Some(Preset {
        edited,
        id,
        name,
        instrument,
        notes: notes.iter().map(Value::as_u64).collect::<Option<_>>()?,
        explicit: tuning.get("instrument").is_some(),
        timestamp,
    })
}

// Different pitches can be independently saved with the same name on two devices.
fn unique_name(row: &Preset<'_>, used: &mut HashSet<String>) -> String {
    let mut name = row.name.to_owned();
    let mut number = 2;
    while !used.insert(format!(
        "{}:{}:{}",
        row.instrument,
        row.notes.len(),
        name.to_lowercase()
    )) {
        let suffix = format!(" ({number})");
        row.name.clone_into(&mut name);
        while name.encode_utf16().count() + suffix.len() > MAX_NAME {
            name.pop();
        }
        name.push_str(&suffix);
        number += 1;
    }
    name
}

/// Report visible changes, ignoring order. Leave both libraries untouched and
/// return the limit if their union would silently drop an existing preset.
pub(super) fn merge_saved_tunings(
    merged: &mut Map<String, Value>,
    local: &Map<String, Value>,
    remote: &Map<String, Value>,
) -> Result<bool, usize> {
    let mut deleted = merge_tombstone_map(local.get(DELETIONS), remote.get(DELETIONS));
    deleted.retain(|id, stamp| {
        id.encode_utf16().count() <= 128 && parse_iso_timestamp_ms(stamp).is_some()
    });
    let mut records: Vec<_> = [local, remote]
        .into_iter()
        .filter_map(|doc| doc.get(PRESETS)?.as_array())
        .flatten()
        .filter_map(read_preset)
        .collect();
    records.sort_unstable_by(|a, b| b.cmp(a));
    let mut ids = HashSet::new();
    let mut pitches = HashSet::new();
    let mut names = HashSet::new();
    let mut saved = Vec::new();
    for row in records {
        if !ids.insert(row.id)
            || deleted
                .get(row.id)
                .is_some_and(|s| parse_iso_timestamp_ms(s) >= row.edited)
        {
            continue;
        }
        if !pitches.insert((row.instrument, row.notes.clone())) {
            continue;
        }
        deleted.remove(row.id);
        let mut entry = json!({
            "id": row.id, "name": unique_name(&row, &mut names),
            "tuning": { "presetId": "custom", "stringCount": row.notes.len(), "midiNotes": row.notes }
        });
        if row.explicit {
            entry["tuning"]["instrument"] = json!(row.instrument);
        }
        if let Some(stamp) = row.timestamp {
            entry["updatedAtIso"] = json!(stamp);
        }
        saved.push(entry);
        if saved.len() > MAX_PRESETS {
            return Err(MAX_PRESETS);
        }
    }
    if deleted.is_empty() {
        merged.remove(DELETIONS);
    } else {
        merged.insert(
            DELETIONS.to_owned(),
            Value::Object(tombstones_to_json_map(&deleted)),
        );
    }
    let current = local
        .get(PRESETS)
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let changed =
        saved.len() != current.len() || saved.iter().any(|entry| !current.contains(entry));
    if changed {
        merged.insert(PRESETS.to_owned(), Value::Array(saved));
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TIME: &str = "2026-01-01T00:00:00.000Z";

    fn preset(id: &str, label: &str, lowest: u64) -> Value {
        json!({"id":id, "name":label, "tuning":{
            "presetId":"custom", "stringCount":7, "midiNotes":[58,54,49,44,39,34,lowest]
        }})
    }

    fn apply(local: &Value, remote: &Value) -> Value {
        super::super::merge::merge_practice_documents(local, remote).0
    }

    #[test]
    fn newest_pitches_and_names_win_and_equal_time_deletes_stick() {
        let legacy = json!({"savedTunings":[preset("t", "Old", 29)]});
        let mut edited = preset("t", "New", 28);
        edited["updatedAtIso"] = json!(TIME);
        let peer = json!({"savedTunings":[edited]});
        for (a, b) in [(&legacy, &peer), (&peer, &legacy)] {
            let result = apply(a, b);
            assert_eq!(result[PRESETS], peer[PRESETS]);
            let deleted = json!({"deletedSavedTuningIds":{"t":TIME}});
            let cleared = apply(&result, &deleted);
            assert_eq!(cleared[PRESETS], json!([]));
            assert_eq!(cleared[DELETIONS], deleted[DELETIONS]);
            assert_eq!(apply(&cleared, a)[PRESETS], json!([]));
        }
    }

    #[test]
    fn duplicate_pitches_coalesce_and_distinct_presets_keep_unique_names() {
        let local = json!({"savedTunings":[preset("a", "Low", 28),preset("c", "Other", 27)]});
        let remote = json!({"savedTunings":[preset("b", "LOW", 29),preset("d", "Another", 27)]});
        let result = apply(&local, &remote);
        assert_eq!(
            result[PRESETS],
            json!([
                preset("d", "Another", 27),
                preset("b", "LOW", 29),
                preset("a", "Low (2)", 28)
            ])
        );
        assert_eq!(apply(&remote, &local)[PRESETS], result[PRESETS]);
        assert_eq!(apply(&local, &result)[PRESETS], result[PRESETS]);
    }

    #[test]
    fn an_unchanged_library_keeps_its_local_order() {
        let local = json!({"savedTunings":[preset("a", "First", 28),preset("b", "Second", 29)]});
        let (result, summary) = super::super::merge::merge_practice_documents(&local, &json!({}));
        assert!(!summary.changed_saved_tunings);
        assert_eq!(result[PRESETS], local[PRESETS]);
    }

    #[test]
    fn exceeding_the_combined_limit_preserves_each_library() {
        let presets = (0..100)
            .map(|i| {
                let id = format!("preset-{i}");
                let mut row = preset(&id, &id, 21 + i % 10);
                row["tuning"]["midiNotes"][0] = json!(60 + i / 10);
                row
            })
            .collect::<Vec<_>>();
        let full = json!({"savedTunings":presets});
        let other = json!({"savedTunings":[preset("more", "More", 31)]});
        for (a, b) in [(&full, &other), (&other, &full)] {
            let (result, summary) = super::super::merge::merge_practice_documents(a, b);
            assert_eq!(summary.saved_tuning_limit, Some(MAX_PRESETS));
            assert!(!summary.changed_saved_tunings);
            assert_eq!(result[PRESETS], a[PRESETS]);
        }
    }

    #[test]
    fn invalid_remote_presets_cannot_replace_a_valid_local_preset() {
        let local = json!({"savedTunings":[preset("ok", "Keep", 28)]});
        let mut bad = preset("ok", "Malformed", 1);
        bad["updatedAtIso"] = json!(TIME);
        let remote = json!({"savedTunings":[bad, preset("", "Missing id", 29)]});
        assert_eq!(apply(&local, &remote)[PRESETS], local[PRESETS]);
    }
}
