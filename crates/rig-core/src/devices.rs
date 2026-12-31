use cpal::traits::DeviceTrait;
use cpal::{BufferSize, SampleFormat, StreamConfig, SupportedBufferSize};

use crate::device_catalog::{
    alsa_pcm_rank, device_selection_id, enumerate_audio_devices, is_alsa_advanced_only_pcm,
};

const FRACTAL_KEYWORDS: &[&str] = &["FRACTAL", "AXE-FX", "AM4", "FM3", "FM9"];

const AUDIO_INTERFACE_KEYWORDS: &[&str] = &[
    // Amp modelers & multi-FX
    "FRACTAL",
    "AXE-FX",
    "AM4",
    "FM3",
    "FM9",
    "HELIX",
    "HX STOMP",
    "POD GO",
    "LINE 6",
    "QUAD CORTEX",
    "NANO CORTEX",
    "NEURAL DSP",
    "KEMPER",
    "TONEX",
    "AXE I/O",
    "KATANA",
    "GT-1000",
    "GX-100",
    "BOSS",
    "TONE MASTER",
    "HEADRUSH",
    "AMPERO",
    "MOOER",
    "SPARK",
    "THR10",
    "THR30",
    "TWO NOTES",
    // Dedicated USB / Thunderbolt audio interfaces
    "SCARLETT",
    "CLARETT",
    "VOCASTER",
    "SAFFIRE",
    "REDNET",
    "ITRACK",
    "FOCUSRITE",
    "VOLT",
    "APOLLO",
    "UNIVERSAL AUDIO",
    "AUDIENT",
    "EVO 4",
    "EVO 8",
    "EVO 16",
    "SSL 2",
    "SSL 12",
    "SSL 18",
    "BIG SIX",
    "SOLID STATE LOGIC",
    "DARKGLASS",
    "ANAGRAM",
    "PRESONUS",
    "AUDIOBOX",
    "QUANTUM",
    "MOTU",
    "ULTRALITE",
    "STEINBERG",
    "UR22",
    "UR44",
    "BEHRINGER",
    "UMC",
    "U-PHORIA",
    "BABYFACE",
    "FIREFACE",
    "RME",
    "MINIFUSE",
    "ARTURIA",
    "APOGEE",
    "KOMPLETE AUDIO",
    "M-AUDIO",
    "M-TRACK",
    "ANTELOPE",
    "ZOOM U-",
    "LIVETRAK",
    "TASCAM",
    "ROLAND RUBIX",
    "OCTA-CAPTURE",
    // Mobile USB-C / Lightning guitar interfaces & compact modelers
    "IRIG",
    "IK MULTIMEDIA",
    "APOGEE JAM",
    "POSITIVE GRID",
    "RIFF",
    "VALETON",
    "GP-200",
    "GP-100",
    "NUX",
    "MIGHTY",
    "HOTONE",
    "TC-HELICON",
    "GO GUITAR",
    "SONIC PORT",
    "STRYMON",
    "IRIDIUM",
    "EVENTIDE",
    "BLACKSTAR",
    "LEWITT",
    "ALLEN & HEATH",
    "SOUNDCRAFT",
    "MACKIE",
    "METRIC HALO",
    "PRISM SOUND",
    "MERGING",
    "ANUBIS",
];

const AUDIO_INTERFACE_WORD_TOKENS: &[&str] = &["SSL", "ID4", "ID14", "ID24", "ID44"];

const OPEN_MICROPHONE_KEYWORDS: &[&str] = &[
    "MICROPHONE",
    "WEBCAM",
    "CAMERA",
    "FACETIME",
    "HEADSET",
    "AIRPODS",
    "EARPODS",
    "YETI",
    "SNOWBALL",
    "PODMIC",
    "WIRELESS CONTROLLER",
    "DUALSENSE",
    "DUALSHOCK",
];

fn has_ascii_word_token(upper: &str, token: &str) -> bool {
    upper
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|part| part == token)
}

pub fn is_fractal_device(name: &str) -> bool {
    let upper = name.to_uppercase();
    FRACTAL_KEYWORDS.iter().any(|kw| upper.contains(kw))
}

/// Returns true for known guitar amp modelers, mixers, and dedicated USB/Thunderbolt audio interfaces.
pub fn is_guitar_interface_or_modeler(name: &str) -> bool {
    let upper = name.to_uppercase();
    AUDIO_INTERFACE_KEYWORDS.iter().any(|kw| upper.contains(kw))
        || AUDIO_INTERFACE_WORD_TOKENS
            .iter()
            .any(|tok| has_ascii_word_token(&upper, tok))
}

/// Returns true when a device name clearly identifies an open room/headset/webcam microphone or game controller.
pub fn is_likely_open_microphone_name(name: &str) -> bool {
    let upper = name.to_uppercase();
    OPEN_MICROPHONE_KEYWORDS.iter().any(|kw| upper.contains(kw))
        || has_ascii_word_token(&upper, "MIC")
}

/// Classifies an input device using its display name, manufacturer metadata, and bus transport.
pub fn is_audio_interface_metadata(
    name: &str,
    manufacturer: Option<&str>,
    is_external_bus: bool,
) -> bool {
    if is_guitar_interface_or_modeler(name)
        || manufacturer.is_some_and(is_guitar_interface_or_modeler)
    {
        return true;
    }
    is_external_bus && !is_likely_open_microphone_name(name)
}

/// Classifies a `cpal::Device` as a direct audio interface/mixer/modeler rather than an open mic.
pub fn is_cpal_input_audio_interface(device: &cpal::Device, fallback_name: &str) -> bool {
    if is_guitar_interface_or_modeler(fallback_name) {
        return true;
    }
    let Ok(desc) = device.description() else {
        return false;
    };
    if is_guitar_interface_or_modeler(desc.name())
        || desc
            .manufacturer()
            .is_some_and(is_guitar_interface_or_modeler)
    {
        return true;
    }
    let is_external_bus = matches!(
        desc.interface_type(),
        cpal::InterfaceType::Usb | cpal::InterfaceType::FireWire | cpal::InterfaceType::Pci
    );
    is_external_bus
        && !is_likely_open_microphone_name(desc.name())
        && !is_likely_open_microphone_name(fallback_name)
}

#[derive(Debug, Clone, Copy)]
struct SelectableDevice<'a> {
    desc_name: &'a str,
    driver_id: Option<&'a str>,
}

fn candidate_pcm_rank(candidate: &SelectableDevice<'_>, use_linux_alsa_rules: bool) -> u8 {
    if !use_linux_alsa_rules {
        return 0;
    }
    candidate.driver_id.map_or(40, alsa_pcm_rank)
}

fn candidate_is_advanced_only(
    candidate: &SelectableDevice<'_>,
    use_linux_alsa_rules: bool,
) -> bool {
    use_linux_alsa_rules && candidate.driver_id.is_some_and(is_alsa_advanced_only_pcm)
}

fn select_device_index(
    candidates: &[SelectableDevice<'_>],
    requested_name: Option<&str>,
    fallback_idx: Option<usize>,
    use_linux_alsa_rules: bool,
) -> Option<usize> {
    if let Some(raw_req) = requested_name {
        let req = raw_req.trim();
        if !req.is_empty() {
            // 1. On Linux ALSA, match by exact unique PCM ID (`desc.driver()` / `dev.id()`) first.
            if use_linux_alsa_rules
                && let Some(idx) = candidates.iter().position(|c| c.driver_id == Some(req))
            {
                return Some(idx);
            }
            // 2. Match by OS display name (`desc.name()`). On Linux ALSA where multiple PCM aliases
            //    share an identical line-1 description, break ties by preferring the cleanest PCM rank.
            if let Some(idx) = candidates
                .iter()
                .enumerate()
                .filter(|(_, c)| c.desc_name == req)
                .min_by_key(|(_, c)| candidate_pcm_rank(c, use_linux_alsa_rules))
                .map(|(i, _)| i)
            {
                return Some(idx);
            }
        }
    }

    // Prefer any connected guitar amp modeler or dedicated USB audio interface over built-in I/O,
    // skipping advanced-only ALSA aliases (`surround*`, `usbstream`, `null`) on Linux.
    if let Some(idx) = candidates
        .iter()
        .enumerate()
        .filter(|(_, c)| !candidate_is_advanced_only(c, use_linux_alsa_rules))
        .filter(|(_, c)| is_guitar_interface_or_modeler(c.desc_name))
        .min_by_key(|(_, c)| candidate_pcm_rank(c, use_linux_alsa_rules))
        .map(|(i, _)| i)
    {
        return Some(idx);
    }

    if let Some(fb) = fallback_idx
        && candidates
            .get(fb)
            .is_some_and(|c| !candidate_is_advanced_only(c, use_linux_alsa_rules))
    {
        return Some(fb);
    }

    candidates
        .iter()
        .position(|c| !candidate_is_advanced_only(c, use_linux_alsa_rules))
        .or_else(|| (!candidates.is_empty()).then_some(0))
}

pub fn select_device<I: Iterator<Item = cpal::Device>>(
    devices: I,
    requested_name: Option<&str>,
    fallback: Option<cpal::Device>,
) -> Option<cpal::Device> {
    let all: Vec<cpal::Device> = devices.collect();
    let owned_meta: Vec<(String, Option<String>)> = all
        .iter()
        .map(|dev| {
            let desc = dev.description().ok();
            let desc_name = desc
                .as_ref()
                .map_or_else(String::new, |d| d.name().to_string());
            let driver_id = desc
                .as_ref()
                .and_then(|d| d.driver().map(ToString::to_string))
                .or_else(|| dev.id().ok().map(|id| id.id().to_string()));
            (desc_name, driver_id)
        })
        .collect();
    let selectable: Vec<SelectableDevice<'_>> = owned_meta
        .iter()
        .map(|(desc_name, driver_id)| SelectableDevice {
            desc_name: desc_name.as_str(),
            driver_id: driver_id.as_deref(),
        })
        .collect();

    let fallback_key = fallback.as_ref().and_then(device_selection_id);
    let fallback_idx = fallback_key.as_deref().and_then(|key| {
        all.iter()
            .position(|d| device_selection_id(d).as_deref() == Some(key))
    });

    if let Some(idx) = select_device_index(
        &selectable,
        requested_name,
        fallback_idx,
        cfg!(target_os = "linux"),
    ) && let Some(dev) = all.get(idx)
    {
        return Some(dev.clone());
    }
    fallback.or_else(|| all.into_iter().next())
}

#[derive(Debug, Clone)]
pub struct ResolvedStreamSpec {
    pub config: StreamConfig,
    pub sample_format: SampleFormat,
    pub effective_buffer_frames: u32,
}

/// Default audio buffer size in frames.
///
/// Linux desktop audio typically runs through `pipewire-alsa` on non-RT threads where 64–128
/// frame periods cause XRUN storms; 256 frames (~5.3 ms at 48 kHz) is stable out of the box.
#[cfg(target_os = "linux")]
pub const DEFAULT_BUFFER_FRAMES: u32 = 256;

/// Default audio buffer size in frames on macOS full-duplex CoreAudio HAL (~0.67 ms/side at 48 kHz).
#[cfg(target_os = "macos")]
pub const DEFAULT_BUFFER_FRAMES: u32 = 32;

/// Default audio buffer size in frames on Windows ASIO/WASAPI and mobile fallback paths.
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub const DEFAULT_BUFFER_FRAMES: u32 = 64;

/// Highest fixed buffer size the app explicitly requests before falling back to driver default.
pub const MAX_REQUESTED_BUFFER_FRAMES: u32 = 1024;

const SAFE_BUFFER_STEPS: &[u32] = &[64, 128, 256, 512, 1024];

/// Returns the next larger power-of-two buffer step above `current`, or `None` once at max.
pub fn next_safer_buffer_frames(current: u32) -> Option<u32> {
    SAFE_BUFFER_STEPS
        .iter()
        .copied()
        .find(|&step| step > current)
}

/// Builds an ordered list of `(BufferSize, effective_frames)` fallback candidates.
///
/// Starts with the negotiated size, steps up through safer power-of-two sizes up to `1024`,
/// and finishes with `BufferSize::Default`.
pub fn buffer_fallback_candidates(
    initial: BufferSize,
    effective_frames: u32,
) -> Vec<(BufferSize, u32)> {
    let base_frames = effective_frames.max(16);
    match initial {
        BufferSize::Default => vec![(BufferSize::Default, base_frames)],
        BufferSize::Fixed(req) => {
            let mut candidates = Vec::with_capacity(SAFE_BUFFER_STEPS.len() + 2);
            candidates.push((BufferSize::Fixed(req), req));
            for &step in SAFE_BUFFER_STEPS {
                if step > req {
                    candidates.push((BufferSize::Fixed(step), step));
                }
            }
            candidates.push((BufferSize::Default, base_frames.max(512)));
            candidates
        }
    }
}

fn pick_best_buffer(supported: &SupportedBufferSize, requested: u32) -> (BufferSize, u32) {
    match *supported {
        SupportedBufferSize::Range { min, max } => {
            let lo = min.max(16);
            let hi = max.min(2048).max(lo);
            let clamped = requested.clamp(lo, hi);
            (BufferSize::Fixed(clamped), clamped)
        }
        SupportedBufferSize::Unknown => (
            BufferSize::Default,
            requested.clamp(64, MAX_REQUESTED_BUFFER_FRAMES),
        ),
    }
}

const fn format_priority(fmt: SampleFormat) -> u8 {
    match fmt {
        SampleFormat::F32 => 0,
        SampleFormat::I32 => 1,
        SampleFormat::I16 => 2,
        SampleFormat::U16 => 3,
        _ => 4,
    }
}

/// Chooses the stream sample rate while honoring the active hardware/OS clock rate
/// (e.g., Focusrite Control or Windows WASAPI shared mode at 44.1 / 48 / 88.2 / 96 kHz).
fn pick_preferred_sample_rate(default_sr: u32, min_sr: u32, max_sr: u32) -> u32 {
    if default_sr >= min_sr && default_sr <= max_sr && (44_100..=96_000).contains(&default_sr) {
        return default_sr;
    }
    if 48_000 >= min_sr && 48_000 <= max_sr {
        return 48_000;
    }
    if 44_100 >= min_sr && 44_100 <= max_sr {
        return 44_100;
    }
    default_sr.clamp(min_sr, max_sr)
}

/// Resolves a cross-platform stream config (CoreAudio / WASAPI / ALSA) honoring the device's
/// native sample format (`F32`, `I32`, `I16`, or `U16`), active hardware sample rate, and buffer size bounds.
pub fn resolve_stream_spec(
    device: &cpal::Device,
    is_input: bool,
    requested_buffer_frames: u32,
) -> Result<ResolvedStreamSpec, String> {
    let raw_req = if requested_buffer_frames == 0 {
        DEFAULT_BUFFER_FRAMES
    } else {
        requested_buffer_frames
    };
    let clamped_req = raw_req.clamp(16, MAX_REQUESTED_BUFFER_FRAMES);
    let default_cfg = if is_input {
        device.default_input_config()
    } else {
        device.default_output_config()
    }
    .map_err(|e| format!("Failed to read default audio config: {e}"))?;

    let default_sr = default_cfg.sample_rate();
    let default_channels = default_cfg.channels();
    let default_fmt = default_cfg.sample_format();

    let supported_ranges: Vec<cpal::SupportedStreamConfigRange> = if is_input {
        device
            .supported_input_configs()
            .map_or_default(Iterator::collect)
    } else {
        device
            .supported_output_configs()
            .map_or_default(Iterator::collect)
    };

    // Prefer ranges matching default channel count and F32 > I32 > I16 > U16 sample format
    let mut best_range: Option<&cpal::SupportedStreamConfigRange> = None;
    for r in &supported_ranges {
        if format_priority(r.sample_format()) >= 4 {
            continue;
        }
        let matches_ch = r.channels() == default_channels;
        let prefer_this = best_range.is_none_or(|prev| {
            let prev_ch = prev.channels() == default_channels;
            if matches_ch == prev_ch {
                format_priority(r.sample_format()) < format_priority(prev.sample_format())
            } else {
                matches_ch
            }
        });
        if prefer_this {
            best_range = Some(r);
        }
    }

    if let Some(range) = best_range {
        let min_sr = range.min_sample_rate();
        let max_sr = range.max_sample_rate();
        let chosen_sr = pick_preferred_sample_rate(default_sr, min_sr, max_sr);
        let (buffer_size, effective_buffer_frames) =
            pick_best_buffer(range.buffer_size(), clamped_req);
        return Ok(ResolvedStreamSpec {
            config: StreamConfig {
                channels: range.channels(),
                sample_rate: chosen_sr,
                buffer_size,
            },
            sample_format: range.sample_format(),
            effective_buffer_frames,
        });
    }

    let (buffer_size, effective_buffer_frames) =
        pick_best_buffer(default_cfg.buffer_size(), clamped_req);
    Ok(ResolvedStreamSpec {
        config: StreamConfig {
            channels: default_channels,
            sample_rate: default_sr,
            buffer_size,
        },
        sample_format: default_fmt,
        effective_buffer_frames,
    })
}

/// Enumerates available OS audio input and output device identifiers (deduplicated, guitar interfaces first).
pub fn list_audio_devices() -> (Vec<String>, Vec<String>) {
    let catalog = enumerate_audio_devices();
    let inputs = catalog
        .inputs
        .into_iter()
        .filter(|d| !d.is_advanced)
        .map(|d| d.name)
        .collect();
    let outputs = catalog
        .outputs
        .into_iter()
        .filter(|d| !d.is_advanced)
        .map(|d| d.name)
        .collect();
    (inputs, outputs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_diverse_guitar_modelers_and_audio_interfaces() {
        for name in [
            "Fractal Audio Systems AM4",
            "Focusrite Scarlett Solo 4th Gen",
            "Focusrite Scarlett 2i2 USB",
            "Clarett+ 4Pre USB",
            "Vocaster Two USB",
            "Saffire PRO 40",
            "Line 6 Helix",
            "Neural DSP Quad Cortex",
            "Universal Audio Volt 2",
            "Audient iD14",
            "iD14",
            "BiG SiX",
            "SSL BiG SiX",
            "SSL 12",
            "Darkglass Anagram",
            "Anagram",
            "BOSS KATANA",
            "IK Multimedia TONEX Pedal",
            "Kemper Profiler",
            "Behringer UMC204HD 192k",
            "MOTU M2",
        ] {
            assert!(
                is_guitar_interface_or_modeler(name),
                "Expected '{name}' to be recognized as an audio interface/modeler"
            );
        }

        assert!(is_fractal_device("Fractal Audio Systems AM4"));
        assert!(!is_fractal_device("Focusrite Scarlett 2i2 USB"));
        assert!(!is_guitar_interface_or_modeler("MacBook Pro Microphone"));
        assert!(!is_guitar_interface_or_modeler("Lossless Audio Output"));
        assert!(!is_guitar_interface_or_modeler(
            "Realtek High Definition Audio"
        ));

        // Manufacturer + external USB bus metadata classification
        assert!(is_audio_interface_metadata(
            "SiX",
            Some("Solid State Logic"),
            false
        ));
        assert!(is_audio_interface_metadata(
            "Custom Bass Processor",
            Some("Darkglass Electronics"),
            false
        ));
        assert!(is_audio_interface_metadata(
            "Class-Compliant USB Audio 4x4",
            None,
            true
        ));
        assert!(!is_audio_interface_metadata(
            "Blue Yeti USB Microphone",
            None,
            true
        ));
        assert!(!is_audio_interface_metadata(
            "FaceTime HD Camera",
            None,
            true
        ));
        assert!(!is_audio_interface_metadata(
            "Wireless Controller",
            Some("Sony Interactive Entertainment"),
            true
        ));
        assert!(!is_audio_interface_metadata(
            "MacBook Pro Microphone",
            Some("Apple Inc."),
            false
        ));
    }

    #[test]
    fn honors_focusrite_active_sample_rate_before_forcing_48khz() {
        assert_eq!(pick_preferred_sample_rate(44_100, 44_100, 192_000), 44_100);
        assert_eq!(pick_preferred_sample_rate(48_000, 44_100, 192_000), 48_000);
        assert_eq!(pick_preferred_sample_rate(96_000, 44_100, 192_000), 96_000);
        assert_eq!(pick_preferred_sample_rate(192_000, 44_100, 192_000), 48_000);
        assert_eq!(pick_preferred_sample_rate(16_000, 44_100, 192_000), 48_000);
    }

    #[test]
    fn prioritizes_f32_then_i32_for_24bit_class2_usb_interfaces() {
        assert!(format_priority(SampleFormat::F32) < format_priority(SampleFormat::I32));
        assert!(format_priority(SampleFormat::I32) < format_priority(SampleFormat::I16));
        assert!(format_priority(SampleFormat::I16) < format_priority(SampleFormat::U16));
    }

    #[test]
    fn steps_up_to_next_safer_buffer_size() {
        assert_eq!(next_safer_buffer_frames(16), Some(64));
        assert_eq!(next_safer_buffer_frames(64), Some(128));
        assert_eq!(next_safer_buffer_frames(128), Some(256));
        assert_eq!(next_safer_buffer_frames(256), Some(512));
        assert_eq!(next_safer_buffer_frames(512), Some(1024));
        assert_eq!(next_safer_buffer_frames(1024), None);
    }

    #[test]
    fn builds_monotonic_buffer_fallback_candidates_ending_in_default() {
        let candidates = buffer_fallback_candidates(BufferSize::Fixed(128), 128);
        assert_eq!(
            candidates,
            vec![
                (BufferSize::Fixed(128), 128),
                (BufferSize::Fixed(256), 256),
                (BufferSize::Fixed(512), 512),
                (BufferSize::Fixed(1024), 1024),
                (BufferSize::Default, 512),
            ]
        );
        assert_eq!(
            buffer_fallback_candidates(BufferSize::Default, 256),
            vec![(BufferSize::Default, 256)]
        );
    }

    #[test]
    fn pick_best_buffer_respects_range_and_allows_up_to_1024() {
        let (size, eff) = pick_best_buffer(&SupportedBufferSize::Range { min: 1, max: 4096 }, 1024);
        assert_eq!(size, BufferSize::Fixed(1024));
        assert_eq!(eff, 1024);

        let (size_lo, eff_lo) = pick_best_buffer(
            &SupportedBufferSize::Range {
                min: 256,
                max: 2048,
            },
            64,
        );
        assert_eq!(size_lo, BufferSize::Fixed(256));
        assert_eq!(eff_lo, 256);

        let (size_unk, eff_unk) = pick_best_buffer(&SupportedBufferSize::Unknown, 1024);
        assert_eq!(size_unk, BufferSize::Default);
        assert_eq!(eff_unk, 1024);
    }

    #[test]
    fn linux_select_device_matches_pcm_id_and_ranks_legacy_names_cleanly() {
        let candidates = [
            SelectableDevice {
                desc_name: "USB Composite Device, USB Audio",
                driver_id: Some("usbstream:CARD=Device"),
            },
            SelectableDevice {
                desc_name: "USB Composite Device, USB Audio",
                driver_id: Some("surround51:CARD=Device,DEV=0"),
            },
            SelectableDevice {
                desc_name: "USB Composite Device, USB Audio",
                driver_id: Some("sysdefault:CARD=Device"),
            },
            SelectableDevice {
                desc_name: "Focusrite Scarlett 2i2 USB",
                driver_id: Some("surround40:CARD=USB,DEV=0"),
            },
            SelectableDevice {
                desc_name: "Focusrite Scarlett 2i2 USB",
                driver_id: Some("sysdefault:CARD=USB"),
            },
        ];

        // Exact PCM ID selection wins even for an advanced alias
        assert_eq!(
            select_device_index(
                &candidates,
                Some("surround51:CARD=Device,DEV=0"),
                None,
                true
            ),
            Some(1)
        );
        // Legacy saved desc_name tie-breaks to `sysdefault` over `usbstream`/`surround51`
        assert_eq!(
            select_device_index(
                &candidates,
                Some("USB Composite Device, USB Audio"),
                None,
                true
            ),
            Some(2)
        );
        // Auto-detect picks Scarlett's `sysdefault` and skips `surround40`
        assert_eq!(
            select_device_index(&candidates, None, Some(0), true),
            Some(4)
        );
    }

    #[test]
    fn non_linux_select_device_ignores_shared_driver_names_and_alsa_ranking() {
        let wasapi_candidates = [
            SelectableDevice {
                desc_name: "Speakers (Focusrite Usb Audio)",
                driver_id: Some("Focusrite Usb Audio"),
            },
            SelectableDevice {
                desc_name: "Focusrite Usb Audio",
                driver_id: Some("Focusrite Usb Audio"),
            },
        ];

        // Must match exact `desc_name` (index 1), NOT index 0 via shared `driver_id`
        assert_eq!(
            select_device_index(
                &wasapi_candidates,
                Some("Focusrite Usb Audio"),
                Some(0),
                false
            ),
            Some(1)
        );
    }
}
