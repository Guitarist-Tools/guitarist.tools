//! Curated local AI model catalog, disk inventory, streaming downloader, and cleanup manager.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::runtime_pack::{DownloadProgressEvent, download_file_verified};
use crate::sidecars;
use crate::storage::DesktopStorage;

pub const MAGENTA_MRT3_MODEL_ID: &str = "magenta_mrt3_base";
pub const MAGENTA_MRT3_Q4_MODEL_ID: &str = "magenta_mrt3_q4";
pub const JAM_MODEL_IDS: &[&str] = &[MAGENTA_MRT3_Q4_MODEL_ID, MAGENTA_MRT3_MODEL_ID];

const APPLE_SILICON_PLATFORM_NOTE: &str = "Requires an Apple Silicon Mac (M1 Pro / M2 Pro / M3 Pro for 4-bit Fast; M2 Max / M3 Max / M4 Pro+ for 8-bit Studio).";
const Q4_MLXFN_SHA256: &str = "f0999d097cc3fcd89f5c8258730754b00a53a665259053f1a88261d1d7d69779";
const Q4_STATE_SHA256: &str = "b2118defb153b7b5bc31722c15b99cbfb0786e5a516de8fda64e9bf6c7da9752";

pub fn is_jam_model_id(model_id: &str) -> bool {
    let lower = model_id.trim().to_ascii_lowercase();
    JAM_MODEL_IDS.iter().any(|id| *id == lower)
}

#[derive(Debug, Clone, Copy)]
pub struct ModelFileSpec {
    pub rel_path: &'static str,
    pub url: Option<&'static str>,
    pub inline_content: Option<&'static str>,
    pub sha256: Option<&'static str>,
    pub approx_bytes: u64,
}

#[derive(Debug, Clone, Copy)]
pub struct LocalModelSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str, // "core-separation" | "ultra-separation" | "ai-jam"
    pub description: &'static str,
    pub approx_size_mb: u64,
    pub recommended: bool,
    pub apple_silicon_only: bool,
    pub files: &'static [ModelFileSpec],
}

impl LocalModelSpec {
    pub const fn is_supported_on(&self, os: &str, arch: &str) -> bool {
        if self.apple_silicon_only {
            matches!((os.as_bytes(), arch.as_bytes()), (b"macos", b"aarch64"))
        } else {
            true
        }
    }

    pub const fn is_supported_here(&self) -> bool {
        self.is_supported_on(std::env::consts::OS, std::env::consts::ARCH)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelStatus {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub approx_size_mb: u64,
    pub recommended: bool,
    pub supported: bool,
    pub platform_note: Option<String>,
    pub installed: bool,
    pub installed_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StandaloneEnvironmentSummary {
    pub ffmpeg_bundled: bool,
    pub models_cache_dir: String,
    pub total_installed_bytes: u64,
    pub models: Vec<LocalModelStatus>,
}

pub const LOCAL_MODEL_CATALOG: &[LocalModelSpec] = &[
    LocalModelSpec {
        id: "htdemucs_6s",
        name: "HT-Demucs 6-Stem",
        category: "core-separation",
        description: "Fast 6-stem separation (vocals, drums, bass, guitar, piano, other).",
        approx_size_mb: 53,
        recommended: true,
        apple_silicon_only: false,
        files: &[
            ModelFileSpec {
                rel_path: "5c90dfd2-34c22ccb.th",
                url: Some(
                    "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 55_500_000,
            },
            ModelFileSpec {
                rel_path: "htdemucs_6s.yaml",
                url: None,
                inline_content: Some("models: ['5c90dfd2']\n"),
                sha256: None,
                approx_bytes: 24,
            },
        ],
    },
    LocalModelSpec {
        id: "mdx_hq4",
        name: "UVR MDX-Net HQ4",
        category: "core-separation",
        description: "CoreML/ONNX-accelerated vocal & instrumental isolation for Studio Ensemble mode.",
        approx_size_mb: 56,
        recommended: true,
        apple_silicon_only: false,
        files: &[ModelFileSpec {
            rel_path: "UVR-MDX-NET-Inst_HQ_4.onnx",
            url: Some(
                "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Inst_HQ_4.onnx",
            ),
            inline_content: None,
            sha256: None,
            approx_bytes: 58_700_000,
        }],
    },
    LocalModelSpec {
        id: "beat_this",
        name: "Beat This! (final0)",
        category: "core-separation",
        description: "AI variable-tempo beat & downbeat detector for Smart Metronome and bar sync.",
        approx_size_mb: 78,
        recommended: true,
        apple_silicon_only: false,
        files: &[ModelFileSpec {
            rel_path: "beat_this/beat_this-final0.ckpt",
            url: Some("https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt"),
            inline_content: None,
            sha256: None,
            approx_bytes: 81_800_000,
        }],
    },
    LocalModelSpec {
        id: "bs_roformer",
        name: "BS-RoFormer (ep_317)",
        category: "ultra-separation",
        description: "Highest-precision vocal isolation (heavier GPU/MPS workload).",
        approx_size_mb: 610,
        recommended: false,
        apple_silicon_only: false,
        files: &[ModelFileSpec {
            rel_path: "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
            url: Some(
                "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/model_bs_roformer_ep_317_sdr_12.9755.ckpt",
            ),
            inline_content: None,
            sha256: None,
            approx_bytes: 639_600_000,
        }],
    },
    LocalModelSpec {
        id: MAGENTA_MRT3_Q4_MODEL_ID,
        name: "Magenta RealTime 3 — 4-bit Fast (GPTQ)",
        category: "ai-jam",
        description: "GPTQ 4-bit quantized Google Magenta MRT3 (CC-BY-4.0) for smooth <40 ms real-time jamming on M1 Pro, M2 Pro, M3 Pro, and newer Apple Silicon Macs.",
        approx_size_mb: 2250,
        recommended: true,
        apple_silicon_only: true,
        files: &[
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/musiccoca/spm.model",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/spm.model",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 500_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/musiccoca/pretrained_vector_quantizer.tflite",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/pretrained_vector_quantizer.tflite",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 72_400_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/musiccoca/mapper.tflite",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/mapper.tflite",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 86_200_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/musiccoca/text_encoder.tflite",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/text_encoder.tflite",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 418_700_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/spectrostream/spectrostream_encoder_step_state.safetensors",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/spectrostream/spectrostream_encoder_step_state.safetensors",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 1_700_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/spectrostream/spectrostream_encoder_step.mlxfn",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/spectrostream/spectrostream_encoder_step.mlxfn",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 104_500_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_base_q4_g64/mrt3_base_q4_g64_state.safetensors",
                url: Some(
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-q4-v1/mrt3_base_q4_g64_state.safetensors",
                ),
                inline_content: None,
                sha256: Some(Q4_STATE_SHA256),
                approx_bytes: 23_100_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_base_q4_g64/mrt3_base_q4_g64.mlxfn",
                url: Some(
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-q4-v1/mrt3_base_q4_g64.mlxfn",
                ),
                inline_content: None,
                sha256: Some(Q4_MLXFN_SHA256),
                approx_bytes: 1_546_200_000,
            },
        ],
    },
    LocalModelSpec {
        id: MAGENTA_MRT3_MODEL_ID,
        name: "Magenta RealTime 3 — 8-bit Studio",
        category: "ai-jam",
        description: "Official 8-bit Google Magenta MRT3 (CC-BY-4.0) full-precision export. Best for M2 Max, M3 Max, M4 Pro, and M5 Max Macs.",
        approx_size_mb: 3400,
        recommended: false,
        apple_silicon_only: true,
        files: &[
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/musiccoca/spm.model",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/spm.model",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 500_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/musiccoca/pretrained_vector_quantizer.tflite",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/pretrained_vector_quantizer.tflite",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 72_400_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/musiccoca/mapper.tflite",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/mapper.tflite",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 86_200_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/musiccoca/text_encoder.tflite",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/text_encoder.tflite",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 418_700_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/spectrostream/spectrostream_encoder_step_state.safetensors",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/spectrostream/spectrostream_encoder_step_state.safetensors",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 1_700_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/resources/spectrostream/spectrostream_encoder_step.mlxfn",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/spectrostream/spectrostream_encoder_step.mlxfn",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 104_500_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_base/mrt3_base_state.safetensors",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/models/mrt3_base/mrt3_base_state.safetensors",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 23_100_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_base/mrt3_base.mlxfn",
                url: Some(
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/models/mrt3_base/mrt3_base.mlxfn",
                ),
                inline_content: None,
                sha256: None,
                approx_bytes: 2_687_000_000,
            },
        ],
    },
];

pub fn find_model_spec(model_id: &str) -> Option<&'static LocalModelSpec> {
    let lower = model_id.trim().to_ascii_lowercase();
    LOCAL_MODEL_CATALOG
        .iter()
        .find(|spec| spec.id == lower || spec.id.replace('-', ":") == lower)
}

pub fn inspect_model_status(models_dir: &Path, spec: &LocalModelSpec) -> LocalModelStatus {
    let mut installed = true;
    let mut installed_bytes: u64 = 0;

    for file in spec.files {
        let full = models_dir.join(file.rel_path);
        match fs::metadata(&full) {
            Ok(meta) if meta.is_file() && meta.len() > 0 => {
                installed_bytes = installed_bytes.saturating_add(meta.len());
            }
            _ => {
                installed = false;
            }
        }
    }

    let supported = spec.is_supported_here();
    let platform_note = spec
        .apple_silicon_only
        .then(|| APPLE_SILICON_PLATFORM_NOTE.to_string());

    LocalModelStatus {
        id: spec.id.to_string(),
        name: spec.name.to_string(),
        category: spec.category.to_string(),
        description: spec.description.to_string(),
        approx_size_mb: spec.approx_size_mb,
        recommended: spec.recommended,
        supported,
        platform_note,
        installed,
        installed_bytes,
    }
}

pub fn list_local_models(
    app: &AppHandle,
    storage: &DesktopStorage,
) -> StandaloneEnvironmentSummary {
    let models_dir = storage.models_cache_dir();
    let models: Vec<LocalModelStatus> = LOCAL_MODEL_CATALOG
        .iter()
        .map(|spec| inspect_model_status(&models_dir, spec))
        .collect();
    let total_installed_bytes = compute_deduped_installed_bytes(&models_dir);

    StandaloneEnvironmentSummary {
        ffmpeg_bundled: sidecars::resolve_bundled_sidecar(app, storage, "ffmpeg").is_some(),
        models_cache_dir: models_dir.to_string_lossy().to_string(),
        total_installed_bytes,
        models,
    }
}

fn compute_deduped_installed_bytes(models_dir: &Path) -> u64 {
    let mut seen: HashSet<&str> = HashSet::new();
    let mut total: u64 = 0;
    for spec in LOCAL_MODEL_CATALOG {
        for file in spec.files {
            if !seen.insert(file.rel_path) {
                continue;
            }
            if let Ok(meta) = fs::metadata(models_dir.join(file.rel_path))
                && meta.is_file()
            {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

pub fn download_local_model(
    app: &AppHandle,
    storage: &DesktopStorage,
    model_id: &str,
) -> Result<LocalModelStatus, String> {
    let spec = find_model_spec(model_id)
        .ok_or_else(|| format!("Unknown local model ID: '{model_id}'."))?;
    if !spec.is_supported_here() {
        return Err(format!(
            "{} is not supported on this device. {APPLE_SILICON_PLATFORM_NOTE}",
            spec.name
        ));
    }

    let models_dir = storage.models_cache_dir();
    fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Failed to create models cache directory: {e}"))?;

    download_spec_files(app, &models_dir, spec)?;
    Ok(inspect_model_status(&models_dir, spec))
}

fn download_spec_files(
    app: &AppHandle,
    models_dir: &Path,
    spec: &LocalModelSpec,
) -> Result<(), String> {
    let url_files: Vec<&ModelFileSpec> = spec.files.iter().filter(|f| f.url.is_some()).collect();
    let url_count = url_files.len();
    let total_estimated: u64 = url_files.iter().map(|f| f.approx_bytes).sum::<u64>().max(1);
    let mut completed_before: u64 = 0;
    let mut url_index: usize = 0;

    for file in spec.files {
        let dest = models_dir.join(file.rel_path);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create model subdirectory: {e}"))?;
        }
        if let Some(inline) = file.inline_content {
            fs::write(&dest, inline.as_bytes())
                .map_err(|e| format!("Failed to write {}: {e}", file.rel_path))?;
            continue;
        }
        let Some(url) = file.url else { continue };
        url_index += 1;

        if let Ok(meta) = fs::metadata(&dest)
            && meta.is_file()
            && meta.len() > 0
        {
            completed_before = completed_before.saturating_add(meta.len().max(file.approx_bytes));
            continue;
        }

        let file_label =
            format_file_download_status(spec.name, file.rel_path, url_index, url_count);
        let prior = completed_before;
        let est_file = file.approx_bytes;
        let app_clone = app.clone();
        let id_owned = spec.id.to_string();

        download_file_verified(url, &dest, file.sha256, |done, total| {
            let (agg_done, agg_total) = if url_count > 1 {
                let effective_total =
                    total_estimated.max(prior.saturating_add(total.max(est_file)));
                (prior.saturating_add(done), effective_total)
            } else {
                (done, total)
            };
            let pct = agg_done
                .saturating_mul(100)
                .checked_div(agg_total)
                .map(|p| p.min(100) as u8);
            let _ = app_clone.emit(
                "models:download-progress",
                DownloadProgressEvent {
                    id: id_owned.clone(),
                    status: file_label.clone(),
                    completed: agg_done,
                    total: agg_total,
                    percent: pct,
                },
            );
        })?;

        let actual_len = fs::metadata(&dest).map_or(est_file, |m| m.len());
        completed_before = completed_before.saturating_add(actual_len.max(est_file));
    }

    Ok(())
}

fn format_file_download_status(name: &str, rel_path: &str, index: usize, count: usize) -> String {
    if count <= 1 {
        return format!("Downloading {name}");
    }
    let file_name = Path::new(rel_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(rel_path);
    format!("Downloading {name} ({index}/{count}: {file_name})")
}

pub fn delete_local_model(
    storage: &DesktopStorage,
    model_id: &str,
) -> Result<LocalModelStatus, String> {
    let spec = find_model_spec(model_id)
        .ok_or_else(|| format!("Unknown local model ID: '{model_id}'."))?;
    let models_dir = storage.models_cache_dir();
    delete_model_files(&models_dir, spec);
    Ok(inspect_model_status(&models_dir, spec))
}

fn delete_model_files(models_dir: &Path, spec: &LocalModelSpec) {
    let retained_shared: HashSet<&str> = LOCAL_MODEL_CATALOG
        .iter()
        .filter(|other| other.id != spec.id && inspect_model_status(models_dir, other).installed)
        .flat_map(|other| other.files.iter().map(|f| f.rel_path))
        .collect();

    for file in spec.files {
        if retained_shared.contains(file.rel_path) {
            continue;
        }
        let full = models_dir.join(file.rel_path);
        if full.is_file() {
            let _ = fs::remove_file(&full);
        }
        prune_empty_ancestors(full.parent(), models_dir);
    }
}

fn prune_empty_ancestors(start: Option<&Path>, stop_at: &Path) {
    let mut current = start;
    while let Some(dir) = current {
        if dir == stop_at || !dir.starts_with(stop_at) {
            break;
        }
        if fs::remove_dir(dir).is_err() {
            break;
        }
        current = dir.parent();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_model_specs_by_id() {
        assert_eq!(
            find_model_spec("htdemucs_6s").map(|s| s.id),
            Some("htdemucs_6s")
        );
        assert_eq!(find_model_spec("mdx_hq4").map(|s| s.id), Some("mdx_hq4"));
        assert_eq!(
            find_model_spec("beat_this").map(|s| s.id),
            Some("beat_this")
        );
        assert_eq!(
            find_model_spec("bs_roformer").map(|s| s.id),
            Some("bs_roformer")
        );
        assert_eq!(
            find_model_spec(MAGENTA_MRT3_MODEL_ID).map(|s| s.id),
            Some(MAGENTA_MRT3_MODEL_ID)
        );
        assert!(find_model_spec("nonexistent").is_none());
    }

    #[test]
    fn restricts_apple_silicon_only_models_by_platform() {
        let mrt3 = find_model_spec(MAGENTA_MRT3_MODEL_ID).expect("mrt3 spec");
        assert!(mrt3.is_supported_on("macos", "aarch64"));
        assert!(!mrt3.is_supported_on("macos", "x86_64"));
        assert!(!mrt3.is_supported_on("windows", "x86_64"));
        assert!(!mrt3.is_supported_on("linux", "aarch64"));

        let demucs = find_model_spec("htdemucs_6s").expect("demucs spec");
        assert!(demucs.is_supported_on("windows", "x86_64"));
        assert!(demucs.is_supported_on("linux", "x86_64"));
    }

    #[test]
    fn inspects_and_prunes_multi_file_mrt3_model() {
        let tmp = std::env::temp_dir().join(format!("gt-mrt3-model-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let spec = find_model_spec(MAGENTA_MRT3_MODEL_ID).unwrap();
        assert!(!inspect_model_status(&tmp, spec).installed);

        // Partial install should still report installed = false
        let first = tmp.join(spec.files[0].rel_path);
        fs::create_dir_all(first.parent().unwrap()).unwrap();
        fs::write(&first, b"partial").unwrap();
        let partial = inspect_model_status(&tmp, spec);
        assert!(!partial.installed);
        assert_eq!(partial.installed_bytes, 7);

        // Full install reports installed = true
        for file in spec.files {
            let full = tmp.join(file.rel_path);
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            fs::write(&full, b"weights").unwrap();
        }
        let installed = inspect_model_status(&tmp, spec);
        assert!(installed.installed);
        assert_eq!(installed.installed_bytes, (spec.files.len() as u64) * 7);

        // Delete removes all files and empty subdirectories
        delete_model_files(&tmp, spec);
        assert!(!tmp.join("magenta-rt-v3").exists());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn deleting_one_mrt3_variant_preserves_shared_resources_for_the_other() {
        let tmp = std::env::temp_dir().join(format!("gt-mrt3-shared-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let q4 = find_model_spec(MAGENTA_MRT3_Q4_MODEL_ID).expect("q4 spec");
        let base = find_model_spec(MAGENTA_MRT3_MODEL_ID).expect("base spec");
        for spec in [q4, base] {
            for file in spec.files {
                let full = tmp.join(file.rel_path);
                fs::create_dir_all(full.parent().unwrap()).unwrap();
                fs::write(&full, b"1234567890").unwrap();
            }
        }
        assert!(inspect_model_status(&tmp, q4).installed);
        assert!(inspect_model_status(&tmp, base).installed);
        // 6 shared + 2 q4 + 2 base = 10 unique files * 10 bytes = 100 bytes
        assert_eq!(compute_deduped_installed_bytes(&tmp), 100);

        // Removing 8-bit must keep shared resources intact for 4-bit
        delete_model_files(&tmp, base);
        assert!(!inspect_model_status(&tmp, base).installed);
        assert!(inspect_model_status(&tmp, q4).installed);

        // Removing the remaining 4-bit variant cleans up everything
        delete_model_files(&tmp, q4);
        assert!(!inspect_model_status(&tmp, q4).installed);
        assert!(!tmp.join("magenta-rt-v3").exists());
        let _ = fs::remove_dir_all(&tmp);
    }
}
