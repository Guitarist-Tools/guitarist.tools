//! Single full-duplex CoreAudio HAL (`AudioDeviceCreateIOProcID`) backend for macOS.
//!
//! Replaces `cpal`'s dual asynchronous `AUHAL` / `DefaultOutput` stream pair (which bridges two
//! independent threads through a multi-buffer `SampleRing` FIFO) with ONE synchronized full-duplex
//! CoreAudio HAL callback:
//! - Same input & output device (e.g. iRig USB, Focusrite, Fractal AM4): attaches directly to the
//!   hardware `AudioDeviceID` with zero `AUHAL` wrapper and `0.0 ms` FIFO cushion.
//! - Split input & output devices (e.g. `iRig` USB In → `MacBook` Pro Speakers Out): creates a private
//!   CoreAudio Aggregate Device (`kAudioAggregateDeviceIsPrivateKey = true`, master clock = input,
//!   min-latency kernel drift compensation on output) with `IOProcStreamUsage` filtering and runs
//!   one synchronized full-duplex callback (`0.0 ms` FIFO cushion, zero cross-clock dropouts).

use std::ffi::c_void;
use std::mem::size_of;
use std::ptr::{addr_of, addr_of_mut, null, null_mut};
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

use coreaudio_sys::{
    AudioBuffer, AudioBufferList, AudioDeviceCreateIOProcID, AudioDeviceDestroyIOProcID,
    AudioDeviceID, AudioDeviceIOProcID, AudioDeviceStart, AudioDeviceStop,
    AudioObjectAddPropertyListener, AudioObjectID, AudioObjectPropertyAddress,
    AudioObjectRemovePropertyListener, AudioTimeStamp, OSStatus, kAudioDeviceProcessorOverload,
    kAudioDevicePropertyDeviceIsAlive, kAudioObjectPropertyElementMaster,
    kAudioObjectPropertyScopeGlobal,
};
use cpal::traits::{DeviceTrait, HostTrait};
use crossbeam_channel::{Receiver, Sender, bounded};

use super::chain::{MAX_BLOCK, RigChain};
use super::engine::{
    Garbage, LiveRigStartConfig, LiveRigStatus, Meters, RigCommand, apply_rig_command,
    reset_meters_for_start, retire,
};
use super::macos_coreaudio_hal::{
    BufferFrameSizeGuard, PrivateAggregateGuard, configure_stream_usage, create_private_aggregate,
    device_channel_count, find_device_id_for_direction, find_duplex_device_id_by_name,
    get_nominal_sample_rate, get_u32_prop, resolve_meter_only_buffer_frames,
    resolve_split_output_buffer_frames, set_buffer_frame_size, verify_f32_virtual_format,
};
use crate::devices::{DEFAULT_BUFFER_FRAMES, is_cpal_input_audio_interface, select_device};
use crate::hal::query_hal_latency;

struct CallbackState {
    in_channel_offset: usize,
    in_channels: usize,
    out_channel_offset: usize,
    out_channels: usize,
    left: Vec<f32>,
    right: Vec<f32>,
    dry_scratch: Vec<f32>,
    chain: RigChain,
    rig_rx: Receiver<RigCommand>,
    garbage_tx: Sender<Garbage>,
    meters: Arc<Meters>,
}

/// Active full-duplex (or input-only `meter_only`) macOS CoreAudio HAL `IOProc` stream.
pub struct MacosCoreAudioStream {
    io_device_id: AudioDeviceID,
    proc_id: AudioDeviceIOProcID,
    watched_devices: Vec<AudioDeviceID>,
    listener_meters_ptr: *const Meters,
    // Field drop order matters: `Drop::drop` stops/destroys the IOProc first, then `_aggregate`
    // destroys any private aggregate device, and finally `_buffer_guard` restores physical device
    // buffer frame sizes back to their pre-rig values.
    _aggregate: Option<PrivateAggregateGuard>,
    _buffer_guard: BufferFrameSizeGuard,
    state_ptr: *mut CallbackState,
}

// SAFETY: `MacosCoreAudioStream` is exclusively created and dropped on the live-rig owner thread,
// and `Drop` stops the IOProc, destroys the IOProc, and removes all property listeners before
// freeing `state_ptr` or decrementing `listener_meters_ptr`.
unsafe impl Send for MacosCoreAudioStream {}

impl Drop for MacosCoreAudioStream {
    fn drop(&mut self) {
        // SAFETY: `io_device_id` and `proc_id` are valid handles created in
        // `try_open_macos_coreaudio_stream`. Stopping + destroying the IOProc and removing all
        // property listeners guarantees no callback can touch `state_ptr` or `listener_meters_ptr`
        // before they are reclaimed (and before `_aggregate` is destroyed on field drop).
        unsafe {
            if let Some(pid) = self.proc_id.take() {
                let _ = AudioDeviceStop(self.io_device_id, Some(pid));
                let _ = AudioDeviceDestroyIOProcID(self.io_device_id, Some(pid));
            }
            for &dev_id in &self.watched_devices {
                remove_device_listeners(dev_id, self.listener_meters_ptr.cast_mut().cast());
            }
            if !self.listener_meters_ptr.is_null() {
                drop(Arc::from_raw(self.listener_meters_ptr));
                self.listener_meters_ptr = null();
            }
            if !self.state_ptr.is_null() {
                drop(Box::from_raw(self.state_ptr));
                self.state_ptr = null_mut();
            }
        }
    }
}

const fn global_addr(selector: u32) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress {
        mSelector: selector,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMaster,
    }
}

unsafe extern "C" fn device_property_listener(
    object_id: AudioObjectID,
    num_addresses: u32,
    addresses: *const AudioObjectPropertyAddress,
    client_data: *mut c_void,
) -> OSStatus {
    if client_data.is_null() || addresses.is_null() {
        return 0;
    }
    // SAFETY: `client_data` points to an immutable `Arc<Meters>` allocation owned by
    // `MacosCoreAudioStream::listener_meters_ptr` (disjoint from `&mut CallbackState` on the RT
    // audio thread) and reclaimed only after `remove_device_listeners` in `Drop`.
    let meters = unsafe { &*client_data.cast::<Meters>() };
    // SAFETY: CoreAudio passes `num_addresses` valid property addresses.
    let addrs = unsafe { std::slice::from_raw_parts(addresses, num_addresses as usize) };
    for prop in addrs {
        if prop.mSelector == kAudioDevicePropertyDeviceIsAlive {
            let is_alive = get_u32_prop(
                object_id,
                kAudioDevicePropertyDeviceIsAlive,
                kAudioObjectPropertyScopeGlobal,
            );
            if is_alive == Some(0) {
                meters.stream_failed.store(true, Ordering::Release);
            }
        } else if prop.mSelector == kAudioDeviceProcessorOverload {
            meters.underruns.fetch_add(1, Ordering::Relaxed);
        }
    }
    0
}

unsafe fn add_device_listeners(dev_id: AudioDeviceID, client_data: *mut c_void) {
    let alive = global_addr(kAudioDevicePropertyDeviceIsAlive);
    let overload = global_addr(kAudioDeviceProcessorOverload);
    // SAFETY: `device_property_listener` is a valid C callback and `client_data` lives until
    // `remove_device_listeners` runs in `Drop`.
    unsafe {
        let _ = AudioObjectAddPropertyListener(
            dev_id,
            &raw const alive,
            Some(device_property_listener),
            client_data,
        );
        let _ = AudioObjectAddPropertyListener(
            dev_id,
            &raw const overload,
            Some(device_property_listener),
            client_data,
        );
    }
}

unsafe fn remove_device_listeners(dev_id: AudioDeviceID, client_data: *mut c_void) {
    let alive = global_addr(kAudioDevicePropertyDeviceIsAlive);
    let overload = global_addr(kAudioDeviceProcessorOverload);
    // SAFETY: Matches the exact `(dev_id, selector, listener, client_data)` registered above.
    unsafe {
        let _ = AudioObjectRemovePropertyListener(
            dev_id,
            &raw const alive,
            Some(device_property_listener),
            client_data,
        );
        let _ = AudioObjectRemovePropertyListener(
            dev_id,
            &raw const overload,
            Some(device_property_listener),
            client_data,
        );
    }
}

/// Zeroes every non-null output buffer in a CoreAudio `AudioBufferList`.
unsafe fn zero_output_buffers(abl: *mut AudioBufferList) {
    // SAFETY: Caller verified `abl` is non-null for the callback duration.
    let num_bufs = unsafe { (*abl).mNumberBuffers as usize };
    if num_bufs == 0 {
        return;
    }
    // SAFETY: `mBuffers` is a flexible array header with `num_bufs` entries.
    let bufs_ptr = unsafe { addr_of_mut!((*abl).mBuffers).cast::<AudioBuffer>() };
    for idx in 0..num_bufs {
        // SAFETY: `idx < num_bufs`.
        let buf = unsafe { *bufs_ptr.add(idx) };
        if !buf.mData.is_null() && buf.mDataByteSize > 0 {
            // SAFETY: `buf.mData` has `buf.mDataByteSize` writable bytes.
            unsafe {
                std::ptr::write_bytes(buf.mData.cast::<u8>(), 0, buf.mDataByteSize as usize);
            }
        }
    }
}

/// Computes the frame count of the first active buffer in an `AudioBufferList`.
unsafe fn buffer_list_frames(abl: *const AudioBufferList) -> usize {
    if abl.is_null() {
        return 0;
    }
    // SAFETY: Caller verified `abl` is valid for the callback duration.
    let num_bufs = unsafe { (*abl).mNumberBuffers as usize };
    // SAFETY: `mBuffers` has `num_bufs` contiguous `AudioBuffer` entries.
    let bufs_ptr = unsafe { addr_of!((*abl).mBuffers).cast::<AudioBuffer>() };
    for idx in 0..num_bufs {
        // SAFETY: `idx < num_bufs`.
        let buf = unsafe { *bufs_ptr.add(idx) };
        let ch = buf.mNumberChannels as usize;
        if !buf.mData.is_null() && ch > 0 && buf.mDataByteSize > 0 {
            return (buf.mDataByteSize as usize) / (size_of::<f32>() * ch);
        }
    }
    0
}

/// Reads `frames` samples starting at `frame_offset` from global channel `target_ch` in `buffers`.
fn read_channel_from_buffers(
    buffers: &[AudioBuffer],
    target_ch: usize,
    frame_offset: usize,
    dst: &mut [f32],
) -> f32 {
    let mut ch_cursor = 0usize;
    let mut peak = 0.0_f32;
    for buf in buffers {
        let ch = buf.mNumberChannels as usize;
        if ch == 0 {
            continue;
        }
        if target_ch >= ch_cursor && target_ch < ch_cursor + ch {
            let local_ch = target_ch - ch_cursor;
            let ptr = buf.mData.cast::<f32>();
            if ptr.is_null() || !ptr.is_aligned() {
                dst.fill(0.0);
                return 0.0;
            }
            let total_samples = (buf.mDataByteSize as usize) / size_of::<f32>();
            let total_frames = total_samples / ch;
            let avail = total_frames.saturating_sub(frame_offset).min(dst.len());
            // SAFETY: `ptr` is non-null, aligned for `f32`, and backed by `total_samples` floats.
            let src = unsafe { std::slice::from_raw_parts(ptr, total_samples) };
            for i in 0..avail {
                let sample = src[(frame_offset + i) * ch + local_ch];
                let clean = if sample.is_finite() { sample } else { 0.0 };
                peak = peak.max(clean.abs());
                dst[i] = clean;
            }
            if avail < dst.len() {
                dst[avail..].fill(0.0);
            }
            return peak;
        }
        ch_cursor += ch;
    }
    dst.fill(0.0);
    0.0
}

/// Writes `left`/`right` starting at `frame_offset` into global channels `left_ch` / `right_ch`.
fn write_stereo_to_buffers(
    buffers: &[AudioBuffer],
    left_ch: usize,
    right_ch: Option<usize>,
    frame_offset: usize,
    left: &[f32],
    right: &[f32],
) {
    let frames = left.len().min(right.len());
    let mut ch_cursor = 0usize;
    for buf in buffers {
        let ch = buf.mNumberChannels as usize;
        if ch == 0 {
            continue;
        }
        let end = ch_cursor + ch;
        let has_left = left_ch >= ch_cursor && left_ch < end;
        let has_right = right_ch.is_some_and(|r| r >= ch_cursor && r < end);
        if (has_left || has_right) && !buf.mData.is_null() {
            let ptr = buf.mData.cast::<f32>();
            if ptr.is_aligned() {
                let total_samples = (buf.mDataByteSize as usize) / size_of::<f32>();
                let total_frames = total_samples / ch;
                let avail = total_frames.saturating_sub(frame_offset).min(frames);
                // SAFETY: `ptr` is non-null, aligned, and uniquely owned by this output callback.
                let dst = unsafe { std::slice::from_raw_parts_mut(ptr, total_samples) };
                if let Some(r_ch) = right_ch {
                    if has_left {
                        let local = left_ch - ch_cursor;
                        for i in 0..avail {
                            dst[(frame_offset + i) * ch + local] = left[i];
                        }
                    }
                    if has_right {
                        let local = r_ch - ch_cursor;
                        for i in 0..avail {
                            dst[(frame_offset + i) * ch + local] = right[i];
                        }
                    }
                } else if has_left {
                    // Mono output: fold stereo to mono.
                    let local = left_ch - ch_cursor;
                    for i in 0..avail {
                        dst[(frame_offset + i) * ch + local] = f32::midpoint(left[i], right[i]);
                    }
                }
            }
        }
        ch_cursor = end;
    }
}

#[expect(
    clippy::too_many_lines,
    reason = "CoreAudio HAL IOProc keeps callback handling linear without extra indirection on the audio thread"
)]
unsafe extern "C" fn hal_io_proc(
    _in_device: AudioObjectID,
    _in_now: *const AudioTimeStamp,
    in_input_data: *const AudioBufferList,
    _in_input_time: *const AudioTimeStamp,
    out_output_data: *mut AudioBufferList,
    _in_output_time: *const AudioTimeStamp,
    in_client_data: *mut c_void,
) -> OSStatus {
    if in_client_data.is_null() {
        return 0;
    }

    if !out_output_data.is_null() {
        // SAFETY: `out_output_data` is non-null and owned by CoreAudio for the callback duration.
        unsafe { zero_output_buffers(out_output_data) };
    }

    // SAFETY: `in_client_data` points to `CallbackState` kept alive until `AudioDeviceDestroyIOProcID`.
    let state = unsafe { &mut *in_client_data.cast::<CallbackState>() };

    while let Ok(cmd) = state.rig_rx.try_recv() {
        apply_rig_command(&mut state.chain, &state.meters, &state.garbage_tx, cmd);
    }

    // SAFETY: `out_output_data` is checked for null inside `buffer_list_frames` (it may be null on
    // input-only `meter_only` callbacks) and otherwise remains valid for the callback duration.
    let out_frames = unsafe { buffer_list_frames(out_output_data) };
    // SAFETY: `in_input_data` is checked for null inside `buffer_list_frames`.
    let in_frames = unsafe { buffer_list_frames(in_input_data) };
    let total_frames = if out_frames > 0 && in_frames > 0 {
        out_frames.min(in_frames)
    } else {
        out_frames.max(in_frames)
    };
    if total_frames == 0 {
        return 0;
    }

    state
        .meters
        .buffer_frames
        .store(total_frames as u32, Ordering::Relaxed);
    state
        .meters
        .observed_in_frames
        .store(total_frames as u32, Ordering::Relaxed);
    state.meters.cushion_frames.store(0, Ordering::Relaxed);

    let in_buffers: &[AudioBuffer] = if in_input_data.is_null() {
        &[]
    } else {
        // SAFETY: `in_input_data` is non-null with `mNumberBuffers` contiguous `AudioBuffer`s.
        unsafe {
            let n = (*in_input_data).mNumberBuffers as usize;
            std::slice::from_raw_parts(addr_of!((*in_input_data).mBuffers).cast::<AudioBuffer>(), n)
        }
    };
    let out_buffers: &[AudioBuffer] = if out_output_data.is_null() {
        &[]
    } else {
        // SAFETY: `out_output_data` is non-null with `mNumberBuffers` contiguous `AudioBuffer`s.
        unsafe {
            let n = (*out_output_data).mNumberBuffers as usize;
            std::slice::from_raw_parts(
                addr_of!((*out_output_data).mBuffers).cast::<AudioBuffer>(),
                n,
            )
        }
    };

    let selected_in = (state.meters.input_channel.load(Ordering::Relaxed) as usize)
        .min(state.in_channels.saturating_sub(1));
    let global_in_ch = state.in_channel_offset + selected_in;

    let out_ch = state.out_channels.max(1);
    let requested_pair =
        (state.meters.output_pair.load(Ordering::Relaxed) as usize).saturating_mul(2);
    let local_left = if requested_pair.saturating_add(1) < out_ch {
        requested_pair
    } else {
        0
    };
    let global_out_left = state.out_channel_offset + local_left;
    let global_out_right = (out_ch > 1).then_some(global_out_left + 1);

    let meter_only = state.meters.meter_only.load(Ordering::Relaxed);
    let mut peak = 0.0_f32;
    let mut offset = 0usize;
    while offset < total_frames {
        let n = (total_frames - offset).min(MAX_BLOCK);
        let chunk_peak =
            read_channel_from_buffers(in_buffers, global_in_ch, offset, &mut state.left[..n]);
        peak = peak.max(chunk_peak);

        if !meter_only {
            state.meters.push_pitch_samples(&state.left[..n]);
            let recording = state.meters.recorder.is_active();
            if recording {
                state.dry_scratch[..n].copy_from_slice(&state.left[..n]);
            }
            let sr = state.chain.sample_rate();
            let (mute_start, mute_end) = state
                .meters
                .apply_tuner_mute_input(&mut state.left[..n], sr);
            let t0 = Instant::now();
            state
                .chain
                .process_stereo(&mut state.left[..n], &mut state.right[..n]);
            Meters::apply_tuner_mute_output(
                mute_start,
                mute_end,
                &mut state.left[..n],
                &mut state.right[..n],
            );
            if recording {
                state.meters.recorder.push_block(
                    &state.dry_scratch[..n],
                    &state.left[..n],
                    &state.right[..n],
                );
            }
            state.meters.record_dsp_load(t0.elapsed(), n, sr);
            state
                .meters
                .record_block_loads(state.chain.block_secs(), n, sr);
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
            write_stereo_to_buffers(
                out_buffers,
                global_out_left,
                global_out_right,
                offset,
                &state.left[..n],
                &state.right[..n],
            );
        }
        offset += n;
    }

    let prev_peak = f32::from_bits(state.meters.input_peak_bits.load(Ordering::Relaxed));
    if peak > prev_peak {
        state
            .meters
            .input_peak_bits
            .store(peak.to_bits(), Ordering::Relaxed);
    }

    0
}

#[expect(
    clippy::too_many_arguments,
    reason = "Assembles LiveRigStatus snapshot from resolved CoreAudio device IDs and HAL telemetry"
)]
fn build_coreaudio_status(
    input: &cpal::Device,
    output: &cpal::Device,
    in_name: &str,
    out_name: &str,
    sample_rate: u32,
    actual_frames: u32,
    in_channels: u16,
    out_channels: u16,
) -> LiveRigStatus {
    let hal = query_hal_latency(
        in_name,
        out_name,
        sample_rate,
        actual_frames,
        in_channels,
        out_channels,
    );
    let output_stream_latency_ms = ((f64::from(hal.output_stream_latency_frames)
        / f64::from(sample_rate.max(1)))
        * 1000.0
        * 100.0)
        .round()
        / 100.0;
    let in_selection =
        crate::device_catalog::device_selection_id(input).unwrap_or_else(|| in_name.to_string());
    let out_selection =
        crate::device_catalog::device_selection_id(output).unwrap_or_else(|| out_name.to_string());

    LiveRigStatus {
        running: true,
        driver_id: "coreaudio-hal".into(),
        input_is_interface: is_cpal_input_audio_interface(input, in_name),
        input_device: Some(in_selection),
        output_device: Some(out_selection),
        sample_rate,
        buffer_frames: actual_frames,
        input_channels: in_channels,
        output_channels: out_channels,
        hardware_latency_ms: hal.round_trip_hardware_ms,
        input_hardware_latency_ms: hal.input_total_ms,
        output_hardware_latency_ms: hal.output_total_ms,
        output_stream_latency_ms,
        ..LiveRigStatus::default()
    }
}

struct ResolvedHalPair {
    input: cpal::Device,
    output: cpal::Device,
    in_name: String,
    out_name: String,
    in_dev_id: AudioDeviceID,
    out_dev_id: AudioDeviceID,
    in_channels: u16,
    out_channels: u16,
}

fn resolve_hal_pair(cfg: &LiveRigStartConfig) -> Result<ResolvedHalPair, String> {
    let host = cpal::default_host();
    let input = select_device(
        host.input_devices().map_err(|e| e.to_string())?,
        cfg.input_device.as_deref(),
        host.default_input_device(),
    )
    .ok_or_else(|| "No CoreAudio input found.".to_string())?;
    let output = select_device(
        host.output_devices().map_err(|e| e.to_string())?,
        cfg.output_device.as_deref(),
        host.default_output_device(),
    )
    .ok_or_else(|| "No CoreAudio output found.".to_string())?;

    let in_name = input
        .description()
        .map_or_else(|_| "Input".into(), |d| d.name().to_string());
    let out_name = output
        .description()
        .map_or_else(|_| "Output".into(), |d| d.name().to_string());
    let (in_dev_id, out_dev_id) = if in_name == out_name {
        if let Some(duplex_id) = find_duplex_device_id_by_name(&in_name) {
            (duplex_id, duplex_id)
        } else {
            let in_id = find_device_id_for_direction(&in_name, true)
                .ok_or_else(|| format!("CoreAudio HAL input device '{in_name}' not found"))?;
            let out_id = find_device_id_for_direction(&out_name, false)
                .ok_or_else(|| format!("CoreAudio HAL output device '{out_name}' not found"))?;
            (in_id, out_id)
        }
    } else {
        let in_id = find_device_id_for_direction(&in_name, true)
            .ok_or_else(|| format!("CoreAudio HAL input device '{in_name}' not found"))?;
        let out_id = find_device_id_for_direction(&out_name, false)
            .ok_or_else(|| format!("CoreAudio HAL output device '{out_name}' not found"))?;
        (in_id, out_id)
    };
    let in_channels = device_channel_count(in_dev_id, true);
    let out_channels = device_channel_count(out_dev_id, false);
    if in_channels == 0 || out_channels == 0 {
        return Err("Selected CoreAudio devices expose zero input or output channels.".into());
    }
    Ok(ResolvedHalPair {
        input,
        output,
        in_name,
        out_name,
        in_dev_id,
        out_dev_id,
        in_channels,
        out_channels,
    })
}

struct ResolvedHalInput {
    input: cpal::Device,
    in_name: String,
    in_dev_id: AudioDeviceID,
    in_channels: u16,
}

fn resolve_hal_input_only(cfg: &LiveRigStartConfig) -> Result<ResolvedHalInput, String> {
    let host = cpal::default_host();
    let input = select_device(
        host.input_devices().map_err(|e| e.to_string())?,
        cfg.input_device.as_deref(),
        host.default_input_device(),
    )
    .ok_or_else(|| "No CoreAudio input found.".to_string())?;
    let in_name = input
        .description()
        .map_or_else(|_| "Input".into(), |d| d.name().to_string());
    let in_dev_id = find_device_id_for_direction(&in_name, true)
        .ok_or_else(|| format!("CoreAudio HAL input device '{in_name}' not found"))?;
    let in_channels = device_channel_count(in_dev_id, true);
    if in_channels == 0 {
        return Err("Selected CoreAudio input device exposes zero input channels.".into());
    }
    Ok(ResolvedHalInput {
        input,
        in_name,
        in_dev_id,
        in_channels,
    })
}

struct HalIoProcSetup {
    io_device_id: AudioDeviceID,
    in_channels: usize,
    out_channel_offset: usize,
    out_channels: usize,
    sample_rate: u32,
    watched_devices: Vec<AudioDeviceID>,
    aggregate: Option<PrivateAggregateGuard>,
    buffer_guard: BufferFrameSizeGuard,
}

fn start_hal_ioproc(
    setup: HalIoProcSetup,
    meters: &Arc<Meters>,
    garbage_tx: Sender<Garbage>,
) -> Result<(MacosCoreAudioStream, Sender<RigCommand>), String> {
    let (rig_tx, rig_rx) = bounded::<RigCommand>(32);
    let state_ptr = Box::into_raw(Box::new(CallbackState {
        in_channel_offset: 0,
        in_channels: setup.in_channels,
        out_channel_offset: setup.out_channel_offset,
        out_channels: setup.out_channels,
        left: vec![0.0; MAX_BLOCK],
        right: vec![0.0; MAX_BLOCK],
        dry_scratch: vec![0.0; MAX_BLOCK],
        chain: RigChain::new(setup.sample_rate as f32),
        rig_rx,
        garbage_tx,
        meters: Arc::clone(meters),
    }));

    let mut proc_id: AudioDeviceIOProcID = None;
    // SAFETY: `setup.io_device_id` is a valid CoreAudio device, `hal_io_proc` is a valid C
    // callback, and `state_ptr` remains valid until `Drop` destroys the IOProc.
    let status = unsafe {
        AudioDeviceCreateIOProcID(
            setup.io_device_id,
            Some(hal_io_proc),
            state_ptr.cast(),
            &raw mut proc_id,
        )
    };
    if status != 0 || proc_id.is_none() {
        // SAFETY: `proc_id` was not created, so no callback holds `state_ptr`.
        unsafe { drop(Box::from_raw(state_ptr)) };
        return Err(format!(
            "CoreAudio AudioDeviceCreateIOProcID failed (OSStatus {status})"
        ));
    }

    if let Some(ref agg) = setup.aggregate {
        configure_stream_usage(setup.io_device_id, proc_id, true, 0, agg.in_stream_count);
        configure_stream_usage(
            setup.io_device_id,
            proc_id,
            false,
            agg.out_stream_start,
            agg.out_stream_count,
        );
    }

    let listener_meters_ptr = Arc::into_raw(Arc::clone(meters));
    // SAFETY: `listener_meters_ptr` points to an `Arc<Meters>` kept alive until `Drop` removes
    // all property listeners and reclaims it via `Arc::from_raw`.
    unsafe {
        for &dev_id in &setup.watched_devices {
            add_device_listeners(dev_id, listener_meters_ptr.cast_mut().cast());
        }
    }

    let stream = MacosCoreAudioStream {
        io_device_id: setup.io_device_id,
        proc_id,
        watched_devices: setup.watched_devices,
        listener_meters_ptr,
        _aggregate: setup.aggregate,
        _buffer_guard: setup.buffer_guard,
        state_ptr,
    };

    // SAFETY: `stream` owns `io_device_id` and `proc_id`; any failure drops `stream` cleanly.
    let start_status = unsafe { AudioDeviceStart(stream.io_device_id, stream.proc_id) };
    if start_status != 0 {
        return Err(format!(
            "CoreAudio AudioDeviceStart failed (OSStatus {start_status})"
        ));
    }

    Ok((stream, rig_tx))
}

const fn requested_buffer_frames(cfg: &LiveRigStartConfig) -> u32 {
    if cfg.buffer_frames == 0 {
        DEFAULT_BUFFER_FRAMES
    } else {
        cfg.buffer_frames
    }
}

fn try_open_macos_meter_only_stream(
    cfg: &LiveRigStartConfig,
    meters: &Arc<Meters>,
    garbage_tx: Sender<Garbage>,
) -> Result<(MacosCoreAudioStream, LiveRigStatus, Sender<RigCommand>), String> {
    let resolved = resolve_hal_input_only(cfg)?;
    if !verify_f32_virtual_format(resolved.in_dev_id, true) {
        return Err("CoreAudio HAL input device does not expose f32 virtual PCM format.".into());
    }

    let req_frames = requested_buffer_frames(cfg);
    let mut buffer_guard = BufferFrameSizeGuard::new();
    let actual_frames = buffer_guard.apply(
        resolved.in_dev_id,
        resolve_meter_only_buffer_frames(req_frames),
    )?;
    let sample_rate = get_nominal_sample_rate(resolved.in_dev_id).unwrap_or(48_000);

    reset_meters_for_start(meters, actual_frames, 0, cfg);

    let (stream, rig_tx) = start_hal_ioproc(
        HalIoProcSetup {
            io_device_id: resolved.in_dev_id,
            in_channels: usize::from(resolved.in_channels),
            out_channel_offset: 0,
            out_channels: 0,
            sample_rate,
            watched_devices: vec![resolved.in_dev_id],
            aggregate: None,
            buffer_guard,
        },
        meters,
        garbage_tx,
    )?;

    let in_selection = crate::device_catalog::device_selection_id(&resolved.input)
        .unwrap_or_else(|| resolved.in_name.clone());
    let live_status = LiveRigStatus {
        running: true,
        driver_id: "coreaudio-hal".into(),
        input_is_interface: is_cpal_input_audio_interface(&resolved.input, &resolved.in_name),
        input_device: Some(in_selection),
        output_device: None,
        sample_rate,
        buffer_frames: actual_frames,
        input_channels: resolved.in_channels,
        output_channels: 0,
        ..LiveRigStatus::default()
    };

    Ok((stream, live_status, rig_tx))
}

/// Opens a native full-duplex CoreAudio HAL stream on macOS (`0.0 ms` FIFO cushion),
/// or a lightweight input-only HAL stream when `cfg.meter_only` is set so output devices
/// shared with `WKWebView` are never touched.
pub(super) fn try_open_macos_coreaudio_stream(
    cfg: &LiveRigStartConfig,
    meters: &Arc<Meters>,
    garbage_tx: Sender<Garbage>,
) -> Result<(MacosCoreAudioStream, LiveRigStatus, Sender<RigCommand>), String> {
    if cfg.meter_only {
        return try_open_macos_meter_only_stream(cfg, meters, garbage_tx);
    }

    let pair = resolve_hal_pair(cfg)?;
    // Declare `buffer_guard` BEFORE creating `aggregate` so on any early error return Rust's
    // reverse-order local drop destroys `aggregate` first and restores physical device buffer sizes
    // second (matching `MacosCoreAudioStream` field drop order).
    let mut buffer_guard = BufferFrameSizeGuard::new();
    buffer_guard.capture(pair.in_dev_id);
    if pair.out_dev_id != pair.in_dev_id {
        buffer_guard.capture(pair.out_dev_id);
    }

    let (aggregate, io_device_id, out_channel_offset) = if pair.in_dev_id == pair.out_dev_id {
        (None, pair.in_dev_id, 0usize)
    } else {
        let agg = create_private_aggregate(pair.in_dev_id, pair.out_dev_id)?;
        let id = agg.device_id;
        let out_off = agg.out_channel_offset;
        (Some(agg), id, out_off)
    };

    if !verify_f32_virtual_format(io_device_id, true)
        || !verify_f32_virtual_format(io_device_id, false)
    {
        return Err("CoreAudio HAL device does not expose f32 virtual PCM format.".into());
    }

    let req_frames = requested_buffer_frames(cfg);
    let actual_frames = if pair.in_dev_id == pair.out_dev_id {
        buffer_guard.apply(io_device_id, req_frames)?
    } else {
        // Lower input to `req_frames` and configure the private aggregate first, then enforce the
        // >= 128-frame floor on the separate physical output device AFTER configuring `io_device_id`
        // so CoreAudio aggregate propagation can never re-clamp MacBook Speakers/Headphones below
        // Web Audio's 128-frame render quantum. Both physical devices are restored on drop.
        let _ = set_buffer_frame_size(pair.in_dev_id, req_frames);
        let actual = set_buffer_frame_size(io_device_id, req_frames)?;
        let _ = set_buffer_frame_size(
            pair.out_dev_id,
            resolve_split_output_buffer_frames(req_frames),
        );
        actual
    };
    let sample_rate = get_nominal_sample_rate(io_device_id)
        .or_else(|| get_nominal_sample_rate(pair.in_dev_id))
        .unwrap_or(48_000);

    reset_meters_for_start(meters, actual_frames, 0, cfg);

    let mut watched_devices = vec![pair.in_dev_id];
    if pair.out_dev_id != pair.in_dev_id {
        watched_devices.push(pair.out_dev_id);
    }
    // Watch the private aggregate device itself too so `kAudioDeviceProcessorOverload` delivered
    // on the IOProc's device is captured on split-device sessions.
    if aggregate.is_some() && !watched_devices.contains(&io_device_id) {
        watched_devices.push(io_device_id);
    }

    let (stream, rig_tx) = start_hal_ioproc(
        HalIoProcSetup {
            io_device_id,
            in_channels: usize::from(pair.in_channels),
            out_channel_offset,
            out_channels: usize::from(pair.out_channels),
            sample_rate,
            watched_devices,
            aggregate,
            buffer_guard,
        },
        meters,
        garbage_tx,
    )?;

    let live_status = build_coreaudio_status(
        &pair.input,
        &pair.output,
        &pair.in_name,
        &pair.out_name,
        sample_rate,
        actual_frames,
        pair.in_channels,
        pair.out_channels,
    );

    Ok((stream, live_status, rig_tx))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_buf(data: &mut [f32], channels: u32) -> AudioBuffer {
        AudioBuffer {
            mNumberChannels: channels,
            mDataByteSize: size_of_val(data) as u32,
            mData: data.as_mut_ptr().cast(),
        }
    }

    #[test]
    fn reads_and_writes_interleaved_and_aggregate_offset_buffers() {
        // Simulate an aggregate device:
        // Buffer 0 (subdevice A, 2ch interleaved): channels 0..2
        // Buffer 1 (subdevice B, 2ch interleaved): channels 2..4
        let mut in_a = vec![0.1, 0.5, 0.2, 0.6, 0.3, 0.7];
        let mut in_b = vec![0.0; 6];
        let in_bufs = [make_buf(&mut in_a, 2), make_buf(&mut in_b, 2)];

        let mut dst = [0.0f32; 3];
        let peak = read_channel_from_buffers(&in_bufs, 1, 0, &mut dst);
        assert!((peak - 0.7).abs() < 1e-6);
        assert_eq!(dst, [0.5, 0.6, 0.7]);

        let mut out_a = vec![0.0f32; 6];
        let mut out_b = vec![0.0f32; 6];
        let out_bufs = [make_buf(&mut out_a, 2), make_buf(&mut out_b, 2)];
        write_stereo_to_buffers(
            &out_bufs,
            2,
            Some(3),
            0,
            &[1.0, 2.0, 3.0],
            &[-1.0, -2.0, -3.0],
        );
        assert_eq!(out_a, [0.0; 6], "unused subdevice A stays silent");
        assert_eq!(out_b, [1.0, -1.0, 2.0, -2.0, 3.0, -3.0]);
    }

    #[test]
    fn reads_and_writes_non_interleaved_buffers_with_frame_offset() {
        let mut ch0 = vec![0.0, 0.0, 0.25, 0.5];
        let mut ch1 = vec![0.0, 0.0, 0.75, 1.0];
        let in_bufs = [make_buf(&mut ch0, 1), make_buf(&mut ch1, 1)];
        let mut dst = [0.0f32; 2];
        let peak = read_channel_from_buffers(&in_bufs, 1, 2, &mut dst);
        assert!((peak - 1.0).abs() < 1e-6);
        assert_eq!(dst, [0.75, 1.0]);

        let mut out0 = vec![0.0f32; 4];
        let mut out1 = vec![0.0f32; 4];
        let out_bufs = [make_buf(&mut out0, 1), make_buf(&mut out1, 1)];
        write_stereo_to_buffers(&out_bufs, 0, Some(1), 2, &[0.4, 0.8], &[-0.4, -0.8]);
        assert_eq!(out0, [0.0, 0.0, 0.4, 0.8]);
        assert_eq!(out1, [0.0, 0.0, -0.4, -0.8]);
    }

    #[test]
    #[ignore = "Manual hardware verification test for local CoreAudio interfaces"]
    fn live_macos_coreaudio_hal_smoke_test() {
        let engine = crate::rig::engine::LiveRigEngine::new();
        for (label, out_dev) in [
            ("same-device (iRig USB)", Some("iRig USB".to_string())),
            (
                "split-device (MacBook Pro Speakers)",
                Some("MacBook Pro Speakers".to_string()),
            ),
        ] {
            let st = engine.start(LiveRigStartConfig {
                input_device: Some("iRig USB".to_string()),
                output_device: out_dev,
                buffer_frames: 32,
                input_channel: 0,
                output_pair: 0,
                driver: None,
                meter_only: true,
            });
            assert!(st.is_ok(), "{label} failed to start: {st:?}");
            std::thread::sleep(std::time::Duration::from_millis(350));
            let s = engine.status();
            eprintln!(
                "[{label}] driver={} sr={} buf={} total={:.1}ms hw={:.2}ms (in={:.2}ms out={:.2}ms streamDsp={:.2}ms) fifo={:.2}ms underruns={}",
                s.driver_id,
                s.sample_rate,
                s.buffer_frames,
                s.latency_ms,
                s.hardware_latency_ms,
                s.input_hardware_latency_ms,
                s.output_hardware_latency_ms,
                s.output_stream_latency_ms,
                s.cushion_ms,
                s.underruns,
            );
            assert_eq!(s.driver_id, "coreaudio-hal", "{label} must use native HAL");
            assert!(
                (s.cushion_ms - 0.0).abs() < 1e-6,
                "{label} must have 0.0 ms FIFO"
            );
            assert_eq!(s.underruns, 0, "{label} had underruns at 32 frames");
            engine.stop();
        }
    }
}
