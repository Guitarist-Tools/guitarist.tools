//! iOS `AVAudioSessionRouteChangeNotification` observer and OS route-reconciliation policy.
//!
//! When a user switches the iOS system output route in Control Center or iPhone Settings (for
//! example, moving from an attached USB iRig interface to iPhone Speakers), iOS updates
//! `AVAudioSession.sharedInstance().currentRoute` and posts `AVAudioSessionRouteChangeNotification`.
//! This module observes that notification, records OS route overrides so device enumeration never
//! forces the output back to a stale USB device, and builds structured events for the UI.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

use crate::device_catalog::AudioDeviceCatalog;
use crate::mobile_audio::{
    IosRoutePort, build_ios_port_catalog, is_ios_guitar_interface_port,
    is_ios_headphones_output_port,
};

/// Canonical Tauri event name emitted whenever the native OS audio route changes.
pub const AUDIO_ROUTE_CHANGED_EVENT: &str = "audio:route-changed";

/// `AVAudioSessionRouteChangeReason` raw constants matching Apple `AVFAudio` headers.
pub const ROUTE_REASON_UNKNOWN: usize = 0;
pub const ROUTE_REASON_NEW_DEVICE_AVAILABLE: usize = 1;
pub const ROUTE_REASON_OLD_DEVICE_UNAVAILABLE: usize = 2;
pub const ROUTE_REASON_CATEGORY_CHANGE: usize = 3;
pub const ROUTE_REASON_OVERRIDE: usize = 4;
pub const ROUTE_REASON_WAKE_FROM_SLEEP: usize = 6;
pub const ROUTE_REASON_NO_SUITABLE_ROUTE: usize = 7;
pub const ROUTE_REASON_ROUTE_CONFIG_CHANGE: usize = 8;

static IOS_OS_ROUTE_OVERRIDDEN: AtomicBool = AtomicBool::new(false);

/// Payload emitted to the frontend whenever the OS audio route changes on mobile/iOS.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioRouteChangeEvent {
    pub reason: String,
    pub active_input: Option<String>,
    pub active_output: Option<String>,
    pub is_usb_audio: bool,
    pub output_is_headphones: bool,
    pub catalog: AudioDeviceCatalog,
}

/// Returns whether the user or OS has explicitly overridden the iOS audio route away from the
/// default USB interface since launch or last hardware attach.
pub fn is_ios_os_route_overridden() -> bool {
    IOS_OS_ROUTE_OVERRIDDEN.load(Ordering::Acquire)
}

/// Updates the OS route override flag.
pub fn set_ios_os_route_overridden(overridden: bool) {
    IOS_OS_ROUTE_OVERRIDDEN.store(overridden, Ordering::Release);
}

/// Maps an Apple `AVAudioSessionRouteChangeReason` raw integer to a stable kebab-case label.
pub const fn describe_ios_route_change_reason(reason_raw: usize) -> &'static str {
    match reason_raw {
        ROUTE_REASON_NEW_DEVICE_AVAILABLE => "new-device-available",
        ROUTE_REASON_OLD_DEVICE_UNAVAILABLE => "old-device-unavailable",
        ROUTE_REASON_CATEGORY_CHANGE => "category-change",
        ROUTE_REASON_OVERRIDE => "override",
        ROUTE_REASON_WAKE_FROM_SLEEP => "wake-from-sleep",
        ROUTE_REASON_NO_SUITABLE_ROUTE => "no-suitable-route-for-category",
        ROUTE_REASON_ROUTE_CONFIG_CHANGE => "route-configuration-change",
        _ => "unknown",
    }
}

/// Returns whether an `AVAudioSessionRouteChangeReason` indicates an OS/user-initiated route
/// change that must not be reverted by automatic USB input pinning.
pub const fn is_user_route_override_reason(reason_raw: usize) -> bool {
    matches!(
        reason_raw,
        ROUTE_REASON_OLD_DEVICE_UNAVAILABLE
            | ROUTE_REASON_CATEGORY_CHANGE
            | ROUTE_REASON_OVERRIDE
            | ROUTE_REASON_ROUTE_CONFIG_CHANGE
    )
}

/// Computes the next `IOS_OS_ROUTE_OVERRIDDEN` state after a route change, or `None` to keep it.
pub fn next_os_route_overridden_state(
    reason_raw: usize,
    active_outputs: &[IosRoutePort],
) -> Option<bool> {
    let active_output_is_interface = active_outputs
        .iter()
        .find(|p| p.is_active)
        .or_else(|| active_outputs.first())
        .is_some_and(|p| is_ios_guitar_interface_port(&p.port_type, &p.port_name));

    if reason_raw == ROUTE_REASON_NEW_DEVICE_AVAILABLE && active_output_is_interface {
        return Some(false);
    }
    if is_user_route_override_reason(reason_raw) {
        return Some(!active_output_is_interface);
    }
    None
}

/// Returns whether `enumerate_ports()` may auto-select a plugged-in USB input on iOS.
///
/// Calling `setPreferredInput` after an OS-level route override (e.g., user picked iPhone Speakers
/// in Control Center or iPhone Settings) can cause iOS to yank the output route back to the USB
/// interface, so enumeration stays strictly read-only once an OS route override is active.
pub fn should_auto_select_usb_input_on_enumerate(
    active_inputs: &[IosRoutePort],
    has_preferred_input: bool,
    os_route_overridden: bool,
) -> bool {
    if os_route_overridden || has_preferred_input {
        return false;
    }
    !active_inputs
        .iter()
        .any(|p| is_ios_guitar_interface_port(&p.port_type, &p.port_name))
}

/// Returns whether `configure()` may pin `preferredInput` on iOS.
///
/// While an OS-level route override is active (e.g., user chose iPhone Speakers in Control Center
/// or iPhone Settings while an iRig USB remains plugged in), restarting `Play Live` must NOT
/// re-pin `preferredInput` or clear the override, because `setPreferredInput` on iOS can yank the
/// output route back to the USB interface.
pub const fn should_select_preferred_input_on_configure(os_route_overridden: bool) -> bool {
    !os_route_overridden
}

/// Reconciles a previously persisted output selection (e.g. `"iRig USB"`) against the actual
/// active iOS `AVAudioSession.currentRoute.outputs`.
///
/// On iOS, the active OS route is authoritative: if `active_outputs` reports an active port
/// (such as `"Speaker"` / `"iPhone Speakers"`), that port wins over stale persisted `"iRig"`.
/// Falls back cleanly to `persisted_output` only when `active_outputs` has no usable port name.
pub fn reconcile_ios_output_selection(
    persisted_output: Option<&str>,
    active_outputs: &[IosRoutePort],
) -> Option<String> {
    let active_port = active_outputs
        .iter()
        .find(|p| p.is_active && !p.port_name.trim().is_empty())
        .or_else(|| {
            active_outputs
                .iter()
                .find(|p| !p.port_name.trim().is_empty())
        });

    if let Some(port) = active_port {
        return Some(port.port_name.trim().to_string());
    }

    persisted_output
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

/// Builds a normalized [`AudioRouteChangeEvent`] from raw iOS input/output route descriptors.
pub fn build_ios_route_change_event(
    reason_raw: usize,
    input_ports: &[IosRoutePort],
    output_ports: &[IosRoutePort],
) -> AudioRouteChangeEvent {
    let catalog = build_ios_port_catalog(input_ports, output_ports);
    let active_input_port = input_ports
        .iter()
        .find(|p| p.is_active && !p.port_name.trim().is_empty())
        .or_else(|| input_ports.iter().find(|p| !p.port_name.trim().is_empty()));
    let active_input = active_input_port
        .map(|p| p.port_name.trim().to_string())
        .or_else(|| catalog.recommended_input.clone());
    let is_usb_audio =
        active_input_port.is_some_and(|p| is_ios_guitar_interface_port(&p.port_type, &p.port_name));
    let active_output = reconcile_ios_output_selection(None, output_ports)
        .or_else(|| catalog.recommended_output.clone());
    let output_is_headphones = output_ports
        .iter()
        .find(|p| p.is_active)
        .or_else(|| output_ports.first())
        .is_some_and(|p| is_ios_headphones_output_port(&p.port_type));

    AudioRouteChangeEvent {
        reason: describe_ios_route_change_reason(reason_raw).to_string(),
        active_input,
        active_output,
        is_usb_audio,
        output_is_headphones,
        catalog,
    }
}

/// RAII handle keeping an iOS `AVAudioSessionRouteChangeNotification` observer alive.
///
/// Dropping this guard unregisters the observer from `NSNotificationCenter::defaultCenter()`.
#[cfg(target_os = "ios")]
pub struct IosRouteObserverGuard {
    observer:
        objc2::rc::Retained<objc2::runtime::ProtocolObject<dyn objc2_foundation::NSObjectProtocol>>,
}

/// No-op observer guard on non-iOS platforms.
#[cfg(not(target_os = "ios"))]
pub struct IosRouteObserverGuard;

#[cfg(target_os = "ios")]
#[expect(
    clippy::non_send_fields_in_send_ty,
    reason = "NSNotificationCenter observer tokens are thread-safe to hold and unregister via removeObserver:"
)]
// SAFETY: `NSNotificationCenter` observer tokens are opaque Objective-C objects held for process
// lifetime and removed via Apple Foundation's thread-safe `removeObserver:`.
unsafe impl Send for IosRouteObserverGuard {}

#[cfg(target_os = "ios")]
// SAFETY: `IosRouteObserverGuard` only exposes `Drop` (`NSNotificationCenter::removeObserver:`),
// which is thread-safe in Apple Foundation.
unsafe impl Sync for IosRouteObserverGuard {}

#[cfg(target_os = "ios")]
impl Drop for IosRouteObserverGuard {
    fn drop(&mut self) {
        use objc2::runtime::AnyObject;
        use objc2_foundation::NSNotificationCenter;
        // SAFETY: `self.observer` is a valid token returned by
        // `addObserverForName:object:queue:usingBlock:`, and `removeObserver:` is thread-safe.
        unsafe {
            let center = NSNotificationCenter::defaultCenter();
            let obj: &AnyObject = self.observer.as_ref();
            center.removeObserver(obj);
        }
    }
}

/// Registers an iOS `AVAudioSessionRouteChangeNotification` observer that invokes `on_change`
/// whenever the OS audio route changes (Control Center, Settings, headphone/USB plug/unplug).
///
/// Returns `Some(IosRouteObserverGuard)` on iOS and `None` on non-iOS platforms. Keep the
/// returned guard alive (e.g. in Tauri managed state) for the lifetime of the app.
#[cfg(target_os = "ios")]
pub fn install_ios_route_change_observer<F>(on_change: F) -> Option<IosRouteObserverGuard>
where
    F: Fn(AudioRouteChangeEvent) + Send + Sync + 'static,
{
    use std::ptr::NonNull;
    use std::sync::Arc;

    use block2::RcBlock;
    use objc2_avf_audio::{
        AVAudioSession, AVAudioSessionRouteChangeNotification, AVAudioSessionRouteChangeReasonKey,
    };
    use objc2_foundation::{NSNotification, NSNotificationCenter};

    let callback = Arc::new(on_change);
    // SAFETY: `AVAudioSessionRouteChangeNotification` is a static Apple AVFAudio symbol and
    // `AVAudioSession::sharedInstance` / `NSNotificationCenter::defaultCenter` are thread-safe.
    let (notif_name, session, center) = unsafe {
        let notif_name = AVAudioSessionRouteChangeNotification?;
        let session = AVAudioSession::sharedInstance();
        let center = NSNotificationCenter::defaultCenter();
        (notif_name, session, center)
    };

    let block = RcBlock::new(move |notif_ptr: NonNull<NSNotification>| {
        // SAFETY: `NSNotificationCenter` passes a valid non-null `NSNotification` pointer for
        // the duration of the callback, and `AVAudioSessionRouteChangeReasonKey` is a static
        // Apple AVFAudio symbol.
        let reason_raw = unsafe {
            let notif = notif_ptr.as_ref();
            extract_route_change_reason(notif, AVAudioSessionRouteChangeReasonKey)
        };
        let (in_ports, out_ports) = crate::mobile_audio::snapshot_ios_audio_ports_read_only();
        if let Some(next_overridden) = next_os_route_overridden_state(reason_raw, &out_ports) {
            set_ios_os_route_overridden(next_overridden);
        }
        let event = build_ios_route_change_event(reason_raw, &in_ports, &out_ports);
        callback(event);
    });

    // SAFETY: Registering a retained block observer on `NSNotificationCenter::defaultCenter()`
    // for `AVAudioSession::sharedInstance()` is thread-safe; the returned token is unregistered
    // in `IosRouteObserverGuard::drop`.
    let observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(notif_name),
            Some(&session),
            None,
            &block,
        )
    };
    Some(IosRouteObserverGuard { observer })
}

#[cfg(target_os = "ios")]
fn extract_route_change_reason(
    notif: &objc2_foundation::NSNotification,
    reason_key: Option<&'static objc2_foundation::NSString>,
) -> usize {
    let Some(key) = reason_key else {
        return ROUTE_REASON_UNKNOWN;
    };
    let Some(user_info) = notif.userInfo() else {
        return ROUTE_REASON_UNKNOWN;
    };
    let raw_val = user_info.objectForKey(key);
    raw_val
        .and_then(|obj| obj.downcast::<objc2_foundation::NSNumber>().ok())
        .map_or(ROUTE_REASON_UNKNOWN, |num| num.unsignedIntegerValue())
}

/// Non-iOS no-op stub for [`install_ios_route_change_observer`].
#[cfg(not(target_os = "ios"))]
pub fn install_ios_route_change_observer<F>(_on_change: F) -> Option<IosRouteObserverGuard>
where
    F: Fn(AudioRouteChangeEvent) + Send + Sync + 'static,
{
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn port(uid: &str, name: &str, port_type: &str, is_active: bool) -> IosRoutePort {
        IosRoutePort {
            uid: uid.to_string(),
            port_name: name.to_string(),
            port_type: port_type.to_string(),
            channels: 2,
            is_active,
        }
    }

    #[test]
    fn reconciles_stale_persisted_irig_output_to_active_iphone_speaker_route() {
        let active_outputs = vec![port("Built-In Speaker", "Speaker", "Speaker", true)];
        assert_eq!(
            reconcile_ios_output_selection(Some("iRig USB"), &active_outputs).as_deref(),
            Some("Speaker")
        );

        let mixed_outputs = vec![
            port("USB-IRIG-OUT", "iRig USB", "USBAudio", false),
            port("Built-In Speaker", "iPhone Speakers", "Speaker", true),
        ];
        assert_eq!(
            reconcile_ios_output_selection(Some("iRig USB"), &mixed_outputs).as_deref(),
            Some("iPhone Speakers")
        );
    }

    #[test]
    fn reconciles_empty_or_blank_ios_routes_safely_without_panicking() {
        assert_eq!(
            reconcile_ios_output_selection(Some("iRig USB"), &[]).as_deref(),
            Some("iRig USB")
        );
        let blank_outputs = vec![port("Empty", "   ", "Speaker", true)];
        assert_eq!(
            reconcile_ios_output_selection(Some("  iRig USB  "), &blank_outputs).as_deref(),
            Some("iRig USB")
        );
        assert_eq!(reconcile_ios_output_selection(Some("   "), &[]), None);
        assert_eq!(reconcile_ios_output_selection(None, &[]), None);
    }

    #[test]
    fn builds_route_change_event_with_speaker_as_active_and_recommended_output() {
        let inputs = vec![
            port("USB-IRIG", "iRig USB", "USBAudio", true),
            port(
                "Built-In Mic",
                "iPhone Microphone",
                "MicrophoneBuiltIn",
                false,
            ),
        ];
        let outputs = vec![
            port("USB-IRIG-OUT", "iRig USB", "USBAudio", false),
            port("Built-In Speaker", "Speaker", "Speaker", true),
        ];

        let event = build_ios_route_change_event(ROUTE_REASON_OVERRIDE, &inputs, &outputs);
        assert_eq!(event.reason, "override");
        assert_eq!(event.active_input.as_deref(), Some("iRig USB"));
        assert_eq!(event.active_output.as_deref(), Some("Speaker"));
        assert!(event.is_usb_audio);
        assert!(!event.output_is_headphones);
        assert_eq!(event.catalog.recommended_output.as_deref(), Some("Speaker"));
        assert_eq!(event.catalog.outputs[0].name, "Speaker");
        assert!(event.catalog.outputs[0].is_default);
    }

    #[test]
    fn configure_preserves_os_speaker_route_override_when_restarting_play_live() {
        assert!(!should_select_preferred_input_on_configure(true));
        assert!(should_select_preferred_input_on_configure(false));
    }

    #[test]
    fn suppresses_usb_auto_select_after_os_route_override_to_speaker() {
        let speaker_out = vec![port("Built-In Speaker", "Speaker", "Speaker", true)];
        let irig_out = vec![port("USB-IRIG-OUT", "iRig USB", "USBAudio", true)];
        let mic_in = vec![port(
            "Built-In Mic",
            "iPhone Microphone",
            "MicrophoneBuiltIn",
            true,
        )];

        assert_eq!(
            next_os_route_overridden_state(ROUTE_REASON_OVERRIDE, &speaker_out),
            Some(true)
        );
        assert_eq!(
            next_os_route_overridden_state(ROUTE_REASON_ROUTE_CONFIG_CHANGE, &speaker_out),
            Some(true)
        );
        assert_eq!(
            next_os_route_overridden_state(ROUTE_REASON_NEW_DEVICE_AVAILABLE, &irig_out),
            Some(false)
        );
        assert!(!should_auto_select_usb_input_on_enumerate(
            &mic_in, false, true
        ));
        assert!(should_auto_select_usb_input_on_enumerate(
            &mic_in, false, false
        ));
        assert!(!should_auto_select_usb_input_on_enumerate(
            &mic_in, true, false
        ));
    }

    #[test]
    fn describes_all_apple_route_change_reasons() {
        assert_eq!(
            describe_ios_route_change_reason(ROUTE_REASON_UNKNOWN),
            "unknown"
        );
        assert_eq!(
            describe_ios_route_change_reason(ROUTE_REASON_NEW_DEVICE_AVAILABLE),
            "new-device-available"
        );
        assert_eq!(
            describe_ios_route_change_reason(ROUTE_REASON_OLD_DEVICE_UNAVAILABLE),
            "old-device-unavailable"
        );
        assert_eq!(
            describe_ios_route_change_reason(ROUTE_REASON_CATEGORY_CHANGE),
            "category-change"
        );
        assert_eq!(
            describe_ios_route_change_reason(ROUTE_REASON_OVERRIDE),
            "override"
        );
        assert_eq!(
            describe_ios_route_change_reason(ROUTE_REASON_WAKE_FROM_SLEEP),
            "wake-from-sleep"
        );
        assert_eq!(
            describe_ios_route_change_reason(ROUTE_REASON_NO_SUITABLE_ROUTE),
            "no-suitable-route-for-category"
        );
        assert_eq!(
            describe_ios_route_change_reason(ROUTE_REASON_ROUTE_CONFIG_CHANGE),
            "route-configuration-change"
        );
        assert_eq!(describe_ios_route_change_reason(99), "unknown");
    }
}
