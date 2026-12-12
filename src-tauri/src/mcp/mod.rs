mod tools;

use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::net::{Ipv4Addr, SocketAddrV4};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use axum::Router;
use axum::extract::{Request, State as HttpState};
use axum::http::{StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use rmcp::model::JsonObject;
use rmcp::transport::streamable_http_server::{
    StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{AppHandle, Emitter, EventTarget, Manager, State, WebviewWindow};
use tokio::net::TcpListener;
use tokio::sync::{Mutex as AsyncMutex, Semaphore, oneshot};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use crate::sync::{ct_eq, generate_hex_token};

const PORT: u16 = 27183;
const URL: &str = "http://127.0.0.1:27183/mcp";
const AUTHORITY: &str = "127.0.0.1:27183";
const CONFIG_FILE: &str = "mcp-settings.json";
const REQUEST_EVENT: &str = "desktop-mcp-request";
const MAIN_WEBVIEW: &str = "main";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const HTTP_REQUEST_TIMEOUT: Duration = Duration::from_secs(35);
const MAX_PENDING_REQUESTS: usize = 16;
const MAX_CONCURRENT_HTTP_REQUESTS: usize = 32;
static CONFIG_WRITE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
struct Config {
    enabled: bool,
    token: Option<String>,
}

impl Config {
    fn load(path: &Path) -> Result<Self, String> {
        match fs::read_to_string(path) {
            Ok(raw) => {
                let mut config: Self = serde_json::from_str(&raw)
                    .map_err(|err| format!("Invalid MCP settings: {err}"))?;
                config.token = config.token.filter(|token| {
                    token.len() == 64 && token.as_bytes().iter().all(u8::is_ascii_hexdigit)
                });
                if config.enabled && config.token.is_none() {
                    return Err("MCP settings are missing a valid connection token".into());
                }
                Ok(config)
            }
            Err(err) if err.kind() == ErrorKind::NotFound => Ok(Self::default()),
            Err(err) => Err(format!("Could not read MCP settings: {err}")),
        }
    }

    fn save(&self, path: &Path) -> Result<(), String> {
        let raw = serde_json::to_vec(self).map_err(|err| format!("Invalid MCP settings: {err}"))?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|err| format!("Could not prepare MCP settings folder: {err}"))?;
        }
        let seq = CONFIG_WRITE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let tmp = path.with_file_name(format!(".mcp-settings.{}.{seq}.tmp", std::process::id()));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&tmp)
            .map_err(|err| format!("Could not create MCP settings: {err}"))?;
        let written = file.write_all(&raw).and_then(|()| file.sync_all());
        drop(file);
        let saved = written.and_then(|()| fs::rename(&tmp, path));
        if let Err(err) = saved {
            let _ = fs::remove_file(&tmp);
            return Err(format!("Could not save MCP settings: {err}"));
        }
        Ok(())
    }
}

#[derive(Serialize)]
pub struct McpStatus {
    enabled: bool,
    running: bool,
    url: &'static str,
    token: Option<String>,
    error: Option<String>,
}

struct Runtime {
    config: Config,
    server: Option<HttpServer>,
    error: Option<String>,
}

impl Runtime {
    fn status(&self) -> McpStatus {
        McpStatus {
            enabled: self.config.enabled,
            running: self
                .server
                .as_ref()
                .is_some_and(|server| !server.task.is_finished()),
            url: URL,
            token: self.config.token.clone(),
            error: self.error.clone(),
        }
    }
}

pub struct DesktopMcp {
    path: PathBuf,
    runtime: Arc<AsyncMutex<Runtime>>,
    bridge: Arc<WebviewBridge>,
    shutdown: CancellationToken,
}

impl DesktopMcp {
    fn new(path: PathBuf) -> Self {
        let (config, error) = match Config::load(&path) {
            Ok(config) => (config, None),
            Err(error) => (Config::default(), Some(error)),
        };
        Self {
            path,
            runtime: Arc::new(AsyncMutex::new(Runtime {
                config,
                server: None,
                error,
            })),
            bridge: Arc::new(WebviewBridge::default()),
            shutdown: CancellationToken::new(),
        }
    }
}

pub fn setup(app: &tauri::App, config_dir: &Path) {
    let state = DesktopMcp::new(config_dir.join(CONFIG_FILE));
    let runtime = Arc::clone(&state.runtime);
    let bridge = Arc::clone(&state.bridge);
    let cancellation = state.shutdown.child_token();
    // Hold the runtime lock across the startup bind so `desktop_mcp_status` never observes a
    // transient `{ enabled: true, running: false }` state while the initial bind is in flight.
    let initial_guard = Arc::clone(&runtime).try_lock_owned().ok();
    let should_start = initial_guard
        .as_ref()
        .is_some_and(|guard| guard.config.enabled && guard.config.token.is_some());
    app.manage(state);
    if !should_start {
        return;
    }
    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let mut runtime = match initial_guard {
            Some(guard) => guard,
            None => runtime.lock_owned().await,
        };
        if cancellation.is_cancelled() || !runtime.config.enabled || runtime.server.is_some() {
            return;
        }
        if let Some(token) = runtime.config.token.clone() {
            match bind().await {
                Ok(listener) => {
                    runtime.server = Some(HttpServer::start(
                        listener,
                        handle,
                        bridge,
                        token,
                        cancellation,
                    ));
                }
                Err(error) => runtime.error = Some(error),
            }
        }
    });
}

pub fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<DesktopMcp>() {
        state.shutdown.cancel();
    }
}

pub fn window_destroyed(window: &tauri::Window) {
    if window.label() == MAIN_WEBVIEW
        && let Some(state) = window.try_state::<DesktopMcp>()
    {
        state.bridge.set_ready(false);
    }
}

pub fn page_load(webview: &tauri::Webview, payload: &PageLoadPayload<'_>) {
    if webview.label() == MAIN_WEBVIEW
        && matches!(payload.event(), PageLoadEvent::Started)
        && let Some(state) = webview.try_state::<DesktopMcp>()
    {
        state.bridge.set_ready(false);
    }
}

fn check_webview(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == MAIN_WEBVIEW {
        Ok(())
    } else {
        Err("MCP settings are available from the main window".into())
    }
}

#[tauri::command]
pub async fn desktop_mcp_status(
    window: WebviewWindow,
    state: State<'_, DesktopMcp>,
) -> Result<McpStatus, String> {
    check_webview(&window)?;
    Ok(state.runtime.lock().await.status())
}

#[tauri::command]
pub async fn desktop_mcp_set_enabled(
    window: WebviewWindow,
    state: State<'_, DesktopMcp>,
    enabled: bool,
) -> Result<McpStatus, String> {
    check_webview(&window)?;
    let mut runtime = state.runtime.lock().await;
    let mut config = runtime.config.clone();
    config.enabled = enabled;
    if enabled && !runtime.status().running {
        if let Some(stale) = runtime.server.take() {
            stale.stop().await;
        }
        let listener = match bind().await {
            Ok(listener) => listener,
            Err(error) => {
                runtime.error = Some(error);
                return Ok(runtime.status());
            }
        };
        let token = match config.token.clone() {
            Some(token) => token,
            None => generate_hex_token()?,
        };
        config.token = Some(token.clone());
        config.save(&state.path)?;
        runtime.server = Some(HttpServer::start(
            listener,
            window.app_handle().clone(),
            Arc::clone(&state.bridge),
            token,
            state.shutdown.child_token(),
        ));
        runtime.config = config;
        runtime.error = None;
    } else if !enabled {
        // Always stop the listener before persisting so a disk failure never leaves the server active.
        if let Some(server) = runtime.server.take() {
            server.stop().await;
        }
        runtime.config.enabled = false;
        runtime.error = None;
        if let Err(err) = config.save(&state.path) {
            runtime.error = Some(err);
        }
    } else {
        config.save(&state.path)?;
        runtime.config = config;
        runtime.error = None;
    }
    Ok(runtime.status())
}

#[tauri::command]
pub async fn desktop_mcp_rotate_token(
    window: WebviewWindow,
    state: State<'_, DesktopMcp>,
) -> Result<McpStatus, String> {
    check_webview(&window)?;
    let mut runtime = state.runtime.lock().await;
    let mut config = runtime.config.clone();
    let token = generate_hex_token()?;
    config.token = Some(token.clone());
    config.save(&state.path)?;
    if let Some(server) = &runtime.server {
        server.replace_token(token);
    }
    runtime.config = config;
    Ok(runtime.status())
}

async fn bind() -> Result<TcpListener, String> {
    TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, PORT))
        .await
        .map_err(|err| format!("Could not listen at {URL}: {err}"))
}

#[derive(Clone)]
struct Credentials {
    token: Arc<RwLock<String>>,
    cancellation: CancellationToken,
    token_cancellation: Arc<RwLock<CancellationToken>>,
    concurrency: Arc<Semaphore>,
}

fn with_no_store(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    response
}

fn has_valid_host(headers: &axum::http::HeaderMap) -> bool {
    let mut hosts = headers.get_all(header::HOST).iter();
    let Some(host) = hosts.next() else {
        return false;
    };
    hosts.next().is_none()
        && host
            .to_str()
            .is_ok_and(|value| value.eq_ignore_ascii_case(AUTHORITY))
}

async fn authorize(
    HttpState(credentials): HttpState<Credentials>,
    request: Request,
    next: Next,
) -> Response {
    // Reject browser origins and DNS-rebinding Host headers before touching credentials.
    if request.headers().contains_key(header::ORIGIN) || !has_valid_host(request.headers()) {
        return with_no_store(StatusCode::FORBIDDEN.into_response());
    }
    let mut auth_headers = request.headers().get_all(header::AUTHORIZATION).iter();
    let token = auth_headers
        .next()
        .filter(|_| auth_headers.next().is_none())
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
        .map(|(_, token)| token.as_bytes());
    let authorized = token.is_some_and(|provided| {
        let expected = credentials
            .token
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        ct_eq(provided, expected.as_bytes())
    });
    if !authorized || credentials.cancellation.is_cancelled() {
        return with_no_store(
            (
                StatusCode::UNAUTHORIZED,
                [(header::WWW_AUTHENTICATE, "Bearer")],
            )
                .into_response(),
        );
    }
    let Ok(_permit) = credentials.concurrency.clone().try_acquire_owned() else {
        return with_no_store(StatusCode::SERVICE_UNAVAILABLE.into_response());
    };
    let response = tokio::time::timeout(HTTP_REQUEST_TIMEOUT, next.run(request))
        .await
        .unwrap_or_else(|_| StatusCode::GATEWAY_TIMEOUT.into_response());
    with_no_store(response)
}

struct HttpServer {
    credentials: Credentials,
    task: JoinHandle<()>,
}

impl HttpServer {
    fn start<R: tauri::Runtime>(
        listener: TcpListener,
        app: AppHandle<R>,
        bridge: Arc<WebviewBridge>,
        token: String,
        cancellation: CancellationToken,
    ) -> Self {
        let token_cancellation = Arc::new(RwLock::new(cancellation.child_token()));
        let credentials = Credentials {
            token: Arc::new(RwLock::new(token)),
            cancellation: cancellation.clone(),
            token_cancellation: Arc::clone(&token_cancellation),
            concurrency: Arc::new(Semaphore::new(MAX_CONCURRENT_HTTP_REQUESTS)),
        };
        let handler = Arc::new(tools::Handler::new(app, bridge, token_cancellation));
        let service = StreamableHttpService::new(
            move || Ok(Arc::clone(&handler)),
            Arc::new(LocalSessionManager::default()),
            StreamableHttpServerConfig::default()
                .with_legacy_session_mode(false)
                .with_json_response(true)
                .with_allowed_hosts([AUTHORITY])
                .enforce_origin_validation()
                .with_max_request_body_bytes(1024 * 1024)
                .with_cancellation_token(cancellation.clone()),
        );
        let router = Router::new().route_service("/mcp", service).route_layer(
            middleware::from_fn_with_state(credentials.clone(), authorize),
        );
        let task = tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(cancellation.cancelled_owned())
                .await;
        });
        Self { credentials, task }
    }

    fn replace_token(&self, token: String) {
        *self
            .credentials
            .token
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = token;
        // Cancel any in-flight tool calls authorized under the revoked token generation.
        let mut generation = self
            .credentials
            .token_cancellation
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        generation.cancel();
        *generation = self.credentials.cancellation.child_token();
    }

    async fn stop(mut self) {
        self.credentials.cancellation.cancel();
        if tokio::time::timeout(Duration::from_secs(1), &mut self.task)
            .await
            .is_err()
        {
            self.task.abort();
            let _ = (&mut self.task).await;
        }
    }
}

impl Drop for HttpServer {
    fn drop(&mut self) {
        self.credentials.cancellation.cancel();
    }
}

#[derive(Default)]
struct BridgeState {
    ready: bool,
    pending: HashMap<String, oneshot::Sender<Value>>,
}

#[derive(Default)]
struct WebviewBridge {
    state: Mutex<BridgeState>,
    sequence: AtomicU64,
}

#[derive(Clone, Serialize)]
struct ToolRequest<'a> {
    id: &'a str,
    tool: &'a str,
    arguments: JsonObject,
}

struct PendingRequest<'a> {
    bridge: &'a WebviewBridge,
    id: String,
}

impl Drop for PendingRequest<'_> {
    fn drop(&mut self) {
        if let Ok(mut state) = self.bridge.state.lock() {
            state.pending.remove(&self.id);
        }
    }
}

impl WebviewBridge {
    fn set_ready(&self, ready: bool) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        state.ready = ready;
        if !ready {
            state.pending.clear();
        }
    }

    async fn call<R: tauri::Runtime>(
        &self,
        app: &AppHandle<R>,
        tool: &str,
        arguments: JsonObject,
        cancellation: &CancellationToken,
        request_ct: &CancellationToken,
    ) -> Result<Value, String> {
        let id = self.sequence.fetch_add(1, Ordering::Relaxed).to_string();
        let (reply, response) = oneshot::channel();
        {
            let mut state = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if !state.ready || app.get_webview_window(MAIN_WEBVIEW).is_none() {
                return Err("Open the Guitarist Tools desktop window, then try again".into());
            }
            if state.pending.len() >= MAX_PENDING_REQUESTS {
                return Err(
                    "Guitarist Tools is handling too many MCP requests. Try again shortly".into(),
                );
            }
            state.pending.insert(id.clone(), reply);
        }
        let pending = PendingRequest { bridge: self, id };
        app.emit_to(
            EventTarget::webview_window(MAIN_WEBVIEW),
            REQUEST_EVENT,
            ToolRequest {
                id: &pending.id,
                tool,
                arguments,
            },
        )
        .map_err(|err| format!("Could not contact Guitarist Tools: {err}"))?;
        tokio::select! {
            () = cancellation.cancelled() => Err("The MCP server stopped or the token was revoked".into()),
            () = request_ct.cancelled() => Err("The MCP request was cancelled".into()),
            result = tokio::time::timeout(REQUEST_TIMEOUT, response) => match result {
                Ok(Ok(result)) => Ok(result),
                Ok(Err(_)) => Err("Guitarist Tools closed or reloaded during the request".into()),
                Err(_) => Err("Guitarist Tools took too long to respond".into()),
            }
        }
    }
}

#[tauri::command]
pub fn desktop_mcp_set_ready(
    window: WebviewWindow,
    state: State<'_, DesktopMcp>,
    ready: bool,
) -> Result<(), String> {
    check_webview(&window)?;
    state.bridge.set_ready(ready);
    Ok(())
}

#[tauri::command]
pub fn desktop_mcp_complete_request(
    window: WebviewWindow,
    state: State<'_, DesktopMcp>,
    id: String,
    result: Value,
) -> Result<(), String> {
    check_webview(&window)?;
    let sender = state
        .bridge
        .state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .pending
        .remove(&id);
    if let Some(sender) = sender {
        let _ = sender.send(result);
    }
    Ok(())
}

#[cfg(test)]
mod tests;
