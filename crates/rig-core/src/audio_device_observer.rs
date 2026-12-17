//! Native OS audio hardware hot-plug observer for desktop platforms.
//!
//! On macOS, registers CoreAudio HAL property listeners on `kAudioObjectSystemObject` for
//! `kAudioHardwarePropertyDevices`, `kAudioHardwarePropertyDefaultInputDevice`, and
//! `kAudioHardwarePropertyDefaultOutputDevice`. Notifications are debounced off the HAL thread
//! and filtered against the last emitted [`AudioDeviceCatalog`] so internal private aggregate
//! devices never cause redundant UI churn, while newly plugged-in USB cables/interfaces appear
//! immediately in Rig Builder and Settings without leaving the page.

use crate::device_catalog::AudioDeviceCatalog;

/// Canonical Tauri event emitted on desktop whenever the OS audio device list changes.
pub const AUDIO_DEVICES_CHANGED_EVENT: &str = "audio:devices-changed";

/// Returns `true` when two enumerated catalogs differ in user-visible devices, channel counts,
/// directions, or OS defaults.
#[must_use]
pub fn catalogs_differ(a: &AudioDeviceCatalog, b: &AudioDeviceCatalog) -> bool {
    a.inputs != b.inputs
        || a.outputs != b.outputs
        || a.recommended_input != b.recommended_input
        || a.recommended_output != b.recommended_output
}

/// RAII handle keeping the desktop OS audio device observer alive until app exit.
#[cfg(target_os = "macos")]
pub struct AudioDeviceObserverGuard {
    _inner: macos::MacosDeviceObserverGuard,
}

/// No-op guard on non-macOS targets (iOS uses `IosRouteObserverGuard`).
#[cfg(not(target_os = "macos"))]
pub struct AudioDeviceObserverGuard;

/// Installs a native OS audio device hot-plug observer and invokes `on_change` with the refreshed
/// [`AudioDeviceCatalog`] whenever the connected audio hardware changes.
pub fn install_audio_device_observer<F>(on_change: F) -> Option<AudioDeviceObserverGuard>
where
    F: Fn(AudioDeviceCatalog) + Send + Sync + 'static,
{
    #[cfg(target_os = "macos")]
    {
        macos::install(on_change).map(|guard| AudioDeviceObserverGuard { _inner: guard })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = on_change;
        None
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::c_void;
    use std::ptr::null_mut;
    use std::thread::{self, JoinHandle};
    use std::time::Duration;

    use coreaudio_sys::{
        AudioObjectAddPropertyListener, AudioObjectID, AudioObjectPropertyAddress,
        AudioObjectRemovePropertyListener, OSStatus, kAudioHardwarePropertyDefaultInputDevice,
        kAudioHardwarePropertyDefaultOutputDevice, kAudioHardwarePropertyDevices,
        kAudioObjectPropertyElementMaster, kAudioObjectPropertyScopeGlobal,
        kAudioObjectSystemObject,
    };
    use crossbeam_channel::{RecvTimeoutError, Sender, bounded};

    use super::catalogs_differ;
    use crate::device_catalog::{AudioDeviceCatalog, enumerate_audio_devices};

    const DEBOUNCE_WINDOW: Duration = Duration::from_millis(220);

    const WATCHED_SELECTORS: [u32; 3] = [
        kAudioHardwarePropertyDevices,
        kAudioHardwarePropertyDefaultInputDevice,
        kAudioHardwarePropertyDefaultOutputDevice,
    ];

    #[derive(Clone, Copy)]
    enum ObserverSignal {
        Changed,
        Shutdown,
    }

    const fn system_addr(selector: u32) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress {
            mSelector: selector,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMaster,
        }
    }

    unsafe extern "C" fn system_devices_listener(
        _object_id: AudioObjectID,
        _num_addresses: u32,
        _addresses: *const AudioObjectPropertyAddress,
        client_data: *mut c_void,
    ) -> OSStatus {
        if client_data.is_null() {
            return 0;
        }
        // SAFETY: `client_data` points to a heap-allocated `Sender<ObserverSignal>` kept alive
        // until `MacosDeviceObserverGuard::drop` removes all CoreAudio property listeners.
        let tx = unsafe { &*client_data.cast::<Sender<ObserverSignal>>() };
        let _ = tx.try_send(ObserverSignal::Changed);
        0
    }

    pub struct MacosDeviceObserverGuard {
        registered_selectors: Vec<u32>,
        listener_ctx: *mut Sender<ObserverSignal>,
        tx: Option<Sender<ObserverSignal>>,
        worker: Option<JoinHandle<()>>,
    }

    // SAFETY: `listener_ctx` is only dereferenced by CoreAudio's callback thread (calling
    // thread-safe `Sender::try_send`) and reclaimed strictly after removing all listeners in `Drop`.
    unsafe impl Send for MacosDeviceObserverGuard {}
    // SAFETY: `MacosDeviceObserverGuard` exposes no `&self` interior mutation; it is held for app
    // lifetime and cleaned up exclusively in `Drop`.
    unsafe impl Sync for MacosDeviceObserverGuard {}

    impl Drop for MacosDeviceObserverGuard {
        fn drop(&mut self) {
            if !self.listener_ctx.is_null() {
                // Remove all CoreAudio listeners BEFORE reclaiming `listener_ctx`.
                for &selector in &self.registered_selectors {
                    let prop = system_addr(selector);
                    // SAFETY: Matches the exact `(object, prop, listener, client_data)` registered in `install`.
                    unsafe {
                        let _ = AudioObjectRemovePropertyListener(
                            kAudioObjectSystemObject,
                            &raw const prop,
                            Some(system_devices_listener),
                            self.listener_ctx.cast(),
                        );
                    }
                }
                // SAFETY: All listeners referencing `listener_ctx` have been unregistered above.
                unsafe {
                    drop(Box::from_raw(self.listener_ctx));
                }
                self.listener_ctx = null_mut();
            }
            if let Some(tx) = self.tx.take() {
                let _ = tx.try_send(ObserverSignal::Shutdown);
                drop(tx);
            }
            if let Some(handle) = self.worker.take() {
                let _ = handle.join();
            }
        }
    }

    pub fn install<F>(on_change: F) -> Option<MacosDeviceObserverGuard>
    where
        F: Fn(AudioDeviceCatalog) + Send + Sync + 'static,
    {
        let (tx, rx) = bounded::<ObserverSignal>(8);
        let listener_ctx = Box::into_raw(Box::new(tx.clone()));
        let mut registered_selectors = Vec::with_capacity(WATCHED_SELECTORS.len());

        for selector in WATCHED_SELECTORS {
            let prop = system_addr(selector);
            // SAFETY: `prop` is valid, `system_devices_listener` is a valid C callback, and
            // `listener_ctx` stays valid until `Drop` removes every registered listener.
            let status = unsafe {
                AudioObjectAddPropertyListener(
                    kAudioObjectSystemObject,
                    &raw const prop,
                    Some(system_devices_listener),
                    listener_ctx.cast(),
                )
            };
            if status == 0 {
                registered_selectors.push(selector);
            }
        }

        if registered_selectors.is_empty() {
            // SAFETY: No listener was registered, so no callback holds `listener_ctx`.
            unsafe {
                drop(Box::from_raw(listener_ctx));
            }
            return None;
        }

        let worker = thread::Builder::new()
            .name("audio-device-observer".into())
            .spawn(move || {
                let mut last_catalog = enumerate_audio_devices();
                while let Ok(signal) = rx.recv() {
                    if matches!(signal, ObserverSignal::Shutdown) {
                        return;
                    }
                    // Coalesce burst notifications emitted when a USB audio cable attaches/detaches.
                    loop {
                        match rx.recv_timeout(DEBOUNCE_WINDOW) {
                            Ok(ObserverSignal::Shutdown) | Err(RecvTimeoutError::Disconnected) => {
                                return;
                            }
                            Ok(ObserverSignal::Changed) => {}
                            Err(RecvTimeoutError::Timeout) => break,
                        }
                    }
                    let next_catalog = enumerate_audio_devices();
                    if catalogs_differ(&last_catalog, &next_catalog) {
                        last_catalog = next_catalog.clone();
                        on_change(next_catalog);
                    }
                }
            })
            .ok();

        let Some(worker) = worker else {
            let guard = MacosDeviceObserverGuard {
                registered_selectors,
                listener_ctx,
                tx: Some(tx),
                worker: None,
            };
            drop(guard);
            return None;
        };

        Some(MacosDeviceObserverGuard {
            registered_selectors,
            listener_ctx,
            tx: Some(tx),
            worker: Some(worker),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device_catalog::CatalogAudioDevice;

    fn sample_device(name: &str, is_default: bool) -> CatalogAudioDevice {
        CatalogAudioDevice {
            name: name.into(),
            display_name: name.into(),
            backend: "CoreAudio".into(),
            direction: "duplex".into(),
            is_virtual: false,
            is_advanced: false,
            raw_id: None,
            channels: 2,
            is_default,
            is_audio_interface: true,
            is_fractal: false,
        }
    }

    fn sample_catalog(inputs: Vec<CatalogAudioDevice>) -> AudioDeviceCatalog {
        AudioDeviceCatalog {
            driver_backend: "CoreAudio".into(),
            recommended_input: inputs.first().map(|d| d.name.clone()),
            recommended_output: Some("MacBook Pro Speakers".into()),
            inputs,
            outputs: vec![sample_device("MacBook Pro Speakers", true)],
        }
    }

    #[test]
    fn catalogs_differ_detects_hot_plug_and_ignores_identical_snapshots() {
        let before = sample_catalog(vec![sample_device("MacBook Pro Microphone", true)]);
        let same = before.clone();
        assert!(!catalogs_differ(&before, &same));

        let after_plug = sample_catalog(vec![
            sample_device("iRig USB", false),
            sample_device("MacBook Pro Microphone", true),
        ]);
        assert!(catalogs_differ(&before, &after_plug));
    }
}
