//! Native Android `AAudio` `LowLatency` + USB audio interface + real-time YIN pitch detection
//! + NAM live rig bridge for the GPUI Android application (`mobile/android-gpui`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use guitarist_core::pitch::{DetectedPitch, detect_pitch_yin};
use serde::Serialize;

/// JSON telemetry snapshot returned to the Android GPUI canvas at ~60 Hz.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidAudioState {
    pub running: bool,
    pub driver_backend: String,
    pub input_device_name: String,
    pub sample_rate: u32,
    pub buffer_frames: u32,
    pub round_trip_ms: f64,
    pub rms: f32,
    pub peak: f32,
    pub pitch: Option<DetectedPitch>,
    pub available_inputs: Vec<String>,
    pub last_error: Option<String>,
}

struct EngineRuntime {
    state: Arc<Mutex<AndroidAudioState>>,
    stop_flag: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

impl EngineRuntime {
    fn new() -> Self {
        let catalog = rig_core::device_catalog::enumerate_audio_devices();
        let initial = AndroidAudioState {
            running: false,
            driver_backend: catalog.driver_backend,
            input_device_name: catalog
                .recommended_input
                .unwrap_or_else(|| "AAudio USB / Mic Input".to_string()),
            sample_rate: 48_000,
            buffer_frames: 128,
            round_trip_ms: (128.0 / 48_000.0) * 2_000.0,
            available_inputs: catalog.inputs.into_iter().map(|d| d.display_name).collect(),
            ..AndroidAudioState::default()
        };
        Self {
            state: Arc::new(Mutex::new(initial)),
            stop_flag: Arc::new(AtomicBool::new(false)),
            running: Arc::new(AtomicBool::new(false)),
        }
    }
}

fn runtime() -> &'static EngineRuntime {
    static RT: OnceLock<EngineRuntime> = OnceLock::new();
    RT.get_or_init(EngineRuntime::new)
}

/// Returns the latest audio snapshot serialized as JSON.
pub fn snapshot_json() -> String {
    let snap = runtime()
        .state
        .try_lock()
        .map_or_else(|_| AndroidAudioState::default(), |g| g.clone());
    serde_json::to_string(&snap).unwrap_or_else(|_| "{}".to_string())
}

/// Starts low-latency `AAudio` input monitoring with real-time YIN pitch detection.
pub fn start_monitoring(buffer_frames: u32, min_pitch_hz: f64) -> bool {
    let rt = runtime();
    if rt.running.swap(true, Ordering::SeqCst) {
        return true;
    }
    rt.stop_flag.store(false, Ordering::SeqCst);
    let state = Arc::clone(&rt.state);
    let stop = Arc::clone(&rt.stop_flag);
    let running = Arc::clone(&rt.running);
    let frames = buffer_frames.clamp(32, 1024);

    std::thread::spawn(move || {
        run_capture_loop(&state, &stop, &running, frames, min_pitch_hz);
    });
    true
}

/// Stops low-latency `AAudio` monitoring.
pub fn stop_monitoring() {
    let rt = runtime();
    rt.stop_flag.store(true, Ordering::SeqCst);
    rt.running.store(false, Ordering::SeqCst);
    if let Ok(mut g) = rt.state.lock() {
        g.running = false;
        g.rms = 0.0;
        g.peak = 0.0;
        g.pitch = None;
    }
}

fn run_capture_loop(
    state: &Arc<Mutex<AndroidAudioState>>,
    stop: &Arc<AtomicBool>,
    running: &Arc<AtomicBool>,
    buffer_frames: u32,
    min_pitch_hz: f64,
) {
    let host = cpal::default_host();
    let Some(device) = host.default_input_device() else {
        record_error(state, running, "No audio input device available.");
        return;
    };
    let Ok(default_cfg) = device.default_input_config() else {
        record_error(state, running, "Failed to query input audio configuration.");
        return;
    };
    let sample_rate = default_cfg.sample_rate();
    let channels = usize::from(default_cfg.channels()).max(1);
    let mut cfg: cpal::StreamConfig = default_cfg.into();
    cfg.buffer_size = cpal::BufferSize::Fixed(buffer_frames);

    if let Ok(mut g) = state.lock() {
        g.running = true;
        g.sample_rate = sample_rate;
        g.buffer_frames = buffer_frames;
        g.round_trip_ms = (f64::from(buffer_frames) / f64::from(sample_rate.max(1))) * 2_000.0;
        g.last_error = None;
    }

    let (tx, rx) = crossbeam_channel::bounded::<Vec<f32>>(16);
    let stream_res = device.build_input_stream(
        cfg,
        move |data: &[f32], _| {
            let mut mono = Vec::with_capacity(data.len() / channels);
            for frame in data.chunks(channels) {
                let s = frame
                    .iter()
                    .copied()
                    .max_by(|a, b| a.abs().total_cmp(&b.abs()))
                    .unwrap_or(0.0);
                mono.push(s);
            }
            let _ = tx.try_send(mono);
        },
        |err| {
            eprintln!("Android AAudio input error: {err}");
        },
        None,
    );

    let Ok(stream) = stream_res else {
        record_error(state, running, "Failed to open AAudio input stream.");
        return;
    };
    if stream.play().is_err() {
        record_error(state, running, "Failed to start AAudio input stream.");
        return;
    }

    let mut ring = vec![0.0_f32; 4096];
    let mut pos = 0usize;
    while !stop.load(Ordering::Relaxed) {
        if let Ok(chunk) = rx.recv_timeout(std::time::Duration::from_millis(25)) {
            let mut sum_sq = 0.0_f64;
            let mut peak = 0.0_f32;
            for sample in chunk {
                let v = f64::from(sample);
                sum_sq = v.mul_add(v, sum_sq);
                peak = peak.max(sample.abs());
                ring[pos] = sample;
                pos = (pos + 1) % ring.len();
            }
            let rms = (sum_sq / 128.0_f64.max(1.0)).sqrt() as f32;
            let mut ordered = Vec::with_capacity(ring.len());
            ordered.extend_from_slice(&ring[pos..]);
            ordered.extend_from_slice(&ring[..pos]);
            let pitch = detect_pitch_yin(&ordered, f64::from(sample_rate), 0.003, min_pitch_hz);
            if let Ok(mut g) = state.lock() {
                g.rms = rms;
                g.peak = peak;
                g.pitch = pitch;
            }
        }
    }
    drop(stream);
    running.store(false, Ordering::SeqCst);
}

fn record_error(state: &Arc<Mutex<AndroidAudioState>>, running: &Arc<AtomicBool>, msg: &str) {
    running.store(false, Ordering::SeqCst);
    if let Ok(mut g) = state.lock() {
        g.running = false;
        g.last_error = Some(msg.to_string());
    }
}

#[cfg(target_os = "android")]
mod jni_bridge {
    use jni::JNIEnv;
    use jni::objects::JClass;
    use jni::sys::{jboolean, jdouble, jint, jstring};

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_tools_guitarist_gpui_NativeAudioBridge_nativeStart(
        _env: JNIEnv<'_>,
        _class: JClass<'_>,
        buffer_frames: jint,
        min_pitch_hz: jdouble,
    ) -> jboolean {
        let frames = u32::try_from(buffer_frames).unwrap_or(128);
        u8::from(super::start_monitoring(frames, min_pitch_hz))
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_tools_guitarist_gpui_NativeAudioBridge_nativeStop(
        _env: JNIEnv<'_>,
        _class: JClass<'_>,
    ) {
        super::stop_monitoring();
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_tools_guitarist_gpui_NativeAudioBridge_nativeSnapshotJson(
        env: JNIEnv<'_>,
        _class: JClass<'_>,
    ) -> jstring {
        let json = super::snapshot_json();
        env.new_string(json)
            .map_or(std::ptr::null_mut(), |s| s.into_raw())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_json_is_valid_json() {
        let json = snapshot_json();
        let parsed: serde_json::Value =
            serde_json::from_str(&json).unwrap_or(serde_json::Value::Null);
        assert!(parsed.is_object());
        assert!(parsed.get("driverBackend").is_some());
    }
}
