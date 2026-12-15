//! HTTPS request construction and bounded UTF-8 SSE streaming for desktop AI tab imports.

use std::sync::LazyLock;
use std::time::Duration;

use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderName, HeaderValue};
use reqwest::{Client, Request, Response};
use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;

use super::session::Provider;
use super::validation::{valid_gemini, valid_openai};

pub(super) const MAX_REQUEST_BYTES: usize = 32 * 1024 * 1024;
pub(super) const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;

pub(super) static CLIENT: LazyLock<Result<Client, &'static str>> = LazyLock::new(|| {
    Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(network_error)
});

/// Summary returned to the renderer when a provider stream completes.
#[derive(Debug, Serialize)]
pub struct StreamResult {
    pub(super) status: u16,
    pub(super) chunks: usize,
}

pub(super) fn build_provider_request(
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

pub(super) fn network_error(error: reqwest::Error) -> &'static str {
    if error.is_timeout() {
        "timeout"
    } else {
        "network_error"
    }
}

pub(super) async fn stream_response(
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
pub(super) fn utf8_prefix(bytes: &[u8]) -> Result<&str, &'static str> {
    match str::from_utf8(bytes) {
        Ok(text) => Ok(text),
        Err(error) if error.error_len().is_none() => {
            str::from_utf8(&bytes[..error.valid_up_to()]).map_err(|_| "invalid_response")
        }
        Err(_) => Err("invalid_response"),
    }
}
