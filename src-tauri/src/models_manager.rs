//! Curated local AI model catalog, disk inventory, streaming downloader, and cleanup manager.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::runtime_pack::{DownloadProgressEvent, download_parts_verified};
use crate::sidecars;
use crate::storage::DesktopStorage;

pub const BS_ROFORMER_SIX_STEM_MODEL_ID: &str = "bs_roformer_6s";
pub const MAGENTA_MRT3_MODEL_ID: &str = "magenta_mrt3_base";
pub const MAGENTA_MRT3_Q8_CB8_MODEL_ID: &str = "magenta_mrt3_q8_cb8";
pub const MAGENTA_MRT3_Q6_MODEL_ID: &str = "magenta_mrt3_q6";
pub const MAGENTA_MRT3_MIXED_MODEL_ID: &str = "magenta_mrt3_mixed";
pub const MAGENTA_MRT3_Q4_MODEL_ID: &str = "magenta_mrt3_q4";
pub const JAM_MODEL_IDS: &[&str] = &[
    MAGENTA_MRT3_Q8_CB8_MODEL_ID,
    MAGENTA_MRT3_Q6_MODEL_ID,
    MAGENTA_MRT3_MIXED_MODEL_ID,
    MAGENTA_MRT3_Q4_MODEL_ID,
    MAGENTA_MRT3_MODEL_ID,
];

const APPLE_SILICON_PLATFORM_NOTE: &str = "Requires an Apple Silicon Mac (M1 Pro+ for 8-bit Compact / 6-bit / Mixed / 4-bit; M2 Max / M3 Max / M4 Pro+ for 8-bit Studio).";
const INTEL_MACOS_UNSUPPORTED_NOTE: &str =
    "Requires Apple Silicon macOS, Windows, or Linux (unavailable on legacy Intel macOS).";
const HTDEMUCS_6S_CKPT_SHA256: &str =
    "34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd";
const MDX_HQ4_ONNX_SHA256: &str =
    "3c4b5b9b05090fdf238f38ba5046813982d50e2a652e9cb3324ea79720c3c9c8";
const BEAT_THIS_FINAL0_CKPT_SHA256: &str =
    "8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331";
const BS_ROFORMER_EP317_CKPT_SHA256: &str =
    "5b84f37e8d444c8cb30c79d77f613a41c05868ff9c9ac6c7049c00aefae115aa";
const BS_ROFORMER_SW_CKPT_SHA256: &str =
    "24e7d35ee9c64415673d3fd33e06a67cac2c103c5df6267ba1576459c775916e";
const BS_ROFORMER_SW_YAML_SHA256: &str =
    "b558996f1e25eb48798bd6502505a5de94c4f966d6edfb1a0420f06cc40b501a";
const MRT3_SPM_SHA256: &str = "ff325a99b61ba5726cf6437cde6eefbb633dbaa363a684f7a97ed99b55202cca";
const MRT3_VQ_SHA256: &str = "7a8a19e2119ad405818eae84a331a970f1a582b3389d4bfd27814f75b455a444";
const MRT3_MAPPER_SHA256: &str = "2f9743cc8f121a588b69c7f4d79a2a4111ce81864cbde8830054cd5e97f3d717";
const MRT3_TEXT_ENCODER_SHA256: &str =
    "e1222e3418cbe8cc2623939571bae8e9ab6f0d511404b0d83da69f4e6e11b272";
const MRT3_SS_STATE_SHA256: &str =
    "7bfe9ad28fe12e1b227f868712e8bdfa84ebab27b25d710f326018e0723b7997";
const MRT3_SS_ENCODER_SHA256: &str =
    "a44a3feed1f727072180be7124382163738fbf66973aedc50fea94e7502f4961";
const MRT3_BASE_STATE_SHA256: &str =
    "52fb8edcf2005bc1b559d6f6e8332f1240ee1097ba80cb807aa8245b6aaebb1c";
const MRT3_BASE_MLXFN_SHA256: &str =
    "a03e8611f1ac79c47970868c54566ed11bc0dfac205003028e3b390c8016edb1";
const Q8_CB8_MLXFN_SHA256: &str =
    "86316420966003524f579bd7ad02ce86cce550282f166ed6fe5c1724640ac104";
const Q6_MLXFN_SHA256: &str = "d6bbdea8f4b424a1029512dcacdef26df95c1c8e48ec0c1440ace55b38e37ea8";
const MIXED_MLXFN_SHA256: &str = "7b56ff5fa3d2d42513a73af17433dd8368deb917a03c7a6e8d65051a4ab9e4b6";
const Q4_MLXFN_SHA256: &str = "f0999d097cc3fcd89f5c8258730754b00a53a665259053f1a88261d1d7d69779";
const EXPORTED_STATE_SHA256: &str =
    "b2118defb153b7b5bc31722c15b99cbfb0786e5a516de8fda64e9bf6c7da9752";

pub fn is_jam_model_id(model_id: &str) -> bool {
    let lower = model_id.trim().to_ascii_lowercase();
    JAM_MODEL_IDS.iter().any(|id| *id == lower)
}

#[derive(Debug, Clone, Copy)]
pub struct ModelFileSpec {
    pub rel_path: &'static str,
    /// Ordered part URLs concatenated into the final file (single entry for normal files, `.part0`/`.part1` for splits).
    pub urls: &'static [&'static str],
    /// Optional alternative full-file mirror URLs tried in order if `urls` fails.
    pub fallback_urls: &'static [&'static str],
    pub inline_content: Option<&'static str>,
    pub sha256: Option<&'static str>,
    pub approx_bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlatformSupport {
    All,
    AppleSiliconOnly,
    NotIntelMacOs,
}

impl PlatformSupport {
    pub const fn is_supported_on(self, os: &str, arch: &str) -> bool {
        match self {
            Self::All => true,
            Self::AppleSiliconOnly => {
                matches!((os.as_bytes(), arch.as_bytes()), (b"macos", b"aarch64"))
            }
            Self::NotIntelMacOs => {
                !matches!((os.as_bytes(), arch.as_bytes()), (b"macos", b"x86_64"))
            }
        }
    }

    pub const fn note(self) -> Option<&'static str> {
        match self {
            Self::All => None,
            Self::AppleSiliconOnly => Some(APPLE_SILICON_PLATFORM_NOTE),
            Self::NotIntelMacOs => Some(INTEL_MACOS_UNSUPPORTED_NOTE),
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct LocalModelSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str, // "core-separation" | "ultra-separation" | "ai-jam"
    pub description: &'static str,
    pub approx_size_mb: u64,
    pub recommended: bool,
    pub platform_support: PlatformSupport,
    pub files: &'static [ModelFileSpec],
}

impl LocalModelSpec {
    pub const fn is_supported_on(&self, os: &str, arch: &str) -> bool {
        self.platform_support.is_supported_on(os, arch)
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

const MRT3_SPM_FILE: ModelFileSpec = ModelFileSpec {
    rel_path: "magenta-rt-v3/resources/musiccoca/spm.model",
    urls: &[
        "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/spm.model",
    ],
    fallback_urls: &[],
    inline_content: None,
    sha256: Some(MRT3_SPM_SHA256),
    approx_bytes: 500_000,
};
const MRT3_VQ_FILE: ModelFileSpec = ModelFileSpec {
    rel_path: "magenta-rt-v3/resources/musiccoca/pretrained_vector_quantizer.tflite",
    urls: &[
        "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/pretrained_vector_quantizer.tflite",
    ],
    fallback_urls: &[],
    inline_content: None,
    sha256: Some(MRT3_VQ_SHA256),
    approx_bytes: 72_400_000,
};
const MRT3_MAPPER_FILE: ModelFileSpec = ModelFileSpec {
    rel_path: "magenta-rt-v3/resources/musiccoca/mapper.tflite",
    urls: &[
        "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/mapper.tflite",
    ],
    fallback_urls: &[],
    inline_content: None,
    sha256: Some(MRT3_MAPPER_SHA256),
    approx_bytes: 86_200_000,
};
const MRT3_TEXT_ENCODER_FILE: ModelFileSpec = ModelFileSpec {
    rel_path: "magenta-rt-v3/resources/musiccoca/text_encoder.tflite",
    urls: &[
        "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/musiccoca/text_encoder.tflite",
    ],
    fallback_urls: &[],
    inline_content: None,
    sha256: Some(MRT3_TEXT_ENCODER_SHA256),
    approx_bytes: 418_700_000,
};
const MRT3_SS_STATE_FILE: ModelFileSpec = ModelFileSpec {
    rel_path: "magenta-rt-v3/resources/spectrostream/spectrostream_encoder_step_state.safetensors",
    urls: &[
        "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/spectrostream/spectrostream_encoder_step_state.safetensors",
    ],
    fallback_urls: &[],
    inline_content: None,
    sha256: Some(MRT3_SS_STATE_SHA256),
    approx_bytes: 1_700_000,
};
const MRT3_SS_ENCODER_FILE: ModelFileSpec = ModelFileSpec {
    rel_path: "magenta-rt-v3/resources/spectrostream/spectrostream_encoder_step.mlxfn",
    urls: &[
        "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/resources/spectrostream/spectrostream_encoder_step.mlxfn",
    ],
    fallback_urls: &[],
    inline_content: None,
    sha256: Some(MRT3_SS_ENCODER_SHA256),
    approx_bytes: 104_500_000,
};

pub const LOCAL_MODEL_CATALOG: &[LocalModelSpec] = &[
    LocalModelSpec {
        id: "htdemucs_6s",
        name: "HT-Demucs 6-Stem",
        category: "core-separation",
        description: "Fast 6-stem separation (vocals, drums, bass, guitar, piano, other).",
        approx_size_mb: 53,
        recommended: true,
        platform_support: PlatformSupport::All,
        files: &[
            ModelFileSpec {
                rel_path: "5c90dfd2-34c22ccb.th",
                urls: &[
                    "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(HTDEMUCS_6S_CKPT_SHA256),
                approx_bytes: 55_500_000,
            },
            ModelFileSpec {
                rel_path: "htdemucs_6s.yaml",
                urls: &[],
                fallback_urls: &[],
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
        platform_support: PlatformSupport::All,
        files: &[ModelFileSpec {
            rel_path: "UVR-MDX-NET-Inst_HQ_4.onnx",
            urls: &[
                "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Inst_HQ_4.onnx",
            ],
            fallback_urls: &[],
            inline_content: None,
            sha256: Some(MDX_HQ4_ONNX_SHA256),
            approx_bytes: 58_700_000,
        }],
    },
    LocalModelSpec {
        id: "beat_this",
        name: "Beat This! (final0)",
        category: "core-separation",
        description: "Detects beats and downbeats to keep the Metronome and bar count in sync with tempo changes.",
        approx_size_mb: 78,
        recommended: true,
        platform_support: PlatformSupport::All,
        files: &[ModelFileSpec {
            rel_path: "beat_this/beat_this-final0.ckpt",
            urls: &["https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt"],
            fallback_urls: &[],
            inline_content: None,
            sha256: Some(BEAT_THIS_FINAL0_CKPT_SHA256),
            approx_bytes: 81_800_000,
        }],
    },
    LocalModelSpec {
        id: BS_ROFORMER_SIX_STEM_MODEL_ID,
        name: "BS-RoFormer 6-Stem (SW)",
        category: "ultra-separation",
        description: "Band-Split RoPE Transformer for all 6 stems (vocals, drums, bass, guitar, piano, other). Best bass/guitar separation across extreme registers.",
        approx_size_mb: 699,
        recommended: false,
        platform_support: PlatformSupport::NotIntelMacOs,
        files: &[
            ModelFileSpec {
                rel_path: "BS-Roformer-SW.ckpt",
                urls: &[
                    "https://github.com/nomadkaraoke/python-audio-separator/releases/download/model-configs/BS-Roformer-SW.ckpt",
                ],
                fallback_urls: &[
                    "https://huggingface.co/enerjazzer/BS-ROFO-SW-Fixed/resolve/main/BS-Rofo-SW-Fixed.ckpt",
                ],
                inline_content: None,
                sha256: Some(BS_ROFORMER_SW_CKPT_SHA256),
                approx_bytes: 699_412_152,
            },
            ModelFileSpec {
                rel_path: "BS-Roformer-SW.yaml",
                urls: &[
                    "https://github.com/nomadkaraoke/python-audio-separator/releases/download/model-configs/BS-Roformer-SW.yaml",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(BS_ROFORMER_SW_YAML_SHA256),
                approx_bytes: 2_800,
            },
        ],
    },
    LocalModelSpec {
        id: "bs_roformer",
        name: "BS-RoFormer (ep_317)",
        category: "ultra-separation",
        description: "Highest-precision vocal isolation (heavier GPU/MPS workload).",
        approx_size_mb: 610,
        recommended: false,
        platform_support: PlatformSupport::All,
        files: &[ModelFileSpec {
            rel_path: "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
            urls: &[
                "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/model_bs_roformer_ep_317_sdr_12.9755.ckpt",
            ],
            fallback_urls: &[],
            inline_content: None,
            sha256: Some(BS_ROFORMER_EP317_CKPT_SHA256),
            approx_bytes: 639_600_000,
        }],
    },
    LocalModelSpec {
        id: MAGENTA_MRT3_Q8_CB8_MODEL_ID,
        name: "Magenta RealTime 3 — 8-bit Compact (8 Codebooks)",
        category: "ai-jam",
        description: "Full 8-bit Google Magenta MRT3 (CC-BY-4.0) with 8 RVQ audio codebooks (~38.5 ms/frame on M1 Pro). Full 8-bit musicality in real time on M1/M2/M3 Pro.",
        approx_size_mb: 3400,
        recommended: true,
        platform_support: PlatformSupport::AppleSiliconOnly,
        files: &[
            MRT3_SPM_FILE,
            MRT3_VQ_FILE,
            MRT3_MAPPER_FILE,
            MRT3_TEXT_ENCODER_FILE,
            MRT3_SS_STATE_FILE,
            MRT3_SS_ENCODER_FILE,
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_q8_cb8/mrt3_q8_cb8_state.safetensors",
                urls: &[
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-variants-v1/mrt3_q8_cb8_state.safetensors",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(EXPORTED_STATE_SHA256),
                approx_bytes: 23_083_511,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_q8_cb8/mrt3_q8_cb8.mlxfn",
                urls: &[
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-variants-v1/mrt3_q8_cb8.mlxfn.part0",
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-variants-v1/mrt3_q8_cb8.mlxfn.part1",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(Q8_CB8_MLXFN_SHA256),
                approx_bytes: 2_686_031_141,
            },
        ],
    },
    LocalModelSpec {
        id: MAGENTA_MRT3_Q6_MODEL_ID,
        name: "Magenta RealTime 3 — 6-bit High Fidelity",
        category: "ai-jam",
        description: "6-bit quantized Google Magenta MRT3 (CC-BY-4.0) with all 12 codebooks (~39.5 ms/frame on M1 Pro). Near-8-bit harmony and full top-end detail.",
        approx_size_mb: 2820,
        recommended: false,
        platform_support: PlatformSupport::AppleSiliconOnly,
        files: &[
            MRT3_SPM_FILE,
            MRT3_VQ_FILE,
            MRT3_MAPPER_FILE,
            MRT3_TEXT_ENCODER_FILE,
            MRT3_SS_STATE_FILE,
            MRT3_SS_ENCODER_FILE,
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_q6_g64/mrt3_q6_g64_state.safetensors",
                urls: &[
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-variants-v1/mrt3_q6_g64_state.safetensors",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(EXPORTED_STATE_SHA256),
                approx_bytes: 23_083_511,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_q6_g64/mrt3_q6_g64.mlxfn",
                urls: &[
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-variants-v1/mrt3_q6_g64.mlxfn",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(Q6_MLXFN_SHA256),
                approx_bytes: 2_116_183_337,
            },
        ],
    },
    LocalModelSpec {
        id: MAGENTA_MRT3_MIXED_MODEL_ID,
        name: "Magenta RealTime 3 — Mixed 8/5-bit Balanced",
        category: "ai-jam",
        description: "Mixed-precision Google Magenta MRT3 (CC-BY-4.0): 8-bit Depth & Audio Decoders + 5-bit Backbone, all 12 codebooks (~39.2 ms/frame on M1 Pro).",
        approx_size_mb: 2590,
        recommended: false,
        platform_support: PlatformSupport::AppleSiliconOnly,
        files: &[
            MRT3_SPM_FILE,
            MRT3_VQ_FILE,
            MRT3_MAPPER_FILE,
            MRT3_TEXT_ENCODER_FILE,
            MRT3_SS_STATE_FILE,
            MRT3_SS_ENCODER_FILE,
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_mixed_d8_b5/mrt3_mixed_d8_b5_state.safetensors",
                urls: &[
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-variants-v1/mrt3_mixed_d8_b5_state.safetensors",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(EXPORTED_STATE_SHA256),
                approx_bytes: 23_083_511,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_mixed_d8_b5/mrt3_mixed_d8_b5.mlxfn",
                urls: &[
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-variants-v1/mrt3_mixed_d8_b5.mlxfn",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(MIXED_MLXFN_SHA256),
                approx_bytes: 1_879_563_689,
            },
        ],
    },
    LocalModelSpec {
        id: MAGENTA_MRT3_Q4_MODEL_ID,
        name: "Magenta RealTime 3 — 4-bit Fast (GPTQ)",
        category: "ai-jam",
        description: "GPTQ 4-bit quantized Google Magenta MRT3 (CC-BY-4.0, ~35.1 ms/frame on M1 Pro). Maximum GPU headroom for lower-bandwidth Apple Silicon Macs.",
        approx_size_mb: 2250,
        recommended: false,
        platform_support: PlatformSupport::AppleSiliconOnly,
        files: &[
            MRT3_SPM_FILE,
            MRT3_VQ_FILE,
            MRT3_MAPPER_FILE,
            MRT3_TEXT_ENCODER_FILE,
            MRT3_SS_STATE_FILE,
            MRT3_SS_ENCODER_FILE,
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_base_q4_g64/mrt3_base_q4_g64_state.safetensors",
                urls: &[
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-q4-v1/mrt3_base_q4_g64_state.safetensors",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(EXPORTED_STATE_SHA256),
                approx_bytes: 23_100_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_base_q4_g64/mrt3_base_q4_g64.mlxfn",
                urls: &[
                    "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/models-mrt3-q4-v1/mrt3_base_q4_g64.mlxfn",
                ],
                fallback_urls: &[],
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
        description: "Official 8-bit Google Magenta MRT3 (CC-BY-4.0) full 12-codebook export. Best for M2 Max, M3 Max, M4 Pro, and M5 Max Macs.",
        approx_size_mb: 3400,
        recommended: false,
        platform_support: PlatformSupport::AppleSiliconOnly,
        files: &[
            MRT3_SPM_FILE,
            MRT3_VQ_FILE,
            MRT3_MAPPER_FILE,
            MRT3_TEXT_ENCODER_FILE,
            MRT3_SS_STATE_FILE,
            MRT3_SS_ENCODER_FILE,
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_base/mrt3_base_state.safetensors",
                urls: &[
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/models/mrt3_base/mrt3_base_state.safetensors",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(MRT3_BASE_STATE_SHA256),
                approx_bytes: 23_100_000,
            },
            ModelFileSpec {
                rel_path: "magenta-rt-v3/models/mrt3_base/mrt3_base.mlxfn",
                urls: &[
                    "https://huggingface.co/google/magenta-realtime-3/resolve/mrt3-3.0.0/models/mrt3_base/mrt3_base.mlxfn",
                ],
                fallback_urls: &[],
                inline_content: None,
                sha256: Some(MRT3_BASE_MLXFN_SHA256),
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
    let platform_note = spec.platform_support.note().map(str::to_string);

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
        let note = spec.platform_support.note().unwrap_or_default();
        return Err(format!(
            "{} is not supported on this device. {note}",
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
    let url_files: Vec<&ModelFileSpec> = spec.files.iter().filter(|f| !f.urls.is_empty()).collect();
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
        if file.urls.is_empty() {
            continue;
        }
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

        download_file_with_mirrors(
            file.urls,
            file.fallback_urls,
            &dest,
            file.sha256,
            file.approx_bytes,
            |done, total| {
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
            },
        )?;

        let actual_len = fs::metadata(&dest).map_or(est_file, |m| m.len());
        completed_before = completed_before.saturating_add(actual_len.max(est_file));
    }

    Ok(())
}

/// Downloads `primary_parts` (concatenating multi-part splits) and falls back sequentially to
/// full-file `fallback_urls` mirrors if the primary download or SHA-256 verification fails.
fn download_file_with_mirrors<F>(
    primary_parts: &[&str],
    fallback_urls: &[&str],
    dest: &Path,
    expected_sha256: Option<&str>,
    approx_bytes: u64,
    mut on_progress: F,
) -> Result<String, String>
where
    F: FnMut(u64, u64),
{
    let mut last_err = match download_parts_verified(
        primary_parts,
        dest,
        expected_sha256,
        approx_bytes,
        &mut on_progress,
    ) {
        Ok(digest) => return Ok(digest),
        Err(err) => err,
    };

    for mirror_url in fallback_urls {
        match download_parts_verified(
            &[*mirror_url],
            dest,
            expected_sha256,
            approx_bytes,
            &mut on_progress,
        ) {
            Ok(digest) => return Ok(digest),
            Err(err) => last_err = err,
        }
    }

    Err(last_err)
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
            find_model_spec(BS_ROFORMER_SIX_STEM_MODEL_ID).map(|s| s.id),
            Some(BS_ROFORMER_SIX_STEM_MODEL_ID)
        );
        assert_eq!(
            find_model_spec("bs_roformer").map(|s| s.id),
            Some("bs_roformer")
        );
        assert_eq!(
            find_model_spec(MAGENTA_MRT3_MODEL_ID).map(|s| s.id),
            Some(MAGENTA_MRT3_MODEL_ID)
        );
        for id in JAM_MODEL_IDS {
            let spec = find_model_spec(id).expect("jam variant spec");
            assert_eq!(spec.category, "ai-jam");
            assert_eq!(spec.platform_support, PlatformSupport::AppleSiliconOnly);
            assert_eq!(spec.files.len(), 8);
            assert!(
                spec.files
                    .iter()
                    .all(|f| !f.urls.is_empty() && f.urls.iter().all(|u| u.starts_with("https://")))
            );
        }
        let q8_cb8 = find_model_spec(MAGENTA_MRT3_Q8_CB8_MODEL_ID).expect("q8_cb8 spec");
        assert_eq!(q8_cb8.files[7].urls.len(), 2);
        assert!(find_model_spec("nonexistent").is_none());
    }

    #[test]
    fn restricts_apple_silicon_only_models_by_platform() {
        let mrt3 = find_model_spec(MAGENTA_MRT3_MODEL_ID).expect("mrt3 spec");
        assert!(mrt3.is_supported_on("macos", "aarch64"));
        assert!(!mrt3.is_supported_on("macos", "x86_64"));
        assert!(!mrt3.is_supported_on("windows", "x86_64"));
        assert!(!mrt3.is_supported_on("linux", "aarch64"));

        let roformer_sw =
            find_model_spec(BS_ROFORMER_SIX_STEM_MODEL_ID).expect("bs_roformer_6s spec");
        assert!(roformer_sw.is_supported_on("macos", "aarch64"));
        assert!(!roformer_sw.is_supported_on("macos", "x86_64"));
        assert!(roformer_sw.is_supported_on("windows", "x86_64"));
        assert!(roformer_sw.is_supported_on("linux", "x86_64"));
        assert_eq!(roformer_sw.files.len(), 2);
        assert!(roformer_sw.files.iter().all(|f| f.sha256.is_some()));
        // Primary checkpoint must not concatenate mirrors into `urls`; secondary mirror belongs in `fallback_urls`.
        assert_eq!(roformer_sw.files[0].urls.len(), 1);
        assert_eq!(roformer_sw.files[0].fallback_urls.len(), 1);
        for spec in LOCAL_MODEL_CATALOG {
            for file in spec.files {
                if file.urls.len() > 1 {
                    assert!(
                        file.urls.iter().all(|u| u.contains(".part")),
                        "multi-URL `urls` in {} must only contain sequential .part splits, not mirrors",
                        file.rel_path
                    );
                }
            }
        }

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

    #[test]
    fn download_file_with_mirrors_falls_back_when_primary_fails_and_verifies_sha256() {
        use sha2::{Digest, Sha256};
        use std::fmt::Write as _;
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::thread;

        let payload = b"bs-roformer-verified-checkpoint-bytes";
        let expected_sha =
            Sha256::digest(payload)
                .iter()
                .fold(String::with_capacity(64), |mut acc, b| {
                    let _ = write!(acc, "{b:02x}");
                    acc
                });

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock mirror server");
        let port = listener.local_addr().expect("addr").port();
        let server = thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut req_buf = [0u8; 1024];
                let n = stream.read(&mut req_buf).expect("read req");
                let req = String::from_utf8_lossy(&req_buf[..n]);
                if req.starts_with("GET /primary ") {
                    let resp = "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                } else {
                    let head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        payload.len()
                    );
                    let _ = stream.write_all(head.as_bytes());
                    let _ = stream.write_all(payload);
                }
            }
        });

        let tmp = std::env::temp_dir().join(format!("gt-mirror-fallback-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).expect("mkdir");
        let dest = tmp.join("model.ckpt");

        let primary = format!("http://127.0.0.1:{port}/primary");
        let fallback = format!("http://127.0.0.1:{port}/mirror");
        let digest = download_file_with_mirrors(
            &[primary.as_str()],
            &[fallback.as_str()],
            &dest,
            Some(expected_sha.as_str()),
            payload.len() as u64,
            |_, _| {},
        )
        .expect("mirror fallback must succeed");

        assert_eq!(digest, expected_sha);
        assert_eq!(fs::read(&dest).expect("read dest"), payload);

        server.join().expect("server thread");
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn all_downloaded_catalog_files_pin_lowercase_hex_sha256() {
        for spec in LOCAL_MODEL_CATALOG {
            for file in spec.files {
                if file.urls.is_empty() {
                    continue;
                }
                let digest = file.sha256.unwrap_or_else(|| {
                    panic!(
                        "model {} file {} is missing pinned sha256",
                        spec.id, file.rel_path
                    )
                });
                assert_eq!(
                    digest.len(),
                    64,
                    "model {} file {} sha256 must be 64 hex chars",
                    spec.id,
                    file.rel_path
                );
                assert!(
                    digest
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
                    "model {} file {} sha256 must be lowercase hex",
                    spec.id,
                    file.rel_path
                );
            }
        }
    }

    #[test]
    fn download_file_with_mirrors_rejects_tampered_payloads_on_sha256_mismatch() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        let port = listener.local_addr().expect("addr").port();
        let server = thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut req_buf = [0u8; 1024];
                let _ = stream.read(&mut req_buf);
                let body = b"tampered-model-bytes";
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(body);
            }
        });

        let tmp = std::env::temp_dir().join(format!("gt-mirror-sha-reject-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).expect("mkdir");
        let dest = tmp.join("model.ckpt");

        let primary = format!("http://127.0.0.1:{port}/primary");
        let fallback = format!("http://127.0.0.1:{port}/mirror");
        let expected_sha = "0000000000000000000000000000000000000000000000000000000000000000";
        let err = download_file_with_mirrors(
            &[primary.as_str()],
            &[fallback.as_str()],
            &dest,
            Some(expected_sha),
            20,
            |_, _| {},
        )
        .unwrap_err();

        server.join().expect("server thread");
        assert!(err.contains("SHA-256 checksum mismatch"), "err={err}");
        assert!(!dest.exists());
        assert!(!dest.with_extension("download.tmp").exists());
        let _ = fs::remove_dir_all(&tmp);
    }
}
