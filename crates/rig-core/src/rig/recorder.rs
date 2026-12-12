//! Lock-free stereo wet + optional mono dry DI audio recorder tapped directly off `LiveRigEngine`.
//!
//! Real-time safety contract:
//! - `push_block()` runs on the audio callback thread with **zero** heap allocations, **zero** locks,
//!   and **zero** file I/O. It checks a single `AtomicBool` and writes complete atomic frames
//!   (`[wet_l, wet_r]` or `[wet_l, wet_r, dry]`) into one single interleaved `SampleRing`, so wet
//!   L/R channels and optional dry DI can never desynchronize or swap channels.
//! - A dedicated background writer thread drains complete frames into 24-bit little-endian PCM WAV
//!   files and maintains compact waveform peak summaries for instant UI rendering.

use std::collections::VecDeque;
use std::fs::File;
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::ring::SampleRing;

const WAV_HEADER_LEN: usize = 44;
const PCM24_MAX_VALUE: f32 = 8_388_607.0;
const FRAME_RING_CAPACITY: usize = 393_216; // ~2.7s of 3-channel [L, R, DI] @ 48 kHz
const WET_TAP_RING_CAPACITY: usize = 65_536; // ~680ms of interleaved stereo [L, R] @ 48 kHz
const RECENT_PEAK_BARS: usize = 48;
const FINAL_WAVEFORM_BINS: usize = 120;
const RAW_PEAK_WINDOW_FRAMES: usize = 1024;
const CLIP_THRESHOLD: f32 = 0.995;
const WRITER_POLL_SLEEP: Duration = Duration::from_millis(8);

/// Configuration passed when starting a native live-rig recording session.
#[derive(Debug, Clone)]
pub struct RigRecordingConfig {
    pub wet_path: PathBuf,
    pub dry_path: Option<PathBuf>,
    pub sample_rate: u32,
}

/// Live recording telemetry polled by the mobile UI while recording.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigRecordingStatus {
    pub active: bool,
    pub elapsed_sec: f64,
    pub sample_rate: u32,
    pub frames_captured: u64,
    pub dropped_frames: u64,
    pub wet_peak: f32,
    pub dry_peak: f32,
    pub clipped: bool,
    pub recent_peaks: Vec<f32>,
}

/// Finalized summary returned when a recording stops cleanly.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigRecordingResult {
    pub duration_sec: f64,
    pub sample_rate: u32,
    pub frames_written: u64,
    pub dropped_frames: u64,
    pub wet_peaks: Vec<f32>,
    pub dry_peaks: Vec<f32>,
    pub wet_peak_db: f32,
    pub dry_peak_db: f32,
    pub clipped: bool,
}

struct ActiveWriter {
    stop_signal: Arc<AtomicBool>,
    wet_path: PathBuf,
    dry_path: Option<PathBuf>,
    join_handle: JoinHandle<Result<RigRecordingResult, String>>,
}

/// Lock-free recording tap owned by `Meters` and driven by the live rig audio callback.
pub struct RigRecorder {
    active: AtomicBool,
    capture_dry: AtomicBool,
    sample_rate: AtomicU32,
    frames_captured: AtomicU64,
    dropped_frames: AtomicU64,
    wet_peak_bits: AtomicU32,
    dry_peak_bits: AtomicU32,
    clipped: AtomicBool,
    frame_ring: Arc<SampleRing>,
    wet_tap_active: AtomicBool,
    wet_tap_pushing: AtomicBool,
    wet_tap_ring: Arc<SampleRing>,
    recent_peaks: Arc<Mutex<VecDeque<f32>>>,
    writer: Mutex<Option<ActiveWriter>>,
}

impl Default for RigRecorder {
    fn default() -> Self {
        Self::new()
    }
}

impl RigRecorder {
    pub fn new() -> Self {
        Self {
            active: AtomicBool::new(false),
            capture_dry: AtomicBool::new(false),
            sample_rate: AtomicU32::new(48_000),
            frames_captured: AtomicU64::new(0),
            dropped_frames: AtomicU64::new(0),
            wet_peak_bits: AtomicU32::new(0),
            dry_peak_bits: AtomicU32::new(0),
            clipped: AtomicBool::new(false),
            frame_ring: SampleRing::new(FRAME_RING_CAPACITY),
            wet_tap_active: AtomicBool::new(false),
            wet_tap_pushing: AtomicBool::new(false),
            wet_tap_ring: SampleRing::new(WET_TAP_RING_CAPACITY),
            recent_peaks: Arc::new(Mutex::new(VecDeque::with_capacity(RECENT_PEAK_BARS))),
            writer: Mutex::new(None),
        }
    }

    /// Fast atomic check safe to call on the real-time audio callback thread.
    #[inline]
    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire) || self.wet_tap_active.load(Ordering::Acquire)
    }

    fn wait_for_wet_tap_push_idle(&self) {
        while self.wet_tap_pushing.load(Ordering::Acquire) {
            std::hint::spin_loop();
        }
    }

    /// Enables a lock-free stereo `[wet_l, wet_r]` real-time tap for desktop play-along recording.
    pub fn enable_wet_tap(&self) -> Arc<SampleRing> {
        self.wet_tap_active.store(false, Ordering::Release);
        self.wait_for_wet_tap_push_idle();
        drain_ring(&self.wet_tap_ring);
        self.wet_tap_active.store(true, Ordering::Release);
        Arc::clone(&self.wet_tap_ring)
    }

    /// Disables the real-time stereo wet tap and drains buffered samples after any in-flight
    /// audio callback finishes pushing complete stereo pairs.
    pub fn disable_wet_tap(&self) {
        self.wet_tap_active.store(false, Ordering::Release);
        self.wait_for_wet_tap_push_idle();
        drain_ring(&self.wet_tap_ring);
    }

    /// Real-time audio callback hook: writes complete `[wet_l, wet_r]` or `[wet_l, wet_r, dry]`
    /// frames into the single interleaved ring only when capacity exists for the entire frame.
    pub fn push_block(&self, dry: &[f32], wet_left: &[f32], wet_right: &[f32]) {
        let rec_active = self.active.load(Ordering::Acquire);
        let tap_active = self.wet_tap_active.load(Ordering::Acquire);
        if !rec_active && !tap_active {
            return;
        }
        let n = dry.len().min(wet_left.len()).min(wet_right.len());
        if n == 0 {
            return;
        }

        if tap_active {
            self.wet_tap_pushing.store(true, Ordering::Release);
            if self.wet_tap_active.load(Ordering::Acquire) {
                for i in 0..n {
                    if self.wet_tap_ring.free_space() < 2 {
                        break;
                    }
                    let _ = self.wet_tap_ring.push(sanitize_sample(wet_left[i]));
                    let _ = self.wet_tap_ring.push(sanitize_sample(wet_right[i]));
                }
            }
            self.wet_tap_pushing.store(false, Ordering::Release);
        }

        if !rec_active {
            return;
        }
        let want_dry = self.capture_dry.load(Ordering::Relaxed);
        let stride = if want_dry { 3 } else { 2 };
        let mut wet_peak = 0.0_f32;
        let mut dry_peak = 0.0_f32;
        let mut dropped = 0u64;

        for i in 0..n {
            let l = sanitize_sample(wet_left[i]);
            let r = sanitize_sample(wet_right[i]);
            let d = sanitize_sample(dry[i]);
            wet_peak = wet_peak.max(l.abs()).max(r.abs());
            dry_peak = dry_peak.max(d.abs());

            if self.frame_ring.free_space() < stride {
                dropped += 1;
                continue;
            }
            let _ = self.frame_ring.push(l);
            let _ = self.frame_ring.push(r);
            if want_dry {
                let _ = self.frame_ring.push(d);
            }
        }

        self.frames_captured.fetch_add(n as u64, Ordering::Relaxed);
        if dropped > 0 {
            self.dropped_frames.fetch_add(dropped, Ordering::Relaxed);
        }
        if wet_peak >= CLIP_THRESHOLD {
            self.clipped.store(true, Ordering::Relaxed);
        }
        update_atomic_max_f32(&self.wet_peak_bits, wet_peak);
        update_atomic_max_f32(&self.dry_peak_bits, dry_peak);
    }

    /// Starts a new 24-bit WAV recording session on a background writer thread.
    pub fn start(&self, cfg: RigRecordingConfig) -> Result<(), String> {
        let mut guard = self
            .writer
            .lock()
            .map_err(|_| "Recorder lock poisoned".to_string())?;
        if guard.is_some() {
            return Err("A recording is already in progress.".to_string());
        }

        let sample_rate = cfg.sample_rate.max(8_000);
        let wet_file = create_wav_file(&cfg.wet_path, sample_rate, 2)?;
        let dry_file = match &cfg.dry_path {
            Some(path) => Some(create_wav_file(path, sample_rate, 1)?),
            None => None,
        };

        // Drain any stale ring entries before arming the RT callback flag.
        drain_ring(&self.frame_ring);
        if let Ok(mut peaks) = self.recent_peaks.lock() {
            peaks.clear();
        }

        self.sample_rate.store(sample_rate, Ordering::Relaxed);
        self.frames_captured.store(0, Ordering::Relaxed);
        self.dropped_frames.store(0, Ordering::Relaxed);
        self.wet_peak_bits.store(0, Ordering::Relaxed);
        self.dry_peak_bits.store(0, Ordering::Relaxed);
        self.clipped.store(false, Ordering::Relaxed);
        self.capture_dry
            .store(dry_file.is_some(), Ordering::Relaxed);

        let stop_signal = Arc::new(AtomicBool::new(false));
        let ctx = WriterContext {
            stop_signal: Arc::clone(&stop_signal),
            frame_ring: Arc::clone(&self.frame_ring),
            recent_peaks: Arc::clone(&self.recent_peaks),
            sample_rate,
            wet_file,
            dry_file,
        };

        let join_handle = thread::Builder::new()
            .name("rig-wav-recorder".to_string())
            .spawn(move || run_writer_loop(ctx))
            .map_err(|e| format!("Failed spawning recording writer thread: {e}"))?;

        *guard = Some(ActiveWriter {
            stop_signal,
            wet_path: cfg.wet_path,
            dry_path: cfg.dry_path,
            join_handle,
        });
        self.active.store(true, Ordering::Release);
        Ok(())
    }

    /// Stops recording, flushes all buffered samples, finalizes WAV headers, and returns summary metrics.
    pub fn stop(&self) -> Result<RigRecordingResult, String> {
        self.active.store(false, Ordering::Release);
        let active = {
            let mut guard = self
                .writer
                .lock()
                .map_err(|_| "Recorder lock poisoned".to_string())?;
            guard
                .take()
                .ok_or_else(|| "No active recording to stop.".to_string())?
        };

        active.stop_signal.store(true, Ordering::Release);
        let mut result = active
            .join_handle
            .join()
            .map_err(|_| "Recording writer thread panicked.".to_string())??;
        result.dropped_frames = self.dropped_frames.load(Ordering::Relaxed);
        result.clipped = self.clipped.load(Ordering::Relaxed);
        Ok(result)
    }

    /// Aborts any active recording cleanly and removes its partial WAV files from disk.
    pub fn discard(&self) {
        self.active.store(false, Ordering::Release);
        let active = self.writer.lock().ok().and_then(|mut g| g.take());
        let Some(active) = active else {
            return;
        };
        active.stop_signal.store(true, Ordering::Release);
        let _ = active.join_handle.join();
        let _ = std::fs::remove_file(&active.wet_path);
        if let Some(dry) = active.dry_path {
            let _ = std::fs::remove_file(&dry);
        }
    }

    /// Snapshots live recording telemetry and resets transient meter peaks.
    pub fn status(&self) -> RigRecordingStatus {
        let active = self.active.load(Ordering::Acquire);
        let sample_rate = self.sample_rate.load(Ordering::Relaxed).max(8_000);
        let frames_captured = self.frames_captured.load(Ordering::Relaxed);
        let elapsed_sec = frames_captured as f64 / f64::from(sample_rate);
        let wet_peak = f32::from_bits(self.wet_peak_bits.swap(0, Ordering::Relaxed));
        let dry_peak = f32::from_bits(self.dry_peak_bits.swap(0, Ordering::Relaxed));
        let recent_peaks = self
            .recent_peaks
            .lock()
            .map_or_default(|q| q.iter().copied().collect());

        RigRecordingStatus {
            active,
            elapsed_sec,
            sample_rate,
            frames_captured,
            dropped_frames: self.dropped_frames.load(Ordering::Relaxed),
            wet_peak,
            dry_peak,
            clipped: self.clipped.load(Ordering::Relaxed),
            recent_peaks,
        }
    }
}

struct WriterContext {
    stop_signal: Arc<AtomicBool>,
    frame_ring: Arc<SampleRing>,
    recent_peaks: Arc<Mutex<VecDeque<f32>>>,
    sample_rate: u32,
    wet_file: BufWriter<File>,
    dry_file: Option<BufWriter<File>>,
}

struct PeakAccumulator {
    window_frames: usize,
    wet_window_max: f32,
    dry_window_max: f32,
    wet_max_overall: f32,
    dry_max_overall: f32,
    wet_windows: Vec<f32>,
    dry_windows: Vec<f32>,
}

impl PeakAccumulator {
    const fn new() -> Self {
        Self {
            window_frames: 0,
            wet_window_max: 0.0,
            dry_window_max: 0.0,
            wet_max_overall: 0.0,
            dry_max_overall: 0.0,
            wet_windows: Vec::new(),
            dry_windows: Vec::new(),
        }
    }

    fn push_frame(&mut self, wet_amp: f32, dry_amp: f32, recent: &Mutex<VecDeque<f32>>) {
        self.wet_window_max = self.wet_window_max.max(wet_amp);
        self.dry_window_max = self.dry_window_max.max(dry_amp);
        self.wet_max_overall = self.wet_max_overall.max(wet_amp);
        self.dry_max_overall = self.dry_max_overall.max(dry_amp);
        self.window_frames += 1;

        if self.window_frames >= RAW_PEAK_WINDOW_FRAMES {
            self.flush_window(recent);
        }
    }

    fn flush_window(&mut self, recent: &Mutex<VecDeque<f32>>) {
        if self.window_frames == 0 {
            return;
        }
        let w = self.wet_window_max;
        let d = self.dry_window_max;
        self.wet_windows.push(w);
        self.dry_windows.push(d);
        if let Ok(mut q) = recent.lock() {
            if q.len() >= RECENT_PEAK_BARS {
                let _ = q.pop_front();
            }
            q.push_back(w);
        }
        self.window_frames = 0;
        self.wet_window_max = 0.0;
        self.dry_window_max = 0.0;
    }
}

fn run_writer_loop(mut ctx: WriterContext) -> Result<RigRecordingResult, String> {
    let stride = if ctx.dry_file.is_some() { 3 } else { 2 };
    let mut frames_written = 0u64;
    let mut wet_data_bytes = 0u64;
    let mut dry_data_bytes = 0u64;
    let mut peaks = PeakAccumulator::new();
    let mut wet_buf = [0u8; 6];
    let mut dry_buf = [0u8; 3];

    loop {
        let mut drained_any = false;
        while ctx.frame_ring.len() >= stride {
            let (Some(l), Some(r)) = (ctx.frame_ring.pop(), ctx.frame_ring.pop()) else {
                break;
            };
            let d = if stride == 3 {
                let Some(dry_sample) = ctx.frame_ring.pop() else {
                    break;
                };
                dry_sample
            } else {
                0.0
            };

            encode_pcm24_sample(l, &mut wet_buf[0..3]);
            encode_pcm24_sample(r, &mut wet_buf[3..6]);
            ctx.wet_file
                .write_all(&wet_buf)
                .map_err(|e| format!("Failed writing wet WAV audio: {e}"))?;
            wet_data_bytes += 6;

            let dry_amp = if let Some(dry_writer) = ctx.dry_file.as_mut() {
                encode_pcm24_sample(d, &mut dry_buf);
                dry_writer
                    .write_all(&dry_buf)
                    .map_err(|e| format!("Failed writing dry DI WAV audio: {e}"))?;
                dry_data_bytes += 3;
                d.abs()
            } else {
                0.0
            };

            peaks.push_frame(l.abs().max(r.abs()), dry_amp, &ctx.recent_peaks);
            frames_written += 1;
            drained_any = true;
        }

        if ctx.stop_signal.load(Ordering::Acquire) && ctx.frame_ring.len() < stride {
            break;
        }
        if !drained_any {
            thread::sleep(WRITER_POLL_SLEEP);
        }
    }

    peaks.flush_window(&ctx.recent_peaks);
    finalize_wav_file(&mut ctx.wet_file, ctx.sample_rate, 2, wet_data_bytes)?;
    if let Some(mut dry_writer) = ctx.dry_file {
        finalize_wav_file(&mut dry_writer, ctx.sample_rate, 1, dry_data_bytes)?;
    }

    let duration_sec = frames_written as f64 / f64::from(ctx.sample_rate);
    Ok(RigRecordingResult {
        duration_sec,
        sample_rate: ctx.sample_rate,
        frames_written,
        dropped_frames: 0,
        wet_peaks: downsample_peaks(&peaks.wet_windows, FINAL_WAVEFORM_BINS),
        dry_peaks: downsample_peaks(&peaks.dry_windows, FINAL_WAVEFORM_BINS),
        wet_peak_db: linear_to_dbfs(peaks.wet_max_overall),
        dry_peak_db: linear_to_dbfs(peaks.dry_max_overall),
        clipped: peaks.wet_max_overall >= CLIP_THRESHOLD,
    })
}

fn create_wav_file(
    path: &Path,
    sample_rate: u32,
    channels: u16,
) -> Result<BufWriter<File>, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating recording directory: {e}"))?;
    }
    let file = File::create(path)
        .map_err(|e| format!("Failed creating WAV file {}: {e}", path.display()))?;
    let mut writer = BufWriter::with_capacity(64 * 1024, file);
    let mut header = [0u8; WAV_HEADER_LEN];
    write_pcm24_wav_header(&mut header, 0, sample_rate, channels);
    writer
        .write_all(&header)
        .map_err(|e| format!("Failed writing initial WAV header: {e}"))?;
    Ok(writer)
}

fn finalize_wav_file(
    writer: &mut BufWriter<File>,
    sample_rate: u32,
    channels: u16,
    data_bytes: u64,
) -> Result<(), String> {
    writer
        .flush()
        .map_err(|e| format!("Failed flushing WAV buffer: {e}"))?;
    let file = writer.get_mut();
    file.seek(SeekFrom::Start(0))
        .map_err(|e| format!("Failed seeking WAV header: {e}"))?;
    let safe_bytes = u32::try_from(data_bytes).unwrap_or(u32::MAX - 36);
    let mut header = [0u8; WAV_HEADER_LEN];
    write_pcm24_wav_header(&mut header, safe_bytes, sample_rate, channels);
    file.write_all(&header)
        .map_err(|e| format!("Failed updating WAV header: {e}"))?;
    file.flush()
        .map_err(|e| format!("Failed flushing WAV file: {e}"))?;
    Ok(())
}

/// Writes a canonical 24-bit signed little-endian PCM RIFF/WAVE header (44 bytes).
pub fn write_pcm24_wav_header(
    buf: &mut [u8; WAV_HEADER_LEN],
    data_bytes: u32,
    sample_rate: u32,
    channels: u16,
) {
    let bytes_per_sample: u16 = 3;
    let block_align = channels.saturating_mul(bytes_per_sample);
    let byte_rate = sample_rate.saturating_mul(u32::from(block_align));
    let riff_size = 36u32.saturating_add(data_bytes);

    buf[0..4].copy_from_slice(b"RIFF");
    buf[4..8].copy_from_slice(&riff_size.to_le_bytes());
    buf[8..12].copy_from_slice(b"WAVE");
    buf[12..16].copy_from_slice(b"fmt ");
    buf[16..20].copy_from_slice(&16u32.to_le_bytes());
    buf[20..22].copy_from_slice(&1u16.to_le_bytes());
    buf[22..24].copy_from_slice(&channels.to_le_bytes());
    buf[24..28].copy_from_slice(&sample_rate.to_le_bytes());
    buf[28..32].copy_from_slice(&byte_rate.to_le_bytes());
    buf[32..34].copy_from_slice(&block_align.to_le_bytes());
    buf[34..36].copy_from_slice(&24u16.to_le_bytes());
    buf[36..40].copy_from_slice(b"data");
    buf[40..44].copy_from_slice(&data_bytes.to_le_bytes());
}

#[inline]
const fn sanitize_sample(sample: f32) -> f32 {
    if sample.is_finite() {
        sample.clamp(-1.0, 1.0)
    } else {
        0.0
    }
}

#[inline]
fn encode_pcm24_sample(sample: f32, out: &mut [u8]) {
    let clamped = sample.clamp(-1.0, 1.0);
    let scaled = (clamped * PCM24_MAX_VALUE).round() as i32;
    let le = scaled.to_le_bytes();
    out[0] = le[0];
    out[1] = le[1];
    out[2] = le[2];
}

#[inline]
fn update_atomic_max_f32(slot: &AtomicU32, value: f32) {
    let prev = f32::from_bits(slot.load(Ordering::Relaxed));
    if value > prev {
        slot.store(value.to_bits(), Ordering::Relaxed);
    }
}

fn drain_ring(ring: &SampleRing) {
    while ring.pop().is_some() {}
}

fn linear_to_dbfs(amp: f32) -> f32 {
    if amp <= 1e-6 {
        -120.0
    } else {
        (20.0 * amp.log10()).max(-120.0)
    }
}

/// Downsamples raw window peaks into a fixed number of normalized `[0.0, 1.0]` UI waveform bars.
pub fn downsample_peaks(raw: &[f32], target_bins: usize) -> Vec<f32> {
    if raw.is_empty() || target_bins == 0 {
        return Vec::new();
    }
    if raw.len() <= target_bins {
        return raw.iter().map(|&v| v.clamp(0.0, 1.0)).collect();
    }
    let mut out = Vec::with_capacity(target_bins);
    for bin in 0..target_bins {
        let start = (bin * raw.len()) / target_bins;
        let end = (((bin + 1) * raw.len()) / target_bins).max(start + 1);
        let mut peak = 0.0_f32;
        for &v in &raw[start..end.min(raw.len())] {
            peak = peak.max(v);
        }
        out.push(peak.clamp(0.0, 1.0));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("gt-rig-rec-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn records_aligned_24bit_wet_and_dry_wav_files() {
        let dir = temp_dir("aligned");
        let wet_path = dir.join("wet.wav");
        let dry_path = dir.join("dry_di.wav");
        let recorder = RigRecorder::new();

        recorder
            .start(RigRecordingConfig {
                wet_path: wet_path.clone(),
                dry_path: Some(dry_path.clone()),
                sample_rate: 48_000,
            })
            .expect("start recording");

        let total_frames = 4_800usize;
        let block = 256usize;
        let mut written = 0usize;
        while written < total_frames {
            let n = (total_frames - written).min(block);
            let mut dry = vec![0.0_f32; n];
            let mut wet_l = vec![0.0_f32; n];
            let mut wet_r = vec![0.0_f32; n];
            for i in 0..n {
                let t = (written + i) as f32 / 48_000.0;
                dry[i] = 0.25 * (std::f32::consts::TAU * 220.0 * t).sin();
                wet_l[i] = 0.5 * (std::f32::consts::TAU * 440.0 * t).sin();
                wet_r[i] = -0.5 * (std::f32::consts::TAU * 440.0 * t).sin();
            }
            recorder.push_block(&dry, &wet_l, &wet_r);
            written += n;
        }

        let live = recorder.status();
        assert!(live.active);
        assert_eq!(live.frames_captured, total_frames as u64);
        assert!(live.wet_peak > 0.45);
        assert!(live.dry_peak > 0.20);

        let result = recorder.stop().expect("stop recording");
        assert_eq!(result.frames_written, total_frames as u64);
        assert_eq!(result.dropped_frames, 0);
        assert!((result.duration_sec - 0.1).abs() < 1e-4);
        assert_ne!(result.wet_peaks.len(), 0);
        assert!(!result.clipped);

        let wet_bytes = std::fs::read(&wet_path).expect("read wet wav");
        let dry_bytes = std::fs::read(&dry_path).expect("read dry wav");
        assert_eq!(&wet_bytes[0..4], b"RIFF");
        assert_eq!(&wet_bytes[8..12], b"WAVE");
        assert_eq!(u16::from_le_bytes([wet_bytes[22], wet_bytes[23]]), 2);
        assert_eq!(u16::from_le_bytes([wet_bytes[34], wet_bytes[35]]), 24);
        assert_eq!(wet_bytes.len(), WAV_HEADER_LEN + total_frames * 6);
        assert_eq!(u16::from_le_bytes([dry_bytes[22], dry_bytes[23]]), 1);
        assert_eq!(dry_bytes.len(), WAV_HEADER_LEN + total_frames * 3);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn discard_removes_partial_files_cleanly() {
        let dir = temp_dir("discard");
        let wet_path = dir.join("wet.wav");
        let dry_path = dir.join("dry_di.wav");
        let recorder = RigRecorder::new();

        recorder
            .start(RigRecordingConfig {
                wet_path: wet_path.clone(),
                dry_path: Some(dry_path.clone()),
                sample_rate: 48_000,
            })
            .expect("start recording");
        recorder.push_block(&[0.1; 128], &[0.2; 128], &[0.2; 128]);
        recorder.discard();

        assert!(!recorder.is_active());
        assert!(!wet_path.exists());
        assert!(!dry_path.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn downsample_peaks_preserves_transients() {
        let mut raw = vec![0.1_f32; 240];
        raw[100] = 0.95;
        let bins = downsample_peaks(&raw, 60);
        assert_eq!(bins.len(), 60);
        assert!(bins.iter().any(|&v| (v - 0.95).abs() < 1e-5));
    }

    #[test]
    fn wet_tap_streams_interleaved_stereo_frames_without_file_recording() {
        let recorder = RigRecorder::new();
        assert!(!recorder.is_active());

        let ring = recorder.enable_wet_tap();
        assert!(recorder.is_active());

        recorder.push_block(&[0.05, 0.05], &[0.25, -0.5], &[-0.25, 0.75]);
        assert_eq!(ring.len(), 4);
        assert!((ring.pop().unwrap() - 0.25).abs() < 1e-6);
        assert!((ring.pop().unwrap() + 0.25).abs() < 1e-6);
        assert!((ring.pop().unwrap() + 0.5).abs() < 1e-6);
        assert!((ring.pop().unwrap() - 0.75).abs() < 1e-6);

        recorder.disable_wet_tap();
        assert!(!recorder.is_active());
    }
}
