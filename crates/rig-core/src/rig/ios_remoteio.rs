//! Single full-duplex CoreAudio `RemoteIO` `AudioUnit` backend for iOS.
//!
//! Replaces `cpal`'s dual-stream iOS path (which clamps buffers to >= 256 frames and runs
//! independent input/output `RemoteIO` units bridged by a multi-buffer ring FIFO) with ONE
//! synchronized full-duplex `RemoteIO` `AudioUnit`:
//! - Honors 32–1024 frame `AVAudioSession` I/O buffers (~1.33–2.67 ms per direction at 48 kHz)
//! - Canonical non-interleaved `f32` linear PCM (natively accepted by 4ch/8ch USB interfaces
//!   such as Fractal AM4 and Line 6 HX Stomp)
//! - Zero inter-thread ring cushion (`cushion_frames = 0`, `0.0 ms` software FIFO latency)
//! - Sets `kAudioUnitProperty_MaximumFramesPerSlice = MAX_BLOCK` so iOS screen-lock / power-state
//!   transitions never fail with `kAudioUnitErr_TooManyFramesToProcess`
//! - Escalates consecutive `AudioUnitRender` failures via `meters.stream_failed` so USB unplug /
//!   route changes recover cleanly instead of hanging silent.

use std::ffi::c_void;
use std::mem::{MaybeUninit, size_of};
use std::ptr::{NonNull, addr_of, addr_of_mut, null_mut};
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

use crossbeam_channel::{Receiver, Sender, bounded};
use objc2_audio_toolbox::{
    AURenderCallbackStruct, AudioComponentDescription, AudioComponentFindNext,
    AudioComponentInstanceDispose, AudioComponentInstanceNew, AudioOutputUnitStart,
    AudioOutputUnitStop, AudioUnit, AudioUnitInitialize, AudioUnitRender,
    AudioUnitRenderActionFlags, AudioUnitSetProperty, AudioUnitUninitialize,
    kAudioOutputUnitProperty_EnableIO, kAudioUnitManufacturer_Apple,
    kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitProperty_SetRenderCallback,
    kAudioUnitProperty_ShouldAllocateBuffer, kAudioUnitProperty_StreamFormat,
    kAudioUnitScope_Global, kAudioUnitScope_Input, kAudioUnitScope_Output, kAudioUnitType_Output,
};
use objc2_core_audio_types::{
    AudioBuffer, AudioBufferList, AudioStreamBasicDescription, AudioTimeStamp,
    kAudioFormatFlagIsFloat, kAudioFormatFlagIsNonInterleaved, kAudioFormatFlagIsPacked,
    kAudioFormatLinearPCM,
};

use super::chain::{MAX_BLOCK, RigChain};
use super::engine::{
    Garbage, LiveRigStartConfig, LiveRigStatus, Meters, RigCommand, apply_rig_command, retire,
};
use crate::devices::is_guitar_interface_or_modeler;
use crate::hal::query_hal_latency;
use crate::mobile_audio::MobileSessionTelemetry;

const INPUT_BUS: u32 = 1;
const OUTPUT_BUS: u32 = 0;
const MAX_IOS_CHANNELS: usize = 16;
const CONSECUTIVE_RENDER_ERROR_LIMIT: u32 = 6;
/// Apple CoreAudio `FourCC` for `kAudioUnitSubType_RemoteIO` (`'rioc'`).
const AUDIO_UNIT_SUBTYPE_REMOTE_IO: u32 = u32::from_be_bytes(*b"rioc");

/// Fixed-capacity `AudioBufferList`-compatible layout for non-interleaved capture (zero RT allocs).
#[repr(C)]
struct MultiAudioBufferList {
    m_number_buffers: u32,
    m_buffers: [AudioBuffer; MAX_IOS_CHANNELS],
}

struct CallbackState {
    unit: AudioUnit,
    in_channels: usize,
    in_scratch: Vec<f32>,
    left: Vec<f32>,
    right: Vec<f32>,
    dry_scratch: Vec<f32>,
    chain: RigChain,
    rig_rx: Receiver<RigCommand>,
    garbage_tx: Sender<Garbage>,
    meters: Arc<Meters>,
    consecutive_errors: u32,
}

/// Active full-duplex iOS `RemoteIO` `AudioUnit` stream.
///
/// Stopping, clearing the render callback, uninitializing, and disposing the `AudioUnit`
/// all complete before `CallbackState` is reclaimed.
pub struct IosRemoteIoStream {
    unit: AudioUnit,
    state_ptr: *mut CallbackState,
}

// SAFETY: `IosRemoteIoStream` is exclusively created and dropped on the live-rig owner thread,
// and its `AudioUnit` handle is only torn down after `AudioOutputUnitStop` halts the callback.
unsafe impl Send for IosRemoteIoStream {}

impl Drop for IosRemoteIoStream {
    fn drop(&mut self) {
        let clear_cb = AURenderCallbackStruct {
            inputProc: None,
            inputProcRefCon: null_mut(),
        };
        // SAFETY: `self.unit` is a valid initialized RemoteIO AudioUnit owned by this struct.
        // Stopping, clearing the render callback, uninitializing, and disposing guarantee no
        // further render callbacks will execute before `self.state_ptr` is freed.
        unsafe {
            let _ = AudioOutputUnitStop(self.unit);
            let _ = set_au_property(
                self.unit,
                kAudioUnitProperty_SetRenderCallback,
                kAudioUnitScope_Input,
                OUTPUT_BUS,
                &clear_cb,
            );
            let _ = AudioUnitUninitialize(self.unit);
            let _ = AudioComponentInstanceDispose(self.unit);
            if !self.state_ptr.is_null() {
                drop(Box::from_raw(self.state_ptr));
                self.state_ptr = null_mut();
            }
        }
    }
}

/// Canonical CoreAudio non-interleaved `f32` linear PCM format accepted natively by `AURemoteIO`
/// across mono, stereo, and multi-channel (4–16ch) USB interfaces.
fn non_interleaved_f32_asbd(sample_rate: u32, channels: u16) -> AudioStreamBasicDescription {
    let ch = u32::from(channels.max(1));
    let bytes_per_sample = size_of::<f32>() as u32;
    AudioStreamBasicDescription {
        mSampleRate: f64::from(sample_rate),
        mFormatID: kAudioFormatLinearPCM,
        mFormatFlags: kAudioFormatFlagIsFloat
            | kAudioFormatFlagIsPacked
            | kAudioFormatFlagIsNonInterleaved,
        mBytesPerPacket: bytes_per_sample,
        mFramesPerPacket: 1,
        mBytesPerFrame: bytes_per_sample,
        mChannelsPerFrame: ch,
        mBitsPerChannel: bytes_per_sample * 8,
        mReserved: 0,
    }
}

unsafe fn set_au_property<T>(
    unit: AudioUnit,
    prop_id: u32,
    scope: u32,
    element: u32,
    value: &T,
) -> Result<(), String> {
    // SAFETY: Caller supplies a valid `AudioUnit` and a properly typed `value` matching `prop_id`.
    let status = unsafe {
        AudioUnitSetProperty(
            unit,
            prop_id,
            scope,
            element,
            (&raw const *value).cast::<c_void>(),
            size_of::<T>() as u32,
        )
    };
    if status == 0 {
        Ok(())
    } else {
        Err(format!(
            "RemoteIO AudioUnitSetProperty({prop_id}) failed (OSStatus {status})"
        ))
    }
}

/// Zeroes every buffer in a CoreAudio `AudioBufferList` defensively across its full byte size.
unsafe fn zero_all_output_buffers(io_data: *mut AudioBufferList) {
    // SAFETY: Caller verified `io_data` is non-null and valid for the callback duration.
    let num_buffers = unsafe { (*io_data).mNumberBuffers as usize };
    if num_buffers == 0 {
        return;
    }
    // SAFETY: `mBuffers` is a flexible array header with `num_buffers` contiguous `AudioBuffer`s.
    let buffers_ptr = unsafe { addr_of_mut!((*io_data).mBuffers).cast::<AudioBuffer>() };
    for idx in 0..num_buffers {
        // SAFETY: `idx < num_buffers` stays within CoreAudio's allocated `AudioBufferList`.
        let buf = unsafe { *buffers_ptr.add(idx) };
        if !buf.mData.is_null() && buf.mDataByteSize > 0 {
            // SAFETY: `buf.mData` is non-null with `buf.mDataByteSize` writable bytes.
            unsafe {
                std::ptr::write_bytes(buf.mData.cast::<u8>(), 0, buf.mDataByteSize as usize);
            }
        }
    }
}

#[expect(
    clippy::too_many_lines,
    reason = "Real-time CoreAudio RemoteIO render callback keeps lock-free capture, DSP, and output routing inline"
)]
unsafe extern "C-unwind" fn remote_io_render_callback(
    in_ref_con: NonNull<c_void>,
    _io_action_flags: NonNull<AudioUnitRenderActionFlags>,
    in_time_stamp: NonNull<AudioTimeStamp>,
    _in_bus_number: u32,
    in_number_frames: u32,
    io_data: *mut AudioBufferList,
) -> i32 {
    if io_data.is_null() {
        return -50; // paramErr
    }

    // Always zero every output buffer first so error paths, silent channels (e.g. AM4 Ch 3-4
    // USB Reamp), and oversized slices never leak stale audio garbage.
    // SAFETY: `io_data` is non-null and owned by CoreAudio for the duration of this callback.
    unsafe {
        zero_all_output_buffers(io_data);
    }

    // SAFETY: `in_ref_con` points to the live `CallbackState` owned by `IosRemoteIoStream`,
    // which is only freed after `AudioOutputUnitStop` + callback clear + `AudioComponentInstanceDispose`.
    let state = unsafe { &mut *in_ref_con.cast::<CallbackState>().as_ptr() };

    while let Ok(cmd) = state.rig_rx.try_recv() {
        apply_rig_command(&mut state.chain, &state.meters, &state.garbage_tx, cmd);
    }

    let requested_frames = in_number_frames as usize;
    if requested_frames == 0 {
        return 0;
    }
    if requested_frames > MAX_BLOCK {
        // CoreAudio delivered an oversized slice beyond our pre-allocated capacity; output
        // buffers are already zeroed, so report an underrun and return cleanly.
        state.meters.underruns.fetch_add(1, Ordering::Relaxed);
        return 0;
    }

    let frames = requested_frames;
    state
        .meters
        .buffer_frames
        .store(frames as u32, Ordering::Relaxed);
    state
        .meters
        .observed_in_frames
        .store(frames as u32, Ordering::Relaxed);
    state.meters.cushion_frames.store(0, Ordering::Relaxed);

    let in_ch = state.in_channels.clamp(1, MAX_IOS_CHANNELS);
    let byte_size = (frames * size_of::<f32>()) as u32;
    let empty_buf = AudioBuffer {
        mNumberChannels: 1,
        mDataByteSize: 0,
        mData: null_mut(),
    };
    let mut input_abl = MultiAudioBufferList {
        m_number_buffers: in_ch as u32,
        m_buffers: [empty_buf; MAX_IOS_CHANNELS],
    };
    for (ch, buf_slot) in input_abl.m_buffers.iter_mut().enumerate().take(in_ch) {
        let offset = ch * MAX_BLOCK;
        if offset + frames <= state.in_scratch.len() {
            // SAFETY: `offset + frames <= state.in_scratch.len()` guarantees disjoint non-overlapping
            // channel slices inside `state.in_scratch`.
            let ptr = unsafe { state.in_scratch.as_mut_ptr().add(offset) };
            *buf_slot = AudioBuffer {
                mNumberChannels: 1,
                mDataByteSize: byte_size,
                mData: ptr.cast::<c_void>(),
            };
        }
    }

    // Use a local flags variable for Bus 1 so silent input never sets `OutputIsSilence` on Bus 0!
    let mut input_flags = AudioUnitRenderActionFlags::empty();
    let abl_ptr = addr_of_mut!(input_abl).cast::<AudioBufferList>();

    // SAFETY: `state.unit` is initialized and running; `in_time_stamp` is CoreAudio's callback
    // timestamp; `abl_ptr` has `#[repr(C)]` layout matching `AudioBufferList` with `in_ch` buffers.
    let render_status = unsafe {
        AudioUnitRender(
            state.unit,
            &raw mut input_flags,
            in_time_stamp,
            INPUT_BUS,
            frames as u32,
            NonNull::new_unchecked(abl_ptr),
        )
    };

    let selected_in_ch =
        (state.meters.input_channel.load(Ordering::Relaxed) as usize).min(in_ch - 1);
    let mut peak = 0.0_f32;
    if render_status == 0 {
        state.consecutive_errors = 0;
        let ch_start = selected_in_ch * MAX_BLOCK;
        if let Some(src) = state.in_scratch.get(ch_start..ch_start + frames) {
            for (dst, &sample) in state.left[..frames].iter_mut().zip(src.iter()) {
                let clean = if sample.is_finite() { sample } else { 0.0 };
                peak = peak.max(clean.abs());
                *dst = clean;
            }
        } else {
            state.left[..frames].fill(0.0);
        }
    } else {
        state.left[..frames].fill(0.0);
        state.meters.underruns.fetch_add(1, Ordering::Relaxed);
        state.meters.stream_errors.fetch_add(1, Ordering::Relaxed);
        state.consecutive_errors = state.consecutive_errors.saturating_add(1);
        if state.consecutive_errors >= CONSECUTIVE_RENDER_ERROR_LIMIT {
            state.meters.stream_failed.store(true, Ordering::Release);
        }
    }

    let prev_peak = f32::from_bits(state.meters.input_peak_bits.load(Ordering::Relaxed));
    if peak > prev_peak {
        state
            .meters
            .input_peak_bits
            .store(peak.to_bits(), Ordering::Relaxed);
    }

    // Fast-path for silent input-only metering (e.g., Song Auto-Balance while rig is in Bypass):
    // output buffers are already zeroed, so skip NAM/IR/pedals/metronome for 0% DSP CPU.
    if state.meters.meter_only.load(Ordering::Relaxed) {
        return 0;
    }

    state.meters.push_pitch_samples(&state.left[..frames]);

    let recording = state.meters.recorder.is_active();
    if recording {
        state.dry_scratch[..frames].copy_from_slice(&state.left[..frames]);
    }
    let sr = state.chain.sample_rate();
    let (mute_start, mute_end) = state
        .meters
        .apply_tuner_mute_input(&mut state.left[..frames], sr);
    let t0 = Instant::now();
    state
        .chain
        .process_stereo(&mut state.left[..frames], &mut state.right[..frames]);
    super::engine::Meters::apply_tuner_mute_output(
        mute_start,
        mute_end,
        &mut state.left[..frames],
        &mut state.right[..frames],
    );
    if recording {
        state.meters.recorder.push_block(
            &state.dry_scratch[..frames],
            &state.left[..frames],
            &state.right[..frames],
        );
    }
    state.meters.record_dsp_load(t0.elapsed(), frames, sr);
    state
        .meters
        .record_block_loads(state.chain.block_secs(), frames, sr);
    state
        .meters
        .input_gate_clamping
        .store(state.chain.is_input_gate_clamping(), Ordering::Relaxed);
    state
        .meters
        .publish_metronome(state.chain.metronome_status());
    if let Some(old) = state.chain.take_retired_pedals() {
        retire(&state.garbage_tx, Garbage::Pedals(old));
    }

    // Write processed stereo into the selected non-interleaved output buffer pair
    // (remaining buffers stay zeroed so auxiliary USB channels like AM4 Ch 3-4 stay silent).
    // SAFETY: `io_data` is non-null and valid for the callback duration.
    let num_out_bufs = unsafe { (*io_data).mNumberBuffers as usize };
    if num_out_bufs == 0 {
        return 0;
    }
    // SAFETY: `mBuffers` contains `num_out_bufs` contiguous `AudioBuffer` entries.
    let out_bufs_ptr = unsafe { addr_of!((*io_data).mBuffers).cast::<AudioBuffer>() };

    if num_out_bufs == 1 {
        // Mono output or single interleaved fallback buffer.
        // SAFETY: `num_out_bufs >= 1`.
        let buf = unsafe { *out_bufs_ptr };
        let ch = (buf.mNumberChannels as usize).max(1);
        let ptr = buf.mData.cast::<f32>();
        if ptr.is_null() || !ptr.is_aligned() {
            return 0;
        }
        let cap_samples = (buf.mDataByteSize as usize) / size_of::<f32>();
        let out_frames = frames.min(cap_samples / ch);
        // SAFETY: `ptr` is non-null, aligned for `f32`, and backed by `out_frames * ch` samples.
        let out_slice = unsafe { std::slice::from_raw_parts_mut(ptr, out_frames * ch) };
        if ch == 1 {
            for i in 0..out_frames {
                out_slice[i] = f32::midpoint(state.left[i], state.right[i]);
            }
        } else {
            let requested_start =
                (state.meters.output_pair.load(Ordering::Relaxed) as usize).saturating_mul(2);
            let pair_start = if requested_start.saturating_add(1) < ch {
                requested_start
            } else {
                0
            };
            for i in 0..out_frames {
                let base = i * ch;
                out_slice[base + pair_start] = state.left[i];
                out_slice[base + pair_start + 1] = state.right[i];
            }
        }
        return 0;
    }

    let requested_start =
        (state.meters.output_pair.load(Ordering::Relaxed) as usize).saturating_mul(2);
    let pair_start = if requested_start.saturating_add(1) < num_out_bufs {
        requested_start
    } else {
        0
    };

    // SAFETY: `pair_start` and `pair_start + 1` are strictly `< num_out_bufs`.
    let (left_buf, right_buf) = unsafe {
        (
            *out_bufs_ptr.add(pair_start),
            *out_bufs_ptr.add(pair_start + 1),
        )
    };

    let l_ptr = left_buf.mData.cast::<f32>();
    if !l_ptr.is_null() && l_ptr.is_aligned() {
        let cap = (left_buf.mDataByteSize as usize) / size_of::<f32>();
        let n = frames.min(cap);
        // SAFETY: `l_ptr` is non-null, aligned for `f32`, and has capacity for `n` samples.
        let dst = unsafe { std::slice::from_raw_parts_mut(l_ptr, n) };
        dst.copy_from_slice(&state.left[..n]);
    }
    let r_ptr = right_buf.mData.cast::<f32>();
    if !r_ptr.is_null() && r_ptr.is_aligned() {
        let cap = (right_buf.mDataByteSize as usize) / size_of::<f32>();
        let n = frames.min(cap);
        // SAFETY: `r_ptr` is non-null, aligned for `f32`, and has capacity for `n` samples.
        let dst = unsafe { std::slice::from_raw_parts_mut(r_ptr, n) };
        dst.copy_from_slice(&state.right[..n]);
    }

    0
}

/// Opens a single full-duplex `RemoteIO` `AudioUnit` on iOS with zero FIFO ring cushion.
#[expect(
    clippy::too_many_lines,
    reason = "Coordinates CoreAudio RemoteIO AudioUnit setup, format configuration, rollback, and telemetry"
)]
pub(super) fn try_open_ios_remoteio_stream(
    cfg: &LiveRigStartConfig,
    session: &MobileSessionTelemetry,
    meters: &Arc<Meters>,
    garbage_tx: Sender<Garbage>,
) -> Result<(IosRemoteIoStream, LiveRigStatus, Sender<RigCommand>), String> {
    let requested_frames = cfg.buffer_frames.clamp(16, 1024);
    let sr = if session.sample_rate >= 8_000 {
        session.sample_rate
    } else {
        48_000
    };
    let in_channels = session.input_channels.clamp(1, MAX_IOS_CHANNELS as u16);
    let out_channels = session.output_channels.clamp(1, MAX_IOS_CHANNELS as u16);
    let actual_buffer_frames = if session.io_buffer_frames > 0 {
        session.io_buffer_frames
    } else {
        requested_frames
    };

    let desc = AudioComponentDescription {
        componentType: kAudioUnitType_Output,
        componentSubType: AUDIO_UNIT_SUBTYPE_REMOTE_IO,
        componentManufacturer: kAudioUnitManufacturer_Apple,
        componentFlags: 0,
        componentFlagsMask: 0,
    };

    // SAFETY: Standard CoreAudio `RemoteIO` AudioUnit creation sequence.
    let unit: AudioUnit = unsafe {
        let component = AudioComponentFindNext(null_mut(), NonNull::from(&desc));
        if component.is_null() {
            return Err("iOS RemoteIO audio component not found.".to_string());
        }
        let mut unit_uninit = MaybeUninit::<AudioUnit>::uninit();
        let status = AudioComponentInstanceNew(component, NonNull::from(&mut unit_uninit).cast());
        if status != 0 {
            return Err(format!(
                "Failed to instantiate iOS RemoteIO AudioUnit (OSStatus {status})"
            ));
        }
        let inst = unit_uninit.assume_init();
        if inst.is_null() {
            return Err("iOS RemoteIO AudioUnit instance was null.".to_string());
        }
        inst
    };

    let dispose_on_err = |err: String| -> String {
        // SAFETY: Disposes an unstarted AudioUnit on setup failure.
        unsafe {
            let _ = AudioUnitUninitialize(unit);
            let _ = AudioComponentInstanceDispose(unit);
        }
        err
    };

    let enable_flag: u32 = 1;
    let disable_alloc: u32 = 0;
    let max_frames: u32 = MAX_BLOCK as u32;
    // SAFETY: Enable both hardware input (Bus 1) and hardware output (Bus 0), allow slices up to
    // `MAX_BLOCK` during iOS screen lock/dim, and let us provide our own pre-allocated input buffers.
    unsafe {
        set_au_property(
            unit,
            kAudioOutputUnitProperty_EnableIO,
            kAudioUnitScope_Input,
            INPUT_BUS,
            &enable_flag,
        )
        .map_err(dispose_on_err)?;
        set_au_property(
            unit,
            kAudioOutputUnitProperty_EnableIO,
            kAudioUnitScope_Output,
            OUTPUT_BUS,
            &enable_flag,
        )
        .map_err(dispose_on_err)?;
        set_au_property(
            unit,
            kAudioUnitProperty_MaximumFramesPerSlice,
            kAudioUnitScope_Global,
            0,
            &max_frames,
        )
        .map_err(dispose_on_err)?;
        set_au_property(
            unit,
            kAudioUnitProperty_ShouldAllocateBuffer,
            kAudioUnitScope_Output,
            INPUT_BUS,
            &disable_alloc,
        )
        .map_err(dispose_on_err)?;
    }

    let in_asbd = non_interleaved_f32_asbd(sr, in_channels);
    let out_asbd = non_interleaved_f32_asbd(sr, out_channels);
    // SAFETY: Set canonical non-interleaved f32 PCM formats on Bus 1 Output Scope (capture)
    // and Bus 0 Input Scope (playback).
    unsafe {
        set_au_property(
            unit,
            kAudioUnitProperty_StreamFormat,
            kAudioUnitScope_Output,
            INPUT_BUS,
            &in_asbd,
        )
        .map_err(dispose_on_err)?;
        set_au_property(
            unit,
            kAudioUnitProperty_StreamFormat,
            kAudioUnitScope_Input,
            OUTPUT_BUS,
            &out_asbd,
        )
        .map_err(dispose_on_err)?;
    }

    meters.underruns.store(0, Ordering::Relaxed);
    meters.stream_errors.store(0, Ordering::Relaxed);
    meters.stream_failed.store(false, Ordering::Relaxed);
    if let Ok(mut slot) = meters.last_stream_error.lock() {
        *slot = None;
    }
    meters
        .buffer_frames
        .store(actual_buffer_frames, Ordering::Relaxed);
    meters
        .observed_in_frames
        .store(actual_buffer_frames, Ordering::Relaxed);
    meters.cushion_frames.store(0, Ordering::Relaxed);
    meters.input_peak_bits.store(0, Ordering::Relaxed);
    meters.output_open.store(false, Ordering::Relaxed);
    meters.input_gate_clamping.store(false, Ordering::Relaxed);
    meters.model_loaded.store(false, Ordering::Relaxed);
    meters
        .input_channel
        .store(cfg.input_channel, Ordering::Relaxed);
    meters.output_pair.store(cfg.output_pair, Ordering::Relaxed);

    let (rig_tx, rig_rx) = bounded::<RigCommand>(32);
    let state = Box::new(CallbackState {
        unit,
        in_channels: usize::from(in_channels),
        in_scratch: vec![0.0; MAX_BLOCK * usize::from(in_channels)],
        left: vec![0.0; MAX_BLOCK],
        right: vec![0.0; MAX_BLOCK],
        dry_scratch: vec![0.0; MAX_BLOCK],
        chain: RigChain::new(sr as f32),
        rig_rx,
        garbage_tx,
        meters: Arc::clone(meters),
        consecutive_errors: 0,
    });
    let state_ptr = Box::into_raw(state);

    let cb = AURenderCallbackStruct {
        inputProc: Some(remote_io_render_callback),
        inputProcRefCon: state_ptr.cast::<c_void>(),
    };

    let setup_res: Result<(), String> = (|| {
        // SAFETY: `cb` registers `remote_io_render_callback` with `state_ptr` on Bus 0 Input Scope.
        unsafe {
            set_au_property(
                unit,
                kAudioUnitProperty_SetRenderCallback,
                kAudioUnitScope_Input,
                OUTPUT_BUS,
                &cb,
            )?;
            let init_status = AudioUnitInitialize(unit);
            if init_status != 0 {
                return Err(format!(
                    "AudioUnitInitialize failed (OSStatus {init_status})"
                ));
            }
            let start_status = AudioOutputUnitStart(unit);
            if start_status != 0 {
                return Err(format!(
                    "AudioOutputUnitStart failed (OSStatus {start_status})"
                ));
            }
        }
        Ok(())
    })();

    if let Err(err) = setup_res {
        let clear_cb = AURenderCallbackStruct {
            inputProc: None,
            inputProcRefCon: null_mut(),
        };
        // SAFETY: `unit` failed to start; stop, clear callback, dispose, and reclaim `state_ptr`.
        unsafe {
            let _ = AudioOutputUnitStop(unit);
            let _ = set_au_property(
                unit,
                kAudioUnitProperty_SetRenderCallback,
                kAudioUnitScope_Input,
                OUTPUT_BUS,
                &clear_cb,
            );
            let _ = AudioUnitUninitialize(unit);
            let _ = AudioComponentInstanceDispose(unit);
            drop(Box::from_raw(state_ptr));
        }
        return Err(err);
    }

    // Re-assert low-latency I/O buffer AFTER `AudioOutputUnitStart` and read fresh post-start
    // telemetry so `AVAudioSession` reports the active hardware buffer & converter latency rather
    // than stale pre-start values.
    let post_session = crate::mobile_audio::reassert_ios_low_latency_buffer(requested_frames, sr)
        .unwrap_or_else(|| session.clone());
    let final_buffer_frames = if post_session.io_buffer_frames > 0 {
        post_session.io_buffer_frames
    } else {
        actual_buffer_frames
    };
    meters
        .buffer_frames
        .store(final_buffer_frames, Ordering::Relaxed);
    meters
        .observed_in_frames
        .store(final_buffer_frames, Ordering::Relaxed);

    let in_name = if post_session.active_input_name.is_empty() {
        "iOS Audio Input".to_string()
    } else {
        post_session.active_input_name.clone()
    };
    let out_name = if post_session.active_output_name.is_empty() {
        "iOS Audio Output".to_string()
    } else {
        post_session.active_output_name.clone()
    };

    let hal = query_hal_latency(
        &in_name,
        &out_name,
        sr,
        requested_frames,
        in_channels,
        out_channels,
    );
    let mobile_safe_output = post_session.is_usb_audio || post_session.output_is_headphones;

    let status = LiveRigStatus {
        running: true,
        driver_id: "ios-remoteio".into(),
        input_is_interface: mobile_safe_output || is_guitar_interface_or_modeler(&in_name),
        input_device: Some(in_name),
        output_device: Some(out_name),
        sample_rate: sr,
        buffer_frames: final_buffer_frames,
        input_channels: in_channels,
        output_channels: out_channels,
        hardware_latency_ms: hal.round_trip_hardware_ms,
        cushion_ms: 0.0,
        latency_ms: (hal.round_trip_hardware_ms * 10.0).round() / 10.0,
        ..LiveRigStatus::default()
    };

    Ok((IosRemoteIoStream { unit, state_ptr }, status, rig_tx))
}
