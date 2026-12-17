//! OS-level hardware/driver audio input gain control for knobless USB-C guitar cables and
//! USB audio codecs whose driver gain defaults to 100% (causing ADC clipping and a high noise floor).
//!
//! On macOS, queries and updates CoreAudio HAL `kAudioDevicePropertyVolumeScalar` /
//! `kAudioDevicePropertyVolumeDecibels` on `kAudioObjectPropertyScopeInput`.
//! On platforms without an exposed HAL input volume API, reports `available: false` gracefully.

use serde::{Deserialize, Serialize};

/// Snapshot of the active input device's OS-level hardware/driver input gain control.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OsInputGainInfo {
    /// True when the active OS audio input device exposes a settable hardware/driver volume.
    pub available: bool,
    /// Normalized OS input volume scalar (`0.0..=1.0`).
    pub scalar: f32,
    /// Current hardware input volume in dB, when reported by the driver.
    pub db: Option<f32>,
    /// Minimum hardware input volume in dB, when reported by the driver.
    pub min_db: Option<f32>,
    /// Maximum hardware input volume in dB, when reported by the driver.
    pub max_db: Option<f32>,
}

impl OsInputGainInfo {
    #[must_use]
    pub const fn unavailable() -> Self {
        Self {
            available: false,
            scalar: 1.0,
            db: None,
            min_db: None,
            max_db: None,
        }
    }
}

impl Default for OsInputGainInfo {
    fn default() -> Self {
        Self::unavailable()
    }
}

/// Computes a safe target scalar in `0.0..=1.0` after reducing OS input gain by `reduce_db`.
/// Uses the driver's dB range when available; falls back to an approximate linear-dB step.
#[must_use]
pub fn compute_lowered_scalar(info: &OsInputGainInfo, reduce_db: f32) -> f32 {
    let cur = if info.scalar.is_finite() {
        info.scalar.clamp(0.0, 1.0)
    } else {
        1.0
    };
    let step = if reduce_db.is_finite() {
        reduce_db.abs()
    } else {
        0.0
    };
    if step <= 0.0 {
        return cur;
    }
    if let (Some(cur_db), Some(min_db), Some(max_db)) = (info.db, info.min_db, info.max_db)
        && cur_db.is_finite()
        && min_db.is_finite()
        && max_db.is_finite()
        && max_db > min_db
    {
        let target_db = (cur_db - step).clamp(min_db, max_db);
        return ((target_db - min_db) / (max_db - min_db)).clamp(0.0, 1.0);
    }
    // Fallback assuming a typical 24 dB USB Audio Class input range.
    (cur - step / 24.0).clamp(0.0, 1.0)
}

/// Queries OS-level input gain for `device_name` (or the default input device when `None`).
#[must_use]
#[cfg_attr(
    not(any(target_os = "macos", target_os = "ios")),
    expect(
        clippy::missing_const_for_fn,
        reason = "Queries CoreAudio HAL / AVAudioSession FFI on macOS and iOS"
    )
)]
pub fn query_os_input_gain(device_name: Option<&str>) -> OsInputGainInfo {
    #[cfg(target_os = "macos")]
    {
        macos::query_os_input_gain(device_name)
    }
    #[cfg(target_os = "ios")]
    {
        let _ = device_name;
        ios::query_os_input_gain()
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    {
        let _ = device_name;
        OsInputGainInfo::unavailable()
    }
}

/// Sets OS-level input gain (`0.0..=1.0`) for `device_name` and returns the updated state.
pub fn set_os_input_gain(
    device_name: Option<&str>,
    scalar: f32,
) -> Result<OsInputGainInfo, String> {
    if !scalar.is_finite() {
        return Err("OS input gain scalar must be finite.".into());
    }
    let clamped = scalar.clamp(0.0, 1.0);
    #[cfg(target_os = "macos")]
    {
        macos::set_os_input_gain(device_name, clamped)
    }
    #[cfg(target_os = "ios")]
    {
        let _ = device_name;
        ios::set_os_input_gain(clamped)
    }
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    {
        let _ = (device_name, clamped);
        Err("OS input gain control is not supported on this platform.".into())
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use objc2_avf_audio::AVAudioSession;

    use super::OsInputGainInfo;

    pub fn query_os_input_gain() -> OsInputGainInfo {
        // SAFETY: `AVAudioSession::sharedInstance`, `isInputGainSettable`, and `inputGain`
        // are thread-safe AVFAudio session queries returning plain scalar values.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            if !session.isInputGainSettable() {
                return OsInputGainInfo::unavailable();
            }
            let gain = session.inputGain();
            OsInputGainInfo {
                available: true,
                scalar: if gain.is_finite() {
                    gain.clamp(0.0, 1.0)
                } else {
                    1.0
                },
                db: None,
                min_db: None,
                max_db: None,
            }
        }
    }

    pub fn set_os_input_gain(scalar: f32) -> Result<OsInputGainInfo, String> {
        // SAFETY: `AVAudioSession::sharedInstance` and `setInputGain_error` are standard
        // thread-safe AVFAudio APIs returning a typed `Result<(), Retained<NSError>>`.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            if !session.isInputGainSettable() {
                return Err(
                    "This iOS audio input does not support adjustable OS input gain.".into(),
                );
            }
            session
                .setInputGain_error(scalar)
                .map_err(|e| format!("iOS failed to set AVAudioSession input gain: {e}"))?;
            Ok(query_os_input_gain())
        }
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::mem::size_of;
    use std::ptr::null;

    use coreaudio_sys::{
        AudioDeviceID, AudioObjectGetPropertyData, AudioObjectHasProperty,
        AudioObjectIsPropertySettable, AudioObjectPropertyAddress, AudioObjectPropertyElement,
        AudioObjectSetPropertyData, AudioValueRange, kAudioDevicePropertyVolumeDecibels,
        kAudioDevicePropertyVolumeRangeDecibels, kAudioDevicePropertyVolumeScalar,
        kAudioHardwarePropertyDefaultInputDevice, kAudioObjectPropertyElementMaster,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyScopeInput, kAudioObjectSystemObject,
    };

    use super::OsInputGainInfo;
    use crate::rig::macos_coreaudio_hal::{device_channel_count, find_device_id_for_direction};

    const fn input_addr(
        selector: u32,
        element: AudioObjectPropertyElement,
    ) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress {
            mSelector: selector,
            mScope: kAudioObjectPropertyScopeInput,
            mElement: element,
        }
    }

    fn default_input_device_id() -> Option<AudioDeviceID> {
        let prop = AudioObjectPropertyAddress {
            mSelector: kAudioHardwarePropertyDefaultInputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMaster,
        };
        let mut dev_id: AudioDeviceID = 0;
        let mut size = size_of::<AudioDeviceID>() as u32;
        // SAFETY: `prop`, `size`, and `dev_id` are valid stack-allocated CoreAudio parameters.
        let status = unsafe {
            AudioObjectGetPropertyData(
                kAudioObjectSystemObject,
                &raw const prop,
                0,
                null(),
                &raw mut size,
                (&raw mut dev_id).cast(),
            )
        };
        (status == 0 && dev_id != 0).then_some(dev_id)
    }

    fn resolve_input_device_id(device_name: Option<&str>) -> Option<AudioDeviceID> {
        device_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map_or_else(default_input_device_id, |name| {
                find_device_id_for_direction(name, true)
            })
    }

    fn is_scalar_settable(dev_id: AudioDeviceID, elem: AudioObjectPropertyElement) -> bool {
        let prop = input_addr(kAudioDevicePropertyVolumeScalar, elem);
        // SAFETY: `prop` is a valid CoreAudio property address for `dev_id`.
        if unsafe { AudioObjectHasProperty(dev_id, &raw const prop) } == 0 {
            return false;
        }
        let mut settable: u8 = 0;
        // SAFETY: `prop` and `settable` are valid stack-allocated pointers.
        let status =
            unsafe { AudioObjectIsPropertySettable(dev_id, &raw const prop, &raw mut settable) };
        status == 0 && settable != 0
    }

    fn get_f32_input_prop(
        dev_id: AudioDeviceID,
        selector: u32,
        elem: AudioObjectPropertyElement,
    ) -> Option<f32> {
        let prop = input_addr(selector, elem);
        // SAFETY: `prop` is a valid CoreAudio property address.
        if unsafe { AudioObjectHasProperty(dev_id, &raw const prop) } == 0 {
            return None;
        }
        let mut val = 0.0_f32;
        let mut size = size_of::<f32>() as u32;
        // SAFETY: `prop`, `size`, and `val` are valid stack-allocated CoreAudio parameters.
        let status = unsafe {
            AudioObjectGetPropertyData(
                dev_id,
                &raw const prop,
                0,
                null(),
                &raw mut size,
                (&raw mut val).cast(),
            )
        };
        (status == 0 && val.is_finite()).then_some(val)
    }

    fn get_db_range(dev_id: AudioDeviceID, elem: AudioObjectPropertyElement) -> Option<(f32, f32)> {
        let prop = input_addr(kAudioDevicePropertyVolumeRangeDecibels, elem);
        // SAFETY: `prop` is a valid CoreAudio property address.
        if unsafe { AudioObjectHasProperty(dev_id, &raw const prop) } == 0 {
            return None;
        }
        let mut range = AudioValueRange {
            mMinimum: 0.0,
            mMaximum: 0.0,
        };
        let mut size = size_of::<AudioValueRange>() as u32;
        // SAFETY: `prop`, `size`, and `range` are valid stack-allocated CoreAudio parameters.
        let status = unsafe {
            AudioObjectGetPropertyData(
                dev_id,
                &raw const prop,
                0,
                null(),
                &raw mut size,
                (&raw mut range).cast(),
            )
        };
        if status == 0 && range.mMinimum.is_finite() && range.mMaximum.is_finite() {
            Some((range.mMinimum as f32, range.mMaximum as f32))
        } else {
            None
        }
    }

    /// Returns all settable input volume elements: `[0]` if master is settable, otherwise all
    /// settable per-channel elements `1..=channels`.
    fn settable_elements(dev_id: AudioDeviceID) -> Vec<AudioObjectPropertyElement> {
        if is_scalar_settable(dev_id, kAudioObjectPropertyElementMaster) {
            return vec![kAudioObjectPropertyElementMaster];
        }
        let ch_count = u32::from(device_channel_count(dev_id, true).clamp(1, 8));
        (1..=ch_count)
            .filter(|&elem| is_scalar_settable(dev_id, elem))
            .collect()
    }

    fn read_info_for_device(dev_id: AudioDeviceID) -> OsInputGainInfo {
        let elems = settable_elements(dev_id);
        let Some(&primary) = elems.first() else {
            return OsInputGainInfo::unavailable();
        };
        let Some(scalar) = get_f32_input_prop(dev_id, kAudioDevicePropertyVolumeScalar, primary)
        else {
            return OsInputGainInfo::unavailable();
        };
        let db = get_f32_input_prop(dev_id, kAudioDevicePropertyVolumeDecibels, primary);
        let (min_db, max_db) =
            get_db_range(dev_id, primary).map_or((None, None), |(lo, hi)| (Some(lo), Some(hi)));
        OsInputGainInfo {
            available: true,
            scalar: scalar.clamp(0.0, 1.0),
            db,
            min_db,
            max_db,
        }
    }

    pub fn query_os_input_gain(device_name: Option<&str>) -> OsInputGainInfo {
        resolve_input_device_id(device_name)
            .map_or_else(OsInputGainInfo::unavailable, read_info_for_device)
    }

    pub fn set_os_input_gain(
        device_name: Option<&str>,
        scalar: f32,
    ) -> Result<OsInputGainInfo, String> {
        let dev_id = resolve_input_device_id(device_name)
            .ok_or_else(|| "Selected CoreAudio input device was not found.".to_string())?;
        let elems = settable_elements(dev_id);
        if elems.is_empty() {
            return Err("This audio input does not expose an OS-adjustable gain control.".into());
        }
        for elem in elems {
            let prop = input_addr(kAudioDevicePropertyVolumeScalar, elem);
            // SAFETY: `prop` and `scalar` are valid stack-allocated CoreAudio parameters.
            let status = unsafe {
                AudioObjectSetPropertyData(
                    dev_id,
                    &raw const prop,
                    0,
                    null(),
                    size_of::<f32>() as u32,
                    (&raw const scalar).cast(),
                )
            };
            if status != 0 {
                return Err(format!(
                    "CoreAudio failed to set input volume (OSStatus {status})."
                ));
            }
        }
        Ok(read_info_for_device(dev_id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lowered_scalar_uses_driver_db_range_and_clamps() {
        let info = OsInputGainInfo {
            available: true,
            scalar: 1.0,
            db: Some(0.0),
            min_db: Some(-24.0),
            max_db: Some(0.0),
        };
        assert!((compute_lowered_scalar(&info, 12.0) - 0.5).abs() < 1e-6);
        assert!((compute_lowered_scalar(&info, 18.0) - 0.25).abs() < 1e-6);
        assert_eq!(compute_lowered_scalar(&info, 40.0), 0.0);
        assert_eq!(compute_lowered_scalar(&info, 0.0), 1.0);
    }

    #[test]
    fn lowered_scalar_falls_back_cleanly_without_db_range() {
        let info = OsInputGainInfo {
            available: true,
            scalar: 0.9,
            db: None,
            min_db: None,
            max_db: None,
        };
        assert!((compute_lowered_scalar(&info, 12.0) - 0.4).abs() < 1e-6);
        assert_eq!(compute_lowered_scalar(&info, f32::NAN), 0.9);
    }
}
