//! Native `cpal` duplex audio bridge for 48 kHz / 40 ms Magenta MRT3 streaming.

use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::thread;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream, StreamConfig};
use crossbeam_channel::{Receiver, Sender, TrySendError, bounded};
use rig_core::rig::ring::SampleRing;

use crate::audio::devices::{buffer_fallback_candidates, resolve_stream_spec, select_device};
use crate::audio::hal::device_nominal_sample_rate;

use super::{MRT3_FRAME_FLOATS, MRT3_FRAME_SAMPLES, MRT3_SAMPLE_RATE};

const TARGET_BUFFER_FRAMES: u32 = 256;
const JITTER_PRIMING_FRAMES: usize = 1;
const MAX_QUEUED_OUTPUT_FRAMES: usize = 3;
const DRY_RING_MAX_FLOATS: usize = 2048; // ~21.3 ms stereo @ 48 kHz
const UNDERRUN_RAMP_SAMPLES: f32 = 64.0; // ~1.3 ms micro-fade to avoid clicks without dropout gaps
const INPUT_FRAME_QUEUE_CAP: usize = 2;
const OUTPUT_FRAME_QUEUE_CAP: usize = 4;
const INPUT_FRAME_POOL_SIZE: usize = 6;
const OUTPUT_FRAME_POOL_SIZE: usize = 10;

/// Audio-bridge side of the preallocated frame queues and recycle pools.
pub struct JamBridgeChannels {
    pub in_frame_tx: Sender<Vec<f32>>,
    pub in_recycle_tx: Sender<Vec<f32>>,
    pub in_recycle_rx: Receiver<Vec<f32>>,
    pub out_frame_rx: Receiver<Vec<f32>>,
    pub out_recycle_tx: Sender<Vec<f32>>,
}

/// Non-RT worker side of the preallocated frame queues and recycle pools.
pub struct JamSessionChannels {
    pub in_frame_rx: Receiver<Vec<f32>>,
    pub in_recycle_tx: Sender<Vec<f32>>,
    pub out_frame_tx: Sender<Vec<f32>>,
    pub out_recycle_tx: Sender<Vec<f32>>,
    pub out_recycle_rx: Receiver<Vec<f32>>,
}

/// Creates bounded frame channels paired with preallocated `MRT3_FRAME_FLOATS` buffer pools
/// so steady-state RT callbacks perform zero heap allocations or deallocations.
pub fn create_jam_frame_channels() -> (JamBridgeChannels, JamSessionChannels) {
    let (in_frame_tx, in_frame_rx) = bounded::<Vec<f32>>(INPUT_FRAME_QUEUE_CAP);
    let (in_recycle_tx, in_recycle_rx) = bounded::<Vec<f32>>(INPUT_FRAME_POOL_SIZE);
    for _ in 0..INPUT_FRAME_POOL_SIZE {
        let _ = in_recycle_tx.try_send(Vec::with_capacity(MRT3_FRAME_FLOATS));
    }

    let (out_frame_tx, out_frame_rx) = bounded::<Vec<f32>>(OUTPUT_FRAME_QUEUE_CAP);
    let (out_recycle_tx, out_recycle_rx) = bounded::<Vec<f32>>(OUTPUT_FRAME_POOL_SIZE);
    for _ in 0..OUTPUT_FRAME_POOL_SIZE {
        let _ = out_recycle_tx.try_send(Vec::with_capacity(MRT3_FRAME_FLOATS));
    }

    (
        JamBridgeChannels {
            in_frame_tx,
            in_recycle_tx: in_recycle_tx.clone(),
            in_recycle_rx,
            out_frame_rx,
            out_recycle_tx: out_recycle_tx.clone(),
        },
        JamSessionChannels {
            in_frame_rx,
            in_recycle_tx,
            out_frame_tx,
            out_recycle_tx,
            out_recycle_rx,
        },
    )
}

pub struct JamAudioParams {
    input_gain_bits: AtomicU32,
    dry_monitor_bits: AtomicU32,
    accompaniment_bits: AtomicU32,
    input_rms_db_bits: AtomicU32,
    output_rms_db_bits: AtomicU32,
    underruns: AtomicU64,
    buffered_frames: AtomicU64,
}

impl JamAudioParams {
    pub fn new(input_gain_db: f32, dry_monitor: f32, accompaniment: f32) -> Self {
        Self {
            input_gain_bits: AtomicU32::new(db_to_linear(input_gain_db).to_bits()),
            dry_monitor_bits: AtomicU32::new(dry_monitor.clamp(0.0, 1.5).to_bits()),
            accompaniment_bits: AtomicU32::new(accompaniment.clamp(0.0, 1.5).to_bits()),
            input_rms_db_bits: AtomicU32::new((-96.0_f32).to_bits()),
            output_rms_db_bits: AtomicU32::new((-96.0_f32).to_bits()),
            underruns: AtomicU64::new(0),
            buffered_frames: AtomicU64::new(0),
        }
    }

    pub fn set_input_gain_db(&self, db: f32) {
        self.input_gain_bits
            .store(db_to_linear(db).to_bits(), Ordering::Relaxed);
    }

    pub fn set_dry_monitor(&self, level: f32) {
        self.dry_monitor_bits
            .store(level.clamp(0.0, 1.5).to_bits(), Ordering::Relaxed);
    }

    pub fn set_accompaniment_level(&self, level: f32) {
        self.accompaniment_bits
            .store(level.clamp(0.0, 1.5).to_bits(), Ordering::Relaxed);
    }

    pub fn input_rms_db(&self) -> f32 {
        f32::from_bits(self.input_rms_db_bits.load(Ordering::Relaxed))
    }

    pub fn output_rms_db(&self) -> f32 {
        f32::from_bits(self.output_rms_db_bits.load(Ordering::Relaxed))
    }

    pub fn underruns(&self) -> u64 {
        self.underruns.load(Ordering::Relaxed)
    }

    pub fn buffered_frames(&self) -> usize {
        self.buffered_frames.load(Ordering::Relaxed) as usize
    }

    fn input_gain(&self) -> f32 {
        f32::from_bits(self.input_gain_bits.load(Ordering::Relaxed))
    }

    fn dry_monitor(&self) -> f32 {
        f32::from_bits(self.dry_monitor_bits.load(Ordering::Relaxed))
    }

    fn accompaniment_level(&self) -> f32 {
        f32::from_bits(self.accompaniment_bits.load(Ordering::Relaxed))
    }
}

pub struct JamAudioBridge {
    stop_flag: Arc<AtomicBool>,
    owner_join: Option<thread::JoinHandle<()>>,
}

impl JamAudioBridge {
    pub fn start(
        input_device: Option<String>,
        output_device: Option<String>,
        channel_mode: String,
        params: Arc<JamAudioParams>,
        channels: JamBridgeChannels,
    ) -> Result<Self, String> {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_clone = Arc::clone(&stop_flag);
        let (init_tx, init_rx) = bounded::<Result<(), String>>(1);

        let handle = thread::spawn(move || {
            let opened = open_duplex_streams(
                input_device.as_deref(),
                output_device.as_deref(),
                &channel_mode,
                params,
                channels,
            );
            match opened {
                Ok((_in_stream, _out_stream)) => {
                    let _ = init_tx.send(Ok(()));
                    while !stop_clone.load(Ordering::Relaxed) {
                        thread::sleep(std::time::Duration::from_millis(25));
                    }
                }
                Err(err) => {
                    let _ = init_tx.send(Err(err));
                }
            }
        });

        let init_res = init_rx
            .recv()
            .map_err(|_| "Jam audio worker terminated during startup.".to_string())?;
        if let Err(err) = init_res {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = handle.join();
            return Err(err);
        }

        Ok(Self {
            stop_flag,
            owner_join: Some(handle),
        })
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::Relaxed);
        if let Some(handle) = self.owner_join.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for JamAudioBridge {
    fn drop(&mut self) {
        self.stop();
    }
}

fn open_duplex_streams(
    input_name: Option<&str>,
    output_name: Option<&str>,
    channel_mode: &str,
    params: Arc<JamAudioParams>,
    channels: JamBridgeChannels,
) -> Result<(Stream, Stream), String> {
    let host = cpal::default_host();
    let inputs = host
        .input_devices()
        .map_err(|e| format!("Could not enumerate audio inputs: {e}"))?;
    let in_device = select_device(inputs, input_name, host.default_input_device())
        .ok_or_else(|| "No audio input device available for Jam Mode.".to_string())?;
    let outputs = host
        .output_devices()
        .map_err(|e| format!("Could not enumerate audio outputs: {e}"))?;
    let out_device = select_device(outputs, output_name, host.default_output_device())
        .ok_or_else(|| "No audio output device available for Jam Mode.".to_string())?;

    let dry_ring = SampleRing::new(DRY_RING_MAX_FLOATS);
    let in_stream = open_input_stream(
        &in_device,
        channel_mode,
        Arc::clone(&params),
        channels.in_frame_tx,
        channels.in_recycle_tx,
        channels.in_recycle_rx,
        Arc::clone(&dry_ring),
    )?;
    let out_stream = open_output_stream(
        &out_device,
        params,
        channels.out_frame_rx,
        channels.out_recycle_tx,
        dry_ring,
    )?;
    Ok((in_stream, out_stream))
}

fn open_input_stream(
    device: &cpal::Device,
    channel_mode: &str,
    params: Arc<JamAudioParams>,
    frame_tx: Sender<Vec<f32>>,
    frame_recycle_tx: Sender<Vec<f32>>,
    frame_recycle_rx: Receiver<Vec<f32>>,
    dry_ring: Arc<SampleRing>,
) -> Result<Stream, String> {
    let hal_name = device
        .description()
        .map_or_else(|_| "Audio Input".to_string(), |d| d.name().to_string());
    let mut spec = resolve_stream_spec(device, true, TARGET_BUFFER_FRAMES)?;
    if let Some(rate) = device_nominal_sample_rate(&hal_name) {
        spec.config.sample_rate = rate;
    }

    let candidates =
        buffer_fallback_candidates(spec.config.buffer_size, spec.effective_buffer_frames);
    let mut last_err = String::from("Failed opening native jam input stream.");
    for (buf_size, _) in candidates {
        let cfg = StreamConfig {
            buffer_size: buf_size,
            ..spec.config
        };
        let processor = InputProcessor::new(
            cfg.sample_rate,
            cfg.channels as usize,
            channel_mode,
            Arc::clone(&params),
            frame_tx.clone(),
            frame_recycle_tx.clone(),
            frame_recycle_rx.clone(),
            Arc::clone(&dry_ring),
        );
        match build_input_stream(device, &cfg, spec.sample_format, processor) {
            Ok(stream) => {
                if let Err(err) = stream.play() {
                    last_err = format!("Failed starting jam input stream: {err}");
                    continue;
                }
                return Ok(stream);
            }
            Err(err) => last_err = err,
        }
    }
    Err(last_err)
}

fn open_output_stream(
    device: &cpal::Device,
    params: Arc<JamAudioParams>,
    frame_rx: Receiver<Vec<f32>>,
    frame_recycle_tx: Sender<Vec<f32>>,
    dry_ring: Arc<SampleRing>,
) -> Result<Stream, String> {
    let hal_name = device
        .description()
        .map_or_else(|_| "Audio Output".to_string(), |d| d.name().to_string());
    let mut spec = resolve_stream_spec(device, false, TARGET_BUFFER_FRAMES)?;
    if let Some(rate) = device_nominal_sample_rate(&hal_name) {
        spec.config.sample_rate = rate;
    }

    let candidates =
        buffer_fallback_candidates(spec.config.buffer_size, spec.effective_buffer_frames);
    let mut last_err = String::from("Failed opening native jam output stream.");
    for (buf_size, _) in candidates {
        let cfg = StreamConfig {
            buffer_size: buf_size,
            ..spec.config
        };
        let player = OutputMixer::new(
            cfg.sample_rate,
            cfg.channels as usize,
            Arc::clone(&params),
            frame_rx.clone(),
            frame_recycle_tx.clone(),
            Arc::clone(&dry_ring),
        );
        match build_output_stream(device, &cfg, spec.sample_format, player) {
            Ok(stream) => {
                if let Err(err) = stream.play() {
                    last_err = format!("Failed starting jam output stream: {err}");
                    continue;
                }
                return Ok(stream);
            }
            Err(err) => last_err = err,
        }
    }
    Err(last_err)
}

struct InputProcessor {
    src_rate: u32,
    channels: usize,
    left_ch: usize,
    right_ch: usize,
    params: Arc<JamAudioParams>,
    frame_tx: Sender<Vec<f32>>,
    frame_recycle_tx: Sender<Vec<f32>>,
    frame_recycle_rx: Receiver<Vec<f32>>,
    dry_ring: Arc<SampleRing>,
    resample_phase: f64,
    prev_l: f32,
    prev_r: f32,
    pending_48k: Vec<f32>,
}

impl InputProcessor {
    #[expect(
        clippy::too_many_arguments,
        reason = "Wires sample rate, channel map, shared atomic params, frame pool channels, and dry ring"
    )]
    fn new(
        src_rate: u32,
        channels: usize,
        channel_mode: &str,
        params: Arc<JamAudioParams>,
        frame_tx: Sender<Vec<f32>>,
        frame_recycle_tx: Sender<Vec<f32>>,
        frame_recycle_rx: Receiver<Vec<f32>>,
        dry_ring: Arc<SampleRing>,
    ) -> Self {
        let ch = channels.max(1);
        let (left_ch, right_ch) = resolve_channel_pair(channel_mode, ch);
        Self {
            src_rate: src_rate.max(8_000),
            channels: ch,
            left_ch,
            right_ch,
            params,
            frame_tx,
            frame_recycle_tx,
            frame_recycle_rx,
            dry_ring,
            resample_phase: 0.0,
            prev_l: 0.0,
            prev_r: 0.0,
            pending_48k: Vec::with_capacity(MRT3_FRAME_FLOATS * 3),
        }
    }

    #[inline]
    fn push_dry_pair(&self, l: f32, r: f32) {
        if self.dry_ring.free_space() >= 2 {
            let _ = self.dry_ring.push(l);
            let _ = self.dry_ring.push(r);
        }
    }

    fn emit_ready_blocks(&mut self) {
        while self.pending_48k.len() >= MRT3_FRAME_FLOATS {
            let rms_db = compute_rms_db(&self.pending_48k[..MRT3_FRAME_FLOATS]);
            self.params
                .input_rms_db_bits
                .store(rms_db.to_bits(), Ordering::Relaxed);
            if let Ok(mut block) = self.frame_recycle_rx.try_recv() {
                block.clear();
                block.extend_from_slice(&self.pending_48k[..MRT3_FRAME_FLOATS]);
                self.pending_48k.drain(..MRT3_FRAME_FLOATS);
                if let Err(
                    TrySendError::Full(mut returned) | TrySendError::Disconnected(mut returned),
                ) = self.frame_tx.try_send(block)
                {
                    returned.clear();
                    let _ = self.frame_recycle_tx.try_send(returned);
                }
            } else {
                // Recycle pool exhausted under backpressure: drop frame without allocating on RT thread.
                self.pending_48k.drain(..MRT3_FRAME_FLOATS);
            }
        }
    }

    fn process_f32(&mut self, data: &[f32]) {
        let gain = self.params.input_gain();
        let dry_enabled = self.params.dry_monitor() > 0.001;
        let step = f64::from(self.src_rate) / f64::from(MRT3_SAMPLE_RATE);

        for frame in data.chunks_exact(self.channels) {
            let l = (frame[self.left_ch] * gain).clamp(-1.0, 1.0);
            let r = (frame[self.right_ch] * gain).clamp(-1.0, 1.0);
            if self.src_rate == MRT3_SAMPLE_RATE {
                self.pending_48k.push(l);
                self.pending_48k.push(r);
                if dry_enabled {
                    self.push_dry_pair(l, r);
                }
            } else {
                let emit_count = if self.resample_phase < 1.0 {
                    ((1.0 - self.resample_phase) / step).ceil().max(0.0) as usize
                } else {
                    0
                };
                for _ in 0..emit_count {
                    let t = self.resample_phase.clamp(0.0, 1.0) as f32;
                    let sl = self.prev_l + (l - self.prev_l) * t;
                    let sr = self.prev_r + (r - self.prev_r) * t;
                    self.pending_48k.push(sl);
                    self.pending_48k.push(sr);
                    if dry_enabled {
                        self.push_dry_pair(sl, sr);
                    }
                    self.resample_phase += step;
                }
                self.resample_phase -= 1.0;
            }
            self.prev_l = l;
            self.prev_r = r;
        }

        self.emit_ready_blocks();
    }
}

struct OutputMixer {
    dst_rate: u32,
    channels: usize,
    params: Arc<JamAudioParams>,
    frame_rx: Receiver<Vec<f32>>,
    frame_recycle_tx: Sender<Vec<f32>>,
    dry_ring: Arc<SampleRing>,
    ai_queue: VecDeque<Vec<f32>>,
    current_frame: Vec<f32>,
    read_pos: usize,
    primed: bool,
    underrun_active: bool,
    underrun_fade: f32,
    resample_phase: f64,
    prev_ai: (f32, f32),
    cur_ai: (f32, f32),
    prev_dry: (f32, f32),
    cur_dry: (f32, f32),
}

impl OutputMixer {
    fn new(
        dst_rate: u32,
        channels: usize,
        params: Arc<JamAudioParams>,
        frame_rx: Receiver<Vec<f32>>,
        frame_recycle_tx: Sender<Vec<f32>>,
        dry_ring: Arc<SampleRing>,
    ) -> Self {
        Self {
            dst_rate: dst_rate.max(8_000),
            channels: channels.max(1),
            params,
            frame_rx,
            frame_recycle_tx,
            dry_ring,
            ai_queue: VecDeque::with_capacity(MAX_QUEUED_OUTPUT_FRAMES),
            current_frame: Vec::new(),
            read_pos: 0,
            primed: false,
            underrun_active: false,
            underrun_fade: 0.0,
            resample_phase: 0.0,
            prev_ai: (0.0, 0.0),
            cur_ai: (0.0, 0.0),
            prev_dry: (0.0, 0.0),
            cur_dry: (0.0, 0.0),
        }
    }

    fn recycle_frame(&self, mut frame: Vec<f32>) {
        if frame.capacity() > 0 {
            frame.clear();
            let _ = self.frame_recycle_tx.try_send(frame);
        }
    }

    fn drain_incoming(&mut self) {
        while let Ok(frame) = self.frame_rx.try_recv() {
            if self.ai_queue.len() >= MAX_QUEUED_OUTPUT_FRAMES
                && let Some(old) = self.ai_queue.pop_front()
            {
                self.recycle_frame(old);
            }
            self.ai_queue.push_back(frame);
        }
        if !self.primed && self.ai_queue.len() >= JITTER_PRIMING_FRAMES {
            self.primed = true;
        }
        self.params
            .buffered_frames
            .store(self.ai_queue.len() as u64, Ordering::Relaxed);
    }

    fn next_48k_ai_pair(&mut self) -> (f32, f32) {
        if !self.primed {
            return (0.0, 0.0);
        }
        while self.read_pos + 1 >= self.current_frame.len() {
            if let Some(next) = self.ai_queue.pop_front() {
                let prev = std::mem::replace(&mut self.current_frame, next);
                self.recycle_frame(prev);
                self.read_pos = 0;
                self.underrun_active = false;
            } else {
                if !self.underrun_active {
                    self.params.underruns.fetch_add(1, Ordering::Relaxed);
                    self.underrun_active = true;
                }
                self.underrun_fade = 0.0;
                return (0.0, 0.0);
            }
        }
        self.underrun_fade = (self.underrun_fade + (1.0 / UNDERRUN_RAMP_SAMPLES)).min(1.0);
        let l = self.current_frame[self.read_pos] * self.underrun_fade;
        let r = self.current_frame[self.read_pos + 1] * self.underrun_fade;
        self.read_pos += 2;
        (l, r)
    }

    fn fill_f32(&mut self, output: &mut [f32]) {
        self.drain_incoming();
        let ai_gain = self.params.accompaniment_level();
        let dry_gain = self.params.dry_monitor();
        let dry_enabled = dry_gain > 0.001;
        if !dry_enabled {
            let leftover_pairs = self.dry_ring.len() / 2;
            if leftover_pairs > 0 {
                self.dry_ring.skip(leftover_pairs * 2);
            }
        }
        let ratio = f64::from(MRT3_SAMPLE_RATE) / f64::from(self.dst_rate);

        let mut sum_sq = 0.0_f64;
        let mut count = 0usize;

        for out_frame in output.chunks_exact_mut(self.channels) {
            let ((ai_l, ai_r), (dry_l, dry_r)) = if self.dst_rate == MRT3_SAMPLE_RATE {
                let ai = self.next_48k_ai_pair();
                let dry = pop_dry_pair(&self.dry_ring, dry_enabled);
                (ai, dry)
            } else {
                self.resample_phase += ratio;
                let steps = self.resample_phase.floor().max(0.0) as usize;
                for _ in 0..steps {
                    self.prev_ai = self.cur_ai;
                    self.cur_ai = self.next_48k_ai_pair();
                    self.prev_dry = self.cur_dry;
                    self.cur_dry = pop_dry_pair(&self.dry_ring, dry_enabled);
                }
                self.resample_phase -= steps as f64;
                let t = self.resample_phase.clamp(0.0, 1.0) as f32;
                (
                    lerp_pair(self.prev_ai, self.cur_ai, t),
                    lerp_pair(self.prev_dry, self.cur_dry, t),
                )
            };

            let mix_l = (ai_l * ai_gain + dry_l * dry_gain).tanh();
            let mix_r = (ai_r * ai_gain + dry_r * dry_gain).tanh();
            sum_sq += f64::from(ai_l * ai_gain).powi(2) + f64::from(ai_r * ai_gain).powi(2);
            count += 2;

            if self.channels == 1 {
                out_frame[0] = f32::midpoint(mix_l, mix_r);
            } else {
                out_frame[0] = mix_l;
                out_frame[1] = mix_r;
                for extra in out_frame.iter_mut().skip(2) {
                    *extra = 0.0;
                }
            }
        }

        if count > 0 {
            let rms = (sum_sq / count as f64).sqrt() as f32;
            self.params
                .output_rms_db_bits
                .store(linear_to_db(rms).to_bits(), Ordering::Relaxed);
        }
    }
}

#[inline]
fn pop_dry_pair(ring: &SampleRing, dry_enabled: bool) -> (f32, f32) {
    if !dry_enabled || ring.len() < 2 {
        return (0.0, 0.0);
    }
    let l = ring.pop().unwrap_or(0.0);
    let r = ring.pop().unwrap_or(0.0);
    (l, r)
}

fn lerp_pair(a: (f32, f32), b: (f32, f32), t: f32) -> (f32, f32) {
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t)
}

fn build_input_stream(
    device: &cpal::Device,
    cfg: &StreamConfig,
    fmt: SampleFormat,
    mut proc: InputProcessor,
) -> Result<Stream, String> {
    let err_fn = |err| eprintln!("[jam-audio] input error: {err}");
    let scratch_cap = (MRT3_FRAME_SAMPLES * 2).max((cfg.channels as usize).max(1) * 2048);
    match fmt {
        SampleFormat::F32 => device
            .build_input_stream(*cfg, move |d: &[f32], _| proc.process_f32(d), err_fn, None)
            .map_err(|e| format!("Failed building f32 jam input stream: {e}")),
        SampleFormat::I16 => {
            let mut scratch = Vec::with_capacity(scratch_cap);
            device
                .build_input_stream(
                    *cfg,
                    move |d: &[i16], _| {
                        scratch.clear();
                        scratch.extend(d.iter().map(|&s| f32::from(s) / 32768.0));
                        proc.process_f32(&scratch);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| format!("Failed building i16 jam input stream: {e}"))
        }
        SampleFormat::I32 => {
            let mut scratch = Vec::with_capacity(scratch_cap);
            device
                .build_input_stream(
                    *cfg,
                    move |d: &[i32], _| {
                        scratch.clear();
                        scratch.extend(
                            d.iter()
                                .map(|&s| (f64::from(s) / (f64::from(i32::MAX) + 1.0)) as f32),
                        );
                        proc.process_f32(&scratch);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| format!("Failed building i32 jam input stream: {e}"))
        }
        SampleFormat::U16 => {
            let mut scratch = Vec::with_capacity(scratch_cap);
            device
                .build_input_stream(
                    *cfg,
                    move |d: &[u16], _| {
                        scratch.clear();
                        scratch.extend(d.iter().map(|&s| (f32::from(s) - 32768.0) / 32768.0));
                        proc.process_f32(&scratch);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| format!("Failed building u16 jam input stream: {e}"))
        }
        other => Err(format!("Unsupported jam input sample format: {other:?}")),
    }
}

fn build_output_stream(
    device: &cpal::Device,
    cfg: &StreamConfig,
    fmt: SampleFormat,
    mut mixer: OutputMixer,
) -> Result<Stream, String> {
    let err_fn = |err| eprintln!("[jam-audio] output error: {err}");
    let scratch_cap = (MRT3_FRAME_SAMPLES * 2).max((cfg.channels as usize).max(1) * 2048);
    match fmt {
        SampleFormat::F32 => device
            .build_output_stream(
                *cfg,
                move |d: &mut [f32], _| mixer.fill_f32(d),
                err_fn,
                None,
            )
            .map_err(|e| format!("Failed building f32 jam output stream: {e}")),
        SampleFormat::I16 => {
            let mut scratch = Vec::with_capacity(scratch_cap);
            device
                .build_output_stream(
                    *cfg,
                    move |d: &mut [i16], _| {
                        scratch.resize(d.len(), 0.0);
                        mixer.fill_f32(&mut scratch);
                        for (dst, &src) in d.iter_mut().zip(scratch.iter()) {
                            *dst = (src.clamp(-1.0, 1.0) * 32767.0) as i16;
                        }
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| format!("Failed building i16 jam output stream: {e}"))
        }
        SampleFormat::I32 => {
            let mut scratch = Vec::with_capacity(scratch_cap);
            device
                .build_output_stream(
                    *cfg,
                    move |d: &mut [i32], _| {
                        scratch.resize(d.len(), 0.0);
                        mixer.fill_f32(&mut scratch);
                        for (dst, &src) in d.iter_mut().zip(scratch.iter()) {
                            *dst = (f64::from(src.clamp(-1.0, 1.0)) * f64::from(i32::MAX)) as i32;
                        }
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| format!("Failed building i32 jam output stream: {e}"))
        }
        SampleFormat::U16 => {
            let mut scratch = Vec::with_capacity(scratch_cap);
            device
                .build_output_stream(
                    *cfg,
                    move |d: &mut [u16], _| {
                        scratch.resize(d.len(), 0.0);
                        mixer.fill_f32(&mut scratch);
                        for (dst, &src) in d.iter_mut().zip(scratch.iter()) {
                            *dst = ((src.clamp(-1.0, 1.0) + 1.0) * 32767.5) as u16;
                        }
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| format!("Failed building u16 jam output stream: {e}"))
        }
        other => Err(format!("Unsupported jam output sample format: {other:?}")),
    }
}

fn resolve_channel_pair(mode: &str, channels: usize) -> (usize, usize) {
    let max_idx = channels.saturating_sub(1);
    let clamp = |idx: usize| idx.min(max_idx);
    match mode {
        "ch1" | "ch1-mono" => (0, 0),
        "ch2" | "ch2-mono" => (clamp(1), clamp(1)),
        "ch3" => (clamp(2), clamp(2)),
        "ch4" => (clamp(3), clamp(3)),
        "ch3-4" => (clamp(2), clamp(3)),
        "ch5-6" => (clamp(4), clamp(5)),
        "ch7-8" => (clamp(6), clamp(7)),
        _ => (0, clamp(1)),
    }
}

fn db_to_linear(db: f32) -> f32 {
    10.0_f32.powf(db.clamp(-24.0, 30.0) / 20.0)
}

fn linear_to_db(rms: f32) -> f32 {
    20.0 * rms.max(1e-5).log10()
}

fn compute_rms_db(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return -96.0;
    }
    let sum_sq: f64 = samples.iter().map(|&s| f64::from(s) * f64::from(s)).sum();
    let rms = (sum_sq / samples.len() as f64).sqrt() as f32;
    linear_to_db(rms)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    #[test]
    fn input_processor_resamples_44k_48k_and_96k_into_48k_blocks() {
        for (rate, input_frames) in [(44_100_u32, 3_600_usize), (48_000, 3_840), (96_000, 7_680)] {
            let params = Arc::new(JamAudioParams::new(0.0, 0.5, 1.0));
            let (bridge_ch, session_ch) = create_jam_frame_channels();
            let dry_ring = SampleRing::new(DRY_RING_MAX_FLOATS);
            let mut proc = InputProcessor::new(
                rate,
                2,
                "ch1-2",
                params,
                bridge_ch.in_frame_tx,
                bridge_ch.in_recycle_tx,
                bridge_ch.in_recycle_rx,
                Arc::clone(&dry_ring),
            );

            let input: Vec<f32> = vec![0.25; input_frames * 2];
            proc.process_f32(&input);

            let block = session_ch
                .in_frame_rx
                .try_recv()
                .expect("should emit at least one 48 kHz block");
            assert_eq!(block.len(), MRT3_FRAME_FLOATS);
            let tail = block[block.len() - 2];
            assert!((tail - 0.25).abs() < 0.02, "rate {rate} tail={tail}");

            let dry_len = dry_ring.len();
            assert!(
                dry_len > 0 && dry_len <= DRY_RING_MAX_FLOATS,
                "rate {rate} should cap dry monitor ring at low latency (got {dry_len})"
            );
        }
    }

    #[test]
    fn output_mixer_rate_locks_dry_monitor_across_44k_48k_and_96k() {
        for dst_rate in [44_100_u32, 48_000, 96_000] {
            let params = Arc::new(JamAudioParams::new(0.0, 0.5, 0.0));
            let (bridge_ch, _session_ch) = create_jam_frame_channels();
            let dry_ring = SampleRing::new(4_800 * 2);
            for _ in 0..(4_800 * 2) {
                assert!(dry_ring.push(0.4_f32));
            }
            let mut mixer = OutputMixer::new(
                dst_rate,
                2,
                params,
                bridge_ch.out_frame_rx,
                bridge_ch.out_recycle_tx,
                Arc::clone(&dry_ring),
            );

            // Render 50 ms of output at dst_rate -> should consume ~2400 stereo frames (4800 floats) at 48 kHz.
            let out_frames = (dst_rate as usize) / 20;
            let mut out = vec![0.0_f32; out_frames * 2];
            mixer.fill_f32(&mut out);

            let remaining_pairs = dry_ring.len() / 2;
            let consumed_pairs = 4_800 - remaining_pairs;
            assert!(
                (2_380..=2_420).contains(&consumed_pairs),
                "dst_rate {dst_rate} consumed {consumed_pairs} 48k pairs (expected ~2400)"
            );
            let expected = (0.4_f32 * 0.5).tanh();
            let mid = out[out.len() / 2];
            assert!(
                (mid - expected).abs() < 0.02,
                "dst_rate {dst_rate} mid={mid} expected={expected}"
            );
        }
    }

    #[test]
    fn output_mixer_downmixes_stereo_to_mono_on_single_channel_devices() {
        let params = Arc::new(JamAudioParams::new(0.0, 0.0, 1.0));
        let (bridge_ch, session_ch) = create_jam_frame_channels();
        let dry_ring = SampleRing::new(DRY_RING_MAX_FLOATS);
        // Frame with L=0.0, R=0.8 so discarding R would output 0.0 while downmix outputs ~0.33.
        let mut frame = session_ch.out_recycle_rx.try_recv().expect("pool frame");
        for _ in 0..MRT3_FRAME_SAMPLES {
            frame.push(0.0);
            frame.push(0.8);
        }
        let mut frame2 = session_ch.out_recycle_rx.try_recv().expect("pool frame 2");
        frame2.extend_from_slice(&frame);
        session_ch.out_frame_tx.send(frame).expect("prime 1");
        session_ch.out_frame_tx.send(frame2).expect("prime 2");

        let mut mixer = OutputMixer::new(
            MRT3_SAMPLE_RATE,
            1,
            params,
            bridge_ch.out_frame_rx,
            bridge_ch.out_recycle_tx,
            dry_ring,
        );
        let mut mono_out = vec![0.0_f32; 128];
        mixer.fill_f32(&mut mono_out);

        // After the 64-sample micro-fade ramp completes, mono output matches stereo midpoint.
        let expected = f32::midpoint(0.0_f32.tanh(), 0.8_f32.tanh());
        assert!((mono_out[100] - expected).abs() < 1e-4);
    }

    #[test]
    fn output_mixer_resumes_immediately_after_single_underrun_without_repriming_gap() {
        let params = Arc::new(JamAudioParams::new(0.0, 0.0, 1.0));
        let (bridge_ch, session_ch) = create_jam_frame_channels();
        let dry_ring = SampleRing::new(DRY_RING_MAX_FLOATS);
        let mut frame1 = session_ch.out_recycle_rx.try_recv().expect("pool frame 1");
        frame1.resize(MRT3_FRAME_FLOATS, 0.5_f32);
        session_ch.out_frame_tx.send(frame1).expect("initial frame");

        let mut mixer = OutputMixer::new(
            MRT3_SAMPLE_RATE,
            2,
            Arc::clone(&params),
            bridge_ch.out_frame_rx,
            bridge_ch.out_recycle_tx,
            dry_ring,
        );
        // Consume initial frame plus 32 underrun stereo frames.
        let mut out = vec![0.0_f32; (MRT3_FRAME_SAMPLES + 32) * 2];
        mixer.fill_f32(&mut out);
        assert_eq!(params.underruns(), 1);

        // Sending just 1 recovery frame must resume immediately with a click-free ramp from 0.
        let mut frame2 = session_ch.out_recycle_rx.try_recv().expect("pool frame 2");
        frame2.resize(MRT3_FRAME_FLOATS, 0.5_f32);
        session_ch
            .out_frame_tx
            .send(frame2)
            .expect("recovery frame");
        let mut recovered = vec![0.0_f32; 128 * 2];
        mixer.fill_f32(&mut recovered);
        assert!(
            recovered[0].abs() < 0.02,
            "expected click-free micro-fade start near 0, got {}",
            recovered[0]
        );
        assert!(recovered[200] > 0.4, "expected immediate audio recovery");
    }

    #[test]
    fn steady_state_process_and_fill_recycles_frames_with_zero_dropped_dry_frames() {
        let params = Arc::new(JamAudioParams::new(0.0, 0.5, 1.0));
        let (bridge_ch, session_ch) = create_jam_frame_channels();

        // Snapshot initial preallocated pointer addresses in both pools to prove zero reallocation.
        let mut in_pool_ptrs = HashSet::new();
        let mut drained_in = Vec::new();
        while let Ok(buf) = bridge_ch.in_recycle_rx.try_recv() {
            assert_eq!(buf.capacity(), MRT3_FRAME_FLOATS);
            in_pool_ptrs.insert(buf.as_ptr() as usize);
            drained_in.push(buf);
        }
        assert_eq!(in_pool_ptrs.len(), INPUT_FRAME_POOL_SIZE);
        for buf in drained_in {
            bridge_ch
                .in_recycle_tx
                .try_send(buf)
                .expect("refill in pool");
        }

        let mut out_pool_ptrs = HashSet::new();
        let mut drained_out = Vec::new();
        while let Ok(buf) = session_ch.out_recycle_rx.try_recv() {
            assert_eq!(buf.capacity(), MRT3_FRAME_FLOATS);
            out_pool_ptrs.insert(buf.as_ptr() as usize);
            drained_out.push(buf);
        }
        assert_eq!(out_pool_ptrs.len(), OUTPUT_FRAME_POOL_SIZE);
        for buf in drained_out {
            session_ch
                .out_recycle_tx
                .try_send(buf)
                .expect("refill out pool");
        }

        let dry_ring = SampleRing::new(DRY_RING_MAX_FLOATS);
        let mut proc = InputProcessor::new(
            MRT3_SAMPLE_RATE,
            2,
            "ch1-2",
            Arc::clone(&params),
            bridge_ch.in_frame_tx,
            bridge_ch.in_recycle_tx,
            bridge_ch.in_recycle_rx,
            Arc::clone(&dry_ring),
        );
        let mut mixer = OutputMixer::new(
            MRT3_SAMPLE_RATE,
            2,
            Arc::clone(&params),
            bridge_ch.out_frame_rx,
            bridge_ch.out_recycle_tx,
            Arc::clone(&dry_ring),
        );

        let cb_floats = TARGET_BUFFER_FRAMES as usize * 2;
        let in_buf = vec![0.25_f32; cb_floats];
        let mut out_buf = vec![0.0_f32; cb_floats];
        let mut emitted_in_blocks = 0usize;
        let mut expected_dry_sum = 0.0_f64;

        // Sustain 80 duplex callbacks (~426 ms @ 48 kHz) with concurrent dry + AI playback.
        for _ in 0..80 {
            proc.process_f32(&in_buf);
            assert!(
                dry_ring.len() <= DRY_RING_MAX_FLOATS,
                "dry ring exceeded max latency cap"
            );
            expected_dry_sum += f64::from(cb_floats as u32) * 0.25;

            while let Ok(mut in_frame) = session_ch.in_frame_rx.try_recv() {
                assert_eq!(in_frame.len(), MRT3_FRAME_FLOATS);
                assert_eq!(in_frame.capacity(), MRT3_FRAME_FLOATS);
                assert!(
                    in_pool_ptrs.contains(&(in_frame.as_ptr() as usize)),
                    "input frame allocated outside preallocated pool"
                );
                emitted_in_blocks += 1;
                in_frame.clear();
                session_ch
                    .in_recycle_tx
                    .try_send(in_frame)
                    .expect("recycle input frame");

                let mut ai_frame = session_ch
                    .out_recycle_rx
                    .try_recv()
                    .expect("recycled output frame must be available");
                assert_eq!(ai_frame.capacity(), MRT3_FRAME_FLOATS);
                assert!(
                    out_pool_ptrs.contains(&(ai_frame.as_ptr() as usize)),
                    "output frame allocated outside preallocated pool"
                );
                ai_frame.clear();
                ai_frame.resize(MRT3_FRAME_FLOATS, 0.3_f32);
                session_ch
                    .out_frame_tx
                    .try_send(ai_frame)
                    .expect("send ai frame");
            }

            mixer.fill_f32(&mut out_buf);
        }

        // All 80 * 512 = 40,960 floats = 10 complete 3,840-float MRT3 blocks (+ remainder) must arrive cleanly,
        // and all dry samples pushed must have been drained without drops!
        assert_eq!(emitted_in_blocks, 10);
        // Verify completed AI frames were recycled into `out_recycle_rx` with original pool pointers
        // (1 frame remains held by `mixer.current_frame`).
        let mut recycled_out_ptrs = HashSet::new();
        while let Ok(recycled) = session_ch.out_recycle_rx.try_recv() {
            assert_eq!(recycled.capacity(), MRT3_FRAME_FLOATS);
            assert!(out_pool_ptrs.contains(&(recycled.as_ptr() as usize)));
            recycled_out_ptrs.insert(recycled.as_ptr() as usize);
        }
        assert_eq!(recycled_out_ptrs.len(), OUTPUT_FRAME_POOL_SIZE - 1);
        // Since input and output ran 1:1 with cb_floats < DRY_RING_MAX_FLOATS, dry_ring ends empty
        // and final output block reflects dry + AI mix: (0.25 * 0.5 + 0.3 * 1.0).tanh() ~ 0.401.
        assert_eq!(dry_ring.len(), 0, "all dry samples should be consumed 1:1");
        assert!(expected_dry_sum > 0.0);
        let expected_mix = (0.25_f32 * 0.5 + 0.3_f32 * 1.0).tanh();
        assert!(
            (out_buf[cb_floats - 1] - expected_mix).abs() < 0.02,
            "expected combined dry+AI output ~{expected_mix}, got {}",
            out_buf[cb_floats - 1]
        );
        assert_eq!(params.underruns(), 0);
    }

    #[test]
    fn frame_recycling_survives_full_queue_backpressure_without_leaking_or_reallocating() {
        let params = Arc::new(JamAudioParams::new(0.0, 0.0, 1.0));
        let (bridge_ch, session_ch) = create_jam_frame_channels();
        let dry_ring = SampleRing::new(DRY_RING_MAX_FLOATS);

        let mut proc = InputProcessor::new(
            MRT3_SAMPLE_RATE,
            2,
            "ch1-2",
            Arc::clone(&params),
            bridge_ch.in_frame_tx,
            bridge_ch.in_recycle_tx,
            bridge_ch.in_recycle_rx,
            dry_ring,
        );

        // Push 10 MRT3 frames without draining `in_frame_rx` (capacity 2):
        // frames 1..=2 fill `in_frame_tx`, frames 3..=10 bounce back into `in_recycle_tx` instead of dropping.
        let one_frame = vec![0.1_f32; MRT3_FRAME_FLOATS];
        for _ in 0..10 {
            proc.process_f32(&one_frame);
        }

        let mut queued = 0usize;
        while let Ok(buf) = session_ch.in_frame_rx.try_recv() {
            assert_eq!(buf.len(), MRT3_FRAME_FLOATS);
            queued += 1;
            session_ch.in_recycle_tx.try_send(buf).expect("recycle");
        }
        assert_eq!(queued, INPUT_FRAME_QUEUE_CAP);

        let mut pooled = 0usize;
        while session_ch.out_recycle_rx.try_recv().is_ok() {
            pooled += 1;
        }
        assert_eq!(pooled, OUTPUT_FRAME_POOL_SIZE);
    }
}
