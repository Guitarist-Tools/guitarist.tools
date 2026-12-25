//! Pure-Rust HTTPS streaming downloader, SHA-256 verifier, and verified CI Runtime Pack installer.
//!
//! Downloads pre-built, CI-tested relocatable Python 3.12 + AI separation/STT runtime packs from
//! GitHub Releases without requiring `curl`, `tar`, Homebrew, or live `pip install` on user devices.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant};

use flate2::read::GzDecoder;
use reqwest::blocking::Client;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tar::Archive;
use tauri::{AppHandle, Emitter};

use crate::storage::DesktopStorage;

const DEFAULT_RELEASE_REPO: &str = "Guitarist-Tools/guitarist.tools";
const DOWNLOAD_TIMEOUT_SECS: u64 = 7200;
const CONNECT_TIMEOUT_SECS: u64 = 20;
const PROGRESS_EMIT_INTERVAL_MS: u64 = 180;
const CHUNK_SIZE_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressEvent {
    pub id: String,
    pub status: String,
    pub completed: u64,
    pub total: u64,
    pub percent: Option<u8>,
}

/// Returns the expected GitHub Release archive name for the current OS & CPU architecture.
pub fn resolve_runtime_pack_name(os: &str, arch: &str) -> Option<String> {
    let norm_os = match os {
        "macos" | "windows" | "linux" => os,
        _ => return None,
    };
    let norm_arch = match arch {
        "aarch64" | "x86_64" => arch,
        _ => return None,
    };
    Some(format!("tracks-runtime-{norm_os}-{norm_arch}.tar.gz"))
}

/// Content-addressed 12-char SHA-256 hash of runtime pack inputs computed by `build.rs`.
pub const RUNTIME_PACK_HASH: &str = env!("GUITARIST_RUNTIME_PACK_HASH");

/// Builds the ordered candidate GitHub Release base URLs for resolving the AI runtime pack.
///
/// Order:
/// 1. `GUITARIST_TOOLS_RUNTIME_BASE_URL` (exclusive override when set)
/// 2. Content-addressed `runtime-pack-<hash12>` release (shared across unchanged app versions)
/// 3. Legacy per-version release `v<CARGO_PKG_VERSION>`
/// 4. Latest stable release fallback (for beta and local source builds)
pub fn runtime_pack_candidate_base_urls() -> Vec<String> {
    if let Ok(custom) = std::env::var("GUITARIST_TOOLS_RUNTIME_BASE_URL") {
        let trimmed = custom.trim().trim_end_matches('/');
        if !trimmed.is_empty() {
            return vec![trimmed.to_string()];
        }
    }
    resolve_candidate_base_urls(None, RUNTIME_PACK_HASH, env!("CARGO_PKG_VERSION"))
}

fn resolve_candidate_base_urls(
    custom_override: Option<&str>,
    pack_hash: &str,
    pkg_version: &str,
) -> Vec<String> {
    if let Some(trimmed) = custom_override
        .map(|s| s.trim().trim_end_matches('/'))
        .filter(|s| !s.is_empty())
    {
        return vec![trimmed.to_string()];
    }
    vec![
        format!(
            "https://github.com/{DEFAULT_RELEASE_REPO}/releases/download/runtime-pack-{pack_hash}"
        ),
        format!("https://github.com/{DEFAULT_RELEASE_REPO}/releases/download/v{pkg_version}"),
        format!("https://github.com/{DEFAULT_RELEASE_REPO}/releases/latest/download"),
    ]
}

/// Streams one or more ordered URLs into `dest_path` atomically, emitting cumulative progress
/// events and returning the full reassembled file's SHA-256 hex digest.
///
/// Multi-part URLs let large model artifacts (e.g. >2 GiB `.mlxfn` files on GitHub Releases)
/// stream directly into a single verified file with zero extra disk overhead during assembly.
pub fn download_parts_verified<F>(
    urls: &[&str],
    dest_path: &Path,
    expected_sha256: Option<&str>,
    approx_total_bytes: u64,
    mut on_progress: F,
) -> Result<String, String>
where
    F: FnMut(u64, u64),
{
    if urls.is_empty() {
        return Err("No download URLs provided.".to_string());
    }

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(Duration::from_secs(DOWNLOAD_TIMEOUT_SECS))
        .user_agent(concat!("guitarist.tools/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Failed to initialize HTTPS client: {e}"))?;

    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create download directory: {e}"))?;
    }

    let tmp_guard = crate::temp_file::TempFileGuard::new(dest_path.with_extension("download.tmp"));
    let actual_hex = stream_parts_to_temp(
        &client,
        urls,
        tmp_guard.path(),
        expected_sha256,
        approx_total_bytes,
        &mut on_progress,
    )?;

    fs::rename(tmp_guard.path(), dest_path)
        .map_err(|e| format!("Failed to finalize download: {e}"))?;
    tmp_guard.defuse();
    Ok(actual_hex)
}

fn stream_parts_to_temp<F>(
    client: &Client,
    urls: &[&str],
    tmp_path: &Path,
    expected_sha256: Option<&str>,
    approx_total_bytes: u64,
    on_progress: &mut F,
) -> Result<String, String>
where
    F: FnMut(u64, u64),
{
    let mut out_file =
        File::create(tmp_path).map_err(|e| format!("Failed to create temporary file: {e}"))?;

    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; CHUNK_SIZE_BYTES];
    let mut completed: u64 = 0;
    let mut total = approx_total_bytes;
    let mut last_emit = Instant::now();
    let is_single_part = urls.len() == 1;

    for (idx, url) in urls.iter().enumerate() {
        let mut response = client
            .get(*url)
            .send()
            .map_err(|e| format!("Network error downloading {url}: {e}"))?;

        if !response.status().is_success() {
            return Err(format!(
                "Download failed with HTTP {} for {url}",
                response.status().as_u16()
            ));
        }

        if let Some(part_len) = response.content_length() {
            if is_single_part {
                total = part_len;
            } else {
                total = total.max(completed.saturating_add(part_len));
            }
        }
        if idx == 0 {
            on_progress(0, total);
        }

        loop {
            let read_n = response
                .read(&mut buf)
                .map_err(|e| format!("Error reading download stream: {e}"))?;
            if read_n == 0 {
                break;
            }
            out_file
                .write_all(&buf[..read_n])
                .map_err(|e| format!("Error writing downloaded bytes: {e}"))?;
            hasher.update(&buf[..read_n]);
            completed = completed.saturating_add(read_n as u64);

            if last_emit.elapsed() >= Duration::from_millis(PROGRESS_EMIT_INTERVAL_MS) {
                on_progress(completed, total.max(completed));
                last_emit = Instant::now();
            }
        }
    }

    out_file
        .flush()
        .map_err(|e| format!("Failed to flush downloaded file: {e}"))?;
    drop(out_file);
    on_progress(completed, total.max(completed));

    let digest_bytes = hasher.finalize();
    let mut actual_hex = String::with_capacity(digest_bytes.len() * 2);
    for b in digest_bytes {
        use std::fmt::Write;
        let _ = write!(&mut actual_hex, "{b:02x}");
    }
    if let Some(expected) = expected_sha256 {
        let norm_expected = expected.trim().to_ascii_lowercase();
        if actual_hex != norm_expected {
            return Err(format!(
                "SHA-256 checksum mismatch (expected {norm_expected}, got {actual_hex})."
            ));
        }
    }
    Ok(actual_hex)
}

/// Streams a URL to `dest_path` atomically, emitting live progress events and returning its SHA-256 hex digest.
pub fn download_file_verified<F>(
    url: &str,
    dest_path: &Path,
    expected_sha256: Option<&str>,
    on_progress: F,
) -> Result<String, String>
where
    F: FnMut(u64, u64),
{
    download_parts_verified(&[url], dest_path, expected_sha256, 0, on_progress)
}

enum FetchTextError {
    NotFound,
    Other(String),
}

fn fetch_text_with_status(url: &str) -> Result<String, FetchTextError> {
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(Duration::from_secs(30))
        .user_agent(concat!("guitarist.tools/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| FetchTextError::Other(format!("Failed to initialize HTTPS client: {e}")))?;

    let response = client
        .get(url)
        .send()
        .map_err(|e| FetchTextError::Other(format!("Network error fetching {url}: {e}")))?;
    if response.status().as_u16() == 404 {
        return Err(FetchTextError::NotFound);
    }
    if !response.status().is_success() {
        return Err(FetchTextError::Other(format!(
            "HTTP {} fetching {url}",
            response.status().as_u16()
        )));
    }
    response
        .text()
        .map_err(|e| FetchTextError::Other(format!("Failed to read response text: {e}")))
}

fn resolve_runtime_pack_manifest<F>(
    candidate_base_urls: &[String],
    pack_name: &str,
    mut fetch_manifest: F,
) -> Result<(String, String), String>
where
    F: FnMut(&str) -> Result<String, FetchTextError>,
{
    let mut tried = Vec::new();
    for base_url in candidate_base_urls {
        let sha_url = format!("{base_url}/{pack_name}.sha256");
        match fetch_manifest(&sha_url) {
            Ok(contents) => return Ok((base_url.clone(), contents)),
            Err(FetchTextError::NotFound) => {
                tried.push(sha_url);
            }
            Err(FetchTextError::Other(err)) => return Err(err),
        }
    }
    Err(format!(
        "No pre-built runtime pack manifest found (HTTP 404 for: {})",
        tried.join(", ")
    ))
}

/// Parses the leading hex digest from standard `sha256sum` output (`<hex>  <filename>`).
pub fn parse_sha256_file(contents: &str) -> Option<String> {
    let token = contents.split_whitespace().next()?;
    if token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(token.to_ascii_lowercase())
    } else {
        None
    }
}

/// Safely extracts a `.tar.gz` archive into `dest_dir`, rejecting any path-traversal entries.
pub fn extract_tar_gz(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Failed to create extraction directory: {e}"))?;
    let file = File::open(archive_path).map_err(|e| format!("Failed to open archive: {e}"))?;
    let decoder = GzDecoder::new(file);
    let mut archive = Archive::new(decoder);

    let entries = archive
        .entries()
        .map_err(|e| format!("Failed to read tar archive entries: {e}"))?;
    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| format!("Corrupt tar archive entry: {e}"))?;
        let rel_path = entry
            .path()
            .map_err(|e| format!("Invalid archive path: {e}"))?
            .into_owned();
        if rel_path.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        }) {
            return Err(format!(
                "Rejected unsafe archive entry path: {}",
                rel_path.display()
            ));
        }
        entry
            .unpack_in(dest_dir)
            .map_err(|e| format!("Failed to unpack {}: {e}", rel_path.display()))?;
    }
    Ok(())
}

/// Attempts to download, SHA-256 verify, and install the CI-built Studio AI Runtime Pack into `<app_data_dir>/runtime/`.
/// Returns the resolved Python executable inside the unpacked pack.
pub fn install_verified_runtime_pack(
    app: &AppHandle,
    storage: &DesktopStorage,
) -> Result<PathBuf, String> {
    let pack_name = resolve_runtime_pack_name(std::env::consts::OS, std::env::consts::ARCH)
        .ok_or_else(|| {
            format!(
                "No pre-built runtime pack defined for {}/{}",
                std::env::consts::OS,
                std::env::consts::ARCH
            )
        })?;

    let _ = app.emit(
        "tracks:setup-log",
        format!("Checking verified Studio Runtime Pack ({pack_name})..."),
    );

    let candidates = runtime_pack_candidate_base_urls();
    let (base_url, sha_contents) =
        resolve_runtime_pack_manifest(&candidates, &pack_name, fetch_text_with_status)?;
    let archive_url = format!("{base_url}/{pack_name}");
    let expected_sha = parse_sha256_file(&sha_contents)
        .ok_or_else(|| "Release SHA-256 manifest was invalid.".to_string())?;

    let runtime_root = storage.data_dir().join("runtime");
    let staging_dir = storage.data_dir().join("runtime-staging");
    let archive_path = storage.data_dir().join(&pack_name);
    let _ = fs::remove_dir_all(&staging_dir);

    let app_for_progress = app.clone();
    download_file_verified(
        &archive_url,
        &archive_path,
        Some(&expected_sha),
        |done, total| {
            let pct = done
                .saturating_mul(100)
                .checked_div(total)
                .map(|p| p.min(100) as u8);
            let mb_done = done / (1024 * 1024);
            let mb_total = total / (1024 * 1024);
            let msg = if total > 0 {
                format!("Downloading verified AI runtime pack ({mb_done} / {mb_total} MB)...")
            } else {
                format!("Downloading verified AI runtime pack ({mb_done} MB)...")
            };
            let _ = app_for_progress.emit("tracks:setup-log", msg);
            let _ = app_for_progress.emit(
                "models:download-progress",
                DownloadProgressEvent {
                    id: "studio-runtime-pack".to_string(),
                    status: "Downloading Studio Runtime Pack".to_string(),
                    completed: done,
                    total,
                    percent: pct,
                },
            );
        },
    )?;

    let _ = app.emit(
        "tracks:setup-log",
        "SHA-256 verified! Unpacking self-contained Python 3.12 + AI engine...",
    );
    extract_tar_gz(&archive_path, &staging_dir)?;
    let _ = fs::remove_file(&archive_path);

    let _ = fs::remove_dir_all(&runtime_root);
    fs::rename(&staging_dir, &runtime_root)
        .map_err(|e| format!("Failed to activate unpacked runtime pack: {e}"))?;

    let py_bin = runtime_pack_python_path(storage);
    if !py_bin.is_file() {
        return Err(format!(
            "Unpacked runtime pack did not contain expected Python binary at {}",
            py_bin.display()
        ));
    }
    Ok(py_bin)
}

/// Returns the expected Python binary path inside `<app_data_dir>/runtime/`.
/// Prefers the new relocatable standalone layout (`runtime/python/...`) and falls back
/// to the legacy venv layout (`runtime/venv/...`) for existing installations.
pub fn runtime_pack_python_path(storage: &DesktopStorage) -> PathBuf {
    resolve_runtime_python_in_root(&storage.data_dir().join("runtime"))
}

/// Resolves the Python executable inside a given unpacked runtime root directory.
pub fn resolve_runtime_python_in_root(runtime_root: &Path) -> PathBuf {
    let candidates = if cfg!(target_os = "windows") {
        vec![
            runtime_root.join("python").join("python.exe"),
            runtime_root.join("venv").join("Scripts").join("python.exe"),
        ]
    } else {
        vec![
            runtime_root.join("python").join("bin").join("python3"),
            runtime_root.join("python").join("bin").join("python"),
            runtime_root.join("venv").join("bin").join("python"),
        ]
    };

    for cand in &candidates {
        if cand.is_file() {
            return cand.clone();
        }
    }
    candidates
        .into_iter()
        .next()
        .unwrap_or_else(|| runtime_root.join("python"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_platform_runtime_pack_names() {
        assert_eq!(
            resolve_runtime_pack_name("macos", "aarch64").as_deref(),
            Some("tracks-runtime-macos-aarch64.tar.gz")
        );
        assert_eq!(
            resolve_runtime_pack_name("windows", "x86_64").as_deref(),
            Some("tracks-runtime-windows-x86_64.tar.gz")
        );
        assert!(resolve_runtime_pack_name("freebsd", "riscv64").is_none());
    }

    #[test]
    fn parses_standard_sha256_manifest_lines() {
        let valid = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  tracks-runtime-macos-aarch64.tar.gz\n";
        assert_eq!(
            parse_sha256_file(valid).as_deref(),
            Some("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
        );
        assert!(parse_sha256_file("not-a-hash file.tar.gz").is_none());
    }

    #[test]
    fn resolves_standalone_python_layout_and_legacy_venv_fallback() {
        let base = std::env::temp_dir().join(format!("gt-rp-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);

        // Legacy layout only
        let legacy_py = if cfg!(target_os = "windows") {
            base.join("venv").join("Scripts").join("python.exe")
        } else {
            base.join("venv").join("bin").join("python")
        };
        fs::create_dir_all(legacy_py.parent().unwrap()).unwrap();
        fs::write(&legacy_py, b"stub").unwrap();
        assert_eq!(resolve_runtime_python_in_root(&base), legacy_py);

        // New standalone relocatable layout takes precedence
        let standalone_py = if cfg!(target_os = "windows") {
            base.join("python").join("python.exe")
        } else {
            base.join("python").join("bin").join("python3")
        };
        fs::create_dir_all(standalone_py.parent().unwrap()).unwrap();
        fs::write(&standalone_py, b"stub").unwrap();
        assert_eq!(resolve_runtime_python_in_root(&base), standalone_py);

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn download_parts_verified_rejects_empty_urls() {
        let dest = std::env::temp_dir().join("gt-empty-parts-test.bin");
        let err = download_parts_verified(&[], &dest, None, 0, |_, _| {}).unwrap_err();
        assert!(err.contains("No download URLs"));
    }

    fn spawn_mock_http_server(
        routes: Vec<(String, u16, Vec<u8>)>,
    ) -> (String, std::thread::JoinHandle<()>) {
        use std::io::{BufRead, BufReader};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        let expected_requests = routes.len();
        let handle = std::thread::spawn(move || {
            for _ in 0..expected_requests {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut reader = BufReader::new(stream.try_clone().expect("clone stream"));
                let mut request_line = String::new();
                reader.read_line(&mut request_line).expect("read req line");
                loop {
                    let mut header = String::new();
                    reader.read_line(&mut header).expect("read header");
                    if header.trim().is_empty() {
                        break;
                    }
                }
                let req_path = request_line.split_whitespace().nth(1).unwrap_or("/");
                let (status, body) = routes
                    .iter()
                    .find(|(p, _, _)| p == req_path)
                    .map_or((404_u16, Vec::new()), |(_, s, b)| (*s, b.clone()));
                let reason = if status == 200 { "OK" } else { "Not Found" };
                let resp_head = format!(
                    "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                stream.write_all(resp_head.as_bytes()).expect("write head");
                stream.write_all(&body).expect("write body");
                stream.flush().expect("flush");
            }
        });
        (format!("http://{addr}"), handle)
    }

    #[test]
    fn download_parts_verified_reassembles_two_parts_with_sha256_and_progress() {
        let part0 = b"magenta-part-zero-payload-".to_vec();
        let part1 = b"and-part-one-tail-bytes!".to_vec();
        let mut combined = part0.clone();
        combined.extend_from_slice(&part1);

        let mut hasher = Sha256::new();
        hasher.update(&combined);
        let mut expected_hex = String::with_capacity(64);
        for b in hasher.finalize() {
            use std::fmt::Write;
            let _ = write!(&mut expected_hex, "{b:02x}");
        }

        let (base_url, server) = spawn_mock_http_server(vec![
            ("/part0".to_string(), 200, part0),
            ("/part1".to_string(), 200, part1),
        ]);
        let tmp_dir = std::env::temp_dir().join(format!("gt-multipart-ok-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp_dir);
        let dest = tmp_dir.join("model.mlxfn");
        let u0 = format!("{base_url}/part0");
        let u1 = format!("{base_url}/part1");
        let mut progress_log: Vec<(u64, u64)> = Vec::new();

        let digest = download_parts_verified(
            &[u0.as_str(), u1.as_str()],
            &dest,
            Some(&expected_hex),
            combined.len() as u64,
            |done, total| progress_log.push((done, total)),
        )
        .expect("multipart download succeeds");

        server.join().expect("server thread");
        assert_eq!(digest, expected_hex);
        assert_eq!(fs::read(&dest).expect("read assembled"), combined);
        assert!(!dest.with_extension("download.tmp").exists());
        assert!(progress_log.len() >= 2);
        for win in progress_log.windows(2) {
            assert!(win[1].0 >= win[0].0, "progress must be monotonic");
        }
        assert_eq!(
            progress_log.last().map(|p| p.0),
            Some(combined.len() as u64)
        );
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn download_parts_verified_cleans_temp_file_on_sha256_mismatch() {
        let (base_url, server) = spawn_mock_http_server(vec![
            ("/p0".to_string(), 200, b"hello ".to_vec()),
            ("/p1".to_string(), 200, b"world".to_vec()),
        ]);
        let tmp_dir = std::env::temp_dir().join(format!("gt-multipart-sha-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp_dir);
        let dest = tmp_dir.join("model.mlxfn");
        let u0 = format!("{base_url}/p0");
        let u1 = format!("{base_url}/p1");

        let err = download_parts_verified(
            &[u0.as_str(), u1.as_str()],
            &dest,
            Some("0000000000000000000000000000000000000000000000000000000000000000"),
            11,
            |_, _| {},
        )
        .unwrap_err();

        server.join().expect("server thread");
        assert!(err.contains("SHA-256 checksum mismatch"));
        assert!(!dest.exists());
        assert!(!dest.with_extension("download.tmp").exists());
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn download_parts_verified_cleans_temp_file_on_second_part_http_error() {
        let (base_url, server) = spawn_mock_http_server(vec![
            ("/p0".to_string(), 200, b"first-part-ok".to_vec()),
            ("/p1".to_string(), 404, Vec::new()),
        ]);
        let tmp_dir = std::env::temp_dir().join(format!("gt-multipart-404-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp_dir);
        let dest = tmp_dir.join("model.mlxfn");
        let u0 = format!("{base_url}/p0");
        let u1 = format!("{base_url}/p1");

        let err = download_parts_verified(&[u0.as_str(), u1.as_str()], &dest, None, 26, |_, _| {})
            .unwrap_err();

        server.join().expect("server thread");
        assert!(err.contains("HTTP 404"));
        assert!(!dest.exists());
        assert!(!dest.with_extension("download.tmp").exists());
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn download_parts_verified_cleans_temp_file_when_rename_fails() {
        let (base_url, server) =
            spawn_mock_http_server(vec![("/p0".to_string(), 200, b"payload-ok".to_vec())]);
        let tmp_dir =
            std::env::temp_dir().join(format!("gt-multipart-rename-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp_dir);
        let dest = tmp_dir.join("model.mlxfn");
        let blocker = dest.join("blocker");
        fs::create_dir_all(&blocker).expect("mkdir blocker");
        fs::write(blocker.join("keep"), b"1").expect("write blocker");

        let u0 = format!("{base_url}/p0");
        let err = download_parts_verified(&[u0.as_str()], &dest, None, 10, |_, _| {}).unwrap_err();

        server.join().expect("server thread");
        assert!(err.contains("Failed to finalize download"), "err={err}");
        assert!(!dest.with_extension("download.tmp").exists());
        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn runtime_pack_hash_matches_node_script_and_builds_expected_candidate_urls() {
        assert_eq!(RUNTIME_PACK_HASH.len(), 12);
        assert!(
            RUNTIME_PACK_HASH
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
            "RUNTIME_PACK_HASH must be lowercase hex, got {RUNTIME_PACK_HASH}"
        );

        let override_urls = resolve_candidate_base_urls(
            Some("https://mirror.example/rt/"),
            "abcdef012345",
            "2.40.0",
        );
        assert_eq!(override_urls, vec!["https://mirror.example/rt"]);

        let defaults = resolve_candidate_base_urls(None, "abcdef012345", "2.40.0");
        assert_eq!(
            defaults,
            vec![
                "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/runtime-pack-abcdef012345",
                "https://github.com/Guitarist-Tools/guitarist.tools/releases/download/v2.40.0",
                "https://github.com/Guitarist-Tools/guitarist.tools/releases/latest/download",
            ]
        );

        // Verify exact parity with scripts/runtime-pack-hash.mjs when node is available.
        let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("repo root")
            .to_path_buf();
        let output = std::process::Command::new("node")
            .arg(repo_root.join("scripts/runtime-pack-hash.mjs"))
            .current_dir(&repo_root)
            .output();
        if let Ok(out) = output
            && out.status.success()
        {
            let node_hash = String::from_utf8_lossy(&out.stdout).trim().to_string();
            assert_eq!(
                RUNTIME_PACK_HASH, node_hash,
                "build.rs RUNTIME_PACK_HASH must match scripts/runtime-pack-hash.mjs"
            );
        }
    }

    #[test]
    fn resolves_runtime_pack_manifest_advances_only_on_404() {
        let candidates = vec![
            "https://example.test/hash".to_string(),
            "https://example.test/ver".to_string(),
            "https://example.test/latest".to_string(),
        ];
        let mut seen = Vec::new();
        let (matched, body) = resolve_runtime_pack_manifest(&candidates, "pack.tar.gz", |url| {
            seen.push(url.to_string());
            if url.starts_with("https://example.test/hash") {
                Err(FetchTextError::NotFound)
            } else {
                Ok("deadbeef  pack.tar.gz".to_string())
            }
        })
        .expect("falls back on 404");
        assert_eq!(matched, "https://example.test/ver");
        assert_eq!(body, "deadbeef  pack.tar.gz");
        assert_eq!(seen.len(), 2);

        let err = resolve_runtime_pack_manifest(&candidates, "pack.tar.gz", |_url| {
            Err(FetchTextError::Other("HTTP 500 server error".to_string()))
        })
        .expect_err("non-404 error must fail immediately");
        assert!(err.contains("HTTP 500"));
    }
}
