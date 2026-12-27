//! Safe CoreAudio HAL & CoreFoundation helpers for macOS full-duplex live rig I/O.
//!
//! Encapsulates device lookup, `f32` virtual-format verification, buffer frame-size configuration,
//! `IOProcStreamUsage` filtering, and RAII private CoreAudio Aggregate Device lifecycle.

use std::ffi::{CStr, CString, c_void};
use std::mem::{MaybeUninit, size_of};
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicU64, Ordering};

use coreaudio_sys::{
    AudioBuffer, AudioBufferList, AudioDeviceID, AudioDeviceIOProcID,
    AudioHardwareCreateAggregateDevice, AudioHardwareDestroyAggregateDevice,
    AudioHardwareIOProcStreamUsage, AudioObjectGetPropertyData, AudioObjectGetPropertyDataSize,
    AudioObjectID, AudioObjectPropertyAddress, AudioObjectPropertyScope,
    AudioObjectSetPropertyData, AudioStreamBasicDescription, AudioValueRange, CFArrayAppendValue,
    CFArrayCreateMutable, CFDictionaryCreateMutable, CFDictionarySetValue, CFNumberCreate,
    CFRelease, CFStringCreateWithCString, CFStringGetCString, CFStringRef, CFTypeRef,
    kAudioDevicePropertyBufferFrameSize, kAudioDevicePropertyBufferFrameSizeRange,
    kAudioDevicePropertyDeviceNameCFString, kAudioDevicePropertyDeviceUID,
    kAudioDevicePropertyIOProcStreamUsage, kAudioDevicePropertyNominalSampleRate,
    kAudioDevicePropertyStreamConfiguration, kAudioDevicePropertyStreams, kAudioFormatFlagIsFloat,
    kAudioFormatLinearPCM, kAudioHardwarePropertyDevices, kAudioObjectPropertyElementMaster,
    kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyScopeInput,
    kAudioObjectPropertyScopeOutput, kAudioObjectSystemObject, kAudioStreamPropertyVirtualFormat,
    kCFNumberSInt32Type, kCFStringEncodingUTF8, kCFTypeArrayCallBacks,
    kCFTypeDictionaryKeyCallBacks, kCFTypeDictionaryValueCallBacks,
};

static AGGREGATE_SEQ: AtomicU64 = AtomicU64::new(1);

/// RAII wrapper around an owned CoreFoundation object (`CFRelease` on drop).
struct CfRef(CFTypeRef);

impl CfRef {
    fn from_raw(ptr: CFTypeRef) -> Result<Self, String> {
        if ptr.is_null() {
            Err("CoreFoundation allocation returned null".into())
        } else {
            Ok(Self(ptr))
        }
    }

    fn string(s: &str) -> Result<Self, String> {
        let cstr = CString::new(s).map_err(|e| format!("Invalid CFString value: {e}"))?;
        // SAFETY: `cstr` is a valid NUL-terminated UTF-8 string.
        let ptr =
            unsafe { CFStringCreateWithCString(null(), cstr.as_ptr(), kCFStringEncodingUTF8) };
        Self::from_raw(ptr.cast())
    }

    fn i32_num(val: i32) -> Result<Self, String> {
        // SAFETY: `val` is a valid stack `i32` matching `kCFNumberSInt32Type`.
        let ptr = unsafe {
            CFNumberCreate(
                null(),
                i64::from(kCFNumberSInt32Type),
                (&raw const val).cast(),
            )
        };
        Self::from_raw(ptr.cast())
    }

    const fn as_ptr(&self) -> CFTypeRef {
        self.0
    }
}

impl Drop for CfRef {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: `CfRef` owns a +1 retained CoreFoundation reference.
            unsafe { CFRelease(self.0) };
        }
    }
}

/// RAII handle to a private CoreAudio Aggregate Device (destroyed automatically on drop).
pub struct PrivateAggregateGuard {
    pub device_id: AudioDeviceID,
    pub in_stream_count: usize,
    pub out_stream_start: usize,
    pub out_stream_count: usize,
    pub out_channel_offset: usize,
}

impl Drop for PrivateAggregateGuard {
    fn drop(&mut self) {
        if self.device_id != 0 {
            // SAFETY: `self.device_id` was created by `AudioHardwareCreateAggregateDevice` and
            // is owned exclusively by this guard.
            unsafe {
                let _ = AudioHardwareDestroyAggregateDevice(self.device_id);
            }
            self.device_id = 0;
        }
    }
}

const fn addr(selector: u32, scope: AudioObjectPropertyScope) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress {
        mSelector: selector,
        mScope: scope,
        mElement: kAudioObjectPropertyElementMaster,
    }
}

pub fn get_cf_string_prop(
    object_id: AudioObjectID,
    selector: u32,
    scope: AudioObjectPropertyScope,
) -> Option<String> {
    let prop = addr(selector, scope);
    let mut cf_str: CFStringRef = null();
    let mut size = size_of::<CFStringRef>() as u32;
    // SAFETY: `prop`, `size`, and `cf_str` are valid stack-allocated CoreAudio descriptors/outputs.
    let status = unsafe {
        AudioObjectGetPropertyData(
            object_id,
            &raw const prop,
            0,
            null(),
            &raw mut size,
            (&raw mut cf_str).cast(),
        )
    };
    if status != 0 || cf_str.is_null() {
        return None;
    }
    let _owned = CfRef(cf_str.cast());
    let mut buf = [0i8; 256];
    // SAFETY: `cf_str` is non-null and `buf` is a 256-byte writable buffer.
    let ok = unsafe { CFStringGetCString(cf_str, buf.as_mut_ptr(), 256, kCFStringEncodingUTF8) };
    if ok == 0 {
        return None;
    }
    // SAFETY: `CFStringGetCString` succeeded and NUL-terminated `buf`.
    unsafe { CStr::from_ptr(buf.as_ptr()) }
        .to_str()
        .ok()
        .map(ToString::to_string)
}

pub fn get_u32_prop(
    object_id: AudioObjectID,
    selector: u32,
    scope: AudioObjectPropertyScope,
) -> Option<u32> {
    let prop = addr(selector, scope);
    let mut val: u32 = 0;
    let mut size = size_of::<u32>() as u32;
    // SAFETY: `prop`, `size`, and `val` are valid stack-allocated descriptors/outputs.
    let status = unsafe {
        AudioObjectGetPropertyData(
            object_id,
            &raw const prop,
            0,
            null(),
            &raw mut size,
            (&raw mut val).cast(),
        )
    };
    (status == 0).then_some(val)
}

pub fn get_nominal_sample_rate(device_id: AudioDeviceID) -> Option<u32> {
    let prop = addr(
        kAudioDevicePropertyNominalSampleRate,
        kAudioObjectPropertyScopeGlobal,
    );
    let mut rate = 0.0_f64;
    let mut size = size_of::<f64>() as u32;
    // SAFETY: `prop`, `size`, and `rate` are valid stack-allocated descriptors/outputs.
    let status = unsafe {
        AudioObjectGetPropertyData(
            device_id,
            &raw const prop,
            0,
            null(),
            &raw mut size,
            (&raw mut rate).cast(),
        )
    };
    (status == 0 && rate.is_finite() && rate > 0.0).then_some(rate.round() as u32)
}

pub fn get_device_uid(device_id: AudioDeviceID) -> Option<String> {
    get_cf_string_prop(
        device_id,
        kAudioDevicePropertyDeviceUID,
        kAudioObjectPropertyScopeGlobal,
    )
}

pub fn get_device_name(device_id: AudioDeviceID) -> Option<String> {
    get_cf_string_prop(
        device_id,
        kAudioDevicePropertyDeviceNameCFString,
        kAudioObjectPropertyScopeGlobal,
    )
}

pub fn list_device_ids() -> Vec<AudioDeviceID> {
    let prop = addr(
        kAudioHardwarePropertyDevices,
        kAudioObjectPropertyScopeGlobal,
    );
    let mut size: u32 = 0;
    // SAFETY: `prop` and `size` are valid stack-allocated CoreAudio descriptors/outputs.
    let status = unsafe {
        AudioObjectGetPropertyDataSize(
            kAudioObjectSystemObject,
            &raw const prop,
            0,
            null(),
            &raw mut size,
        )
    };
    if status != 0 || size == 0 {
        return Vec::new();
    }
    let count = (size as usize) / size_of::<AudioDeviceID>();
    let mut devices = vec![0u32; count];
    // SAFETY: `devices` has capacity for `size` bytes as queried above.
    let status = unsafe {
        AudioObjectGetPropertyData(
            kAudioObjectSystemObject,
            &raw const prop,
            0,
            null(),
            &raw mut size,
            devices.as_mut_ptr().cast(),
        )
    };
    if status != 0 {
        return Vec::new();
    }
    let actual_count = ((size as usize) / size_of::<AudioDeviceID>()).min(devices.len());
    devices.truncate(actual_count);
    devices
}

/// Resolves a CoreAudio `AudioDeviceID` matching `target_name` with at least one channel in the
/// requested direction (`is_input`). Handles split same-name endpoints such as `AirPods` cleanly.
pub fn find_device_id_for_direction(target_name: &str, is_input: bool) -> Option<AudioDeviceID> {
    list_device_ids().into_iter().find(|&id| {
        get_device_name(id).as_deref() == Some(target_name)
            && device_channel_count(id, is_input) > 0
    })
}

/// Finds a single duplex CoreAudio `AudioDeviceID` matching `target_name` that exposes both input
/// and output channels (preferred over creating an aggregate when `in_name == out_name`).
pub fn find_duplex_device_id_by_name(target_name: &str) -> Option<AudioDeviceID> {
    list_device_ids().into_iter().find(|&id| {
        get_device_name(id).as_deref() == Some(target_name)
            && device_channel_count(id, true) > 0
            && device_channel_count(id, false) > 0
    })
}

/// Resolves the physical input and output CoreAudio `AudioDeviceID`s for `(in_name, out_name)`,
/// preferring a single duplex `AudioDeviceID` when both names match and expose duplex channels.
#[must_use]
pub fn resolve_device_pair_ids(
    in_name: &str,
    out_name: &str,
) -> (Option<AudioDeviceID>, Option<AudioDeviceID>) {
    if in_name == out_name
        && let Some(duplex_id) = find_duplex_device_id_by_name(in_name)
    {
        return (Some(duplex_id), Some(duplex_id));
    }
    (
        find_device_id_for_direction(in_name, true),
        find_device_id_for_direction(out_name, false),
    )
}

/// Returns `true` when `in_name` and `out_name` resolve to distinct physical CoreAudio devices.
#[must_use]
pub fn are_distinct_physical_devices(in_name: &str, out_name: &str) -> bool {
    match resolve_device_pair_ids(in_name, out_name) {
        (Some(in_id), Some(out_id)) => in_id != out_id,
        _ => in_name != out_name,
    }
}

/// Snapshots the pre-stream `kAudioDevicePropertyBufferFrameSize` of the resolved input and output
/// CoreAudio devices so `cpal` or HAL fixed-buffer mutations restore automatically on drop.
#[must_use]
pub fn capture_device_pair_buffer_guard(in_name: &str, out_name: &str) -> BufferFrameSizeGuard {
    let mut guard = BufferFrameSizeGuard::new();
    let (in_id, out_id) = resolve_device_pair_ids(in_name, out_name);
    if let Some(id) = in_id {
        guard.capture(id);
    }
    if let Some(id) = out_id {
        guard.capture(id);
    }
    guard
}

pub fn get_device_streams(device_id: AudioDeviceID, is_input: bool) -> Vec<AudioObjectID> {
    let scope = if is_input {
        kAudioObjectPropertyScopeInput
    } else {
        kAudioObjectPropertyScopeOutput
    };
    let prop = addr(kAudioDevicePropertyStreams, scope);
    let mut size: u32 = 0;
    // SAFETY: `prop` and `size` are valid stack-allocated descriptors/outputs.
    let status = unsafe {
        AudioObjectGetPropertyDataSize(device_id, &raw const prop, 0, null(), &raw mut size)
    };
    if status != 0 || size < size_of::<AudioObjectID>() as u32 {
        return Vec::new();
    }
    let count = (size as usize) / size_of::<AudioObjectID>();
    let mut streams = vec![0u32; count];
    // SAFETY: `streams` has capacity for `size` bytes as queried above.
    let status = unsafe {
        AudioObjectGetPropertyData(
            device_id,
            &raw const prop,
            0,
            null(),
            &raw mut size,
            streams.as_mut_ptr().cast(),
        )
    };
    if status != 0 {
        return Vec::new();
    }
    let actual_count = ((size as usize) / size_of::<AudioObjectID>()).min(streams.len());
    streams.truncate(actual_count);
    streams
}

/// Counts total hardware channels for a device in the requested direction (`is_input`).
pub fn device_channel_count(device_id: AudioDeviceID, is_input: bool) -> u16 {
    let scope = if is_input {
        kAudioObjectPropertyScopeInput
    } else {
        kAudioObjectPropertyScopeOutput
    };
    let prop = addr(kAudioDevicePropertyStreamConfiguration, scope);
    let mut size: u32 = 0;
    // SAFETY: `prop` and `size` are valid stack-allocated descriptors/outputs.
    let status = unsafe {
        AudioObjectGetPropertyDataSize(device_id, &raw const prop, 0, null(), &raw mut size)
    };
    if status != 0 || size < size_of::<u32>() as u32 {
        return 0;
    }
    let words = (size as usize).div_ceil(size_of::<u64>());
    let mut backing = vec![0u64; words];
    // SAFETY: `backing` is 8-byte aligned and at least `size` bytes long.
    let status = unsafe {
        AudioObjectGetPropertyData(
            device_id,
            &raw const prop,
            0,
            null(),
            &raw mut size,
            backing.as_mut_ptr().cast(),
        )
    };
    if status != 0 {
        return 0;
    }
    let byte_len = (size as usize).min(backing.len() * size_of::<u64>());
    if byte_len < size_of::<u32>() {
        return 0;
    }
    let abl_ptr = backing.as_ptr().cast::<AudioBufferList>();
    // SAFETY: `backing` is 8-byte aligned, at least `size_of::<u32>()` bytes, and populated by CoreAudio.
    let num_bufs = unsafe { (*abl_ptr).mNumberBuffers as usize };
    let first_buf_offset = std::mem::offset_of!(AudioBufferList, mBuffers);
    if num_bufs == 0 || first_buf_offset + num_bufs * size_of::<AudioBuffer>() > byte_len {
        return 0;
    }
    let bufs_ptr = backing.as_ptr().cast::<u8>();
    let mut channels = 0u32;
    for i in 0..num_bufs {
        let offset = first_buf_offset + i * size_of::<AudioBuffer>();
        // SAFETY: Bounds checked above (`offset + size_of::<AudioBuffer>() <= byte_len`).
        let buf = unsafe { std::ptr::read_unaligned(bufs_ptr.add(offset).cast::<AudioBuffer>()) };
        channels = channels.saturating_add(buf.mNumberChannels);
    }
    channels.min(u32::from(u16::MAX)) as u16
}

/// Verifies every stream in `is_input` scope uses 32-bit float linear PCM virtual format.
pub fn verify_f32_virtual_format(device_id: AudioDeviceID, is_input: bool) -> bool {
    let streams = get_device_streams(device_id, is_input);
    if streams.is_empty() {
        return false;
    }
    let prop = addr(
        kAudioStreamPropertyVirtualFormat,
        kAudioObjectPropertyScopeGlobal,
    );
    for stream_id in streams {
        let mut asbd = MaybeUninit::<AudioStreamBasicDescription>::zeroed();
        let mut size = size_of::<AudioStreamBasicDescription>() as u32;
        // SAFETY: `prop`, `size`, and `asbd` are valid stack-allocated CoreAudio descriptors/outputs.
        let status = unsafe {
            AudioObjectGetPropertyData(
                stream_id,
                &raw const prop,
                0,
                null(),
                &raw mut size,
                asbd.as_mut_ptr().cast(),
            )
        };
        if status != 0 {
            return false;
        }
        // SAFETY: `AudioObjectGetPropertyData` succeeded and initialized `asbd`.
        let asbd = unsafe { asbd.assume_init() };
        let is_f32 = asbd.mFormatID == kAudioFormatLinearPCM
            && (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0
            && asbd.mBitsPerChannel == 32;
        if !is_f32 {
            return false;
        }
    }
    true
}

/// Minimum buffer size requested on a separate physical output device in split-device mode.
///
/// Matches Web Audio's 128-frame render quantum (~2.67 ms at 48 kHz) so macOS `WKWebView` /
/// `WebKit.GPU` song playback sharing that output device does not starve or go silent.
pub const SPLIT_OUTPUT_MIN_BUFFER_FRAMES: u32 = 128;

/// Minimum buffer size requested for silent `meter_only` input capture (~5.33 ms at 48 kHz).
pub const METER_ONLY_MIN_BUFFER_FRAMES: u32 = 256;

/// Returns the buffer frame size to request on a separate physical output sub-device.
#[must_use]
pub const fn resolve_split_output_buffer_frames(requested_frames: u32) -> u32 {
    if requested_frames < SPLIT_OUTPUT_MIN_BUFFER_FRAMES {
        SPLIT_OUTPUT_MIN_BUFFER_FRAMES
    } else {
        requested_frames
    }
}

/// Returns the buffer frame size to request for silent `meter_only` input-only capture.
#[must_use]
pub const fn resolve_meter_only_buffer_frames(requested_frames: u32) -> u32 {
    if requested_frames < METER_ONLY_MIN_BUFFER_FRAMES {
        METER_ONLY_MIN_BUFFER_FRAMES
    } else {
        requested_frames
    }
}

/// RAII guard that restores physical CoreAudio devices' original
/// `kAudioDevicePropertyBufferFrameSize` when the stream stops or fails to start.
///
/// `coreaudiod` retains per-process buffer-size overrides for the lifetime of the client process,
/// so failing to restore leaves the output hardware pinned at ultra-low frame sizes (e.g. 32
/// frames) for subsequent `WKWebView` `AudioContext` playback until app restart.
pub struct BufferFrameSizeGuard {
    restores: Vec<(AudioDeviceID, u32)>,
}

impl BufferFrameSizeGuard {
    #[must_use]
    pub const fn new() -> Self {
        Self {
            restores: Vec::new(),
        }
    }

    /// Snapshots `device_id`'s current buffer frame size so it will be restored on drop if
    /// mutated directly or indirectly (for example via CoreAudio aggregate propagation).
    pub fn capture(&mut self, device_id: AudioDeviceID) {
        if let Some(prev_frames) = get_u32_prop(
            device_id,
            kAudioDevicePropertyBufferFrameSize,
            kAudioObjectPropertyScopeGlobal,
        )
        .filter(|&v| v > 0)
        {
            self.record_capture(device_id, prev_frames);
        }
    }

    /// Captures the device's current buffer frame size, applies `requested_frames`, and schedules
    /// restoration of the original size on drop.
    pub fn apply(
        &mut self,
        device_id: AudioDeviceID,
        requested_frames: u32,
    ) -> Result<u32, String> {
        self.capture(device_id);
        set_buffer_frame_size(device_id, requested_frames)
    }

    fn record_capture(&mut self, device_id: AudioDeviceID, prev_frames: u32) {
        if prev_frames > 0 && !self.restores.iter().any(|&(id, _)| id == device_id) {
            self.restores.push((device_id, prev_frames));
        }
    }
}

impl Default for BufferFrameSizeGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for BufferFrameSizeGuard {
    fn drop(&mut self) {
        for &(device_id, prev_frames) in &self.restores {
            let current = get_u32_prop(
                device_id,
                kAudioDevicePropertyBufferFrameSize,
                kAudioObjectPropertyScopeGlobal,
            );
            if current != Some(prev_frames) {
                let _ = set_buffer_frame_size(device_id, prev_frames);
            }
        }
    }
}

/// Requests `requested_frames` (clamped to the device's hardware range) and returns the active size.
pub fn set_buffer_frame_size(
    device_id: AudioDeviceID,
    requested_frames: u32,
) -> Result<u32, String> {
    let range_prop = addr(
        kAudioDevicePropertyBufferFrameSizeRange,
        kAudioObjectPropertyScopeGlobal,
    );
    let mut range = AudioValueRange {
        mMinimum: 16.0,
        mMaximum: 2048.0,
    };
    let mut range_size = size_of::<AudioValueRange>() as u32;
    // SAFETY: `range_prop`, `range_size`, and `range` are valid stack descriptors/outputs.
    let _ = unsafe {
        AudioObjectGetPropertyData(
            device_id,
            &raw const range_prop,
            0,
            null(),
            &raw mut range_size,
            (&raw mut range).cast(),
        )
    };
    let lo = (range.mMinimum.ceil() as u32).max(8);
    let hi = (range.mMaximum.floor() as u32).min(2048).max(lo);
    let target = requested_frames.clamp(lo, hi);

    let buf_prop = addr(
        kAudioDevicePropertyBufferFrameSize,
        kAudioObjectPropertyScopeGlobal,
    );
    // SAFETY: `buf_prop` and `target` are valid stack-allocated CoreAudio property descriptors.
    let status = unsafe {
        AudioObjectSetPropertyData(
            device_id,
            &raw const buf_prop,
            0,
            null(),
            size_of::<u32>() as u32,
            (&raw const target).cast(),
        )
    };
    if status != 0 {
        return Err(format!(
            "CoreAudio set buffer frame size ({target}) failed (OSStatus {status})"
        ));
    }
    Ok(get_u32_prop(
        device_id,
        kAudioDevicePropertyBufferFrameSize,
        kAudioObjectPropertyScopeGlobal,
    )
    .filter(|&v| v > 0)
    .unwrap_or(target))
}

/// Creates a private macOS CoreAudio Aggregate Device pairing `in_dev_id` (clock master) with
/// `out_dev_id` (lowest-latency kernel drift compensation enabled).
pub fn create_private_aggregate(
    in_dev_id: AudioDeviceID,
    out_dev_id: AudioDeviceID,
) -> Result<PrivateAggregateGuard, String> {
    let in_uid =
        get_device_uid(in_dev_id).ok_or_else(|| "Could not read input device UID".to_string())?;
    let out_uid =
        get_device_uid(out_dev_id).ok_or_else(|| "Could not read output device UID".to_string())?;

    let in_stream_count = get_device_streams(in_dev_id, true).len();
    let in_dev_out_streams = get_device_streams(in_dev_id, false).len();
    let out_stream_count = get_device_streams(out_dev_id, false).len();
    let out_channel_offset = usize::from(device_channel_count(in_dev_id, false));

    let k_uid = CfRef::string("uid")?;
    let k_name = CfRef::string("name")?;
    let k_private = CfRef::string("private")?;
    let k_stacked = CfRef::string("stacked")?;
    let k_master = CfRef::string("master")?;
    let k_subdevices = CfRef::string("subdevices")?;
    let k_drift = CfRef::string("drift")?;
    let k_drift_quality = CfRef::string("drift quality")?;

    let v_in_uid = CfRef::string(&in_uid)?;
    let v_out_uid = CfRef::string(&out_uid)?;
    let seq = AGGREGATE_SEQ.fetch_add(1, Ordering::Relaxed);
    let v_agg_name = CfRef::string("guitarist.tools Live Rig")?;
    let v_agg_uid = CfRef::string(&format!(
        "tools.guitarist.live-rig.agg.{}.{seq}",
        std::process::id()
    ))?;
    let v_one = CfRef::i32_num(1)?;
    let v_zero = CfRef::i32_num(0)?;

    // SAFETY: CoreFoundation container constructors use standard static callback structs and
    // retain inserted values; `CfRef` releases all owned references on drop.
    let sub_in = unsafe {
        CfRef::from_raw(
            CFDictionaryCreateMutable(
                null(),
                0,
                &raw const kCFTypeDictionaryKeyCallBacks,
                &raw const kCFTypeDictionaryValueCallBacks,
            )
            .cast(),
        )?
    };
    // SAFETY: `sub_in`, `k_uid`, and `v_in_uid` are valid CF objects.
    unsafe {
        CFDictionarySetValue(
            sub_in.as_ptr().cast_mut().cast(),
            k_uid.as_ptr(),
            v_in_uid.as_ptr(),
        );
    }

    // SAFETY: Standard CoreFoundation mutable dictionary creation.
    let sub_out = unsafe {
        CfRef::from_raw(
            CFDictionaryCreateMutable(
                null(),
                0,
                &raw const kCFTypeDictionaryKeyCallBacks,
                &raw const kCFTypeDictionaryValueCallBacks,
            )
            .cast(),
        )?
    };
    // SAFETY: `sub_out` and all keys/values are valid CF objects.
    unsafe {
        let dict = sub_out.as_ptr().cast_mut().cast();
        CFDictionarySetValue(dict, k_uid.as_ptr(), v_out_uid.as_ptr());
        CFDictionarySetValue(dict, k_drift.as_ptr(), v_one.as_ptr());
        // Min drift compensation quality (0) uses lowest-latency linear kernel SRC.
        CFDictionarySetValue(dict, k_drift_quality.as_ptr(), v_zero.as_ptr());
    }

    // SAFETY: Standard CoreFoundation mutable array creation.
    let sub_list = unsafe {
        CfRef::from_raw(CFArrayCreateMutable(null(), 2, &raw const kCFTypeArrayCallBacks).cast())?
    };
    // SAFETY: `sub_list`, `sub_in`, and `sub_out` are valid CF objects.
    unsafe {
        let arr = sub_list.as_ptr().cast_mut().cast();
        CFArrayAppendValue(arr, sub_in.as_ptr());
        CFArrayAppendValue(arr, sub_out.as_ptr());
    }

    // SAFETY: Standard CoreFoundation mutable dictionary creation.
    let desc = unsafe {
        CfRef::from_raw(
            CFDictionaryCreateMutable(
                null(),
                0,
                &raw const kCFTypeDictionaryKeyCallBacks,
                &raw const kCFTypeDictionaryValueCallBacks,
            )
            .cast(),
        )?
    };
    // SAFETY: `desc` and all keys/values are valid CF objects.
    unsafe {
        let dict = desc.as_ptr().cast_mut().cast();
        CFDictionarySetValue(dict, k_name.as_ptr(), v_agg_name.as_ptr());
        CFDictionarySetValue(dict, k_uid.as_ptr(), v_agg_uid.as_ptr());
        CFDictionarySetValue(dict, k_private.as_ptr(), v_one.as_ptr());
        CFDictionarySetValue(dict, k_stacked.as_ptr(), v_zero.as_ptr());
        CFDictionarySetValue(dict, k_master.as_ptr(), v_in_uid.as_ptr());
        CFDictionarySetValue(dict, k_subdevices.as_ptr(), sub_list.as_ptr());
    }

    let mut agg_id: AudioDeviceID = 0;
    // SAFETY: `desc` is a valid CFDictionary matching CoreAudio Aggregate Device keys.
    let status =
        unsafe { AudioHardwareCreateAggregateDevice(desc.as_ptr().cast(), &raw mut agg_id) };
    if status != 0 || agg_id == 0 {
        return Err(format!(
            "CoreAudio private aggregate device creation failed (OSStatus {status})"
        ));
    }

    Ok(PrivateAggregateGuard {
        device_id: agg_id,
        in_stream_count,
        out_stream_start: in_dev_out_streams,
        out_stream_count,
        out_channel_offset,
    })
}

/// Restricts an `IOProc` to only the active stream indices so unused sub-device streams stay idle.
pub fn configure_stream_usage(
    device_id: AudioDeviceID,
    proc_id: AudioDeviceIOProcID,
    is_input: bool,
    active_start: usize,
    active_count: usize,
) {
    let total_streams = get_device_streams(device_id, is_input).len();
    if total_streams == 0 || active_count == 0 {
        return;
    }
    let scope = if is_input {
        kAudioObjectPropertyScopeInput
    } else {
        kAudioObjectPropertyScopeOutput
    };
    let prop = addr(kAudioDevicePropertyIOProcStreamUsage, scope);
    let header_size = std::mem::offset_of!(AudioHardwareIOProcStreamUsage, mStreamIsOn);
    let total_bytes = header_size + total_streams * size_of::<u32>();
    // Allocate as `Vec<u64>` to guarantee pointer alignment for `AudioHardwareIOProcStreamUsage`.
    let words = total_bytes.div_ceil(size_of::<u64>());
    let mut backing = vec![0u64; words];
    let usage_ptr = backing
        .as_mut_ptr()
        .cast::<AudioHardwareIOProcStreamUsage>();
    // SAFETY: `backing` is zero-initialized, 8-byte aligned, and at least `total_bytes` long.
    unsafe {
        (*usage_ptr).mIOProc = proc_id.map_or(null_mut(), |f| f as *const () as *mut c_void);
        (*usage_ptr).mNumberStreams = total_streams as u32;
        let flags_ptr = (&raw mut (*usage_ptr).mStreamIsOn).cast::<u32>();
        let active_end = active_start.saturating_add(active_count).min(total_streams);
        for idx in 0..total_streams {
            let enabled = u32::from(idx >= active_start && idx < active_end);
            *flags_ptr.add(idx) = enabled;
        }
        let _ = AudioObjectSetPropertyData(
            device_id,
            &raw const prop,
            0,
            null(),
            total_bytes as u32,
            usage_ptr.cast(),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_output_buffer_frames_enforces_webkit_quantum_floor() {
        assert_eq!(resolve_split_output_buffer_frames(8), 128);
        assert_eq!(resolve_split_output_buffer_frames(16), 128);
        assert_eq!(resolve_split_output_buffer_frames(32), 128);
        assert_eq!(resolve_split_output_buffer_frames(64), 128);
        assert_eq!(resolve_split_output_buffer_frames(128), 128);
        assert_eq!(resolve_split_output_buffer_frames(256), 256);
        assert_eq!(resolve_split_output_buffer_frames(512), 512);
    }

    #[test]
    fn meter_only_buffer_frames_avoids_ultra_low_latency_polling() {
        assert_eq!(resolve_meter_only_buffer_frames(32), 256);
        assert_eq!(resolve_meter_only_buffer_frames(128), 256);
        assert_eq!(resolve_meter_only_buffer_frames(256), 256);
        assert_eq!(resolve_meter_only_buffer_frames(512), 512);
    }

    #[test]
    fn buffer_frame_size_guard_deduplicates_and_preserves_original_size() {
        let mut guard = BufferFrameSizeGuard::new();
        // Zero frames are ignored as invalid readings.
        guard.record_capture(10, 0);
        assert_eq!(guard.restores, Vec::<(AudioDeviceID, u32)>::new());

        // First capture records the true pre-rig buffer size unconditionally so indirect
        // aggregate propagation is also restored on drop.
        guard.record_capture(10, 512);
        assert_eq!(guard.restores, vec![(10, 512)]);

        // Subsequent captures on the same device must not overwrite the original 512.
        guard.record_capture(10, 32);
        assert_eq!(guard.restores, vec![(10, 512)]);

        // Distinct physical devices are tracked independently (including a 128-frame output).
        guard.record_capture(20, 128);
        assert_eq!(guard.restores, vec![(10, 512), (20, 128)]);

        // Clear restores before dropping so the unit test never calls CoreAudio on fake IDs.
        guard.restores.clear();
    }
}
