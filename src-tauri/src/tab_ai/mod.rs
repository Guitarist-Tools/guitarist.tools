//! Desktop tab transcription. The renderer supplies strip prompts and consumes
//! raw SSE text. Only this module chooses the destination and attaches a key.

mod session;
#[cfg(test)]
mod tests;
mod validation;

use std::sync::{LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderName, HeaderValue};
use reqwest::{Client, Request, Response};
use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{State, WebviewWindow};
use tokio_util::sync::CancellationToken;

pub use session::Provider;
use session::{Session, zeroize_string};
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

/// Managed Tauri state holding session-only AI provider credentials and active stream slots.
#[derive(Default)]
pub struct TabAi(Mutex<Session>);

impl TabAi {
    fn session(&self) -> MutexGuard<'_, Session> {
        self.0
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
}

fn check_window(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("invalid_request")
    }
}

/// Stores or clears a session-only API key in Rust memory and scrubs the IPC string buffer.
#[tauri::command]
pub fn tab_ai_set_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
    mut key: String,
) -> Result<(), &'static str> {
    let result = check_window(&window).and_then(|()| state.session().set_key(provider, &key));
    zeroize_string(&mut key);
    result
}

/// Reports whether a session API key is currently held for `provider`.
#[tauri::command]
pub fn tab_ai_has_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
) -> Result<bool, &'static str> {
    check_window(&window)?;
    Ok(state.session().has_key(provider))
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
