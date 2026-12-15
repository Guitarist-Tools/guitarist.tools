//! Desktop tab transcription. The renderer supplies strip prompts and consumes
//! raw SSE text. Only this module chooses the destination and attaches a key.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderValue};
use reqwest::{Client, Request, Response};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{State, WebviewWindow};
use tokio_util::sync::CancellationToken;

const MAX_REQUEST_BYTES: usize = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 32 * 1024 * 1024;
const MAX_ACTIVE: usize = 2;

static CLIENT: LazyLock<Result<Client, &'static str>> = LazyLock::new(|| {
    Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(network_error)
});

#[derive(Clone, Copy, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    OpenAi,
    Gemini,
}

impl Provider {
    fn credential(self, key: &str) -> Result<HeaderValue, &'static str> {
        if key.len() > 1024 || !key.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("invalid_key");
        }
        let mut value = match self {
            Self::OpenAi => HeaderValue::from_str(&format!("Bearer {key}")),
            Self::Gemini => HeaderValue::from_str(key),
        }
        .map_err(|_| "invalid_key")?;
        value.set_sensitive(true);
        Ok(value)
    }

    fn request(
        self,
        model: &str,
        payload: &Value,
        credential: HeaderValue,
    ) -> Result<Request, &'static str> {
        let (endpoint, header) = match (self, model) {
            (Self::OpenAi, "gpt-6.1-terra") if valid_openai(payload, model) => (
                "https://api.openai.com/v1/responses".to_owned(),
                AUTHORIZATION,
            ),
            (
                Self::Gemini,
                "gemini-4-hydrogen" | "gemini-4-neon" | "gemini-4-carbon" | "gemini-3.8-flash"
                | "gemini-4-argon",
            ) if valid_gemini(payload) => (
                format!(
                    "https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse"
                ),
                reqwest::header::HeaderName::from_static("x-goog-api-key"),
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
}

fn valid_openai(payload: &Value, model: &str) -> bool {
    let Some([message]) = payload["input"].as_array().map(Vec::as_slice) else {
        return false;
    };
    let Some(parts) = message["content"].as_array() else {
        return false;
    };
    let valid_image = |url: &str| {
        [
            "data:image/png;base64,",
            "data:image/jpeg;base64,",
            "data:image/webp;base64,",
        ]
        .iter()
        .any(|prefix| url.starts_with(prefix))
    };
    payload.as_object().is_some_and(|object| {
        object.keys().all(|field| {
            matches!(
                field.as_str(),
                "model" | "input" | "text" | "stream" | "store" | "max_output_tokens"
            )
        })
    }) && payload["model"] == model
        && payload["store"] == false
        && payload["stream"] == true
        && message["role"] == "user"
        && parts.iter().any(|part| part["type"] == "input_image")
        && parts.iter().all(|part| match part["type"].as_str() {
            Some("input_text") => part["text"].is_string(),
            Some("input_image") => part["image_url"].as_str().is_some_and(valid_image),
            _ => false,
        })
}

fn valid_gemini(payload: &Value) -> bool {
    let Some([message]) = payload["contents"].as_array().map(Vec::as_slice) else {
        return false;
    };
    let Some(parts) = message["parts"].as_array() else {
        return false;
    };
    payload.as_object().is_some_and(|object| {
        object
            .keys()
            .all(|field| matches!(field.as_str(), "contents" | "generationConfig"))
    }) && message["role"] == "user"
        && parts.iter().any(|part| part["inlineData"].is_object())
        && parts.iter().all(|part| {
            part["text"].is_string()
                || (matches!(
                    part["inlineData"]["mimeType"].as_str(),
                    Some("image/png" | "image/jpeg" | "image/webp")
                ) && part["inlineData"]["data"].is_string())
        })
}

#[derive(Default)]
struct Session {
    keys: HashMap<Provider, HeaderValue>,
    active: HashMap<String, (Provider, CancellationToken)>,
}

impl Session {
    fn set_key(&mut self, provider: Provider, key: &str) -> Result<(), &'static str> {
        let key = key.trim();
        if key.is_empty() {
            self.keys.remove(&provider);
        } else {
            self.keys.insert(provider, provider.credential(key)?);
        }
        for (owner, token) in self.active.values() {
            if *owner == provider {
                token.cancel();
            }
        }
        Ok(())
    }

    fn begin(
        &mut self,
        provider: Provider,
        id: &str,
    ) -> Result<(HeaderValue, CancellationToken), &'static str> {
        if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            return Err("invalid_request");
        }
        if self.active.len() >= MAX_ACTIVE || self.active.contains_key(id) {
            return Err("busy");
        }
        let key = self.keys.get(&provider).ok_or("missing_key")?.clone();
        let token = CancellationToken::new();
        self.active.insert(id.to_owned(), (provider, token.clone()));
        Ok((key, token))
    }

    fn cancel(&self, id: &str) {
        if let Some((_, token)) = self.active.get(id) {
            token.cancel();
        }
    }
}

#[derive(Default)]
pub struct TabAi(Mutex<Session>);

impl TabAi {
    fn session(&self) -> MutexGuard<'_, Session> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

fn check_window(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("invalid_request")
    }
}

#[tauri::command]
pub fn tab_ai_set_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
    key: String,
) -> Result<(), &'static str> {
    check_window(&window)?;
    state.session().set_key(provider, &key)
}

#[tauri::command]
pub fn tab_ai_has_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
) -> Result<bool, &'static str> {
    check_window(&window)?;
    Ok(state.session().keys.contains_key(&provider))
}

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

#[derive(Debug, Serialize)]
pub struct StreamResult {
    status: u16,
    chunks: usize,
}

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
    let (key, token) = state.session().begin(provider, &request_id)?;
    let result = tokio::select! {
        biased;
        () = token.cancelled() => Err("cancelled"),
        stream = async {
            let request = provider.request(&model, &payload, key)?;
            let client = CLIENT.as_ref().map_err(|&error| error)?;
            let response = client.execute(request).await.map_err(network_error)?;
            stream_response(response, &on_chunk).await
        } => stream,
    };
    state.session().active.remove(&request_id);
    result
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::ipc::InvokeResponseBody;

    const ID: &str = "9f2e2f3d-0293-4135-a7d0-e0c6c29274a7";
    const OTHER_ID: &str = "945737af-7b8b-47ef-a04b-50781d84316d";

    #[test]
    fn keys_and_cancellation_are_scoped_to_the_session_and_request() {
        let mut session = Session::default();
        assert_eq!(
            session.begin(Provider::OpenAi, ID).unwrap_err(),
            "missing_key"
        );
        session.set_key(Provider::OpenAi, "  first  ").unwrap();
        session.set_key(Provider::Gemini, "second").unwrap();
        assert_eq!(
            session.set_key(Provider::OpenAi, "bad\nheader"),
            Err("invalid_key")
        );
        let (key, token) = session.begin(Provider::OpenAi, ID).unwrap();
        assert_eq!(key, "Bearer first");
        assert_eq!(session.begin(Provider::Gemini, ID).unwrap_err(), "busy");
        let (other_key, other_token) = session.begin(Provider::Gemini, OTHER_ID).unwrap();
        assert_eq!(other_key, "second");
        session.cancel("unknown");
        assert!(!token.is_cancelled());
        session.cancel(ID);
        assert!(token.is_cancelled());
        assert!(!other_token.is_cancelled());
        session.set_key(Provider::Gemini, " ").unwrap();
        assert!(other_token.is_cancelled());
        assert!(!session.keys.contains_key(&Provider::Gemini));
        assert!(Session::default().keys.is_empty());
    }

    #[test]
    fn responses_use_a_fixed_endpoint_and_disallow_storage_tools_and_external_images() {
        let provider = Provider::OpenAi;
        let model = "gpt-6.1-terra";
        let key = provider.credential("session-only").unwrap();
        let mut payload = json!({
            "model": model, "stream": true, "store": false,
            "input": [{"role":"user","content":[
                {"type":"input_text","text":"Describe bars"},
                {"type":"input_image","image_url":"data:image/png;base64,Zm9v"}
            ]}]
        });
        let request = provider.request(model, &payload, key.clone()).unwrap();
        assert_eq!(
            request.url().as_str(),
            "https://api.openai.com/v1/responses"
        );
        assert!(request.headers()[AUTHORIZATION].is_sensitive());
        assert_eq!(request.headers()[AUTHORIZATION], "Bearer session-only");
        assert!(!format!("{request:?}").contains("session-only"));
        assert_eq!(
            request.body().unwrap().as_bytes().unwrap(),
            serde_json::to_vec(&payload).unwrap()
        );
        payload["store"] = json!(true);
        assert!(!valid_openai(&payload, model));
        payload["store"] = json!(false);
        payload["tools"] = json!([]);
        assert!(!valid_openai(&payload, model));
        payload.as_object_mut().unwrap().remove("tools");
        payload["input"][0]["content"][1]["image_url"] = json!("https://example.org/image.png");
        assert_eq!(
            provider.request(model, &payload, key).unwrap_err(),
            "invalid_request"
        );
    }

    #[test]
    fn gemini_only_uses_the_api_key_header_and_known_models() {
        let provider = Provider::Gemini;
        let key = provider.credential("session-only").unwrap();
        let payload = json!({
            "contents": [{"role":"user", "parts":[
                {"text": "Describe bars"},
                {"inlineData":{"mimeType":"image/png","data":"Zm9v"}}
            ]}]
        });
        assert_eq!(
            provider
                .request("other", &payload, key.clone())
                .unwrap_err(),
            "invalid_request"
        );
        let request = provider
            .request("gemini-4-hydrogen", &payload, key)
            .unwrap();
        assert_eq!(
            request.url().as_str(),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse"
        );
        assert!(request.headers()["x-goog-api-key"].is_sensitive());
        assert_eq!(request.headers()["x-goog-api-key"], "session-only");
        assert!(!request.headers().contains_key(AUTHORIZATION));
    }

    #[test]
    fn preserves_unicode_split_across_network_frames() {
        let mut pending = Vec::new();
        let mut output = String::new();
        let original = "data: ♭ A♯ 🌔\n\n";
        for byte in original.bytes() {
            pending.push(byte);
            let text = utf8_prefix(&pending).unwrap();
            output.push_str(text);
            pending.drain(..text.len());
        }
        assert_eq!(pending, [] as [u8; 0]);
        assert_eq!(output, original);
        assert_eq!(utf8_prefix(&[0xff]), Err("invalid_response"));
    }

    #[tokio::test]
    async fn stream_counts_successful_chunks_and_suppresses_error_bodies() {
        let response = |status, bytes: Vec<u8>| {
            Response::from(
                axum::http::Response::builder()
                    .status(status)
                    .body(bytes)
                    .unwrap(),
            )
        };
        let (tx, rx) = std::sync::mpsc::channel();
        let channel = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("expected JSON IPC message")
            };
            tx.send(serde_json::from_str::<String>(&json).unwrap())
                .unwrap();
            Ok(())
        });
        let text = "data: ♭\r\n\r\n";
        let ok = stream_response(response(200, text.as_bytes().to_vec()), &channel)
            .await
            .unwrap();
        assert_eq!((ok.status, ok.chunks), (200, 1));
        assert_eq!(rx.try_recv().unwrap(), text);
        let fail = stream_response(response(401, b"secret".to_vec()), &channel)
            .await
            .unwrap();
        assert_eq!((fail.status, fail.chunks), (401, 0));
        assert_eq!(
            stream_response(response(200, vec![0xe2]), &channel)
                .await
                .unwrap_err(),
            "invalid_response"
        );
        assert_eq!(
            stream_response(response(200, vec![0; MAX_RESPONSE_BYTES + 1]), &channel)
                .await
                .unwrap_err(),
            "response_too_large"
        );
        assert!(rx.try_recv().is_err());
    }
}
