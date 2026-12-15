//! Desktop tab transcription. The renderer supplies strip prompts and consumes
//! raw SSE text. Only this module chooses the destination and attaches a key.

mod keystore;
mod session;
#[cfg(test)]
mod tests;
mod validation;

use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderName, HeaderValue};
use reqwest::{Client, Request, Response};
use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{State, WebviewWindow};
use tokio_util::sync::CancellationToken;

pub use keystore::KeyStatus;
use keystore::{KeyStore, KeyStoreError, os_key_store};
pub use session::Provider;
use session::{SecretKey, Session, zeroize_string};
use validation::{valid_gemini, valid_openai};

const MAX_REQUEST_BYTES: usize = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;

static CLIENT: LazyLock<Result<Client, &'static str>> = LazyLock::new(|| {
    Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(network_error)
});

fn build_provider_request(
    provider: Provider,
    model: &str,
    payload: &Value,
    credential: HeaderValue,
) -> Result<Request, &'static str> {
    let (endpoint, header) = match (provider, model) {
        (Provider::OpenAi, "gpt-6.1-terra") if valid_openai(payload, model) => (
            "https://api.openai.com/v1/responses".to_owned(),
            AUTHORIZATION,
        ),
        (
            Provider::Gemini,
            "gemini-4-hydrogen" | "gemini-4-neon" | "gemini-4-carbon" | "gemini-3.8-flash"
            | "gemini-4-argon",
        ) if valid_gemini(payload) => (
            format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse"
            ),
            HeaderName::from_static("x-goog-api-key"),
        ),
        _ => return Err("invalid_request"),
    };

    let body = serde_json::to_vec(payload).map_err(|_| "invalid_request")?;
    if body.len() > MAX_REQUEST_BYTES {
        return Err("request_too_large");
    }
    CLIENT
        .as_ref()
        .map_err(|&error| error)?
        .post(endpoint)
        .header(header, credential)
        .header(CONTENT_TYPE, "application/json")
        .body(body)
        .build()
        .map_err(|_| "invalid_request")
}

/// Releases an acquired active-request slot unconditionally on return, future drop, or unwind.
struct ActiveRequestGuard<'a> {
    tab_ai: &'a TabAi,
    request_id: String,
}

impl<'a> ActiveRequestGuard<'a> {
    const fn new(tab_ai: &'a TabAi, request_id: String) -> Self {
        Self { tab_ai, request_id }
    }
}

impl Drop for ActiveRequestGuard<'_> {
    fn drop(&mut self) {
        self.tab_ai.session().finish(&self.request_id);
    }
}

/// Managed Tauri state holding AI provider credentials, optional OS keyring hydration state,
/// and active stream slots.
#[derive(Default)]
pub struct TabAi {
    session: Arc<Mutex<Session>>,
    /// Serializes OS keystore I/O (`load`/`save`/`delete`) so concurrent `set_key`/`forget_key`
    /// calls cannot reorder or leave a forgotten secret persisted on disk, while keeping the
    /// synchronous `Session` mutex free for `begin_request` and `tab_ai_cancel`.
    keystore_lock: tokio::sync::Mutex<()>,
}

impl TabAi {
    fn session(&self) -> MutexGuard<'_, Session> {
        self.session
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn begin_request(
        &self,
        provider: Provider,
        request_id: String,
    ) -> Result<(HeaderValue, CancellationToken, ActiveRequestGuard<'_>), &'static str> {
        let (credential, token) = self.session().begin(provider, &request_id)?;
        let guard = ActiveRequestGuard::new(self, request_id);
        Ok((credential, token, guard))
    }

    async fn ensure_hydrated(&self, store: &Arc<dyn KeyStore>, provider: Provider) {
        if self.session().is_hydrated(provider) {
            return;
        }
        let _io_guard = self.keystore_lock.lock().await;
        if self.session().is_hydrated(provider) {
            return;
        }

        let store_clone = Arc::clone(store);
        let load_result = tauri::async_runtime::spawn_blocking(move || store_clone.load(provider))
            .await
            .unwrap_or(Err(KeyStoreError::Failed));

        let mut session = self.session();
        session.mark_hydrated(provider);
        match load_result {
            Ok(Some(mut raw)) => {
                session.set_store_available_if_unknown(true);
                let parsed = SecretKey::new(raw.trim());
                zeroize_string(&mut raw);
                if let Ok(secret) = parsed {
                    session.insert_key_if_absent(provider, secret);
                    session.set_remembered(provider, true);
                }
            }
            Ok(None) => {
                session.set_store_available_if_unknown(true);
            }
            Err(KeyStoreError::Unavailable) => {
                session.set_store_available(false);
            }
            Err(KeyStoreError::Failed) => {}
        }
    }

    async fn resolve_store_available(&self, store: &Arc<dyn KeyStore>) -> bool {
        let cached = self.session().store_available();
        if let Some(available) = cached {
            return available;
        }
        let store_clone = Arc::clone(store);
        let probed = tauri::async_runtime::spawn_blocking(move || store_clone.is_available())
            .await
            .unwrap_or(false);
        self.session().get_or_insert_store_available(probed)
    }

    async fn status(&self, store: &Arc<dyn KeyStore>, provider: Provider) -> KeyStatus {
        self.ensure_hydrated(store, provider).await;
        let _ = self.resolve_store_available(store).await;
        self.session().snapshot(provider, false)
    }

    async fn has_key(&self, store: &Arc<dyn KeyStore>, provider: Provider) -> bool {
        self.ensure_hydrated(store, provider).await;
        self.session().has_key(provider)
    }

    async fn set_key(
        &self,
        store: &Arc<dyn KeyStore>,
        provider: Provider,
        key: &str,
        remember: bool,
    ) -> Result<KeyStatus, &'static str> {
        let trimmed = key.trim();
        let _io_guard = self.keystore_lock.lock().await;
        if trimmed.is_empty() {
            return self.forget_key_locked(store, provider).await;
        }

        let secret = SecretKey::new(trimmed)?;

        let was_remembered = {
            let mut session = self.session();
            let was_remembered = session.is_remembered(provider);
            session.mark_hydrated(provider);
            session.insert_key(provider, secret);
            session.cancel_provider(provider);
            was_remembered
        };

        if remember {
            let mut owned_key = trimmed.to_owned();
            let store_clone = Arc::clone(store);
            let save_result = tauri::async_runtime::spawn_blocking(move || {
                let result = store_clone.save(provider, &owned_key);
                zeroize_string(&mut owned_key);
                result
            })
            .await
            .unwrap_or(Err(KeyStoreError::Failed));

            let fallback = {
                let mut session = self.session();
                match save_result {
                    Ok(()) => {
                        session.set_remembered(provider, true);
                        session.set_store_available(true);
                        false
                    }
                    Err(error) => {
                        session.set_remembered(provider, false);
                        if error == KeyStoreError::Unavailable {
                            session.set_store_available(false);
                        }
                        true
                    }
                }
            };
            let _ = self.resolve_store_available(store).await;
            return Ok(self.session().snapshot(provider, fallback));
        }

        if was_remembered {
            let store_clone = Arc::clone(store);
            let delete_result =
                tauri::async_runtime::spawn_blocking(move || store_clone.delete(provider))
                    .await
                    .unwrap_or(Err(KeyStoreError::Failed));

            let mut session = self.session();
            match delete_result {
                Ok(()) => {
                    session.set_remembered(provider, false);
                    session.set_store_available(true);
                }
                Err(error) => {
                    if error == KeyStoreError::Unavailable {
                        session.set_store_available(false);
                    }
                    return Err("keystore_delete_failed");
                }
            }
        }

        let _ = self.resolve_store_available(store).await;
        Ok(self.session().snapshot(provider, false))
    }

    async fn forget_key(
        &self,
        store: &Arc<dyn KeyStore>,
        provider: Provider,
    ) -> Result<KeyStatus, &'static str> {
        let _io_guard = self.keystore_lock.lock().await;
        self.forget_key_locked(store, provider).await
    }

    async fn forget_key_locked(
        &self,
        store: &Arc<dyn KeyStore>,
        provider: Provider,
    ) -> Result<KeyStatus, &'static str> {
        let (was_remembered, should_delete) = {
            let mut session = self.session();
            let was_remembered = session.is_remembered(provider);
            let was_hydrated = session.is_hydrated(provider);
            let store_known_unavailable = session.store_available() == Some(false);
            session.remove_key(provider);
            session.cancel_provider(provider);
            (
                was_remembered,
                was_remembered || (!was_hydrated && !store_known_unavailable),
            )
        };

        if should_delete {
            let store_clone = Arc::clone(store);
            let delete_result =
                tauri::async_runtime::spawn_blocking(move || store_clone.delete(provider))
                    .await
                    .unwrap_or(Err(KeyStoreError::Failed));

            let mut session = self.session();
            match delete_result {
                Ok(()) => {
                    session.mark_hydrated(provider);
                    session.set_remembered(provider, false);
                    session.set_store_available(true);
                }
                Err(KeyStoreError::Unavailable) => {
                    session.set_store_available(false);
                    if was_remembered {
                        return Err("keystore_delete_failed");
                    }
                    session.mark_hydrated(provider);
                }
                Err(KeyStoreError::Failed) => {
                    return Err("keystore_delete_failed");
                }
            }
        } else {
            self.session().mark_hydrated(provider);
        }

        let _ = self.resolve_store_available(store).await;
        Ok(self.session().snapshot(provider, false))
    }
}

fn check_window(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("invalid_request")
    }
}

/// Stores or clears a desktop API key in Rust memory (with optional OS keystore persistence)
/// and scrubs the IPC string buffer.
#[tauri::command]
pub async fn tab_ai_set_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
    mut key: String,
    remember: Option<bool>,
) -> Result<KeyStatus, &'static str> {
    if let Err(error) = check_window(&window) {
        zeroize_string(&mut key);
        return Err(error);
    }
    let result = state
        .set_key(&os_key_store(), provider, &key, remember.unwrap_or(false))
        .await;
    zeroize_string(&mut key);
    result
}

/// Reports whether an API key is currently held (or remembered in the OS keystore) for `provider`.
#[tauri::command]
pub async fn tab_ai_has_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
) -> Result<bool, &'static str> {
    check_window(&window)?;
    Ok(state.has_key(&os_key_store(), provider).await)
}

/// Returns non-secret key presence and OS keystore availability status for `provider`.
#[tauri::command]
pub async fn tab_ai_key_status(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
) -> Result<KeyStatus, &'static str> {
    check_window(&window)?;
    Ok(state.status(&os_key_store(), provider).await)
}

/// Clears a provider API key from memory and deletes any OS keystore entry for `provider`.
#[tauri::command]
pub async fn tab_ai_forget_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
) -> Result<KeyStatus, &'static str> {
    check_window(&window)?;
    state.forget_key(&os_key_store(), provider).await
}

/// Cancels an active or not-yet-started stream identified by `request_id`.
#[tauri::command]
pub fn tab_ai_cancel(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    request_id: String,
) -> Result<(), &'static str> {
    check_window(&window)?;
    state.session().cancel(&request_id);
    Ok(())
}

/// Summary returned to the renderer when a provider stream completes.
#[derive(Debug, Serialize)]
pub struct StreamResult {
    status: u16,
    chunks: usize,
}

/// Executes a validated HTTPS transcription request and streams raw UTF-8 chunks to `on_chunk`.
#[tauri::command]
pub async fn tab_ai_stream(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
    request_id: String,
    model: String,
    payload: Value,
    on_chunk: Channel<String>,
) -> Result<StreamResult, &'static str> {
    check_window(&window)?;
    state.ensure_hydrated(&os_key_store(), provider).await;
    let (credential, token, _active_guard) = state.begin_request(provider, request_id)?;
    tokio::select! {
        biased;
        () = token.cancelled() => Err("cancelled"),
        stream = async {
            let request = build_provider_request(provider, &model, &payload, credential)?;
            let client = CLIENT.as_ref().map_err(|&error| error)?;
            let response = client.execute(request).await.map_err(network_error)?;
            stream_response(response, &on_chunk).await
        } => stream,
    }
}

fn network_error(error: reqwest::Error) -> &'static str {
    if error.is_timeout() {
        "timeout"
    } else {
        "network_error"
    }
}

async fn stream_response(
    mut response: Response,
    channel: &Channel<String>,
) -> Result<StreamResult, &'static str> {
    let mut result = StreamResult {
        status: response.status().as_u16(),
        chunks: 0,
    };
    // Error bodies can include fragments of the submitted key or prompt.
    if !response.status().is_success() {
        return Ok(result);
    }
    let mut remaining = MAX_RESPONSE_BYTES;
    let mut pending = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        remaining = remaining
            .checked_sub(chunk.len())
            .ok_or("response_too_large")?;
        pending.extend_from_slice(&chunk);
        let text = utf8_prefix(&pending)?;
        let count = text.len();
        if count != 0 {
            channel.send(text.to_owned()).map_err(|_| "cancelled")?;
            result.chunks += 1;
            pending.drain(..count);
        }
    }
    if !pending.is_empty() {
        return Err("invalid_response");
    }
    Ok(result)
}

/// A UTF-8 code point can span HTTP frames. Keep incomplete trailing bytes
/// for the next read, rejecting malformed sequences instead of changing them.
fn utf8_prefix(bytes: &[u8]) -> Result<&str, &'static str> {
    match str::from_utf8(bytes) {
        Ok(text) => Ok(text),
        Err(error) if error.error_len().is_none() => {
            str::from_utf8(&bytes[..error.valid_up_to()]).map_err(|_| "invalid_response")
        }
        Err(_) => Err("invalid_response"),
    }
}
