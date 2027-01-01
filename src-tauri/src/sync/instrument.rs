//! Paired instrument preferences use the last accepted computer snapshot as their common base.
//! Neither device needs a reliable wall clock. A fresh opt-in always starts from the computer.

use serde_json::{Value, json};

use super::merge::SyncMergeSummary;

/// Match the supported string counts and pitch bounds in src/domain/tuning.ts.
pub(super) fn valid_pitches(tuning: &Value, instrument: &str) -> bool {
    let Some(notes) = tuning["midiNotes"].as_array() else {
        return false;
    };
    matches!(
        (instrument, notes.len()),
        ("guitar", 6..=8) | ("bass", 4..=6)
    ) && tuning["stringCount"].as_u64() == Some(notes.len() as u64)
        && tuning.get("instrument").is_none_or(|tag| tag == instrument)
        && notes.iter().all(|n| matches!(n.as_u64(), Some(21..=76)))
}

/// Reconstruct only supported fields, even inside the nested tuning and mode objects.
fn preferences(doc: &Value) -> Option<Value> {
    let mode = &doc["workspaceMode"];
    let instrument = mode["instrument"].as_str()?;
    let profile = mode["profile"].as_str()?;
    let tuning = &doc["guitarTuning"];
    let preset = tuning["presetId"].as_str()?;
    if !matches!(profile, "classic" | "advanced")
        || !valid_pitches(tuning, instrument)
        || preset.is_empty()
        || preset.len() > 64
        || !preset
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return None;
    }
    let left = doc
        .get("leftHandedMode")
        .map_or(Some(false), Value::as_bool)?;
    let mut snapshot = json!({
        "workspaceMode": {"instrument": instrument, "profile": profile},
        "guitarTuning": {
            "stringCount": tuning["stringCount"], "presetId": preset, "midiNotes": tuning["midiNotes"]
        },
        "leftHandedMode": left
    });
    if tuning.get("instrument").is_some() || instrument == "bass" {
        snapshot["guitarTuning"]["instrument"] = json!(instrument);
    }
    if let Some(frets) = doc.get("fretCountOverride").filter(|v| !v.is_null()) {
        if !matches!(frets.as_u64(), Some(22 | 24)) {
            return None;
        }
        snapshot["fretCountOverride"] = frets.clone();
    }
    if let Some(span) = doc.get("handSpan").filter(|v| !v.is_null()) {
        let low = span["lowMaxFret"].as_u64()?;
        let mid = span["midMaxFret"].as_u64()?;
        if !(3..=7).contains(&low) || !(9..=15).contains(&mid) || mid - 7 < low - 1 {
            return None;
        }
        snapshot["handSpan"] = json!({"lowMaxFret": low, "midMaxFret": mid});
    }
    Some(snapshot)
}

// Mirror switchInstrumentWorkspace for device-local state. Never import the other device's
// pedalboard or parked workspaces. The frontend resolves missing/deleted rigs on reload.
fn switch_workspace(doc: &mut Value, previous: &Value, from: &str, to: &str) {
    let mut parked = json!({});
    for (key, saved_key) in [
        ("guitarTuning", "tuning"),
        ("fretCountOverride", "fretCountOverride"),
        ("handSpan", "handSpan"),
        ("activeRigId", "activeRigId"),
        ("pedalboard", "pedalboard"),
        ("activeTodayWorkoutId", "activeTodayWorkoutId"),
    ] {
        if let Some(value) = previous.get(key) {
            parked[saved_key] = value.clone();
        }
    }
    if let Some(tab) = previous.pointer("/exercisePrefs/exercisesNav/lastTab") {
        parked["lastExerciseTab"] = tab.clone();
    }
    let restored = &previous["parkedWorkspaces"][to];
    doc["parkedWorkspaces"] = json!({(from): parked});
    for key in ["activeRigId", "pedalboard"] {
        if let Some(value) = restored.get(key) {
            doc[key] = value.clone();
        } else if let Some(fields) = doc.as_object_mut() {
            fields.remove(key);
        }
    }
    if let Some(nav) = doc
        .pointer_mut("/exercisePrefs/exercisesNav")
        .and_then(Value::as_object_mut)
    {
        nav.insert(
            "lastTab".into(),
            restored
                .get("lastExerciseTab")
                .cloned()
                .unwrap_or_else(|| json!("gallop-sync")),
        );
    }
    let workouts = doc["customWorkouts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|w| w["instrument"].as_str().unwrap_or("guitar") == to)
        .filter_map(|w| w["id"].as_str());
    let selected = workouts.min_by_key(|id| {
        (
            doc["activeTodayWorkoutId"] != *id,
            restored["activeTodayWorkoutId"] != *id,
        )
    });
    if let Some(id) = selected {
        doc["activeTodayWorkoutId"] = json!(id);
    } else if let Some(fields) = doc.as_object_mut() {
        fields.remove("activeTodayWorkoutId");
    }
}

/// Keep local edits since the common base. On the computer that resolves conflicts in
/// its favor. On the client it preserves edits made while the request was in flight.
fn apply(doc: &mut Value, previous: &Value, incoming: &Value, base: &Value) -> bool {
    let current = preferences(previous);
    let local = current.as_ref().unwrap_or(base);
    let mut next = incoming.clone();
    if local["workspaceMode"]["profile"] != base["workspaceMode"]["profile"] {
        next["workspaceMode"]["profile"] = local["workspaceMode"]["profile"].clone();
    }
    if local["leftHandedMode"] != base["leftHandedMode"] {
        next["leftHandedMode"] = local["leftHandedMode"].clone();
    }
    // Keep a family switch, tuning and neck together. Within a family, tuning and
    // fret count can be edited independently.
    let family = &local["workspaceMode"]["instrument"];
    let switching = family != &base["workspaceMode"]["instrument"]
        || family != &incoming["workspaceMode"]["instrument"];
    let keys = ["guitarTuning", "fretCountOverride", "handSpan"];
    let keep_setup = switching
        && (family != &base["workspaceMode"]["instrument"]
            || keys.iter().any(|key| local[*key] != base[*key]));
    if keep_setup {
        next["workspaceMode"]["instrument"] = family.clone();
    }
    for key in keys {
        if keep_setup || (!switching && local[key] != base[key]) {
            next[key] = local[key].clone();
        }
    }
    if let Some(fields) = next.as_object_mut() {
        for key in ["fretCountOverride", "handSpan"] {
            if fields.get(key).is_some_and(Value::is_null) {
                fields.remove(key);
            }
        }
    }
    if current.as_ref() == Some(&next) {
        return false;
    }
    if let (Some(from), Some(to)) = (
        previous["workspaceMode"]["instrument"].as_str(),
        next["workspaceMode"]["instrument"].as_str(),
    ) && matches!(from, "guitar" | "bass")
        && from != to
    {
        switch_workspace(doc, previous, from, to);
    }
    let (Some(fields), Value::Object(snapshot)) = (doc.as_object_mut(), next) else {
        return false;
    };
    fields.remove("fretCountOverride");
    fields.remove("handSpan");
    fields.extend(snapshot);
    true
}

pub(super) fn merge_on_host(
    merged: &mut Value,
    host: &Value,
    client: &Value,
    baseline: Option<&Value>,
    session: &str,
) -> bool {
    let Some(base) = baseline
        .filter(|b| b["id"] == session)
        .and_then(|b| preferences(&b["preferences"]))
    else {
        return false;
    };
    let Some(incoming) = preferences(client) else {
        return false;
    };
    preferences(host).is_some() && apply(merged, host, &incoming, &base)
}

pub(super) fn receive(
    merged: &mut Value,
    previous: &Value,
    sent: &Value,
    response: &Value,
    summary: &mut SyncMergeSummary,
) -> Option<Value> {
    let id = response["instrumentSyncId"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 64);
    let (Some(id), Some(incoming)) = (id, preferences(&response["practice"])) else {
        summary.instrument_sync_unavailable = true;
        return None;
    };
    let base = preferences(sent);
    summary.changed_instrument_preferences = apply(
        merged,
        previous,
        &incoming,
        base.as_ref().unwrap_or(&incoming),
    );
    Some(json!({"id": id, "preferences": incoming}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::merge::merge_practice_documents;

    fn computer() -> Value {
        json!({
            "workspaceMode":{"instrument":"guitar","profile":"advanced"},
            "guitarTuning":{"stringCount":7,"presetId":"7-bb-standard","midiNotes":[63,58,54,49,44,39,34]},
            "fretCountOverride":24, "leftHandedMode":true,
            "theme":"dark", "language":"en", "globalRigEnabled":true, "activeRigId":"mac",
        })
    }

    fn tablet() -> Value {
        json!({
            "workspaceMode":{"instrument":"guitar","profile":"classic"},
            "guitarTuning":{"stringCount":6,"presetId":"6-standard","midiNotes":[64,59,55,50,45,40]},
            "leftHandedMode":false, "theme":"light", "language":"fr",
            "globalRigEnabled":false, "activeRigId":"ipad",
        })
    }

    fn pull(local: &mut Value, sent: &Value, host: &Value) -> (Value, SyncMergeSummary) {
        let (mut merged, mut summary) = merge_practice_documents(local, host);
        let response = json!({"practice":host, "instrumentSyncId":"session"});
        let next = receive(&mut merged, local, sent, &response, &mut summary).expect("accepted");
        *local = merged;
        (next, summary)
    }

    #[test]
    fn first_sync_takes_only_the_computer_setup_then_combines_independent_edits() {
        let mut host = computer();
        host["guitarTuning"]["appearance"] = json!("dark");
        host["workspaceMode"]["zoom"] = json!(2);
        let mut client = tablet();
        assert!(!merge_on_host(
            &mut host,
            &computer(),
            &client,
            None,
            "session"
        ));
        let (base, summary) = pull(&mut client, &tablet(), &host);
        assert!(summary.changed_instrument_preferences);
        assert_eq!(client["workspaceMode"], computer()["workspaceMode"]);
        assert_eq!(client["guitarTuning"], computer()["guitarTuning"]);
        assert_eq!(client["fretCountOverride"], 24);
        assert_eq!(client["leftHandedMode"], true);
        assert!(base["preferences"].get("language").is_none());
        for key in ["theme", "language", "globalRigEnabled", "activeRigId"] {
            assert_eq!(client[key], tablet()[key]);
        }
        let previous = client.clone();
        assert!(
            !pull(&mut client, &previous, &host)
                .1
                .changed_instrument_preferences
        );

        host["workspaceMode"]["profile"] = json!("classic");
        client["guitarTuning"] = tablet()["guitarTuning"].clone();
        client
            .as_object_mut()
            .expect("practice")
            .remove("fretCountOverride");
        let prior = host.clone();
        assert!(merge_on_host(
            &mut host,
            &prior,
            &client,
            Some(&base),
            "session"
        ));
        assert_eq!(host["workspaceMode"]["profile"], "classic");
        assert_eq!(host["guitarTuning"], client["guitarTuning"]);
        assert!(host.get("fretCountOverride").is_none());
        assert_eq!(host["theme"], "dark");
        let sent = client.clone();
        pull(&mut client, &sent, &host);
        assert_eq!(preferences(&client), preferences(&host));
    }

    #[test]
    fn conflicts_favor_host_and_in_flight_changes_survive_until_next_sync() {
        let mut client = tablet();
        let (base, _) = pull(&mut client, &tablet(), &computer());
        client["fretCountOverride"] = json!(22);
        let mut host = computer();
        host.as_object_mut()
            .expect("practice")
            .remove("fretCountOverride");
        let prior = host.clone();
        assert!(!merge_on_host(
            &mut host,
            &prior,
            &client,
            Some(&base),
            "session"
        ));
        let sent = client.clone();
        client["leftHandedMode"] = json!(false);
        let (next, _) = pull(&mut client, &sent, &host);
        assert!(client.get("fretCountOverride").is_none());
        assert_eq!(client["leftHandedMode"], false);
        assert!(!merge_on_host(
            &mut host,
            &prior,
            &client,
            Some(&next),
            "new-session"
        ));
        assert!(merge_on_host(
            &mut host,
            &prior,
            &client,
            Some(&next),
            "session"
        ));
        assert_eq!(host["leftHandedMode"], false);
    }

    #[test]
    fn family_switch_parks_local_tweaks_and_restores_the_local_bass_workspace() {
        let mut host = computer();
        host["workspaceMode"]["instrument"] = json!("bass");
        host["guitarTuning"] = json!({
            "instrument":"bass","stringCount":4,"presetId":"4-bass-standard","midiNotes":[43,38,33,28]
        });
        let mut local = tablet();
        local["pedalboard"] = json!({"gain":0.4});
        local["exercisePrefs"] = json!({"exercisesNav":{"lastTab":"gallop-sync"}});
        local["parkedWorkspaces"] =
            json!({"bass":{"activeRigId":"bass-rig","pedalboard":{"gain":0.3}}});
        let sent = local.clone();
        pull(&mut local, &sent, &host);
        assert_eq!(
            local["parkedWorkspaces"]["guitar"]["pedalboard"],
            sent["pedalboard"]
        );
        assert_eq!(
            local["parkedWorkspaces"]["guitar"]["tuning"],
            sent["guitarTuning"]
        );
        assert!(local["parkedWorkspaces"].get("bass").is_none());
        assert_eq!(local["activeRigId"], "bass-rig");
        assert_eq!(local["pedalboard"]["gain"], 0.3);
        assert_eq!(preferences(&local), preferences(&host));
    }

    #[test]
    fn older_hosts_and_invalid_payloads_cannot_change_preferences() {
        let mut invalid = computer();
        invalid["guitarTuning"]["midiNotes"][0] = json!(127);
        for response in [
            json!({"practice":computer()}),
            json!({"practice":invalid, "instrumentSyncId":"session"}),
        ] {
            let mut local = tablet();
            let mut summary = SyncMergeSummary::default();
            assert!(receive(&mut local, &tablet(), &tablet(), &response, &mut summary).is_none());
            assert!(summary.instrument_sync_unavailable);
            assert_eq!(local, tablet());
        }
        let mut wrong_family = computer();
        wrong_family["workspaceMode"]["instrument"] = json!("bass");
        assert!(preferences(&wrong_family).is_none());
    }

    #[test]
    fn hand_span_validates_merges_parks_and_clears() {
        let mut host = computer();
        host["handSpan"] = json!({"lowMaxFret": 5, "midMaxFret": 12});
        let mut client = tablet();
        let (base, summary) = pull(&mut client, &tablet(), &host);
        assert!(summary.changed_instrument_preferences);
        assert_eq!(
            client["handSpan"],
            json!({"lowMaxFret": 5, "midMaxFret": 12})
        );

        // Client updates handSpan independently of host profile change.
        host["workspaceMode"]["profile"] = json!("classic");
        client["handSpan"] = json!({"lowMaxFret": 6, "midMaxFret": 13});
        let prior = host.clone();
        assert!(merge_on_host(
            &mut host,
            &prior,
            &client,
            Some(&base),
            "session"
        ));
        assert_eq!(host["workspaceMode"]["profile"], "classic");
        assert_eq!(host["handSpan"], json!({"lowMaxFret": 6, "midMaxFret": 13}));
        let sent = client.clone();
        let (base2, _) = pull(&mut client, &sent, &host);

        // Clearing handSpan propagates to host and removes null cleanly.
        client.as_object_mut().expect("practice").remove("handSpan");
        let prior2 = host.clone();
        assert!(merge_on_host(
            &mut host,
            &prior2,
            &client,
            Some(&base2),
            "session"
        ));
        assert!(host.get("handSpan").is_none());

        // Switching instrument parks handSpan with the outgoing workspace.
        let mut local = tablet();
        local["handSpan"] = json!({"lowMaxFret": 4, "midMaxFret": 11});
        local["parkedWorkspaces"] = json!({"bass": {"activeRigId": "bass-rig"}});
        let mut bass_host = computer();
        bass_host["workspaceMode"]["instrument"] = json!("bass");
        bass_host["guitarTuning"] = json!({
            "instrument":"bass","stringCount":4,"presetId":"4-bass-standard","midiNotes":[43,38,33,28]
        });
        let sent_local = local.clone();
        pull(&mut local, &sent_local, &bass_host);
        assert_eq!(
            local["parkedWorkspaces"]["guitar"]["handSpan"],
            json!({"lowMaxFret": 4, "midMaxFret": 11})
        );
        assert!(local.get("handSpan").is_none());

        // Invalid handSpan values are rejected by preferences().
        for bad in [
            json!({"lowMaxFret": 2, "midMaxFret": 11}),
            json!({"lowMaxFret": 8, "midMaxFret": 15}),
            json!({"lowMaxFret": 4, "midMaxFret": 8}),
            json!({"lowMaxFret": 4, "midMaxFret": 16}),
            json!({"lowMaxFret": 5, "midMaxFret": 10}),
            json!({"lowMaxFret": 4.5, "midMaxFret": 11}),
            json!({"lowMaxFret": "5", "midMaxFret": 12}),
        ] {
            let mut invalid = computer();
            invalid["handSpan"] = bad;
            assert!(preferences(&invalid).is_none());
        }
    }
}
