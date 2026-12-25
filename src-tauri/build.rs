use std::fmt::Write as _;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

use sha2::{Digest, Sha256};

const RUNTIME_PACK_INPUTS: &[(&str, &str)] = &[
    (
        "src-tauri/tracks-engine/requirements.txt",
        "tracks-engine/requirements.txt",
    ),
    (
        "src-tauri/tracks-engine/pyproject.toml",
        "tracks-engine/pyproject.toml",
    ),
    (
        "scripts/build-runtime-pack.mjs",
        "../scripts/build-runtime-pack.mjs",
    ),
];

fn main() -> Result<(), String> {
    println!("cargo:rustc-check-cfg=cfg(webkit_needs_dmabuf_workaround)");
    println!("cargo:rerun-if-env-changed=PKG_CONFIG_PATH");
    emit_runtime_pack_hash()?;

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("linux")
        && webkit_version().is_some_and(|version| version < (2, 54))
    {
        // WebKitGTK before 2.54 can spin the web process with its DMA-BUF
        // renderer on some Mesa/GBM stacks (reproduced with the Ubuntu 22.04
        // build on NixOS). The GLX fallback still uses the GPU.
        println!("cargo:rustc-cfg=webkit_needs_dmabuf_workaround");
    }

    tauri_build::build();
    Ok(())
}

fn emit_runtime_pack_hash() -> Result<(), String> {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR")
        .map(PathBuf::from)
        .map_err(|err| format!("Missing CARGO_MANIFEST_DIR: {err}"))?;
    let mut hasher = Sha256::new();
    for (repo_rel, manifest_rel) in RUNTIME_PACK_INPUTS {
        println!("cargo:rerun-if-changed={manifest_rel}");
        let full_path = manifest_dir.join(manifest_rel);
        let raw = fs::read_to_string(&full_path)
            .map_err(|err| format!("Failed reading {}: {err}", full_path.display()))?;
        let normalized = raw.replace("\r\n", "\n");
        hasher.update(repo_rel.as_bytes());
        hasher.update(b"\n");
        hasher.update(normalized.as_bytes());
        hasher.update(b"\n\0");
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(12);
    for byte in digest.iter().take(6) {
        let _ = write!(&mut hex, "{byte:02x}");
    }
    println!("cargo:rustc-env=GUITARIST_RUNTIME_PACK_HASH={hex}");
    Ok(())
}

fn webkit_version() -> Option<(u32, u32)> {
    let output = Command::new("pkg-config")
        .args(["--modversion", "webkit2gtk-4.1"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }

    let version = String::from_utf8(output.stdout).ok()?;
    let mut parts = version.trim().split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    Some((major, minor))
}
