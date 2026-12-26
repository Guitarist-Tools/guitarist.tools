use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::thread;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream, StreamConfig};
use crossbeam_channel::{Receiver, Sender, bounded};
use rig_core::rig::engine::LiveRigEngine;
use rig_core::rig::ring::SampleRing;
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};

use crate::audio::devices::{buffer_fallback_candidates, resolve_stream_spec, select_device};
use crate::audio::hal::device_nominal_sample_rate;

/// Virtual device identifier representing the processed stereo output of `LiveRigEngine`.
pub const LIVE_RIG_CAPTURE_DEVICE_ID: &str = "__live_rig__";

/// Binary packet header layout (16 bytes, little-endian):
/// - [0..4]   u32 magic (`0x4754_4132` = "GTA2")
/// - [4..8]   u32 `sample_rate`
/// - [8..12]  f32 peak (0..1)
/// - [12..16] f32 rms  (0..1)
///
/// Followed by `frame_count * 2` little-endian `f32` interleaved stereo PCM samples
/// (lossless 32-bit float from CoreAudio/WASAPI/ALSA; empty when `streaming_pcm == false`,
/// so preview mode sends only 16 bytes at ~20 Hz).
const PACKET_MAGIC: u32 = 0x4754_4132;
const PACKET_HEADER_BYTES: usize = 16;
const METER_INTERVAL_MS: u32 = 50;
const PCM_BATCH_MS: u32 = 8;
const INPUT_BUFFER_FRAMES: u32 = 256;
const INPUT_RING_CAPACITY: usize = 65_536; // ~680 ms of interleaved stereo [L, R] @ 48 kHz

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecordingChannelMode {
    Ch12 = 0,
    Ch1Mono = 1,
    Ch2Mono = 2,
    Ch34 = 3,
}

impl RecordingChannelMode {
    pub fn from_str(mode: &str) -> Self {
        match mode {
            "ch1-mono" => Self::Ch1Mono,
            "ch2-mono" => Self::Ch2Mono,
            "ch3-4" => Self::Ch34,
            _ => Self::Ch12,
        }
    }

    pub const fn from_code(code: u8) -> Self {
        match code {
            1 => Self::Ch1Mono,
            2 => Self::Ch2Mono,
            3 => Self::Ch34,
            _ => Self::Ch12,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayAlongCaptureInfo {
    pub device_name: String,
    pub channels: u16,
    pub sample_rate: u32,
    pub buffer_frames: u32,
}

enum CaptureCommand {
    Start {
        device_name: Option<String>,
        channel_mode: RecordingChannelMode,
        live_rig: Arc<LiveRigEngine>,
        on_packet: Channel<InvokeResponseBody>,
        reply: Sender<Result<PlayAlongCaptureInfo, String>>,
    },
    Stop {
        reply: Sender<()>,
    },
}

enum CaptureSource {
    Cpal { _stream: Stream },
    LiveRig(Arc<LiveRigEngine>),
}

impl Drop for CaptureSource {
    fn drop(&mut self) {
        if let Self::LiveRig(engine) = self {
            engine.disable_wet_tap();
        }
    }
}

struct RunningCapture {
    stop_forwarder: Arc<AtomicBool>,
    reader_handle: Option<thread::JoinHandle<()>>,
    forwarder_handle: Option<thread::JoinHandle<()>>,
    source: CaptureSource,
}

impl RunningCapture {
    /// Stops background threads and joins the SPSC ring consumer BEFORE dropping `CaptureSource`
    /// (which stops the `cpal` stream or calls `live_rig.disable_wet_tap()` and drains the ring),
    /// preserving single-consumer safety.
    fn stop_and_join(mut self) {
        self.stop_forwarder.store(true, Ordering::Release);
        if let Some(handle) = self.reader_handle.take() {
            let _ = handle.join();
        }
        if let Some(handle) = self.forwarder_handle.take() {
            let _ = handle.join();
        }
        drop(self.source);
    }
}

struct CaptureSharedState {
    channel_mode: AtomicU8,
    streaming_pcm: AtomicBool,
}

/// Manages an input-only native CoreAudio / WASAPI / ALSA capture stream for Play-Along Video
/// Recording. Because it opens ONLY the selected input device via `cpal` (never `WebKit`'s
/// `CoreAudioSharedUnit` / `VoiceProcessingIO`), opening the Video Recorder panel while a song
/// plays through `MacBook` speakers causes zero speaker dropout while keeping guitar/mic meters
/// and recording audio live immediately.
pub struct PlayAlongAudioCapture {
    cmd_tx: Option<Sender<CaptureCommand>>,
    owner_handle: Option<thread::JoinHandle<()>>,
    shared: Arc<CaptureSharedState>,
}

impl PlayAlongAudioCapture {
    pub fn new() -> Self {
        let shared = Arc::new(CaptureSharedState {
            channel_mode: AtomicU8::new(RecordingChannelMode::Ch12 as u8),
            streaming_pcm: AtomicBool::new(false),
        });
        let (cmd_tx, cmd_rx) = bounded::<CaptureCommand>(16);
        let worker_shared = Arc::clone(&shared);

        let owner_handle = thread::spawn(move || {
            run_capture_owner_loop(cmd_rx, worker_shared);
        });

        Self {
            cmd_tx: Some(cmd_tx),
            owner_handle: Some(owner_handle),
            shared,
        }
    }

    pub fn start(
        &self,
        device_name: Option<String>,
        channel_mode: &str,
        live_rig: Arc<LiveRigEngine>,
        on_packet: Channel<InvokeResponseBody>,
    ) -> Result<PlayAlongCaptureInfo, String> {
        let mode = RecordingChannelMode::from_str(channel_mode);
        self.shared
            .channel_mode
            .store(mode as u8, Ordering::Relaxed);
        let cmd_tx = self
            .cmd_tx
            .as_ref()
            .ok_or_else(|| "Native audio capture worker is unavailable.".to_string())?;
        let (reply_tx, reply_rx) = bounded(1);
        cmd_tx
            .send(CaptureCommand::Start {
                device_name,
                channel_mode: mode,
                live_rig,
                on_packet,
                reply: reply_tx,
            })
            .map_err(|_| "Native audio capture worker is unavailable.".to_string())?;
        reply_rx
            .recv()
            .map_err(|_| "Native audio capture worker closed unexpectedly.".to_string())?
    }

    pub fn stop(&self) {
        self.shared.streaming_pcm.store(false, Ordering::Relaxed);
        let Some(cmd_tx) = self.cmd_tx.as_ref() else {
            return;
        };
        let (reply_tx, reply_rx) = bounded(1);
        if cmd_tx
            .send(CaptureCommand::Stop { reply: reply_tx })
            .is_ok()
        {
            let _ = reply_rx.recv();
        }
    }

    pub fn set_channel_mode(&self, channel_mode: &str) {
        let mode = RecordingChannelMode::from_str(channel_mode);
        self.shared
            .channel_mode
            .store(mode as u8, Ordering::Relaxed);
    }

    pub fn set_streaming(&self, enabled: bool) {
        self.shared.streaming_pcm.store(enabled, Ordering::Relaxed);
    }
}

impl Drop for PlayAlongAudioCapture {
    fn drop(&mut self) {
        self.shared.streaming_pcm.store(false, Ordering::Relaxed);
        drop(self.cmd_tx.take());
        if let Some(handle) = self.owner_handle.take() {
            let _ = handle.join();
        }
    }
}

fn run_capture_owner_loop(cmd_rx: Receiver<CaptureCommand>, shared: Arc<CaptureSharedState>) {
    let mut active: Option<RunningCapture> = None;

    while let Ok(cmd) = cmd_rx.recv() {
        match cmd {
            CaptureCommand::Stop { reply } => {
                if let Some(prev) = active.take() {
                    prev.stop_and_join();
                }
                let _ = reply.send(());
            }
            CaptureCommand::Start {
                device_name,
                channel_mode,
                live_rig,
                on_packet,
                reply,
            } => {
                if let Some(prev) = active.take() {
                    prev.stop_and_join();
                }
                shared.streaming_pcm.store(false, Ordering::Relaxed);
                shared
                    .channel_mode
                    .store(channel_mode as u8, Ordering::Relaxed);
                let result = if device_name.as_deref() == Some(LIVE_RIG_CAPTURE_DEVICE_ID) {
                    open_live_rig_wet_tap(live_rig, Arc::clone(&shared), on_packet)
                } else {
                    open_input_only_stream(device_name.as_deref(), Arc::clone(&shared), on_packet)
                };
                match result {
                    Ok((running, info)) => {
                        active = Some(running);
                        let _ = reply.send(Ok(info));
                    }
                    Err(err) => {
                        let _ = reply.send(Err(err));
                    }
                }
            }
        }
    }

    if let Some(prev) = active.take() {
        prev.stop_and_join();
    }
}

fn resolve_channel_indices(mode: RecordingChannelMode, channels: usize) -> (usize, usize) {
    let max_idx = channels.saturating_sub(1);
    let clamp = |idx: usize| idx.min(max_idx);
    match mode {
        RecordingChannelMode::Ch1Mono => (0, 0),
        RecordingChannelMode::Ch2Mono => {
            let ch = clamp(1);
            (ch, ch)
        }
        RecordingChannelMode::Ch34 => {
            if channels >= 4 {
                (2, 3)
            } else if channels >= 3 {
                (2, 2)
            } else {
                (0, clamp(1))
            }
        }
        RecordingChannelMode::Ch12 => (0, clamp(1)),
    }
}

fn encode_packet(sample_rate: u32, peak: f32, rms: f32, stereo_f32: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(PACKET_HEADER_BYTES + stereo_f32.len() * 4);
    bytes.extend_from_slice(&PACKET_MAGIC.to_le_bytes());
    bytes.extend_from_slice(&sample_rate.to_le_bytes());
    bytes.extend_from_slice(&peak.clamp(0.0, 1.0).to_le_bytes());
    bytes.extend_from_slice(&rms.clamp(0.0, 1.0).to_le_bytes());
    for &s in stereo_f32 {
        bytes.extend_from_slice(&s.to_le_bytes());
    }
    bytes
}

struct InputAccumulator {
    sample_rate: u32,
    channels: usize,
    already_stereo: bool,
    shared: Arc<CaptureSharedState>,
    pkt_tx: Sender<Vec<u8>>,
    meter_frames_target: usize,
    pcm_frames_target: usize,
    frames_since_meter: usize,
    meter_peak: f32,
    meter_sum_sq: f64,
    meter_samples: usize,
    pcm_buf: Vec<f32>,
    pcm_peak: f32,
    pcm_sum_sq: f64,
}

impl InputAccumulator {
    fn new_stereo(
        sample_rate: u32,
        shared: Arc<CaptureSharedState>,
        pkt_tx: Sender<Vec<u8>>,
    ) -> Self {
        let meter_frames_target =
            ((u64::from(sample_rate) * u64::from(METER_INTERVAL_MS)) / 1000).max(256) as usize;
        let pcm_frames_target =
            ((u64::from(sample_rate) * u64::from(PCM_BATCH_MS)) / 1000).max(256) as usize;
        Self {
            sample_rate,
            channels: 2,
            already_stereo: true,
            shared,
            pkt_tx,
            meter_frames_target,
            pcm_frames_target,
            frames_since_meter: 0,
            meter_peak: 0.0,
            meter_sum_sq: 0.0,
            meter_samples: 0,
            pcm_buf: Vec::with_capacity(pcm_frames_target * 2 + 128),
            pcm_peak: 0.0,
            pcm_sum_sq: 0.0,
        }
    }

    fn process_interleaved_f32(&mut self, samples: &[f32]) {
        let ch = self.channels;
        let (left_idx, right_idx) = if self.already_stereo {
            (0, 1)
        } else {
            let mode =
                RecordingChannelMode::from_code(self.shared.channel_mode.load(Ordering::Relaxed));
            resolve_channel_indices(mode, ch)
        };
        let streaming = self.shared.streaming_pcm.load(Ordering::Relaxed);

        if !streaming && !self.pcm_buf.is_empty() {
            self.pcm_buf.clear();
            self.pcm_peak = 0.0;
            self.pcm_sum_sq = 0.0;
        }

        for frame in samples.chunks_exact(ch) {
            let l = frame[left_idx].clamp(-1.0, 1.0);
            let r = frame[right_idx].clamp(-1.0, 1.0);
            let abs_max = l.abs().max(r.abs());
            let energy = f64::midpoint(f64::from(l) * f64::from(l), f64::from(r) * f64::from(r));

            if streaming {
                if abs_max > self.pcm_peak {
                    self.pcm_peak = abs_max;
                }
                self.pcm_sum_sq += energy;
                self.pcm_buf.push(l);
                self.pcm_buf.push(r);

                if self.pcm_buf.len() >= self.pcm_frames_target * 2 {
                    let frame_count = self.pcm_buf.len() / 2;
                    let rms = (self.pcm_sum_sq / frame_count.max(1) as f64).sqrt() as f32;
                    let packet = encode_packet(self.sample_rate, self.pcm_peak, rms, &self.pcm_buf);
                    let _ = self.pkt_tx.try_send(packet);
                    self.pcm_buf.clear();
                    self.pcm_peak = 0.0;
                    self.pcm_sum_sq = 0.0;
                }
            } else {
                if abs_max > self.meter_peak {
                    self.meter_peak = abs_max;
                }
                self.meter_sum_sq += energy;
                self.meter_samples += 1;
                self.frames_since_meter += 1;

                if self.frames_since_meter >= self.meter_frames_target {
                    let rms = (self.meter_sum_sq / self.meter_samples.max(1) as f64).sqrt() as f32;
                    let packet = encode_packet(self.sample_rate, self.meter_peak, rms, &[]);
                    let _ = self.pkt_tx.try_send(packet);
                    self.frames_since_meter = 0;
                    self.meter_peak = 0.0;
                    self.meter_sum_sq = 0.0;
                    self.meter_samples = 0;
                }
            }
        }
    }
}

fn open_input_only_stream(
    device_name: Option<&str>,
    shared: Arc<CaptureSharedState>,
    on_packet: Channel<InvokeResponseBody>,
) -> Result<(RunningCapture, PlayAlongCaptureInfo), String> {
    let host = cpal::default_host();
    let inputs = host
        .input_devices()
        .map_err(|e| format!("Could not enumerate audio inputs: {e}"))?;
    let device = select_device(inputs, device_name, host.default_input_device())
        .ok_or_else(|| "No audio input device found.".to_string())?;
    let hal_name = device
        .description()
        .map_or_else(|_| "Audio Input".to_string(), |d| d.name().to_string());
    let selection_id =
        rig_core::device_catalog::device_selection_id(&device).unwrap_or_else(|| hal_name.clone());
    let mut spec = resolve_stream_spec(&device, true, INPUT_BUFFER_FRAMES)?;
    // Open at the interface's current clock so CoreAudio never re-clocks the device system-wide.
    if let Some(rate) = device_nominal_sample_rate(&hal_name) {
        spec.config.sample_rate = rate;
    }

    let sample_rate = spec.config.sample_rate;
    let ring = SampleRing::new(INPUT_RING_CAPACITY);
    let candidates =
        buffer_fallback_candidates(spec.config.buffer_size, spec.effective_buffer_frames);
    let mut opened: Option<(Stream, u32)> = None;
    let mut last_err = String::from("Failed opening native audio input stream.");
    for (buf_size, effective_frames) in candidates {
        let candidate_cfg = StreamConfig {
            buffer_size: buf_size,
            ..spec.config
        };
        let stream = match build_typed_input_stream(
            &device,
            &candidate_cfg,
            spec.sample_format,
            Arc::clone(&shared),
            Arc::clone(&ring),
        ) {
            Ok(s) => s,
            Err(err) => {
                eprintln!("[play-along-audio] input failed at {buf_size:?}: {err}");
                last_err = err;
                continue;
            }
        };
        if let Err(err) = stream.play() {
            let msg = format!("Failed starting native audio input stream: {err}");
            eprintln!("[play-along-audio] input start failed at {buf_size:?}: {msg}");
            last_err = msg;
            continue;
        }
        opened = Some((stream, effective_frames));
        break;
    }

    let Some((stream, effective_buffer_frames)) = opened else {
        return Err(last_err);
    };

    let (stop_forwarder, reader_handle, forwarder_handle) =
        spawn_stereo_capture_threads(ring, sample_rate, shared, on_packet);

    let info = PlayAlongCaptureInfo {
        device_name: selection_id,
        channels: spec.config.channels,
        sample_rate,
        buffer_frames: effective_buffer_frames,
    };
    Ok((
        RunningCapture {
            stop_forwarder,
            reader_handle: Some(reader_handle),
            forwarder_handle: Some(forwarder_handle),
            source: CaptureSource::Cpal { _stream: stream },
        },
        info,
    ))
}

fn open_live_rig_wet_tap(
    live_rig: Arc<LiveRigEngine>,
    shared: Arc<CaptureSharedState>,
    on_packet: Channel<InvokeResponseBody>,
) -> Result<(RunningCapture, PlayAlongCaptureInfo), String> {
    let (ring, sample_rate, buffer_frames) = live_rig.enable_wet_tap()?;
    shared
        .channel_mode
        .store(RecordingChannelMode::Ch12 as u8, Ordering::Relaxed);

    let (stop_forwarder, reader_handle, forwarder_handle) =
        spawn_stereo_capture_threads(ring, sample_rate, shared, on_packet);

    let info = PlayAlongCaptureInfo {
        device_name: LIVE_RIG_CAPTURE_DEVICE_ID.to_string(),
        channels: 2,
        sample_rate,
        buffer_frames,
    };
    Ok((
        RunningCapture {
            stop_forwarder,
            reader_handle: Some(reader_handle),
            forwarder_handle: Some(forwarder_handle),
            source: CaptureSource::LiveRig(live_rig),
        },
        info,
    ))
}

fn spawn_stereo_capture_threads(
    ring: Arc<SampleRing>,
    sample_rate: u32,
    shared: Arc<CaptureSharedState>,
    on_packet: Channel<InvokeResponseBody>,
) -> (
    Arc<AtomicBool>,
    thread::JoinHandle<()>,
    thread::JoinHandle<()>,
) {
    let (pkt_tx, pkt_rx) = bounded::<Vec<u8>>(64);
    let stop_forwarder = Arc::new(AtomicBool::new(false));
    let forwarder_handle = spawn_packet_forwarder(pkt_rx, on_packet, Arc::clone(&stop_forwarder));
    let reader_handle = spawn_stereo_ring_reader(
        ring,
        sample_rate,
        shared,
        pkt_tx,
        Arc::clone(&stop_forwarder),
    );
    (stop_forwarder, reader_handle, forwarder_handle)
}

fn spawn_packet_forwarder(
    pkt_rx: Receiver<Vec<u8>>,
    on_packet: Channel<InvokeResponseBody>,
    stop_flag: Arc<AtomicBool>,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        while let Ok(pkt) = pkt_rx.recv() {
            if stop_flag.load(Ordering::Acquire) {
                break;
            }
            if on_packet.send(InvokeResponseBody::Raw(pkt)).is_err() {
                break;
            }
        }
    })
}

fn spawn_stereo_ring_reader(
    ring: Arc<SampleRing>,
    sample_rate: u32,
    shared: Arc<CaptureSharedState>,
    pkt_tx: Sender<Vec<u8>>,
    stop_flag: Arc<AtomicBool>,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut acc = InputAccumulator::new_stereo(sample_rate, shared, pkt_tx);
        let mut batch = Vec::<f32>::with_capacity(1024);
        while !stop_flag.load(Ordering::Acquire) {
            batch.clear();
            while batch.len() < 1024 {
                if ring.len() < 2 {
                    break;
                }
                let Some(l) = ring.pop() else {
                    break;
                };
                let Some(r) = ring.pop() else {
                    break;
                };
                batch.push(l);
                batch.push(r);
            }
            if batch.is_empty() {
                thread::sleep(Duration::from_millis(4));
            } else {
                acc.process_interleaved_f32(&batch);
            }
        }
    })
}

/// Real-time-safe stereo downmix and lock-free SPSC ring push for `cpal` input callbacks.
/// Performs zero heap allocations, zero locks, and always writes complete `[L, R]` stereo pairs.
#[inline]
fn push_downmixed_stereo_to_ring<T>(
    ring: &SampleRing,
    data: &[T],
    channels: usize,
    mode: RecordingChannelMode,
) -> usize
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let ch = channels.max(1);
    let (left_idx, right_idx) = resolve_channel_indices(mode, ch);
    let mut pushed_frames = 0usize;
    for frame in data.chunks_exact(ch) {
        if ring.free_space() < 2 {
            break;
        }
        let l = frame[left_idx].to_sample::<f32>().clamp(-1.0, 1.0);
        let r = frame[right_idx].to_sample::<f32>().clamp(-1.0, 1.0);
        let _ = ring.push(l);
        let _ = ring.push(r);
        pushed_frames += 1;
    }
    pushed_frames
}

fn build_typed_input_stream(
    device: &cpal::Device,
    config: &StreamConfig,
    sample_format: SampleFormat,
    shared: Arc<CaptureSharedState>,
    ring: Arc<SampleRing>,
) -> Result<Stream, String> {
    match sample_format {
        SampleFormat::F32 => build_input_stream_for_sample::<f32>(device, config, shared, ring),
        SampleFormat::I16 => build_input_stream_for_sample::<i16>(device, config, shared, ring),
        SampleFormat::U16 => build_input_stream_for_sample::<u16>(device, config, shared, ring),
        SampleFormat::I32 => build_input_stream_for_sample::<i32>(device, config, shared, ring),
        other => Err(format!("Unsupported audio input sample format: {other:?}")),
    }
}

fn build_input_stream_for_sample<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    shared: Arc<CaptureSharedState>,
    ring: Arc<SampleRing>,
) -> Result<Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels.max(1) as usize;
    let err_fn = |err| {
        eprintln!("[play-along-audio] input stream error: {err}");
    };
    device
        .build_input_stream(
            *config,
            move |data: &[T], _| {
                let mode =
                    RecordingChannelMode::from_code(shared.channel_mode.load(Ordering::Relaxed));
                let _ = push_downmixed_stereo_to_ring(&ring, data, channels, mode);
            },
            err_fn,
            None,
        )
        .map_err(|e| format!("Failed opening input stream: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_channel_modes_with_graceful_clamping() {
        assert_eq!(
            resolve_channel_indices(RecordingChannelMode::Ch12, 4),
            (0, 1)
        );
        assert_eq!(
            resolve_channel_indices(RecordingChannelMode::Ch1Mono, 4),
            (0, 0)
        );
        assert_eq!(
            resolve_channel_indices(RecordingChannelMode::Ch2Mono, 4),
            (1, 1)
        );
        assert_eq!(
            resolve_channel_indices(RecordingChannelMode::Ch34, 4),
            (2, 3)
        );
        assert_eq!(
            resolve_channel_indices(RecordingChannelMode::Ch34, 2),
            (0, 1)
        );
        assert_eq!(
            resolve_channel_indices(RecordingChannelMode::Ch12, 1),
            (0, 0)
        );
    }

    #[test]
    fn encodes_meter_only_and_pcm_packets_with_exact_binary_header() {
        let meter_only = encode_packet(48_000, 0.5, 0.25, &[]);
        assert_eq!(meter_only.len(), PACKET_HEADER_BYTES);
        assert_eq!(
            u32::from_le_bytes(meter_only[0..4].try_into().unwrap()),
            PACKET_MAGIC
        );
        assert_eq!(
            u32::from_le_bytes(meter_only[4..8].try_into().unwrap()),
            48_000
        );
        assert!((f32::from_le_bytes(meter_only[8..12].try_into().unwrap()) - 0.5).abs() < 1e-6);
        assert!((f32::from_le_bytes(meter_only[12..16].try_into().unwrap()) - 0.25).abs() < 1e-6);

        let with_pcm = encode_packet(44_100, 0.8, 0.4, &[0.5, -0.5]);
        assert_eq!(with_pcm.len(), PACKET_HEADER_BYTES + 8);
        assert!((f32::from_le_bytes(with_pcm[16..20].try_into().unwrap()) - 0.5).abs() < 1e-6);
        assert!((f32::from_le_bytes(with_pcm[20..24].try_into().unwrap()) + 0.5).abs() < 1e-6);
    }

    #[test]
    fn stereo_ring_transfer_and_accumulator_emit_packets_under_backpressure() {
        let ring = SampleRing::new(512);
        let shared = Arc::new(CaptureSharedState {
            channel_mode: AtomicU8::new(RecordingChannelMode::Ch34 as u8),
            streaming_pcm: AtomicBool::new(true),
        });
        // Small bounded channel exercises non-blocking `try_send` backpressure in `InputAccumulator`.
        let (pkt_tx, pkt_rx) = bounded::<Vec<u8>>(2);
        let stop = Arc::new(AtomicBool::new(false));
        // 4-channel interleaved callback frames where Ch1-2 = 0.0 and Ch3-4 = (0.35, -0.7).
        let mut cb_frames = Vec::with_capacity(256 * 4);
        for _ in 0..256 {
            cb_frames.extend_from_slice(&[0.0_f32, 0.0, 0.35, -0.7]);
        }

        // First verify single-threaded full-ring backpressure before spawning the reader thread,
        // avoiding a race where the reader pops L before R between the producer's checks.
        assert_eq!(
            push_downmixed_stereo_to_ring(&ring, &cb_frames, 4, RecordingChannelMode::Ch34),
            256
        );
        let extra = push_downmixed_stereo_to_ring(&ring, &cb_frames, 4, RecordingChannelMode::Ch34);
        assert_eq!(extra, 0);
        assert_eq!(ring.len(), 512);
        assert_eq!(
            ring.len() % 2,
            0,
            "ring must always hold complete [L, R] pairs"
        );

        let reader = spawn_stereo_ring_reader(
            Arc::clone(&ring),
            48_000,
            Arc::clone(&shared),
            pkt_tx,
            Arc::clone(&stop),
        );

        // Sustain steady-state pushes while draining packets and verify exact downmixed PCM content.
        let mut received_pcm_packets = 0usize;
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while received_pcm_packets < 4 && std::time::Instant::now() < deadline {
            let _ = push_downmixed_stereo_to_ring(&ring, &cb_frames, 4, RecordingChannelMode::Ch34);
            while let Ok(pkt) = pkt_rx.try_recv() {
                assert_eq!(
                    u32::from_le_bytes(pkt[0..4].try_into().unwrap()),
                    PACKET_MAGIC
                );
                assert_eq!(u32::from_le_bytes(pkt[4..8].try_into().unwrap()), 48_000);
                if pkt.len() > PACKET_HEADER_BYTES {
                    let l = f32::from_le_bytes(pkt[16..20].try_into().unwrap());
                    let r = f32::from_le_bytes(pkt[20..24].try_into().unwrap());
                    assert!((l - 0.35).abs() < 1e-6);
                    assert!((r + 0.7).abs() < 1e-6);
                    received_pcm_packets += 1;
                }
            }
            thread::sleep(Duration::from_millis(2));
        }
        assert!(
            received_pcm_packets >= 4,
            "expected PCM packets under steady-state transfer, got {received_pcm_packets}"
        );

        // Switch to meter-only preview mode and verify 16-byte meter packets emit cleanly.
        shared.streaming_pcm.store(false, Ordering::Relaxed);
        while pkt_rx.try_recv().is_ok() {}
        let mut received_meter = false;
        let meter_deadline = std::time::Instant::now() + Duration::from_secs(2);
        while !received_meter && std::time::Instant::now() < meter_deadline {
            let _ = push_downmixed_stereo_to_ring(&ring, &cb_frames, 4, RecordingChannelMode::Ch34);
            while let Ok(pkt) = pkt_rx.try_recv() {
                if pkt.len() == PACKET_HEADER_BYTES {
                    let peak = f32::from_le_bytes(pkt[8..12].try_into().unwrap());
                    assert!((peak - 0.7).abs() < 1e-5);
                    received_meter = true;
                    break;
                }
            }
            thread::sleep(Duration::from_millis(2));
        }
        assert!(
            received_meter,
            "expected meter-only packet when streaming_pcm=false"
        );

        stop.store(true, Ordering::Release);
        reader.join().expect("reader thread should join cleanly");
        assert_eq!(
            ring.len() % 2,
            0,
            "ring must hold complete [L, R] pairs after reader stops"
        );
    }
}
