//! TONE3000 API v1 client and OAuth 2.0 + PKCE loopback handler for Desktop, iOS, and Android.
//!
//! Shares the same on-disk config & token store (`guitarist-tools/tone3000/{config,tokens}.json`)
//! as `rig-egui` on desktop, and uses the OS app config sandbox on iOS/Android. Uses only the
//! public OAuth publishable key (`t3k_pub_...` as `client_id`) — never a client secret.

use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::net::{IpAddr, Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;
use url::Url;

pub const T3K_API_ORIGIN: &str = "https://www.tone3000.com";
/// Public OAuth 2.0 `client_id` for guitarist.tools (safe to ship in native clients; no secret).
pub const DEFAULT_PUBLISHABLE_KEY: &str = "t3k_pub_GEG4qamWMa7h0NwM8zLG_Q3qTlYyW1yr";
#[cfg(not(any(target_os = "ios", target_os = "android")))]
pub const DEFAULT_REDIRECT_URI: &str = "http://localhost:3001";
#[cfg(any(target_os = "ios", target_os = "android"))]
pub const DEFAULT_REDIRECT_URI: &str = "auto";
const OAUTH_TIMEOUT: Duration = Duration::from_secs(180);
const REFRESH_MARGIN_MS: u64 = 60_000;
const MAX_JSON_RESPONSE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_MODEL_RESPONSE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_LOOPBACK_REQUEST_BYTES: usize = 16 * 1024;
const MAX_REDIRECT_HOPS: usize = 5;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct T3kConfig {
    pub publishable_key: String,
    pub redirect_uri: String,
}

impl Default for T3kConfig {
    fn default() -> Self {
        let publishable_key = std::env::var("T3K_PUBLISHABLE_KEY")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                option_env!("T3K_PUBLISHABLE_KEY")
                    .map(str::to_string)
                    .filter(|s| !s.trim().is_empty())
            })
            .unwrap_or_else(|| DEFAULT_PUBLISHABLE_KEY.to_string());
        let redirect_uri = std::env::var("T3K_REDIRECT_URI")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                option_env!("T3K_REDIRECT_URI")
                    .map(str::to_string)
                    .filter(|s| !s.trim().is_empty())
            })
            .unwrap_or_else(|| DEFAULT_REDIRECT_URI.to_string());
        Self {
            publishable_key,
            redirect_uri,
        }
    }
}

/// Stored on disk using `snake_case` so `rig-egui` and `src-tauri` share the exact same files.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredConfigFile {
    publishable_key: String,
    redirect_uri: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredTokens {
    access_token: String,
    refresh_token: String,
    expires_at_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: String,
    expires_in: u64,
}

fn null_as_empty_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_default())
}

fn opt_string_or_num<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let val = Option::<serde_json::Value>::deserialize(deserializer)?;
    Ok(match val {
        Some(serde_json::Value::String(s)) if !s.is_empty() => Some(s),
        Some(serde_json::Value::Number(n)) => Some(n.to_string()),
        _ => None,
    })
}

fn deserialize_named_items<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let val = Option::<Vec<serde_json::Value>>::deserialize(deserializer)?;
    let mut out = Vec::new();
    if let Some(items) = val {
        for item in items {
            match item {
                serde_json::Value::String(s) if !s.trim().is_empty() => out.push(s),
                serde_json::Value::Object(map) => {
                    if let Some(name) = map.get("name").and_then(serde_json::Value::as_str)
                        && !name.trim().is_empty()
                    {
                        out.push(name.to_string());
                    }
                }
                _ => {}
            }
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct T3kUser {
    #[serde(default, deserialize_with = "null_as_empty_string")]
    pub username: String,
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct T3kTone {
    #[serde(default)]
    pub id: u64,
    #[serde(default, deserialize_with = "null_as_empty_string")]
    pub title: String,
    pub description: Option<String>,
    #[serde(default, deserialize_with = "null_as_empty_string")]
    pub gear: String,
    #[serde(default, deserialize_with = "null_as_empty_string")]
    pub format: String,
    #[serde(default, deserialize_with = "null_as_empty_string")]
    pub license: String,
    #[serde(default)]
    pub user: T3kUser,
    #[serde(default, deserialize_with = "deserialize_named_items")]
    pub makes: Vec<String>,
    #[serde(default, deserialize_with = "deserialize_named_items")]
    pub tags: Vec<String>,
    #[serde(default)]
    pub a2_models_count: u64,
    #[serde(default)]
    pub downloads_count: u64,
    #[serde(default)]
    pub favorites_count: u64,
    #[serde(default)]
    pub is_favorite: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct T3kModel {
    #[serde(default)]
    pub id: u64,
    #[serde(default, deserialize_with = "null_as_empty_string")]
    pub name: String,
    #[serde(default, deserialize_with = "null_as_empty_string")]
    pub size: String,
    #[serde(default, deserialize_with = "null_as_empty_string")]
    pub model_url: String,
    #[serde(default, deserialize_with = "opt_string_or_num")]
    pub architecture_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct T3kPaginatedTones {
    pub data: Vec<T3kTone>,
    #[serde(default = "default_one")]
    pub page: u32,
    #[serde(default = "default_one")]
    pub total_pages: u32,
    #[serde(default)]
    pub total: u64,
}

#[derive(Debug, Clone, Deserialize)]
struct PaginatedModels {
    data: Vec<T3kModel>,
}

#[derive(Debug, Clone, Deserialize)]
struct ToneFeed {
    data: Vec<T3kTone>,
}

const fn default_one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct T3kStatusResponse {
    pub config: T3kConfig,
    pub signed_in: bool,
    pub user: Option<T3kUser>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct T3kSelectedToneResponse {
    pub user: T3kUser,
    pub tone: Option<T3kTone>,
    pub models: Vec<T3kModel>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct T3kFeedQuery {
    /// `"search"` | `"trending"` | `"latest"` | `"favorites"` | `"downloaded"`
    pub tab: String,
    #[serde(default)]
    pub query: String,
    /// `"nam"` | `"ir"`
    #[serde(default)]
    pub format: String,
    pub gear: Option<String>,
    pub sort: Option<String>,
    #[serde(default)]
    pub a2_only: bool,
    #[serde(default = "default_one")]
    pub page: u32,
    #[serde(default = "default_page_size")]
    pub page_size: u32,
}

const fn default_page_size() -> u32 {
    20
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct T3kDownloadedFile {
    pub bytes_base64: String,
}

struct Inner {
    agent: ureq::Agent,
    state_dir: PathBuf,
    config: T3kConfig,
    tokens: Option<StoredTokens>,
    auth_generation: u64,
}

pub struct Tone3000Manager {
    inner: Mutex<Inner>,
    active_auth_cancel: Mutex<Option<Arc<AtomicBool>>>,
}

impl Tone3000Manager {
    pub fn new() -> Self {
        #[expect(
            deprecated,
            reason = "ring provider avoids aws-lc-sys CMake/NDK cross-compile failures on iOS and Android"
        )]
        let _ = rustls::crypto::ring::default_provider().install_default();
        let http_cfg = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(30)))
            .https_only(true)
            .max_redirects(0)
            .http_status_as_error(false)
            .build();
        let state_dir = default_t3k_state_dir();
        let config = load_saved_config(&state_dir);
        let tokens = load_saved_tokens(&state_dir);
        Self {
            inner: Mutex::new(Inner {
                agent: ureq::Agent::new_with_config(http_cfg),
                state_dir,
                config,
                tokens,
                auth_generation: 0,
            }),
            active_auth_cancel: Mutex::new(None),
        }
    }

    /// Overrides the config/token persistence directory (used on iOS & Android to store TONE3000
    /// state inside the OS-sandboxed app config directory) and reloads persisted state from it.
    #[cfg_attr(
        not(any(test, target_os = "ios", target_os = "android")),
        expect(dead_code, reason = "Used on iOS and Android during Tauri app setup")
    )]
    pub fn configure_state_dir(&self, state_dir: PathBuf) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.config = load_saved_config(&state_dir);
            inner.tokens = load_saved_tokens(&state_dir);
            inner.state_dir = state_dir;
        }
    }

    fn begin_auth_cancel_token(&self) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.active_auth_cancel.lock()
            && let Some(prev) = guard.replace(Arc::clone(&token))
        {
            prev.store(true, Ordering::SeqCst);
        }
        token
    }

    pub fn status(&self) -> Result<T3kStatusResponse, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        let config = inner.config.clone();
        if inner.tokens.is_none() {
            return Ok(T3kStatusResponse {
                config,
                signed_in: false,
                user: None,
            });
        }
        match authed_get_json::<T3kUser>(&mut inner, "/api/v1/user") {
            Ok(user) => Ok(T3kStatusResponse {
                config,
                signed_in: true,
                user: Some(user),
            }),
            Err(_) => Ok(T3kStatusResponse {
                config,
                signed_in: false,
                user: None,
            }),
        }
    }

    pub fn update_config(&self, cfg: T3kConfig) -> Result<T3kConfig, String> {
        validate_redirect_uri(&cfg.redirect_uri)?;
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        save_config(&inner.state_dir, &cfg)?;
        inner.config = cfg.clone();
        Ok(cfg)
    }

    pub fn cancel_sign_in(&self) {
        if let Ok(guard) = self.active_auth_cancel.lock()
            && let Some(token) = guard.as_ref()
        {
            token.store(true, Ordering::SeqCst);
        }
    }

    pub fn sign_out(&self) -> Result<(), String> {
        self.cancel_sign_in();
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        inner.auth_generation = inner.auth_generation.saturating_add(1);
        inner.tokens = None;
        clear_saved_tokens(&inner.state_dir);
        Ok(())
    }

    pub fn sign_in(&self) -> Result<T3kUser, String> {
        let cancel = self.begin_auth_cancel_token();
        let (agent, config, start_gen) = {
            let inner = self
                .inner
                .lock()
                .map_err(|_| "TONE3000 lock poisoned".to_string())?;
            (
                inner.agent.clone(),
                inner.config.clone(),
                inner.auth_generation,
            )
        };
        let (tokens, _) = run_oauth_flow(&agent, &config, &cancel, &[])?;
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        if inner.auth_generation != start_gen || cancel.load(Ordering::SeqCst) {
            return Err("Sign-in canceled.".to_string());
        }
        save_tokens(&inner.state_dir, &tokens)?;
        inner.tokens = Some(tokens);
        authed_get_json::<T3kUser>(&mut inner, "/api/v1/user")
    }

    pub fn select_tone(&self, format: &str) -> Result<T3kSelectedToneResponse, String> {
        let cancel = self.begin_auth_cancel_token();
        let (agent, config, start_gen) = {
            let inner = self
                .inner
                .lock()
                .map_err(|_| "TONE3000 lock poisoned".to_string())?;
            (
                inner.agent.clone(),
                inner.config.clone(),
                inner.auth_generation,
            )
        };
        let extra = vec![
            ("prompt", "select_tone".to_string()),
            (
                "format",
                if format.eq_ignore_ascii_case("ir") {
                    "ir".to_string()
                } else {
                    "nam".to_string()
                },
            ),
            ("preview", "true".to_string()),
        ];
        let (tokens, tone_id_opt) = run_oauth_flow(&agent, &config, &cancel, &extra)?;
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        if inner.auth_generation != start_gen || cancel.load(Ordering::SeqCst) {
            return Err("Sign-in canceled.".to_string());
        }
        save_tokens(&inner.state_dir, &tokens)?;
        inner.tokens = Some(tokens);
        let user = authed_get_json::<T3kUser>(&mut inner, "/api/v1/user")?;
        if let Some(tone_id) = tone_id_opt.and_then(|s| s.parse::<u64>().ok()) {
            let tone = authed_get_json::<T3kTone>(&mut inner, &format!("/api/v1/tones/{tone_id}"))?;
            let models = fetch_models_inner(&mut inner, tone.id, tone.a2_models_count > 0)?;
            Ok(T3kSelectedToneResponse {
                user,
                tone: Some(tone),
                models,
            })
        } else {
            Ok(T3kSelectedToneResponse {
                user,
                tone: None,
                models: Vec::new(),
            })
        }
    }

    pub fn fetch_feed(&self, req: &T3kFeedQuery) -> Result<T3kPaginatedTones, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        match req.tab.as_str() {
            "trending" => {
                let feed: ToneFeed = authed_get_json(&mut inner, "/api/v1/tones/trending")?;
                let total = feed.data.len() as u64;
                Ok(T3kPaginatedTones {
                    data: feed.data,
                    page: 1,
                    total_pages: 1,
                    total,
                })
            }
            "latest" => {
                let feed: ToneFeed = authed_get_json(&mut inner, "/api/v1/tones/latest")?;
                let total = feed.data.len() as u64;
                Ok(T3kPaginatedTones {
                    data: feed.data,
                    page: 1,
                    total_pages: 1,
                    total,
                })
            }
            "favorites" => fetch_library_list(&mut inner, "favorited", &req.query, req.page),
            "downloaded" => fetch_library_list(&mut inner, "downloaded", &req.query, req.page),
            _ => {
                let path = build_search_path(req);
                authed_get_json::<T3kPaginatedTones>(&mut inner, &path)
            }
        }
    }

    pub fn fetch_models(&self, tone_id: u64, include_a2: bool) -> Result<Vec<T3kModel>, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        fetch_models_inner(&mut inner, tone_id, include_a2)
    }

    pub fn toggle_favorite(&self, tone_id: u64, favorite: bool) -> Result<bool, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        let token = ensure_access_token(&mut inner)?;
        let url = format!("{T3K_API_ORIGIN}/api/v1/tones/{tone_id}/favorite");
        let resp = if favorite {
            inner
                .agent
                .put(&url)
                .header("Authorization", &format!("Bearer {token}"))
                .send_empty()
        } else {
            inner
                .agent
                .delete(&url)
                .header("Authorization", &format!("Bearer {token}"))
                .call()
        }
        .map_err(|e| format!("Favorite request failed: {e}"))?;
        let status = resp.status().as_u16();
        if !(200..300).contains(&status) {
            return Err(format!("Favorite update failed (HTTP {status})."));
        }
        Ok(favorite)
    }

    pub fn download_model(&self, model_url: &str) -> Result<T3kDownloadedFile, String> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| "TONE3000 lock poisoned".to_string())?;
        let bytes = authed_get_bytes(&mut inner, model_url, MAX_MODEL_RESPONSE_BYTES)?;
        if bytes.is_empty() {
            return Err("Downloaded model file was empty.".to_string());
        }
        Ok(T3kDownloadedFile {
            bytes_base64: STANDARD.encode(bytes),
        })
    }
}

fn fetch_library_list(
    inner: &mut Inner,
    endpoint: &str,
    query: &str,
    page: u32,
) -> Result<T3kPaginatedTones, String> {
    let mut pairs = vec![
        ("page", page.max(1).to_string()),
        ("page_size", "20".to_string()),
    ];
    if !query.trim().is_empty() {
        pairs.push(("query", query.trim().to_string()));
    }
    let path = format!("/api/v1/tones/{endpoint}?{}", encode_query_pairs(&pairs));
    authed_get_json::<T3kPaginatedTones>(inner, &path)
}

fn fetch_models_inner(
    inner: &mut Inner,
    tone_id: u64,
    include_a2: bool,
) -> Result<Vec<T3kModel>, String> {
    let mut models = Vec::new();
    let mut seen = HashSet::new();
    let default_path = format!("/api/v1/models?tone_id={tone_id}&page=1&page_size=50");
    let first: PaginatedModels = authed_get_json(inner, &default_path)?;
    for m in first.data {
        if seen.insert(m.id) {
            models.push(m);
        }
    }
    if include_a2 {
        let a2_path =
            format!("/api/v1/models?tone_id={tone_id}&architecture=2&page=1&page_size=50");
        if let Ok(a2) = authed_get_json::<PaginatedModels>(inner, &a2_path) {
            for m in a2.data {
                if seen.insert(m.id) {
                    models.push(m);
                }
            }
        }
    }
    Ok(models)
}

fn ensure_access_token(inner: &mut Inner) -> Result<String, String> {
    let Some(ref tokens) = inner.tokens else {
        return Err("Not signed in to TONE3000.".to_string());
    };
    if now_ms().saturating_add(REFRESH_MARGIN_MS) < tokens.expires_at_ms {
        return Ok(tokens.access_token.clone());
    }
    let refresh = tokens.refresh_token.clone();
    refresh_session(inner, &refresh)
}

fn refresh_session(inner: &mut Inner, refresh_token: &str) -> Result<String, String> {
    let key = inner.config.publishable_key.trim().to_string();
    if key.is_empty() {
        return Err("Missing TONE3000 publishable key.".to_string());
    }
    let url = format!("{T3K_API_ORIGIN}/api/v1/oauth/token");
    let resp = inner
        .agent
        .post(&url)
        .send_form([
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
            ("client_id", key.as_str()),
        ])
        .map_err(|e| format!("Token refresh network error: {e}"))?;
    let status = resp.status().as_u16();
    if status == 400 || status == 401 {
        inner.tokens = None;
        clear_saved_tokens(&inner.state_dir);
        return Err("TONE3000 session expired. Please sign in again.".to_string());
    }
    if !(200..300).contains(&status) {
        return Err(format!("Token refresh failed (HTTP {status})."));
    }
    let bytes = read_bounded_body(resp, MAX_JSON_RESPONSE_BYTES)?;
    let parsed: TokenResponse =
        serde_json::from_slice(&bytes).map_err(|e| format!("Invalid token JSON: {e}"))?;
    let next = StoredTokens {
        access_token: parsed.access_token.clone(),
        refresh_token: parsed.refresh_token,
        expires_at_ms: now_ms().saturating_add(parsed.expires_in.saturating_mul(1000)),
    };
    save_tokens(&inner.state_dir, &next)?;
    inner.tokens = Some(next);
    Ok(parsed.access_token)
}

fn read_bounded_body(
    resp: ureq::http::Response<ureq::Body>,
    max_bytes: u64,
) -> Result<Vec<u8>, String> {
    if let Some(len) = resp.body().content_length()
        && len > max_bytes
    {
        return Err(format!(
            "TONE3000 response exceeded size limit ({len} > {max_bytes} bytes)."
        ));
    }
    resp.into_body()
        .with_config()
        .limit(max_bytes)
        .read_to_vec()
        .map_err(|e| format!("Failed reading response body: {e}"))
}

fn resolve_redirect_url(current_url: &str, location: &str) -> Result<(String, bool), String> {
    let base = Url::parse(current_url).map_err(|e| format!("Invalid base URL: {e}"))?;
    let next = base
        .join(location.trim())
        .map_err(|e| format!("Invalid redirect URL: {e}"))?;
    let send_auth = validate_external_https_url(&next)?;
    Ok((next.into(), send_auth))
}

fn authed_get_bytes(
    inner: &mut Inner,
    url_or_path: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, String> {
    let (mut current_url, mut attach_bearer) = resolve_validated_url(url_or_path)?;

    let mut final_resp = None;
    for hop in 0..=MAX_REDIRECT_HOPS {
        let mut resp = if attach_bearer {
            let token = ensure_access_token(inner)?;
            inner
                .agent
                .get(&current_url)
                .header("Authorization", &format!("Bearer {token}"))
                .call()
                .map_err(|e| format!("TONE3000 request failed: {e}"))?
        } else {
            inner
                .agent
                .get(&current_url)
                .call()
                .map_err(|e| format!("TONE3000 request failed: {e}"))?
        };

        if attach_bearer
            && resp.status().as_u16() == 401
            && let Some(refresh) = inner.tokens.as_ref().map(|t| t.refresh_token.clone())
        {
            let retry_token = refresh_session(inner, &refresh)?;
            resp = inner
                .agent
                .get(&current_url)
                .header("Authorization", &format!("Bearer {retry_token}"))
                .call()
                .map_err(|e| format!("TONE3000 retry failed: {e}"))?;
        }

        let status = resp.status().as_u16();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            if hop == MAX_REDIRECT_HOPS {
                return Err("Too many redirects from TONE3000.".to_string());
            }
            let location = resp
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "Redirect response missing valid Location header.".to_string())?;
            let (next_url, next_bearer) = resolve_redirect_url(&current_url, location)?;
            current_url = next_url;
            attach_bearer = next_bearer;
            continue;
        }
        final_resp = Some(resp);
        break;
    }

    let resp = final_resp.ok_or_else(|| "Too many redirects from TONE3000.".to_string())?;
    let status = resp.status().as_u16();
    let bytes = read_bounded_body(resp, max_bytes)?;
    if status == 429 {
        return Err("TONE3000 rate limit reached — wait a moment and try again.".to_string());
    }
    if !(200..300).contains(&status) {
        let detail = String::from_utf8_lossy(&bytes);
        let snippet: String = detail.trim().chars().take(180).collect();
        return Err(if snippet.is_empty() {
            format!("TONE3000 returned HTTP {status}.")
        } else {
            format!("TONE3000 HTTP {status}: {snippet}")
        });
    }
    Ok(bytes)
}

fn authed_get_json<T: for<'de> Deserialize<'de>>(
    inner: &mut Inner,
    path: &str,
) -> Result<T, String> {
    let bytes = authed_get_bytes(inner, path, MAX_JSON_RESPONSE_BYTES)?;
    serde_json::from_slice(&bytes).map_err(|e| format!("Failed parsing TONE3000 response: {e}"))
}

fn build_search_path(req: &T3kFeedQuery) -> String {
    let format = if req.format.eq_ignore_ascii_case("ir") {
        "ir"
    } else {
        "nam"
    };
    let mut pairs: Vec<(&str, String)> = vec![
        ("page", req.page.max(1).to_string()),
        ("page_size", req.page_size.clamp(5, 50).to_string()),
        ("format", format.to_string()),
        (
            "sort",
            req.sort
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("trending")
                .to_string(),
        ),
    ];
    if !req.query.trim().is_empty() {
        pairs.push(("query", req.query.trim().to_string()));
    }
    if format == "nam" {
        if let Some(ref gear) = req.gear
            && !gear.trim().is_empty()
            && gear != "all"
        {
            pairs.push(("gears", gear.trim().to_string()));
        }
        if req.a2_only {
            pairs.push(("architecture", "2".to_string()));
        }
    }
    format!("/api/v1/tones/search?{}", encode_query_pairs(&pairs))
}

#[derive(Debug, Default)]
struct OAuthCallback {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
    tone_id: Option<String>,
    canceled: bool,
}

fn bind_oauth_listener(configured_redirect: &str) -> Result<(TcpListener, String), String> {
    validate_redirect_uri(configured_redirect)?;
    let (listener, redirect_uri) = if configured_redirect.is_empty()
        || configured_redirect.eq_ignore_ascii_case("auto")
    {
        let l = TcpListener::bind(("127.0.0.1", 0))
            .map_err(|e| format!("Could not bind local loopback port: {e}"))?;
        let port = l
            .local_addr()
            .map_err(|e| format!("Could not read loopback port: {e}"))?
            .port();
        (l, format!("http://127.0.0.1:{port}/callback"))
    } else {
        let port = parse_loopback_port(configured_redirect).ok_or_else(|| {
            "Redirect URI must be 'auto' or http://localhost:<port> / http://127.0.0.1:<port>."
                .to_string()
        })?;
        let l = TcpListener::bind(("127.0.0.1", port)).map_err(|e| {
            format!(
                "Could not bind local OAuth callback port {port} ({e}). Close any app using port {port} or set Redirect URI to auto."
            )
        })?;
        (l, configured_redirect.to_string())
    };
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed configuring loopback listener: {e}"))?;
    Ok((listener, redirect_uri))
}

fn run_oauth_flow(
    agent: &ureq::Agent,
    config: &T3kConfig,
    cancel: &Arc<AtomicBool>,
    extra: &[(&str, String)],
) -> Result<(StoredTokens, Option<String>), String> {
    let key = config.publishable_key.trim().to_string();
    if key.is_empty() {
        return Err("Enter your TONE3000 publishable key (t3k_pub_...) before signing in.".into());
    }
    if key.starts_with("t3k_cs_") {
        return Err(
            "That looks like a secret key (t3k_cs_...). Use the Publishable Key (t3k_pub_...) instead."
                .into(),
        );
    }

    let (listener, redirect_uri) = bind_oauth_listener(config.redirect_uri.trim())?;

    let mut verifier_bytes = [0u8; 32];
    let mut state_bytes = [0u8; 16];
    getrandom::fill(&mut verifier_bytes).map_err(|e| format!("RNG error: {e}"))?;
    getrandom::fill(&mut state_bytes).map_err(|e| format!("RNG error: {e}"))?;
    let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let code_challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(code_verifier.as_bytes()));
    let state = URL_SAFE_NO_PAD.encode(state_bytes);

    let mut pairs = vec![
        ("client_id", key.clone()),
        ("redirect_uri", redirect_uri.clone()),
        ("response_type", "code".to_string()),
        ("code_challenge", code_challenge),
        ("code_challenge_method", "S256".to_string()),
        ("state", state.clone()),
    ];
    for (k, v) in extra {
        pairs.push((k, v.clone()));
    }
    let auth_url = format!(
        "{T3K_API_ORIGIN}/api/v1/oauth/authorize?{}",
        encode_query_pairs(&pairs)
    );
    let browser_session = crate::mobile_oauth::launch_oauth_browser(&auth_url, Arc::clone(cancel))?;

    let deadline = Instant::now() + OAUTH_TIMEOUT;
    let callback = loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("Sign-in canceled.".to_string());
        }
        if Instant::now() >= deadline {
            return Err("Timed out waiting for TONE3000 sign-in in browser.".to_string());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                if let Some(cb) = handle_loopback_connection(&mut stream, &state) {
                    break cb;
                }
            }
            Err(e)
                if e.kind() == std::io::ErrorKind::WouldBlock
                    || e.kind() == std::io::ErrorKind::Interrupted =>
            {
                thread::sleep(Duration::from_millis(60));
            }
            Err(e) => return Err(format!("Loopback listener error: {e}")),
        }
    };
    browser_session.finish();

    if callback.state.as_deref() != Some(state.as_str()) {
        return Err("OAuth state mismatch — please try signing in again.".to_string());
    }
    if callback.canceled {
        return Err("Sign-in canceled in browser.".to_string());
    }
    if let Some(err) = callback.error {
        return Err(format!("TONE3000 sign-in error: {err}"));
    }
    let Some(code) = callback.code else {
        return Err("Missing authorization code from TONE3000 callback.".to_string());
    };

    let token_url = format!("{T3K_API_ORIGIN}/api/v1/oauth/token");
    let resp = agent
        .post(&token_url)
        .send_form([
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("code_verifier", code_verifier.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("client_id", key.as_str()),
        ])
        .map_err(|e| format!("Token exchange network error: {e}"))?;
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(format!(
            "TONE3000 token exchange failed (HTTP {status}). Verify your publishable key and redirect URI."
        ));
    }
    let bytes = read_bounded_body(resp, MAX_JSON_RESPONSE_BYTES)?;
    let parsed: TokenResponse =
        serde_json::from_slice(&bytes).map_err(|e| format!("Invalid token JSON: {e}"))?;
    let tokens = StoredTokens {
        access_token: parsed.access_token,
        refresh_token: parsed.refresh_token,
        expires_at_ms: now_ms().saturating_add(parsed.expires_in.saturating_mul(1000)),
    };
    Ok((tokens, callback.tone_id))
}

fn read_loopback_request(stream: &mut TcpStream) -> Option<String> {
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0u8; 1024];
    while buf.len() < MAX_LOOPBACK_REQUEST_BYTES {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let take = n.min(MAX_LOOPBACK_REQUEST_BYTES - buf.len());
                buf.extend_from_slice(&chunk[..take]);
                if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
        }
    }
    (!buf.is_empty()).then(|| String::from_utf8_lossy(&buf).into_owned())
}

fn handle_loopback_connection(
    stream: &mut TcpStream,
    expected_state: &str,
) -> Option<OAuthCallback> {
    // macOS/BSD sockets inherit O_NONBLOCK from the listener; restore blocking mode before read.
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let req = read_loopback_request(stream)?;
    let first_line = req.lines().next()?;
    let target = first_line.split_whitespace().nth(1)?;
    let path_only = target.split_once('?').map_or(target, |(p, _)| p);
    if path_only != "/" && path_only != "/callback" {
        let _ = stream
            .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        let _ = stream.flush();
        let _ = stream.shutdown(Shutdown::Write);
        return None;
    }

    let query = target.split_once('?').map_or("", |(_, q)| q);
    let query = query.split('#').next().unwrap_or(query);
    let mut cb = OAuthCallback::default();
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let val = percent_decode(v);
        match k {
            "code" => cb.code = Some(val),
            "state" => cb.state = Some(val),
            "error" => cb.error = Some(val),
            "tone_id" => cb.tone_id = Some(val),
            "canceled" => cb.canceled = val == "true",
            _ => {}
        }
    }

    // Reject stray or spoofed requests without matching state and keep listening for the real callback.
    if cb.state.as_deref() != Some(expected_state) {
        let _ = stream.write_all(
            b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
        let _ = stream.flush();
        let _ = stream.shutdown(Shutdown::Write);
        return None;
    }

    let ok = cb.code.is_some() && cb.error.is_none() && !cb.canceled;
    let body = if ok {
        "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'></head><body style='background:#0d0f14;color:#e8edf5;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100dvh;margin:0;padding:1.5rem'><div style='text-align:center'><h2 style='color:#818cf8;margin:0 0 0.5rem'>Connected to TONE3000</h2><p style='color:#9aa5b8;margin:0'>Returning to guitarist.tools. You can close this tab if it stays open.</p></div></body></html>"
    } else {
        "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'></head><body style='background:#0d0f14;color:#e8edf5;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100dvh;margin:0;padding:1.5rem'><div style='text-align:center'><h2 style='color:#f59e0b;margin:0 0 0.5rem'>Sign-in Not Completed</h2><p style='color:#9aa5b8;margin:0'>You can close this tab and return to guitarist.tools.</p></div></body></html>"
    };
    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
    let _ = stream.shutdown(Shutdown::Write);
    Some(cb)
}

fn default_t3k_state_dir() -> PathBuf {
    let base = {
        #[cfg(target_os = "windows")]
        {
            std::env::var_os("LOCALAPPDATA").map_or_else(|| PathBuf::from("."), PathBuf::from)
        }
        #[cfg(target_os = "macos")]
        {
            std::env::var_os("HOME").map_or_else(
                || PathBuf::from("."),
                |h| PathBuf::from(h).join("Library").join("Application Support"),
            )
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            std::env::var_os("XDG_DATA_HOME")
                .map(PathBuf::from)
                .or_else(|| {
                    std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share"))
                })
                .unwrap_or_else(|| PathBuf::from("."))
        }
    };
    base.join("guitarist-tools").join("tone3000")
}

fn load_saved_config(dir: &Path) -> T3kConfig {
    let path = dir.join("config.json");
    let mut cfg = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<StoredConfigFile>(&s).ok())
        .map_or_else(T3kConfig::default, |f| T3kConfig {
            publishable_key: f.publishable_key,
            redirect_uri: f.redirect_uri,
        });
    if let Ok(env_key) = std::env::var("T3K_PUBLISHABLE_KEY")
        && !env_key.trim().is_empty()
    {
        cfg.publishable_key = env_key.trim().to_string();
    } else if cfg.publishable_key.trim().is_empty() {
        cfg.publishable_key = option_env!("T3K_PUBLISHABLE_KEY")
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(DEFAULT_PUBLISHABLE_KEY)
            .to_string();
    }
    if cfg.redirect_uri.trim().is_empty() {
        cfg.redirect_uri = DEFAULT_REDIRECT_URI.to_string();
    }
    cfg
}

fn save_config(dir: &Path, cfg: &T3kConfig) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("Could not create config dir: {e}"))?;
    let file = StoredConfigFile {
        publishable_key: cfg.publishable_key.trim().to_string(),
        redirect_uri: cfg.redirect_uri.trim().to_string(),
    };
    let json = serde_json::to_string_pretty(&file).map_err(|e| format!("Serialize error: {e}"))?;
    fs::write(dir.join("config.json"), json).map_err(|e| format!("Write error: {e}"))
}

fn load_saved_tokens(dir: &Path) -> Option<StoredTokens> {
    fs::read_to_string(dir.join("tokens.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<StoredTokens>(&s).ok())
}

fn save_tokens(dir: &Path, tokens: &StoredTokens) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("Could not create token dir: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("Could not secure token dir permissions: {e}"))?;
    }
    let json = serde_json::to_string_pretty(tokens).map_err(|e| format!("Serialize error: {e}"))?;
    let path = dir.join("tokens.json");
    let tmp = dir.join("tokens.json.tmp");
    let _ = fs::remove_file(&tmp);
    let mut file = {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.open(&tmp)
            .map_err(|e| format!("Could not open temp token file: {e}"))?
    };
    file.write_all(json.as_bytes())
        .map_err(|e| format!("Write error: {e}"))?;
    file.flush().map_err(|e| format!("Flush error: {e}"))?;
    drop(file);
    fs::rename(&tmp, &path).map_err(|e| format!("Rename error: {e}"))?;
    Ok(())
}

fn clear_saved_tokens(dir: &Path) {
    let _ = fs::remove_file(dir.join("tokens.json"));
}

fn validate_redirect_uri(redirect_uri: &str) -> Result<(), String> {
    let trimmed = redirect_uri.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("auto") {
        return Ok(());
    }
    if parse_loopback_port(trimmed).is_some() {
        return Ok(());
    }
    Err(
        "Redirect URI must be 'auto' or an http://localhost:<port> / http://127.0.0.1:<port> loopback URL."
            .to_string(),
    )
}

fn parse_loopback_port(redirect_uri: &str) -> Option<u16> {
    let parsed = Url::parse(redirect_uri.trim()).ok()?;
    if parsed.scheme() != "http" || !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    let host = parsed.host_str()?;
    if !host.eq_ignore_ascii_case("localhost") && host != "127.0.0.1" {
        return None;
    }
    let port = parsed.port()?;
    (port >= 1).then_some(port)
}

const fn is_forbidden_v4(v4: std::net::Ipv4Addr) -> bool {
    let octets = v4.octets();
    let is_this_network = octets[0] == 0;
    let is_cgnat = octets[0] == 100 && (octets[1] & 0b1100_0000) == 64;
    is_this_network
        || is_cgnat
        || v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_documentation()
        || v4.is_unspecified()
        || v4.is_multicast()
}

const fn is_forbidden_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_forbidden_v4(v4);
            }
            let segs = v6.segments();
            if segs[0] == 0
                && segs[1] == 0
                && segs[2] == 0
                && segs[3] == 0
                && segs[4] == 0
                && segs[5] == 0
            {
                let [a, b] = segs[6].to_be_bytes();
                let [c, d] = segs[7].to_be_bytes();
                if is_forbidden_v4(std::net::Ipv4Addr::new(a, b, c, d)) {
                    return true;
                }
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
        }
    }
}

const fn is_t3k_api_host(host: &str) -> bool {
    host.eq_ignore_ascii_case("www.tone3000.com") || host.eq_ignore_ascii_case("tone3000.com")
}

fn is_forbidden_hostname(host: &str) -> bool {
    let trimmed = host.trim_end_matches('.').to_ascii_lowercase();
    if trimmed.is_empty() {
        return true;
    }
    trimmed == "localhost"
        || trimmed.ends_with(".localhost")
        || trimmed
            .rsplit('.')
            .next()
            .is_some_and(|tld| tld == "local" || tld == "internal")
}

fn validate_external_https_url(parsed: &Url) -> Result<bool, String> {
    if parsed.scheme() != "https" {
        return Err("Refusing non-HTTPS URL for TONE3000 request.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Refusing URL containing embedded credentials.".to_string());
    }
    if parsed.port().is_some() {
        return Err("Refusing URL with non-standard port.".to_string());
    }
    let Some(host) = parsed.host_str() else {
        return Err("TONE3000 URL is missing a host.".to_string());
    };
    if is_forbidden_hostname(host) {
        return Err("Refusing local/internal host for TONE3000 request.".to_string());
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>()
        && is_forbidden_ip(ip)
    {
        return Err("Refusing loopback/private IP address for TONE3000 request.".to_string());
    }
    Ok(is_t3k_api_host(host))
}

fn resolve_validated_url(url_or_path: &str) -> Result<(String, bool), String> {
    let trimmed = url_or_path.trim();
    if trimmed.is_empty() {
        return Err("Empty TONE3000 URL.".to_string());
    }
    let parsed = if trimmed.contains("://") {
        Url::parse(trimmed).map_err(|e| format!("Invalid TONE3000 URL: {e}"))?
    } else if trimmed.starts_with("//") {
        return Err("Protocol-relative URLs are not allowed.".to_string());
    } else {
        let joined = if trimmed.starts_with('/') {
            format!("{T3K_API_ORIGIN}{trimmed}")
        } else {
            format!("{T3K_API_ORIGIN}/{trimmed}")
        };
        Url::parse(&joined).map_err(|e| format!("Invalid TONE3000 path: {e}"))?
    };
    let send_auth = validate_external_https_url(&parsed)?;
    Ok((parsed.into(), send_auth))
}

fn encode_query_pairs(pairs: &[(&str, String)]) -> String {
    pairs
        .iter()
        .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
        .collect::<Vec<_>>()
        .join("&")
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(char::from(byte));
        } else {
            out.push('%');
            out.push(hex_char(byte >> 4));
            out.push(hex_char(byte & 0x0f));
        }
    }
    out
}

const fn hex_char(nibble: u8) -> char {
    match nibble {
        0..=9 => (b'0' + nibble) as char,
        _ => (b'A' + (nibble - 10)) as char,
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (from_hex(bytes[i + 1]), from_hex(bytes[i + 2]))
        {
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

const fn from_hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

// ---------------------------------------------------------------------------
// Tauri IPC commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn t3k_status(mgr: State<'_, Arc<Tone3000Manager>>) -> Result<T3kStatusResponse, String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.status())
        .await
        .map_err(|e| format!("TONE3000 status task failed: {e}"))?
}

#[tauri::command]
pub async fn t3k_update_config(
    mgr: State<'_, Arc<Tone3000Manager>>,
    config: T3kConfig,
) -> Result<T3kConfig, String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.update_config(config))
        .await
        .map_err(|e| format!("TONE3000 config update failed: {e}"))?
}

#[tauri::command]
pub async fn t3k_sign_in(mgr: State<'_, Arc<Tone3000Manager>>) -> Result<T3kUser, String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.sign_in())
        .await
        .map_err(|e| format!("TONE3000 sign-in failed: {e}"))?
}

#[tauri::command]
pub fn t3k_cancel_sign_in(mgr: State<'_, Arc<Tone3000Manager>>) {
    mgr.cancel_sign_in();
}

#[tauri::command]
pub async fn t3k_sign_out(mgr: State<'_, Arc<Tone3000Manager>>) -> Result<(), String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.sign_out())
        .await
        .map_err(|e| format!("TONE3000 sign-out failed: {e}"))?
}

#[tauri::command]
pub async fn t3k_select_tone(
    mgr: State<'_, Arc<Tone3000Manager>>,
    format: String,
) -> Result<T3kSelectedToneResponse, String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.select_tone(&format))
        .await
        .map_err(|e| format!("TONE3000 select tone failed: {e}"))?
}

#[tauri::command]
pub async fn t3k_fetch_feed(
    mgr: State<'_, Arc<Tone3000Manager>>,
    query: T3kFeedQuery,
) -> Result<T3kPaginatedTones, String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.fetch_feed(&query))
        .await
        .map_err(|e| format!("TONE3000 feed failed: {e}"))?
}

#[tauri::command]
pub async fn t3k_fetch_models(
    mgr: State<'_, Arc<Tone3000Manager>>,
    tone_id: u64,
    include_a2: bool,
) -> Result<Vec<T3kModel>, String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.fetch_models(tone_id, include_a2))
        .await
        .map_err(|e| format!("TONE3000 models failed: {e}"))?
}

#[tauri::command]
pub async fn t3k_toggle_favorite(
    mgr: State<'_, Arc<Tone3000Manager>>,
    tone_id: u64,
    favorite: bool,
) -> Result<bool, String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.toggle_favorite(tone_id, favorite))
        .await
        .map_err(|e| format!("TONE3000 favorite failed: {e}"))?
}

#[tauri::command]
pub async fn t3k_download_model(
    mgr: State<'_, Arc<Tone3000Manager>>,
    model_url: String,
) -> Result<T3kDownloadedFile, String> {
    let mgr = Arc::clone(mgr.inner());
    tauri::async_runtime::spawn_blocking(move || mgr.download_model(&model_url))
        .await
        .map_err(|e| format!("TONE3000 download failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_search_query_for_nam_and_ir() {
        let nam = build_search_path(&T3kFeedQuery {
            tab: "search".to_string(),
            query: "5150 III".to_string(),
            format: "nam".to_string(),
            gear: Some("pedal".to_string()),
            sort: Some("downloads-all-time".to_string()),
            a2_only: true,
            page: 2,
            page_size: 20,
        });
        assert!(nam.contains("query=5150%20III"));
        assert!(nam.contains("format=nam"));
        assert!(nam.contains("gears=pedal"));
        assert!(nam.contains("architecture=2"));
        assert!(nam.contains("page=2"));

        let ir = build_search_path(&T3kFeedQuery {
            tab: "search".to_string(),
            query: "mesa".to_string(),
            format: "ir".to_string(),
            gear: Some("amp".to_string()),
            sort: None,
            a2_only: true,
            page: 1,
            page_size: 20,
        });
        assert!(ir.contains("format=ir"));
        assert!(!ir.contains("gears="));
        assert!(!ir.contains("architecture="));
    }

    #[test]
    fn deserializes_flexible_tones_and_nullable_models() {
        let json = r#"{
            "data": [{
                "id": 99,
                "title": "BE-100",
                "description": null,
                "gear": "amp-cab",
                "format": "nam",
                "license": null,
                "user": { "username": "amalgam", "display_name": null },
                "makes": [{ "name": "Friedman" }],
                "tags": ["plexis", { "name": "high-gain" }],
                "downloads_count": 100,
                "favorites_count": 10,
                "is_favorite": false
            }],
            "page": 1,
            "total_pages": 1,
            "total": 1
        }"#;
        let parsed: T3kPaginatedTones = serde_json::from_str(json).expect("parse tones");
        assert_eq!(parsed.data[0].makes, vec!["Friedman"]);
        assert_eq!(parsed.data[0].tags, vec!["plexis", "high-gain"]);

        let model_json = r#"{"data":[{"id":1,"name":"Drive","size":null,"model_url":"/m/1","architecture_version":2}]}"#;
        let models: PaginatedModels = serde_json::from_str(model_json).expect("parse models");
        assert_eq!(models.data[0].size, "");
        assert_eq!(models.data[0].architecture_version.as_deref(), Some("2"));
    }

    #[test]
    fn validates_urls_against_ssrf_and_restricts_bearer_auth_to_tone3000() {
        let (api_url, api_auth) = resolve_validated_url("/api/v1/user").expect("relative path");
        assert_eq!(api_url, "https://www.tone3000.com/api/v1/user");
        assert!(api_auth);

        let (cdn_url, cdn_auth) =
            resolve_validated_url("https://cdn.example.com/files/model.nam").expect("https cdn");
        assert_eq!(cdn_url, "https://cdn.example.com/files/model.nam");
        assert!(!cdn_auth, "must never send bearer token to third-party CDN");

        for bad in [
            "",
            "http://www.tone3000.com/api/v1/user",
            "http://127.0.0.1:8000/internal",
            "https://127.0.0.1/secret",
            "https://169.254.169.254/latest/meta-data",
            "https://192.168.1.1/admin",
            "https://0.1.2.3/this-network",
            "https://100.64.0.1/cgnat",
            "https://[::ffff:127.0.0.1]/v4-mapped",
            "https://[::ffff:169.254.169.254]/v4-mapped-meta",
            "https://localhost/foo",
            "https://localhost./foo",
            "https://service.local./foo",
            "https://metadata.google.internal./foo",
            "https://user:pass@www.tone3000.com/api",
            "https://www.tone3000.com:8443/api",
            "//evil.example/x",
        ] {
            assert!(
                resolve_validated_url(bad).is_err(),
                "expected {bad:?} to be rejected"
            );
        }
    }

    #[test]
    fn validates_loopback_redirect_uris_strictly() {
        assert_eq!(parse_loopback_port("http://localhost:3001"), Some(3001));
        assert_eq!(
            parse_loopback_port("http://127.0.0.1:4123/callback"),
            Some(4123)
        );
        assert!(validate_redirect_uri("auto").is_ok());
        assert!(validate_redirect_uri("").is_ok());
        for bad in [
            "https://localhost:3001",
            "http://evil.example:3001/callback",
            "http://localhost/no-port",
            "http://127.0.0.1:0/callback",
        ] {
            assert!(
                validate_redirect_uri(bad).is_err(),
                "expected redirect {bad:?} to be rejected"
            );
        }
    }

    #[test]
    fn configures_custom_state_dir_for_mobile_sandbox_storage() {
        let dir = std::env::temp_dir().join(format!("gt-t3k-state-dir-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&dir);
        let mgr = Tone3000Manager::new();
        mgr.configure_state_dir(dir.clone());
        let saved = mgr
            .update_config(T3kConfig {
                publishable_key: "t3k_pub_mobile_test".to_string(),
                redirect_uri: "auto".to_string(),
            })
            .expect("save config in sandbox dir");
        assert_eq!(saved.redirect_uri, "auto");
        assert!(dir.join("config.json").is_file());

        let reloaded = load_saved_config(&dir);
        assert_eq!(reloaded.publishable_key, "t3k_pub_mobile_test");
        assert_eq!(reloaded.redirect_uri, "auto");
        let _ = fs::remove_dir_all(&dir);
    }
}
