use cpal::traits::{DeviceTrait, HostTrait};
use cpal::{BufferSize, SampleFormat, StreamConfig, SupportedBufferSize};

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
    "SOLID STATE LOGIC",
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
];

pub fn is_fractal_device(name: &str) -> bool {
    let upper = name.to_uppercase();
    FRACTAL_KEYWORDS.iter().any(|kw| upper.contains(kw))
}

/// Returns true for known guitar amp modelers and dedicated USB/Thunderbolt audio interfaces.
pub fn is_guitar_interface_or_modeler(name: &str) -> bool {
    let upper = name.to_uppercase();
    AUDIO_INTERFACE_KEYWORDS.iter().any(|kw| upper.contains(kw))
}

pub fn select_device<I: Iterator<Item = cpal::Device>>(
    devices: I,
    requested_name: Option<&str>,
    fallback: Option<cpal::Device>,
) -> Option<cpal::Device> {
    let all: Vec<cpal::Device> = devices.collect();
    if let Some(name) = requested_name
        && !name.trim().is_empty()
        && let Some(found) = all
            .iter()
            .find(|d| d.description().is_ok_and(|desc| desc.name() == name))
    {
        return Some(found.clone());
    }
    // Prefer any connected guitar amp modeler or dedicated USB audio interface over built-in laptop I/O
    if let Some(iface) = all.iter().find(|d| {
        d.description()
            .is_ok_and(|desc| is_guitar_interface_or_modeler(desc.name()))
    }) {
        return Some(iface.clone());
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

/// Default audio buffer size in frames on CoreAudio (macOS) and ASIO/WASAPI (Windows).
#[cfg(not(target_os = "linux"))]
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

/// Enumerates available OS audio input and output device names (sorted with guitar interfaces first).
pub fn list_audio_devices() -> (Vec<String>, Vec<String>) {
    fn collect<I: Iterator<Item = cpal::Device>, E>(iter: Result<I, E>) -> Vec<String> {
        let mut names: Vec<String> = iter.map_or_default(|devs| {
            devs.filter_map(|d| d.description().ok().map(|desc| desc.name().to_string()))
                .collect()
        });
        names.sort_by(|a, b| {
            let a_iface = is_guitar_interface_or_modeler(a);
            let b_iface = is_guitar_interface_or_modeler(b);
            b_iface.cmp(&a_iface).then_with(|| a.cmp(b))
        });
        names.dedup();
        names
    }
    let host = cpal::default_host();
    (
        collect(host.input_devices()),
        collect(host.output_devices()),
    )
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
        assert!(!is_guitar_interface_or_modeler(
            "Realtek High Definition Audio"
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
}
