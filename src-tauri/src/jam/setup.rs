//! Isolated Python 3.12 (`jam-venv`) provisioning and process spawning for Magenta MRT3.

use std::fs::{self, OpenOptions};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

use tauri::{AppHandle, Emitter, Manager};

use crate::python_env;
use crate::storage::DesktopStorage;
use crate::uv_bootstrap;

const MANAGED_PYTHON_VERSION: &str = "3.12";

pub fn resolve_jam_engine_dir(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(resource_dir) = app.path().resource_dir() {
        let bundled = resource_dir.join("jam-engine");
        if bundled.join("app").join("server.py").is_file() {
            return Some(bundled);
        }
    }

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let dev_engine = manifest_dir.join("jam-engine");
    if dev_engine.join("app").join("server.py").is_file() {
        return Some(dev_engine);
    }
    None
}

pub fn jam_venv_python_path(storage: &DesktopStorage) -> PathBuf {
    let venv_dir = storage.jam_venv_dir();
    #[cfg(target_os = "windows")]
    {
        venv_dir.join("Scripts").join("python.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        venv_dir.join("bin").join("python")
    }
}

pub fn find_ready_jam_python(storage: &DesktopStorage) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(explicit) = std::env::var("GUITARIST_TOOLS_JAM_PYTHON")
        && !explicit.trim().is_empty()
    {
        candidates.push(PathBuf::from(explicit));
    }
    candidates.push(jam_venv_python_path(storage));
    candidates
        .into_iter()
        .find(|cand| probe_jam_python_ready(cand))
}

pub fn probe_jam_python_ready(python: &Path) -> bool {
    if python.is_absolute() && !python.is_file() {
        return false;
    }
    let expr = concat!(
        "import importlib.util as u\n",
        "assert all(u.find_spec(m) is not None for m in ",
        "('mlx', 'magenta_rt', 'ai_edge_litert', 'sentencepiece', 'safetensors', 'numpy'))\n",
    );
    let mut cmd = python_env::python_command(python);
    cmd.args(["-c", expr])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    cmd.status().is_ok_and(|s| s.success())
}

pub fn provision_jam_venv(
    app: &AppHandle,
    storage: &DesktopStorage,
    engine_dir: &Path,
) -> Result<PathBuf, String> {
    if !super::is_apple_silicon_macos() {
        return Err(
            "AI Jam Mode (Magenta MRT3 MLX) requires an Apple Silicon Mac (arm64 macOS)."
                .to_string(),
        );
    }

    let path_env = std::env::var("PATH").unwrap_or_default();
    let _ = app.emit(
        "jam:setup-log",
        "Ensuring self-contained Python manager (uv) is available...",
    );
    let uv_bin = uv_bootstrap::ensure_uv_binary(app, storage, &path_env)?;

    let venv_dir = storage.jam_venv_dir();
    let py_dir = uv_bootstrap::managed_python_dir(storage);
    fs::create_dir_all(&py_dir)
        .map_err(|e| format!("Failed to create managed Python directory: {e}"))?;

    let _ = app.emit(
        "jam:setup-log",
        format!(
            "Provisioning isolated Python {MANAGED_PYTHON_VERSION} runtime for Magenta MRT3..."
        ),
    );
    create_jam_venv(&uv_bin, &venv_dir, &py_dir, &path_env)?;

    let venv_python = jam_venv_python_path(storage);
    let reqs = engine_dir.join("requirements.txt");
    let reqs_str = reqs.to_string_lossy().into_owned();
    let _ = app.emit(
        "jam:setup-log",
        "Installing magenta-rt[mlx] and MLX Apple Silicon runtime (first setup may take 1–2 min)...",
    );
    uv_bootstrap::uv_pip_install(
        &uv_bin,
        &venv_python,
        storage,
        &["-r", &reqs_str],
        engine_dir,
        &path_env,
        "Installing Magenta MRT3 Python packages failed",
    )?;

    if !probe_jam_python_ready(&venv_python) {
        return Err(
            "AI Jam runtime installed, but Magenta MRT3 / MLX self-check failed.".to_string(),
        );
    }

    let _ = app.emit("jam:setup-log", "Magenta MRT3 runtime ready.");
    Ok(venv_python)
}

fn create_jam_venv(
    uv_bin: &Path,
    venv_dir: &Path,
    py_dir: &Path,
    path_env: &str,
) -> Result<(), String> {
    let mut cmd = python_env::python_command(uv_bin);
    cmd.args([
        "venv",
        "--clear",
        "--python",
        MANAGED_PYTHON_VERSION,
        "--managed-python",
        "--seed",
        &venv_dir.to_string_lossy(),
    ])
    .env("PATH", path_env)
    .env("UV_PYTHON_INSTALL_DIR", py_dir);
    apply_no_window(&mut cmd);

    let output = cmd
        .output()
        .map_err(|e| format!("Running uv venv for AI Jam failed: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = uv_bootstrap::extract_concise_stderr(&stderr);
        return Err(format!("AI Jam Python venv provisioning failed: {detail}"));
    }
    Ok(())
}

pub fn pick_ephemeral_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed allocating local TCP port for AI Jam: {e}"))?;
    listener
        .local_addr()
        .map(|addr| addr.port())
        .map_err(|e| format!("Failed inspecting allocated AI Jam port: {e}"))
}

pub fn spawn_jam_server(
    python_path: &Path,
    engine_dir: &Path,
    models_cache_dir: &Path,
    log_path: &Path,
    port: u16,
    mlxfn_name: &str,
) -> Result<Child, String> {
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let stderr_stdio = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(log_path)
        .map_or_else(|_| Stdio::null(), Stdio::from);

    let mut cmd = python_env::python_command(python_path);
    cmd.args([
        "-m",
        "app.server",
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
        "--model-name",
        mlxfn_name,
    ])
    .current_dir(engine_dir)
    .env("MAGENTA_HOME", models_cache_dir)
    .env("PYTHONUNBUFFERED", "1")
    .stdout(Stdio::null())
    .stderr(stderr_stdio);
    if let Some(ca_bundle) = python_env::ca_bundle_for_python(python_path) {
        cmd.env("SSL_CERT_FILE", &ca_bundle)
            .env("REQUESTS_CA_BUNDLE", &ca_bundle);
    }
    apply_no_window(&mut cmd);
    cmd.spawn()
        .map_err(|e| format!("Failed launching Magenta MRT3 jam server: {e}"))
}

pub fn extract_jam_log_error(log_path: &Path) -> Option<String> {
    let text = fs::read_to_string(log_path).ok()?;
    let line = text
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty() && (l.contains("Error") || l.contains("Exception")))
        .or_else(|| text.lines().rev().map(str::trim).find(|l| !l.is_empty()))?;
    let trimmed: String = line.chars().take(280).collect();
    Some(trimmed)
}

#[cfg_attr(
    not(target_os = "windows"),
    allow(clippy::missing_const_for_fn, clippy::needless_pass_by_ref_mut)
)]
fn apply_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}
