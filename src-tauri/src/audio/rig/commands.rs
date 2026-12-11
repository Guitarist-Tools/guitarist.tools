//! Tauri commands for the desktop live rig. Slow work (opening devices, building models and IR
//! convolvers) runs on the blocking pool so the UI thread never waits on it.

use std::path::PathBuf;
use std::sync::Arc;

use rig_core::metronome::MetronomeConfig;
use rig_session::{
    PedalSlot, PluginSlot, RigPresetFile, Tone3000AssetRef, delete_user_preset_in,
    is_preset_file_in_dir, list_user_presets, overwrite_user_preset_in, save_new_user_preset_in,
    user_presets_dir,
};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::chain::RigParams;
use super::engine::{
    LiveRigDriverOption, LiveRigEngine, LiveRigStartConfig, LiveRigStatus, list_live_rig_drivers,
};
use super::pedals::PedalSpec;

async fn blocking<T: Send + 'static>(
    engine: &State<'_, Arc<LiveRigEngine>>,
    what: &str,
    f: impl FnOnce(&LiveRigEngine) -> T + Send + 'static,
) -> Result<T, String> {
    let engine = Arc::clone(engine.inner());
    tauri::async_runtime::spawn_blocking(move || f(&engine))
        .await
        .map_err(|e| format!("Live rig {what} failed: {e}"))
}

#[tauri::command]
pub async fn live_rig_start(
    engine: State<'_, Arc<LiveRigEngine>>,
    config: LiveRigStartConfig,
) -> Result<LiveRigStatus, String> {
    blocking(&engine, "start", move |e| e.start(config)).await?
}

#[tauri::command]
pub async fn live_rig_stop(engine: State<'_, Arc<LiveRigEngine>>) -> Result<(), String> {
    blocking(&engine, "stop", LiveRigEngine::stop).await
}

#[tauri::command]
pub fn live_rig_set_params(
    engine: State<'_, Arc<LiveRigEngine>>,
    params: RigParams,
) -> Result<(), String> {
    engine.set_params(params)
}

/// `modelJson: null` unloads the amp model (signal passes through, as in the browser chain).
#[tauri::command]
pub async fn live_rig_load_model(
    engine: State<'_, Arc<LiveRigEngine>>,
    model_json: Option<String>,
) -> Result<(), String> {
    blocking(&engine, "model load", move |e| e.load_model(model_json)).await?
}

/// IR samples must already be at the running sample rate (the UI decodes them that way).
#[tauri::command]
pub async fn live_rig_set_ir(
    engine: State<'_, Arc<LiveRigEngine>>,
    samples: Option<Vec<f32>>,
    sample_rate: f64,
) -> Result<(), String> {
    blocking(&engine, "IR load", move |e| e.set_ir(samples, sample_rate)).await?
}

/// Enabled pedals in signal-chain order. Reverb IRs are generated here, so it runs off the UI thread.
#[tauri::command]
pub async fn live_rig_set_pedals(
    engine: State<'_, Arc<LiveRigEngine>>,
    pedals: Vec<PedalSpec>,
) -> Result<(), String> {
    blocking(&engine, "pedal update", move |e| e.set_pedals(pedals)).await?
}

#[tauri::command]
pub fn live_rig_set_input_channel(engine: State<'_, Arc<LiveRigEngine>>, channel: u32) {
    engine.set_input_channel(channel);
}

#[tauri::command]
pub fn live_rig_set_output_pair(engine: State<'_, Arc<LiveRigEngine>>, pair: u32) {
    engine.set_output_pair(pair);
}

#[tauri::command]
pub fn live_rig_set_output_open(engine: State<'_, Arc<LiveRigEngine>>, open: bool) {
    engine.set_output_open(open);
}

#[tauri::command]
pub fn live_rig_status(engine: State<'_, Arc<LiveRigEngine>>) -> LiveRigStatus {
    engine.status()
}

#[tauri::command]
pub async fn live_rig_list_drivers() -> Vec<LiveRigDriverOption> {
    tauri::async_runtime::spawn_blocking(list_live_rig_drivers)
        .await
        .unwrap_or_else(|_| list_live_rig_drivers())
}

/// A user-saved preset file stored inside the shared `%LOCALAPPDATA%\guitarist-tools\presets\`
/// folder so both the Tauri web app and standalone `rig` (egui / TUI) share the same library.
#[derive(Debug, Clone, Serialize)]
pub struct DesktopUserPresetEntry {
    pub path: String,
    pub name: String,
    pub preset: RigPresetFile,
}

#[tauri::command]
pub async fn rig_list_user_presets() -> Result<Vec<DesktopUserPresetEntry>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut entries = Vec::new();
        for item in list_user_presets() {
            if let Ok(raw) = std::fs::read_to_string(&item.path)
                && let Ok(preset) = serde_json::from_str::<RigPresetFile>(&raw)
            {
                entries.push(DesktopUserPresetEntry {
                    path: item.path.to_string_lossy().into_owned(),
                    name: item.name,
                    preset,
                });
            }
        }
        entries
    })
    .await
    .map_err(|e| format!("Failed to list user presets: {e}"))
}

#[tauri::command]
pub async fn rig_save_new_user_preset(
    preset: RigPresetFile,
) -> Result<DesktopUserPresetEntry, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = user_presets_dir();
        let saved_path = save_new_user_preset_in(&dir, &preset)?;
        Ok(DesktopUserPresetEntry {
            path: saved_path.to_string_lossy().into_owned(),
            name: preset.name.clone(),
            preset,
        })
    })
    .await
    .map_err(|e| format!("Failed to save new user preset: {e}"))?
}

/// Incoming overwrite payload from the web Rig Builder. `metronome` is optional so omitted web
/// saves preserve standalone `rig` metronome configuration instead of resetting it to defaults.
#[derive(Debug, Clone, Deserialize)]
pub struct OverwriteRigPresetInput {
    pub name: String,
    pub params: RigParams,
    pub pedals: Vec<PedalSlot>,
    #[serde(default)]
    pub plugins: Vec<PluginSlot>,
    pub model_path: Option<PathBuf>,
    #[serde(default)]
    pub model_id: Option<String>,
    #[serde(default)]
    pub model_tone3000: Option<Tone3000AssetRef>,
    pub ir_path: Option<PathBuf>,
    #[serde(default)]
    pub ir_id: Option<String>,
    #[serde(default)]
    pub ir_tone3000: Option<Tone3000AssetRef>,
    #[serde(default)]
    pub pickup: Option<String>,
    #[serde(default)]
    pub double_track: Option<bool>,
    #[serde(default)]
    pub metronome: Option<MetronomeConfig>,
}

/// Overwrites an existing user preset inside `user_presets_dir()`. Refuses any path outside the
/// user presets folder so checked-in/factory presets can never be modified. Preserves VST3
/// `plugins`, unchanged `model_path` / `ir_path`, and omitted `metronome` from the existing file.
fn matches_existing_asset(
    incoming_id: Option<&str>,
    incoming_t3k: Option<&Tone3000AssetRef>,
    prev_id: Option<&str>,
    prev_t3k: Option<&Tone3000AssetRef>,
    synth_prefix: &str,
) -> bool {
    if incoming_t3k != prev_t3k {
        return false;
    }
    if incoming_id == prev_id {
        return true;
    }
    // Standalone `rig` saves TONE3000 assets with `model_id`/`ir_id = None` + local `*_path` +
    // `*_tone3000`. The web UI synthesizes `t3k-nam-<model_id>` / `t3k-ir-<model_id>` when
    // loading that preset; preserve the standalone local file path on overwrite if unchanged.
    if prev_id.is_none()
        && let Some(t3k) = prev_t3k
    {
        return incoming_id == Some(format!("{synth_prefix}{}", t3k.model_id).as_str());
    }
    false
}

fn merge_overwritten_preset(
    existing: Option<RigPresetFile>,
    incoming: OverwriteRigPresetInput,
) -> RigPresetFile {
    let incoming_metronome = incoming.metronome;
    let mut merged = RigPresetFile {
        name: incoming.name,
        params: incoming.params,
        pedals: incoming.pedals,
        plugins: incoming.plugins,
        model_path: incoming.model_path,
        model_id: incoming.model_id,
        model_tone3000: incoming.model_tone3000,
        ir_path: incoming.ir_path,
        ir_id: incoming.ir_id,
        ir_tone3000: incoming.ir_tone3000,
        pickup: incoming.pickup,
        double_track: incoming.double_track,
        metronome: incoming_metronome.unwrap_or_default(),
    };
    if let Some(prev) = existing {
        if merged.plugins.is_empty() && !prev.plugins.is_empty() {
            merged.plugins = prev.plugins;
        }
        if merged.model_path.is_none()
            && matches_existing_asset(
                merged.model_id.as_deref(),
                merged.model_tone3000.as_ref(),
                prev.model_id.as_deref(),
                prev.model_tone3000.as_ref(),
                "t3k-nam-",
            )
        {
            merged.model_path = prev.model_path;
        }
        if merged.ir_path.is_none()
            && matches_existing_asset(
                merged.ir_id.as_deref(),
                merged.ir_tone3000.as_ref(),
                prev.ir_id.as_deref(),
                prev.ir_tone3000.as_ref(),
                "t3k-ir-",
            )
        {
            merged.ir_path = prev.ir_path;
        }
        if incoming_metronome.is_none() {
            merged.metronome = prev.metronome;
        }
    }
    merged
}

#[tauri::command]
pub async fn rig_overwrite_user_preset(
    path: String,
    preset: OverwriteRigPresetInput,
) -> Result<DesktopUserPresetEntry, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = user_presets_dir();
        let target = PathBuf::from(&path);
        if !is_preset_file_in_dir(&target, &dir) {
            return Err(format!(
                "Refusing to overwrite preset outside user presets folder ({})",
                dir.display()
            ));
        }
        let existing = std::fs::read_to_string(&target)
            .ok()
            .and_then(|raw| serde_json::from_str::<RigPresetFile>(&raw).ok());
        let merged = merge_overwritten_preset(existing, preset);
        overwrite_user_preset_in(&dir, &target, &merged)?;
        Ok(DesktopUserPresetEntry {
            path,
            name: merged.name.clone(),
            preset: merged,
        })
    })
    .await
    .map_err(|e| format!("Failed to overwrite user preset: {e}"))?
}

#[tauri::command]
pub async fn rig_delete_user_preset(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = user_presets_dir();
        delete_user_preset_in(&dir, &PathBuf::from(path))
    })
    .await
    .map_err(|e| format!("Failed to delete user preset: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_t3k(model_id: u64, format: &str) -> Tone3000AssetRef {
        Tone3000AssetRef {
            tone_id: 42,
            model_id,
            tone_title: "5150 III".to_string(),
            model_name: "Red".to_string(),
            creator: "toneguy".to_string(),
            format: format.to_string(),
            download_url: Some("https://www.tone3000.com/dl/model".to_string()),
        }
    }

    #[test]
    fn overwrite_preserves_standalone_t3k_paths_and_metronome_when_web_sends_synthesized_ids() {
        let existing = RigPresetFile {
            name: "Standalone T3K".to_string(),
            params: RigParams::default(),
            pedals: vec![],
            plugins: vec![],
            model_path: Some(PathBuf::from("/library/models/5150-t3k9912.nam")),
            model_id: None,
            model_tone3000: Some(sample_t3k(9912, "nam")),
            ir_path: Some(PathBuf::from("/library/irs/mesa-t3k7777.wav")),
            ir_id: None,
            ir_tone3000: Some(sample_t3k(7777, "ir")),
            pickup: None,
            double_track: None,
            metronome: MetronomeConfig {
                bpm: 145.0,
                ..MetronomeConfig::default()
            },
        };

        let incoming = OverwriteRigPresetInput {
            name: "Standalone T3K Tweaked".to_string(),
            params: RigParams::default(),
            pedals: vec![],
            plugins: vec![],
            model_path: None,
            model_id: Some("t3k-nam-9912".to_string()),
            model_tone3000: Some(sample_t3k(9912, "nam")),
            ir_path: None,
            ir_id: Some("t3k-ir-7777".to_string()),
            ir_tone3000: Some(sample_t3k(7777, "ir")),
            pickup: None,
            double_track: None,
            metronome: None,
        };

        let merged = merge_overwritten_preset(Some(existing), incoming);
        assert_eq!(
            merged.model_path,
            Some(PathBuf::from("/library/models/5150-t3k9912.nam"))
        );
        assert_eq!(
            merged.ir_path,
            Some(PathBuf::from("/library/irs/mesa-t3k7777.wav"))
        );
        assert!((merged.metronome.bpm - 145.0).abs() < 1e-6);
    }

    #[test]
    fn overwrite_clears_stale_paths_when_user_switches_model_or_ir() {
        let existing = RigPresetFile {
            name: "Old".to_string(),
            params: RigParams::default(),
            pedals: vec![],
            plugins: vec![],
            model_path: Some(PathBuf::from("/library/models/5150-t3k9912.nam")),
            model_id: None,
            model_tone3000: Some(sample_t3k(9912, "nam")),
            ir_path: Some(PathBuf::from("/library/irs/mesa-t3k7777.wav")),
            ir_id: None,
            ir_tone3000: Some(sample_t3k(7777, "ir")),
            pickup: None,
            double_track: None,
            metronome: MetronomeConfig::default(),
        };

        let incoming = OverwriteRigPresetInput {
            name: "Switched".to_string(),
            params: RigParams::default(),
            pedals: vec![],
            plugins: vec![],
            model_path: None,
            model_id: Some("t3k-nam-5555".to_string()),
            model_tone3000: Some(sample_t3k(5555, "nam")),
            ir_path: None,
            ir_id: Some("custom-uploaded-ir".to_string()),
            ir_tone3000: None,
            pickup: None,
            double_track: None,
            metronome: None,
        };

        let merged = merge_overwritten_preset(Some(existing), incoming);
        assert!(merged.model_path.is_none());
        assert!(merged.ir_path.is_none());
    }
}
