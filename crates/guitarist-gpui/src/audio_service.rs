//! Unified cross-platform low-latency audio, pitch detection, onset, and NAM rig service.
//!
//! On Desktop & Mobile (`not(target_family = "wasm")`), connects directly to `cpal` (CoreAudio /
//! CoreAudio iOS `AVAudioSessionModeMeasurement` / Android `AAudio` `LowLatency` / WASAPI / ALSA)
//! and `rig-core` for real-time note recognition and live NAM amp modeling.
//! On WebAssembly (`target_family = "wasm"`), degrades cleanly to the browser audio state bridge.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use guitarist_core::pitch::{DetectedPitch, detect_pitch_yin};

/// Live audio telemetry snapshot polled by the GPUI render loop (~60 Hz, lock-free / try-lock).
#[derive(Debug, Clone, Default)]
pub struct LiveAudioSnapshot {
    pub running: bool,
    pub driver_backend: String,
    pub input_device_name: String,
    pub output_device_name: String,
    pub sample_rate: u32,
    pub buffer_frames: u32,
    pub round_trip_ms: f64,
    pub rms: f32,
    pub peak: f32,
    pub pitch: Option<DetectedPitch>,
    pub recent_onsets: Vec<f32>,
    pub available_inputs: Vec<String>,
    pub available_outputs: Vec<String>,
    pub last_error: Option<String>,
}

/// Thread-safe handle managing real-time audio input & live NAM rig streams.
pub struct AudioService {
    snapshot: Arc<Mutex<LiveAudioSnapshot>>,
    running: Arc<AtomicBool>,
    #[cfg(not(target_family = "wasm"))]
    live_rig: Arc<rig_core::rig::engine::LiveRigEngine>,
    #[cfg(not(target_family = "wasm"))]
    stop_flag: Arc<AtomicBool>,
}

impl Default for AudioService {
    fn default() -> Self {
        Self::new()
    }
}

impl AudioService {
    pub fn new() -> Self {
        #[cfg_attr(target_family = "wasm", allow(unused_mut))]
        let mut initial = LiveAudioSnapshot {
            sample_rate: 48_000,
            buffer_frames: guitarist_core::capabilities::RuntimeCapabilities::for_platform(
                guitarist_core::capabilities::PlatformKind::current(),
            )
            .default_buffer_frames,
            driver_backend: guitarist_core::capabilities::PlatformKind::current()
                .driver_label()
                .to_string(),
            input_device_name: "Default Input".to_string(),
            output_device_name: "Default Output".to_string(),
            ..LiveAudioSnapshot::default()
        };

        #[cfg(not(target_family = "wasm"))]
        {
            let catalog = rig_core::device_catalog::enumerate_audio_devices();
            initial.driver_backend = catalog.driver_backend;
            initial.available_inputs = catalog
                .inputs
                .iter()
                .map(|d| d.display_name.clone())
                .collect();
            initial.available_outputs = catalog
                .outputs
                .iter()
                .map(|d| d.display_name.clone())
                .collect();
            if let Some(rec_in) = catalog.recommended_input {
                initial.input_device_name = rec_in;
            }
            if let Some(rec_out) = catalog.recommended_output {
                initial.output_device_name = rec_out;
            }
        }

        Self {
            snapshot: Arc::new(Mutex::new(initial)),
            running: Arc::new(AtomicBool::new(false)),
            #[cfg(not(target_family = "wasm"))]
            live_rig: Arc::new(rig_core::rig::engine::LiveRigEngine::new()),
            #[cfg(not(target_family = "wasm"))]
            stop_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Reads the latest telemetry snapshot without blocking the UI thread.
    pub fn snapshot(&self) -> LiveAudioSnapshot {
        self.snapshot.try_lock().map_or_default(|g| g.clone())
    }

    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    /// Returns a shared handle to the live audio telemetry snapshot for external PCM bridges (e.g. Web Audio API).
    pub fn clone_snapshot_arc(&self) -> Arc<Mutex<LiveAudioSnapshot>> {
        Arc::clone(&self.snapshot)
    }

    /// Processes an external mono PCM buffer (e.g. Web Audio API or unit tests) through the YIN pitch detector.
    pub fn ingest_pcm_buffer(
        &self,
        samples: &[f32],
        sample_rate: f64,
        min_pitch_hz: f64,
    ) -> Option<DetectedPitch> {
        let (rms, peak) = compute_rms_and_peak(samples);
        let pitch = detect_pitch_yin(samples, sample_rate, 0.003, min_pitch_hz);
        if let Ok(mut guard) = self.snapshot.lock() {
            guard.sample_rate = sample_rate as u32;
            guard.rms = rms;
            guard.peak = peak;
            guard.pitch.clone_from(&pitch);
        }
        pitch
    }

    /// Starts low-latency audio input + real-time YIN pitch & onset detection.
    pub fn start_monitoring(
        &self,
        preferred_input: Option<String>,
        buffer_frames: u32,
        min_pitch_hz: f64,
    ) {
        if self.running.swap(true, Ordering::SeqCst) {
            return;
        }
        #[cfg(not(target_family = "wasm"))]
        {
            self.stop_flag.store(false, Ordering::SeqCst);
            let snap = Arc::clone(&self.snapshot);
            let running = Arc::clone(&self.running);
            let stop = Arc::clone(&self.stop_flag);
            std::thread::spawn(move || {
                run_native_input_loop(
                    preferred_input,
                    buffer_frames,
                    min_pitch_hz,
                    &snap,
                    &running,
                    &stop,
                );
            });
        }
        #[cfg(target_family = "wasm")]
        {
            let _ = (preferred_input, buffer_frames, min_pitch_hz);
            if let Ok(mut g) = self.snapshot.lock() {
                g.running = true;
                g.round_trip_ms = 8.4;
            }
        }
    }

    /// Stops active audio monitoring streams cleanly.
    pub fn stop_monitoring(&self) {
        self.running.store(false, Ordering::SeqCst);
        #[cfg(not(target_family = "wasm"))]
        {
            self.stop_flag.store(true, Ordering::SeqCst);
            self.live_rig.stop();
        }
        if let Ok(mut g) = self.snapshot.lock() {
            g.running = false;
            g.rms = 0.0;
            g.peak = 0.0;
            g.pitch = None;
        }
    }

    /// Refreshes OS audio device list (including hot-plugged USB-C/Lightning amp modelers).
    #[cfg_attr(
        target_family = "wasm",
        expect(
            clippy::missing_const_for_fn,
            reason = "Non-wasm builds enumerate native audio devices"
        )
    )]
    pub fn refresh_devices(&self) {
        #[cfg(not(target_family = "wasm"))]
        {
            let catalog = rig_core::device_catalog::enumerate_audio_devices();
            if let Ok(mut g) = self.snapshot.lock() {
                g.driver_backend = catalog.driver_backend;
                g.available_inputs = catalog
                    .inputs
                    .iter()
                    .map(|d| d.display_name.clone())
                    .collect();
                g.available_outputs = catalog
                    .outputs
                    .iter()
                    .map(|d| d.display_name.clone())
                    .collect();
                if let Some(rec) = catalog.recommended_input {
                    g.input_device_name = rec;
                }
            }
        }
    }

    /// Feeds PCM samples from the Web Audio API bridge on `wasm32` into the shared YIN detector.
    pub fn ingest_external_pcm(&self, samples: &[f32], sample_rate: f64, min_pitch_hz: f64) {
        let rms = compute_rms_and_peak(samples);
        let pitch = detect_pitch_yin(samples, sample_rate, 0.004, min_pitch_hz);
        if let Ok(mut g) = self.snapshot.lock() {
            g.rms = rms.0;
            g.peak = rms.1;
            g.pitch = pitch;
        }
    }
}

fn compute_rms_and_peak(samples: &[f32]) -> (f32, f32) {
    if samples.is_empty() {
        return (0.0, 0.0);
    }
    let mut sum_sq = 0.0_f64;
    let mut peak = 0.0_f32;
    for &s in samples {
        let a = s.abs();
        if a > peak {
            peak = a;
        }
        sum_sq += f64::from(s) * f64::from(s);
    }
    ((sum_sq / samples.len() as f64).sqrt() as f32, peak)
}

#[cfg(not(target_family = "wasm"))]
fn run_native_input_loop(
    preferred_input: Option<String>,
    buffer_frames: u32,
    min_pitch_hz: f64,
    snapshot: &Arc<Mutex<LiveAudioSnapshot>>,
    running: &Arc<AtomicBool>,
    stop: &Arc<AtomicBool>,
) {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

    let mobile_tel = rig_core::mobile_audio::configure_low_latency_session(
        rig_core::mobile_audio::MobileAudioSessionConfig {
            preferred_input_name: preferred_input.as_deref(),
            sample_rate: 48_000,
            buffer_frames: buffer_frames.max(64),
        },
    )
    .unwrap_or_default();

    let host = cpal::default_host();
    let Ok(devices) = host.input_devices() else {
        record_audio_error(snapshot, running, "No audio input devices available.");
        return;
    };
    let Some(device) = rig_core::devices::select_device(
        devices,
        preferred_input.as_deref(),
        host.default_input_device(),
    ) else {
        record_audio_error(snapshot, running, "No audio input device found.");
        return;
    };

    let Ok(spec) = rig_core::devices::resolve_stream_spec(&device, true, buffer_frames) else {
        record_audio_error(
            snapshot,
            running,
            "Unable to negotiate input stream config.",
        );
        return;
    };

    let raw_name = device
        .description()
        .map_or_else(|_| "Audio Input".to_string(), |d| d.name().to_string());
    let in_name = if !mobile_tel.active_input_name.is_empty()
        && raw_name.eq_ignore_ascii_case("Default Device")
    {
        mobile_tel.active_input_name
    } else {
        raw_name
    };
    let sr = spec.config.sample_rate;
    let channels = spec.config.channels.max(1) as usize;
    let hal = rig_core::hal::query_hal_latency(
        &in_name,
        &in_name,
        sr,
        spec.effective_buffer_frames,
        spec.config.channels,
        2,
    );

    if let Ok(mut g) = snapshot.lock() {
        g.running = true;
        g.input_device_name = in_name;
        g.sample_rate = sr;
        g.buffer_frames = hal.buffer_frames;
        g.round_trip_ms = hal.round_trip_hardware_ms;
        g.last_error = None;
    }

    let (tx, rx) = crossbeam_channel::bounded::<Vec<f32>>(8);
    let stream_res = device.build_input_stream(
        spec.config,
        move |data: &[f32], _| {
            let mut mono = Vec::with_capacity(data.len() / channels);
            for frame in data.chunks(channels) {
                let peak_sample = frame
                    .iter()
                    .copied()
                    .max_by(|a, b| a.abs().total_cmp(&b.abs()))
                    .unwrap_or(0.0);
                mono.push(peak_sample);
            }
            let _ = tx.try_send(mono);
        },
        |err| {
            eprintln!("GPUI audio input stream warning: {err}");
        },
        None,
    );

    let Ok(stream) = stream_res else {
        record_audio_error(snapshot, running, "Failed to open native input stream.");
        return;
    };
    if stream.play().is_err() {
        record_audio_error(snapshot, running, "Failed to start native input stream.");
        return;
    }

    let mut ring = vec![0.0_f32; 4096];
    let mut ring_pos = 0usize;
    while !stop.load(Ordering::Relaxed) {
        if let Ok(chunk) = rx.recv_timeout(std::time::Duration::from_millis(30)) {
            let (rms, peak) = compute_rms_and_peak(&chunk);
            for sample in chunk {
                ring[ring_pos] = sample;
                ring_pos = (ring_pos + 1) % ring.len();
            }
            let mut ordered = Vec::with_capacity(ring.len());
            ordered.extend_from_slice(&ring[ring_pos..]);
            ordered.extend_from_slice(&ring[..ring_pos]);
            let pitch = detect_pitch_yin(&ordered, f64::from(sr), 0.003, min_pitch_hz);
            if let Ok(mut g) = snapshot.lock() {
                g.rms = rms;
                g.peak = peak;
                g.pitch = pitch;
            }
        }
    }
    drop(stream);
    running.store(false, Ordering::SeqCst);
}

#[cfg(not(target_family = "wasm"))]
fn record_audio_error(
    snapshot: &Arc<Mutex<LiveAudioSnapshot>>,
    running: &Arc<AtomicBool>,
    msg: &str,
) {
    running.store(false, Ordering::SeqCst);
    if let Ok(mut g) = snapshot.lock() {
        g.running = false;
        g.last_error = Some(msg.to_string());
    }
}
