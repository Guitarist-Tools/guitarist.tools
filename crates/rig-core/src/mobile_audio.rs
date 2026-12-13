//! Mobile low-latency audio session configuration and USB interface routing for iOS & Android.
//!
//! On iOS, `cpal` uses `RemoteIO` over the shared `AVAudioSession`. Without explicit session
//! configuration, iOS defaults to voice processing (AGC + high-pass filter) and ~21 ms buffers,
//! which degrades guitar/bass pitch detection and adds perceptible latency. This module puts
//! `AVAudioSession` into `PlayAndRecord` + `Measurement` mode with 64–128 frame I/O buffer
//! duration, enumerates connected USB-C / Lightning amp modelers & audio interfaces via
//! `availableInputs()`, and exposes real hardware latency telemetry.

use crate::device_catalog::{AudioDeviceCatalog, CatalogAudioDevice};
use crate::devices::{is_fractal_device, is_guitar_interface_or_modeler};
pub use crate::mobile_audio_route::{
    AUDIO_ROUTE_CHANGED_EVENT, AudioRouteChangeEvent, IosRouteObserverGuard,
    build_ios_route_change_event, describe_ios_route_change_reason,
    install_ios_route_change_observer, is_ios_os_route_overridden, reconcile_ios_output_selection,
    set_ios_os_route_overridden, should_auto_select_usb_input_on_enumerate,
};

/// Parameters used to configure the mobile OS audio session before opening `cpal` streams.
#[derive(Debug, Clone, Copy)]
pub struct MobileAudioSessionConfig<'a> {
    pub preferred_input_name: Option<&'a str>,
    pub sample_rate: u32,
    pub buffer_frames: u32,
}

/// Active mobile audio session telemetry queried from the OS audio layer.
#[derive(Debug, Clone, Default)]
pub struct MobileSessionTelemetry {
    pub sample_rate: u32,
    pub io_buffer_frames: u32,
    pub input_latency_frames: u32,
    pub output_latency_frames: u32,
    pub input_channels: u16,
    pub output_channels: u16,
    pub active_input_name: String,
    pub active_output_name: String,
    pub is_usb_audio: bool,
    pub output_is_headphones: bool,
}

/// Computes the preferred `AVAudioSession` I/O buffer duration in seconds for a frame target.
///
/// Allows down to 16 frames (~0.33 ms at 48 kHz); iOS automatically rounds up to the active
/// route's hardware minimum (typically 32–64 frames on modern iPhones & USB interfaces).
pub fn preferred_io_buffer_duration_secs(buffer_frames: u32, sample_rate: u32) -> f64 {
    let clamped_frames = f64::from(buffer_frames.clamp(16, 1024));
    let sr = f64::from(sample_rate.clamp(44_100, 96_000));
    (clamped_frames / sr).clamp(0.000_33, 0.025)
}

/// Converts a hardware latency duration in seconds into integer frames at `sample_rate`.
pub fn secs_to_frames(secs: f64, sample_rate: u32) -> u32 {
    if !secs.is_finite() || secs <= 0.0 {
        return 0;
    }
    (secs * f64::from(sample_rate.max(1))).round() as u32
}

/// Classifies whether an iOS `AVAudioSessionPort` type string represents external pro/USB audio.
pub fn is_ios_external_interface_port(port_type: &str) -> bool {
    let lower = port_type.to_ascii_lowercase();
    lower.contains("usb")
        || lower.contains("thunderbolt")
        || lower.contains("firewire")
        || lower.contains("linein")
        || lower.contains("lineout")
        || lower.contains("pci")
        || lower.contains("avb")
}

/// Classifies whether an iOS output `AVAudioSessionPort` type is isolated from the built-in mic
/// (headphones, headset, Bluetooth, USB interface, or line-out) so live rig output is feedback-safe.
pub fn is_ios_headphones_output_port(port_type: &str) -> bool {
    let lower = port_type.to_ascii_lowercase();
    lower.contains("headphone")
        || lower.contains("headset")
        || lower.contains("bluetooth")
        || is_ios_external_interface_port(&lower)
}

/// Raw iOS audio route port descriptor decoupled from Objective-C for pure unit testing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IosRoutePort {
    pub uid: String,
    pub port_name: String,
    pub port_type: String,
    pub channels: u16,
    pub is_active: bool,
}

/// Builds a normalized `AudioDeviceCatalog` from iOS `AVAudioSession` input/output ports.
pub fn build_ios_port_catalog(
    input_ports: &[IosRoutePort],
    output_ports: &[IosRoutePort],
) -> AudioDeviceCatalog {
    let output_names: std::collections::HashSet<String> = output_ports
        .iter()
        .map(|p| p.port_name.to_ascii_lowercase())
        .collect();
    let input_names: std::collections::HashSet<String> = input_ports
        .iter()
        .map(|p| p.port_name.to_ascii_lowercase())
        .collect();

    let usb_input_name = input_ports
        .iter()
        .find(|p| {
            p.is_active
                && (is_ios_external_interface_port(&p.port_type)
                    || is_guitar_interface_or_modeler(&p.port_name))
        })
        .map(|p| p.port_name.as_str());

    let inputs = map_ios_ports(input_ports, "input", &output_names, None);
    let outputs = map_ios_ports(output_ports, "output", &input_names, usb_input_name);

    let recommended_input = pick_ios_recommended_input(&inputs);
    let recommended_output = pick_ios_recommended_output(&outputs);

    AudioDeviceCatalog {
        driver_backend: "CoreAudio (iOS)".to_string(),
        inputs,
        outputs,
        recommended_input,
        recommended_output,
    }
}

fn map_ios_ports(
    ports: &[IosRoutePort],
    side_direction: &str,
    other_side_names: &std::collections::HashSet<String>,
    paired_usb_input_name: Option<&str>,
) -> Vec<CatalogAudioDevice> {
    let mut devices = Vec::with_capacity(ports.len());
    for port in ports {
        let lower = port.port_name.to_ascii_lowercase();
        let is_generic_usb_headphones = side_direction == "output"
            && paired_usb_input_name.is_some()
            && port.port_type.eq_ignore_ascii_case("headphones");
        let display_name =
            if is_generic_usb_headphones && let Some(usb_name) = paired_usb_input_name {
                format!("{usb_name} (USB Output)")
            } else {
                port.port_name.clone()
            };
        let direction = if other_side_names.contains(&lower) || is_generic_usb_headphones {
            "duplex"
        } else {
            side_direction
        };
        let is_usb_or_line =
            is_ios_external_interface_port(&port.port_type) || is_generic_usb_headphones;
        let is_fractal = is_fractal_device(&port.port_name)
            || (is_generic_usb_headphones && paired_usb_input_name.is_some_and(is_fractal_device));
        let is_audio_interface = is_usb_or_line || is_guitar_interface_or_modeler(&port.port_name);
        devices.push(CatalogAudioDevice {
            name: port.port_name.clone(),
            display_name,
            backend: "CoreAudio (iOS)".to_string(),
            direction: direction.to_string(),
            is_virtual: false,
            is_advanced: false,
            raw_id: Some(port.uid.clone()),
            channels: port.channels.max(1),
            is_default: port.is_active,
            is_audio_interface,
            is_fractal,
        });
    }
    devices.sort_by(|a, b| {
        if side_direction == "output" {
            b.is_default
                .cmp(&a.is_default)
                .then_with(|| b.is_audio_interface.cmp(&a.is_audio_interface))
                .then_with(|| a.display_name.cmp(&b.display_name))
        } else {
            b.is_audio_interface
                .cmp(&a.is_audio_interface)
                .then_with(|| b.is_default.cmp(&a.is_default))
                .then_with(|| a.display_name.cmp(&b.display_name))
        }
    });
    devices
}

/// Classifies whether an iOS input port represents a dedicated external USB/pro audio interface
/// or known guitar amp modeler.
pub fn is_ios_guitar_interface_port(port_type: &str, port_name: &str) -> bool {
    is_ios_external_interface_port(port_type) || is_guitar_interface_or_modeler(port_name)
}

/// Chooses the best iOS `availableInputs` port index for `setPreferredInput`.
///
/// Priority:
/// 1. Explicit `requested` match by `port_name` or `uid`.
/// 2. Connected USB-C / Lightning audio interface or guitar amp modeler (even if `requested`
///    pointed at a stale/unplugged device).
/// 3. External wired headset input (e.g. analog 3.5 mm TRRS guitar adapter) over built-in mic.
pub fn choose_ios_preferred_input_index(
    ports: &[IosRoutePort],
    requested: Option<&str>,
) -> Option<usize> {
    let requested_trimmed = requested.map(str::trim).filter(|s| !s.is_empty());

    if let Some(req) = requested_trimmed
        && let Some(idx) = ports
            .iter()
            .position(|p| p.port_name == req || p.uid == req)
    {
        return Some(idx);
    }

    if let Some(idx) = ports
        .iter()
        .position(|p| is_ios_guitar_interface_port(&p.port_type, &p.port_name))
    {
        return Some(idx);
    }

    ports
        .iter()
        .position(|p| p.port_type.to_ascii_lowercase().contains("headset"))
}

fn pick_ios_recommended_input(devices: &[CatalogAudioDevice]) -> Option<String> {
    devices
        .iter()
        .find(|d| d.is_audio_interface)
        .or_else(|| devices.iter().find(|d| d.is_default))
        .or_else(|| devices.first())
        .map(|d| d.name.clone())
}

fn pick_ios_recommended_output(devices: &[CatalogAudioDevice]) -> Option<String> {
    devices
        .iter()
        .find(|d| d.is_default)
        .or_else(|| devices.iter().find(|d| d.is_audio_interface))
        .or_else(|| devices.first())
        .map(|d| d.name.clone())
}

#[cfg(target_os = "ios")]
mod ios_session {
    use objc2_avf_audio::{
        AVAudioSession, AVAudioSessionCategoryOptions, AVAudioSessionCategoryPlayAndRecord,
        AVAudioSessionCategoryRecord, AVAudioSessionModeDefault, AVAudioSessionModeMeasurement,
        AVAudioSessionPortDescription,
    };

    use super::{
        AudioDeviceCatalog, IosRoutePort, MobileAudioSessionConfig, MobileSessionTelemetry,
        build_ios_port_catalog, choose_ios_preferred_input_index, is_ios_guitar_interface_port,
        is_ios_headphones_output_port, is_ios_os_route_overridden,
        preferred_io_buffer_duration_secs, secs_to_frames, set_ios_os_route_overridden,
        should_auto_select_usb_input_on_enumerate,
    };

    fn port_to_descriptor(port: &AVAudioSessionPortDescription, is_active: bool) -> IosRoutePort {
        // SAFETY: `AVAudioSessionPortDescription` getters return retained Objective-C strings/arrays.
        unsafe {
            let port_name = port.portName().to_string();
            let port_type = port.portType().to_string();
            let uid = port.UID().to_string();
            let channels = port
                .channels()
                .map_or(1, |arr| arr.count().clamp(1, usize::from(u16::MAX)) as u16);
            IosRoutePort {
                uid,
                port_name,
                port_type,
                channels,
                is_active,
            }
        }
    }

    fn play_and_record_options() -> AVAudioSessionCategoryOptions {
        // Include `DefaultToSpeaker` so speaker playback stays full-volume when no USB/headphones
        // are attached, `AllowBluetoothA2DP` for wireless headphones, and `MixWithOthers` so
        // native `RemoteIO` streams and WKWebView Web Audio play simultaneously without
        // interrupting each other's AudioContext.
        AVAudioSessionCategoryOptions::DefaultToSpeaker
            | AVAudioSessionCategoryOptions::AllowBluetoothA2DP
            | AVAudioSessionCategoryOptions::MixWithOthers
    }

    /// Ensures the iOS audio session is in a record-capable category (`PlayAndRecord`) and active
    /// without downgrading an already-running `PlayAndRecord` + `Measurement` session or firing
    /// spurious `AVAudioSessionRouteChangeNotification` events when already active.
    unsafe fn ensure_record_capable_session(session: &AVAudioSession) -> Result<(), String> {
        // SAFETY: Reading `AVAudioSession.category` and setting category/active are thread-safe
        // AVFAudio APIs.
        unsafe {
            let current_category = session.category().to_string();
            let play_and_record = AVAudioSessionCategoryPlayAndRecord
                .ok_or_else(|| "AVAudioSessionCategoryPlayAndRecord unavailable".to_string())?;
            let record_name = AVAudioSessionCategoryRecord.map(|c| c.to_string());
            let already_record_capable = current_category == play_and_record.to_string()
                || record_name.as_deref() == Some(current_category.as_str());

            if !already_record_capable {
                let mode = AVAudioSessionModeDefault
                    .ok_or_else(|| "AVAudioSessionModeDefault unavailable".to_string())?;
                if let Err(first_err) = session.setCategory_mode_options_error(
                    play_and_record,
                    mode,
                    play_and_record_options(),
                ) {
                    let fallback_opts = AVAudioSessionCategoryOptions::DefaultToSpeaker
                        | AVAudioSessionCategoryOptions::MixWithOthers;
                    session
                        .setCategory_mode_options_error(play_and_record, mode, fallback_opts)
                        .map_err(|e| {
                            format!(
                                "Failed to set iOS PlayAndRecord AVAudioSession ({first_err}; fallback: {e})"
                            )
                        })?;
                }
            }

            let needs_activation = !already_record_capable
                || session
                    .availableInputs()
                    .is_none_or(|inputs| inputs.count() == 0);
            if needs_activation {
                session
                    .setActive_error(true)
                    .map_err(|e| format!("Failed to activate iOS AVAudioSession: {e}"))?;
            }
            Ok(())
        }
    }

    pub fn configure_playback() -> Result<(), String> {
        // SAFETY: `AVAudioSession::sharedInstance` and category setters are thread-safe AVFAudio APIs.
        // We configure `PlayAndRecord` (in `Default` mode, with `DefaultToSpeaker` + `MixWithOthers`)
        // instead of output-only `Playback` so iOS enumerates plugged-in USB audio interfaces (like
        // iRig USB / amp modelers) in `availableInputs()` immediately at launch while still playing
        // Web Audio through the bottom speaker even when the mute switch is on.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            ensure_record_capable_session(&session)?;
            select_preferred_input(&session, None);
            // Prime the hardware clock at 48 kHz and a low buffer duration from launch so
            // activating Measurement mode later never inherits a 1024-frame (21.3 ms) default lock.
            let _ = session.setPreferredSampleRate_error(48_000.0);
            let _ = session
                .setPreferredIOBufferDuration_error(preferred_io_buffer_duration_secs(64, 48_000));
            Ok(())
        }
    }

    pub fn configure(cfg: MobileAudioSessionConfig<'_>) -> Result<MobileSessionTelemetry, String> {
        // SAFETY: `AVAudioSession::sharedInstance` and its configuration setters are thread-safe
        // Apple AVFAudio APIs returning typed `Result<(), Retained<NSError>>`.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            let category = AVAudioSessionCategoryPlayAndRecord
                .ok_or_else(|| "AVAudioSessionCategoryPlayAndRecord unavailable".to_string())?;
            let mode = AVAudioSessionModeMeasurement
                .ok_or_else(|| "AVAudioSessionModeMeasurement unavailable".to_string())?;
            let desired_opts = play_and_record_options();
            let already_configured = session.category().to_string() == category.to_string()
                && session.mode().to_string() == mode.to_string()
                && session.categoryOptions() == desired_opts;

            if !already_configured {
                // Release any stale startup session lock before switching category/mode;
                // safely ignored if another client is actively playing.
                let _ = session.setActive_error(false);

                if session
                    .setCategory_mode_options_error(category, mode, desired_opts)
                    .is_err()
                {
                    let fallback_mode = AVAudioSessionModeDefault.unwrap_or(mode);
                    let fallback_opts = AVAudioSessionCategoryOptions::DefaultToSpeaker
                        | AVAudioSessionCategoryOptions::MixWithOthers;
                    session
                        .setCategory_mode_options_error(category, fallback_mode, fallback_opts)
                        .map_err(|e| {
                            format!("Failed to set iOS AVAudioSession category/mode: {e}")
                        })?;
                }

                // Activate BEFORE querying `availableInputs()` / calling `setPreferredInput:` so
                // iOS populates connected USB class-compliant audio inputs (e.g. iRig USB, AM4).
                session
                    .setActive_error(true)
                    .map_err(|e| format!("Failed to activate iOS AVAudioSession: {e}"))?;
            } else if session
                .availableInputs()
                .is_none_or(|inputs| inputs.count() == 0)
            {
                session
                    .setActive_error(true)
                    .map_err(|e| format!("Failed to activate iOS AVAudioSession: {e}"))?;
            }

            if cfg
                .preferred_input_name
                .map(str::trim)
                .is_some_and(|s| !s.is_empty())
            {
                set_ios_os_route_overridden(false);
                select_preferred_input(&session, cfg.preferred_input_name);
            } else if !is_ios_os_route_overridden() {
                select_preferred_input(&session, None);
            }

            // Re-assert preferred rate & I/O buffer only when they actually differ so redundant
            // re-opens never churn `AVAudioSessionRouteChangeNotification`.
            let target_sr = f64::from(cfg.sample_rate.clamp(44_100, 96_000));
            let target_duration =
                preferred_io_buffer_duration_secs(cfg.buffer_frames, cfg.sample_rate);
            if (session.sampleRate() - target_sr).abs() > 1.0 {
                let _ = session.setPreferredSampleRate_error(target_sr);
            }
            if (session.IOBufferDuration() - target_duration).abs() > 0.000_25 {
                let _ = session.setPreferredIOBufferDuration_error(target_duration);
            }

            Ok(read_telemetry(&session))
        }
    }

    pub fn reassert_low_latency_buffer(
        buffer_frames: u32,
        sample_rate: u32,
    ) -> MobileSessionTelemetry {
        // SAFETY: `AVAudioSession::sharedInstance` setters and telemetry getters are thread-safe.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            let target_sr = f64::from(sample_rate.clamp(44_100, 96_000));
            let target_duration = preferred_io_buffer_duration_secs(buffer_frames, sample_rate);
            let _ = session.setPreferredSampleRate_error(target_sr);
            let _ = session.setPreferredIOBufferDuration_error(target_duration);
            read_telemetry(&session)
        }
    }

    unsafe fn select_preferred_input(session: &AVAudioSession, requested: Option<&str>) {
        // SAFETY: Caller guarantees valid, active, record-capable `AVAudioSession` reference.
        let Some(inputs) = (unsafe { session.availableInputs() }) else {
            return;
        };
        let descriptors: Vec<IosRoutePort> = inputs
            .iter()
            .map(|port| port_to_descriptor(&port, false))
            .collect();
        if let Some(target_idx) = choose_ios_preferred_input_index(&descriptors, requested)
            && let Some(port) = inputs.iter().nth(target_idx)
        {
            // Skip redundant `setPreferredInput` calls when the target port is already pinned
            // and active so we don't fire unnecessary `AVAudioSessionRouteChangeNotification`s.
            // SAFETY: Reading `preferredInput`, `currentRoute`, and port `UID` is thread-safe.
            let target_uid = unsafe { port.UID().to_string() };
            let already_preferred = unsafe {
                session
                    .preferredInput()
                    .is_some_and(|cur| cur.UID().to_string() == target_uid)
            };
            let already_active = unsafe {
                session
                    .currentRoute()
                    .inputs()
                    .iter()
                    .any(|cur| cur.UID().to_string() == target_uid)
            };
            if already_preferred && already_active {
                return;
            }
            // SAFETY: Setting preferred input to an element returned by `availableInputs()`.
            let _ = unsafe { session.setPreferredInput_error(Some(&port)) };
        }
    }

    unsafe fn collect_route_ports(
        session: &AVAudioSession,
    ) -> (Vec<IosRoutePort>, Vec<IosRoutePort>) {
        // SAFETY: Reading `currentRoute` and `availableInputs` on `AVAudioSession` is thread-safe.
        unsafe {
            let route = session.currentRoute();
            let active_inputs = route.inputs();
            let active_outputs = route.outputs();

            let active_in_uids: std::collections::HashSet<String> =
                active_inputs.iter().map(|p| p.UID().to_string()).collect();

            let mut in_ports: Vec<IosRoutePort> =
                session.availableInputs().map_or_default(|list| {
                    list.iter()
                        .map(|p| {
                            let uid = p.UID().to_string();
                            let active = active_in_uids.contains(&uid);
                            port_to_descriptor(&p, active)
                        })
                        .collect()
                });

            if in_ports.is_empty() {
                in_ports = active_inputs
                    .iter()
                    .map(|p| port_to_descriptor(&p, true))
                    .collect();
            }

            let out_ports: Vec<IosRoutePort> = active_outputs
                .iter()
                .map(|p| port_to_descriptor(&p, true))
                .collect();

            (in_ports, out_ports)
        }
    }

    pub fn snapshot_ports_read_only() -> (Vec<IosRoutePort>, Vec<IosRoutePort>) {
        // SAFETY: Strictly read-only query of `AVAudioSession::sharedInstance` route ports.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            collect_route_ports(&session)
        }
    }

    pub fn enumerate_ports() -> AudioDeviceCatalog {
        // SAFETY: Reading `AVAudioSession` available inputs and current route is thread-safe.
        unsafe {
            let session = AVAudioSession::sharedInstance();
            // Ensure the session is in `PlayAndRecord` and active so `availableInputs()` includes
            // USB-C / Lightning audio interfaces (in `Playback` category iOS hides USB inputs).
            let _ = ensure_record_capable_session(&session);

            // Auto-select a plugged-in USB interface only before any OS-level route override so
            // switching to iPhone Speakers in Control Center or Settings is never reverted back.
            let initial_route = session.currentRoute();
            let active_inputs: Vec<IosRoutePort> = initial_route
                .inputs()
                .iter()
                .map(|p| port_to_descriptor(&p, true))
                .collect();
            let has_preferred = session.preferredInput().is_some();
            if should_auto_select_usb_input_on_enumerate(
                &active_inputs,
                has_preferred,
                is_ios_os_route_overridden(),
            ) {
                select_preferred_input(&session, None);
            }

            let (in_ports, out_ports) = collect_route_ports(&session);
            build_ios_port_catalog(&in_ports, &out_ports)
        }
    }

    pub fn query_telemetry() -> MobileSessionTelemetry {
        // SAFETY: `AVAudioSession::sharedInstance` property reads are thread-safe.
        unsafe { read_telemetry(&AVAudioSession::sharedInstance()) }
    }

    unsafe fn read_telemetry(session: &AVAudioSession) -> MobileSessionTelemetry {
        // SAFETY: Caller provides a valid `AVAudioSession` reference.
        unsafe {
            let sr = session.sampleRate().round().clamp(8_000.0, 192_000.0) as u32;
            let io_buf = secs_to_frames(session.IOBufferDuration(), sr);
            let in_lat = secs_to_frames(session.inputLatency(), sr);
            let out_lat = secs_to_frames(session.outputLatency(), sr);
            let in_ch = session.inputNumberOfChannels().clamp(0, u16::MAX as isize) as u16;
            let out_ch = session.outputNumberOfChannels().clamp(0, u16::MAX as isize) as u16;

            let route = session.currentRoute();
            let first_in = route.inputs().firstObject();
            let first_out = route.outputs().firstObject();

            let (active_input_name, is_usb_audio) = first_in.map_or_else(
                || ("iOS Audio Input".to_string(), false),
                |p| {
                    let pname = p.portName().to_string();
                    let ptype = p.portType().to_string();
                    let is_ext = is_ios_guitar_interface_port(&ptype, &pname);
                    (pname, is_ext)
                },
            );
            let (active_output_name, output_is_headphones) = first_out.map_or_else(
                || ("iOS Audio Output".to_string(), false),
                |p| {
                    let ptype = p.portType().to_string();
                    (
                        p.portName().to_string(),
                        is_ios_headphones_output_port(&ptype),
                    )
                },
            );

            MobileSessionTelemetry {
                sample_rate: sr,
                io_buffer_frames: io_buf,
                input_latency_frames: in_lat,
                output_latency_frames: out_lat,
                input_channels: in_ch.max(1),
                output_channels: out_ch.max(1),
                active_input_name,
                active_output_name,
                is_usb_audio,
                output_is_headphones,
            }
        }
    }
}

/// Configures the mobile OS audio session for media playback at launch so Web Audio
/// (Audition Riff, Song Stems, Metronome) remains audible even when the hardware silent switch is on.
#[cfg_attr(
    not(target_os = "ios"),
    expect(
        clippy::missing_const_for_fn,
        reason = "calls non-const iOS AVAudioSession FFI on target_os = \"ios\""
    )
)]
pub fn configure_playback_session() -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        ios_session::configure_playback()
    }
    #[cfg(not(target_os = "ios"))]
    {
        Ok(())
    }
}

/// Configures the mobile OS audio session for low-latency instrument I/O before opening streams.
///
/// On iOS this activates `AVAudioSessionCategoryPlayAndRecord` in `Measurement` mode with low
/// I/O buffer duration and prioritizes connected USB-C / Lightning audio interfaces. On other
/// platforms it is a safe no-op.
pub fn configure_low_latency_session(
    cfg: MobileAudioSessionConfig<'_>,
) -> Result<MobileSessionTelemetry, String> {
    #[cfg(target_os = "ios")]
    {
        ios_session::configure(cfg)
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = cfg;
        Ok(MobileSessionTelemetry::default())
    }
}

/// Enumerates iOS `AVAudioSession` hardware ports when running on iOS, or `None` elsewhere.
#[allow(clippy::missing_const_for_fn)]
pub fn enumerate_ios_audio_ports() -> Option<AudioDeviceCatalog> {
    #[cfg(target_os = "ios")]
    {
        Some(ios_session::enumerate_ports())
    }
    #[cfg(not(target_os = "ios"))]
    {
        None
    }
}

/// Strictly read-only snapshot of iOS `AVAudioSession` input/output route ports for notification callbacks.
#[cfg(target_os = "ios")]
pub(crate) fn snapshot_ios_audio_ports_read_only() -> (Vec<IosRoutePort>, Vec<IosRoutePort>) {
    ios_session::snapshot_ports_read_only()
}

/// Queries live hardware latency telemetry from iOS `AVAudioSession`, or `None` elsewhere.
#[allow(clippy::missing_const_for_fn)]
pub fn query_ios_session_telemetry() -> Option<MobileSessionTelemetry> {
    #[cfg(target_os = "ios")]
    {
        Some(ios_session::query_telemetry())
    }
    #[cfg(not(target_os = "ios"))]
    {
        None
    }
}

/// Re-applies the preferred sample rate and low-latency I/O buffer duration after starting a
/// `RemoteIO` `AudioUnit` and returns the fresh post-start iOS `AVAudioSession` telemetry.
#[cfg_attr(
    not(target_os = "ios"),
    expect(
        clippy::missing_const_for_fn,
        reason = "calls non-const iOS AVAudioSession FFI on target_os = \"ios\""
    )
)]
pub fn reassert_ios_low_latency_buffer(
    buffer_frames: u32,
    sample_rate: u32,
) -> Option<MobileSessionTelemetry> {
    #[cfg(target_os = "ios")]
    {
        Some(ios_session::reassert_low_latency_buffer(
            buffer_frames,
            sample_rate,
        ))
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (buffer_frames, sample_rate);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_sub_3ms_buffer_duration_at_48khz() {
        let dur_16 = preferred_io_buffer_duration_secs(16, 48_000);
        let dur_32 = preferred_io_buffer_duration_secs(32, 48_000);
        let dur_64 = preferred_io_buffer_duration_secs(64, 48_000);
        let dur_128 = preferred_io_buffer_duration_secs(128, 48_000);
        assert!((dur_16 - 0.000_333_333).abs() < 1e-5);
        assert!((dur_32 - 0.000_666_667).abs() < 1e-5);
        assert!((dur_64 - 0.001_333_333).abs() < 1e-5);
        assert!((dur_128 - 0.002_666_667).abs() < 1e-5);
    }

    #[test]
    fn prioritizes_usb_audio_amp_modeler_over_builtin_ios_mic() {
        let inputs = vec![
            IosRoutePort {
                uid: "Built-In Microphone".to_string(),
                port_name: "iPhone Microphone".to_string(),
                port_type: "MicrophoneBuiltIn".to_string(),
                channels: 1,
                is_active: false,
            },
            IosRoutePort {
                uid: "USB-HX-STOMP".to_string(),
                port_name: "HX Stomp".to_string(),
                port_type: "USBAudio".to_string(),
                channels: 8,
                is_active: true,
            },
        ];
        let outputs = vec![IosRoutePort {
            uid: "USB-HX-STOMP-OUT".to_string(),
            port_name: "HX Stomp".to_string(),
            port_type: "USBAudio".to_string(),
            channels: 8,
            is_active: true,
        }];

        let catalog = build_ios_port_catalog(&inputs, &outputs);
        assert_eq!(catalog.driver_backend, "CoreAudio (iOS)");
        assert_eq!(catalog.recommended_input.as_deref(), Some("HX Stomp"));
        assert_eq!(catalog.inputs[0].name, "HX Stomp");
        assert!(catalog.inputs[0].is_audio_interface);
        assert_eq!(catalog.inputs[0].direction, "duplex");
    }

    #[test]
    fn detects_ios_headphones_and_usb_outputs_for_feedback_safe_monitoring() {
        assert!(is_ios_headphones_output_port("Headphones"));
        assert!(is_ios_headphones_output_port("BluetoothA2DPOutput"));
        assert!(is_ios_headphones_output_port("USBAudio"));
        assert!(!is_ios_headphones_output_port("Speaker"));
    }

    #[test]
    fn labels_generic_headphones_output_with_connected_usb_interface_name() {
        let inputs = vec![IosRoutePort {
            uid: "USB-AM4".to_string(),
            port_name: "AM4".to_string(),
            port_type: "USBAudio".to_string(),
            channels: 4,
            is_active: true,
        }];
        let outputs = vec![IosRoutePort {
            uid: "Wired-Headphones".to_string(),
            port_name: "Headphones".to_string(),
            port_type: "Headphones".to_string(),
            channels: 2,
            is_active: true,
        }];

        let catalog = build_ios_port_catalog(&inputs, &outputs);
        assert_eq!(catalog.outputs.len(), 1);
        assert_eq!(catalog.outputs[0].name, "Headphones");
        assert_eq!(catalog.outputs[0].display_name, "AM4 (USB Output)");
        assert!(catalog.outputs[0].is_audio_interface);
        assert!(catalog.outputs[0].is_fractal);
        assert_eq!(catalog.outputs[0].direction, "duplex");
    }

    #[test]
    fn does_not_mislabel_bluetooth_headphones_or_inactive_usb_as_usb_output() {
        let bt_inputs = vec![IosRoutePort {
            uid: "USB-AM4".to_string(),
            port_name: "AM4".to_string(),
            port_type: "USBAudio".to_string(),
            channels: 4,
            is_active: true,
        }];
        let bt_outputs = vec![IosRoutePort {
            uid: "BT-HP".to_string(),
            port_name: "Headphones".to_string(),
            port_type: "BluetoothA2DPOutput".to_string(),
            channels: 2,
            is_active: true,
        }];
        let bt_catalog = build_ios_port_catalog(&bt_inputs, &bt_outputs);
        assert_eq!(bt_catalog.outputs[0].display_name, "Headphones");
        assert!(!bt_catalog.outputs[0].is_fractal);

        let inactive_inputs = vec![IosRoutePort {
            uid: "USB-AM4".to_string(),
            port_name: "AM4".to_string(),
            port_type: "USBAudio".to_string(),
            channels: 4,
            is_active: false,
        }];
        let wired_outputs = vec![IosRoutePort {
            uid: "Wired-HP".to_string(),
            port_name: "Headphones".to_string(),
            port_type: "Headphones".to_string(),
            channels: 2,
            is_active: true,
        }];
        let wired_catalog = build_ios_port_catalog(&inactive_inputs, &wired_outputs);
        assert_eq!(wired_catalog.outputs[0].display_name, "Headphones");
        assert!(!wired_catalog.outputs[0].is_fractal);
    }

    #[test]
    fn chooses_irig_usb_over_iphone_mic_even_when_requested_device_is_stale() {
        let ports = vec![
            IosRoutePort {
                uid: "Built-In Microphone".to_string(),
                port_name: "iPhone Microphone".to_string(),
                port_type: "MicrophoneBuiltIn".to_string(),
                channels: 1,
                is_active: true,
            },
            IosRoutePort {
                uid: "USB-IRIG-01".to_string(),
                port_name: "iRig USB".to_string(),
                port_type: "USBAudio".to_string(),
                channels: 1,
                is_active: false,
            },
        ];

        assert_eq!(choose_ios_preferred_input_index(&ports, None), Some(1));
        assert_eq!(
            choose_ios_preferred_input_index(&ports, Some("MacBook Pro Microphone")),
            Some(1)
        );
        assert_eq!(
            choose_ios_preferred_input_index(&ports, Some("iPhone Microphone")),
            Some(0)
        );
        assert!(is_ios_guitar_interface_port("USBAudio", "iRig USB"));
        assert!(is_ios_guitar_interface_port("UnknownPort", "iRig USB"));
        assert!(!is_ios_guitar_interface_port(
            "MicrophoneBuiltIn",
            "iPhone Microphone"
        ));
    }

    #[test]
    fn prefers_wired_headset_adapter_when_no_usb_interface_present() {
        let ports = vec![
            IosRoutePort {
                uid: "Built-In Microphone".to_string(),
                port_name: "iPhone Microphone".to_string(),
                port_type: "MicrophoneBuiltIn".to_string(),
                channels: 1,
                is_active: false,
            },
            IosRoutePort {
                uid: "Headset-Mic".to_string(),
                port_name: "Headset Microphone".to_string(),
                port_type: "MicrophoneHeadset".to_string(),
                channels: 1,
                is_active: true,
            },
        ];

        assert_eq!(choose_ios_preferred_input_index(&ports, None), Some(1));
    }
}
