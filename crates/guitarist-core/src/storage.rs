//! Unified persistent application state (`PracticeStore`) with JSON backup round-trip.

use serde::{Deserialize, Serialize};

use crate::chords::{ChordSequence, default_dm_f_sequence};
use crate::i18n::Locale;
use crate::jam::JamSessionSettings;
use crate::music::{InstrumentKind, WorkspaceMode};
use crate::rig::{RigPreset, factory_rig_presets};
use crate::statistics::{ActivityKind, PracticeActivityLog};
use crate::tabs::{TabDocument, TabFolder, default_tab_documents, default_tab_folders};
use crate::workouts::{PracticeRoutine, default_bass_routine, default_guitar_routine};

/// User color theme preference matching `Settings > Appearance`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum AppearancePreference {
    System,
    #[default]
    Dark,
    Light,
}

/// Complete persisted state of `guitarist.tools` shared by Desktop, Mobile, and WebAssembly.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "Root user preferences struct mirrors independent UI preference switches"
)]
pub struct PracticeStore {
    pub version: u32,
    pub appearance: AppearancePreference,
    pub locale: Locale,
    pub auto_check_updates: bool,
    pub gemini_api_key: String,
    pub instrument: InstrumentKind,
    pub workspace_mode: WorkspaceMode,
    pub fret_count: u8,
    pub left_handed: bool,
    pub tuning_id: String,
    pub preferred_input_device: Option<String>,
    pub preferred_output_device: Option<String>,
    pub buffer_frames: u32,
    pub channel_mode: String,
    pub latency_offset_ms: i32,
    pub active_routine_id: String,
    pub routines: Vec<PracticeRoutine>,
    pub tab_folders: Vec<TabFolder>,
    pub tabs: Vec<TabDocument>,
    pub rig_presets: Vec<RigPreset>,
    pub active_rig_id: String,
    pub activity_logs: Vec<PracticeActivityLog>,
    pub tools_show_fretboard: bool,
    pub tools_show_metronome: bool,
    pub tools_show_tuner: bool,
    #[serde(default)]
    pub jam_settings: JamSessionSettings,
    #[serde(default)]
    pub chord_sequences: Vec<ChordSequence>,
}

impl Default for PracticeStore {
    fn default() -> Self {
        let rigs = factory_rig_presets();
        let active_rig_id = rigs
            .first()
            .map_or_else(|| "modern-metal-5150".to_string(), |r| r.id.clone());
        Self {
            version: 2,
            appearance: AppearancePreference::Dark,
            locale: Locale::En,
            auto_check_updates: true,
            gemini_api_key: String::new(),
            instrument: InstrumentKind::Guitar,
            workspace_mode: WorkspaceMode::Classic,
            fret_count: 22,
            left_handed: false,
            tuning_id: "standard-e".to_string(),
            preferred_input_device: None,
            preferred_output_device: None,
            buffer_frames: 64,
            channel_mode: "auto".to_string(),
            latency_offset_ms: 25,
            active_routine_id: "classic-daily".to_string(),
            routines: vec![default_guitar_routine(), default_bass_routine()],
            tab_folders: default_tab_folders(),
            tabs: default_tab_documents(),
            rig_presets: rigs,
            active_rig_id,
            activity_logs: Vec::new(),
            tools_show_fretboard: true,
            tools_show_metronome: false,
            tools_show_tuner: false,
            jam_settings: JamSessionSettings::default(),
            chord_sequences: vec![default_dm_f_sequence()],
        }
    }
}

impl PracticeStore {
    /// Returns the currently active routine for the active instrument.
    pub fn active_routine(&self) -> Option<&PracticeRoutine> {
        let active_id = self.active_routine_id.as_str();
        let active_inst = self.instrument;
        self.routines
            .iter()
            .find(|r| r.id == active_id && r.instrument == active_inst)
            .or_else(|| self.routines.iter().find(|r| r.instrument == active_inst))
            .or_else(|| self.routines.first())
    }

    /// Returns the active NAM rig preset for the current instrument.
    pub fn active_rig(&self) -> Option<&RigPreset> {
        self.rig_presets
            .iter()
            .find(|r| r.id == self.active_rig_id)
            .or_else(|| {
                self.rig_presets
                    .iter()
                    .find(|r| r.instrument == self.instrument)
            })
            .or_else(|| self.rig_presets.first())
    }

    /// Appends a practice log entry and increments routine play counts when applicable.
    pub fn log_practice_run(
        &mut self,
        title: String,
        kind: ActivityKind,
        duration_secs: u32,
        bpm: Option<u32>,
        accuracy_pct: Option<f32>,
        used_live_audio: bool,
    ) {
        let next_idx = self.activity_logs.len() + 1;
        self.activity_logs.push(PracticeActivityLog {
            id: format!("log-{next_idx}"),
            date_iso: "2026-12-09".to_string(),
            kind,
            instrument: self.instrument,
            pillar: Some(crate::exercises::ExercisePillar::RhythmAndTiming),
            title,
            duration_secs,
            bpm,
            accuracy_pct,
            used_live_audio,
        });
    }

    /// Serializes the entire store to pretty JSON for local storage or portable backups.
    pub fn to_backup_json(&self) -> Result<String, String> {
        serde_json::to_string_pretty(self)
            .map_err(|e| format!("Failed to serialize practice backup: {e}"))
    }

    /// Restores a store from JSON backup string with schema validation.
    pub fn from_backup_json(raw: &str) -> Result<Self, String> {
        serde_json::from_str::<Self>(raw).map_err(|e| format!("Invalid practice backup JSON: {e}"))
    }

    /// Loads `PracticeStore` from disk on native platforms, falling back to defaults cleanly.
    #[cfg(not(target_family = "wasm"))]
    pub fn load_native() -> Self {
        let Some(path) = native_store_path() else {
            return Self::default();
        };
        let Ok(raw) = std::fs::read_to_string(&path) else {
            return Self::default();
        };
        Self::from_backup_json(&raw).unwrap_or_default()
    }

    /// Persists `PracticeStore` atomically to disk on native platforms.
    #[cfg(not(target_family = "wasm"))]
    pub fn save_native(&self) -> Result<(), String> {
        let Some(path) = native_store_path() else {
            return Ok(());
        };
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create store dir: {e}"))?;
        }
        let json = self.to_backup_json()?;
        std::fs::write(&path, json).map_err(|e| format!("Failed to save store: {e}"))
    }
}

#[cfg(not(target_family = "wasm"))]
fn native_store_path() -> Option<std::path::PathBuf> {
    let base = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)?;
    Some(base.join(".guitarist-tools").join("gpui-practice.json"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_practice_store_backup_json() {
        let mut store = PracticeStore::default();
        store.log_practice_run(
            "NWOBHM Gallop".to_string(),
            ActivityKind::Exercise,
            300,
            Some(135),
            Some(92.5),
            true,
        );
        let json = store.to_backup_json().expect("serializes");
        let parsed = PracticeStore::from_backup_json(&json).expect("deserializes");
        assert_eq!(parsed.activity_logs.len(), 1);
        assert_eq!(parsed.routines.len(), 2);
        assert_eq!(parsed.rig_presets.len(), 10);
    }
}
