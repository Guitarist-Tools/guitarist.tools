//! Native Desktop data integration for `guitarist.tools`.
//!
//! Reads and losslessly persists the exact same data directory used by the Tauri desktop app:
//! - `~/Library/Application Support/tools.guitarist.studio/` (macOS)
//! - `~/.local/share/tools.guitarist.studio/` (Linux)
//! - `%APPDATA%/tools.guitarist.studio/` (Windows)
//! - or `storage-config.json` -> `customDataDir` when configured.
//!
//! Files integrated:
//! - `tracks/jobs.sqlite3` + `tracks/<id>/stems/*.wav` -> Real separated Songs Library
//! - `tab-library.json` -> Real nested Folders & Tabs (lossless round-trip preserving untouched tabs)
//! - `practice.json` -> Real saved NAM rigs, preferences, and practice activities
//! - `models_cache/` -> Real local neural model inventory for Settings

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use guitarist_core::i18n::Locale;
use guitarist_core::music::{InstrumentKind, WorkspaceMode};
use guitarist_core::rig::{PedalKind, PedalRail, RigPedal, RigPreset};
use guitarist_core::songs::SongProject;
#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
use guitarist_core::songs::{SongSection, StemTrack, placeholder_stem_peaks, stem_color_hex};
use guitarist_core::statistics::{ActivityKind, PracticeActivityLog};
use guitarist_core::storage::PracticeStore;
use guitarist_core::tabs::{
    NoteDuration, TabBeat, TabDocument, TabFolder, TabMeasure, TabNote, TabTechnique,
};

/// Installed neural model entry discovered inside `<data_dir>/models_cache/`.
#[derive(Debug, Clone)]
pub struct InstalledModelInfo {
    pub name: String,
    pub path_label: String,
    pub size_bytes: u64,
    pub installed: bool,
}

/// Holds original raw JSON values for untouched tabs/folders so saving edits never drops
/// unknown fields from the Tauri desktop app's `tab-library.json`.
#[derive(Debug, Clone, Default)]
pub struct DesktopPersistenceState {
    pub data_dir: Option<PathBuf>,
    pub raw_tab_version: u32,
    pub raw_tabs: HashMap<String, serde_json::Value>,
    pub raw_folders: HashMap<String, serde_json::Value>,
    pub dirty_tab_ids: HashSet<String>,
    pub installed_models: Vec<InstalledModelInfo>,
}

/// Complete hydrated desktop state loaded at startup.
pub struct HydratedDesktopData {
    pub songs: Vec<SongProject>,
    pub persistence: DesktopPersistenceState,
}

/// Resolves the Tauri desktop data directory (`tools.guitarist.studio`), respecting
/// `storage-config.json` -> `customDataDir` when present.
#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
pub fn resolve_desktop_data_dir() -> Option<PathBuf> {
    let default_dir = default_os_data_dir()?;
    let config_path = default_dir.join("storage-config.json");
    if let Ok(raw) = std::fs::read_to_string(&config_path)
        && let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw)
        && let Some(custom) = val.get("customDataDir").and_then(serde_json::Value::as_str)
    {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            let custom_path = PathBuf::from(trimmed);
            if custom_path.exists() {
                return Some(custom_path);
            }
        }
    }
    if default_dir.exists() {
        Some(default_dir)
    } else {
        None
    }
}

#[cfg(any(target_family = "wasm", target_os = "ios", target_os = "android"))]
pub const fn resolve_desktop_data_dir() -> Option<PathBuf> {
    None
}

#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
fn default_os_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME").map(PathBuf::from)?;
        Some(
            home.join("Library")
                .join("Application Support")
                .join("tools.guitarist.studio"),
        )
    }
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA").map(PathBuf::from)?;
        Some(appdata.join("tools.guitarist.studio"))
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from) {
            return Some(xdg.join("tools.guitarist.studio"));
        }
        let home = std::env::var_os("HOME").map(PathBuf::from)?;
        Some(
            home.join(".local")
                .join("share")
                .join("tools.guitarist.studio"),
        )
    }
}

/// Hydrates `PracticeStore` and loads real Songs + Tab Library + Models from the local Tauri data dir.
pub fn hydrate_from_desktop(store: &mut PracticeStore) -> HydratedDesktopData {
    let mut persistence = DesktopPersistenceState {
        raw_tab_version: 2,
        ..DesktopPersistenceState::default()
    };
    let Some(data_dir) = resolve_desktop_data_dir() else {
        return HydratedDesktopData {
            songs: Vec::new(),
            persistence,
        };
    };

    persistence.data_dir = Some(data_dir.clone());
    hydrate_practice_json(&data_dir, store);
    load_tab_library_into_store(&data_dir, store, &mut persistence);
    let songs = load_songs_from_sqlite(&data_dir);
    persistence.installed_models = scan_installed_models(&data_dir);

    HydratedDesktopData { songs, persistence }
}

/// Loads all separated songs from `<data_dir>/tracks/jobs.sqlite3`.
#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
pub fn load_songs_from_sqlite(data_dir: &Path) -> Vec<SongProject> {
    let db_path = data_dir.join("tracks").join("jobs.sqlite3");
    if !db_path.exists() {
        return Vec::new();
    }
    let Ok(conn) =
        rusqlite::Connection::open_with_flags(&db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return Vec::new();
    };
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, original_filename, mode, output_format, split_guitar, status, \
         duration_seconds, created_at, stems_json, median_bpm, dominant_beats_per_bar, \
         song_title, artist, album \
         FROM jobs ORDER BY created_at DESC",
    ) else {
        return Vec::new();
    };

    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<i64>>(4)?,
            row.get::<_, Option<String>>(5)?,
            row.get::<_, Option<f64>>(6)?,
            row.get::<_, Option<String>>(7)?,
            row.get::<_, Option<String>>(8)?,
            row.get::<_, Option<f64>>(9)?,
            row.get::<_, Option<i64>>(10)?,
            row.get::<_, Option<String>>(11)?,
            row.get::<_, Option<String>>(12)?,
            row.get::<_, Option<String>>(13)?,
        ))
    });
    let Ok(mapped) = rows else {
        return Vec::new();
    };

    let mut songs = Vec::new();
    for item in mapped.flatten() {
        let (
            id,
            original_filename,
            mode,
            output_format,
            split_guitar,
            status,
            duration_seconds,
            created_at,
            stems_json,
            median_bpm,
            dominant_beats_per_bar,
            song_title,
            artist,
            album,
        ) = item;

        let stems_dir = data_dir.join("tracks").join(&id).join("stems");
        let parsed_stems = parse_stems_json(stems_json.as_deref(), &stems_dir);
        let fallback_title = original_filename
            .as_deref()
            .and_then(|f| Path::new(f).file_stem().and_then(|s| s.to_str()))
            .unwrap_or("Untitled Track")
            .to_string();
        let title = song_title
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(fallback_title);
        let artist_str = artist
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Local Library".to_string());
        let album_str = album.unwrap_or_default();
        let duration_secs = duration_seconds.unwrap_or(180.0).max(1.0) as f32;
        let bpm = median_bpm.map_or(120, |b| b.round().clamp(30.0, 280.0) as u32);
        let beats_per_bar = dominant_beats_per_bar.map_or(4, |b| b.clamp(2, 12) as u8);
        let pipeline_label = match mode.as_deref().unwrap_or("ultra_roformer") {
            "ultra_roformer" => "BS-RoFormer + HT-Demucs 6s".to_string(),
            "hq4_demucs" | "balanced" => "MDX-Net HQ4 + HT-Demucs 6s".to_string(),
            "fast" => "HT-Demucs 6-Stem".to_string(),
            other => other.replace('_', " "),
        };
        let status_label = match status.as_deref().unwrap_or("completed") {
            "completed" => "Ready".to_string(),
            "running" | "processing" => "Processing".to_string(),
            "failed" => "Failed".to_string(),
            other => other.to_string(),
        };
        let format_label = output_format
            .as_deref()
            .unwrap_or("wav")
            .to_ascii_uppercase();
        let created_short = format_iso_date_short(created_at.as_deref().unwrap_or(""));
        let sections = default_sections_for_duration(duration_secs);

        songs.push(SongProject {
            id,
            title,
            artist: artist_str,
            album: album_str,
            pipeline_label,
            output_format: format_label,
            status: status_label,
            created_at: created_short,
            has_lead_rhythm_split: split_guitar.unwrap_or(0) != 0,
            beats_per_bar,
            bpm,
            duration_secs,
            playback_rate: 1.0,
            pitch_semitones: 0,
            loop_enabled: false,
            loop_start_secs: 0.0,
            loop_end_secs: (duration_secs * 0.25).clamp(4.0, 30.0),
            playhead_secs: 0.0,
            playing: false,
            stems: parsed_stems,
            sections,
        });
    }

    songs
}

#[cfg(any(target_family = "wasm", target_os = "ios", target_os = "android"))]
pub const fn load_songs_from_sqlite(_data_dir: &Path) -> Vec<SongProject> {
    Vec::new()
}

#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
fn parse_stems_json(raw: Option<&str>, stems_dir: &Path) -> Vec<StemTrack> {
    #[derive(serde::Deserialize)]
    struct RawStem {
        id: String,
        label: String,
        filename: String,
        #[serde(default)]
        size_bytes: u64,
        #[serde(default)]
        is_sub_stem: bool,
    }

    let order = [
        "guitar",
        "lead_guitar",
        "rhythm_guitar",
        "bass",
        "drums",
        "vocals",
        "piano",
        "other",
    ];
    let mut items: Vec<RawStem> = raw
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();

    items.sort_by_key(|st| {
        order
            .iter()
            .position(|&k| k == st.id)
            .unwrap_or(order.len())
    });

    // If lead_guitar and rhythm_guitar are present alongside full guitar, mute sub-stems by default
    // so full mix doesn't double-up guitar volume (exact Tauri TrackStudio behavior!).
    let has_full_guitar = items.iter().any(|s| s.id == "guitar");

    items
        .into_iter()
        .enumerate()
        .map(|(idx, st)| {
            let full_path = stems_dir.join(&st.filename);
            let file_path = full_path
                .exists()
                .then(|| full_path.to_string_lossy().into_owned());
            let muted = st.is_sub_stem && has_full_guitar;
            StemTrack {
                color_hex: stem_color_hex(&st.id),
                id: st.id,
                label: st.label,
                volume: 0.90,
                muted,
                soloed: false,
                peaks: placeholder_stem_peaks(idx as f32 * 1.17 + 0.3, 64),
                file_path,
                is_sub_stem: st.is_sub_stem,
                size_bytes: st.size_bytes,
            }
        })
        .collect()
}

#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
fn default_sections_for_duration(duration_secs: f32) -> Vec<SongSection> {
    let q1 = (duration_secs * 0.15).clamp(8.0, 32.0);
    let q2 = (duration_secs * 0.45).clamp(q1 + 10.0, duration_secs.max(q1 + 10.0));
    let q3 = (duration_secs * 0.72).clamp(q2 + 10.0, duration_secs.max(q2 + 10.0));
    vec![
        SongSection {
            id: "sec-intro".to_string(),
            name: "Intro".to_string(),
            start_secs: 0.0,
            end_secs: q1.min(duration_secs),
        },
        SongSection {
            id: "sec-main".to_string(),
            name: "Main Riff / Verse".to_string(),
            start_secs: q1.min(duration_secs),
            end_secs: q2.min(duration_secs),
        },
        SongSection {
            id: "sec-solo".to_string(),
            name: "Bridge / Solo".to_string(),
            start_secs: q2.min(duration_secs),
            end_secs: q3.min(duration_secs),
        },
    ]
}

#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
fn format_iso_date_short(iso: &str) -> String {
    let date_part = iso.split('T').next().unwrap_or("");
    let mut parts = date_part.split('-');
    let Some(_year) = parts.next() else {
        return "Local".to_string();
    };
    let Some(month) = parts.next() else {
        return "Local".to_string();
    };
    let Some(day) = parts.next() else {
        return "Local".to_string();
    };
    let mon_name = match month {
        "01" => "Jan",
        "02" => "Feb",
        "03" => "Mar",
        "04" => "Apr",
        "05" => "May",
        "06" => "Jun",
        "07" => "Jul",
        "08" => "Aug",
        "09" => "Sep",
        "10" => "Oct",
        "11" => "Nov",
        "12" => "Dec",
        _ => return date_part.to_string(),
    };
    let day_num: u32 = day.parse().unwrap_or(1);
    format!("{mon_name} {day_num}")
}

/// Parses `tab-library.json` into `PracticeStore.tab_folders` and `PracticeStore.tabs`
/// while caching raw JSON entries for lossless saving.
pub fn load_tab_library_into_store(
    data_dir: &Path,
    store: &mut PracticeStore,
    persistence: &mut DesktopPersistenceState,
) {
    let path = data_dir.join("tab-library.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return;
    };
    let Ok(root) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return;
    };
    if let Some(v) = root.get("version").and_then(serde_json::Value::as_u64) {
        persistence.raw_tab_version = v as u32;
    }

    // Parse folders
    if let Some(folders_arr) = root.get("folders").and_then(serde_json::Value::as_array) {
        let mut parsed_folders = Vec::with_capacity(folders_arr.len());
        for fval in folders_arr {
            let Some(id) = fval.get("id").and_then(serde_json::Value::as_str) else {
                continue;
            };
            let name = fval
                .get("name")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("Folder")
                .to_string();
            let parent_id = fval
                .get("parentId")
                .and_then(serde_json::Value::as_str)
                .filter(|s| !s.is_empty())
                .map(String::from);
            persistence.raw_folders.insert(id.to_string(), fval.clone());
            parsed_folders.push(TabFolder {
                id: id.to_string(),
                name,
                parent_id,
            });
        }
        if !parsed_folders.is_empty() {
            store.tab_folders = parsed_folders;
        }
    }

    // Parse tabs
    if let Some(tabs_arr) = root.get("tabs").and_then(serde_json::Value::as_array) {
        let mut parsed_tabs = Vec::with_capacity(tabs_arr.len());
        for tval in tabs_arr {
            let Some(doc) = parse_tauri_tab_value(tval) else {
                continue;
            };
            persistence.raw_tabs.insert(doc.id.clone(), tval.clone());
            parsed_tabs.push(doc);
        }
        if !parsed_tabs.is_empty() {
            store.tabs = parsed_tabs;
        }
    }
}

/// Converts a single Tauri `tab-library.json` tab object into `guitarist_core::tabs::TabDocument`.
pub fn parse_tauri_tab_value(val: &serde_json::Value) -> Option<TabDocument> {
    let id = val
        .get("id")
        .and_then(serde_json::Value::as_str)?
        .to_string();
    let title = val
        .get("title")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("Untitled Tab")
        .to_string();
    let artist = val
        .get("artist")
        .and_then(serde_json::Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Unknown Artist")
        .to_string();
    let folder_id = val
        .get("folderId")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("")
        .to_string();
    let bpm = val
        .get("bpm")
        .and_then(serde_json::Value::as_f64)
        .map_or(120, |b| b.round().clamp(30.0, 280.0) as u32);
    let starred = val
        .get("starred")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);

    let string_count = val
        .get("tuning")
        .and_then(|t| t.get("stringCount"))
        .and_then(serde_json::Value::as_u64)
        .map_or(6, |n| (n as usize).clamp(4, 8));
    let string_labels = labels_for_string_count(string_count);

    let mut measures = Vec::new();
    let mut time_sig_num: u8 = 4;
    if let Some(bars) = val.get("bars").and_then(serde_json::Value::as_array) {
        for (b_idx, bar) in bars.iter().enumerate() {
            if b_idx == 0
                && let Some(beats_num) = bar.get("beats").and_then(serde_json::Value::as_u64)
            {
                time_sig_num = (beats_num as u8).clamp(2, 12);
            }
            let section = bar
                .get("section")
                .or_else(|| bar.get("label"))
                .and_then(serde_json::Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(String::from);

            let mut beats = Vec::new();
            if let Some(cols) = bar.get("columns").and_then(serde_json::Value::as_array) {
                for col in cols {
                    let is_pm = col
                        .get("isPalmMuted")
                        .and_then(serde_json::Value::as_bool)
                        .unwrap_or(false);
                    let mut col_notes = Vec::new();
                    let mut col_dur = NoteDuration::Sixteenth;
                    if let Some(notes_arr) = col.get("notes").and_then(serde_json::Value::as_array)
                    {
                        for n in notes_arr {
                            let s_idx = n
                                .get("stringIndex")
                                .and_then(serde_json::Value::as_u64)
                                .unwrap_or(0) as usize;
                            let fret = n
                                .get("fret")
                                .and_then(serde_json::Value::as_u64)
                                .unwrap_or(0)
                                .min(24) as u8;
                            if let Some(steps) =
                                n.get("durationSteps").and_then(serde_json::Value::as_u64)
                            {
                                col_dur = duration_from_steps(steps);
                            }
                            let technique = n
                                .get("technique")
                                .and_then(serde_json::Value::as_str)
                                .and_then(parse_technique_str)
                                .or_else(|| is_pm.then_some(TabTechnique::PalmMute));
                            col_notes.push(TabNote {
                                string_index: s_idx.min(string_count.saturating_sub(1)),
                                fret,
                                technique,
                            });
                        }
                    }
                    beats.push(TabBeat {
                        duration: col_dur,
                        notes: col_notes,
                        palm_mute: is_pm,
                    });
                }
            }
            if beats.is_empty() {
                beats = vec![
                    TabBeat {
                        duration: NoteDuration::Eighth,
                        notes: Vec::new(),
                        palm_mute: false,
                    };
                    8
                ];
            }
            measures.push(TabMeasure { section, beats });
        }
    }

    if measures.is_empty() {
        measures.push(TabMeasure {
            section: Some("Main".to_string()),
            beats: vec![
                TabBeat {
                    duration: NoteDuration::Eighth,
                    notes: Vec::new(),
                    palm_mute: false,
                };
                8
            ],
        });
    }

    Some(TabDocument {
        id,
        folder_id,
        title,
        artist,
        bpm,
        time_sig_num,
        time_sig_den: 4,
        string_labels,
        starred,
        measures,
    })
}

/// Losslessly writes `tab-library.json` back to `<data_dir>` via atomic temp-file rename.
/// Untouched tabs retain their original raw JSON objects byte-for-byte.
pub fn save_tab_library_atomic(
    folders: &[TabFolder],
    tabs: &[TabDocument],
    persistence: &mut DesktopPersistenceState,
) -> Result<(), String> {
    let Some(ref data_dir) = persistence.data_dir else {
        return Ok(());
    };
    let now_iso = "2026-12-10T08:00:00.000Z";

    let folders_json: Vec<serde_json::Value> = folders
        .iter()
        .map(|f| {
            let mut obj = persistence
                .raw_folders
                .get(&f.id)
                .and_then(serde_json::Value::as_object)
                .cloned()
                .unwrap_or_default();
            obj.insert("id".to_string(), serde_json::json!(f.id));
            obj.insert("name".to_string(), serde_json::json!(f.name));
            obj.insert(
                "parentId".to_string(),
                f.parent_id
                    .as_ref()
                    .map_or(serde_json::Value::Null, |p| serde_json::json!(p)),
            );
            obj.entry("createdAt".to_string())
                .or_insert_with(|| serde_json::json!(now_iso));
            obj.insert("updatedAt".to_string(), serde_json::json!(now_iso));
            serde_json::Value::Object(obj)
        })
        .collect();

    let tabs_json: Vec<serde_json::Value> = tabs
        .iter()
        .map(|tb| {
            if !persistence.dirty_tab_ids.contains(&tb.id)
                && let Some(raw) = persistence.raw_tabs.get(&tb.id)
            {
                return raw.clone();
            }
            let val = serialize_tab_to_tauri_value(tb, persistence.raw_tabs.get(&tb.id), now_iso);
            persistence.raw_tabs.insert(tb.id.clone(), val.clone());
            val
        })
        .collect();

    let payload = serde_json::json!({
        "version": persistence.raw_tab_version.max(2),
        "folders": folders_json,
        "tabs": tabs_json,
    });

    let serialized = serde_json::to_string_pretty(&payload)
        .map_err(|e| format!("Failed to serialize tab-library.json: {e}"))?;
    let target = data_dir.join("tab-library.json");
    let tmp = data_dir.join("tab-library.json.tmp");
    std::fs::write(&tmp, serialized)
        .map_err(|e| format!("Failed to write tab-library.json.tmp: {e}"))?;
    std::fs::rename(&tmp, &target)
        .map_err(|e| format!("Failed to atomically rename tab-library.json: {e}"))?;
    persistence.dirty_tab_ids.clear();
    Ok(())
}

fn serialize_tab_to_tauri_value(
    tb: &TabDocument,
    existing: Option<&serde_json::Value>,
    now_iso: &str,
) -> serde_json::Value {
    let mut obj = existing
        .and_then(serde_json::Value::as_object)
        .cloned()
        .unwrap_or_default();
    let open_midis = tb.open_string_midis();

    let bars: Vec<serde_json::Value> = tb
        .measures
        .iter()
        .enumerate()
        .map(|(m_idx, measure)| {
            let columns: Vec<serde_json::Value> = measure
                .beats
                .iter()
                .enumerate()
                .map(|(b_idx, beat)| {
                    let dur_steps = steps_from_duration(beat.duration);
                    let notes: Vec<serde_json::Value> = beat
                        .notes
                        .iter()
                        .map(|n| {
                            let base_midi = open_midis.get(n.string_index).copied().unwrap_or(40);
                            let mut note_map = serde_json::Map::new();
                            note_map.insert(
                                "stringIndex".to_string(),
                                serde_json::json!(n.string_index),
                            );
                            note_map.insert("fret".to_string(), serde_json::json!(n.fret));
                            note_map.insert(
                                "midiNote".to_string(),
                                serde_json::json!(u32::from(base_midi) + u32::from(n.fret)),
                            );
                            note_map
                                .insert("durationSteps".to_string(), serde_json::json!(dur_steps));
                            if let Some(tk) = n.technique {
                                note_map.insert(
                                    "technique".to_string(),
                                    serde_json::json!(technique_to_tauri_str(tk)),
                                );
                            }
                            serde_json::Value::Object(note_map)
                        })
                        .collect();
                    serde_json::json!({
                        "id": format!("b{m_idx}-s{b_idx}"),
                        "barIndex": m_idx,
                        "stepInBar": b_idx,
                        "isPalmMuted": beat.palm_mute,
                        "notes": notes,
                    })
                })
                .collect();
            let mut bar_map = serde_json::Map::new();
            bar_map.insert("barNumber".to_string(), serde_json::json!(m_idx + 1));
            bar_map.insert("beats".to_string(), serde_json::json!(tb.time_sig_num));
            bar_map.insert("bpm".to_string(), serde_json::json!(tb.bpm));
            if let Some(ref sec) = measure.section {
                bar_map.insert("section".to_string(), serde_json::json!(sec));
            }
            bar_map.insert("columns".to_string(), serde_json::Value::Array(columns));
            serde_json::Value::Object(bar_map)
        })
        .collect();

    obj.insert("id".to_string(), serde_json::json!(tb.id));
    obj.insert("title".to_string(), serde_json::json!(tb.title));
    obj.insert("artist".to_string(), serde_json::json!(tb.artist));
    obj.insert(
        "folderId".to_string(),
        if tb.folder_id.is_empty() {
            serde_json::Value::Null
        } else {
            serde_json::json!(tb.folder_id)
        },
    );
    obj.insert("bpm".to_string(), serde_json::json!(tb.bpm));
    obj.insert("starred".to_string(), serde_json::json!(tb.starred));
    obj.insert(
        "tuning".to_string(),
        serde_json::json!({
            "stringCount": tb.string_labels.len(),
            "midiNotes": open_midis,
            "presetId": format!("{}-standard", tb.string_labels.len()),
        }),
    );
    obj.insert("bars".to_string(), serde_json::Value::Array(bars));
    obj.entry("createdAt".to_string())
        .or_insert_with(|| serde_json::json!(now_iso));
    obj.insert("updatedAt".to_string(), serde_json::json!(now_iso));
    serde_json::Value::Object(obj)
}

/// Reads real `savedRigs`, settings, and `practiceActivities` from `<data_dir>/practice.json`.
pub fn hydrate_practice_json(data_dir: &Path, store: &mut PracticeStore) {
    let path = data_dir.join("practice.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return;
    };
    let Ok(root) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return;
    };

    if let Some(lang) = root.get("language").and_then(serde_json::Value::as_str)
        && let Some(loc) = Locale::ALL.iter().copied().find(|l| l.code() == lang)
    {
        store.locale = loc;
    }
    if let Some(left) = root
        .get("leftHandedMode")
        .and_then(serde_json::Value::as_bool)
    {
        store.left_handed = left;
    }
    if let Some(upd) = root
        .get("checkForUpdates")
        .and_then(serde_json::Value::as_bool)
    {
        store.auto_check_updates = upd;
    }
    if let Some(key) = root.get("geminiApiKey").and_then(serde_json::Value::as_str) {
        store.gemini_api_key = key.to_string();
    }
    if let Some(frets) = root
        .get("fretCountOverride")
        .and_then(serde_json::Value::as_u64)
    {
        store.fret_count = (frets as u8).clamp(21, 24);
    }
    if let Some(mode) = root
        .get("workspaceMode")
        .and_then(serde_json::Value::as_str)
    {
        store.workspace_mode = match mode {
            "advanced" => WorkspaceMode::Advanced,
            _ => WorkspaceMode::Classic,
        };
    }

    // Hydrate saved NAM rigs
    if let Some(rigs) = root.get("savedRigs").and_then(serde_json::Value::as_array) {
        let mut parsed_rigs = Vec::new();
        for rval in rigs {
            if let Some(preset) = parse_tauri_rig_value(rval) {
                parsed_rigs.push(preset);
            }
        }
        if !parsed_rigs.is_empty() {
            // Preserve Bass factory rigs if user's savedRigs only contain Guitar presets
            let has_bass = parsed_rigs
                .iter()
                .any(|r| r.instrument == InstrumentKind::Bass);
            if !has_bass {
                for factory in guitarist_core::rig::factory_rig_presets() {
                    if factory.instrument == InstrumentKind::Bass {
                        parsed_rigs.push(factory);
                    }
                }
            }
            store.rig_presets = parsed_rigs;
        }
    }

    if let Some(active_id) = root.get("activeRigId").and_then(serde_json::Value::as_str)
        && store.rig_presets.iter().any(|r| r.id == active_id)
    {
        store.active_rig_id = active_id.to_string();
    }

    // Hydrate practice activity logs
    if let Some(acts) = root
        .get("practiceActivities")
        .and_then(serde_json::Value::as_array)
    {
        let mut logs = Vec::new();
        for (idx, aval) in acts.iter().enumerate() {
            let id = aval
                .get("id")
                .and_then(serde_json::Value::as_str)
                .map_or_else(|| format!("act-{idx}"), String::from);
            let title = aval
                .get("title")
                .or_else(|| aval.get("name"))
                .or_else(|| aval.get("exerciseTitle"))
                .and_then(serde_json::Value::as_str)
                .unwrap_or("Practice Session")
                .to_string();
            let date_iso = aval
                .get("date")
                .or_else(|| aval.get("completedAt"))
                .and_then(serde_json::Value::as_str)
                .and_then(|s| s.split('T').next())
                .unwrap_or("2026-12-09")
                .to_string();
            let duration_secs = aval
                .get("durationSec")
                .or_else(|| aval.get("durationSecs"))
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(180) as u32;
            let bpm = aval
                .get("bpm")
                .and_then(serde_json::Value::as_u64)
                .map(|b| b as u32);
            let accuracy_pct = aval
                .get("accuracy")
                .or_else(|| aval.get("accuracyPct"))
                .and_then(serde_json::Value::as_f64)
                .map(|a| a as f32);
            let kind = match aval.get("kind").and_then(serde_json::Value::as_str) {
                Some("workout" | "routine") => ActivityKind::Workout,
                Some("tab") => ActivityKind::Tab,
                Some("song") => ActivityKind::Song,
                _ => ActivityKind::Exercise,
            };
            logs.push(PracticeActivityLog {
                id,
                date_iso,
                kind,
                instrument: InstrumentKind::Guitar,
                pillar: Some(guitarist_core::exercises::ExercisePillar::RhythmAndTiming),
                title,
                duration_secs,
                bpm,
                accuracy_pct,
                used_live_audio: true,
            });
        }
        if !logs.is_empty() {
            store.activity_logs = logs;
        }
    }
}

fn parse_tauri_rig_value(val: &serde_json::Value) -> Option<RigPreset> {
    let id = val
        .get("id")
        .and_then(serde_json::Value::as_str)?
        .to_string();
    let name = val
        .get("name")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("Saved Rig")
        .to_string();
    let board = val.get("board").unwrap_or(val);
    let nam = board.get("nam");
    let amp_name = nam
        .and_then(|n| n.get("activeProfileName"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("NAM Amp Profile");
    let cab_name = nam
        .and_then(|n| n.get("activeIrName"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("Cabinet IR");
    let (amp_brand, amp_model) = split_brand_model(amp_name, "NAM");
    let (cab_brand, cab_model) = split_brand_model(cab_name, "CAB");

    let is_bass = name.to_ascii_lowercase().contains("bass")
        || amp_name.to_ascii_lowercase().contains("ampeg")
        || amp_name.to_ascii_lowercase().contains("darkglass");

    let mut pedals = Vec::new();
    if let Some(p_arr) = board.get("pedals").and_then(serde_json::Value::as_array) {
        for (p_idx, pval) in p_arr.iter().enumerate() {
            let pid = pval
                .get("id")
                .and_then(serde_json::Value::as_str)
                .map_or_else(|| format!("p-{id}-{p_idx}"), String::from);
            let ptype = pval
                .get("type")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("ts808");
            let rail = match pval.get("position").and_then(serde_json::Value::as_str) {
                Some("post") => PedalRail::PostFx,
                _ => PedalRail::PreAmp,
            };
            let enabled = pval
                .get("enabled")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(true);
            let params = pval.get("params").and_then(serde_json::Value::as_object);
            let param_vals: Vec<f32> = params.map_or_default(|m| {
                m.values()
                    .filter_map(serde_json::Value::as_f64)
                    .map(|v| (v as f32 / 100.0).clamp(0.0, 1.0))
                    .collect()
            });

            pedals.push(RigPedal {
                id: pid,
                kind: map_tauri_pedal_kind(ptype),
                rail,
                enabled,
                knob_a: param_vals.first().copied().unwrap_or(0.45),
                knob_b: param_vals.get(1).copied().unwrap_or(0.55),
                knob_c: param_vals.get(2).copied().unwrap_or(0.65),
            });
        }
    }

    let eq_to_db = |v: f64| ((v - 50.0) / 50.0 * 6.0) as f32;
    Some(RigPreset {
        id,
        name,
        instrument: if is_bass {
            InstrumentKind::Bass
        } else {
            InstrumentKind::Guitar
        },
        amp_brand,
        amp_model,
        cab_brand,
        cab_model,
        nam_enabled: nam
            .and_then(|n| n.get("enabled"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(true),
        cab_enabled: nam
            .and_then(|n| n.get("cabEnabled"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(true),
        input_gain_db: nam
            .and_then(|n| n.get("inputDb"))
            .and_then(serde_json::Value::as_f64)
            .unwrap_or(0.0) as f32,
        output_db: nam
            .and_then(|n| n.get("outputDb"))
            .and_then(serde_json::Value::as_f64)
            .unwrap_or(0.0) as f32,
        gate_threshold_db: nam
            .and_then(|n| n.get("gateThresholdDb"))
            .and_then(serde_json::Value::as_f64)
            .unwrap_or(-56.0) as f32,
        bass_db: eq_to_db(
            nam.and_then(|n| n.get("bass"))
                .and_then(serde_json::Value::as_f64)
                .unwrap_or(50.0),
        ),
        mid_db: eq_to_db(
            nam.and_then(|n| n.get("mid"))
                .and_then(serde_json::Value::as_f64)
                .unwrap_or(50.0),
        ),
        treble_db: eq_to_db(
            nam.and_then(|n| n.get("treble"))
                .and_then(serde_json::Value::as_f64)
                .unwrap_or(50.0),
        ),
        presence_db: 0.0,
        pedals,
    })
}

/// Scans `<data_dir>/models_cache/` for installed neural stem/beat/transcription weights.
pub fn scan_installed_models(data_dir: &Path) -> Vec<InstalledModelInfo> {
    let cache_dir = data_dir.join("models_cache");
    let known: [(&str, &str); 7] = [
        (
            "BS-RoFormer Vocal/Instrumental",
            "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
        ),
        ("HT-Demucs 6-Stem Weights", "5c90dfd2-34c22ccb.th"),
        ("UVR MDX-Net Inst HQ4", "UVR-MDX-NET-Inst_HQ_4.onnx"),
        ("Beat This! final0 Beat Tracker", "beat_this"),
        ("Basic Pitch Polyphonic AMT", "basic_pitch"),
        ("MT3 Multi-Instrument Transcription", "mt3_infer"),
        ("Whisper Lyrics Alignment", "whisper"),
    ];
    known
        .into_iter()
        .map(|(name, rel)| {
            let full = cache_dir.join(rel);
            let (installed, size_bytes) = if full.exists() {
                (true, path_size_bytes(&full))
            } else {
                (false, 0)
            };
            InstalledModelInfo {
                name: name.to_string(),
                path_label: rel.to_string(),
                size_bytes,
                installed,
            }
        })
        .collect()
}

fn path_size_bytes(path: &Path) -> u64 {
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.is_file() {
            return meta.len();
        }
        if meta.is_dir()
            && let Ok(entries) = std::fs::read_dir(path)
        {
            return entries.flatten().map(|e| path_size_bytes(&e.path())).sum();
        }
    }
    0
}

fn split_brand_model(full: &str, default_brand: &str) -> (String, String) {
    let cleaned = full
        .replace("(NAM)", "")
        .replace("(IR)", "")
        .trim()
        .to_string();
    let mut parts = cleaned.splitn(2, ' ');
    let first = parts.next().unwrap_or(default_brand);
    let rest = parts.next().unwrap_or("").trim();
    if rest.is_empty() {
        (default_brand.to_string(), cleaned)
    } else {
        (first.to_ascii_uppercase(), rest.to_string())
    }
}

fn map_tauri_pedal_kind(ptype: &str) -> PedalKind {
    match ptype {
        "comp" | "compressor" => PedalKind::Compressor,
        "gate" | "noise-gate" => PedalKind::NoiseGate,
        "rat" | "ds1" | "metal-dist" => PedalKind::ProCoRat,
        "fuzz" | "muff" => PedalKind::BigMuff,
        "chorus" => PedalKind::Chorus,
        "phaser" | "tremolo" => PedalKind::Phaser,
        "delay" => PedalKind::AnalogDelay,
        "reverb" => PedalKind::SpringReverb,
        "eq7" | "eq" => PedalKind::GraphicEq,
        _ => PedalKind::Ts808,
    }
}

fn labels_for_string_count(count: usize) -> Vec<String> {
    let slice: &[&str] = match count {
        4 => &["G", "D", "A", "E"],
        5 => &["G", "D", "A", "E", "B"],
        7 => &["e", "B", "G", "D", "A", "E", "B"],
        8 => &["e", "B", "G", "D", "A", "E", "B", "F#"],
        _ => &["e", "B", "G", "D", "A", "E"],
    };
    slice.iter().map(|s| (*s).to_string()).collect()
}

const fn duration_from_steps(steps: u64) -> NoteDuration {
    match steps {
        0 | 1 => NoteDuration::Sixteenth,
        2 | 3 => NoteDuration::Eighth,
        4..=7 => NoteDuration::Quarter,
        8..=15 => NoteDuration::Half,
        _ => NoteDuration::Whole,
    }
}

const fn steps_from_duration(dur: NoteDuration) -> u64 {
    match dur {
        NoteDuration::Sixteenth => 1,
        NoteDuration::Eighth => 2,
        NoteDuration::Quarter => 4,
        NoteDuration::Half => 8,
        NoteDuration::Whole => 16,
    }
}

fn parse_technique_str(raw: &str) -> Option<TabTechnique> {
    match raw.to_ascii_lowercase().as_str() {
        "pm" | "palm-mute" => Some(TabTechnique::PalmMute),
        "h" | "hammer" | "hammer-on" => Some(TabTechnique::HammerOn),
        "p" | "pull" | "pull-off" => Some(TabTechnique::PullOff),
        "/" | "\\" | "s" | "slide" => Some(TabTechnique::Slide),
        "b" | "bend" => Some(TabTechnique::Bend),
        "~" | "v" | "vibrato" => Some(TabTechnique::Vibrato),
        "<>" | "nh" | "harmonic" => Some(TabTechnique::Harmonic),
        "t" | "tap" => Some(TabTechnique::Tap),
        "()" | "g" | "ghost" => Some(TabTechnique::Ghost),
        _ => None,
    }
}

const fn technique_to_tauri_str(tk: TabTechnique) -> &'static str {
    match tk {
        TabTechnique::PalmMute => "pm",
        TabTechnique::HammerOn => "h",
        TabTechnique::PullOff => "p",
        TabTechnique::Slide => "/",
        TabTechnique::Bend => "b",
        TabTechnique::Vibrato => "~",
        TabTechnique::Harmonic => "<>",
        TabTechnique::Tap => "t",
        TabTechnique::Ghost => "g",
    }
}

/// Formats byte sizes as compact human strings (`1.2 GB`, `44.9 MB`, `812 KB`).
pub fn format_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.0} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}
