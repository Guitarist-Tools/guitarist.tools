//! Lifecycle & streaming orchestration for the local Magenta `RealTime` 3 Jam Engine.

use std::io::Read;
use std::net::TcpStream;
use std::path::Path;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crossbeam_channel::{Sender, TrySendError, bounded};
use serde::Deserialize;
use serde_json::json;
use tauri::{AppHandle, Emitter};

use crate::models_manager::{JAM_MODEL_IDS, find_model_spec, inspect_model_status};
use crate::storage::DesktopStorage;

use super::audio_bridge::{
    JamAudioBridge, JamAudioParams, JamSessionChannels, create_jam_frame_channels,
};
use super::protocol::{
    FrameRead, MSG_AUDIO_IN, MSG_AUDIO_OUT, MSG_CONFIG, MSG_ERROR, MSG_METRICS, MSG_READY,
    MSG_RESET, MSG_SHUTDOWN, MSG_STATUS, decode_f32_pcm_into, encode_f32_pcm, read_frame,
    read_frame_or_timeout, write_frame, write_json_frame,
};
use super::setup::{
    extract_jam_log_error, find_ready_jam_python, pick_ephemeral_port, provision_jam_venv,
    resolve_jam_engine_dir, spawn_jam_server,
};
use super::{
    JamEngineStatus, JamMetricsEvent, JamParamPatch, JamStartConfig, detect_chip_name,
    is_apple_silicon_macos, is_realtime_recommended_chip, is_realtime_recommended_q4_chip,
    platform_support_note, recommended_jam_model_id, resolve_jam_model,
};

const WORKER_CONNECT_TIMEOUT_SECS: u64 = 15;
const WORKER_READY_TIMEOUT_SECS: u64 = 120;
const HANDSHAKE_POLL_INTERVAL_MS: u64 = 250;

enum ControlCommand {
    Config(serde_json::Value),
    Reset,
    StopSession,
    ShutdownWorker,
}

struct WarmWorker {
    child: Child,
    port: u16,
    model_id: String,
}

struct ActiveSession {
    id: u64,
    stop_flag: Arc<AtomicBool>,
    control_tx: Sender<ControlCommand>,
    audio_params: Arc<JamAudioParams>,
    audio_bridge: JamAudioBridge,
    io_join: Option<thread::JoinHandle<()>>,
}

#[derive(Default)]
struct ManagerState {
    worker: Option<WarmWorker>,
    session: Option<ActiveSession>,
    next_session_id: u64,
    is_setting_up: bool,
    warming_up: bool,
    last_error: Option<String>,
    active_role: Option<String>,
    active_prompt: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerMetricsPayload {
    step_ms: f32,
    rtf: f32,
    frames_generated: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerStatusPayload {
    stage: String,
    message: String,
}

/// Manages the isolated Magenta MRT3 Python worker and duplex native audio session.
pub struct JamEngineManager {
    state: Arc<Mutex<ManagerState>>,
    lifecycle_lock: Mutex<()>,
    startup_cancel: Arc<AtomicBool>,
    chip_name: Option<String>,
}

impl JamEngineManager {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(ManagerState::default())),
            lifecycle_lock: Mutex::new(()),
            startup_cancel: Arc::new(AtomicBool::new(false)),
            chip_name: detect_chip_name(),
        }
    }

    pub fn status(&self, storage: &DesktopStorage) -> JamEngineStatus {
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        prune_exited_worker(&mut guard);

        let models_dir = storage.models_cache_dir();
        let mut installed_models = Vec::new();
        let mut model_bytes: u64 = 0;
        for &model_id in JAM_MODEL_IDS {
            if let Some(spec) = find_model_spec(model_id) {
                let st = inspect_model_status(&models_dir, spec);
                if st.installed {
                    installed_models.push(model_id.to_string());
                }
                model_bytes = model_bytes.max(st.installed_bytes);
            }
        }
        let model_installed = !installed_models.is_empty();
        let active_model_id = guard.worker.as_ref().map(|w| w.model_id.clone());
        let python_ready = is_apple_silicon_macos() && find_ready_jam_python(storage).is_some();

        JamEngineStatus {
            supported: is_apple_silicon_macos(),
            platform_note: platform_support_note(),
            chip_name: self.chip_name.clone(),
            realtime_recommended: is_realtime_recommended_chip(self.chip_name.as_deref()),
            realtime_recommended_q4: is_realtime_recommended_q4_chip(self.chip_name.as_deref()),
            recommended_model_id: recommended_jam_model_id(self.chip_name.as_deref()).to_string(),
            installed_models,
            active_model_id,
            python_ready,
            model_installed,
            model_bytes,
            running: guard.session.is_some(),
            warming_up: guard.warming_up,
            worker_warm: guard.worker.is_some(),
            is_setting_up: guard.is_setting_up,
            error: guard.last_error.clone(),
            active_role: guard.active_role.clone(),
            active_prompt: guard.active_prompt.clone(),
        }
    }

    pub fn setup_engine(
        &self,
        app: &AppHandle,
        storage: &DesktopStorage,
    ) -> Result<JamEngineStatus, String> {
        let _lifecycle = self
            .lifecycle_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let engine_dir = resolve_jam_engine_dir(app)
            .ok_or_else(|| "Bundled AI Jam engine files were not found.".to_string())?;
        {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if guard.is_setting_up {
                return Err("AI Jam runtime setup is already in progress.".to_string());
            }
            guard.is_setting_up = true;
            guard.last_error = None;
        }

        self.stop_locked(true);
        let result = provision_jam_venv(app, storage, &engine_dir);

        {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.is_setting_up = false;
            if let Err(err) = &result {
                guard.last_error = Some(err.clone());
            }
        }
        result?;
        Ok(self.status(storage))
    }

    pub fn start_session(
        &self,
        app: &AppHandle,
        storage: &DesktopStorage,
        config: JamStartConfig,
    ) -> Result<JamEngineStatus, String> {
        let _lifecycle = self
            .lifecycle_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);

        if !is_apple_silicon_macos() {
            return Err(platform_support_note().unwrap_or_default());
        }
        {
            let guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if guard.is_setting_up {
                return Err("AI Jam runtime setup is currently in progress.".to_string());
            }
        }
        let (resolved_model_id, mlxfn_name) =
            resolve_jam_model(config.model_id.as_deref(), self.chip_name.as_deref())?;
        let models_dir = storage.models_cache_dir();
        let model_ready = find_model_spec(resolved_model_id)
            .is_some_and(|spec| inspect_model_status(&models_dir, spec).installed);
        if !model_ready {
            return Err(format!(
                "Selected Magenta RealTime 3 model ({resolved_model_id}) is not downloaded yet. Download it in AI Jam or Settings."
            ));
        }

        self.stop_locked(false);
        self.startup_cancel.store(false, Ordering::Release);
        let port = self.ensure_worker_started(app, storage, resolved_model_id, mlxfn_name)?;
        let log_path = storage.jam_dir().join("jam-engine.log");

        {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.warming_up = true;
            guard.last_error = None;
        }

        let mut stream = match connect_with_retry(port, &log_path, &self.startup_cancel) {
            Ok(s) => s,
            Err(err) => return Err(self.fail_startup(err, true)),
        };
        if let Err(err) =
            handshake_and_configure(app, &mut stream, &config, &log_path, &self.startup_cancel)
        {
            return Err(self.fail_startup(err, true));
        }
        if self.startup_cancel.load(Ordering::Acquire) {
            return Err(self.fail_startup("AI Jam startup canceled.".to_string(), false));
        }

        let audio_params = Arc::new(JamAudioParams::new(
            config.input_gain_db,
            config.dry_monitor_level,
            config.accompaniment_level,
        ));
        let (bridge_channels, session_channels) = create_jam_frame_channels();
        let (control_tx, control_rx) = bounded::<ControlCommand>(32);

        let audio_bridge = match JamAudioBridge::start(
            config.input_device.clone(),
            config.output_device.clone(),
            config.channel_mode.clone(),
            Arc::clone(&audio_params),
            bridge_channels,
        ) {
            Ok(bridge) => bridge,
            Err(err) => return Err(self.fail_startup(err, false)),
        };

        let stop_flag = Arc::new(AtomicBool::new(false));
        let session_id = {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.next_session_id = guard.next_session_id.saturating_add(1);
            let id = guard.next_session_id;
            guard.warming_up = false;
            guard.active_role = config.role;
            guard.active_prompt = Some(config.prompt);
            guard.session = Some(ActiveSession {
                id,
                stop_flag: Arc::clone(&stop_flag),
                control_tx,
                audio_params: Arc::clone(&audio_params),
                audio_bridge,
                io_join: None,
            });
            id
        };

        let io_join = spawn_session_io_loop(
            app.clone(),
            Arc::clone(&self.state),
            session_id,
            stream,
            stop_flag,
            audio_params,
            session_channels,
            control_rx,
        );
        {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some(session) = guard.session.as_mut()
                && session.id == session_id
            {
                session.io_join = Some(io_join);
            }
        }
        Ok(self.status(storage))
    }

    pub fn update_params(&self, patch: JamParamPatch) {
        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let Some((audio_params, control_tx)) = guard
            .session
            .as_ref()
            .map(|s| (Arc::clone(&s.audio_params), s.control_tx.clone()))
        else {
            return;
        };
        if let Some(db) = patch.input_gain_db {
            audio_params.set_input_gain_db(db);
        }
        if let Some(level) = patch.dry_monitor_level {
            audio_params.set_dry_monitor(level);
        }
        if let Some(level) = patch.accompaniment_level {
            audio_params.set_accompaniment_level(level);
        }

        let mut body = serde_json::Map::new();
        if let Some(prompt) = patch.prompt {
            body.insert("prompt".to_string(), json!(prompt));
            guard.active_prompt = Some(prompt);
        }
        if let Some(role) = patch.role {
            body.insert("role".to_string(), json!(role));
            guard.active_role = Some(role);
        }
        if let Some(v) = patch.temperature {
            body.insert("temperature".to_string(), json!(v));
        }
        if let Some(v) = patch.top_k {
            body.insert("topK".to_string(), json!(v));
        }
        if let Some(v) = patch.cfg_musiccoca {
            body.insert("cfgMusiccoca".to_string(), json!(v));
        }
        if let Some(v) = patch.cfg_audio {
            body.insert("cfgAudio".to_string(), json!(v));
        }
        if let Some(v) = patch.cfg_role {
            body.insert("cfgRole".to_string(), json!(v));
        }
        if !body.is_empty() {
            let _ = control_tx.try_send(ControlCommand::Config(serde_json::Value::Object(body)));
        }
    }

    pub fn reset_context(&self) {
        let guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(session) = guard.session.as_ref() {
            let _ = session.control_tx.try_send(ControlCommand::Reset);
        }
    }

    pub fn stop(&self, unload_model: bool) {
        self.startup_cancel.store(true, Ordering::Release);
        if unload_model {
            // Immediately terminate any warm/starting worker without waiting on `lifecycle_lock`
            // so app exit or explicit unload never blocks on a 120s MLX warmup handshake.
            let worker_to_kill = {
                let mut guard = self
                    .state
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                guard.warming_up = false;
                guard.worker.take()
            };
            if let Some(mut worker) = worker_to_kill {
                let _ = worker.child.kill();
                let _ = worker.child.wait();
            }
        }
        let _lifecycle = self
            .lifecycle_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.stop_locked(unload_model);
    }

    fn stop_locked(&self, unload_model: bool) {
        let (active_session, worker_to_kill) = {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.warming_up = false;
            let session = guard.session.take();
            let worker = if unload_model {
                guard.worker.take()
            } else {
                None
            };
            (session, worker)
        };

        if let Some(mut session) = active_session {
            session.stop_flag.store(true, Ordering::Relaxed);
            let cmd = if unload_model {
                ControlCommand::ShutdownWorker
            } else {
                ControlCommand::StopSession
            };
            let _ = session.control_tx.try_send(cmd);
            session.audio_bridge.stop();
            if let Some(handle) = session.io_join.take() {
                let _ = handle.join();
            }
        }

        if let Some(mut worker) = worker_to_kill {
            let _ = worker.child.kill();
            let _ = worker.child.wait();
        }
    }

    fn fail_startup(&self, err: String, kill_worker: bool) -> String {
        let worker_to_kill = {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.warming_up = false;
            guard.last_error = Some(err.clone());
            if kill_worker {
                guard.worker.take()
            } else {
                None
            }
        };
        if let Some(mut worker) = worker_to_kill {
            let _ = worker.child.kill();
            let _ = worker.child.wait();
        }
        err
    }

    fn ensure_worker_started(
        &self,
        app: &AppHandle,
        storage: &DesktopStorage,
        model_id: &str,
        mlxfn_name: &str,
    ) -> Result<u16, String> {
        let stale_worker = {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            prune_exited_worker(&mut guard);
            if let Some(worker) = guard.worker.as_ref() {
                if worker.model_id == model_id {
                    return Ok(worker.port);
                }
                guard.worker.take()
            } else {
                None
            }
        };
        if let Some(mut worker) = stale_worker {
            let _ = worker.child.kill();
            let _ = worker.child.wait();
        }

        let engine_dir = resolve_jam_engine_dir(app)
            .ok_or_else(|| "Bundled AI Jam engine files were not found.".to_string())?;
        let python_path = find_ready_jam_python(storage).ok_or_else(|| {
            "AI Jam Python runtime is not installed yet. Click 'Set Up AI Jam' to install magenta-rt[mlx]."
                .to_string()
        })?;
        let port = pick_ephemeral_port()?;
        let log_path = storage.jam_dir().join("jam-engine.log");
        let child = spawn_jam_server(
            &python_path,
            &engine_dir,
            &storage.models_cache_dir(),
            &log_path,
            port,
            mlxfn_name,
        )?;

        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.worker = Some(WarmWorker {
            child,
            port,
            model_id: model_id.to_string(),
        });
        Ok(port)
    }
}

impl Drop for JamEngineManager {
    fn drop(&mut self) {
        self.stop(true);
    }
}

fn prune_exited_worker(state: &mut ManagerState) {
    let exited = state
        .worker
        .as_mut()
        .and_then(|w| w.child.try_wait().ok().flatten())
        .is_some();
    if exited {
        state.worker = None;
    }
}

fn connect_with_retry(
    port: u16,
    log_path: &Path,
    cancel: &AtomicBool,
) -> Result<TcpStream, String> {
    let deadline = Instant::now() + Duration::from_secs(WORKER_CONNECT_TIMEOUT_SECS);
    while Instant::now() < deadline {
        if cancel.load(Ordering::Acquire) {
            return Err("AI Jam startup canceled.".to_string());
        }
        if let Ok(stream) = TcpStream::connect(("127.0.0.1", port)) {
            let _ = stream.set_nodelay(true);
            return Ok(stream);
        }
        thread::sleep(Duration::from_millis(120));
    }
    let detail = extract_jam_log_error(log_path).map_or_default(|l| format!(" — {l}"));
    Err(format!(
        "Timed out connecting to Magenta MRT3 worker on localhost:{port}{detail}"
    ))
}

fn expect_status_ack<R: Read>(reader: &mut R, context: &str) -> Result<(), String> {
    let Some((msg_type, payload)) = read_frame(reader)? else {
        return Err(format!(
            "Magenta MRT3 worker disconnected unexpectedly while {context}"
        ));
    };
    match msg_type {
        MSG_STATUS => Ok(()),
        MSG_ERROR => {
            let text = String::from_utf8_lossy(&payload);
            Err(format!("Magenta MRT3 error while {context}: {text}"))
        }
        other => Err(format!(
            "Unexpected Magenta MRT3 reply ({other:#x}) while {context}"
        )),
    }
}

fn handshake_and_configure(
    app: &AppHandle,
    stream: &mut TcpStream,
    config: &JamStartConfig,
    log_path: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(HANDSHAKE_POLL_INTERVAL_MS)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    let deadline = Instant::now() + Duration::from_secs(WORKER_READY_TIMEOUT_SECS);

    loop {
        if cancel.load(Ordering::Acquire) {
            return Err("AI Jam startup canceled.".to_string());
        }
        if Instant::now() >= deadline {
            let detail = extract_jam_log_error(log_path).map_or_default(|l| format!(" — {l}"));
            return Err(format!(
                "Timed out waiting for Magenta MRT3 worker warmup{detail}"
            ));
        }
        let (msg_type, payload) = match read_frame_or_timeout(stream)? {
            FrameRead::Frame(msg_type, payload) => (msg_type, payload),
            FrameRead::Timeout => continue,
            FrameRead::Eof => {
                let detail = extract_jam_log_error(log_path).map_or_default(|l| format!(" — {l}"));
                return Err(format!("Magenta MRT3 worker closed before ready{detail}"));
            }
        };
        match msg_type {
            MSG_STATUS => {
                if let Ok(status) = serde_json::from_slice::<WorkerStatusPayload>(&payload) {
                    emit_stage_event(app, &status.stage, Some(status.message));
                }
            }
            MSG_READY => break,
            MSG_ERROR => {
                let text = String::from_utf8_lossy(&payload);
                return Err(format!("Magenta MRT3 startup failed: {text}"));
            }
            _ => {}
        }
    }

    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let initial_cfg = json!({
        "prompt": config.prompt,
        "role": config.role,
        "temperature": config.temperature,
        "topK": config.top_k,
        "cfgMusiccoca": config.cfg_musiccoca,
        "cfgAudio": config.cfg_audio,
        "cfgRole": config.cfg_role,
        "resetState": true,
    });
    write_json_frame(stream, MSG_CONFIG, &initial_cfg)?;
    expect_status_ack(stream, "applying initial jam configuration")
}

#[expect(
    clippy::too_many_arguments,
    reason = "Dedicated streaming thread owns TCP socket, channels, and shared cleanup handles"
)]
fn spawn_session_io_loop(
    app: AppHandle,
    state: Arc<Mutex<ManagerState>>,
    session_id: u64,
    mut stream: TcpStream,
    stop_flag: Arc<AtomicBool>,
    audio_params: Arc<JamAudioParams>,
    channels: JamSessionChannels,
    control_rx: crossbeam_channel::Receiver<ControlCommand>,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

        let exit_err = run_session_io_frames(
            &app,
            &mut stream,
            &stop_flag,
            &audio_params,
            &channels,
            &control_rx,
        );

        if let Err(err_msg) = exit_err
            && !stop_flag.load(Ordering::Relaxed)
        {
            teardown_failed_session(&app, &state, session_id, &audio_params, err_msg);
        }
    })
}

fn run_session_io_frames(
    app: &AppHandle,
    stream: &mut TcpStream,
    stop_flag: &AtomicBool,
    audio_params: &JamAudioParams,
    channels: &JamSessionChannels,
    control_rx: &crossbeam_channel::Receiver<ControlCommand>,
) -> Result<(), String> {
    while !stop_flag.load(Ordering::Relaxed) {
        let mut merged_config: Option<serde_json::Map<String, serde_json::Value>> = None;
        let mut pending_reset = false;
        while let Ok(cmd) = control_rx.try_recv() {
            match cmd {
                ControlCommand::Config(serde_json::Value::Object(map)) => {
                    merged_config
                        .get_or_insert_with(serde_json::Map::new)
                        .extend(map);
                }
                ControlCommand::Config(_) => {}
                ControlCommand::Reset => {
                    pending_reset = true;
                }
                ControlCommand::StopSession => return Ok(()),
                ControlCommand::ShutdownWorker => {
                    let _ = write_frame(stream, MSG_SHUTDOWN, &[]);
                    return Ok(());
                }
            }
        }
        if let Some(cfg_map) = merged_config {
            write_json_frame(stream, MSG_CONFIG, &serde_json::Value::Object(cfg_map))?;
            expect_status_ack(stream, "updating jam parameters")?;
        }
        if pending_reset {
            write_frame(stream, MSG_RESET, &[])?;
            expect_status_ack(stream, "resetting musical context")?;
        }

        let Ok(mut in_frame) = channels.in_frame_rx.recv_timeout(Duration::from_millis(50)) else {
            continue;
        };
        // Freshness gate: return stale buffered input frames to the pool so MRT3 stays locked to live play.
        while let Ok(newer) = channels.in_frame_rx.try_recv() {
            in_frame.clear();
            let _ = channels.in_recycle_tx.try_send(in_frame);
            in_frame = newer;
        }
        let pcm_bytes = encode_f32_pcm(&in_frame);
        in_frame.clear();
        let _ = channels.in_recycle_tx.try_send(in_frame);
        write_frame(stream, MSG_AUDIO_IN, &pcm_bytes)?;
        consume_audio_reply(app, stream, audio_params, channels)?;
    }
    Ok(())
}

fn teardown_failed_session(
    app: &AppHandle,
    state: &Mutex<ManagerState>,
    session_id: u64,
    audio_params: &JamAudioParams,
    err_msg: String,
) {
    let mut orphaned_session = {
        let mut guard = state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.last_error = Some(err_msg.clone());
        let matches = guard.session.as_ref().is_some_and(|s| s.id == session_id);
        if matches { guard.session.take() } else { None }
    };

    if let Some(ref mut session) = orphaned_session {
        // Detach self JoinHandle to avoid self-join deadlock; stop audio bridge cleanly.
        let _ = session.io_join.take();
        session.audio_bridge.stop();
    }

    let _ = app.emit(
        "jam:metrics",
        JamMetricsEvent {
            input_rms_db: audio_params.input_rms_db(),
            output_rms_db: audio_params.output_rms_db(),
            step_ms: 0.0,
            rtf: 0.0,
            frames_generated: 0,
            buffered_frames: audio_params.buffered_frames(),
            underruns: audio_params.underruns(),
            stage: "error".to_string(),
            message: Some(err_msg),
        },
    );
}

fn consume_audio_reply(
    app: &AppHandle,
    stream: &mut TcpStream,
    audio_params: &JamAudioParams,
    channels: &JamSessionChannels,
) -> Result<(), String> {
    loop {
        let Some((msg_type, payload)) = read_frame(stream)? else {
            return Err("Magenta MRT3 worker disconnected mid-session.".to_string());
        };
        match msg_type {
            MSG_METRICS => {
                if let Ok(m) = serde_json::from_slice::<WorkerMetricsPayload>(&payload) {
                    let _ = app.emit(
                        "jam:metrics",
                        JamMetricsEvent {
                            input_rms_db: audio_params.input_rms_db(),
                            output_rms_db: audio_params.output_rms_db(),
                            step_ms: m.step_ms,
                            rtf: m.rtf,
                            frames_generated: m.frames_generated,
                            buffered_frames: audio_params.buffered_frames(),
                            underruns: audio_params.underruns(),
                            stage: "live".to_string(),
                            message: None,
                        },
                    );
                }
            }
            MSG_STATUS => {
                if let Ok(s) = serde_json::from_slice::<WorkerStatusPayload>(&payload) {
                    emit_stage_event(app, &s.stage, Some(s.message));
                }
            }
            MSG_AUDIO_OUT => {
                let mut out_frame = channels
                    .out_recycle_rx
                    .try_recv()
                    .unwrap_or_else(|_| Vec::with_capacity(super::MRT3_FRAME_FLOATS));
                decode_f32_pcm_into(&payload, &mut out_frame);
                if let Err(
                    TrySendError::Full(mut returned) | TrySendError::Disconnected(mut returned),
                ) = channels.out_frame_tx.try_send(out_frame)
                {
                    returned.clear();
                    let _ = channels.out_recycle_tx.try_send(returned);
                }
                return Ok(());
            }
            MSG_ERROR => {
                let msg = String::from_utf8_lossy(&payload).into_owned();
                return Err(format!("Magenta MRT3 inference error: {msg}"));
            }
            _ => {}
        }
    }
}

fn emit_stage_event(app: &AppHandle, stage: &str, message: Option<String>) {
    let _ = app.emit(
        "jam:metrics",
        JamMetricsEvent {
            input_rms_db: -96.0,
            output_rms_db: -96.0,
            step_ms: 0.0,
            rtf: 0.0,
            frames_generated: 0,
            buffered_frames: 0,
            underruns: 0,
            stage: stage.to_string(),
            message,
        },
    );
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;

    #[test]
    fn expect_status_ack_handles_status_error_and_eof() {
        let mut ok_wire = Vec::new();
        write_json_frame(&mut ok_wire, MSG_STATUS, &json!({"stage": "live"})).expect("write ok");
        assert!(expect_status_ack(&mut Cursor::new(ok_wire), "testing").is_ok());

        let mut err_wire = Vec::new();
        write_json_frame(&mut err_wire, MSG_ERROR, &json!({"message": "bad role"}))
            .expect("write err");
        let err = expect_status_ack(&mut Cursor::new(err_wire), "updating").unwrap_err();
        assert!(err.contains("bad role"));

        let eof_err = expect_status_ack(&mut Cursor::new(Vec::new()), "resetting").unwrap_err();
        assert!(eof_err.contains("disconnected unexpectedly"));
    }

    #[test]
    fn fail_startup_clears_warming_up_and_records_error() {
        let mgr = JamEngineManager::new();
        {
            let mut guard = mgr.state.lock().expect("lock");
            guard.warming_up = true;
        }
        let returned = mgr.fail_startup("handshake timed out".to_string(), true);
        assert_eq!(returned, "handshake timed out");
        let guard = mgr.state.lock().expect("lock");
        assert!(!guard.warming_up);
        assert_eq!(guard.last_error.as_deref(), Some("handshake timed out"));
    }

    #[test]
    fn connect_with_retry_aborts_promptly_when_canceled() {
        let cancel = AtomicBool::new(true);
        let started = Instant::now();
        let err = connect_with_retry(1, Path::new("/nonexistent/jam.log"), &cancel).unwrap_err();
        assert!(err.contains("canceled"));
        assert!(started.elapsed() < Duration::from_secs(1));
    }
}
