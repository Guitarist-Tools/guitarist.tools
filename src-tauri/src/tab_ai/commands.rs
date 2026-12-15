//! Tauri IPC command boundary for desktop AI tab transcription.

use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{State, WebviewWindow};

use super::TabAi;
use super::http::{CLIENT, StreamResult, build_provider_request, network_error, stream_response};
use super::keystore::KeyStatus;
use super::session::{Provider, ZeroizingString};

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
    key: String,
    remember: Option<bool>,
) -> Result<KeyStatus, &'static str> {
    let key = ZeroizingString::new(key);
    check_window(&window)?;
    state
        .set_key(provider, key.as_str(), remember.unwrap_or(false))
        .await
}

/// Reports whether an API key is currently held (or remembered in the OS keystore) for `provider`.
#[tauri::command]
pub async fn tab_ai_has_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
) -> Result<bool, &'static str> {
    check_window(&window)?;
    Ok(state.has_key(provider).await)
}

/// Returns non-secret key presence and OS keystore availability status for `provider`.
#[tauri::command]
pub async fn tab_ai_key_status(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
) -> Result<KeyStatus, &'static str> {
    check_window(&window)?;
    Ok(state.status(provider).await)
}

/// Clears a provider API key from memory and deletes any OS keystore entry for `provider`.
#[tauri::command]
pub async fn tab_ai_forget_key(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    provider: Provider,
) -> Result<KeyStatus, &'static str> {
    check_window(&window)?;
    state.forget_key(provider).await
}

/// Cancels an active or not-yet-started stream identified by `request_id`.
#[tauri::command]
pub fn tab_ai_cancel(
    window: WebviewWindow,
    state: State<'_, TabAi>,
    request_id: String,
) -> Result<(), &'static str> {
    check_window(&window)?;
    state.cancel(&request_id);
    Ok(())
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
    state.ensure_hydrated(provider).await;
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
