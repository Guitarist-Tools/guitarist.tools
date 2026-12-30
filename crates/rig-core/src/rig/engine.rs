//! Owns the live rig's input/output streams.
//!
//! Streams live on a dedicated owner thread (`cpal` streams are not `Send` on every platform);
//! the audio callbacks talk to the rest of the app only through atomics and lock-free channels.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU8, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(not(target_os = "windows"))]
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
#[cfg(not(target_os = "windows"))]
use cpal::{SampleFormat, Stream, StreamConfig};
use crossbeam_channel::{Receiver, Sender, TrySendError, bounded};
use serde::{Deserialize, Serialize};

#[cfg(target_os = "windows")]
use super::asio::{AsioStream, try_open_asio_rig_stream};
use super::chain::{
    LoadedModel, LoadedNamSlot, MAX_BLOCK, MAX_DSP_BLOCK_METERS, NamQualityTier, RigChain,
    RigParams,
};
use super::convolver::Convolver;
use super::input_gain::{OsInputGainInfo, query_os_input_gain, set_os_input_gain};
#[cfg(target_os = "ios")]
use super::ios_remoteio::{IosRemoteIoStream, try_open_ios_remoteio_stream};
#[cfg(target_os = "macos")]
use super::macos_coreaudio::{MacosCoreAudioStream, try_open_macos_coreaudio_stream};
use super::pedals::{PedalChain, PedalSpec};
use super::plugin_host::{
    ExternalPluginGuiHandle, ExternalPluginMeta, ExternalPluginSpec, HostedPlugin,
};
use super::recorder::{RigRecorder, RigRecordingConfig, RigRecordingResult, RigRecordingStatus};
use super::resampler::BRIDGE_LATENCY_SAMPLES;
use super::ring::{DriftPolicy, SampleRing};
#[cfg(target_os = "windows")]
use super::wasapi::{WasapiStreams, open_wasapi_rig_streams};
#[cfg(not(target_os = "windows"))]
use crate::devices::{buffer_fallback_candidates, resolve_stream_spec, select_device};
use crate::devices::{
    is_cpal_input_audio_interface, is_guitar_interface_or_modeler, next_safer_buffer_frames,
};
#[cfg(not(target_os = "windows"))]
use crate::hal::{device_nominal_sample_rate, native_driver_name, query_hal_latency};
use crate::metronome::{MetronomeConfig, MetronomeStatus};
use crate::pitch::NativePitchEvent;
use tuner_dsp::{PolyTuner, PolyTunerSnapshot, StringTarget, TunerMode};

/// Number of `cpal` stream errors (e.g. ALSA XRUNs) on a single running stream before
/// triggering automatic recovery at the next safer buffer size.
#[cfg(not(target_os = "windows"))]
const INSTABILITY_ERROR_THRESHOLD: u64 = 6;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveRigStartConfig {
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    pub buffer_frames: u32,
    /// Zero-based interface channel the guitar is plugged into.
    pub input_channel: u32,
    /// Zero-based stereo output pair (`0` = Out 1–2, `1` = Out 3–4, etc.).
    #[serde(default)]
    pub output_pair: u32,
    /// Optional driver override: `"auto"` (default), `"wasapi"`, or `"asio:<DriverName>"`.
    #[serde(default)]
    pub driver: Option<String>,
    /// Silent input-only metering mode (0% NAM/IR/pedal DSP, muted output) for Song Auto-Balance in Bypass.
    #[serde(default)]
    pub meter_only: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveRigDriverOption {
    pub id: String,
    pub label: String,
}

/// Lists the live-rig audio drivers available on this machine (ASIO drivers + WASAPI on Windows).
pub fn list_live_rig_drivers() -> Vec<LiveRigDriverOption> {
    #[cfg(target_os = "windows")]
    {
        let mut opts = Vec::new();
        for drv in super::asio::list_asio_drivers() {
            opts.push(LiveRigDriverOption {
                id: format!("asio:{}", drv.name),
                label: format!("{} (ASIO)", drv.name),
            });
        }
        opts.push(LiveRigDriverOption {
            id: "wasapi".into(),
            label: "WASAPI (Windows Audio)".into(),
        });
        opts
    }
    #[cfg(not(target_os = "windows"))]
    {
        vec![LiveRigDriverOption {
            id: "native".into(),
            label: native_driver_name().into(),
        }]
    }
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "IPC status DTO mirrors independent frontend live-rig state flags"
)]
pub struct LiveRigStatus {
    pub running: bool,
    /// Active driver identifier matching `LiveRigDriverOption.id` (e.g. `"asio:Universal Audio Volt"`, `"wasapi"`).
    pub driver_id: String,
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    /// False when the input looks like a built-in or generic mic (feedback risk into speakers).
    pub input_is_interface: bool,
    pub sample_rate: u32,
    pub buffer_frames: u32,
    /// Everything between string and speaker, in ms: interface round trip + cushion + resampling.
    pub latency_ms: f64,
    /// The interface's own round trip (buffers, converters, driver), in ms.
    pub hardware_latency_ms: f64,
    /// Input side hardware round-trip share (buffer + ADC + driver), in ms.
    pub input_hardware_latency_ms: f64,
    /// Output side hardware round-trip share (buffer + DAC + speaker DSP + driver), in ms.
    pub output_hardware_latency_ms: f64,
    /// Output stream DSP latency (e.g., built-in `MacBook` Pro speaker crossover FIR), in ms.
    pub output_stream_latency_ms: f64,
    /// Audio held between input and output to ride out callback timing, in ms.
    pub cushion_ms: f64,
    /// Added by resampling the amp model to its capture rate, in ms.
    pub resample_ms: f64,
    /// Peak input level since the last status read, 0–1 of full scale.
    pub input_peak: f32,
    /// Zero-based interface channel the guitar is being read from.
    pub input_channel: u32,
    pub input_channels: u16,
    /// Human-readable input channel names reported by the driver (ASIO), if available.
    pub input_channel_names: Vec<String>,
    /// Zero-based stereo output pair (`0` = Out 1–2, `1` = Out 3–4, etc.).
    pub output_pair: u32,
    pub output_channels: u16,
    /// Human-readable output channel names reported by the driver (ASIO), if available.
    pub output_channel_names: Vec<String>,
    pub output_open: bool,
    /// True while the front-of-chain input noise gate is actively clamping noise.
    pub input_gate_clamping: bool,
    pub model_loaded: bool,
    /// The model's capture rate, when it differs from the device rate and is being resampled.
    pub model_sample_rate: Option<f64>,
    pub underruns: u64,
    /// Smoothed real-time DSP callback load (% of buffer period budget; >=100% risks underruns).
    pub dsp_cpu_percent: f32,
    /// Peak real-time DSP callback load (%) since the last status read.
    pub dsp_cpu_peak_percent: f32,
    /// Per-block smoothed DSP loads (%) when block meters are enabled (`0`=amp, `1`=cab, `2..`=pedals).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dsp_block_cpu_percent: Vec<f32>,
    /// Pedal types the native rig doesn't implement; they're skipped.
    pub unsupported_pedals: Vec<String>,
    /// Populated when a fatal audio stream error stops the live rig unexpectedly.
    pub stream_error: Option<String>,
    /// Live metronome beat/bar telemetry for UI LEDs.
    pub metronome: MetronomeStatus,
    /// Latest detected raw-DI guitar pitch when tuner tracking is active.
    pub pitch: Option<NativePitchEvent>,
    /// True while Silent Tune mute is silencing wet rig output with the tuner tap active.
    #[serde(default)]
    pub tuner_muted: bool,
    /// OS-level hardware/driver input gain telemetry for the active input device, when available.
    pub os_input_gain: Option<OsInputGainInfo>,
}

/// Active hardware routing captured when suspending `LiveRigEngine` for an external host.
///
/// Allows the external host (e.g. `CoreAudioEngine` during exercises) to preserve the user's live
/// input/output devices whenever its own start config leaves either side unspecified (`None`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SuspendedRigRouting {
    pub was_running: bool,
    pub input_device: Option<String>,
    pub output_device: Option<String>,
}

/// Hardware telemetry provided by an external audio host (such as the exercise rhythm/pitch
/// engine) while it owns the physical audio streams and runs [`ExternalRigProcessor`] inline.
#[derive(Debug, Clone)]
pub struct ExternalHostInfo {
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    pub input_is_interface: bool,
    pub sample_rate: u32,
    pub buffer_frames: u32,
    pub input_channels: u16,
    pub output_channels: u16,
    pub hardware_latency_ms: f64,
}

/// Opaque command channel handle pairing an [`ExternalRigProcessor`] with [`LiveRigEngine`].
pub struct ExternalRigCommandTx {
    tx: Sender<RigCommand>,
}

/// Real-time-safe `RigChain` processor hosted inside an external audio output callback.
///
/// Runs the active Global Rig (pedals, NAM amp capture, and cabinet IR) inline inside an
/// exercise audio stream so a single hardware stream pair handles both detection and tone.
pub struct ExternalRigProcessor {
    chain: RigChain,
    rig_rx: Receiver<RigCommand>,
    garbage_tx: Sender<Garbage>,
    meters: Arc<Meters>,
    left: Vec<f32>,
    right: Vec<f32>,
}

impl ExternalRigProcessor {
    /// Drains pending parameter, model, IR, pedal, and output-gate updates lock-free.
    /// Metronome commands are ignored because the exercise host synthesizes its own click.
    pub fn apply_commands(&mut self) {
        while let Ok(cmd) = self.rig_rx.try_recv() {
            if matches!(cmd, RigCommand::Metronome(_)) {
                continue;
            }
            apply_rig_command(&mut self.chain, &self.meters, &self.garbage_tx, cmd);
        }
    }

    /// Returns `true` when the hosted Global Rig should actively process and output audio.
    #[must_use]
    pub fn is_active(&self) -> bool {
        self.meters.output_open.load(Ordering::Relaxed)
            && !self.meters.meter_only.load(Ordering::Relaxed)
    }

    /// Processes `dry` mono guitar DI samples (up to `MAX_BLOCK`) through the active rig chain
    /// and returns `(left, right)` stereo slices without allocating on the audio thread.
    pub fn process_mono_block(&mut self, dry: &[f32]) -> (&[f32], &[f32]) {
        let n = dry.len().min(MAX_BLOCK);
        self.left[..n].copy_from_slice(&dry[..n]);
        self.meters.push_pitch_samples(&self.left[..n]);
        let sr = self.chain.sample_rate();
        let (mute_start, mute_end) = self.meters.apply_tuner_mute_input(&mut self.left[..n], sr);
        let t0 = Instant::now();
        self.chain
            .process_stereo(&mut self.left[..n], &mut self.right[..n]);
        Meters::apply_tuner_mute_output(
            mute_start,
            mute_end,
            &mut self.left[..n],
            &mut self.right[..n],
        );
        self.meters.record_dsp_load(t0.elapsed(), n, sr);
        self.meters
            .record_block_loads(self.chain.block_secs(), n, sr);
        self.meters
            .input_gate_clamping
            .store(self.chain.is_input_gate_clamping(), Ordering::Relaxed);
        if let Some(old) = self.chain.take_retired_pedals() {
            retire(&self.garbage_tx, Garbage::Pedals(old));
        }
        (&self.left[..n], &self.right[..n])
    }
}

pub(super) enum RigCommand {
    Params(RigParams),
    Model(Option<Box<LoadedModel>>),
    Ir(Option<Box<Convolver>>),
    Pedals(Box<PedalChain>),
    InstallNamSlot(Box<LoadedNamSlot>),
    RemoveNamSlot(u64),
    InstallPlugin(Box<HostedPlugin>),
    RemovePlugin(u64),
    PluginParam {
        slot_id: u64,
        param_index: usize,
        value: f32,
    },
    PluginPreset {
        slot_id: u64,
        preset_number: i32,
    },
    OutputOpen(bool),
    DspBlockMeters(bool),
    Metronome(MetronomeConfig),
}

/// Replaced models/IRs/plugins, sent off the audio thread to be freed.
pub(super) enum Garbage {
    #[allow(dead_code)]
    Model(Box<LoadedModel>),
    #[allow(dead_code)]
    Ir(Box<Convolver>),
    #[allow(dead_code)]
    Pedals(Box<PedalChain>),
    #[allow(dead_code)]
    NamSlot(Box<LoadedNamSlot>),
    #[allow(dead_code)]
    Plugin(Box<HostedPlugin>),
}

enum OwnerCommand {
    Start {
        cfg: LiveRigStartConfig,
        reply: Sender<Result<(LiveRigStatus, Sender<RigCommand>), String>>,
    },
    Stop {
        reply: Sender<()>,
    },
}

pub(super) struct Meters {
    pub(super) input_peak_bits: AtomicU32,
    pub(super) input_channel: AtomicU32,
    pub(super) output_pair: AtomicU32,
    /// Actual running callback block size in frames (may exceed requested on WASAPI/ALSA).
    pub(super) buffer_frames: AtomicU32,
    /// Last input callback frame count, used to adapt drift policy if the driver ignores requests.
    pub(super) observed_in_frames: AtomicU32,
    /// Current input→output cushion in frames (grows after underruns).
    pub(super) cushion_frames: AtomicU32,
    pub(super) underruns: AtomicU64,
    /// Cumulative `cpal` stream errors (including ALSA XRUNs) on the active stream pair.
    #[cfg(not(target_os = "windows"))]
    pub(super) stream_errors: AtomicU64,
    /// Tripped when a stream terminates fatally or hits an XRUN instability storm.
    pub(super) stream_failed: AtomicBool,
    pub(super) last_stream_error: Mutex<Option<String>>,
    pub(super) dsp_cpu_bits: AtomicU32,
    pub(super) dsp_cpu_peak_bits: AtomicU32,
    pub(super) dsp_block_meters_enabled: AtomicBool,
    pub(super) dsp_block_bits: [AtomicU32; MAX_DSP_BLOCK_METERS],
    pub(super) model_loaded: AtomicBool,
    pub(super) output_open: AtomicBool,
    pub(super) meter_only: AtomicBool,
    pub(super) input_gate_clamping: AtomicBool,
    pub(super) metronome_playing: AtomicBool,
    pub(super) metronome_beat_in_bar: AtomicU8,
    pub(super) metronome_beats_per_bar: AtomicU8,
    pub(super) metronome_bar_index: AtomicU32,
    pub(super) metronome_beat_phase_bits: AtomicU32,
    pub(super) metronome_bpm_bits: AtomicU64,
    pub(super) tuner_active: AtomicBool,
    pub(super) tuner_muted: AtomicBool,
    pub(super) tuner_mute_gain_bits: AtomicU32,
    pub(super) tuner_sample_rate: AtomicU32,
    pub(super) tuner_cfg: Mutex<RigTunerConfig>,
    pub(super) poly_tuner_snapshot: Mutex<Option<PolyTunerSnapshot>>,
    pub(super) pitch_wake: (Mutex<bool>, Condvar),
    pub(super) pitch_worker_exited: AtomicBool,
    pub(super) pitch_ring: Arc<SampleRing>,
    pub(super) pitch_valid: AtomicBool,
    pub(super) pitch_midi: AtomicI32,
    pub(super) pitch_freq_bits: AtomicU64,
    pub(super) pitch_cents_bits: AtomicU64,
    pub(super) pitch_clarity_bits: AtomicU64,
    pub(super) recorder: Arc<RigRecorder>,
}

#[derive(Debug, Clone)]
pub(super) struct RigTunerConfig {
    pub(super) targets: Vec<StringTarget>,
    pub(super) a4_hz: f64,
    pub(super) mode: TunerMode,
    pub(super) revision: u64,
}

impl Default for RigTunerConfig {
    fn default() -> Self {
        Self {
            targets: tuner_dsp::default_guitar_targets(),
            a4_hz: 440.0,
            mode: TunerMode::Auto,
            revision: 0,
        }
    }
}

impl Default for Meters {
    fn default() -> Self {
        Self {
            input_peak_bits: AtomicU32::new(0),
            input_channel: AtomicU32::new(0),
            output_pair: AtomicU32::new(0),
            buffer_frames: AtomicU32::new(0),
            observed_in_frames: AtomicU32::new(0),
            cushion_frames: AtomicU32::new(0),
            underruns: AtomicU64::new(0),
            #[cfg(not(target_os = "windows"))]
            stream_errors: AtomicU64::new(0),
            stream_failed: AtomicBool::new(false),
            last_stream_error: Mutex::new(None),
            dsp_cpu_bits: AtomicU32::new(0),
            dsp_cpu_peak_bits: AtomicU32::new(0),
            dsp_block_meters_enabled: AtomicBool::new(false),
            dsp_block_bits: std::array::from_fn(|_| AtomicU32::new(0)),
            model_loaded: AtomicBool::new(false),
            output_open: AtomicBool::new(false),
            meter_only: AtomicBool::new(false),
            input_gate_clamping: AtomicBool::new(false),
            metronome_playing: AtomicBool::new(false),
            metronome_beat_in_bar: AtomicU8::new(0),
            metronome_beats_per_bar: AtomicU8::new(4),
            metronome_bar_index: AtomicU32::new(0),
            metronome_beat_phase_bits: AtomicU32::new(0),
            metronome_bpm_bits: AtomicU64::new(0),
            tuner_active: AtomicBool::new(false),
            tuner_muted: AtomicBool::new(false),
            tuner_mute_gain_bits: AtomicU32::new(1.0_f32.to_bits()),
            tuner_sample_rate: AtomicU32::new(0),
            tuner_cfg: Mutex::new(RigTunerConfig::default()),
            poly_tuner_snapshot: Mutex::new(None),
            pitch_wake: (Mutex::new(false), Condvar::new()),
            pitch_worker_exited: AtomicBool::new(false),
            pitch_ring: SampleRing::new(16_384),
            pitch_valid: AtomicBool::new(false),
            pitch_midi: AtomicI32::new(0),
            pitch_freq_bits: AtomicU64::new(0),
            pitch_cents_bits: AtomicU64::new(0),
            pitch_clarity_bits: AtomicU64::new(0),
            recorder: Arc::new(RigRecorder::new()),
        }
    }
}

impl Meters {
    pub(super) fn push_pitch_samples(&self, samples: &[f32]) {
        if self.tuner_active.load(Ordering::Relaxed) {
            for &s in samples {
                let _ = self.pitch_ring.push(s);
            }
        }
    }

    /// Clickless ~8 ms linear ramp applied pre-chain so tuning strums never enter delay/reverb.
    /// Returns `(start_gain, end_gain)` to apply the matching post-chain mute ramp.
    pub(super) fn apply_tuner_mute_input(&self, dry: &mut [f32], sample_rate: f32) -> (f32, f32) {
        let muted = self.tuner_muted.load(Ordering::Relaxed);
        let target = if muted { 0.0_f32 } else { 1.0_f32 };
        let start = f32::from_bits(self.tuner_mute_gain_bits.load(Ordering::Relaxed));
        if (start - target).abs() < 1e-5 {
            if muted {
                dry.fill(0.0);
            }
            return (target, target);
        }
        let step = 1.0_f32 / (0.008_f32 * sample_rate.max(8_000.0)).max(32.0);
        let mut g = start;
        for s in dry.iter_mut() {
            if g < target {
                g = (g + step).min(target);
            } else {
                g = (g - step).max(target);
            }
            *s *= g;
        }
        self.tuner_mute_gain_bits
            .store(g.to_bits(), Ordering::Relaxed);
        (start, g)
    }

    /// Applies the matching post-chain mute ramp so high-gain amp hiss silences cleanly too.
    pub(super) fn apply_tuner_mute_output(
        start: f32,
        end: f32,
        left: &mut [f32],
        right: &mut [f32],
    ) {
        if (start - 1.0).abs() < 1e-5 && (end - 1.0).abs() < 1e-5 {
            return;
        }
        if start == 0.0 && end == 0.0 {
            left.fill(0.0);
            right.fill(0.0);
            return;
        }
        let n = left.len().min(right.len());
        let denom = n.max(1) as f32;
        for i in 0..n {
            let g = start + (end - start) * ((i + 1) as f32 / denom);
            left[i] *= g;
            right[i] *= g;
        }
    }

    pub(super) fn publish_poly_snapshot(&self, snap: Option<PolyTunerSnapshot>) {
        if let Ok(mut guard) = self.poly_tuner_snapshot.lock() {
            *guard = snap;
        }
    }

    pub(super) fn publish_pitch(&self, event: Option<NativePitchEvent>) {
        match event {
            Some(ev) => {
                self.pitch_midi.store(ev.midi_note, Ordering::Relaxed);
                self.pitch_freq_bits
                    .store(ev.frequency.to_bits(), Ordering::Relaxed);
                self.pitch_cents_bits
                    .store(ev.cents.to_bits(), Ordering::Relaxed);
                self.pitch_clarity_bits
                    .store(ev.clarity.to_bits(), Ordering::Relaxed);
                self.pitch_valid.store(true, Ordering::Release);
            }
            None => {
                self.pitch_valid.store(false, Ordering::Release);
            }
        }
    }

    pub(super) fn read_pitch(&self) -> Option<NativePitchEvent> {
        if !self.pitch_valid.load(Ordering::Acquire) {
            return None;
        }
        Some(NativePitchEvent {
            midi_note: self.pitch_midi.load(Ordering::Relaxed),
            frequency: f64::from_bits(self.pitch_freq_bits.load(Ordering::Relaxed)),
            cents: f64::from_bits(self.pitch_cents_bits.load(Ordering::Relaxed)),
            clarity: f64::from_bits(self.pitch_clarity_bits.load(Ordering::Relaxed)),
        })
    }
    pub(super) fn publish_metronome(&self, status: MetronomeStatus) {
        self.metronome_playing
            .store(status.playing, Ordering::Relaxed);
        self.metronome_beat_in_bar
            .store(status.beat_in_bar, Ordering::Relaxed);
        self.metronome_beats_per_bar
            .store(status.beats_per_bar, Ordering::Relaxed);
        self.metronome_bar_index
            .store(status.bar_index, Ordering::Relaxed);
        self.metronome_beat_phase_bits
            .store(status.beat_phase.to_bits(), Ordering::Relaxed);
        self.metronome_bpm_bits
            .store(status.bpm.to_bits(), Ordering::Relaxed);
    }

    pub(super) fn read_metronome(&self) -> MetronomeStatus {
        MetronomeStatus {
            playing: self.metronome_playing.load(Ordering::Relaxed),
            bpm: f64::from_bits(self.metronome_bpm_bits.load(Ordering::Relaxed)),
            beat_in_bar: self.metronome_beat_in_bar.load(Ordering::Relaxed),
            beats_per_bar: self.metronome_beats_per_bar.load(Ordering::Relaxed),
            bar_index: self.metronome_bar_index.load(Ordering::Relaxed),
            beat_phase: f32::from_bits(self.metronome_beat_phase_bits.load(Ordering::Relaxed)),
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn record_stream_error(meters: &Meters, side: &str, err: &cpal::Error) {
    eprintln!("live rig {side} stream error: {err}");
    let kind = err.kind();
    if matches!(
        kind,
        cpal::ErrorKind::DeviceChanged | cpal::ErrorKind::RealtimeDenied
    ) {
        return;
    }
    meters.underruns.fetch_add(1, Ordering::Relaxed);
    let count = meters.stream_errors.fetch_add(1, Ordering::Relaxed) + 1;
    let is_fatal = matches!(
        kind,
        cpal::ErrorKind::DeviceNotAvailable
            | cpal::ErrorKind::StreamInvalidated
            | cpal::ErrorKind::HostUnavailable
    );
    if is_fatal || count >= INSTABILITY_ERROR_THRESHOLD {
        if let Ok(mut slot) = meters.last_stream_error.lock() {
            *slot = Some(format!("Audio {side} stream error: {err}"));
        }
        meters.stream_failed.store(true, Ordering::Release);
    }
}

impl Meters {
    /// Records one audio callback's DSP processing time as a percentage of the buffer period.
    pub(super) fn record_dsp_load(&self, elapsed: Duration, frames: usize, sample_rate: f32) {
        if frames == 0 {
            return;
        }
        let budget_sec = frames as f32 / sample_rate.max(8_000.0);
        let pct = (elapsed.as_secs_f32() / budget_sec * 100.0).clamp(0.0, 999.0);
        let prev = f32::from_bits(self.dsp_cpu_bits.load(Ordering::Relaxed));
        let smoothed = if prev <= 0.0 || !prev.is_finite() {
            pct
        } else {
            prev * 0.85 + pct * 0.15
        };
        self.dsp_cpu_bits
            .store(smoothed.to_bits(), Ordering::Relaxed);
        let prev_peak = f32::from_bits(self.dsp_cpu_peak_bits.load(Ordering::Relaxed));
        if pct > prev_peak {
            self.dsp_cpu_peak_bits
                .store(pct.to_bits(), Ordering::Relaxed);
        }
    }

    /// Updates smoothed per-block DSP load percentages from `RigChain::block_secs()`.
    pub(super) fn record_block_loads(
        &self,
        block_secs: Option<&[f32; MAX_DSP_BLOCK_METERS]>,
        frames: usize,
        sample_rate: f32,
    ) {
        let Some(secs) = block_secs else {
            return;
        };
        if frames == 0 {
            return;
        }
        let budget_sec = frames as f32 / sample_rate.max(8_000.0);
        for (i, &sec) in secs.iter().enumerate() {
            let pct = (sec / budget_sec * 100.0).clamp(0.0, 999.0);
            let prev = f32::from_bits(self.dsp_block_bits[i].load(Ordering::Relaxed));
            let smoothed = if prev <= 0.0 || !prev.is_finite() {
                pct
            } else {
                prev * 0.85 + pct * 0.15
            };
            self.dsp_block_bits[i].store(smoothed.to_bits(), Ordering::Relaxed);
        }
    }
}

#[cfg(target_os = "windows")]
#[allow(dead_code)]
enum Running {
    Asio(AsioStream),
    Wasapi(WasapiStreams),
}

#[cfg(target_os = "ios")]
#[allow(dead_code)]
enum Running {
    IosRemoteIo(IosRemoteIoStream),
    Cpal { _input: Stream, _output: Stream },
}

#[cfg(target_os = "macos")]
#[allow(dead_code)]
enum Running {
    MacosCoreAudio(MacosCoreAudioStream),
    Cpal { _input: Stream, _output: Stream },
}

#[cfg(not(any(target_os = "windows", target_os = "ios", target_os = "macos")))]
struct Running {
    _input: Stream,
    _output: Stream,
}

/// What the UI last sent, replayed into each new stream so restarts keep the rig.
#[derive(Default)]
struct RigState {
    params: Option<RigParams>,
    model_json: Option<(Arc<String>, NamQualityTier)>,
    ir: Option<(Arc<Vec<f32>>, f64)>,
    pedals: Vec<PedalSpec>,
    nam_slots: HashMap<u64, (Arc<String>, NamQualityTier)>,
    plugins: Vec<ExternalPluginSpec>,
    /// Loaded plugin instances kept alive while the audio stream is stopped so Open UI works in standby.
    standby_plugins: HashMap<u64, Box<HostedPlugin>>,
    dsp_block_meters_enabled: bool,
    metronome: MetronomeConfig,
}

struct EngineInner {
    owner_tx: Sender<OwnerCommand>,
    rig_tx: Mutex<Option<Sender<RigCommand>>>,
    status: Arc<Mutex<LiveRigStatus>>,
    meters: Arc<Meters>,
    state: Mutex<RigState>,
    #[cfg_attr(
        not(all(feature = "plugins", not(target_vendor = "apple"))),
        expect(
            clippy::zero_sized_map_values,
            reason = "ExternalPluginGuiHandle carries a VST3 handle when plugins are enabled on non-Apple targets"
        )
    )]
    plugin_guis: Mutex<HashMap<u64, ExternalPluginGuiHandle>>,
    last_start_cfg: Mutex<Option<LiveRigStartConfig>>,
    /// Serializes `start`, `stop`, background recovery, and external-host handoff so a stale
    /// recovery or concurrent engine start can never collide on hardware audio streams.
    lifecycle_lock: Mutex<()>,
    lifecycle_gen: AtomicU64,
    recovery_in_progress: AtomicBool,
    /// True while an external audio host (such as `CoreAudioEngine` during exercises) owns the
    /// hardware streams and processes `RigChain` inline via [`ExternalRigProcessor`].
    external_host_active: AtomicBool,
    external_host_info: Mutex<Option<ExternalHostInfo>>,
    /// Signals when `suspend_hardware_for_external_host` is mid-transition waiting for either
    /// `activate_external_host` or `detach_external_host` so concurrent `start()` calls wait for
    /// valid host telemetry (`sample_rate`, `input_is_interface`, and `rig_tx`).
    handoff_in_progress: Mutex<bool>,
    handoff_cv: Condvar,
    /// Tracks whether the user's Global Rig should stay running while externally hosted and
    /// automatically resume its own streams when the external host detaches.
    hosted_running: AtomicBool,
    hosted_output_open: AtomicBool,
    /// True once output has been explicitly opened while running on a non-interface mic input.
    mic_output_authorized: AtomicBool,
    garbage_tx: Sender<Garbage>,
}

const fn should_reopen_output_after_recovery(
    was_output_open: bool,
    reopened_input_is_interface: bool,
    mic_output_authorized: bool,
) -> bool {
    was_output_open && (reopened_input_is_interface || mic_output_authorized)
}

impl EngineInner {
    fn build_hosted_status(info: &ExternalHostInfo, running: bool) -> LiveRigStatus {
        let mut hosted = LiveRigStatus {
            running,
            driver_id: "native".into(),
            input_device: info.input_device.clone(),
            output_device: info.output_device.clone(),
            input_is_interface: info.input_is_interface,
            sample_rate: info.sample_rate,
            buffer_frames: info.buffer_frames,
            hardware_latency_ms: info.hardware_latency_ms,
            input_channels: info.input_channels,
            output_channels: info.output_channels,
            ..LiveRigStatus::default()
        };
        hosted.os_input_gain = Some(query_os_input_gain(hosted.input_device.as_deref()));
        hosted
    }

    fn start_locked(&self, cfg: LiveRigStartConfig) -> Result<LiveRigStatus, String> {
        let is_meter_only = cfg.meter_only;
        self.meters
            .meter_only
            .store(is_meter_only, Ordering::Relaxed);

        if self.external_host_active.load(Ordering::Acquire) {
            if let Ok(mut saved) = self.last_start_cfg.lock() {
                *saved = Some(cfg);
            }
            self.hosted_running.store(true, Ordering::Release);
            let hosted_info = self.external_host_info.lock().ok().and_then(|g| g.clone());
            if let Some(info) = hosted_info {
                self.meters
                    .buffer_frames
                    .store(info.buffer_frames, Ordering::Relaxed);
                self.meters
                    .cushion_frames
                    .store(info.buffer_frames, Ordering::Relaxed);
                self.meters.stream_failed.store(false, Ordering::Relaxed);
                *self.status.lock().map_err(|_| "lock poisoned")? =
                    Self::build_hosted_status(&info, true);
            } else if let Ok(mut status) = self.status.lock() {
                status.running = true;
                status.stream_error = None;
            }
            if !is_meter_only {
                self.replay_state()?;
            }
            return Ok(self.snapshot_status());
        }

        let (reply_tx, reply_rx) = bounded(1);
        self.owner_tx
            .send(OwnerCommand::Start {
                cfg: cfg.clone(),
                reply: reply_tx,
            })
            .map_err(|_| "Live rig audio thread is unavailable.".to_string())?;
        let (mut status, rig_tx) = match reply_rx.recv() {
            Ok(Ok(pair)) => pair,
            Ok(Err(e)) => return Err(e),
            Err(_) => return Err("Live rig audio thread did not reply.".into()),
        };
        status.os_input_gain = Some(query_os_input_gain(status.input_device.as_deref()));
        if let Ok(mut saved) = self.last_start_cfg.lock() {
            *saved = Some(LiveRigStartConfig {
                buffer_frames: status.buffer_frames,
                ..cfg
            });
        }
        *self.rig_tx.lock().map_err(|_| "lock poisoned")? = Some(rig_tx);
        self.meters
            .tuner_sample_rate
            .store(status.sample_rate, Ordering::Release);
        self.meters.pitch_wake.1.notify_all();
        *self.status.lock().map_err(|_| "lock poisoned")? = status;
        if !is_meter_only {
            self.replay_state()?;
        }
        Ok(self.snapshot_status())
    }

    fn stop_locked(&self, error: Option<String>) {
        self.meters.recorder.discard();
        if let Ok(mut saved) = self.last_start_cfg.lock() {
            *saved = None;
        }
        self.hosted_running.store(false, Ordering::Release);
        self.hosted_output_open.store(false, Ordering::Release);
        self.mic_output_authorized.store(false, Ordering::Release);
        self.meters.output_open.store(false, Ordering::Relaxed);
        self.meters.meter_only.store(false, Ordering::Relaxed);
        self.meters.tuner_muted.store(false, Ordering::Relaxed);
        self.meters.publish_poly_snapshot(None);

        if self.external_host_active.load(Ordering::Acquire) {
            // Keep the external host's `rig_tx` intact so Global Rig can be re-enabled mid-exercise
            // without reopening hardware streams; smoothly mute the hosted RigChain instead.
            self.send(RigCommand::OutputOpen(false));
            if let Ok(mut status) = self.status.lock() {
                status.running = false;
                status.stream_error = error;
            }
            self.meters.stream_failed.store(false, Ordering::Relaxed);
            self.meters.dsp_cpu_bits.store(0, Ordering::Relaxed);
            self.meters.dsp_cpu_peak_bits.store(0, Ordering::Relaxed);
            return;
        }

        if let Ok(mut slot) = self.rig_tx.lock() {
            *slot = None;
        }
        if let Ok(mut map) = self.plugin_guis.lock() {
            for (_, gui) in map.drain() {
                gui.close();
            }
        }
        let (reply_tx, reply_rx) = bounded(1);
        if self
            .owner_tx
            .send(OwnerCommand::Stop { reply: reply_tx })
            .is_ok()
        {
            let _ = reply_rx.recv();
        }
        if let Ok(mut status) = self.status.lock() {
            *status = LiveRigStatus {
                stream_error: error,
                ..LiveRigStatus::default()
            };
        }
        self.meters.model_loaded.store(false, Ordering::Relaxed);
        self.meters.stream_failed.store(false, Ordering::Relaxed);
        self.meters.tuner_sample_rate.store(0, Ordering::Relaxed);
        self.meters.publish_pitch(None);
        self.meters.dsp_cpu_bits.store(0, Ordering::Relaxed);
        self.meters.dsp_cpu_peak_bits.store(0, Ordering::Relaxed);
    }

    fn set_output_open(&self, open: bool) {
        self.hosted_output_open.store(open, Ordering::Release);
        if open {
            let is_running_non_interface = self
                .status
                .lock()
                .is_ok_and(|s| s.running && !s.input_is_interface);
            if is_running_non_interface {
                self.mic_output_authorized.store(true, Ordering::Release);
            }
        }
        self.send(RigCommand::OutputOpen(open));
        self.meters.output_open.store(open, Ordering::Relaxed);
    }

    fn apply_recovery_output_gate(
        &self,
        was_output_open: bool,
        reopened_input_is_interface: bool,
        mic_output_authorized: bool,
    ) -> bool {
        let open = should_reopen_output_after_recovery(
            was_output_open,
            reopened_input_is_interface,
            mic_output_authorized,
        );
        if was_output_open && !open {
            eprintln!(
                "live rig recovery reopened onto a non-interface input; keeping output closed \
                 until headphones are confirmed"
            );
        }
        self.set_output_open(open);
        open
    }

    fn snapshot_status(&self) -> LiveRigStatus {
        let mut s = self.status.lock().map_or_default(|g| g.clone());
        if s.running {
            s.input_peak = f32::from_bits(self.meters.input_peak_bits.swap(0, Ordering::Relaxed));
            s.input_channel = self.meters.input_channel.load(Ordering::Relaxed);
            s.output_pair = self.meters.output_pair.load(Ordering::Relaxed);
            let startup_buf = s.buffer_frames;
            let actual_buf = self.meters.buffer_frames.load(Ordering::Relaxed);
            if actual_buf > 0 {
                s.buffer_frames = actual_buf;
                // Keep reported hardware round-trip latency accurate if the OS dynamically adjusts
                // I/O buffer size (e.g., iOS AVAudioSession MixWithOthers + WKWebView playback).
                if actual_buf != startup_buf && startup_buf > 0 && s.sample_rate > 0 {
                    let delta_frames = f64::from(actual_buf) - f64::from(startup_buf);
                    let delta_ms = (2.0 * delta_frames / f64::from(s.sample_rate)) * 1000.0;
                    s.hardware_latency_ms =
                        (((s.hardware_latency_ms + delta_ms).max(0.0)) * 100.0).round() / 100.0;
                    let half_delta = delta_ms / 2.0;
                    if s.input_hardware_latency_ms > 0.0 {
                        s.input_hardware_latency_ms =
                            (((s.input_hardware_latency_ms + half_delta).max(0.0)) * 100.0).round()
                                / 100.0;
                    }
                    if s.output_hardware_latency_ms > 0.0 {
                        s.output_hardware_latency_ms =
                            (((s.output_hardware_latency_ms + half_delta).max(0.0)) * 100.0)
                                .round()
                                / 100.0;
                    }
                }
            }
            let cushion = f64::from(self.meters.cushion_frames.load(Ordering::Relaxed));
            s.cushion_ms = cushion / f64::from(s.sample_rate.max(1)) * 1000.0;
            s.latency_ms =
                ((s.hardware_latency_ms + s.cushion_ms + s.resample_ms) * 10.0).round() / 10.0;
            s.underruns = self.meters.underruns.load(Ordering::Relaxed);
            s.dsp_cpu_percent = f32::from_bits(self.meters.dsp_cpu_bits.load(Ordering::Relaxed));
            s.dsp_cpu_peak_percent =
                f32::from_bits(self.meters.dsp_cpu_peak_bits.swap(0, Ordering::Relaxed));
            if self.meters.dsp_block_meters_enabled.load(Ordering::Relaxed) {
                s.dsp_block_cpu_percent = self
                    .meters
                    .dsp_block_bits
                    .iter()
                    .map(|b| f32::from_bits(b.load(Ordering::Relaxed)))
                    .collect();
            } else {
                s.dsp_block_cpu_percent.clear();
            }
            s.output_open = self.meters.output_open.load(Ordering::Relaxed);
            s.input_gate_clamping = self.meters.input_gate_clamping.load(Ordering::Relaxed);
            s.model_loaded = self.meters.model_loaded.load(Ordering::Relaxed);
            s.metronome = self.meters.read_metronome();
            s.pitch = self.meters.read_pitch();
            s.tuner_muted = self.meters.tuner_muted.load(Ordering::Relaxed);
            #[cfg(target_os = "ios")]
            if let Some(tel) = crate::mobile_audio::query_ios_session_telemetry() {
                if !tel.active_input_name.is_empty() {
                    s.input_device = Some(tel.active_input_name);
                }
                if !tel.active_output_name.is_empty() {
                    s.output_device = Some(tel.active_output_name);
                }
                let in_is_iface = s
                    .input_device
                    .as_deref()
                    .is_some_and(is_guitar_interface_or_modeler);
                s.input_is_interface = tel.is_usb_audio || tel.output_is_headphones || in_is_iface;
            }
        }
        s
    }

    fn replay_state(&self) -> Result<(), String> {
        // Snapshot live plugin binary states BEFORE dropping standby/running instances so any
        // knobs or internal presets edited inside the native VST3 window survive audio restarts.
        let gui_handles: Vec<(u64, ExternalPluginGuiHandle)> = self
            .plugin_guis
            .lock()
            .ok()
            .map_or_default(|m| m.iter().map(|(&id, g)| (id, g.clone())).collect());
        let mut live_states: HashMap<u64, Vec<u8>> = HashMap::new();
        for (id, gui) in gui_handles {
            if let Ok(bytes) = gui.get_state() {
                live_states.insert(id, bytes);
            }
        }

        let (params, model, ir, pedals, nam_slots, plugins, dsp_block_meters, metronome) = {
            let mut st = self.state.lock().map_err(|_| "lock poisoned")?;
            for spec in &mut st.plugins {
                if let Some(bytes) = live_states.remove(&spec.slot_id) {
                    spec.state_bytes = Some(bytes);
                }
            }
            // Close/drop standby plugin instances before re-initializing them at the live device rate.
            st.standby_plugins.clear();
            (
                st.params,
                st.model_json.clone(),
                st.ir.clone(),
                st.pedals.clone(),
                st.nam_slots.clone(),
                st.plugins.clone(),
                st.dsp_block_meters_enabled,
                st.metronome,
            )
        };
        if let Some(p) = params {
            self.send(RigCommand::Params(p));
        }
        self.send(RigCommand::DspBlockMeters(dsp_block_meters));
        self.send(RigCommand::Metronome(metronome));
        let sr = self.snapshot_status().sample_rate;
        let plugin_sr = if sr > 0 { f64::from(sr) } else { 48_000.0 };
        for (&slot_id, (json, quality)) in &nam_slots {
            if sr > 0
                && let Ok(loaded) =
                    LoadedNamSlot::from_json_with_quality(slot_id, json, plugin_sr, *quality)
            {
                self.send(RigCommand::InstallNamSlot(Box::new(loaded)));
            }
        }
        for spec in &plugins {
            match HostedPlugin::load(spec, plugin_sr) {
                Ok((hosted, _meta)) => {
                    if let Some(gui) = hosted.gui_handle()
                        && let Ok(mut map) = self.plugin_guis.lock()
                    {
                        map.insert(spec.slot_id, gui);
                    }
                    self.send(RigCommand::InstallPlugin(Box::new(hosted)));
                }
                Err(_) => {
                    if let Ok(mut map) = self.plugin_guis.lock() {
                        map.remove(&spec.slot_id);
                    }
                }
            }
        }
        self.install_pedals(&pedals);
        let model_res = self.install_model(
            model.as_ref().map(|(j, _)| j.as_str()),
            model.as_ref().map_or(NamQualityTier::Full, |(_, q)| *q),
            sr,
        );
        let ir_res = self.install_ir(ir.as_ref().map(|(s, sr)| (s.as_slice(), *sr)));
        model_res.and(ir_res)
    }

    fn install_model(
        &self,
        json: Option<&str>,
        quality: NamQualityTier,
        device_sr: u32,
    ) -> Result<(), String> {
        if device_sr == 0 {
            // Not running: the saved JSON is built when streams start and the rate is known.
            return Ok(());
        }
        let loaded = match json {
            Some(j) => Some(Box::new(LoadedModel::from_json_with_quality(
                j,
                f64::from(device_sr),
                quality,
            )?)),
            None => None,
        };
        if let Ok(mut st) = self.status.lock() {
            st.model_sample_rate = loaded
                .as_ref()
                .filter(|m| m.is_resampled())
                .map(|m| m.expected_sample_rate());
            st.resample_ms = if st.model_sample_rate.is_some() {
                BRIDGE_LATENCY_SAMPLES as f64 / f64::from(device_sr) * 1000.0
            } else {
                0.0
            };
        }
        self.send(RigCommand::Model(loaded));
        Ok(())
    }

    fn install_pedals(&self, specs: &[PedalSpec]) {
        let sr = self.snapshot_status().sample_rate;
        if sr == 0 {
            return;
        }
        let chain = PedalChain::build(specs, f64::from(sr));
        if let Ok(mut st) = self.status.lock() {
            st.unsupported_pedals.clone_from(&chain.unknown);
        }
        self.send(RigCommand::Pedals(Box::new(chain)));
    }

    fn install_ir(&self, ir: Option<(&[f32], f64)>) -> Result<(), String> {
        let device_sr = f64::from(self.snapshot_status().sample_rate);
        let conv = match ir {
            Some((samples, sr)) => {
                if device_sr > 0.0 && (sr - device_sr).abs() > 1.0 {
                    // The UI decodes IRs at the running rate; a stale one waits for a resend.
                    return Ok(());
                }
                Some(Box::new(
                    Convolver::new(samples, sr).ok_or("The cabinet IR has no usable audio.")?,
                ))
            }
            None => None,
        };
        self.send(RigCommand::Ir(conv));
        Ok(())
    }

    fn send(&self, cmd: RigCommand) {
        if let Ok(slot) = self.rig_tx.lock()
            && let Some(tx) = slot.as_ref()
        {
            let _ = tx.try_send(cmd);
        }
    }
}

pub struct LiveRigEngine {
    inner: Arc<EngineInner>,
    pitch_worker: Option<thread::JoinHandle<()>>,
}

impl LiveRigEngine {
    pub fn new() -> Self {
        let (owner_tx, owner_rx) = bounded::<OwnerCommand>(8);
        let meters = Arc::new(Meters::default());
        let (garbage_tx, garbage_rx) = bounded::<Garbage>(64);
        let inner = Arc::new(EngineInner {
            owner_tx,
            rig_tx: Mutex::new(None),
            status: Arc::new(Mutex::new(LiveRigStatus::default())),
            meters: Arc::clone(&meters),
            state: Mutex::new(RigState::default()),
            #[cfg_attr(
                not(all(feature = "plugins", not(target_vendor = "apple"))),
                expect(
                    clippy::zero_sized_map_values,
                    reason = "ExternalPluginGuiHandle carries a VST3 handle when plugins are enabled on non-Apple targets"
                )
            )]
            plugin_guis: Mutex::new(HashMap::new()),
            last_start_cfg: Mutex::new(None),
            lifecycle_lock: Mutex::new(()),
            lifecycle_gen: AtomicU64::new(0),
            recovery_in_progress: AtomicBool::new(false),
            external_host_active: AtomicBool::new(false),
            external_host_info: Mutex::new(None),
            handoff_in_progress: Mutex::new(false),
            handoff_cv: Condvar::new(),
            hosted_running: AtomicBool::new(false),
            hosted_output_open: AtomicBool::new(false),
            mic_output_authorized: AtomicBool::new(false),
            garbage_tx: garbage_tx.clone(),
        });
        let pitch_meters = Arc::downgrade(&meters);
        thread::spawn(move || while garbage_rx.recv().is_ok() {});
        let pitch_worker = Some(thread::spawn(move || pitch_worker_loop(&pitch_meters)));
        thread::spawn(move || owner_loop(owner_rx, meters, garbage_tx));
        Self {
            inner,
            pitch_worker,
        }
    }

    /// Real-time-safe check used by an external audio host's input callback to know whether to
    /// forward guitar DI samples into the monitor ring for live rig processing.
    #[must_use]
    pub fn is_monitoring_active(&self) -> bool {
        self.inner.meters.output_open.load(Ordering::Relaxed)
            && !self.inner.meters.meter_only.load(Ordering::Relaxed)
    }

    /// Real-time-safe input peak update from an external audio host so the Global Rig UI meter
    /// stays active while hosted inside an exercise stream.
    pub fn record_external_input_peak(&self, peak: f32) {
        let prev = f32::from_bits(self.inner.meters.input_peak_bits.load(Ordering::Relaxed));
        if peak > prev {
            self.inner
                .meters
                .input_peak_bits
                .store(peak.to_bits(), Ordering::Relaxed);
        }
    }

    /// Closes `LiveRigEngine`'s own hardware streams BEFORE an external audio host opens streams
    /// on the same device, while preserving `RigState` and `running` status so the Global Rig
    /// hands off seamlessly without stream contention or spurious buffer errors.
    pub fn suspend_hardware_for_external_host(&self) -> SuspendedRigRouting {
        self.inner.lifecycle_gen.fetch_add(1, Ordering::AcqRel);
        let _lifecycle = self
            .inner
            .lifecycle_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Ok(mut in_progress) = self.inner.handoff_in_progress.lock() {
            *in_progress = true;
        }
        if self.inner.external_host_active.load(Ordering::Acquire) {
            let prev_info = self
                .inner
                .external_host_info
                .lock()
                .ok()
                .and_then(|mut slot| slot.take());
            if let Ok(mut slot) = self.inner.rig_tx.lock() {
                *slot = None;
            }
            let was_running = self.inner.hosted_running.load(Ordering::Acquire);
            let (input_device, output_device) = if was_running {
                prev_info.map_or_else(
                    || {
                        self.inner
                            .last_start_cfg
                            .lock()
                            .ok()
                            .and_then(|g| {
                                g.as_ref()
                                    .map(|c| (c.input_device.clone(), c.output_device.clone()))
                            })
                            .unwrap_or((None, None))
                    },
                    |info| (info.input_device, info.output_device),
                )
            } else {
                (None, None)
            };
            return SuspendedRigRouting {
                was_running,
                input_device,
                output_device,
            };
        }
        let status = self.inner.snapshot_status();
        let was_running = status.running;
        let was_open = self.inner.meters.output_open.load(Ordering::Relaxed);
        let routing = if was_running {
            SuspendedRigRouting {
                was_running: true,
                input_device: status.input_device,
                output_device: status.output_device,
            }
        } else {
            SuspendedRigRouting::default()
        };
        self.inner
            .hosted_running
            .store(was_running, Ordering::Release);
        self.inner
            .hosted_output_open
            .store(was_running && was_open, Ordering::Release);
        self.inner
            .external_host_active
            .store(true, Ordering::Release);
        if let Ok(mut slot) = self.inner.rig_tx.lock() {
            *slot = None;
        }
        let (reply_tx, reply_rx) = bounded(1);
        if self
            .inner
            .owner_tx
            .send(OwnerCommand::Stop { reply: reply_tx })
            .is_ok()
        {
            let _ = reply_rx.recv();
        }
        self.inner
            .meters
            .stream_failed
            .store(false, Ordering::Relaxed);
        routing
    }

    /// Creates a real-time-safe [`ExternalRigProcessor`] and its paired command sender for an
    /// external audio output callback running at `sample_rate`.
    #[must_use]
    pub fn create_external_processor(
        &self,
        sample_rate: u32,
    ) -> (ExternalRigProcessor, ExternalRigCommandTx) {
        let (tx, rx) = bounded::<RigCommand>(64);
        let processor = ExternalRigProcessor {
            chain: RigChain::new(sample_rate.max(8_000) as f32),
            rig_rx: rx,
            garbage_tx: self.inner.garbage_tx.clone(),
            meters: Arc::clone(&self.inner.meters),
            left: vec![0.0; MAX_BLOCK],
            right: vec![0.0; MAX_BLOCK],
        };
        (processor, ExternalRigCommandTx { tx })
    }

    /// Installs the winning external audio host's command channel, publishes its HAL telemetry,
    /// and replays the full stored `RigState` (NAM model, Cab IR, pedals, params, output gate)
    /// into the hosted `RigChain`.
    pub fn activate_external_host(&self, tx: ExternalRigCommandTx, info: ExternalHostInfo) {
        let _lifecycle = self
            .inner
            .lifecycle_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.inner
            .external_host_active
            .store(true, Ordering::Release);
        if let Ok(mut slot) = self.inner.rig_tx.lock() {
            *slot = Some(tx.tx);
        }
        if let Ok(mut info_slot) = self.inner.external_host_info.lock() {
            *info_slot = Some(info.clone());
        }
        let is_running = self.inner.hosted_running.load(Ordering::Acquire);
        self.inner
            .meters
            .buffer_frames
            .store(info.buffer_frames, Ordering::Relaxed);
        self.inner
            .meters
            .cushion_frames
            .store(info.buffer_frames, Ordering::Relaxed);
        self.inner
            .meters
            .stream_failed
            .store(false, Ordering::Relaxed);
        if let Ok(mut status) = self.inner.status.lock() {
            *status = EngineInner::build_hosted_status(&info, is_running);
        }
        if is_running && !self.inner.meters.meter_only.load(Ordering::Relaxed) {
            if let Err(err) = self.inner.replay_state() {
                eprintln!("LiveRigEngine external host replay warning: {err}");
            }
            let open = self.inner.hosted_output_open.load(Ordering::Acquire);
            let mic_authorized = self.inner.mic_output_authorized.load(Ordering::Acquire);
            self.inner
                .apply_recovery_output_gate(open, info.input_is_interface, mic_authorized);
        }
        if let Ok(mut in_progress) = self.inner.handoff_in_progress.lock() {
            *in_progress = false;
            self.inner.handoff_cv.notify_all();
        }
    }

    /// Releases external host ownership after the exercise engine's hardware streams are closed.
    /// If the Global Rig is still active, seamlessly reopens `LiveRigEngine`'s own streams.
    pub fn detach_external_host(&self) {
        self.inner.lifecycle_gen.fetch_add(1, Ordering::AcqRel);
        let _lifecycle = self
            .inner
            .lifecycle_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if !self
            .inner
            .external_host_active
            .swap(false, Ordering::AcqRel)
        {
            if let Ok(mut in_progress) = self.inner.handoff_in_progress.lock() {
                *in_progress = false;
                self.inner.handoff_cv.notify_all();
            }
            return;
        }
        if let Ok(mut info_slot) = self.inner.external_host_info.lock() {
            *info_slot = None;
        }
        if let Ok(mut slot) = self.inner.rig_tx.lock() {
            *slot = None;
        }
        let should_resume = self.inner.hosted_running.swap(false, Ordering::AcqRel);
        let was_open = self.inner.hosted_output_open.load(Ordering::Acquire);
        let mic_authorized = self.inner.mic_output_authorized.load(Ordering::Acquire);
        if should_resume {
            let cfg = self
                .inner
                .last_start_cfg
                .lock()
                .ok()
                .and_then(|g| g.clone())
                .unwrap_or_else(|| LiveRigStartConfig {
                    input_device: None,
                    output_device: None,
                    buffer_frames: crate::devices::DEFAULT_BUFFER_FRAMES,
                    input_channel: self.inner.meters.input_channel.load(Ordering::Relaxed),
                    output_pair: self.inner.meters.output_pair.load(Ordering::Relaxed),
                    driver: None,
                    meter_only: false,
                });
            match self.inner.start_locked(cfg) {
                Ok(reopened) => {
                    self.inner.apply_recovery_output_gate(
                        was_open,
                        reopened.input_is_interface,
                        mic_authorized,
                    );
                }
                Err(err) => {
                    self.inner.stop_locked(Some(err));
                }
            }
        } else {
            self.inner.stop_locked(None);
        }
        if let Ok(mut in_progress) = self.inner.handoff_in_progress.lock() {
            *in_progress = false;
            self.inner.handoff_cv.notify_all();
        }
    }

    pub fn set_metronome(&self, config: MetronomeConfig) -> Result<(), String> {
        let sanitized = config.sanitized();
        self.inner
            .state
            .lock()
            .map_err(|_| "lock poisoned")?
            .metronome = sanitized;
        self.inner.send(RigCommand::Metronome(sanitized));
        Ok(())
    }

    /// Enables or disables background raw-DI pitch detection for the tuner.
    pub fn set_tuner_active(&self, active: bool) {
        let (lock, cv) = &self.inner.meters.pitch_wake;
        let _guard = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.inner
            .meters
            .tuner_active
            .store(active, Ordering::Release);
        if !active {
            self.inner
                .meters
                .tuner_muted
                .store(false, Ordering::Relaxed);
            self.inner.meters.publish_pitch(None);
            self.inner.meters.publish_poly_snapshot(None);
        }
        cv.notify_all();
    }

    /// Updates polyphonic tuner target frequencies, concert `A4` reference, and mode.
    pub fn configure_tuner(&self, targets: Vec<StringTarget>, a4_hz: f64, mode: TunerMode) {
        if let Ok(mut cfg) = self.inner.meters.tuner_cfg.lock() {
            cfg.targets = targets;
            cfg.a4_hz = a4_hz;
            cfg.mode = mode;
            cfg.revision = cfg.revision.wrapping_add(1);
        }
        let (_, cv) = &self.inner.meters.pitch_wake;
        cv.notify_all();
    }

    /// Mutes or unmutes the wet rig output clicklessly while keeping the pre-gate tuner tap live.
    pub fn set_tuner_mute(&self, muted: bool) {
        self.inner
            .meters
            .tuner_muted
            .store(muted, Ordering::Relaxed);
    }

    /// Returns whether Silent Tune mute is currently active on the live rig.
    #[must_use]
    pub fn is_tuner_muted(&self) -> bool {
        self.inner.meters.tuner_muted.load(Ordering::Relaxed)
    }

    /// Returns the latest polyphonic + chromatic snapshot captured from the live rig's DI tap.
    #[must_use]
    pub fn poly_tuner_snapshot(&self) -> Option<PolyTunerSnapshot> {
        self.inner
            .meters
            .poly_tuner_snapshot
            .lock()
            .ok()
            .and_then(|g| g.clone())
    }

    pub fn start(&self, cfg: LiveRigStartConfig) -> Result<LiveRigStatus, String> {
        // If an external host (e.g. an exercise engine) is mid-handoff between
        // `suspend_hardware_for_external_host` and `activate_external_host`, wait briefly so
        // `start_locked` sees the live host's real sample rate, interface flag, and command channel.
        if let Ok(mut guard) = self.inner.handoff_in_progress.lock() {
            let deadline = Instant::now() + Duration::from_secs(3);
            while *guard {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    break;
                }
                let Ok((next, wait_res)) = self.inner.handoff_cv.wait_timeout(guard, remaining)
                else {
                    break;
                };
                guard = next;
                if wait_res.timed_out() {
                    break;
                }
            }
        }
        self.inner.lifecycle_gen.fetch_add(1, Ordering::AcqRel);
        let _lifecycle = self
            .inner
            .lifecycle_lock
            .lock()
            .map_err(|_| "lock poisoned")?;
        self.inner.start_locked(cfg)
    }

    pub fn stop(&self) {
        self.inner.lifecycle_gen.fetch_add(1, Ordering::AcqRel);
        let _lifecycle = self
            .inner
            .lifecycle_lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        self.inner.stop_locked(None);
    }

    pub fn set_params(&self, params: RigParams) -> Result<(), String> {
        self.inner.state.lock().map_err(|_| "lock poisoned")?.params = Some(params);
        self.inner.send(RigCommand::Params(params));
        Ok(())
    }

    /// Enables or disables per-block DSP load profiling on the audio thread.
    pub fn set_dsp_block_meters_enabled(&self, enabled: bool) -> Result<(), String> {
        self.inner
            .state
            .lock()
            .map_err(|_| "lock poisoned")?
            .dsp_block_meters_enabled = enabled;
        self.inner
            .meters
            .dsp_block_meters_enabled
            .store(enabled, Ordering::Relaxed);
        if !enabled {
            for slot in &self.inner.meters.dsp_block_bits {
                slot.store(0, Ordering::Relaxed);
            }
        }
        self.inner.send(RigCommand::DspBlockMeters(enabled));
        Ok(())
    }

    /// Parses and builds a mono NAM pedal/preamp slot at full quality off the audio thread.
    pub fn load_nam_slot(&self, slot_id: u64, json: Option<String>) -> Result<(), String> {
        self.load_nam_slot_with_quality(slot_id, json, NamQualityTier::Full)
    }

    /// Parses and builds a mono NAM pedal/preamp slot off the audio thread with an A2 quality tier.
    pub fn load_nam_slot_with_quality(
        &self,
        slot_id: u64,
        json: Option<String>,
        quality: NamQualityTier,
    ) -> Result<(), String> {
        let json = json.map(Arc::new);
        {
            let mut st = self.inner.state.lock().map_err(|_| "lock poisoned")?;
            if let Some(ref model_json) = json {
                st.nam_slots
                    .insert(slot_id, (Arc::clone(model_json), quality));
            } else {
                st.nam_slots.remove(&slot_id);
            }
        }
        let sr = self.inner.snapshot_status().sample_rate;
        if sr == 0 {
            return Ok(());
        }
        match json {
            Some(model_json) => {
                let loaded = LoadedNamSlot::from_json_with_quality(
                    slot_id,
                    &model_json,
                    f64::from(sr),
                    quality,
                )?;
                self.inner
                    .send(RigCommand::InstallNamSlot(Box::new(loaded)));
            }
            None => {
                self.inner.send(RigCommand::RemoveNamSlot(slot_id));
            }
        }
        Ok(())
    }

    /// Parses and builds the model on the calling (command) thread at full quality.
    pub fn load_model(&self, json: Option<String>) -> Result<(), String> {
        self.load_model_with_quality(json, NamQualityTier::Full)
    }

    /// Parses and builds the model on the calling (command) thread with an A2 quality tier.
    pub fn load_model_with_quality(
        &self,
        json: Option<String>,
        quality: NamQualityTier,
    ) -> Result<(), String> {
        let json = json.map(Arc::new);
        self.inner
            .state
            .lock()
            .map_err(|_| "lock poisoned")?
            .model_json = json.as_ref().map(|j| (Arc::clone(j), quality));
        let sr = self.inner.snapshot_status().sample_rate;
        self.inner
            .install_model(json.as_deref().map(String::as_str), quality, sr)
    }

    pub fn set_ir(&self, samples: Option<Vec<f32>>, sample_rate: f64) -> Result<(), String> {
        let ir = samples.map(|s| (Arc::new(s), sample_rate));
        self.inner
            .state
            .lock()
            .map_err(|_| "lock poisoned")?
            .ir
            .clone_from(&ir);
        self.inner
            .install_ir(ir.as_ref().map(|(s, sr)| (s.as_slice(), *sr)))
    }

    /// Switches the input channel without restarting the streams.
    pub fn set_input_channel(&self, channel: u32) {
        self.inner
            .meters
            .input_channel
            .store(channel, Ordering::Relaxed);
    }

    /// Switches the stereo output pair (`0` = Out 1–2, `1` = Out 3–4, ...) without restarting.
    pub fn set_output_pair(&self, pair: u32) {
        self.inner.meters.output_pair.store(pair, Ordering::Relaxed);
    }

    /// Queries the OS-level hardware/driver input gain for `device_name` (or the active live input).
    #[must_use]
    pub fn get_os_input_gain(&self, device_name: Option<&str>) -> OsInputGainInfo {
        let active_device = self
            .inner
            .status
            .lock()
            .ok()
            .and_then(|s| s.input_device.clone());
        let target = device_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or(active_device.as_deref());
        let info = query_os_input_gain(target);
        if let Ok(mut status) = self.inner.status.lock()
            && status.running
            && (device_name.is_none() || status.input_device.as_deref() == target)
        {
            status.os_input_gain = Some(info);
        }
        info
    }

    /// Updates the OS-level hardware/driver input gain (`0.0..=1.0`) for `device_name` (or active input).
    pub fn set_os_input_gain(
        &self,
        device_name: Option<&str>,
        scalar: f32,
    ) -> Result<OsInputGainInfo, String> {
        let active_device = self
            .inner
            .status
            .lock()
            .ok()
            .and_then(|s| s.input_device.clone());
        let target = device_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or(active_device.as_deref());
        let updated = set_os_input_gain(target, scalar)?;
        if let Ok(mut status) = self.inner.status.lock()
            && status.running
            && (device_name.is_none() || status.input_device.as_deref() == target)
        {
            status.os_input_gain = Some(updated);
        }
        Ok(updated)
    }

    /// Builds the pedal chain on the calling (command) thread, then hands it to audio.
    pub fn set_pedals(&self, specs: Vec<PedalSpec>) -> Result<(), String> {
        let active_nam_slots: std::collections::HashSet<u64> = specs
            .iter()
            .filter_map(|s| {
                if s.kind == "nam" {
                    let raw = s.params.get("slotId").copied().unwrap_or(0.0);
                    let id = raw.round().max(0.0) as u64;
                    (id > 0).then_some(id)
                } else {
                    None
                }
            })
            .collect();
        let stale_nam_slots: Vec<u64> = {
            let mut st = self.inner.state.lock().map_err(|_| "lock poisoned")?;
            st.pedals.clone_from(&specs);
            let stale: Vec<u64> = st
                .nam_slots
                .keys()
                .copied()
                .filter(|id| !active_nam_slots.contains(id))
                .collect();
            for id in &stale {
                st.nam_slots.remove(id);
            }
            stale
        };
        self.inner.install_pedals(&specs);
        for id in stale_nam_slots {
            self.inner.send(RigCommand::RemoveNamSlot(id));
        }
        Ok(())
    }

    /// Loads and initializes an external VST3/AU plugin off the audio thread, installs it into
    /// the live rig (if running), and returns its discovered parameters and factory presets.
    pub fn load_external_plugin(
        &self,
        spec: ExternalPluginSpec,
    ) -> Result<ExternalPluginMeta, String> {
        let sr = self.inner.snapshot_status().sample_rate;
        let load_sr = if sr > 0 { f64::from(sr) } else { 48_000.0 };
        let (hosted, meta) = HostedPlugin::load(&spec, load_sr)?;
        if let Some(gui) = hosted.gui_handle()
            && let Ok(mut map) = self.inner.plugin_guis.lock()
        {
            map.insert(spec.slot_id, gui);
        }
        let slot_id = spec.slot_id;
        {
            let mut st = self.inner.state.lock().map_err(|_| "lock poisoned")?;
            if let Some(existing) = st.plugins.iter_mut().find(|p| p.slot_id == slot_id) {
                *existing = spec;
            } else {
                st.plugins.push(spec);
            }
            if sr == 0 {
                st.standby_plugins.insert(slot_id, Box::new(hosted));
                return Ok(meta);
            }
        }
        self.inner.send(RigCommand::InstallPlugin(Box::new(hosted)));
        Ok(meta)
    }

    /// Opens (or brings to front) the native editor UI window for a hosted plugin slot.
    pub fn open_external_plugin_ui(&self, slot_id: u64) -> Result<(), String> {
        let handle = self
            .inner
            .plugin_guis
            .lock()
            .map_err(|_| "lock poisoned")?
            .get(&slot_id)
            .cloned()
            .ok_or_else(|| "Plugin UI is not available for this slot yet.".to_string())?;
        handle.open()
    }

    /// Closes the native editor UI window for a hosted plugin slot if open.
    pub fn close_external_plugin_ui(&self, slot_id: u64) {
        if let Ok(map) = self.inner.plugin_guis.lock()
            && let Some(handle) = map.get(&slot_id)
        {
            handle.close();
        }
    }

    /// Returns `true` if the native editor UI window for `slot_id` is currently open.
    #[must_use]
    pub fn is_external_plugin_ui_open(&self, slot_id: u64) -> bool {
        self.inner
            .plugin_guis
            .lock()
            .ok()
            .and_then(|map| map.get(&slot_id).map(ExternalPluginGuiHandle::is_open))
            .unwrap_or(false)
    }

    /// Drains normalized parameter edits made inside open native VST3 editor windows for all slots
    /// and updates the saved replay state so audio restarts preserve them.
    #[must_use]
    pub fn drain_external_plugin_param_updates(&self) -> Vec<(u64, Vec<(usize, f32)>)> {
        let mut out = Vec::new();
        if let Ok(map) = self.inner.plugin_guis.lock() {
            for (&slot_id, handle) in map.iter() {
                let updates = handle.drain_param_updates();
                if !updates.is_empty() {
                    out.push((slot_id, updates));
                }
            }
        }
        if !out.is_empty()
            && let Ok(mut st) = self.inner.state.lock()
        {
            for (slot_id, updates) in &out {
                if let Some(spec) = st.plugins.iter_mut().find(|p| p.slot_id == *slot_id) {
                    for &(idx, val) in updates {
                        if let Some(entry) = spec.params.iter_mut().find(|(i, _)| *i == idx) {
                            entry.1 = val;
                        } else {
                            spec.params.push((idx, val));
                        }
                    }
                }
            }
        }
        out
    }

    /// Snapshots a hosted plugin's full binary state (component + controller) for preset saving.
    #[must_use]
    pub fn snapshot_external_plugin_state(&self, slot_id: u64) -> Option<Vec<u8>> {
        let handle = self
            .inner
            .plugin_guis
            .lock()
            .ok()
            .and_then(|map| map.get(&slot_id).cloned())?;
        handle.get_state().ok()
    }

    /// Removes a hosted external plugin slot from the rig (dropping it off the audio thread).
    pub fn remove_external_plugin(&self, slot_id: u64) -> Result<(), String> {
        if let Ok(mut map) = self.inner.plugin_guis.lock()
            && let Some(gui) = map.remove(&slot_id)
        {
            gui.close();
        }
        {
            let mut st = self.inner.state.lock().map_err(|_| "lock poisoned")?;
            st.plugins.retain(|p| p.slot_id != slot_id);
            st.standby_plugins.remove(&slot_id);
        }
        self.inner.send(RigCommand::RemovePlugin(slot_id));
        Ok(())
    }

    /// Updates a single normalized (`0.0..=1.0`) parameter on a hosted external plugin in real time.
    pub fn set_external_plugin_param(
        &self,
        slot_id: u64,
        param_index: usize,
        value: f32,
    ) -> Result<(), String> {
        let clamped = value.clamp(0.0, 1.0);
        {
            let mut st = self.inner.state.lock().map_err(|_| "lock poisoned")?;
            if let Some(spec) = st.plugins.iter_mut().find(|p| p.slot_id == slot_id) {
                spec.state_bytes = None;
                if let Some(entry) = spec.params.iter_mut().find(|(idx, _)| *idx == param_index) {
                    entry.1 = clamped;
                } else {
                    spec.params.push((param_index, clamped));
                }
            }
            if let Some(standby) = st.standby_plugins.get_mut(&slot_id) {
                standby.set_parameter(param_index, clamped);
            }
        }
        self.inner.send(RigCommand::PluginParam {
            slot_id,
            param_index,
            value: clamped,
        });
        Ok(())
    }

    /// Loads a factory preset on a hosted external plugin.
    pub fn load_external_plugin_preset(
        &self,
        slot_id: u64,
        preset_number: i32,
    ) -> Result<(), String> {
        {
            let mut st = self.inner.state.lock().map_err(|_| "lock poisoned")?;
            if let Some(spec) = st.plugins.iter_mut().find(|p| p.slot_id == slot_id) {
                spec.state_bytes = None;
                spec.preset_number = Some(preset_number);
                spec.params.clear();
            }
            if let Some(standby) = st.standby_plugins.get_mut(&slot_id) {
                standby.load_preset(preset_number);
            }
        }
        self.inner.send(RigCommand::PluginPreset {
            slot_id,
            preset_number,
        });
        Ok(())
    }

    pub fn set_output_open(&self, open: bool) {
        self.inner.set_output_open(open);
    }

    /// Reconciles cached running status and restart config when the mobile OS audio route changes
    /// (e.g., iOS switches output from iRig USB to iPhone Speakers in Control Center or Settings).
    pub fn sync_mobile_route(
        &self,
        active_input: Option<&str>,
        active_output: Option<&str>,
        is_usb_audio: bool,
        output_is_headphones: bool,
    ) {
        let next_input = active_input
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let next_output = active_output
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        if let Ok(mut status) = self.inner.status.lock()
            && status.running
        {
            if let Some(ref in_name) = next_input {
                status.input_device = Some(in_name.clone());
            }
            if let Some(ref out_name) = next_output {
                status.output_device = Some(out_name.clone());
            }
            let in_is_iface = status
                .input_device
                .as_deref()
                .is_some_and(is_guitar_interface_or_modeler);
            status.input_is_interface = is_usb_audio || output_is_headphones || in_is_iface;
        }

        if let Ok(mut saved) = self.inner.last_start_cfg.lock()
            && let Some(cfg) = saved.as_mut()
            && let Some(out_name) = next_output
        {
            cfg.output_device = Some(out_name);
        }
    }

    /// Starts lock-free 24-bit WAV recording tapped directly off the active rig audio stream.
    pub fn start_recording(
        &self,
        wet_path: std::path::PathBuf,
        dry_path: Option<std::path::PathBuf>,
    ) -> Result<u32, String> {
        let st = self.inner.snapshot_status();
        if !st.running || st.sample_rate == 0 {
            return Err("Start the live rig before recording.".to_string());
        }
        if self.inner.meters.meter_only.load(Ordering::Acquire) {
            return Err("Live rig is in silent meter-only mode.".to_string());
        }
        self.inner.meters.recorder.start(RigRecordingConfig {
            wet_path,
            dry_path,
            sample_rate: st.sample_rate,
        })?;
        Ok(st.sample_rate)
    }

    /// Stops recording, finalizes the 24-bit WAV file(s), and returns duration + waveform peaks.
    pub fn stop_recording(&self) -> Result<RigRecordingResult, String> {
        self.inner.meters.recorder.stop()
    }

    /// Discards any in-progress recording and removes its partial WAV file(s).
    pub fn discard_recording(&self) {
        self.inner.meters.recorder.discard();
    }

    /// Snapshots live recording status, elapsed time, peaks, and scrolling waveform bars.
    pub fn recording_status(&self) -> RigRecordingStatus {
        self.inner.meters.recorder.status()
    }

    /// Enables a real-time stereo wet PCM tap off the active live rig for desktop recording.
    pub fn enable_wet_tap(&self) -> Result<(Arc<SampleRing>, u32, u32), String> {
        let st = self.inner.snapshot_status();
        if !st.running || st.sample_rate == 0 {
            return Err(
                "Enable the live rig in Rig Builder before recording from the Live Rig."
                    .to_string(),
            );
        }
        if self.inner.meters.meter_only.load(Ordering::Acquire) {
            return Err("Live rig is currently in silent meter-only mode.".to_string());
        }
        let ring = self.inner.meters.recorder.enable_wet_tap();
        Ok((ring, st.sample_rate, st.buffer_frames.max(64)))
    }

    /// Disables the real-time stereo wet PCM tap.
    pub fn disable_wet_tap(&self) {
        self.inner.meters.recorder.disable_wet_tap();
    }

    pub fn status(&self) -> LiveRigStatus {
        let s = self.inner.snapshot_status();
        if s.running
            && !self.inner.external_host_active.load(Ordering::Acquire)
            && self
                .inner
                .meters
                .stream_failed
                .swap(false, Ordering::AcqRel)
        {
            self.spawn_stream_recovery(s.buffer_frames);
        }
        s
    }

    fn spawn_stream_recovery(&self, current_buffer_frames: u32) {
        if self
            .inner
            .recovery_in_progress
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let inner = Arc::clone(&self.inner);
        let expected_gen = inner.lifecycle_gen.load(Ordering::Acquire);

        thread::spawn(move || {
            let _lifecycle = inner
                .lifecycle_lock
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if inner.lifecycle_gen.load(Ordering::Acquire) != expected_gen {
                inner.recovery_in_progress.store(false, Ordering::Release);
                return;
            }
            let was_output_open = inner.meters.output_open.load(Ordering::Relaxed);
            let mic_output_authorized = inner.mic_output_authorized.load(Ordering::Acquire);
            let err_detail = inner
                .meters
                .last_stream_error
                .lock()
                .ok()
                .and_then(|mut g| g.take());
            let saved_cfg = inner.last_start_cfg.lock().ok().and_then(|g| g.clone());

            if let (Some(mut cfg), Some(next_buf)) =
                (saved_cfg, next_safer_buffer_frames(current_buffer_frames))
            {
                eprintln!(
                    "live rig stream unstable at {current_buffer_frames} frames; \
                     reopening at {next_buf} frames"
                );
                cfg.buffer_frames = next_buf;
                match inner.start_locked(cfg) {
                    Ok(reopened) => {
                        if inner.lifecycle_gen.load(Ordering::Acquire) == expected_gen {
                            inner.apply_recovery_output_gate(
                                was_output_open,
                                reopened.input_is_interface,
                                mic_output_authorized,
                            );
                        }
                    }
                    Err(err) => {
                        inner.stop_locked(Some(format!(
                            "Audio stream became unstable at {current_buffer_frames} frames and \
                             could not reopen at {next_buf} frames: {err}"
                        )));
                    }
                }
            } else {
                let msg = err_detail.unwrap_or_else(|| {
                    "Audio stream became unstable and stopped. Try selecting a larger buffer or \
                     different audio device."
                        .to_string()
                });
                inner.stop_locked(Some(msg));
            }
            inner.recovery_in_progress.store(false, Ordering::Release);
        });
    }
}

impl Default for LiveRigEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for LiveRigEngine {
    fn drop(&mut self) {
        self.stop();
        {
            let (lock, cv) = &self.inner.meters.pitch_wake;
            let mut shutdown = lock
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            *shutdown = true;
            cv.notify_all();
        }
        if let Some(handle) = self.pitch_worker.take() {
            let _ = handle.join();
        }
    }
}

fn pitch_worker_loop(weak_meters: &Weak<Meters>) {
    let mut drain_buf: Vec<f32> = Vec::with_capacity(4096);
    let mut tuner = PolyTuner::new(48_000.0);
    let mut applied_rev: u64 = 0;

    while let Some(meters) = weak_meters.upgrade() {
        let (lock, cv) = &meters.pitch_wake;
        {
            let mut shutdown = lock
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            while !*shutdown && !meters.tuner_active.load(Ordering::Acquire) {
                meters.pitch_ring.skip(meters.pitch_ring.len());
                meters.publish_pitch(None);
                meters.publish_poly_snapshot(None);
                tuner.reset();
                shutdown = cv
                    .wait(shutdown)
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
            }
            if *shutdown {
                meters.pitch_worker_exited.store(true, Ordering::Release);
                return;
            }
        }

        let sr = meters.tuner_sample_rate.load(Ordering::Acquire);
        if sr < 8_000 {
            meters.pitch_ring.skip(meters.pitch_ring.len());
            meters.publish_pitch(None);
            meters.publish_poly_snapshot(None);
            let shutdown = lock
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if *shutdown {
                meters.pitch_worker_exited.store(true, Ordering::Release);
                return;
            }
            if meters.tuner_active.load(Ordering::Acquire) {
                let _ = cv.wait_timeout(shutdown, Duration::from_millis(35));
            }
            continue;
        }

        tuner.set_sample_rate(f64::from(sr));
        if let Ok(cfg) = meters.tuner_cfg.lock()
            && cfg.revision != applied_rev
        {
            tuner.configure(&cfg.targets, cfg.a4_hz, cfg.mode);
            applied_rev = cfg.revision;
        }

        drain_buf.clear();
        while drain_buf.len() < 4096 {
            let Some(s) = meters.pitch_ring.pop() else {
                break;
            };
            drain_buf.push(s);
        }

        if !drain_buf.is_empty()
            && let Some(snap) = tuner.push_samples(&drain_buf)
        {
            let mono_ev = snap.mono.map(|m| NativePitchEvent {
                midi_note: m.midi_note,
                frequency: m.frequency,
                cents: m.cents,
                clarity: m.clarity,
            });
            meters.publish_pitch(mono_ev);
            meters.publish_poly_snapshot(Some(snap.clone()));
        }

        let shutdown = lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if *shutdown {
            meters.pitch_worker_exited.store(true, Ordering::Release);
            return;
        }
        if meters.tuner_active.load(Ordering::Acquire) {
            let _ = cv.wait_timeout(shutdown, Duration::from_millis(12));
        }
    }
}

fn owner_loop(rx: Receiver<OwnerCommand>, meters: Arc<Meters>, garbage_tx: Sender<Garbage>) {
    #[cfg(target_os = "windows")]
    let _com = super::wasapi::ComGuard::init_mta();
    let mut running: Option<Running> = None;
    while let Ok(cmd) = rx.recv() {
        match cmd {
            OwnerCommand::Stop { reply } => {
                drop(running.take());
                let _ = reply.send(());
            }
            OwnerCommand::Start { cfg, reply } => {
                drop(running.take());
                match open_rig_streams(&cfg, &meters, garbage_tx.clone()) {
                    Ok((streams, status, rig_tx)) => {
                        running = Some(streams);
                        let _ = reply.send(Ok((status, rig_tx)));
                    }
                    Err(e) => {
                        let _ = reply.send(Err(e));
                    }
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn open_rig_streams(
    cfg: &LiveRigStartConfig,
    meters: &Arc<Meters>,
    garbage_tx: Sender<Garbage>,
) -> Result<(Running, LiveRigStatus, Sender<RigCommand>), String> {
    let driver = cfg.driver.as_deref().unwrap_or("auto");
    if driver == "wasapi" {
        let (streams, status, rig_tx) = open_wasapi_rig_streams(cfg, meters, garbage_tx)?;
        return Ok((Running::Wasapi(streams), status, rig_tx));
    }
    if let Some(asio_name) = driver.strip_prefix("asio:") {
        let (stream, status, rig_tx) =
            try_open_asio_rig_stream(cfg, Some(asio_name), meters, garbage_tx)?;
        return Ok((Running::Asio(stream), status, rig_tx));
    }
    // Auto: prefer native full-duplex ASIO when a matching hardware driver is connected (zero ring
    // cushion, 48 kHz native clock, ~3–5 ms round-trip); fall back seamlessly to low-latency WASAPI.
    match try_open_asio_rig_stream(cfg, None, meters, garbage_tx.clone()) {
        Ok((stream, status, rig_tx)) => return Ok((Running::Asio(stream), status, rig_tx)),
        Err(asio_err) => {
            eprintln!("live rig ASIO unavailable ({asio_err}); falling back to WASAPI");
        }
    }
    let (streams, status, rig_tx) = open_wasapi_rig_streams(cfg, meters, garbage_tx)?;
    Ok((Running::Wasapi(streams), status, rig_tx))
}

#[cfg(not(target_os = "windows"))]
fn open_rig_streams(
    cfg: &LiveRigStartConfig,
    meters: &Arc<Meters>,
    garbage_tx: Sender<Garbage>,
) -> Result<(Running, LiveRigStatus, Sender<RigCommand>), String> {
    let mobile_session = crate::mobile_audio::configure_low_latency_session(
        crate::mobile_audio::MobileAudioSessionConfig {
            preferred_input_name: cfg.input_device.as_deref(),
            sample_rate: 48_000,
            buffer_frames: cfg.buffer_frames.clamp(16, 1024),
        },
    )?;

    #[cfg(target_os = "ios")]
    match try_open_ios_remoteio_stream(cfg, &mobile_session, meters, garbage_tx.clone()) {
        Ok((stream, status, rig_tx)) => return Ok((Running::IosRemoteIo(stream), status, rig_tx)),
        Err(remote_err) => {
            eprintln!("iOS full-duplex RemoteIO unavailable ({remote_err}); falling back to cpal");
        }
    }

    #[cfg(target_os = "macos")]
    match try_open_macos_coreaudio_stream(cfg, meters, garbage_tx.clone()) {
        Ok((stream, status, rig_tx)) => {
            return Ok((Running::MacosCoreAudio(stream), status, rig_tx));
        }
        Err(hal_err) => {
            eprintln!(
                "macOS full-duplex CoreAudio HAL unavailable ({hal_err}); falling back to cpal"
            );
        }
    }

    let host = cpal::default_host();
    let input = select_device(
        host.input_devices().map_err(|e| e.to_string())?,
        cfg.input_device.as_deref(),
        host.default_input_device(),
    )
    .ok_or_else(|| format!("No {} audio input found.", native_driver_name()))?;
    let output = select_device(
        host.output_devices().map_err(|e| e.to_string())?,
        cfg.output_device.as_deref(),
        host.default_output_device(),
    )
    .ok_or_else(|| format!("No {} audio output found.", native_driver_name()))?;
    let raw_in_name = input
        .description()
        .map_or_else(|_| "Input".into(), |d| d.name().to_string());
    let raw_out_name = output
        .description()
        .map_or_else(|_| "Output".into(), |d| d.name().to_string());
    let in_name = if !mobile_session.active_input_name.is_empty()
        && raw_in_name.eq_ignore_ascii_case("Default Device")
    {
        mobile_session.active_input_name
    } else {
        raw_in_name
    };
    let out_name = if !mobile_session.active_output_name.is_empty()
        && raw_out_name.eq_ignore_ascii_case("Default Device")
    {
        mobile_session.active_output_name
    } else {
        raw_out_name
    };

    let mut in_spec = resolve_stream_spec(&input, true, cfg.buffer_frames)?;
    let mut out_spec = resolve_stream_spec(&output, false, cfg.buffer_frames)?;
    // Run at whatever rate the interface is set to; never re-clock it for the whole system.
    if let Some(rate) = device_nominal_sample_rate(&in_name) {
        in_spec.config.sample_rate = rate;
    }
    if let Some(rate) = device_nominal_sample_rate(&out_name) {
        out_spec.config.sample_rate = rate;
    }
    let sr = in_spec.config.sample_rate;
    if out_spec.config.sample_rate != sr {
        #[cfg(target_os = "macos")]
        let hint = " (Audio MIDI Setup on macOS)";
        #[cfg(not(target_os = "macos"))]
        let hint = "";
        return Err(format!(
            "{in_name} runs at {:.1} kHz but {out_name} runs at {:.1} kHz. Set both to the same \
             rate{hint}, or use the same device for input and output.",
            f64::from(sr) / 1000.0,
            f64::from(out_spec.config.sample_rate) / 1000.0
        ));
    }

    let initial_frames = in_spec
        .effective_buffer_frames
        .max(out_spec.effective_buffer_frames);
    let initial_buf_size = match (in_spec.config.buffer_size, out_spec.config.buffer_size) {
        (cpal::BufferSize::Default, _) | (_, cpal::BufferSize::Default) => {
            cpal::BufferSize::Default
        }
        _ => cpal::BufferSize::Fixed(initial_frames),
    };
    let candidates = buffer_fallback_candidates(initial_buf_size, initial_frames);

    let mobile_safe_output = mobile_session.is_usb_audio || mobile_session.output_is_headphones;
    let mut last_err = String::from("Could not open audio streams.");
    for (buf_size, buffer_frames) in candidates {
        match try_open_stream_pair(
            &input,
            &output,
            &in_name,
            &out_name,
            &in_spec,
            &out_spec,
            buf_size,
            buffer_frames,
            mobile_safe_output,
            cfg,
            meters,
            garbage_tx.clone(),
        ) {
            Ok(result) => return Ok(result),
            Err(err) => {
                eprintln!("live rig failed at {buf_size:?}: {err}");
                last_err = err;
            }
        }
    }

    Err(last_err)
}

#[cfg(not(target_os = "windows"))]
#[expect(
    clippy::too_many_arguments,
    reason = "Coordinates input/output device specs, buffer candidate, and shared meters during stream startup"
)]
fn try_open_stream_pair(
    input: &cpal::Device,
    output: &cpal::Device,
    in_name: &str,
    out_name: &str,
    in_spec: &crate::devices::ResolvedStreamSpec,
    out_spec: &crate::devices::ResolvedStreamSpec,
    buf_size: cpal::BufferSize,
    buffer_frames: u32,
    mobile_safe_output: bool,
    cfg: &LiveRigStartConfig,
    meters: &Arc<Meters>,
    garbage_tx: Sender<Garbage>,
) -> Result<(Running, LiveRigStatus, Sender<RigCommand>), String> {
    let sr = in_spec.config.sample_rate;
    let in_cfg = StreamConfig {
        buffer_size: buf_size,
        ..in_spec.config
    };
    let out_cfg = StreamConfig {
        buffer_size: buf_size,
        ..out_spec.config
    };
    let policy = DriftPolicy::for_buffer(buffer_frames as usize);
    let ring = SampleRing::new((policy.ceiling * 4).max(16_384));

    reset_meters_for_start(meters, buffer_frames, policy.target as u32, cfg);

    let (rig_tx, rig_rx) = bounded::<RigCommand>(32);
    let input_stream = build_input(
        input,
        &in_cfg,
        in_spec.sample_format,
        Arc::clone(&ring),
        Arc::clone(meters),
    )?;
    let output_stream = build_output(
        output,
        &out_cfg,
        out_spec.sample_format,
        OutputState {
            ring,
            policy,
            chain: RigChain::new(sr as f32),
            rig_rx,
            garbage_tx,
            meters: Arc::clone(meters),
            started: false,
            rendered: 0,
            // The first callbacks after opening a device often arrive unevenly.
            warmup_frames: u64::from(sr) / 2,
            left: vec![0.0; MAX_BLOCK],
            right: vec![0.0; MAX_BLOCK],
            dry_scratch: vec![0.0; MAX_BLOCK],
        },
    )?;
    input_stream
        .play()
        .map_err(|e| format!("Could not start {in_name}: {e}"))?;
    output_stream
        .play()
        .map_err(|e| format!("Could not start {out_name}: {e}"))?;

    let hal = query_hal_latency(
        in_name,
        out_name,
        sr,
        buffer_frames,
        in_cfg.channels,
        out_cfg.channels,
    );
    let in_selection =
        crate::device_catalog::device_selection_id(input).unwrap_or_else(|| in_name.to_string());
    let out_selection =
        crate::device_catalog::device_selection_id(output).unwrap_or_else(|| out_name.to_string());
    let output_stream_latency_ms =
        ((f64::from(hal.output_stream_latency_frames) / f64::from(sr.max(1))) * 1000.0 * 100.0)
            .round()
            / 100.0;
    let status = LiveRigStatus {
        running: true,
        driver_id: "native".into(),
        input_is_interface: mobile_safe_output || is_cpal_input_audio_interface(input, in_name),
        input_device: Some(in_selection),
        output_device: Some(out_selection),
        sample_rate: sr,
        buffer_frames,
        input_channels: in_cfg.channels,
        output_channels: out_cfg.channels,
        hardware_latency_ms: hal.round_trip_hardware_ms,
        input_hardware_latency_ms: hal.input_total_ms,
        output_hardware_latency_ms: hal.output_total_ms,
        output_stream_latency_ms,
        ..LiveRigStatus::default()
    };
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    let running = Running::Cpal {
        _input: input_stream,
        _output: output_stream,
    };
    #[cfg(not(any(target_os = "ios", target_os = "macos")))]
    let running = Running {
        _input: input_stream,
        _output: output_stream,
    };
    Ok((running, status, rig_tx))
}

#[cfg(not(target_os = "windows"))]
pub(super) fn reset_meters_for_start(
    meters: &Meters,
    buffer_frames: u32,
    cushion_target: u32,
    cfg: &LiveRigStartConfig,
) {
    meters.underruns.store(0, Ordering::Relaxed);
    meters.stream_errors.store(0, Ordering::Relaxed);
    meters.stream_failed.store(false, Ordering::Relaxed);
    if let Ok(mut slot) = meters.last_stream_error.lock() {
        *slot = None;
    }
    meters.buffer_frames.store(buffer_frames, Ordering::Relaxed);
    meters
        .observed_in_frames
        .store(buffer_frames, Ordering::Relaxed);
    meters
        .cushion_frames
        .store(cushion_target, Ordering::Relaxed);
    meters.input_peak_bits.store(0, Ordering::Relaxed);
    meters.output_open.store(false, Ordering::Relaxed);
    meters.input_gate_clamping.store(false, Ordering::Relaxed);
    meters.model_loaded.store(false, Ordering::Relaxed);
    meters
        .input_channel
        .store(cfg.input_channel, Ordering::Relaxed);
    meters.output_pair.store(cfg.output_pair, Ordering::Relaxed);
}

#[cfg(not(target_os = "windows"))]
fn build_input(
    device: &cpal::Device,
    config: &StreamConfig,
    format: SampleFormat,
    ring: Arc<SampleRing>,
    meters: Arc<Meters>,
) -> Result<Stream, String> {
    macro_rules! typed {
        ($t:ty) => {
            build_input_typed::<$t>(device, config, ring, meters)
        };
    }
    match format {
        SampleFormat::F32 => typed!(f32),
        SampleFormat::I32 => typed!(i32),
        SampleFormat::I16 => typed!(i16),
        SampleFormat::U16 => typed!(u16),
        other => Err(format!("Unsupported input sample format: {other:?}")),
    }
}

#[cfg(not(target_os = "windows"))]
fn build_input_typed<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    ring: Arc<SampleRing>,
    meters: Arc<Meters>,
) -> Result<Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels.max(1) as usize;
    let err_meters = Arc::clone(&meters);
    device
        .build_input_stream(
            *config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                let frames = (data.len() / channels) as u32;
                if frames > 0 {
                    meters.observed_in_frames.store(frames, Ordering::Relaxed);
                }
                let ch = (meters.input_channel.load(Ordering::Relaxed) as usize).min(channels - 1);
                let mut peak = 0.0f32;
                for raw in data.chunks_exact(channels) {
                    let x = raw[ch].to_sample::<f32>();
                    peak = peak.max(x.abs());
                    ring.push(x);
                }
                let prev = f32::from_bits(meters.input_peak_bits.load(Ordering::Relaxed));
                if peak > prev {
                    meters
                        .input_peak_bits
                        .store(peak.to_bits(), Ordering::Relaxed);
                }
            },
            move |err| record_stream_error(&err_meters, "input", &err),
            None,
        )
        .map_err(|e| format!("Could not open the audio input: {e}"))
}

pub(super) struct OutputState {
    pub(super) ring: Arc<SampleRing>,
    pub(super) policy: DriftPolicy,
    pub(super) chain: RigChain,
    pub(super) rig_rx: Receiver<RigCommand>,
    pub(super) garbage_tx: Sender<Garbage>,
    pub(super) meters: Arc<Meters>,
    pub(super) started: bool,
    /// Frames rendered since the streams opened; early hiccups don't grow the cushion.
    pub(super) rendered: u64,
    pub(super) warmup_frames: u64,
    pub(super) left: Vec<f32>,
    pub(super) right: Vec<f32>,
    pub(super) dry_scratch: Vec<f32>,
}

pub(super) fn apply_rig_command(
    chain: &mut RigChain,
    meters: &Meters,
    garbage_tx: &Sender<Garbage>,
    cmd: RigCommand,
) {
    match cmd {
        RigCommand::Params(p) => chain.set_params(p),
        RigCommand::OutputOpen(open) => chain.set_output_open(open),
        RigCommand::DspBlockMeters(enabled) => {
            meters
                .dsp_block_meters_enabled
                .store(enabled, Ordering::Relaxed);
            chain.set_block_meters_enabled(enabled);
        }
        RigCommand::Metronome(m) => chain.set_metronome(m),
        RigCommand::Model(m) => {
            meters.model_loaded.store(m.is_some(), Ordering::Relaxed);
            if let Some(old) = chain.set_model(m) {
                retire(garbage_tx, Garbage::Model(old));
            }
        }
        RigCommand::Ir(ir) => {
            if let Some(old) = chain.set_ir(ir) {
                retire(garbage_tx, Garbage::Ir(old));
            }
        }
        RigCommand::Pedals(p) => {
            if let Some(displaced) = chain.set_pedals(p) {
                retire(garbage_tx, Garbage::Pedals(displaced));
            }
        }
        RigCommand::InstallNamSlot(slot) => {
            if let Some(old) = chain.install_nam_slot(slot) {
                retire(garbage_tx, Garbage::NamSlot(old));
            }
        }
        RigCommand::RemoveNamSlot(slot_id) => {
            if let Some(old) = chain.remove_nam_slot(slot_id) {
                retire(garbage_tx, Garbage::NamSlot(old));
            }
        }
        RigCommand::InstallPlugin(plugin) => {
            if let Some(old) = chain.install_plugin(plugin) {
                retire(garbage_tx, Garbage::Plugin(old));
            }
        }
        RigCommand::RemovePlugin(slot_id) => {
            if let Some(old) = chain.remove_plugin(slot_id) {
                retire(garbage_tx, Garbage::Plugin(old));
            }
        }
        RigCommand::PluginParam {
            slot_id,
            param_index,
            value,
        } => chain.set_plugin_param(slot_id, param_index, value),
        RigCommand::PluginPreset {
            slot_id,
            preset_number,
        } => chain.load_plugin_preset(slot_id, preset_number),
    }
}

impl OutputState {
    pub(super) fn apply_commands(&mut self) {
        while let Ok(cmd) = self.rig_rx.try_recv() {
            apply_rig_command(&mut self.chain, &self.meters, &self.garbage_tx, cmd);
        }
    }

    /// Fills `n` samples from the ring and runs the rig over them into `left` / `right`.
    pub(super) fn render(&mut self, n: usize) {
        let in_frames = self.meters.observed_in_frames.load(Ordering::Relaxed) as usize;
        let actual_block = n.max(in_frames);
        if self.policy.adapt_buffer(actual_block) {
            self.meters
                .buffer_frames
                .store(actual_block as u32, Ordering::Relaxed);
            self.meters
                .cushion_frames
                .store(self.policy.target as u32, Ordering::Relaxed);
        }
        let fill = self.ring.len();
        if !self.started {
            if fill < self.policy.target.max(n) {
                self.left[..n].iter_mut().for_each(|s| *s = 0.0);
                self.right[..n].iter_mut().for_each(|s| *s = 0.0);
                return;
            }
            self.started = true;
        }
        self.ring.skip(self.policy.excess_for_block(fill, n));
        let mut short = false;
        for s in &mut self.left[..n] {
            *s = self.ring.pop().unwrap_or_else(|| {
                short = true;
                0.0
            });
        }
        self.rendered += n as u64;
        if short {
            self.meters.underruns.fetch_add(1, Ordering::Relaxed);
            // Re-buffer instead of crackling sample by sample; after warm-up, with more cushion.
            if self.rendered > self.warmup_frames {
                self.policy = self.policy.grown();
                self.meters
                    .cushion_frames
                    .store(self.policy.target as u32, Ordering::Relaxed);
            }
            self.started = false;
        }
        if self.meters.meter_only.load(Ordering::Relaxed) {
            self.left[..n].fill(0.0);
            self.right[..n].fill(0.0);
            return;
        }
        self.meters.push_pitch_samples(&self.left[..n]);
        let recording = self.meters.recorder.is_active();
        if recording {
            self.dry_scratch[..n].copy_from_slice(&self.left[..n]);
        }
        let sr = self.chain.sample_rate();
        let (mute_start, mute_end) = self.meters.apply_tuner_mute_input(&mut self.left[..n], sr);
        let t0 = Instant::now();
        self.chain
            .process_stereo(&mut self.left[..n], &mut self.right[..n]);
        Meters::apply_tuner_mute_output(
            mute_start,
            mute_end,
            &mut self.left[..n],
            &mut self.right[..n],
        );
        if recording {
            self.meters.recorder.push_block(
                &self.dry_scratch[..n],
                &self.left[..n],
                &self.right[..n],
            );
        }
        self.meters.record_dsp_load(t0.elapsed(), n, sr);
        self.meters
            .record_block_loads(self.chain.block_secs(), n, sr);
        self.meters
            .input_gate_clamping
            .store(self.chain.is_input_gate_clamping(), Ordering::Relaxed);
        self.meters.publish_metronome(self.chain.metronome_status());
        if let Some(old) = self.chain.take_retired_pedals() {
            retire(&self.garbage_tx, Garbage::Pedals(old));
        }
    }
}

/// Hands a replaced object to the drop thread. If that queue is somehow full, leak it rather than
/// free memory on the audio thread.
pub(super) fn retire(tx: &Sender<Garbage>, item: Garbage) {
    if let Err(TrySendError::Full(item) | TrySendError::Disconnected(item)) = tx.try_send(item) {
        #[expect(
            clippy::mem_forget,
            reason = "Intentional leak on full garbage queue to avoid freeing memory on the real-time audio thread"
        )]
        std::mem::forget(item);
    }
}

#[cfg(not(target_os = "windows"))]
fn build_output(
    device: &cpal::Device,
    config: &StreamConfig,
    format: SampleFormat,
    state: OutputState,
) -> Result<Stream, String> {
    macro_rules! typed {
        ($t:ty) => {
            build_output_typed::<$t>(device, config, state)
        };
    }
    match format {
        SampleFormat::F32 => typed!(f32),
        SampleFormat::I32 => typed!(i32),
        SampleFormat::I16 => typed!(i16),
        SampleFormat::U16 => typed!(u16),
        other => Err(format!("Unsupported output sample format: {other:?}")),
    }
}

#[cfg(not(target_os = "windows"))]
fn build_output_typed<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    mut state: OutputState,
) -> Result<Stream, String>
where
    T: cpal::SizedSample + cpal::FromSample<f32>,
{
    let channels = config.channels.max(1) as usize;
    let err_meters = Arc::clone(&state.meters);
    device
        .build_output_stream(
            *config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                let silence = T::from_sample(0.0f32);
                state.apply_commands();
                for frames in data.chunks_mut(channels * MAX_BLOCK) {
                    let n = frames.len() / channels;
                    state.render(n);
                    let pair = state.meters.output_pair.load(Ordering::Relaxed) as usize;
                    let left_ch = (pair * 2).min(channels.saturating_sub(1));
                    let right_ch = (left_ch + 1).min(channels.saturating_sub(1));
                    for ((frame, &l), &r) in frames
                        .chunks_exact_mut(channels)
                        .zip(&state.left)
                        .zip(&state.right)
                    {
                        frame.fill(silence);
                        if channels == 1 {
                            frame[0] = T::from_sample(f32::midpoint(l, r));
                        } else {
                            frame[left_ch] = T::from_sample(l);
                            frame[right_ch] = T::from_sample(r);
                        }
                    }
                }
            },
            move |err| record_stream_error(&err_meters, "output", &err),
            None,
        )
        .map_err(|e| format!("Could not open the audio output: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn record_stream_error_flags_fatal_and_xrun_storms() {
        let meters = Meters::default();
        let xrun_err = cpal::Error::with_message(cpal::ErrorKind::Xrun, "ALSA XRUN");
        for _ in 0..(INSTABILITY_ERROR_THRESHOLD - 1) {
            record_stream_error(&meters, "output", &xrun_err);
            assert!(!meters.stream_failed.load(Ordering::Acquire));
        }
        record_stream_error(&meters, "output", &xrun_err);
        assert!(meters.stream_failed.load(Ordering::Acquire));
        assert_eq!(
            meters.underruns.load(Ordering::Relaxed),
            INSTABILITY_ERROR_THRESHOLD
        );

        let fatal_meters = Meters::default();
        let fatal_err =
            cpal::Error::with_message(cpal::ErrorKind::DeviceNotAvailable, "disconnected");
        record_stream_error(&fatal_meters, "input", &fatal_err);
        assert!(fatal_meters.stream_failed.load(Ordering::Acquire));
        assert!(
            fatal_meters
                .last_stream_error
                .lock()
                .expect("lock")
                .as_deref()
                .is_some_and(|m| m.contains("input"))
        );

        let info_meters = Meters::default();
        let info_err =
            cpal::Error::with_message(cpal::ErrorKind::RealtimeDenied, "RT priority unavailable");
        record_stream_error(&info_meters, "output", &info_err);
        assert!(!info_meters.stream_failed.load(Ordering::Acquire));
        assert_eq!(info_meters.underruns.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn stop_advances_lifecycle_generation_and_clears_last_start_config() {
        let engine = LiveRigEngine::new();
        let gen0 = engine.inner.lifecycle_gen.load(Ordering::Acquire);
        *engine.inner.last_start_cfg.lock().expect("lock") = Some(LiveRigStartConfig {
            input_device: None,
            output_device: None,
            buffer_frames: 128,
            input_channel: 0,
            output_pair: 0,
            driver: None,
            meter_only: false,
        });
        engine.stop();
        assert!(engine.inner.lifecycle_gen.load(Ordering::Acquire) > gen0);
        assert!(engine.inner.last_start_cfg.lock().expect("lock").is_none());
    }

    /// Opens this machine's real devices with the output kept closed (silent).
    /// Run with `cargo test --release -- --ignored live_rig_smoke --nocapture`.
    #[test]
    #[ignore = "Hardware smoke test requiring live audio devices; run with --ignored"]
    fn live_rig_smoke_on_real_devices() {
        let engine = LiveRigEngine::new();
        let models =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../public/nam/models/5153.nam");
        engine.set_params(RigParams::default()).unwrap();
        let pedal = |kind: &str, position: &str| PedalSpec {
            kind: kind.into(),
            position: position.into(),
            params: HashMap::default(),
            voicing: crate::rig::pedals::RigVoicing::Guitar,
        };
        engine
            .set_pedals(vec![
                pedal("ts808", "pre"),
                pedal("delay", "post"),
                pedal("reverb", "post"),
            ])
            .unwrap();
        engine
            .load_model(Some(std::fs::read_to_string(models).unwrap()))
            .unwrap();
        let status = engine
            .start(LiveRigStartConfig {
                input_device: None,
                output_device: None,
                buffer_frames: 64,
                input_channel: 0,
                output_pair: 0,
                driver: None,
                meter_only: false,
            })
            .expect("start");
        println!("started: {status:?}");
        thread::sleep(Duration::from_secs(3));
        let after = engine.status();
        println!("after 3 s: {after:?}");
        assert!(after.running && after.model_loaded && !after.output_open);
        assert!(after.underruns <= 2, "underruns {}", after.underruns);
        engine.stop();
        assert!(!engine.status().running);
    }

    /// Restarts at each buffer size while running, as the UI's Buffer setting does; output kept
    /// closed (silent). `cargo test --release -- --ignored live_rig_buffer_sizes --nocapture`
    #[test]
    #[ignore = "Hardware smoke test requiring live audio devices; run with --ignored"]
    fn live_rig_buffer_sizes_on_real_devices() {
        let engine = LiveRigEngine::new();
        let models =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../public/nam/models/5153.nam");
        engine.set_params(RigParams::default()).unwrap();
        engine
            .load_model(Some(std::fs::read_to_string(models).unwrap()))
            .unwrap();
        engine
            .set_pedals(vec![PedalSpec {
                kind: "reverb".into(),
                position: "post".into(),
                params: HashMap::default(),
                voicing: crate::rig::pedals::RigVoicing::Guitar,
            }])
            .unwrap();
        for frames in [64u32, 32, 16, 8, 128, 256] {
            let started = engine
                .start(LiveRigStartConfig {
                    input_device: None,
                    output_device: None,
                    buffer_frames: frames,
                    input_channel: 0,
                    output_pair: 0,
                    driver: None,
                    meter_only: false,
                })
                .expect("start");
            thread::sleep(Duration::from_secs(2));
            let s = engine.status();
            println!(
                "requested {frames:3}: running at {:3} frames, ~{:.1} ms, model {}, underruns {}",
                s.buffer_frames, s.latency_ms, s.model_loaded, s.underruns
            );
            assert!(
                s.underruns <= 2,
                "settles after at most a couple of underruns"
            );
            assert_eq!(started.buffer_frames, s.buffer_frames);
            assert!(s.running && s.model_loaded, "rig state survives a restart");
        }
        engine.stop();
    }

    #[test]
    fn external_host_runs_rig_chain_without_hardware_contention_and_handles_live_start_stop() {
        let engine = LiveRigEngine::new();
        let params = RigParams {
            nam_enabled: false,
            input_gate_db: -90.0,
            volume: 0.9,
            ..RigParams::default()
        };
        engine.set_params(params).expect("set params");
        engine
            .set_pedals(vec![PedalSpec {
                kind: "overdrive".into(),
                position: "pre".into(),
                params: HashMap::from([("drive".into(), 0.9), ("level".into(), 0.8)]),
                voicing: crate::rig::pedals::RigVoicing::Guitar,
            }])
            .expect("set pedals");

        // Exercise engine suspends hardware and attaches an inline ExternalRigProcessor.
        let idle_routing = engine.suspend_hardware_for_external_host();
        assert_eq!(idle_routing, SuspendedRigRouting::default());
        let (_first_processor, tx) = engine.create_external_processor(48_000);
        engine.activate_external_host(
            tx,
            ExternalHostInfo {
                input_device: Some("iRig USB".into()),
                output_device: Some("iRig USB".into()),
                input_is_interface: true,
                sample_rate: 48_000,
                buffer_frames: 128,
                input_channels: 1,
                output_channels: 2,
                hardware_latency_ms: 8.5,
            },
        );

        // Calling start() while externally hosted succeeds without opening duplicate streams.
        let started = engine
            .start(LiveRigStartConfig {
                input_device: Some("iRig USB".into()),
                output_device: Some("iRig USB".into()),
                buffer_frames: 128,
                input_channel: 0,
                output_pair: 0,
                driver: None,
                meter_only: false,
            })
            .expect("hosted start should succeed without hardware conflict");
        assert!(started.running);
        assert_eq!(started.sample_rate, 48_000);
        assert_eq!(started.buffer_frames, 128);
        assert!(started.input_is_interface);

        // Re-suspending while hosted returns the active input/output devices so another
        // exercise transition preserves the guitarist's headphones/interface routing.
        let re_suspended = engine.suspend_hardware_for_external_host();
        assert_eq!(
            re_suspended,
            SuspendedRigRouting {
                was_running: true,
                input_device: Some("iRig USB".into()),
                output_device: Some("iRig USB".into()),
            }
        );
        let (mut processor, tx) = engine.create_external_processor(48_000);
        engine.activate_external_host(
            tx,
            ExternalHostInfo {
                input_device: Some("iRig USB".into()),
                output_device: Some("iRig USB".into()),
                input_is_interface: true,
                sample_rate: 48_000,
                buffer_frames: 128,
                input_channels: 1,
                output_channels: 2,
                hardware_latency_ms: 8.5,
            },
        );

        engine.set_output_open(true);
        assert!(engine.is_monitoring_active());
        processor.apply_commands();
        assert!(processor.is_active());

        // Process enough blocks for the 30ms output gate to open and produce overdrive audio.
        let mut dry = [0.0_f32; 256];
        for (i, s) in dry.iter_mut().enumerate() {
            *s = (i as f32 * 0.15).sin() * 0.25;
        }
        let mut peak = 0.0_f32;
        for _ in 0..12 {
            let (left, right) = processor.process_mono_block(&dry);
            assert_eq!(left.len(), dry.len());
            assert_eq!(right.len(), dry.len());
            for (&l, &r) in left.iter().zip(right.iter()) {
                assert!(l.is_finite() && r.is_finite());
                peak = peak.max(l.abs()).max(r.abs());
            }
        }
        assert!(peak > 0.05, "expected non-silent rig output, got {peak}");

        // Bypassing Global Rig mid-exercise mutes the hosted RigChain cleanly.
        engine.stop();
        processor.apply_commands();
        assert!(!processor.is_active());
        assert!(!engine.status().running);

        // Detaching while stopped leaves LiveRigEngine cleanly idle.
        engine.detach_external_host();
        assert!(!engine.status().running);
    }

    #[test]
    fn concurrent_start_during_external_host_handoff_waits_for_real_host_telemetry() {
        let engine = Arc::new(LiveRigEngine::new());
        engine.suspend_hardware_for_external_host();

        let start_engine = Arc::clone(&engine);
        let handle = thread::spawn(move || {
            start_engine.start(LiveRigStartConfig {
                input_device: Some("iRig USB".into()),
                output_device: Some("iRig USB".into()),
                buffer_frames: 64,
                input_channel: 0,
                output_pair: 0,
                driver: None,
                meter_only: false,
            })
        });

        // Simulate hardware stream setup taking ~25ms before activate_external_host completes.
        thread::sleep(Duration::from_millis(25));
        let (mut processor, tx) = engine.create_external_processor(48_000);
        engine.activate_external_host(
            tx,
            ExternalHostInfo {
                input_device: Some("iRig USB".into()),
                output_device: Some("iRig USB".into()),
                input_is_interface: true,
                sample_rate: 48_000,
                buffer_frames: 64,
                input_channels: 1,
                output_channels: 2,
                hardware_latency_ms: 4.5,
            },
        );

        let started = handle
            .join()
            .expect("join start thread")
            .expect("start should complete with activated external host telemetry");
        assert!(started.running);
        assert_eq!(started.sample_rate, 48_000);
        assert!(started.input_is_interface);

        // Configure a high-gain overdrive pedal and verify the hosted output is distinctly wet
        // (not clean dry passthrough).
        engine
            .set_params(RigParams {
                nam_enabled: false,
                input_gate_db: -90.0,
                volume: 0.9,
                ..RigParams::default()
            })
            .expect("set params");
        engine
            .set_pedals(vec![PedalSpec {
                kind: "overdrive".into(),
                position: "pre".into(),
                params: HashMap::from([("drive".into(), 1.0), ("level".into(), 0.9)]),
                voicing: crate::rig::pedals::RigVoicing::Guitar,
            }])
            .expect("set pedals");
        engine.set_output_open(true);
        processor.apply_commands();
        assert!(processor.is_active());

        let mut dry = [0.0_f32; 256];
        for (i, s) in dry.iter_mut().enumerate() {
            *s = (i as f32 * 0.12).sin() * 0.35;
        }
        let mut last_left = vec![0.0_f32; dry.len()];
        for _ in 0..16 {
            let (left, _) = processor.process_mono_block(&dry);
            last_left.copy_from_slice(left);
        }
        let max_diff = last_left
            .iter()
            .zip(dry.iter())
            .map(|(w, d)| (w - d).abs())
            .fold(0.0_f32, f32::max);
        assert!(
            max_diff > 0.05,
            "expected processed rig tone distinct from clean dry input, got max_diff={max_diff}"
        );

        engine.stop();
        engine.detach_external_host();
    }

    #[test]
    fn pitch_worker_wakes_on_tuner_active_and_exits_cleanly_on_drop() {
        let engine = LiveRigEngine::new();
        let meters = Arc::clone(&engine.inner.meters);
        meters.tuner_sample_rate.store(48_000, Ordering::Release);
        assert!(!meters.pitch_worker_exited.load(Ordering::Acquire));
        assert!(meters.read_pitch().is_none());

        // Waking the parked worker immediately enables pitch detection.
        engine.set_tuner_active(true);
        let wave: Vec<f32> = (0..4096)
            .map(|i| {
                let t = i as f32 / 48_000.0;
                0.2 * (std::f32::consts::TAU * 110.0 * t).sin()
            })
            .collect();
        meters.push_pitch_samples(&wave);

        let deadline = Instant::now() + Duration::from_secs(1);
        let mut detected = None;
        while Instant::now() < deadline {
            if let Some(ev) = meters.read_pitch() {
                detected = Some(ev);
                break;
            }
            thread::sleep(Duration::from_millis(5));
        }
        let pitch = detected
            .expect("parked pitch_worker should wake immediately on set_tuner_active(true)");
        assert_eq!(pitch.midi_note, 45, "expected A2 (110 Hz)");

        // Deactivating clears pitch and re-parks the worker cleanly.
        engine.set_tuner_active(false);
        assert!(meters.read_pitch().is_none());
        thread::sleep(Duration::from_millis(20));
        assert!(!meters.pitch_worker_exited.load(Ordering::Acquire));

        // Dropping while parked must wake and join pitch_worker promptly.
        let drop_start = Instant::now();
        drop(engine);
        assert!(drop_start.elapsed() < Duration::from_millis(500));
        assert!(meters.pitch_worker_exited.load(Ordering::Acquire));

        // Dropping while tuner_active is true must also wake and join promptly.
        let active_engine = LiveRigEngine::new();
        let active_meters = Arc::clone(&active_engine.inner.meters);
        active_engine.set_tuner_active(true);
        let active_drop_start = Instant::now();
        drop(active_engine);
        assert!(active_drop_start.elapsed() < Duration::from_millis(500));
        assert!(active_meters.pitch_worker_exited.load(Ordering::Acquire));
    }

    #[test]
    fn sync_mobile_route_reconciles_running_status_and_saved_output_from_irig_to_speaker() {
        let engine = LiveRigEngine::new();
        {
            let mut status = engine.inner.status.lock().expect("status lock");
            status.running = true;
            status.input_device = Some("iRig USB".to_string());
            status.output_device = Some("iRig USB".to_string());
            status.input_is_interface = true;
        }
        {
            let mut saved = engine.inner.last_start_cfg.lock().expect("cfg lock");
            *saved = Some(LiveRigStartConfig {
                input_device: Some("iRig USB".to_string()),
                output_device: Some("iRig USB".to_string()),
                buffer_frames: 32,
                input_channel: 0,
                output_pair: 0,
                driver: None,
                meter_only: false,
            });
        }

        engine.sync_mobile_route(Some("iPhone Microphone"), Some("Speaker"), false, false);

        let updated = engine.status();
        assert_eq!(updated.input_device.as_deref(), Some("iPhone Microphone"));
        assert_eq!(updated.output_device.as_deref(), Some("Speaker"));
        assert!(!updated.input_is_interface);

        // Generic class-compliant USB interface without known guitar brand keyword still sets input_is_interface.
        engine.sync_mobile_route(Some("USB Audio CODEC"), Some("Speaker"), true, false);
        let usb_updated = engine.status();
        assert_eq!(usb_updated.input_device.as_deref(), Some("USB Audio CODEC"));
        assert!(usb_updated.input_is_interface);

        let saved_out = engine
            .inner
            .last_start_cfg
            .lock()
            .expect("cfg lock")
            .as_ref()
            .and_then(|c| c.output_device.clone());
        assert_eq!(saved_out.as_deref(), Some("Speaker"));
    }

    #[test]
    fn recovery_output_gate_keeps_output_closed_when_interface_falls_back_to_mic() {
        assert!(should_reopen_output_after_recovery(true, true, false));
        assert!(!should_reopen_output_after_recovery(true, false, false));
        assert!(should_reopen_output_after_recovery(true, false, true));
        assert!(!should_reopen_output_after_recovery(false, true, false));
        assert!(!should_reopen_output_after_recovery(false, false, true));

        let engine = LiveRigEngine::new();
        {
            let mut st = engine.inner.status.lock().expect("status lock");
            st.running = true;
            st.input_is_interface = true;
        }
        // Auto-opening output for a USB interface does NOT grant mic authorization.
        engine.set_output_open(true);
        assert!(engine.inner.meters.output_open.load(Ordering::Relaxed));
        assert!(!engine.inner.mic_output_authorized.load(Ordering::Acquire));

        // If recovery reopens onto a non-interface mic, output must remain closed.
        let reopened_open = engine.inner.apply_recovery_output_gate(
            true,
            false,
            engine.inner.mic_output_authorized.load(Ordering::Acquire),
        );
        assert!(!reopened_open);
        assert!(!engine.inner.meters.output_open.load(Ordering::Relaxed));

        // Explicitly opening output while running on a non-interface mic authorizes mic recovery.
        {
            let mut st = engine.inner.status.lock().expect("status lock");
            st.running = true;
            st.input_is_interface = false;
        }
        engine.set_output_open(true);
        assert!(engine.inner.mic_output_authorized.load(Ordering::Acquire));
        let authorized_reopen = engine.inner.apply_recovery_output_gate(
            true,
            false,
            engine.inner.mic_output_authorized.load(Ordering::Acquire),
        );
        assert!(authorized_reopen);
        assert!(engine.inner.meters.output_open.load(Ordering::Relaxed));

        engine.stop();
        assert!(!engine.inner.mic_output_authorized.load(Ordering::Acquire));
    }

    #[test]
    fn set_pedals_prunes_stale_nam_slots_from_replay_state() {
        let engine = LiveRigEngine::new();
        engine
            .load_nam_slot(1, Some("{\"fake\":1}".to_string()))
            .expect("load slot 1");
        engine
            .load_nam_slot(2, Some("{\"fake\":2}".to_string()))
            .expect("load slot 2");
        {
            let st = engine.inner.state.lock().expect("state lock");
            assert!(st.nam_slots.contains_key(&1));
            assert!(st.nam_slots.contains_key(&2));
        }

        let mut params = HashMap::new();
        params.insert("slotId".to_string(), 2.0);
        engine
            .set_pedals(vec![PedalSpec {
                kind: "nam".to_string(),
                position: "pre".to_string(),
                params,
                voicing: crate::rig::pedals::RigVoicing::Guitar,
            }])
            .expect("set pedals with slot 2 only");
        {
            let st = engine.inner.state.lock().expect("state lock");
            assert!(!st.nam_slots.contains_key(&1));
            assert!(st.nam_slots.contains_key(&2));
        }

        engine.set_pedals(Vec::new()).expect("clear pedals");
        let st = engine.inner.state.lock().expect("state lock");
        assert!(st.nam_slots.is_empty());
    }
}
