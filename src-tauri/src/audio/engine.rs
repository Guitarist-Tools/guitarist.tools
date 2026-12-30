use std::path::Path;
use std::sync::atomic::{
    AtomicBool, AtomicI32, AtomicU8, AtomicU32, AtomicU64, AtomicUsize, Ordering,
};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, SampleFormat, Stream, StreamConfig};
use crossbeam_channel::{Receiver, Sender, bounded};
use rig_core::devices::is_cpal_input_audio_interface;
use rig_core::metronome::ClickSound;
use rig_core::rig::chain::MAX_BLOCK;
use rig_core::rig::engine::{
    ExternalHostInfo, ExternalRigCommandTx, ExternalRigProcessor, LiveRigEngine,
};
use rig_core::rig::ring::SampleRing;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::audio::clock::{now_secs, stream_instant_to_secs};
use crate::audio::devices::{
    buffer_fallback_candidates, next_safer_buffer_frames, resolve_stream_spec, select_device,
};
pub use rig_core::device_catalog::AudioDeviceCatalog as AudioDeviceList;

/// Number of `cpal` stream errors (e.g. ALSA XRUNs) on a single running stream before
/// automatically stepping up to the next safer buffer size.
const STREAM_ERROR_RECOVERY_THRESHOLD: u32 = 6;
const DIAG_CHUNK_FRAMES: usize = 256;
const DIAG_CHUNK_POOL_SIZE: usize = 32;

#[derive(Clone)]
struct DiagBufferPool {
    tx: Sender<Vec<[f32; 4]>>,
    rx: Receiver<Vec<[f32; 4]>>,
}

impl DiagBufferPool {
    fn new() -> Self {
        let (tx, rx) = bounded::<Vec<[f32; 4]>>(DIAG_CHUNK_POOL_SIZE);
        for _ in 0..DIAG_CHUNK_POOL_SIZE {
            let _ = tx.try_send(Vec::with_capacity(DIAG_CHUNK_FRAMES));
        }
        Self { tx, rx }
    }
}

struct SynchronizedStreams {
    input: Stream,
    output: Stream,
    effective_frames: u32,
    rx: Receiver<AudioEvent>,
    rig_tx: ExternalRigCommandTx,
    diag_recycle_tx: Sender<Vec<[f32; 4]>>,
}

struct InputStreamDeps {
    params: Arc<SharedParams>,
    tx: Sender<AudioEvent>,
    monitor_ring: Arc<SampleRing>,
    live_rig: Arc<LiveRigEngine>,
    diag_pool: DiagBufferPool,
}
use crate::audio::diagnostics::{
    DetectorTracePoint, DiagnosticRecorder, RhythmDiagnosticConfig, RhythmDiagnosticSummary,
};
use crate::audio::dsp::{
    ChannelSelect, ClickVoice, GuitarMonitorDrain, OnsetDetector, OnsetProfile,
    click_tier_for_slot, soft_limit_monitor, summarize_latency_ms, write_stereo_monitor_frame,
    write_stereo_pair_frame,
};
use crate::audio::hal::{
    HalLatencyReport, device_nominal_sample_rate, native_driver_name, query_hal_latency,
};
use crate::audio::loopback::LoopbackTestResult;
use crate::audio::pitch::{NativePitchEvent, YinScratch, detect_pitch_with_min_freq_scratch};
use tuner_dsp::{PolyTuner, PolyTunerSnapshot, StringTarget, TunerMode};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStartConfig {
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    pub buffer_frames: u32,
    pub channel_mode: String,
    pub bpm: u32,
    pub threshold: f32,
    pub sound_type: String,
    pub accent_sound: Option<String>,
    pub fine_trim_ms: f64,
    #[serde(default)]
    pub click_subdivision: Option<String>,
    /// Complete 4/4 Studio cycle. Empty restores the legacy subdivision.
    #[serde(default)]
    pub click_pulses: Option<Vec<u8>>,
    #[serde(default)]
    pub pitch_window_ms: Option<u32>,
    #[serde(default)]
    pub min_pitch_hz: Option<f32>,
    #[serde(default)]
    pub onset_profile: Option<String>,
    /// Optional dry guitar passthrough into the stereo headphone output (defaults to `false`).
    #[serde(default)]
    pub monitor_enabled: Option<bool>,
    /// Linear gain for guitar headphone monitoring (`0.0..=2.0`, defaults to `1.0`).
    #[serde(default)]
    pub monitor_gain: Option<f32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineParamPatch {
    pub bpm: Option<u32>,
    pub threshold: Option<f32>,
    pub channel_mode: Option<String>,
    pub sound_type: Option<String>,
    pub accent_sound: Option<String>,
    pub fine_trim_ms: Option<f64>,
    pub click_subdivision: Option<String>,
    /// Complete 4/4 Studio cycle. Empty restores the legacy subdivision.
    #[serde(default)]
    pub click_pulses: Option<Vec<u8>>,
    #[serde(default)]
    pub pitch_window_ms: Option<u32>,
    #[serde(default)]
    pub min_pitch_hz: Option<f32>,
    #[serde(default)]
    pub onset_profile: Option<String>,
    #[serde(default)]
    pub monitor_enabled: Option<bool>,
    #[serde(default)]
    pub monitor_gain: Option<f32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFrameEvent {
    pub rms: f32,
    pub peak: f32,
    pub channel_peaks: [f32; 4],
    pub audio_time: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAttackEvent {
    pub audio_time: f64,
    pub raw_audio_time: f64,
    pub strength: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStepEvent {
    pub slot_in_bar: u32,
    pub bar_index: u32,
    pub audio_time: f64,
    pub bar_start_time: f64,
    pub bar_duration_sec: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatusSnapshot {
    pub running: bool,
    pub metronome_playing: bool,
    pub channel_mode: String,
    pub fine_trim_ms: f64,
    pub monitor_enabled: bool,
    pub monitor_gain: f32,
    pub hal: Option<HalLatencyReport>,
}

enum AudioEvent {
    Frame(NativeFrameEvent),
    Attack(NativeAttackEvent),
    Step(NativeStepEvent),
    Pitch(Option<NativePitchEvent>),
    PolyTuner(Box<PolyTunerSnapshot>),
    LoopbackEmit(f64),
    LoopbackArrive(f64),
    DiagAudio(Vec<[f32; 4]>),
    DiagTrace(DetectorTracePoint),
    StreamError { is_fatal: bool, message: String },
}

// The grading grid remains at sixteen slots. The native clock also has to
// represent triplets, dotted notes and user-edited pulses between those slots.
const TICKS_PER_BAR: u32 = 96;
const TICKS_PER_SLOT: u32 = TICKS_PER_BAR / 16;
// Dotted notes repeat after at most three bars. Accents every five beats
// have the longest independent period in 4/4.
const MAX_CYCLE_TICKS: usize = 15 * TICKS_PER_BAR as usize;

struct ClickCycleBank {
    bars: AtomicU32,
    ticks: [AtomicU8; MAX_CYCLE_TICKS],
}

impl ClickCycleBank {
    const fn new() -> Self {
        Self {
            bars: AtomicU32::new(0),
            ticks: [const { AtomicU8::new(0) }; MAX_CYCLE_TICKS],
        }
    }
}

struct ClickCycle {
    banks: [ClickCycleBank; 2],
    active: AtomicUsize,
    writer: Mutex<()>,
}

impl ClickCycle {
    const fn new() -> Self {
        Self {
            banks: [ClickCycleBank::new(), ClickCycleBank::new()],
            active: AtomicUsize::new(0),
            writer: Mutex::new(()),
        }
    }

    fn set(&self, pulses: &[u8]) {
        if pulses.len() > MAX_CYCLE_TICKS
            || !pulses.len().is_multiple_of(TICKS_PER_BAR as usize)
            || pulses.iter().any(|&value| value > 3)
        {
            return;
        }
        let Ok(_guard) = self.writer.lock() else {
            return;
        };
        let next = 1 - (self.active.load(Ordering::Relaxed) & 1);
        let bank = &self.banks[next];
        for (dst, &value) in bank.ticks.iter().zip(pulses) {
            dst.store(value, Ordering::Relaxed);
        }
        let bars = u32::try_from(pulses.len() / TICKS_PER_BAR as usize).unwrap_or(0);
        bank.bars.store(bars, Ordering::Relaxed);
        self.active.store(next, Ordering::Release);
    }

    fn tier(&self, bar: u32, tick: u32, subdivision: u8) -> Option<u8> {
        let bank = &self.banks[self.active.load(Ordering::Acquire) & 1];
        let bars = bank.bars.load(Ordering::Relaxed);
        if bars == 0 {
            return grade_slot(tick).and_then(|slot| click_tier_for_slot(slot, subdivision));
        }
        let index = (bar % bars) * TICKS_PER_BAR + tick;
        // 0 = silent. The other values encode the existing three ClickVoice tiers.
        bank.ticks
            .get(index as usize)?
            .load(Ordering::Relaxed)
            .checked_sub(1)
    }
}

#[derive(Default)]
struct RhythmClock {
    samples_left: f64,
    tick: u32,
    bar: u32,
}

impl RhythmClock {
    fn advance(&mut self, samples_per_tick: f64) -> Option<(u32, u32)> {
        if self.samples_left > 0.0 {
            self.samples_left -= 1.0;
            return None;
        }
        self.samples_left += samples_per_tick - 1.0;
        let position = (self.bar, self.tick);
        self.tick += 1;
        if self.tick == TICKS_PER_BAR {
            self.tick = 0;
            self.bar = self.bar.wrapping_add(1);
        }
        Some(position)
    }
}

fn grade_slot(tick: u32) -> Option<u32> {
    tick.is_multiple_of(TICKS_PER_SLOT)
        .then_some(tick / TICKS_PER_SLOT)
}

struct SharedParams {
    metronome_playing: AtomicBool,
    reopening: AtomicBool,
    bpm: AtomicU32,
    threshold_milli: AtomicU32,
    channel_mode_code: AtomicU8, // 0=auto, 1=ch1-2, 2=ch3-4, 3=ch1, 4=ch2, 5=ch3, 6=ch4
    sound_kind: AtomicU8,        // ClickSound::as_code()
    accent_sound_kind: AtomicU8,
    click_cycle: ClickCycle,
    click_subdivision_code: AtomicU8, // 0=1/2, 1=1/4, 2=1/8, 3=1/16
    fine_trim_micros: AtomicI32,
    min_debounce_ms: AtomicU32,
    loopback_trigger_seq: AtomicU32,
    loopback_active: AtomicBool,
    diag_recording: AtomicBool,
    /// Extra hardware latency (`input_dev` + `input_stream`) in microseconds for capture timestamping.
    input_hw_latency_us: AtomicU64,
    /// Extra hardware latency (`output_dev` + `output_stream`) in microseconds for playback timestamping.
    output_hw_latency_us: AtomicU64,
    /// Dynamic pitch analysis window length in milliseconds (`60..=125`).
    pitch_win_ms: AtomicU32,
    /// Minimum tracked pitch in tenths of a Hz (`200..=1200`, i.e. `20.0..=120.0 Hz`).
    min_pitch_deci_hz: AtomicU32,
    /// Onset detection profile (`0` = Guitar, `1` = Bass).
    onset_profile_code: AtomicU8,
    /// Dry guitar headphone monitoring toggle (defaults to `false` to prevent feedback/doubling).
    monitor_enabled: AtomicBool,
    /// Dry guitar headphone monitoring gain in thousandths (`0..=2000`, i.e. `0.0..=2.0`).
    monitor_gain_milli: AtomicU32,
    /// Polyphonic tuner tracking active flag and latest configuration.
    poly_tuner_active: AtomicBool,
    poly_tuner_cfg: Mutex<AudioPolyTunerConfig>,
}

#[derive(Debug, Clone)]
struct AudioPolyTunerConfig {
    targets: Vec<StringTarget>,
    a4_hz: f64,
    mode: TunerMode,
    revision: u64,
}

impl Default for AudioPolyTunerConfig {
    fn default() -> Self {
        Self {
            targets: tuner_dsp::default_guitar_targets(),
            a4_hz: 440.0,
            mode: TunerMode::Auto,
            revision: 0,
        }
    }
}

impl SharedParams {
    fn new() -> Self {
        Self {
            metronome_playing: AtomicBool::new(false),
            reopening: AtomicBool::new(false),
            bpm: AtomicU32::new(135),
            threshold_milli: AtomicU32::new(45),
            channel_mode_code: AtomicU8::new(0), // Default Auto (works on any 1–8ch interface/modeler)
            sound_kind: AtomicU8::new(ClickSound::Wood.as_code()),
            accent_sound_kind: AtomicU8::new(ClickSound::Wood.as_code()),
            click_cycle: ClickCycle::new(),
            click_subdivision_code: AtomicU8::new(1), // Default 1/4 quarter notes
            fine_trim_micros: AtomicI32::new(0),
            min_debounce_ms: AtomicU32::new(45),
            loopback_trigger_seq: AtomicU32::new(0),
            loopback_active: AtomicBool::new(false),
            diag_recording: AtomicBool::new(false),
            input_hw_latency_us: AtomicU64::new(0),
            output_hw_latency_us: AtomicU64::new(0),
            pitch_win_ms: AtomicU32::new(80),
            min_pitch_deci_hz: AtomicU32::new(300),
            onset_profile_code: AtomicU8::new(0),
            monitor_enabled: AtomicBool::new(false),
            monitor_gain_milli: AtomicU32::new(1000),
            poly_tuner_active: AtomicBool::new(false),
            poly_tuner_cfg: Mutex::new(AudioPolyTunerConfig::default()),
        }
    }

    fn set_monitor_gain(&self, gain: f32) {
        if gain.is_finite() {
            let milli = (gain.clamp(0.0, 2.0) * 1000.0).round() as u32;
            self.monitor_gain_milli.store(milli, Ordering::Relaxed);
        }
    }

    fn monitor_gain(&self) -> f32 {
        self.monitor_gain_milli.load(Ordering::Relaxed) as f32 / 1000.0
    }

    fn set_pitch_window_ms(&self, ms: u32) {
        self.pitch_win_ms
            .store(ms.clamp(60, 125), Ordering::Relaxed);
    }

    fn set_min_pitch_hz(&self, hz: f32) {
        if hz.is_finite() {
            let deci = (hz.clamp(20.0, 120.0) * 10.0).round() as u32;
            self.min_pitch_deci_hz.store(deci, Ordering::Relaxed);
        }
    }

    fn set_onset_profile_str(&self, profile: &str) {
        let code = u8::from(profile.eq_ignore_ascii_case("bass"));
        self.onset_profile_code.store(code, Ordering::Relaxed);
    }

    fn onset_profile(&self) -> OnsetProfile {
        if self.onset_profile_code.load(Ordering::Relaxed) == 1 {
            OnsetProfile::Bass
        } else {
            OnsetProfile::Guitar
        }
    }

    fn apply_start_config(&self, cfg: &EngineStartConfig) {
        // Always start new streams with metronome & loopback disarmed so stale state from a
        // previous tab or device restart can never play a ghost or overlapping click.
        self.metronome_playing.store(false, Ordering::Relaxed);
        self.reopening.store(false, Ordering::Release);
        self.loopback_active.store(false, Ordering::Relaxed);
        self.bpm.store(cfg.bpm.clamp(30, 300), Ordering::Relaxed);
        self.min_debounce_ms
            .store(compute_debounce_ms(cfg.bpm), Ordering::Relaxed);
        self.threshold_milli.store(
            if cfg.threshold.is_finite() {
                (cfg.threshold.clamp(0.005, 0.30) * 1000.0).round() as u32
            } else {
                45
            },
            Ordering::Relaxed,
        );
        self.set_channel_mode_str(&cfg.channel_mode);
        self.set_sounds(Some(&cfg.sound_type), cfg.accent_sound.as_deref());
        // Always reset first so a malformed Start config never leaks a previous session's cycle.
        self.click_cycle.set(&[]);
        if let Some(ref pulses) = cfg.click_pulses {
            self.click_cycle.set(pulses);
        }
        if let Some(ref sub) = cfg.click_subdivision {
            self.set_click_subdivision_str(sub);
        }
        let clamped_trim_ms = if cfg.fine_trim_ms.is_finite() {
            cfg.fine_trim_ms.clamp(-100.0, 100.0)
        } else {
            0.0
        };
        self.fine_trim_micros
            .store((clamped_trim_ms * 1000.0).round() as i32, Ordering::Relaxed);
        self.set_pitch_window_ms(cfg.pitch_window_ms.unwrap_or(80));
        self.set_min_pitch_hz(cfg.min_pitch_hz.unwrap_or(30.0));
        self.set_onset_profile_str(cfg.onset_profile.as_deref().unwrap_or("guitar"));
        self.monitor_enabled
            .store(cfg.monitor_enabled.unwrap_or(false), Ordering::Relaxed);
        self.set_monitor_gain(cfg.monitor_gain.unwrap_or(1.0));
    }

    // Pause output while replacing the device streams. Keep all live settings,
    // including a stop requested while the replacement device is opening.
    fn begin_recovery(&self) {
        self.reopening.store(true, Ordering::Release);
        self.loopback_active.store(false, Ordering::Relaxed);
    }

    fn rhythm_running(&self) -> bool {
        !self.reopening.load(Ordering::Acquire) && self.metronome_playing.load(Ordering::Relaxed)
    }

    fn channel_select(&self) -> ChannelSelect {
        match self.channel_mode_code.load(Ordering::Relaxed) {
            1 => ChannelSelect::Ch12,
            2 => ChannelSelect::Ch34,
            3 => ChannelSelect::Single(0),
            4 => ChannelSelect::Single(1),
            5 => ChannelSelect::Single(2),
            6 => ChannelSelect::Single(3),
            7 => ChannelSelect::Ch56,
            8 => ChannelSelect::Ch78,
            9 => ChannelSelect::Single(4),
            10 => ChannelSelect::Single(5),
            11 => ChannelSelect::Single(6),
            12 => ChannelSelect::Single(7),
            _ => ChannelSelect::Auto,
        }
    }

    fn set_channel_mode_str(&self, mode: &str) {
        let code = match mode {
            "ch1-2" => 1,
            "ch3-4" => 2,
            "ch1" => 3,
            "ch2" => 4,
            "ch3" => 5,
            "ch4" => 6,
            "ch5-6" => 7,
            "ch7-8" => 8,
            "ch5" => 9,
            "ch6" => 10,
            "ch7" => 11,
            "ch8" => 12,
            _ => 0,
        };
        self.channel_mode_code.store(code, Ordering::Relaxed);
    }

    fn set_sounds(&self, sound: Option<&str>, accent: Option<&str>) {
        let normal = sound.map(|key| ClickSound::from_web_key(key).unwrap_or_default());
        if let Some(voice) = normal {
            self.sound_kind.store(voice.as_code(), Ordering::Relaxed);
        }
        // Legacy clients send only soundType. Keep those accents linked to the beat.
        if let Some(voice) = accent.and_then(ClickSound::from_web_key).or(normal) {
            self.accent_sound_kind
                .store(voice.as_code(), Ordering::Relaxed);
        }
    }

    fn sound_for_tier(&self, tier: u8) -> u8 {
        if tier == 2 {
            self.accent_sound_kind.load(Ordering::Relaxed)
        } else {
            self.sound_kind.load(Ordering::Relaxed)
        }
    }

    fn set_click_subdivision_str(&self, sub: &str) {
        let code = match sub {
            "1/2" => 0,
            "1/8" => 2,
            "1/16" => 3,
            _ => 1, // "1/4"
        };
        self.click_subdivision_code.store(code, Ordering::Relaxed);
    }
}

fn compute_debounce_ms(bpm: u32) -> u32 {
    let sixteenth_ms = 60_000.0 / f64::from(bpm.max(30)) / 4.0;
    (sixteenth_ms * 0.50).clamp(28.0, 75.0).round() as u32
}

struct RunningStreams {
    _input: Stream,
    _output: Stream,
    stop_dispatcher: Arc<AtomicBool>,
    // Field drop order matters on macOS: `_input` and `_output` drop first (disposing `cpal`'s
    // AUHAL AudioUnits), then `_buffer_guard` restores both physical CoreAudio devices' original
    // `kAudioDevicePropertyBufferFrameSize` so `WKWebView` / `WebKit.GPU` never stays pinned to
    // 32–64 frame callbacks after leaving an exercise or tuner screen.
    #[cfg(target_os = "macos")]
    _buffer_guard: rig_core::rig::macos_coreaudio_hal::BufferFrameSizeGuard,
}

struct ActiveMeta {
    hal: HalLatencyReport,
    channel_mode: String,
}

enum StreamCommand {
    Start {
        app: AppHandle,
        cfg: Box<EngineStartConfig>,
        reply: Sender<Result<EngineStatusSnapshot, String>>,
    },
    Recover {
        generation: u64,
        reason: String,
    },
    Stop {
        reply: Sender<()>,
    },
}

struct LoopbackState {
    emitted: Vec<f64>,
    arrivals: Vec<f64>,
}

/// Thread-safe handle to the dual-stream CoreAudio engine (streams live on a dedicated owner thread).
pub struct CoreAudioEngine {
    params: Arc<SharedParams>,
    meta: Arc<Mutex<Option<ActiveMeta>>>,
    loopback: Arc<Mutex<LoopbackState>>,
    diagnostics: Arc<Mutex<DiagnosticRecorder>>,
    cmd_tx: Sender<StreamCommand>,
}

impl CoreAudioEngine {
    pub fn new(live_rig: Arc<LiveRigEngine>) -> Self {
        let params = Arc::new(SharedParams::new());
        let meta = Arc::new(Mutex::new(None));
        let loopback = Arc::new(Mutex::new(LoopbackState {
            emitted: Vec::new(),
            arrivals: Vec::new(),
        }));
        let diagnostics = Arc::new(Mutex::new(DiagnosticRecorder::new()));
        let (cmd_tx, cmd_rx) = bounded::<StreamCommand>(16);

        let thread_params = Arc::clone(&params);
        let thread_meta = Arc::clone(&meta);
        let thread_loopback = Arc::clone(&loopback);
        let thread_diag = Arc::clone(&diagnostics);
        let thread_cmd_tx = cmd_tx.clone();

        thread::spawn(move || {
            run_stream_owner_loop(
                cmd_rx,
                thread_cmd_tx,
                thread_params,
                thread_meta,
                thread_loopback,
                thread_diag,
                live_rig,
            );
        });

        Self {
            params,
            meta,
            loopback,
            diagnostics,
            cmd_tx,
        }
    }

    pub fn list_devices() -> AudioDeviceList {
        rig_core::device_catalog::enumerate_audio_devices()
    }

    pub fn start(
        &self,
        app: AppHandle,
        cfg: EngineStartConfig,
    ) -> Result<EngineStatusSnapshot, String> {
        let (reply_tx, reply_rx) = bounded(1);
        self.cmd_tx
            .send(StreamCommand::Start {
                app,
                cfg: Box::new(cfg),
                reply: reply_tx,
            })
            .map_err(|_| "Audio owner thread is unavailable.".to_string())?;
        reply_rx
            .recv()
            .map_err(|_| "Audio engine failed to reply.".to_string())?
    }

    pub fn stop(&self) {
        self.params
            .metronome_playing
            .store(false, Ordering::Relaxed);
        self.params.loopback_active.store(false, Ordering::Relaxed);
        self.params.diag_recording.store(false, Ordering::Relaxed);
        self.diagnostics
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .reset();
        let (reply_tx, reply_rx) = bounded(1);
        if self
            .cmd_tx
            .send(StreamCommand::Stop { reply: reply_tx })
            .is_ok()
        {
            let _ = reply_rx.recv_timeout(Duration::from_secs(2));
        }
    }

    pub fn start_diagnostics(&self, pattern_id: String, max_secs: f64) -> Result<(), String> {
        let (hal, channel_mode) = {
            let guard = self
                .meta
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let Some(ref running) = *guard else {
                return Err("Start the native audio engine before capturing diagnostics.".into());
            };
            (running.hal.clone(), running.channel_mode.clone())
        };
        let cfg = RhythmDiagnosticConfig {
            sample_rate: hal.sample_rate,
            bpm: self.params.bpm.load(Ordering::Relaxed),
            threshold: self.params.threshold_milli.load(Ordering::Relaxed) as f32 / 1000.0,
            channel_mode,
            fine_trim_ms: f64::from(self.params.fine_trim_micros.load(Ordering::Relaxed)) / 1000.0,
            min_debounce_ms: self.params.min_debounce_ms.load(Ordering::Relaxed),
            pattern_id,
            hal: Some(hal),
        };
        {
            let mut rec = self
                .diagnostics
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            rec.start(cfg, max_secs);
        }
        self.params.diag_recording.store(true, Ordering::Relaxed);
        Ok(())
    }

    pub fn stop_diagnostics(&self, out_dir: &Path) -> Result<RhythmDiagnosticSummary, String> {
        self.params.diag_recording.store(false, Ordering::Relaxed);
        // Let any in-flight channel packets drain into the recorder before flushing
        thread::sleep(Duration::from_millis(60));
        let mut rec = self
            .diagnostics
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        rec.stop_and_save(out_dir)
    }

    pub fn set_metronome_playing(&self, playing: bool) {
        self.params
            .metronome_playing
            .store(playing, Ordering::Relaxed);
    }

    pub fn configure_poly_tuner(
        &self,
        active: bool,
        targets: Vec<StringTarget>,
        a4_hz: f64,
        mode: TunerMode,
    ) {
        if let Ok(mut cfg) = self.params.poly_tuner_cfg.lock() {
            cfg.targets = targets;
            cfg.a4_hz = a4_hz;
            cfg.mode = mode;
            cfg.revision = cfg.revision.wrapping_add(1);
        }
        self.params
            .poly_tuner_active
            .store(active, Ordering::Release);
    }

    pub fn update_params(&self, patch: EngineParamPatch) {
        if let Some(bpm) = patch.bpm {
            let clamped = bpm.clamp(30, 300);
            self.params.bpm.store(clamped, Ordering::Relaxed);
            self.params
                .min_debounce_ms
                .store(compute_debounce_ms(clamped), Ordering::Relaxed);
        }
        if let Some(threshold) = patch.threshold
            && threshold.is_finite()
        {
            self.params.threshold_milli.store(
                (threshold.clamp(0.005, 0.30) * 1000.0).round() as u32,
                Ordering::Relaxed,
            );
        }
        if let Some(ref mode) = patch.channel_mode {
            self.params.set_channel_mode_str(mode);
            if let Ok(mut guard) = self.meta.lock()
                && let Some(ref mut running) = *guard
            {
                running.channel_mode.clone_from(mode);
            }
        }
        self.params
            .set_sounds(patch.sound_type.as_deref(), patch.accent_sound.as_deref());
        if let Some(ref pulses) = patch.click_pulses {
            self.params.click_cycle.set(pulses);
        }
        if let Some(ref sub) = patch.click_subdivision {
            self.params.set_click_subdivision_str(sub);
        }
        if let Some(trim_ms) = patch.fine_trim_ms
            && trim_ms.is_finite()
        {
            self.params.fine_trim_micros.store(
                (trim_ms.clamp(-100.0, 100.0) * 1000.0).round() as i32,
                Ordering::Relaxed,
            );
        }
        if let Some(win_ms) = patch.pitch_window_ms {
            self.params.set_pitch_window_ms(win_ms);
        }
        if let Some(min_hz) = patch.min_pitch_hz {
            self.params.set_min_pitch_hz(min_hz);
        }
        if let Some(ref profile) = patch.onset_profile {
            self.params.set_onset_profile_str(profile);
        }
        if let Some(enabled) = patch.monitor_enabled {
            self.params
                .monitor_enabled
                .store(enabled, Ordering::Relaxed);
        }
        if let Some(gain) = patch.monitor_gain {
            self.params.set_monitor_gain(gain);
        }
    }

    pub fn status(&self) -> EngineStatusSnapshot {
        let guard = self
            .meta
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let monitor_enabled = self.params.monitor_enabled.load(Ordering::Relaxed);
        let monitor_gain = self.params.monitor_gain();
        guard.as_ref().map_or_else(
            || EngineStatusSnapshot {
                running: false,
                metronome_playing: false,
                channel_mode: "auto".into(),
                fine_trim_ms: f64::from(self.params.fine_trim_micros.load(Ordering::Relaxed))
                    / 1000.0,
                monitor_enabled,
                monitor_gain,
                hal: None,
            },
            |r| EngineStatusSnapshot {
                running: true,
                metronome_playing: self.params.metronome_playing.load(Ordering::Relaxed),
                channel_mode: r.channel_mode.clone(),
                fine_trim_ms: f64::from(self.params.fine_trim_micros.load(Ordering::Relaxed))
                    / 1000.0,
                monitor_enabled,
                monitor_gain,
                hal: Some(r.hal.clone()),
            },
        )
    }

    /// Fires 5 crisp hardware impulse pings and measures exact physical round-trip latency + jitter.
    pub fn run_loopback_test(&self) -> Result<LoopbackTestResult, String> {
        let hal_rtt = {
            let guard = self
                .meta
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let Some(ref running) = *guard else {
                return Err(
                    "Start the native audio engine first before running the latency test.".into(),
                );
            };
            running.hal.round_trip_hardware_ms
        };

        let was_playing = self.params.metronome_playing.swap(false, Ordering::Relaxed);
        {
            let mut lb = self
                .loopback
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            lb.emitted.clear();
            lb.arrivals.clear();
        }
        self.params.loopback_active.store(true, Ordering::Relaxed);

        // Emit 5 sharp pings spaced 280ms apart
        for _ in 0..5 {
            self.params
                .loopback_trigger_seq
                .fetch_add(1, Ordering::Relaxed);
            thread::sleep(Duration::from_millis(280));
        }
        thread::sleep(Duration::from_millis(120));

        self.params.loopback_active.store(false, Ordering::Relaxed);
        if was_playing {
            self.params.metronome_playing.store(true, Ordering::Relaxed);
        }

        let (emitted, arrivals) = {
            let lb = self
                .loopback
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            (lb.emitted.clone(), lb.arrivals.clone())
        };

        let mut residual_pings_ms = Vec::new();
        for &t_emit in &emitted {
            // Find the first returning spike within [-15ms .. +140ms] of the hardware-compensated emit time
            if let Some(&t_arr) = arrivals
                .iter()
                .find(|&&a| a >= t_emit - 0.015 && a <= t_emit + 0.140)
            {
                let diff_ms = ((t_arr - t_emit) * 1000.0 * 100.0).round() / 100.0;
                residual_pings_ms.push(diff_ms);
            }
        }

        if residual_pings_ms.is_empty() {
            return Ok(LoopbackTestResult {
                success: false,
                message: "No returning ping detected. Hold your guitar pickups near your speaker/headphones (or patch a loopback on your audio interface) and lower the Pick Gate slightly.".into(),
                pings_ms: vec![],
                median_rtt_ms: hal_rtt,
                jitter_ms: 0.0,
                hal_reported_rtt_ms: hal_rtt,
                residual_trim_ms: 0.0,
            });
        }

        let (median_residual_ms, jitter_ms) = summarize_latency_ms(&residual_pings_ms);
        let total_measured_rtt = ((hal_rtt + median_residual_ms) * 100.0).round() / 100.0;

        Ok(LoopbackTestResult {
            success: true,
            message: format!(
                "Captured {}/5 loopback pings · Residual after {} driver compensation: {:+.2} ms (jitter {:.2} ms).",
                residual_pings_ms.len(),
                native_driver_name(),
                median_residual_ms,
                jitter_ms
            ),
            pings_ms: residual_pings_ms,
            median_rtt_ms: total_measured_rtt,
            jitter_ms,
            hal_reported_rtt_ms: hal_rtt,
            residual_trim_ms: median_residual_ms,
        })
    }
}

fn run_stream_owner_loop(
    cmd_rx: Receiver<StreamCommand>,
    cmd_tx: Sender<StreamCommand>,
    params: Arc<SharedParams>,
    meta: Arc<Mutex<Option<ActiveMeta>>>,
    loopback: Arc<Mutex<LoopbackState>>,
    diagnostics: Arc<Mutex<DiagnosticRecorder>>,
    live_rig: Arc<LiveRigEngine>,
) {
    let mut active_streams: Option<RunningStreams> = None;
    let mut last_start: Option<(AppHandle, EngineStartConfig)> = None;
    let mut active_gen: u64 = 0;
    while let Ok(cmd) = cmd_rx.recv() {
        match cmd {
            StreamCommand::Stop { reply } => {
                active_gen = active_gen.wrapping_add(1);
                if let Some(running) = active_streams.take() {
                    running.stop_dispatcher.store(true, Ordering::Relaxed);
                }
                last_start = None;
                if let Ok(mut guard) = meta.lock() {
                    *guard = None;
                }
                // Release hardware streams first, then hand back ownership to LiveRigEngine so
                // any active Global Rig seamlessly resumes outside the exercise.
                live_rig.detach_external_host();
                let _ = reply.send(());
            }
            StreamCommand::Start { app, cfg, reply } => {
                active_gen = active_gen.wrapping_add(1);
                if let Some(running) = active_streams.take() {
                    running.stop_dispatcher.store(true, Ordering::Relaxed);
                }
                let saved_cfg = *cfg;
                params.apply_start_config(&saved_cfg);
                match open_streams(
                    app.clone(),
                    saved_cfg.clone(),
                    &params,
                    &loopback,
                    &diagnostics,
                    cmd_tx.clone(),
                    active_gen,
                    &live_rig,
                ) {
                    Ok((streams, active_meta, snapshot)) => {
                        let actual_buf = active_meta.hal.buffer_frames;
                        active_streams = Some(streams);
                        last_start = Some((
                            app,
                            EngineStartConfig {
                                buffer_frames: actual_buf,
                                ..saved_cfg
                            },
                        ));
                        if let Ok(mut guard) = meta.lock() {
                            *guard = Some(active_meta);
                        }
                        let _ = reply.send(Ok(snapshot));
                    }
                    Err(err) => {
                        last_start = None;
                        if let Ok(mut guard) = meta.lock() {
                            *guard = None;
                        }
                        live_rig.detach_external_host();
                        let _ = reply.send(Err(err));
                    }
                }
            }
            StreamCommand::Recover { generation, reason } => {
                if generation != active_gen {
                    continue;
                }
                active_gen = active_gen.wrapping_add(1);
                recover_unstable_stream(
                    &reason,
                    active_gen,
                    &mut active_streams,
                    &mut last_start,
                    &params,
                    &meta,
                    &loopback,
                    &diagnostics,
                    &cmd_tx,
                    &live_rig,
                );
            }
        }
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "Coordinates stream ownership, params, diagnostics, live rig handoff, and recovery re-open state"
)]
fn recover_unstable_stream(
    reason: &str,
    generation: u64,
    active_streams: &mut Option<RunningStreams>,
    last_start: &mut Option<(AppHandle, EngineStartConfig)>,
    params: &Arc<SharedParams>,
    meta: &Arc<Mutex<Option<ActiveMeta>>>,
    loopback: &Arc<Mutex<LoopbackState>>,
    diagnostics: &Arc<Mutex<DiagnosticRecorder>>,
    cmd_tx: &Sender<StreamCommand>,
    live_rig: &Arc<LiveRigEngine>,
) {
    let Some((app, mut cfg)) = last_start.clone() else {
        return;
    };
    params.begin_recovery();
    if let Ok(guard) = meta.lock()
        && let Some(running) = guard.as_ref()
    {
        cfg.channel_mode.clone_from(&running.channel_mode);
    }
    if let Some(running) = active_streams.take() {
        running.stop_dispatcher.store(true, Ordering::Relaxed);
    }
    if let Some(next_buf) = next_safer_buffer_frames(cfg.buffer_frames) {
        eprintln!(
            "Native audio stream unstable at {} frames ({reason}); reopening at {next_buf} frames",
            cfg.buffer_frames
        );
        cfg.buffer_frames = next_buf;
        match open_streams(
            app.clone(),
            cfg.clone(),
            params,
            loopback,
            diagnostics,
            cmd_tx.clone(),
            generation,
            live_rig,
        ) {
            Ok((streams, active_meta, mut snapshot)) => {
                let actual_buf = active_meta.hal.buffer_frames;
                *active_streams = Some(streams);
                *last_start = Some((
                    app.clone(),
                    EngineStartConfig {
                        buffer_frames: actual_buf,
                        ..cfg
                    },
                ));
                if let Ok(mut guard) = meta.lock() {
                    *guard = Some(active_meta);
                }
                snapshot.metronome_playing = params.metronome_playing.load(Ordering::Relaxed);
                let _ = app.emit("rhythm:recovered", snapshot);
                // The renderer must reset its old targets before the first new step.
                params.reopening.store(false, Ordering::Release);
                return;
            }
            Err(err) => {
                params.metronome_playing.store(false, Ordering::Relaxed);
                params.reopening.store(false, Ordering::Release);
                *last_start = None;
                if let Ok(mut guard) = meta.lock() {
                    *guard = None;
                }
                live_rig.detach_external_host();
                let _ = app.emit(
                    "rhythm:error",
                    format!(
                        "Audio stream became unstable ({reason}) and could not reopen at \
                         {next_buf} frames: {err}"
                    ),
                );
                return;
            }
        }
    }
    params.metronome_playing.store(false, Ordering::Relaxed);
    params.reopening.store(false, Ordering::Release);
    *last_start = None;
    if let Ok(mut guard) = meta.lock() {
        *guard = None;
    }
    live_rig.detach_external_host();
    let _ = app.emit(
        "rhythm:error",
        format!(
            "Audio stream stopped due to instability ({reason}). \
             Try selecting a larger buffer or a different audio device."
        ),
    );
}

fn resolve_device_label(raw_name: String, mobile_active: String) -> String {
    if !mobile_active.is_empty() && raw_name.eq_ignore_ascii_case("Default Device") {
        mobile_active
    } else {
        raw_name
    }
}

#[cfg(any(test, not(any(target_os = "ios", target_os = "android"))))]
fn validate_desktop_sample_rates(
    in_name: &str,
    in_rate: u32,
    out_name: &str,
    out_rate: u32,
) -> Result<(), String> {
    if in_rate == out_rate {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    let hint = " (Audio MIDI Setup on macOS)";
    #[cfg(target_os = "windows")]
    let hint = " (Windows Sound Settings → More sound settings → Advanced)";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let hint = "";
    Err(format!(
        "{in_name} runs at {:.1} kHz but {out_name} runs at {:.1} kHz. Set both to the same \
         rate{hint}, or use the same device for input and output.",
        f64::from(in_rate) / 1000.0,
        f64::from(out_rate) / 1000.0
    ))
}

#[expect(
    clippy::too_many_arguments,
    clippy::too_many_lines,
    reason = "Coordinates audio device setup, telemetry, diagnostics, and shared LiveRigEngine handoff"
)]
fn open_streams(
    app: AppHandle,
    cfg: EngineStartConfig,
    params: &Arc<SharedParams>,
    loopback: &Arc<Mutex<LoopbackState>>,
    diagnostics: &Arc<Mutex<DiagnosticRecorder>>,
    cmd_tx: Sender<StreamCommand>,
    generation: u64,
    live_rig: &Arc<LiveRigEngine>,
) -> Result<(RunningStreams, ActiveMeta, EngineStatusSnapshot), String> {
    // Suspend LiveRigEngine's own hardware streams BEFORE touching AVAudioSession/CoreAudio
    // so both engines never fight over the same audio interface or trigger false buffer errors.
    let suspended_rig = live_rig.suspend_hardware_for_external_host();
    let requested_input = cfg
        .input_device
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or(suspended_rig.input_device.as_deref());
    let requested_output = cfg
        .output_device
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or(suspended_rig.output_device.as_deref());

    let mobile_session = rig_core::mobile_audio::configure_low_latency_session(
        rig_core::mobile_audio::MobileAudioSessionConfig {
            preferred_input_name: requested_input,
            sample_rate: 48_000,
            buffer_frames: cfg.buffer_frames.clamp(32, 1024),
        },
    )?;

    let host = cpal::default_host();
    let input_device = select_device(
        host.input_devices().map_err(|e| e.to_string())?,
        requested_input,
        host.default_input_device(),
    )
    .ok_or_else(|| format!("No {} audio input device found.", native_driver_name()))?;

    let output_device = select_device(
        host.output_devices().map_err(|e| e.to_string())?,
        requested_output,
        host.default_output_device(),
    )
    .ok_or_else(|| format!("No {} audio output device found.", native_driver_name()))?;

    let raw_in = input_device
        .description()
        .map_or_else(|_| "Input".into(), |d| d.name().to_string());
    let raw_out = output_device
        .description()
        .map_or_else(|_| "Output".into(), |d| d.name().to_string());
    let mobile_safe_output = mobile_session.is_usb_audio || mobile_session.output_is_headphones;
    let in_name = resolve_device_label(raw_in, mobile_session.active_input_name);
    let out_name = resolve_device_label(raw_out, mobile_session.active_output_name);

    // Snapshot pre-engine hardware buffer sizes on macOS before `cpal` mutates
    // `kAudioDevicePropertyBufferFrameSize` (including on any early open error).
    #[cfg(target_os = "macos")]
    let buffer_guard =
        rig_core::rig::macos_coreaudio_hal::capture_device_pair_buffer_guard(&in_name, &out_name);
    #[cfg(target_os = "macos")]
    let split_physical_devices =
        rig_core::rig::macos_coreaudio_hal::are_distinct_physical_devices(&in_name, &out_name);
    #[cfg(not(target_os = "macos"))]
    let split_physical_devices = false;

    let native_output_idle = cfg.click_subdivision.is_none()
        && cfg.click_pulses.is_none()
        && !cfg.monitor_enabled.unwrap_or(false)
        && !live_rig.is_monitoring_active();
    let enforce_output_webkit_floor =
        cfg!(target_os = "macos") && (split_physical_devices || native_output_idle);
    let enforce_input_webkit_floor =
        cfg!(target_os = "macos") && !split_physical_devices && native_output_idle;

    let mut in_spec = resolve_stream_spec(&input_device, true, cfg.buffer_frames)?;
    let mut out_spec = resolve_stream_spec(&output_device, false, cfg.buffer_frames)?;
    // Open at the interface's current clock; another rate makes CoreAudio re-clock it system-wide.
    if let Some(rate) = device_nominal_sample_rate(&in_name) {
        in_spec.config.sample_rate = rate;
    }
    if let Some(rate) = device_nominal_sample_rate(&out_name) {
        out_spec.config.sample_rate = rate;
    }
    if mobile_session.sample_rate > 0 {
        in_spec.config.sample_rate = mobile_session.sample_rate;
        out_spec.config.sample_rate = mobile_session.sample_rate;
    }

    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    validate_desktop_sample_rates(
        &in_name,
        in_spec.config.sample_rate,
        &out_name,
        out_spec.config.sample_rate,
    )?;

    let sample_rate = in_spec.config.sample_rate.max(out_spec.config.sample_rate);
    let (initial_buf_size, initial_frames) = if cfg!(target_os = "ios") {
        // On iOS, `AVAudioSession` already owns the low-latency hardware I/O buffer (32–1024
        // frames via `configure_low_latency_session`). Passing `BufferSize::Fixed` to `cpal`
        // clamps buffers to >= 256 frames AND calls `setPreferredIOBufferDuration` twice,
        // firing spurious `RouteConfigurationChange` notifications. `BufferSize::Default`
        // preserves the exact `AVAudioSession` buffer without re-mutating the session.
        let ios_frames = if mobile_session.io_buffer_frames > 0 {
            mobile_session.io_buffer_frames
        } else {
            cfg.buffer_frames.clamp(32, 1024)
        };
        (BufferSize::Default, ios_frames)
    } else {
        let frames = in_spec
            .effective_buffer_frames
            .max(out_spec.effective_buffer_frames);
        let buf_size = match (in_spec.config.buffer_size, out_spec.config.buffer_size) {
            (BufferSize::Default, _) | (_, BufferSize::Default) => BufferSize::Default,
            _ => BufferSize::Fixed(frames),
        };
        (buf_size, frames)
    };
    let in_channels = in_spec.config.channels;
    let out_channels = out_spec.config.channels;

    let streams = open_synchronized_stream_pair(
        &input_device,
        &output_device,
        &in_spec.config,
        in_spec.sample_format,
        &out_spec.config,
        out_spec.sample_format,
        initial_buf_size,
        initial_frames,
        enforce_input_webkit_floor,
        enforce_output_webkit_floor,
        params,
        live_rig,
    )?;
    let input_stream = streams.input;
    let output_stream = streams.output;
    let buffer_frames = streams.effective_frames;
    let rx = streams.rx;
    let rig_tx = streams.rig_tx;
    let diag_recycle_tx = streams.diag_recycle_tx;

    let hal = query_hal_latency(
        &in_name,
        &out_name,
        sample_rate,
        buffer_frames,
        in_channels,
        out_channels,
    );

    let in_selection = rig_core::device_catalog::device_selection_id(&input_device)
        .unwrap_or_else(|| in_name.clone());
    let out_selection = rig_core::device_catalog::device_selection_id(&output_device)
        .unwrap_or_else(|| out_name.clone());
    live_rig.activate_external_host(
        rig_tx,
        ExternalHostInfo {
            input_device: Some(in_selection),
            output_device: Some(out_selection),
            input_is_interface: mobile_safe_output
                || is_cpal_input_audio_interface(&input_device, &in_name),
            sample_rate: out_spec.config.sample_rate,
            buffer_frames,
            input_channels: in_channels,
            output_channels: out_channels,
            hardware_latency_ms: hal.round_trip_hardware_ms,
        },
    );

    let sr_f64 = f64::from(sample_rate);
    let in_hw_us = ((f64::from(hal.input_device_latency_frames + hal.input_stream_latency_frames)
        / sr_f64)
        * 1_000_000.0)
        .round() as u64;
    let out_hw_us =
        ((f64::from(hal.output_device_latency_frames + hal.output_stream_latency_frames) / sr_f64)
            * 1_000_000.0)
            .round() as u64;
    params
        .input_hw_latency_us
        .store(in_hw_us, Ordering::Relaxed);
    params
        .output_hw_latency_us
        .store(out_hw_us, Ordering::Relaxed);

    let stop_dispatcher = Arc::new(AtomicBool::new(false));
    spawn_event_dispatcher(
        app,
        rx,
        diag_recycle_tx,
        Arc::clone(&stop_dispatcher),
        Arc::clone(loopback),
        Arc::clone(diagnostics),
        cmd_tx,
        generation,
    );

    let snapshot = EngineStatusSnapshot {
        running: true,
        metronome_playing: params.metronome_playing.load(Ordering::Relaxed),
        channel_mode: cfg.channel_mode.clone(),
        fine_trim_ms: f64::from(params.fine_trim_micros.load(Ordering::Relaxed)) / 1000.0,
        monitor_enabled: params.monitor_enabled.load(Ordering::Relaxed),
        monitor_gain: params.monitor_gain(),
        hal: Some(hal.clone()),
    };

    Ok((
        RunningStreams {
            _input: input_stream,
            _output: output_stream,
            stop_dispatcher,
            #[cfg(target_os = "macos")]
            _buffer_guard: buffer_guard,
        },
        ActiveMeta {
            hal,
            channel_mode: cfg.channel_mode,
        },
        snapshot,
    ))
}

/// Web Audio's fixed render quantum (128 frames, ~2.67 ms at 48 kHz). Keeping shared macOS
/// output devices at or above 128 frames prevents `WKWebView` / `WebKit.GPU` `AudioWorklet`
/// starvation while native pitch/onset tracking runs alongside Web Audio playback.
const WEBKIT_RENDER_QUANTUM_FRAMES: u32 = 128;

const fn clamp_buffer_size_floor(buf_size: BufferSize, min_frames: u32) -> BufferSize {
    match buf_size {
        BufferSize::Fixed(frames) if frames < min_frames => BufferSize::Fixed(min_frames),
        other => other,
    }
}

const fn resolve_stream_pair_buffers(
    buf_size: BufferSize,
    effective_frames: u32,
    enforce_input_webkit_floor: bool,
    enforce_output_webkit_floor: bool,
) -> (BufferSize, BufferSize, u32, usize) {
    let in_buf = if enforce_input_webkit_floor {
        clamp_buffer_size_floor(buf_size, WEBKIT_RENDER_QUANTUM_FRAMES)
    } else {
        buf_size
    };
    let out_buf = if enforce_output_webkit_floor {
        clamp_buffer_size_floor(buf_size, WEBKIT_RENDER_QUANTUM_FRAMES)
    } else {
        buf_size
    };
    let reported_in_frames =
        if enforce_input_webkit_floor && effective_frames < WEBKIT_RENDER_QUANTUM_FRAMES {
            WEBKIT_RENDER_QUANTUM_FRAMES
        } else {
            effective_frames
        };
    let drain_frames = if (enforce_input_webkit_floor || enforce_output_webkit_floor)
        && effective_frames < WEBKIT_RENDER_QUANTUM_FRAMES
    {
        WEBKIT_RENDER_QUANTUM_FRAMES as usize
    } else {
        effective_frames as usize
    };
    (in_buf, out_buf, reported_in_frames, drain_frames)
}

#[expect(
    clippy::too_many_arguments,
    reason = "Coordinates input/output devices, formats, shared buffer fallback ladder, and live rig processor"
)]
fn open_synchronized_stream_pair(
    input_device: &cpal::Device,
    output_device: &cpal::Device,
    in_config: &StreamConfig,
    in_format: SampleFormat,
    out_config: &StreamConfig,
    out_format: SampleFormat,
    initial_buf_size: BufferSize,
    initial_frames: u32,
    enforce_input_webkit_floor: bool,
    enforce_output_webkit_floor: bool,
    params: &Arc<SharedParams>,
    live_rig: &Arc<LiveRigEngine>,
) -> Result<SynchronizedStreams, String> {
    let candidates = buffer_fallback_candidates(initial_buf_size, initial_frames);
    let mut last_err = String::from("Failed to open audio streams.");

    for (buf_size, effective_frames) in candidates {
        let (in_buf_size, out_buf_size, reported_frames, drain_frames) =
            resolve_stream_pair_buffers(
                buf_size,
                effective_frames,
                enforce_input_webkit_floor,
                enforce_output_webkit_floor,
            );
        let in_cfg = StreamConfig {
            buffer_size: in_buf_size,
            ..*in_config
        };
        let out_cfg = StreamConfig {
            buffer_size: out_buf_size,
            ..*out_config
        };
        let (tx, rx): (Sender<AudioEvent>, Receiver<AudioEvent>) = bounded(2048);
        let monitor_ring = SampleRing::new(drain_frames.max(128) * 16);
        let (external_rig, rig_tx) = live_rig.create_external_processor(out_cfg.sample_rate);
        let diag_pool = DiagBufferPool::new();
        let diag_recycle_tx = diag_pool.tx.clone();

        let input_stream = match build_input_stream_for_format(
            input_device,
            &in_cfg,
            in_format,
            InputStreamDeps {
                params: Arc::clone(params),
                tx: tx.clone(),
                monitor_ring: Arc::clone(&monitor_ring),
                live_rig: Arc::clone(live_rig),
                diag_pool,
            },
        ) {
            Ok(s) => s,
            Err(err) => {
                eprintln!("Native audio input failed at {in_buf_size:?}: {err}");
                last_err = err;
                continue;
            }
        };
        let output_stream = match build_output_stream_for_format(
            output_device,
            &out_cfg,
            out_format,
            Arc::clone(params),
            tx,
            monitor_ring,
            drain_frames,
            external_rig,
        ) {
            Ok(s) => s,
            Err(err) => {
                eprintln!("Native audio output failed at {out_buf_size:?}: {err}");
                last_err = err;
                continue;
            }
        };
        if let Err(e) = input_stream.play() {
            let msg = format!("Failed to start input stream: {e}");
            eprintln!("Native audio input start failed at {in_buf_size:?}: {msg}");
            last_err = msg;
            continue;
        }
        if let Err(e) = output_stream.play() {
            let msg = format!("Failed to start output stream: {e}");
            eprintln!("Native audio output start failed at {out_buf_size:?}: {msg}");
            last_err = msg;
            continue;
        }
        return Ok(SynchronizedStreams {
            input: input_stream,
            output: output_stream,
            effective_frames: reported_frames,
            rx,
            rig_tx,
            diag_recycle_tx,
        });
    }

    Err(last_err)
}

fn build_input_stream_for_format(
    device: &cpal::Device,
    config: &StreamConfig,
    sample_format: SampleFormat,
    deps: InputStreamDeps,
) -> Result<Stream, String> {
    match sample_format {
        SampleFormat::F32 => build_input_stream_typed::<f32>(device, config, deps),
        SampleFormat::I32 => build_input_stream_typed::<i32>(device, config, deps),
        SampleFormat::I16 => build_input_stream_typed::<i16>(device, config, deps),
        SampleFormat::U16 => build_input_stream_typed::<u16>(device, config, deps),
        other => Err(format!("Unsupported input sample format: {other:?}")),
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "Forwards typed stream config, shared params, monitor ring, and hosted rig processor"
)]
fn build_output_stream_for_format(
    device: &cpal::Device,
    config: &StreamConfig,
    sample_format: SampleFormat,
    params: Arc<SharedParams>,
    tx: Sender<AudioEvent>,
    monitor_ring: Arc<SampleRing>,
    buffer_frames: usize,
    external_rig: ExternalRigProcessor,
) -> Result<Stream, String> {
    match sample_format {
        SampleFormat::F32 => build_output_stream_typed::<f32>(
            device,
            config,
            params,
            tx,
            monitor_ring,
            buffer_frames,
            external_rig,
        ),
        SampleFormat::I32 => build_output_stream_typed::<i32>(
            device,
            config,
            params,
            tx,
            monitor_ring,
            buffer_frames,
            external_rig,
        ),
        SampleFormat::I16 => build_output_stream_typed::<i16>(
            device,
            config,
            params,
            tx,
            monitor_ring,
            buffer_frames,
            external_rig,
        ),
        SampleFormat::U16 => build_output_stream_typed::<u16>(
            device,
            config,
            params,
            tx,
            monitor_ring,
            buffer_frames,
            external_rig,
        ),
        other => Err(format!("Unsupported output sample format: {other:?}")),
    }
}

fn push_diag_audio_frame(
    diag_audio_buf: &mut Option<Vec<[f32; 4]>>,
    diag_recycle_rx: &Receiver<Vec<[f32; 4]>>,
    diag_recycle_tx: &Sender<Vec<[f32; 4]>>,
    tx: &Sender<AudioEvent>,
    frame: [f32; 4],
) {
    if diag_audio_buf.is_none() {
        *diag_audio_buf = diag_recycle_rx.try_recv().ok();
    }
    let Some(buf) = diag_audio_buf.as_mut() else {
        return;
    };
    buf.push(frame);
    if buf.len() < DIAG_CHUNK_FRAMES {
        return;
    }
    let Some(chunk) = diag_audio_buf.take() else {
        return;
    };
    *diag_audio_buf = diag_recycle_rx.try_recv().ok();
    if let Err(err) = tx.try_send(AudioEvent::DiagAudio(chunk))
        && let AudioEvent::DiagAudio(mut returned) = err.into_inner()
    {
        returned.clear();
        if diag_audio_buf.is_none() {
            *diag_audio_buf = Some(returned);
        } else {
            let _ = diag_recycle_tx.try_send(returned);
        }
    }
}

struct PolyWorkerStopGuard(Arc<AtomicBool>);

impl Drop for PolyWorkerStopGuard {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Release);
    }
}

#[expect(
    clippy::too_many_lines,
    reason = "Real-time audio input callback keeps onset, pitch, rig feed, and diagnostics state together to avoid extra indirection"
)]
fn build_input_stream_typed<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    deps: InputStreamDeps,
) -> Result<Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let params = deps.params;
    let tx = deps.tx;
    let monitor_ring = deps.monitor_ring;
    let live_rig = deps.live_rig;
    let diag_recycle_tx = deps.diag_pool.tx;
    let diag_recycle_rx = deps.diag_pool.rx;
    let channels = config.channels.max(1) as usize;
    let sr = f64::from(config.sample_rate.max(8000));
    let mut detector = OnsetDetector::new(sr);
    let mut acc_sum_sq: f64 = 0.0;
    let mut acc_peak: f32 = 0.0;
    let mut ch_peaks = [0.0_f32; 4];
    let mut acc_samples: u32 = 0;
    let frame_emit_interval = ((sr / 75.0).round() as u32).max(1); // ~75Hz smooth waveform stream
    // Pre-allocate dedicated pitch ring for up to 125 ms at any stream sample rate (including 96 kHz
    // and 192 kHz) so bass tunings (B0 = 30.87 Hz, Drop A0 = 27.5 Hz) never truncate or allocate on
    // the real-time audio callback when switching instruments live.
    let sr_usize = config.sample_rate.max(8000) as usize;
    let max_pitch_win: usize = (sr_usize.saturating_mul(125) / 1000).max(4096);
    let mut pitch_ring = vec![0.0_f32; max_pitch_win];
    let mut pitch_pos: usize = 0;
    let mut pitch_hop: usize = 0;
    let pitch_hop_size: usize = ((sr / 100.0).round() as usize).max(1);
    let mut pitch_ch_energy = vec![0.0_f64; channels];
    let mut pitch_ch_samples: u32 = 0;
    let pitch_ch_eval_interval = ((sr / 40.0).round() as u32).max(1);
    let mut sticky_pitch_ch: usize = 0;
    let (pitch_tx, pitch_rx) = bounded::<Vec<f32>>(4);
    let (pitch_recycle_tx, pitch_recycle_rx) = bounded::<Vec<f32>>(4);
    for _ in 0..4 {
        let _ = pitch_recycle_tx.try_send(Vec::with_capacity(max_pitch_win));
    }
    let poly_ring = SampleRing::new(16_384);
    let poly_ring_worker = Arc::clone(&poly_ring);
    let poly_params_worker = Arc::clone(&params);
    let poly_event_tx = tx.clone();
    let poly_stop_worker = Arc::new(AtomicBool::new(false));
    let poly_stop_guard = PolyWorkerStopGuard(Arc::clone(&poly_stop_worker));
    thread::spawn(move || {
        let mut poly_tuner = PolyTuner::new(sr);
        let mut applied_rev = 0u64;
        let mut was_active = false;
        let mut sent_silent = false;
        let mut drain = Vec::<f32>::with_capacity(4096);
        while !poly_stop_worker.load(Ordering::Relaxed) {
            if !poly_params_worker.poly_tuner_active.load(Ordering::Acquire) {
                poly_ring_worker.skip(poly_ring_worker.len());
                if was_active {
                    poly_tuner.reset();
                    was_active = false;
                    sent_silent = false;
                }
                thread::sleep(Duration::from_millis(25));
                continue;
            }
            was_active = true;
            if let Ok(cfg) = poly_params_worker.poly_tuner_cfg.lock()
                && cfg.revision != applied_rev
            {
                poly_tuner.configure(&cfg.targets, cfg.a4_hz, cfg.mode);
                applied_rev = cfg.revision;
                sent_silent = false;
            }
            drain.clear();
            while drain.len() < 4096 {
                let Some(s) = poly_ring_worker.pop() else {
                    break;
                };
                drain.push(s);
            }
            if !drain.is_empty()
                && let Some(snap) = poly_tuner.push_samples(&drain)
            {
                let is_silent = snap.mono.is_none() && snap.strings.iter().all(|s| !s.active);
                if !(is_silent && sent_silent) {
                    sent_silent = is_silent;
                    let _ = poly_event_tx.try_send(AudioEvent::PolyTuner(Box::new(snap.clone())));
                }
            } else {
                thread::sleep(Duration::from_millis(12));
            }
        }
    });
    let pitch_event_tx = tx.clone();
    let worker_params = Arc::clone(&params);
    thread::spawn(move || {
        // Emit immediately on pitch/cents changes and every 4 hops (~40 ms / 25 Hz) as a
        // steady-note heartbeat so hold-duration & streak drills (`CagedStepper`, `BendIntonationTracker`)
        // advance smoothly while still cutting steady-note IPC traffic by ~75%.
        const STEADY_PITCH_HEARTBEAT_HOPS: u8 = 4;
        let mut last_had_pitch = false;
        let mut last_sent_sig: Option<(i32, i32)> = None;
        let mut hops_since_emit: u8 = 0;
        let mut yin_scratch = YinScratch::for_window(max_pitch_win, sr, 20.0);
        while let Ok(mut buf) = pitch_rx.recv() {
            let min_freq_hz =
                f64::from(worker_params.min_pitch_deci_hz.load(Ordering::Relaxed)) / 10.0;
            let detected =
                detect_pitch_with_min_freq_scratch(&buf, sr, 0.0025, min_freq_hz, &mut yin_scratch);
            match detected {
                Some(ref pitch) => {
                    let sig = (pitch.midi_note, (pitch.cents * 10.0).round() as i32);
                    hops_since_emit = hops_since_emit.saturating_add(1);
                    if last_sent_sig != Some(sig) || hops_since_emit >= STEADY_PITCH_HEARTBEAT_HOPS
                    {
                        last_sent_sig = Some(sig);
                        last_had_pitch = true;
                        hops_since_emit = 0;
                        let _ = pitch_event_tx.try_send(AudioEvent::Pitch(detected));
                    }
                }
                None if last_had_pitch => {
                    last_had_pitch = false;
                    last_sent_sig = None;
                    hops_since_emit = 0;
                    let _ = pitch_event_tx.try_send(AudioEvent::Pitch(None));
                }
                None => {}
            }
            buf.clear();
            let _ = pitch_recycle_tx.try_send(buf);
        }
    });

    let err_tx = tx.clone();

    let mut frame_f32 = vec![0.0_f32; channels];
    let mut diag_audio_buf: Option<Vec<[f32; 4]>> = diag_recycle_rx.try_recv().ok();
    let mut diag_trace_acc: u32 = 0;
    let mut diag_sel_peak: f32 = 0.0;
    let mut diag_ch_peaks = [0.0_f32; 4];
    let mut diag_max_fast: f32 = 0.0;
    let diag_trace_interval = ((sr / 200.0).round() as u32).max(1);

    device
        .build_input_stream(
            *config,
            move |data: &[T], info: &cpal::InputCallbackInfo| {
                let cb_now = now_secs();
                let ts = info.timestamp();
                let capture_start = stream_instant_to_secs(ts.capture, ts.callback, cb_now);
                let hw_in_sec =
                    params.input_hw_latency_us.load(Ordering::Relaxed) as f64 / 1_000_000.0;
                let fine_trim_sec =
                    f64::from(params.fine_trim_micros.load(Ordering::Relaxed)) / 1_000_000.0;

                let channel_sel = params.channel_select();
                let onset_profile = params.onset_profile();
                let active_win_ms = params.pitch_win_ms.load(Ordering::Relaxed) as usize;
                let active_pitch_win =
                    (sr_usize.saturating_mul(active_win_ms) / 1000).clamp(3072, max_pitch_win);
                let is_loopback = params.loopback_active.load(Ordering::Relaxed);
                let is_diag = params.diag_recording.load(Ordering::Relaxed);
                let rig_monitoring = live_rig.is_monitoring_active();
                let monitor_active = !is_loopback
                    && (params.monitor_enabled.load(Ordering::Relaxed) || rig_monitoring);
                let mut cb_peak = 0.0_f32;
                let threshold = if is_loopback {
                    (params.threshold_milli.load(Ordering::Relaxed) as f32 / 1000.0).min(0.018)
                } else {
                    params.threshold_milli.load(Ordering::Relaxed) as f32 / 1000.0
                };
                let debounce_sec = if is_loopback {
                    0.15
                } else {
                    f64::from(params.min_debounce_ms.load(Ordering::Relaxed)) / 1000.0
                };

                for (frame_idx, raw_frame) in data.chunks_exact(channels).enumerate() {
                    for (ch, &raw_sample) in raw_frame.iter().enumerate() {
                        let val: f32 = raw_sample.to_sample::<f32>();
                        frame_f32[ch] = val;
                        pitch_ch_energy[ch] += f64::from(val) * f64::from(val);
                        if ch < 4 {
                            let a = val.abs();
                            if a > ch_peaks[ch] {
                                ch_peaks[ch] = a;
                            }
                            if is_diag && a > diag_ch_peaks[ch] {
                                diag_ch_peaks[ch] = a;
                            }
                        }
                    }

                    pitch_ch_samples += 1;
                    if pitch_ch_samples >= pitch_ch_eval_interval {
                        let (lo_ch, hi_ch) = match channel_sel {
                            ChannelSelect::Single(idx) if idx < channels => (idx, idx),
                            ChannelSelect::Ch12 if channels >= 2 => (0, 1),
                            ChannelSelect::Ch34 if channels >= 3 => (2, (channels - 1).min(3)),
                            ChannelSelect::Ch56 if channels >= 5 => (4, (channels - 1).min(5)),
                            ChannelSelect::Ch78 if channels >= 7 => (6, (channels - 1).min(7)),
                            _ => (0, channels.saturating_sub(1)),
                        };
                        if sticky_pitch_ch < lo_ch || sticky_pitch_ch > hi_ch {
                            sticky_pitch_ch = lo_ch;
                        }
                        let mut best_ch = sticky_pitch_ch;
                        let mut best_e = pitch_ch_energy[sticky_pitch_ch] * 1.18; // hysteresis prevents stereo chatter
                        for (ch, &energy) in pitch_ch_energy
                            .iter()
                            .enumerate()
                            .take(hi_ch + 1)
                            .skip(lo_ch)
                        {
                            if energy > best_e {
                                best_e = energy;
                                best_ch = ch;
                            }
                        }
                        sticky_pitch_ch = best_ch;
                        pitch_ch_energy.fill(0.0);
                        pitch_ch_samples = 0;
                    }

                    let s = channel_sel.extract(&frame_f32);
                    if monitor_active {
                        let _ = monitor_ring.push(s);
                    }
                    let pitch_sample = match channel_sel {
                        ChannelSelect::Single(idx) if idx < channels => frame_f32[idx],
                        _ => frame_f32.get(sticky_pitch_ch).copied().unwrap_or(s),
                    };
                    if params.poly_tuner_active.load(Ordering::Relaxed) {
                        let _ = poly_ring.push(pitch_sample);
                    }
                    pitch_ring[pitch_pos] = pitch_sample;
                    pitch_pos = (pitch_pos + 1) % max_pitch_win;
                    pitch_hop += 1;
                    if pitch_hop >= pitch_hop_size {
                        pitch_hop = 0;
                        if let Ok(mut linear) = pitch_recycle_rx.try_recv() {
                            linear.clear();
                            let start =
                                (pitch_pos + max_pitch_win - active_pitch_win) % max_pitch_win;
                            if start < pitch_pos {
                                linear.extend_from_slice(&pitch_ring[start..pitch_pos]);
                            } else {
                                linear.extend_from_slice(&pitch_ring[start..]);
                                linear.extend_from_slice(&pitch_ring[..pitch_pos]);
                            }
                            let _ = pitch_tx.try_send(linear);
                        }
                    }

                    let abs_s = s.abs();
                    if abs_s > cb_peak {
                        cb_peak = abs_s;
                    }
                    acc_sum_sq += f64::from(s) * f64::from(s);
                    if abs_s > acc_peak {
                        acc_peak = abs_s;
                    }
                    acc_samples += 1;

                    if let Some(strength) = detector.process_sample_with_profile(
                        s,
                        threshold,
                        debounce_sec,
                        onset_profile,
                    ) {
                        // Exact physical ADC capture time on monotonic clock
                        let physical_capture = capture_start + (frame_idx as f64 / sr) - hw_in_sec;
                        if is_loopback {
                            let _ = tx.try_send(AudioEvent::LoopbackArrive(physical_capture));
                        } else {
                            let _ = tx.try_send(AudioEvent::Attack(NativeAttackEvent {
                                audio_time: physical_capture - fine_trim_sec,
                                raw_audio_time: physical_capture,
                                strength,
                            }));
                        }
                    }

                    if is_diag {
                        let c0 = frame_f32.first().copied().unwrap_or(0.0);
                        let c1 = frame_f32.get(1).copied().unwrap_or(0.0);
                        let c2 = frame_f32.get(2).copied().unwrap_or(0.0);
                        let c3 = frame_f32.get(3).copied().unwrap_or(0.0);
                        push_diag_audio_frame(
                            &mut diag_audio_buf,
                            &diag_recycle_rx,
                            &diag_recycle_tx,
                            &tx,
                            [c0, c1, c2, c3],
                        );
                        if abs_s > diag_sel_peak {
                            diag_sel_peak = abs_s;
                        }
                        let (fe, se, armed) = detector.telemetry();
                        if fe > diag_max_fast {
                            diag_max_fast = fe;
                        }
                        diag_trace_acc += 1;
                        if diag_trace_acc >= diag_trace_interval {
                            let physical_t = capture_start + (frame_idx as f64 / sr) - hw_in_sec;
                            let ratio = if se > 1e-6 { diag_max_fast / se } else { 0.0 };
                            let _ = tx.try_send(AudioEvent::DiagTrace(DetectorTracePoint {
                                audio_time: physical_t - fine_trim_sec,
                                selected_peak: diag_sel_peak,
                                channel_peaks: diag_ch_peaks,
                                fast_env: diag_max_fast,
                                slow_env: se,
                                ratio,
                                armed,
                                threshold,
                            }));
                            diag_trace_acc = 0;
                            diag_sel_peak = 0.0;
                            diag_ch_peaks = [0.0; 4];
                            diag_max_fast = 0.0;
                        }
                    } else if let Some(ref mut buf) = diag_audio_buf
                        && !buf.is_empty()
                    {
                        buf.clear();
                        diag_trace_acc = 0;
                        diag_sel_peak = 0.0;
                        diag_ch_peaks = [0.0; 4];
                        diag_max_fast = 0.0;
                    }

                    if acc_samples >= frame_emit_interval {
                        let rms = (acc_sum_sq / f64::from(acc_samples)).sqrt() as f32;
                        let physical_t = capture_start + (frame_idx as f64 / sr) - hw_in_sec;
                        let _ = tx.try_send(AudioEvent::Frame(NativeFrameEvent {
                            rms,
                            peak: acc_peak,
                            channel_peaks: ch_peaks,
                            audio_time: physical_t - fine_trim_sec,
                        }));
                        acc_sum_sq = 0.0;
                        acc_peak = 0.0;
                        ch_peaks = [0.0; 4];
                        acc_samples = 0;
                    }
                }
                if rig_monitoring {
                    live_rig.record_external_input_peak(cb_peak);
                }
                let _ = &poly_stop_guard;
            },
            move |err| {
                eprintln!("Native audio input stream error: {err}");
                let detail = err.to_string();
                let Some(is_fatal) =
                    classify_stream_error(err.kind(), &detail, cfg!(target_os = "ios"))
                else {
                    return;
                };
                let _ = err_tx.try_send(AudioEvent::StreamError {
                    is_fatal,
                    message: format!("Input stream error: {detail}"),
                });
            },
            None,
        )
        .map_err(|e| format!("Failed to open input stream: {e}"))
}

#[expect(
    clippy::too_many_lines,
    reason = "Real-time output callback combines sample-accurate click synthesis with hosted RigChain or dry monitoring"
)]
fn build_output_stream_typed<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    params: Arc<SharedParams>,
    tx: Sender<AudioEvent>,
    monitor_ring: Arc<SampleRing>,
    buffer_frames: usize,
    mut external_rig: ExternalRigProcessor,
) -> Result<Stream, String>
where
    T: cpal::SizedSample + cpal::FromSample<f32>,
{
    let channels = config.channels.max(1) as usize;
    let sr = f64::from(config.sample_rate);
    let sr_f32 = config.sample_rate as f32;

    let mut click_voice = ClickVoice::new();
    let mut monitor_drain = GuitarMonitorDrain::new(buffer_frames, sr_f32);
    let mut dry_scratch = vec![0.0_f32; MAX_BLOCK];
    let mut was_playing = false;
    let mut clock = RhythmClock::default();
    let mut bar_start_time: f64 = 0.0;
    let mut last_bpm: f64 = 0.0;
    let mut last_ping_seq: u32 = params.loopback_trigger_seq.load(Ordering::Relaxed);
    let err_tx = tx.clone();

    device
        .build_output_stream(
            *config,
            move |data: &mut [T], info: &cpal::OutputCallbackInfo| {
                let cb_now = now_secs();
                let ts = info.timestamp();
                let playback_start = stream_instant_to_secs(ts.playback, ts.callback, cb_now);
                let hw_out_sec =
                    params.output_hw_latency_us.load(Ordering::Relaxed) as f64 / 1_000_000.0;

                let playing = params.rhythm_running();
                let bpm = f64::from(params.bpm.load(Ordering::Relaxed).max(30));
                let click_sub_code = params.click_subdivision_code.load(Ordering::Relaxed);
                let bar_dur_sec = (60.0 / bpm) * 4.0;
                let samples_per_tick = bar_dur_sec * sr / f64::from(TICKS_PER_BAR);
                let is_loopback = params.loopback_active.load(Ordering::Relaxed);
                // Match the web trainer's default mix while preserving the calibration ping.
                let click_gain = if is_loopback { 1.0 } else { 0.85 };
                external_rig.apply_commands();
                let rig_active = !is_loopback && external_rig.is_active();
                let dry_monitor_active =
                    !is_loopback && !rig_active && params.monitor_enabled.load(Ordering::Relaxed);
                let monitor_gain = params.monitor_gain();
                let block_frames = data.len() / channels;
                monitor_drain.begin_block(
                    &monitor_ring,
                    block_frames,
                    rig_active || dry_monitor_active,
                );

                // Check for loopback ping request
                let ping_seq = params.loopback_trigger_seq.load(Ordering::Relaxed);
                let mut fire_ping_at_start = if ping_seq == last_ping_seq {
                    false
                } else {
                    last_ping_seq = ping_seq;
                    true
                };

                if playing && !was_playing {
                    clock = RhythmClock::default();
                }
                was_playing = playing;

                // The RigChain and dry-output paths share one sample clock. Extra
                // clicks must never create extra targets or waveform markers.
                let mut advance_rhythm = |frame_idx: usize, voice: &mut ClickVoice| {
                    if !playing {
                        return;
                    }
                    let Some((bar_index, tick)) = clock.advance(samples_per_tick) else {
                        return;
                    };
                    if let Some(tier) = params.click_cycle.tier(bar_index, tick, click_sub_code) {
                        voice.trigger_click(sr_f32, tier, params.sound_for_tier(tier));
                    }
                    let Some(slot_in_bar) = grade_slot(tick) else {
                        return;
                    };
                    let exact_audio_time = playback_start + frame_idx as f64 / sr + hw_out_sec;
                    if slot_in_bar == 0 || (bpm - last_bpm).abs() > 0.1 {
                        bar_start_time =
                            exact_audio_time - f64::from(slot_in_bar) * (bar_dur_sec / 16.0);
                        last_bpm = bpm;
                    }
                    let _ = tx.try_send(AudioEvent::Step(NativeStepEvent {
                        slot_in_bar,
                        bar_index,
                        audio_time: exact_audio_time,
                        bar_start_time,
                        bar_duration_sec: bar_dur_sec,
                    }));
                };

                let silence = T::from_sample(0.0_f32);
                let mut frame_idx = 0usize;

                for chunk_data in data.chunks_mut(channels * MAX_BLOCK) {
                    let chunk_frames = chunk_data.len() / channels;
                    if rig_active {
                        for dst in &mut dry_scratch[..chunk_frames] {
                            *dst = monitor_drain.next_sample(&monitor_ring, true, 1.0);
                        }
                        let (wet_l, wet_r) =
                            external_rig.process_mono_block(&dry_scratch[..chunk_frames]);
                        for (i, frame) in chunk_data.chunks_exact_mut(channels).enumerate() {
                            if fire_ping_at_start && frame_idx == 0 {
                                click_voice.trigger_loopback_ping(sr_f32);
                                let physical_emit = playback_start + hw_out_sec;
                                let _ = tx.try_send(AudioEvent::LoopbackEmit(physical_emit));
                                fire_ping_at_start = false;
                            }
                            advance_rhythm(frame_idx, &mut click_voice);
                            let click_sample = click_voice.next_sample(sr_f32) * click_gain;
                            if channels == 1 {
                                let mono = soft_limit_monitor(
                                    click_sample + f32::midpoint(wet_l[i], wet_r[i]),
                                );
                                frame[0] = T::from_sample(mono);
                            } else {
                                let out_l =
                                    T::from_sample(soft_limit_monitor(click_sample + wet_l[i]));
                                let out_r =
                                    T::from_sample(soft_limit_monitor(click_sample + wet_r[i]));
                                write_stereo_pair_frame(frame, out_l, out_r, silence);
                            }
                            frame_idx += 1;
                        }
                    } else {
                        for frame in chunk_data.chunks_exact_mut(channels) {
                            if fire_ping_at_start && frame_idx == 0 {
                                click_voice.trigger_loopback_ping(sr_f32);
                                let physical_emit = playback_start + hw_out_sec;
                                let _ = tx.try_send(AudioEvent::LoopbackEmit(physical_emit));
                                fire_ping_at_start = false;
                            }
                            advance_rhythm(frame_idx, &mut click_voice);
                            let click_sample = click_voice.next_sample(sr_f32) * click_gain;
                            let guitar_sample = monitor_drain.next_sample(
                                &monitor_ring,
                                dry_monitor_active,
                                monitor_gain,
                            );
                            let mixed = soft_limit_monitor(click_sample + guitar_sample);
                            let out = T::from_sample(mixed);
                            write_stereo_monitor_frame(frame, out, silence);
                            frame_idx += 1;
                        }
                    }
                }
            },
            move |err| {
                eprintln!("Native audio output stream error: {err}");
                let detail = err.to_string();
                let Some(is_fatal) =
                    classify_stream_error(err.kind(), &detail, cfg!(target_os = "ios"))
                else {
                    return;
                };
                let _ = err_tx.try_send(AudioEvent::StreamError {
                    is_fatal,
                    message: format!("Output stream error: {detail}"),
                });
            },
            None,
        )
        .map_err(|e| format!("Failed to open output stream: {e}"))
}

#[expect(
    clippy::too_many_arguments,
    reason = "Forwards app handle, event receiver, diagnostics recycle sender, stop flag, shared state, and recovery channel"
)]
fn spawn_event_dispatcher(
    app: AppHandle,
    rx: Receiver<AudioEvent>,
    diag_recycle_tx: Sender<Vec<[f32; 4]>>,
    stop_flag: Arc<AtomicBool>,
    loopback: Arc<Mutex<LoopbackState>>,
    diagnostics: Arc<Mutex<DiagnosticRecorder>>,
    cmd_tx: Sender<StreamCommand>,
    generation: u64,
) {
    thread::spawn(move || {
        let mut stream_error_count: u32 = 0;
        let mut recovery_requested = false;
        while !stop_flag.load(Ordering::Relaxed) {
            match rx.recv_timeout(Duration::from_millis(25)) {
                Ok(AudioEvent::Frame(payload)) => {
                    let _ = app.emit("rhythm:frame", payload);
                }
                Ok(AudioEvent::Attack(payload)) => {
                    if let Ok(mut rec) = diagnostics.lock() {
                        rec.push_attack(payload.clone());
                    }
                    let _ = app.emit("rhythm:attack", payload);
                }
                Ok(AudioEvent::Step(payload)) => {
                    if let Ok(mut rec) = diagnostics.lock() {
                        rec.push_step(payload.clone());
                    }
                    let _ = app.emit("rhythm:step", payload);
                }
                Ok(AudioEvent::Pitch(payload)) => {
                    let _ = app.emit("rhythm:pitch", payload);
                }
                Ok(AudioEvent::PolyTuner(payload)) => {
                    let _ = app.emit("rhythm:poly-tuner", *payload);
                }
                Ok(AudioEvent::LoopbackEmit(t)) => {
                    if let Ok(mut lb) = loopback.lock() {
                        lb.emitted.push(t);
                    }
                }
                Ok(AudioEvent::LoopbackArrive(t)) => {
                    if let Ok(mut lb) = loopback.lock() {
                        lb.arrivals.push(t);
                    }
                }
                Ok(AudioEvent::DiagAudio(mut chunk)) => {
                    if let Ok(mut rec) = diagnostics.lock() {
                        rec.push_audio_chunk(&chunk);
                    }
                    chunk.clear();
                    let _ = diag_recycle_tx.try_send(chunk);
                }
                Ok(AudioEvent::DiagTrace(point)) => {
                    if let Ok(mut rec) = diagnostics.lock() {
                        rec.push_trace(point);
                    }
                }
                Ok(AudioEvent::StreamError { is_fatal, message }) => {
                    stream_error_count = stream_error_count.saturating_add(1);
                    if !recovery_requested
                        && (is_fatal || stream_error_count >= STREAM_ERROR_RECOVERY_THRESHOLD)
                    {
                        recovery_requested = true;
                        let _ = cmd_tx.try_send(StreamCommand::Recover {
                            generation,
                            reason: message,
                        });
                    }
                }
                Err(crossbeam_channel::RecvTimeoutError::Timeout) => {}
                Err(crossbeam_channel::RecvTimeoutError::Disconnected) => break,
            }
        }
    });
}

/// Classifies a `cpal` stream callback error into `None` (ignore benign OS advisory),
/// `Some(false)` (transient/non-fatal), or `Some(true)` (fatal instability requiring recovery).
fn classify_stream_error(kind: cpal::ErrorKind, detail: &str, is_ios: bool) -> Option<bool> {
    if matches!(
        kind,
        cpal::ErrorKind::DeviceChanged | cpal::ErrorKind::RealtimeDenied
    ) {
        return None;
    }
    // On iOS, `cpal`'s `SessionEventManager` maps `AVAudioSessionRouteChangeNotification`
    // (`CategoryChange`, `Override`, `RouteConfigurationChange`) to
    // `StreamInvalidated("Audio route changed")` without stopping the `RemoteIO` AudioUnit.
    // Treating that notification as fatal causes an endless reopen -> route-change -> step-up
    // crash loop up to 1024 frames.
    if is_ios
        && kind == cpal::ErrorKind::StreamInvalidated
        && detail.contains("Audio route changed")
    {
        return None;
    }
    Some(matches!(
        kind,
        cpal::ErrorKind::DeviceNotAvailable
            | cpal::ErrorKind::StreamInvalidated
            | cpal::ErrorKind::HostUnavailable
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_sound_keys_select_the_matching_native_voice_and_fall_back_to_wood() {
        let params = SharedParams::new();
        for &sound in ClickSound::ALL {
            params.set_sounds(Some(sound.web_key()), None);
            assert_eq!(params.sound_for_tier(1), sound.as_code());
            assert_eq!(params.sound_for_tier(2), sound.as_code());
        }
        params.set_sounds(Some("unknown"), None);
        assert_eq!(params.sound_for_tier(1), ClickSound::Wood.as_code());
    }

    #[test]
    fn only_accented_pulses_use_the_second_voice() {
        let params = SharedParams::new();
        params.set_sounds(Some("clave-low"), Some("clave-african"));
        params.set_sounds(None, None);
        assert_eq!(params.sound_for_tier(0), ClickSound::ClaveLow.as_code());
        assert_eq!(params.sound_for_tier(1), ClickSound::ClaveLow.as_code());
        assert_eq!(params.sound_for_tier(2), ClickSound::ClaveAfrican.as_code());
        params.set_sounds(None, Some("clave-warm"));
        assert_eq!(params.sound_for_tier(2), ClickSound::ClaveWarm.as_code());
        params.set_sounds(Some("clave-low"), None);
        assert_eq!(params.sound_for_tier(2), ClickSound::ClaveLow.as_code());
    }

    #[test]
    fn recovery_preserves_tempo_and_muted_downbeat_and_honors_a_stop() {
        let params = SharedParams::new();
        let mut pattern = [0; TICKS_PER_BAR as usize];
        pattern[8] = 3;
        params.click_cycle.set(&pattern);
        params.bpm.store(157, Ordering::Relaxed);
        params.metronome_playing.store(true, Ordering::Relaxed);
        params.begin_recovery();
        assert!(!params.rhythm_running());
        params.reopening.store(false, Ordering::Release);
        assert!(params.rhythm_running());
        assert_eq!(params.bpm.load(Ordering::Relaxed), 157);
        assert_eq!(params.click_cycle.tier(0, 0, 1), None);
        assert_eq!(params.click_cycle.tier(0, 8, 1), Some(2));

        params.begin_recovery();
        params.metronome_playing.store(false, Ordering::Relaxed);
        params.reopening.store(false, Ordering::Release);
        assert!(!params.rhythm_running());
    }

    #[test]
    fn studio_triplets_use_native_samples_without_creating_grading_slots() {
        let mut clock = RhythmClock::default();
        let cycle = ClickCycle::new();
        let mut pattern = [0; TICKS_PER_BAR as usize];
        for tick in (0..pattern.len()).step_by(8) {
            pattern[tick] = if tick == 0 { 3 } else { 1 };
        }
        cycle.set(&pattern);
        let mut clicks = Vec::new();
        let mut slots = Vec::new();
        for sample in 0..96_000 {
            let Some((bar, tick)) = clock.advance(1_000.0) else {
                continue;
            };
            if cycle.tier(bar, tick, 1).is_some() {
                clicks.push(sample);
            }
            if let Some(slot) = grade_slot(tick) {
                slots.push((sample, slot));
            }
        }
        assert_eq!(clicks, (0..12).map(|i| i * 8_000).collect::<Vec<_>>());
        assert_eq!(slots, (0..16).map(|i| (i * 6_000, i)).collect::<Vec<_>>());
        assert_eq!(clock.advance(1_000.0), Some((1, 0)));
    }

    #[test]
    fn studio_clicks_cycle_across_bars_and_can_restore_legacy_subdivision() {
        let cycle = ClickCycle::new();
        let mut pattern = [0; 2 * TICKS_PER_BAR as usize];
        pattern[0] = 3;
        pattern[96 + 9] = 2;
        cycle.set(&pattern);
        assert_eq!(cycle.tier(0, 0, 1), Some(2));
        assert_eq!(cycle.tier(1, 0, 1), None);
        assert_eq!(cycle.tier(3, 9, 1), Some(1));
        cycle.set(&[3]); // malformed patches leave the active pattern alone
        assert_eq!(cycle.tier(1, 9, 1), Some(1));
        cycle.set(&[]);
        for tick in 0..TICKS_PER_BAR {
            assert_eq!(cycle.tier(0, tick, 3).is_some(), tick.is_multiple_of(6));
        }
    }

    #[test]
    fn double_buffered_click_cycle_swaps_cleanly_and_resets_on_malformed_start_config() {
        let params = SharedParams::new();
        let mut custom = vec![0u8; TICKS_PER_BAR as usize];
        custom[8] = 3;
        params.click_cycle.set(&custom);
        assert_eq!(params.click_cycle.tier(0, 8, 1), Some(2));
        assert_eq!(params.click_cycle.tier(0, 0, 1), None);

        // Swap to a 2-bar cycle across banks and verify prior bank data is not visible.
        let mut two_bar = vec![0u8; 2 * TICKS_PER_BAR as usize];
        two_bar[TICKS_PER_BAR as usize + 12] = 2;
        params.click_cycle.set(&two_bar);
        assert_eq!(params.click_cycle.tier(0, 8, 1), None);
        assert_eq!(params.click_cycle.tier(1, 12, 1), Some(1));

        // A new Start config with malformed click_pulses must clear the previous cycle.
        let cfg = EngineStartConfig {
            input_device: None,
            output_device: None,
            buffer_frames: 256,
            channel_mode: String::from("auto"),
            bpm: 120,
            threshold: 0.045,
            sound_type: String::from("woodblock"),
            accent_sound: None,
            fine_trim_ms: 0.0,
            click_subdivision: Some(String::from("1/4")),
            click_pulses: Some(vec![99]),
            pitch_window_ms: None,
            min_pitch_hz: None,
            onset_profile: None,
            monitor_enabled: None,
            monitor_gain: None,
        };
        params.apply_start_config(&cfg);
        assert_eq!(params.click_cycle.tier(0, 8, 1), None);
        assert_eq!(params.click_cycle.tier(1, 12, 1), None);
        // Legacy 1/4 subdivision is active again (downbeat tier 2, other beats tier 1).
        assert_eq!(params.click_cycle.tier(0, 0, 1), Some(2));
        assert_eq!(params.click_cycle.tier(0, 24, 1), Some(1));
    }

    #[test]
    fn ios_advisory_audio_route_changed_is_ignored_instead_of_fatal() {
        assert_eq!(
            classify_stream_error(
                cpal::ErrorKind::StreamInvalidated,
                "Audio route changed",
                true
            ),
            None
        );
        // Real iOS interruptions or device removals still trigger recovery.
        assert_eq!(
            classify_stream_error(
                cpal::ErrorKind::StreamInvalidated,
                "Audio session interrupted",
                true
            ),
            Some(true)
        );
        assert_eq!(
            classify_stream_error(
                cpal::ErrorKind::DeviceNotAvailable,
                "Device disconnected",
                true
            ),
            Some(true)
        );
        // Desktop StreamInvalidated remains fatal.
        assert_eq!(
            classify_stream_error(
                cpal::ErrorKind::StreamInvalidated,
                "Audio route changed",
                false
            ),
            Some(true)
        );
        // Benign DeviceChanged / RealtimeDenied are always ignored.
        assert_eq!(
            classify_stream_error(cpal::ErrorKind::DeviceChanged, "route", false),
            None
        );
        assert_eq!(
            classify_stream_error(cpal::ErrorKind::RealtimeDenied, "rt", true),
            None
        );
    }

    #[test]
    fn diag_audio_pool_recycles_chunks_without_reallocation_or_backpressure_drops() {
        use std::collections::HashSet;

        let pool = DiagBufferPool::new();
        let mut initial_ptrs = HashSet::new();
        let mut drained = Vec::new();
        while let Ok(buf) = pool.rx.try_recv() {
            assert_eq!(buf.capacity(), DIAG_CHUNK_FRAMES);
            initial_ptrs.insert(buf.as_ptr() as usize);
            drained.push(buf);
        }
        assert_eq!(initial_ptrs.len(), DIAG_CHUNK_POOL_SIZE);
        for buf in drained {
            pool.tx.try_send(buf).expect("refill diag pool");
        }

        let (tx, rx) = bounded::<AudioEvent>(4);
        let mut active_buf = pool.rx.try_recv().ok();

        // Emit more chunks than `tx` capacity (4) while dispatcher consumes & recycles.
        for cycle in 0..40 {
            for s in 0..DIAG_CHUNK_FRAMES {
                let v = (cycle * DIAG_CHUNK_FRAMES + s) as f32;
                push_diag_audio_frame(&mut active_buf, &pool.rx, &pool.tx, &tx, [v, 0.0, 0.0, 0.0]);
            }
            while let Ok(AudioEvent::DiagAudio(mut chunk)) = rx.try_recv() {
                assert_eq!(chunk.len(), DIAG_CHUNK_FRAMES);
                assert_eq!(chunk.capacity(), DIAG_CHUNK_FRAMES);
                assert!(
                    initial_ptrs.contains(&(chunk.as_ptr() as usize)),
                    "diag chunk allocated outside preallocated pool"
                );
                chunk.clear();
                pool.tx.try_send(chunk).expect("recycle diag chunk");
            }
        }

        // Fill `tx` completely without draining to test backpressure recovery.
        for _ in 0..8 {
            for _ in 0..DIAG_CHUNK_FRAMES {
                push_diag_audio_frame(
                    &mut active_buf,
                    &pool.rx,
                    &pool.tx,
                    &tx,
                    [0.5, 0.0, 0.0, 0.0],
                );
            }
        }
        while let Ok(AudioEvent::DiagAudio(mut chunk)) = rx.try_recv() {
            chunk.clear();
            pool.tx.try_send(chunk).expect("recycle after backpressure");
        }
        if let Some(mut buf) = active_buf.take() {
            buf.clear();
            pool.tx.try_send(buf).expect("return active buf");
        }
        let mut count = 0usize;
        while let Ok(buf) = pool.rx.try_recv() {
            assert!(initial_ptrs.contains(&(buf.as_ptr() as usize)));
            count += 1;
        }
        assert_eq!(count, DIAG_CHUNK_POOL_SIZE);
    }

    #[test]
    fn apply_start_config_guards_nan_threshold_and_clamps_fine_trim_ms() {
        let params = SharedParams::new();
        let nan_cfg = EngineStartConfig {
            input_device: None,
            output_device: None,
            buffer_frames: 64,
            channel_mode: "auto".to_string(),
            bpm: 120,
            threshold: f32::NAN,
            sound_type: "wood".to_string(),
            accent_sound: None,
            fine_trim_ms: f64::NAN,
            click_subdivision: None,
            click_pulses: None,
            pitch_window_ms: None,
            min_pitch_hz: None,
            onset_profile: None,
            monitor_enabled: None,
            monitor_gain: None,
        };
        params.apply_start_config(&nan_cfg);
        assert_eq!(params.threshold_milli.load(Ordering::Relaxed), 45);
        assert_eq!(params.fine_trim_micros.load(Ordering::Relaxed), 0);

        let extreme_cfg = EngineStartConfig {
            threshold: f32::INFINITY,
            fine_trim_ms: 9999.0,
            ..nan_cfg.clone()
        };
        params.apply_start_config(&extreme_cfg);
        assert_eq!(params.threshold_milli.load(Ordering::Relaxed), 45);
        assert_eq!(params.fine_trim_micros.load(Ordering::Relaxed), 100_000);

        let neg_extreme_cfg = EngineStartConfig {
            threshold: 0.12,
            fine_trim_ms: -500.0,
            ..nan_cfg
        };
        params.apply_start_config(&neg_extreme_cfg);
        assert_eq!(params.threshold_milli.load(Ordering::Relaxed), 120);
        assert_eq!(params.fine_trim_micros.load(Ordering::Relaxed), -100_000);
    }

    #[test]
    fn validate_desktop_sample_rates_allows_matching_and_rejects_mismatched_devices() {
        assert!(
            validate_desktop_sample_rates("Scarlett 2i2", 48_000, "Scarlett 2i2", 48_000).is_ok()
        );
        assert!(validate_desktop_sample_rates("USB Mic", 44_100, "Speakers", 44_100).is_ok());

        let err = validate_desktop_sample_rates(
            "USB Guitar Interface",
            44_100,
            "Studio Monitors",
            48_000,
        )
        .expect_err("mismatched desktop sample rates must return an error");
        assert!(err.contains("USB Guitar Interface"));
        assert!(err.contains("44.1 kHz"));
        assert!(err.contains("Studio Monitors"));
        assert!(err.contains("48.0 kHz"));
        assert!(err.contains("Set both to the same rate"));
    }

    #[test]
    fn resolve_stream_pair_buffers_protects_webkit_quantum_on_shared_outputs() {
        // Native rhythm/monitoring on a dedicated duplex device keeps explicit 32/64-frame requests.
        assert_eq!(
            resolve_stream_pair_buffers(BufferSize::Fixed(32), 32, false, false),
            (BufferSize::Fixed(32), BufferSize::Fixed(32), 32, 32)
        );

        // Split-device macOS sessions keep low-latency input (32f) while clamping the separate
        // physical output device to >= 128 frames so WKWebView AudioWorklets never starve.
        assert_eq!(
            resolve_stream_pair_buffers(BufferSize::Fixed(32), 32, false, true),
            (BufferSize::Fixed(32), BufferSize::Fixed(128), 32, 128)
        );

        // Input-only pitch/onset tracking on a same-device duplex interface clamps both scopes
        // to >= 128 frames while WKWebView plays simultaneous exercise audio on that device.
        assert_eq!(
            resolve_stream_pair_buffers(BufferSize::Fixed(64), 64, true, true),
            (BufferSize::Fixed(128), BufferSize::Fixed(128), 128, 128)
        );

        // Larger fixed sizes and driver defaults pass through unchanged.
        assert_eq!(
            resolve_stream_pair_buffers(BufferSize::Fixed(256), 256, true, true),
            (BufferSize::Fixed(256), BufferSize::Fixed(256), 256, 256)
        );
        assert_eq!(
            resolve_stream_pair_buffers(BufferSize::Default, 512, true, true),
            (BufferSize::Default, BufferSize::Default, 512, 512)
        );
    }
}
