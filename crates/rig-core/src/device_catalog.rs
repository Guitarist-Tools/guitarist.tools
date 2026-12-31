//! Cross-platform audio device enumeration, hardware identification, and Linux ALSA
//! PCM alias deduplication.
//!
//! On Linux, `cpal` enumerates every ALSA PCM hint (`sysdefault:CARD=...`, `front:...`,
//! `surround21..71:...`, `usbstream:...`, `pipewire`, `jack`, `pulse`, `default`), and
//! `DeviceDescription::name()` often repeats the same line-1 description across all aliases
//! for one physical card. This module resolves each device's unique PCM identifier, enriches
//! card names from `/proc/asound/cards` and `/sys/class/sound`, deduplicates redundant PCM
//! aliases per physical `(card, device)` endpoint, groups endpoints by backend (`PipeWire`,
//! `JACK`, `PulseAudio`, `ALSA`), and tags capture/playback/duplex capabilities.

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use crate::devices::{
    is_audio_interface_metadata, is_fractal_device, is_guitar_interface_or_modeler,
};
#[cfg(not(target_os = "linux"))]
use crate::hal::native_driver_name;

/// Structured audio device entry returned to the desktop frontend and standalone rig UI.
#[expect(
    clippy::struct_excessive_bools,
    reason = "Serialized IPC device descriptor mirrors independent frontend capability flags"
)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogAudioDevice {
    /// Stable selection identifier passed back to `select_device()`.
    ///
    /// On Linux ALSA this is the exact unique PCM id (e.g. `sysdefault:CARD=Device`,
    /// `pipewire`, `jack`). On macOS/Windows this equals the OS device name.
    pub name: String,
    /// Human-readable hardware or server label for UI selectors.
    pub display_name: String,
    /// Audio backend group (`PipeWire`, `JACK`, `PulseAudio`, `ALSA`, `CoreAudio`, `WASAPI`).
    pub backend: String,
    /// Direction capability: `"input"`, `"output"`, or `"duplex"`.
    pub direction: String,
    /// True for virtual sound servers and software routers (`pipewire`, `jack`, `pulse`, `default`).
    pub is_virtual: bool,
    /// True for redundant ALSA PCM aliases (`surround*`, `usbstream`, `dmix`, `null`, etc.)
    /// hidden unless the user enables the advanced endpoints view.
    pub is_advanced: bool,
    /// Optional underlying technical endpoint identifier (e.g. ALSA PCM name) for advanced view.
    pub raw_id: Option<String>,
    pub channels: u16,
    pub is_default: bool,
    pub is_audio_interface: bool,
    pub is_fractal: bool,
}

/// Complete categorized device catalog for input and output selectors.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceCatalog {
    pub driver_backend: String,
    pub inputs: Vec<CatalogAudioDevice>,
    pub outputs: Vec<CatalogAudioDevice>,
    pub recommended_input: Option<String>,
    pub recommended_output: Option<String>,
}

/// Raw device attributes extracted from `cpal::Device` before platform normalization.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawAudioDeviceCandidate {
    pub desc_name: String,
    pub driver_id: Option<String>,
    pub manufacturer: Option<String>,
    pub extended: Vec<String>,
    pub channels: u16,
    pub is_default: bool,
}

/// Hardware metadata parsed from Linux `/proc/asound/cards` and `/sys/class/sound/cardN`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AlsaCardInfo {
    pub card_index: u32,
    pub card_id: String,
    pub driver: String,
    pub short_name: String,
    pub long_name: String,
    pub usb_manufacturer: Option<String>,
    pub usb_product: Option<String>,
}

/// Runtime environment hints used to prioritize `PipeWire` / JACK endpoints on Linux.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LinuxAudioEnv {
    pub pipewire_running: bool,
    pub jack_active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum AlsaPcmKind {
    PipeWire,
    Jack,
    PulseAudio,
    SystemDefault,
    VirtualNoise,
    Physical {
        prefix: String,
        card_id: String,
        dev_num: u32,
        is_digital: bool,
    },
    Other,
}

/// Parses Linux `/proc/asound/cards` content into structured card metadata.
pub fn parse_proc_asound_cards(content: &str) -> Vec<AlsaCardInfo> {
    let mut cards = Vec::new();
    let mut pending: Option<AlsaCardInfo> = None;

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(card) = parse_card_header_line(trimmed) {
            if let Some(prev) = pending.take() {
                cards.push(prev);
            }
            pending = Some(card);
        } else if let Some(ref mut current) = pending
            && current.long_name.is_empty()
        {
            current.long_name = trimmed.to_string();
        }
    }

    if let Some(last) = pending {
        cards.push(last);
    }
    cards
}

fn parse_card_header_line(trimmed: &str) -> Option<AlsaCardInfo> {
    let (index_segment, rest) = trimmed.split_once('[')?;
    let card_index = index_segment.trim().parse::<u32>().ok()?;
    let (card_id_segment, after_bracket) = rest.split_once("]:")?;
    let card_id = card_id_segment.trim().to_string();
    if card_id.is_empty() {
        return None;
    }
    let after_colon = after_bracket.trim();
    let (driver, short_name) = match after_colon.split_once(" - ") {
        Some((drv, name)) => (drv.trim().to_string(), name.trim().to_string()),
        None => (String::new(), after_colon.to_string()),
    };
    Some(AlsaCardInfo {
        card_index,
        card_id,
        driver,
        short_name,
        long_name: String::new(),
        usb_manufacturer: None,
        usb_product: None,
    })
}

/// Returns the ALSA PCM preference rank for deduplication and `select_device()` tie-breaking.
/// Lower rank is preferred; `>= 80` indicates an advanced-only alias (`surround*`, `usbstream`).
pub fn alsa_pcm_rank(pcm_id: &str) -> u8 {
    match classify_alsa_pcm(pcm_id) {
        AlsaPcmKind::PipeWire => 0,
        AlsaPcmKind::Jack => 1,
        AlsaPcmKind::PulseAudio => 2,
        AlsaPcmKind::SystemDefault => 3,
        AlsaPcmKind::Physical { ref prefix, .. } => physical_prefix_rank(prefix),
        AlsaPcmKind::Other => 40,
        AlsaPcmKind::VirtualNoise => 99,
    }
}

/// Returns true if an ALSA PCM identifier is an advanced-only alias or virtual noise plugin
/// that should never be picked by auto-detect.
pub fn is_alsa_advanced_only_pcm(pcm_id: &str) -> bool {
    alsa_pcm_rank(pcm_id) >= 80
}

fn physical_prefix_rank(prefix: &str) -> u8 {
    match prefix {
        "sysdefault" => 0,
        "front" => 1,
        "plughw" => 2,
        "default" => 3,
        "hw" => 4,
        "hdmi" | "iec958" => 5,
        "dsnoop" | "dmix" => 15,
        "usbstream" => 95,
        p if p.starts_with("surround") => 80,
        _ => 45,
    }
}

fn classify_alsa_pcm(pcm_id: &str) -> AlsaPcmKind {
    let trimmed = pcm_id.trim();
    let lower = trimmed.to_ascii_lowercase();
    match lower.as_str() {
        "pipewire" => return AlsaPcmKind::PipeWire,
        "jack" => return AlsaPcmKind::Jack,
        "pulse" => return AlsaPcmKind::PulseAudio,
        "default" => return AlsaPcmKind::SystemDefault,
        "null" | "oss" | "lavrate" | "samplerate" | "speexrate" | "speex" | "upmix"
        | "vdownmix" | "a52" | "lavcrate" => return AlsaPcmKind::VirtualNoise,
        _ => {}
    }

    if let Some((prefix_raw, args)) = trimmed.split_once(':') {
        let prefix = prefix_raw.trim().to_ascii_lowercase();
        if let Some((card_id, dev_num)) = parse_alsa_card_args(args) {
            let is_digital = matches!(prefix.as_str(), "hdmi" | "iec958");
            return AlsaPcmKind::Physical {
                prefix,
                card_id,
                dev_num,
                is_digital,
            };
        }
    }

    if lower.starts_with("surround") || lower.starts_with("usbstream") {
        return AlsaPcmKind::VirtualNoise;
    }

    AlsaPcmKind::Other
}

fn parse_alsa_card_args(args: &str) -> Option<(String, u32)> {
    let mut card_id: Option<String> = None;
    let mut dev_num: u32 = 0;

    if args.contains("CARD=") || args.contains("card=") {
        for part in args.split(',') {
            let trimmed = part.trim();
            if let Some((key, val)) = trimmed.split_once('=') {
                if key.eq_ignore_ascii_case("CARD") && !val.trim().is_empty() {
                    card_id = Some(val.trim().to_string());
                } else if key.eq_ignore_ascii_case("DEV")
                    && let Ok(parsed) = val.trim().parse::<u32>()
                {
                    dev_num = parsed;
                }
            }
        }
        return card_id.map(|c| (c, dev_num));
    }

    // Also support shorthand `hw:0,0` or `plughw:Device,0`
    let mut parts = args.split(',');
    let first = parts.next()?.trim();
    if first.is_empty() || first.contains('=') {
        return None;
    }
    if let Some(second) = parts.next()
        && let Ok(parsed) = second.trim().parse::<u32>()
    {
        dev_num = parsed;
    }
    Some((first.to_string(), dev_num))
}

fn extract_vendor_from_long_name(short_name: &str, long_name: &str) -> Option<String> {
    if long_name.is_empty() || short_name.is_empty() {
        return None;
    }
    // Common Linux USB-Audio format: "<Vendor> <Product> at usb-0000:00:14.0-2, full speed"
    let before_at = long_name.split(" at ").next().unwrap_or(long_name).trim();
    let lower_before = before_at.to_ascii_lowercase();
    let lower_short = short_name.to_ascii_lowercase();
    let idx = lower_before.find(&lower_short)?;
    if idx == 0 {
        return None;
    }
    let vendor_raw = before_at
        .get(..idx)?
        .trim()
        .trim_end_matches(['-', ':', ',']);
    let vendor = vendor_raw.trim();
    if vendor.len() < 2 || vendor.eq_ignore_ascii_case("usb") {
        return None;
    }
    Some(vendor.to_string())
}

fn clean_hardware_base_name(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(stripped) = trimmed.strip_suffix(", USB Audio") {
        let base = stripped.trim();
        if !base.is_empty() {
            return base.to_string();
        }
    }
    trimmed.to_string()
}

/// Synthesizes a clear hardware label for a Linux ALSA physical card endpoint.
fn format_linux_physical_name(
    card: Option<&AlsaCardInfo>,
    desc_name: &str,
    card_id: &str,
    dev_num: u32,
    prefix: &str,
    include_pcm_tag: bool,
) -> String {
    let desc_clean = clean_hardware_base_name(desc_name);
    let subdevice_hint = extract_subdevice_hint(desc_name, card.map(|c| c.short_name.as_str()));

    let base = card.map_or_else(
        || {
            if desc_clean.is_empty() || desc_clean.contains(":CARD=") {
                card_id.to_string()
            } else {
                desc_clean.clone()
            }
        },
        |info| {
            let product = info
                .usb_product
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| (!info.short_name.is_empty()).then_some(info.short_name.as_str()))
                .unwrap_or(info.card_id.as_str());

            let vendor = info
                .usb_manufacturer
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .or_else(|| extract_vendor_from_long_name(product, &info.long_name));

            let mut label = product.to_string();
            if let Some(sub) = subdevice_hint.as_deref()
                && !label
                    .to_ascii_lowercase()
                    .contains(&sub.to_ascii_lowercase())
            {
                label = format!("{label} — {sub}");
            }
            if let Some(vendor_name) = vendor
                && !label
                    .to_ascii_lowercase()
                    .contains(&vendor_name.to_ascii_lowercase())
            {
                label = format!("{label} ({vendor_name})");
            }
            label
        },
    );

    let with_dev = if prefix == "hdmi" {
        if base.to_ascii_lowercase().contains("hdmi") {
            base
        } else {
            format!("{base} — HDMI {dev_num}")
        }
    } else if prefix == "iec958" {
        if base.to_ascii_lowercase().contains("s/pdif")
            || base.to_ascii_lowercase().contains("iec958")
        {
            base
        } else {
            format!("{base} — S/PDIF")
        }
    } else if dev_num > 0 && !base.contains(&format!("#{dev_num}")) {
        format!("{base} #{dev_num}")
    } else {
        base
    };

    if include_pcm_tag {
        format!("{with_dev} [{prefix}]")
    } else {
        with_dev
    }
}

fn extract_subdevice_hint(desc_name: &str, card_short_name: Option<&str>) -> Option<String> {
    let (left, right) = desc_name.split_once(',')?;
    let sub = right.trim();
    if sub.is_empty()
        || sub.eq_ignore_ascii_case("USB Audio")
        || sub.eq_ignore_ascii_case("Default Audio Device")
    {
        return None;
    }
    if let Some(short) = card_short_name
        && !left.trim().eq_ignore_ascii_case(short.trim())
    {
        return None;
    }
    Some(sub.to_string())
}

fn find_card<'a>(cards: &'a [AlsaCardInfo], card_id: &str) -> Option<&'a AlsaCardInfo> {
    if let Ok(idx) = card_id.parse::<u32>() {
        return cards.iter().find(|c| c.card_index == idx);
    }
    cards
        .iter()
        .find(|c| c.card_id.eq_ignore_ascii_case(card_id))
}

fn is_usb_audio_card(card: Option<&AlsaCardInfo>) -> bool {
    card.is_some_and(|c| c.driver.eq_ignore_ascii_case("USB-Audio") || c.usb_manufacturer.is_some())
}

#[derive(Debug, Clone)]
struct ProcessedLinuxEntry {
    identity_key: String,
    device: CatalogAudioDevice,
    sort_bucket: u8,
    pcm_rank: u8,
}

/// Pure, cross-platform Linux ALSA device normalization, deduplication, and backend grouping.
pub fn build_linux_device_catalog(
    raw_inputs: &[RawAudioDeviceCandidate],
    raw_outputs: &[RawAudioDeviceCandidate],
    cards: &[AlsaCardInfo],
    env: LinuxAudioEnv,
) -> AudioDeviceCatalog {
    let pipewire_present = env.pipewire_running
        || raw_inputs.iter().chain(raw_outputs.iter()).any(|d| {
            d.driver_id
                .as_deref()
                .is_some_and(|id| id.eq_ignore_ascii_case("pipewire"))
        });

    let mut inputs = normalize_linux_side(raw_inputs, cards, pipewire_present, "input");
    let mut outputs = normalize_linux_side(raw_outputs, cards, pipewire_present, "output");

    let primary_input_keys: HashSet<String> = inputs
        .iter()
        .filter(|e| !e.device.is_advanced)
        .map(|e| e.identity_key.clone())
        .collect();
    let primary_output_keys: HashSet<String> = outputs
        .iter()
        .filter(|e| !e.device.is_advanced)
        .map(|e| e.identity_key.clone())
        .collect();
    let exact_input_ids: HashSet<String> = inputs.iter().map(|e| e.device.name.clone()).collect();
    let exact_output_ids: HashSet<String> = outputs.iter().map(|e| e.device.name.clone()).collect();

    for entry in &mut inputs {
        let is_duplex = if entry.device.is_advanced {
            exact_output_ids.contains(&entry.device.name)
        } else {
            primary_output_keys.contains(&entry.identity_key)
        };
        if is_duplex {
            entry.device.direction = "duplex".to_string();
        }
    }
    for entry in &mut outputs {
        let is_duplex = if entry.device.is_advanced {
            exact_input_ids.contains(&entry.device.name)
        } else {
            primary_input_keys.contains(&entry.identity_key)
        };
        if is_duplex {
            entry.device.direction = "duplex".to_string();
        }
    }

    let final_inputs: Vec<CatalogAudioDevice> = inputs.into_iter().map(|e| e.device).collect();
    let final_outputs: Vec<CatalogAudioDevice> = outputs.into_iter().map(|e| e.device).collect();

    let recommended_input = pick_linux_recommended(&final_inputs, env, pipewire_present);
    let recommended_output = pick_linux_recommended(&final_outputs, env, pipewire_present);

    let driver_backend = if env.jack_active {
        "JACK (ALSA)".to_string()
    } else if pipewire_present {
        "PipeWire (ALSA)".to_string()
    } else {
        "ALSA".to_string()
    };

    AudioDeviceCatalog {
        driver_backend,
        inputs: final_inputs,
        outputs: final_outputs,
        recommended_input,
        recommended_output,
    }
}

fn pick_linux_recommended(
    devices: &[CatalogAudioDevice],
    env: LinuxAudioEnv,
    pipewire_present: bool,
) -> Option<String> {
    let primary: Vec<&CatalogAudioDevice> = devices.iter().filter(|d| !d.is_advanced).collect();
    if env.jack_active
        && let Some(jack) = primary.iter().find(|d| d.name.eq_ignore_ascii_case("jack"))
    {
        return Some(jack.name.clone());
    }
    if let Some(iface) = primary.iter().find(|d| d.is_audio_interface) {
        return Some(iface.name.clone());
    }
    if pipewire_present
        && let Some(pw) = primary
            .iter()
            .find(|d| d.name.eq_ignore_ascii_case("pipewire"))
    {
        return Some(pw.name.clone());
    }
    primary
        .iter()
        .copied()
        .find(|d| d.is_default)
        .or_else(|| primary.first().copied())
        .or_else(|| devices.first())
        .map(|d| d.name.clone())
}

struct VirtualEntrySpec<'a> {
    display_name: String,
    backend: &'a str,
    side_direction: &'a str,
    identity_key: String,
    sort_bucket: u8,
    pcm_rank: u8,
    is_advanced: bool,
}

fn make_virtual_linux_entry(
    pcm_id: String,
    spec: VirtualEntrySpec<'_>,
    cand: &RawAudioDeviceCandidate,
) -> ProcessedLinuxEntry {
    ProcessedLinuxEntry {
        identity_key: spec.identity_key,
        sort_bucket: spec.sort_bucket,
        pcm_rank: spec.pcm_rank,
        device: CatalogAudioDevice {
            name: pcm_id.clone(),
            display_name: spec.display_name,
            backend: spec.backend.to_string(),
            direction: spec.side_direction.to_string(),
            is_virtual: true,
            is_advanced: spec.is_advanced,
            raw_id: Some(pcm_id),
            channels: cand.channels,
            is_default: cand.is_default,
            is_audio_interface: false,
            is_fractal: false,
        },
    }
}

struct PhysicalEntrySpec<'a> {
    prefix: &'a str,
    card_id: &'a str,
    dev_num: u32,
    is_digital: bool,
    pcm_rank: u8,
    side_direction: &'a str,
}

fn digital_subdevice_key(subdevice_hint: Option<&str>) -> Option<String> {
    let hint = subdevice_hint?.trim();
    let lower = hint.to_ascii_lowercase();
    if lower.contains("hdmi") || lower.contains("iec958") || lower.contains("s/pdif") {
        Some(lower)
    } else {
        None
    }
}

fn make_physical_linux_entry(
    pcm_id: String,
    spec: &PhysicalEntrySpec<'_>,
    cards: &[AlsaCardInfo],
    candidate: &RawAudioDeviceCandidate,
) -> ProcessedLinuxEntry {
    let card_info = find_card(cards, spec.card_id);
    let canonical_card_key = card_info.map_or_else(
        || spec.card_id.to_ascii_lowercase(),
        |c| c.card_id.to_ascii_lowercase(),
    );
    let subdevice_hint = extract_subdevice_hint(
        &candidate.desc_name,
        card_info.map(|c| c.short_name.as_str()),
    );
    let digital_sub = digital_subdevice_key(subdevice_hint.as_deref());
    let is_digital = spec.is_digital || digital_sub.is_some();
    let group_key = digital_sub.as_ref().map_or_else(
        || {
            if is_digital {
                format!(
                    "hw:{canonical_card_key}:digital:{}:{}",
                    spec.prefix, spec.dev_num
                )
            } else {
                format!("hw:{canonical_card_key}:{}:false", spec.dev_num)
            }
        },
        |digital_name| format!("hw:{canonical_card_key}:digital:{digital_name}"),
    );
    let effective_rank = if is_digital && matches!(spec.prefix, "hdmi" | "iec958") {
        1
    } else {
        spec.pcm_rank
    };
    let base_label = format_linux_physical_name(
        card_info,
        &candidate.desc_name,
        spec.card_id,
        spec.dev_num,
        spec.prefix,
        false,
    );
    let is_fractal = is_fractal_device(&base_label) || is_fractal_device(&candidate.desc_name);
    let is_audio_interface = is_guitar_interface_or_modeler(&base_label)
        || is_guitar_interface_or_modeler(&candidate.desc_name)
        || candidate
            .manufacturer
            .as_deref()
            .is_some_and(is_guitar_interface_or_modeler);
    let sort_bucket = if is_audio_interface {
        0
    } else if is_usb_audio_card(card_info) && !is_digital {
        5
    } else if !is_digital {
        6
    } else {
        7
    };

    ProcessedLinuxEntry {
        identity_key: group_key,
        sort_bucket,
        pcm_rank: effective_rank,
        device: CatalogAudioDevice {
            name: pcm_id.clone(),
            display_name: base_label,
            backend: "ALSA".to_string(),
            direction: spec.side_direction.to_string(),
            is_virtual: false,
            is_advanced: effective_rank >= 80,
            raw_id: Some(pcm_id),
            channels: candidate.channels,
            is_default: candidate.is_default,
            is_audio_interface,
            is_fractal,
        },
    }
}

fn deduplicate_physical_groups(
    entries: &mut [ProcessedLinuxEntry],
    physical_groups: &HashMap<String, Vec<usize>>,
) {
    for indices in physical_groups.values() {
        let best_idx = indices
            .iter()
            .copied()
            .filter(|&i| entries.get(i).is_some_and(|e| e.pcm_rank < 80))
            .min_by_key(|&i| {
                entries
                    .get(i)
                    .map_or((u8::MAX, false), |e| (e.pcm_rank, !e.device.is_default))
            });

        let any_default = indices
            .iter()
            .any(|&i| entries.get(i).is_some_and(|e| e.device.is_default));

        for &idx in indices {
            if let Some(entry) = entries.get_mut(idx) {
                if Some(idx) == best_idx {
                    entry.device.is_advanced = false;
                    if any_default {
                        entry.device.is_default = true;
                    }
                } else {
                    entry.device.is_advanced = true;
                    if let Some(raw) = entry.device.raw_id.as_deref()
                        && let Some((prefix, _)) = raw.split_once(':')
                        && !entry.device.display_name.contains(&format!("[{prefix}]"))
                    {
                        entry.device.display_name =
                            format!("{} [{prefix}]", entry.device.display_name);
                    }
                }
            }
        }
    }
}

fn classify_linux_candidate(
    pcm_id: String,
    candidate: &RawAudioDeviceCandidate,
    cards: &[AlsaCardInfo],
    pipewire_present: bool,
    side_direction: &str,
) -> (ProcessedLinuxEntry, bool) {
    let pcm_rank = alsa_pcm_rank(&pcm_id);
    let virtual_entry = |display: String, backend, key: String, bucket, is_advanced| {
        let spec = VirtualEntrySpec {
            display_name: display,
            backend,
            side_direction,
            identity_key: key,
            sort_bucket: bucket,
            pcm_rank,
            is_advanced,
        };
        (
            make_virtual_linux_entry(pcm_id.clone(), spec, candidate),
            false,
        )
    };

    match classify_alsa_pcm(&pcm_id) {
        AlsaPcmKind::PipeWire => virtual_entry(
            "PipeWire (System Audio)".to_string(),
            "PipeWire",
            "virtual:pipewire".to_string(),
            1,
            false,
        ),
        AlsaPcmKind::Jack => virtual_entry(
            "JACK Audio Connection Kit".to_string(),
            "JACK",
            "virtual:jack".to_string(),
            2,
            false,
        ),
        AlsaPcmKind::PulseAudio => virtual_entry(
            "PulseAudio Sound Server".to_string(),
            "PulseAudio",
            "virtual:pulse".to_string(),
            3,
            false,
        ),
        AlsaPcmKind::SystemDefault => virtual_entry(
            "System Default".to_string(),
            if pipewire_present { "PipeWire" } else { "ALSA" },
            "virtual:default".to_string(),
            4,
            false,
        ),
        AlsaPcmKind::VirtualNoise => {
            let label = if candidate.desc_name.trim().is_empty() {
                pcm_id.clone()
            } else {
                format!("{} [{pcm_id}]", candidate.desc_name.trim())
            };
            virtual_entry(
                label,
                "ALSA",
                format!("noise:{}", pcm_id.to_ascii_lowercase()),
                9,
                true,
            )
        }
        AlsaPcmKind::Physical {
            ref prefix,
            ref card_id,
            dev_num,
            is_digital,
        } => {
            let spec = PhysicalEntrySpec {
                prefix,
                card_id,
                dev_num,
                is_digital,
                pcm_rank,
                side_direction,
            };
            (
                make_physical_linux_entry(pcm_id, &spec, cards, candidate),
                true,
            )
        }
        AlsaPcmKind::Other => {
            let label = if candidate.desc_name.trim().is_empty() {
                pcm_id.clone()
            } else {
                clean_hardware_base_name(&candidate.desc_name)
            };
            let is_fractal = is_fractal_device(&label);
            let is_audio_interface = is_guitar_interface_or_modeler(&label);
            let entry = ProcessedLinuxEntry {
                identity_key: format!("other:{}", pcm_id.to_ascii_lowercase()),
                sort_bucket: if is_audio_interface { 0 } else { 8 },
                pcm_rank,
                device: CatalogAudioDevice {
                    name: pcm_id.clone(),
                    display_name: label,
                    backend: "ALSA".to_string(),
                    direction: side_direction.to_string(),
                    is_virtual: false,
                    is_advanced: false,
                    raw_id: Some(pcm_id),
                    channels: candidate.channels,
                    is_default: candidate.is_default,
                    is_audio_interface,
                    is_fractal,
                },
            };
            (entry, false)
        }
    }
}

fn normalize_linux_side(
    raw: &[RawAudioDeviceCandidate],
    cards: &[AlsaCardInfo],
    pipewire_present: bool,
    side_direction: &str,
) -> Vec<ProcessedLinuxEntry> {
    let mut seen_ids = HashSet::new();
    let mut physical_groups: HashMap<String, Vec<usize>> = HashMap::new();
    let mut entries: Vec<ProcessedLinuxEntry> = Vec::new();

    for cand in raw {
        let pcm_id = cand
            .driver_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| cand.desc_name.trim())
            .to_string();
        if pcm_id.is_empty() || !seen_ids.insert(pcm_id.clone()) {
            continue;
        }
        let (entry, is_physical) =
            classify_linux_candidate(pcm_id, cand, cards, pipewire_present, side_direction);
        if is_physical {
            physical_groups
                .entry(entry.identity_key.clone())
                .or_default()
                .push(entries.len());
        }
        entries.push(entry);
    }

    deduplicate_physical_groups(&mut entries, &physical_groups);

    entries.sort_by(|a, b| {
        a.device
            .is_advanced
            .cmp(&b.device.is_advanced)
            .then_with(|| a.sort_bucket.cmp(&b.sort_bucket))
            .then_with(|| b.device.is_default.cmp(&a.device.is_default))
            .then_with(|| {
                a.device
                    .display_name
                    .to_ascii_lowercase()
                    .cmp(&b.device.display_name.to_ascii_lowercase())
            })
            .then_with(|| a.pcm_rank.cmp(&b.pcm_rank))
            .then_with(|| a.device.name.cmp(&b.device.name))
    });

    entries
}

/// Pure normalization for macOS (`CoreAudio`) and Windows (`WASAPI`) devices.
pub fn build_standard_device_catalog(
    driver_backend: &str,
    raw_inputs: &[RawAudioDeviceCandidate],
    raw_outputs: &[RawAudioDeviceCandidate],
) -> AudioDeviceCatalog {
    let input_names: HashSet<String> = raw_inputs
        .iter()
        .map(|d| d.desc_name.trim().to_ascii_lowercase())
        .collect();
    let output_names: HashSet<String> = raw_outputs
        .iter()
        .map(|d| d.desc_name.trim().to_ascii_lowercase())
        .collect();

    let inputs = normalize_standard_side(raw_inputs, driver_backend, "input", &output_names);
    let outputs = normalize_standard_side(raw_outputs, driver_backend, "output", &input_names);

    let recommended_input = inputs
        .iter()
        .find(|d| d.is_audio_interface)
        .or_else(|| inputs.iter().find(|d| d.is_default))
        .or_else(|| inputs.first())
        .map(|d| d.name.clone());

    let recommended_output = outputs
        .iter()
        .find(|d| d.is_audio_interface)
        .or_else(|| outputs.iter().find(|d| d.is_default))
        .or_else(|| outputs.first())
        .map(|d| d.name.clone());

    AudioDeviceCatalog {
        driver_backend: driver_backend.to_string(),
        inputs,
        outputs,
        recommended_input,
        recommended_output,
    }
}

fn normalize_standard_side(
    raw: &[RawAudioDeviceCandidate],
    driver_backend: &str,
    side_direction: &str,
    other_side_names: &HashSet<String>,
) -> Vec<CatalogAudioDevice> {
    let mut seen = HashSet::new();
    let mut list = Vec::new();
    for cand in raw {
        let name = cand.desc_name.trim().to_string();
        if name.is_empty() || !seen.insert(name.clone()) {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let direction = if other_side_names.contains(&lower) {
            "duplex"
        } else {
            side_direction
        };
        let is_fractal = is_fractal_device(&name);
        let is_usb_interface = cand.extended.iter().any(|e| e == "usb-audio");
        let is_audio_interface =
            is_audio_interface_metadata(&name, cand.manufacturer.as_deref(), is_usb_interface);
        list.push(CatalogAudioDevice {
            display_name: name.clone(),
            name,
            backend: driver_backend.to_string(),
            direction: direction.to_string(),
            is_virtual: false,
            is_advanced: false,
            raw_id: None,
            channels: cand.channels,
            is_default: cand.is_default,
            is_audio_interface,
            is_fractal,
        });
    }
    list
}

#[cfg(target_os = "linux")]
fn read_linux_alsa_cards() -> Vec<AlsaCardInfo> {
    let Ok(content) = std::fs::read_to_string("/proc/asound/cards") else {
        return Vec::new();
    };
    let mut cards = parse_proc_asound_cards(&content);
    for card in &mut cards {
        let base =
            std::path::PathBuf::from(format!("/sys/class/sound/card{}/device", card.card_index));
        for rel in ["", "..", "../.."] {
            let dir = if rel.is_empty() {
                base.clone()
            } else {
                base.join(rel)
            };
            if card.usb_manufacturer.is_none() {
                card.usb_manufacturer = read_trimmed_sysfs(&dir.join("manufacturer"));
            }
            if card.usb_product.is_none() {
                card.usb_product = read_trimmed_sysfs(&dir.join("product"));
            }
            if card.usb_manufacturer.is_some() && card.usb_product.is_some() {
                break;
            }
        }
    }
    cards
}

#[cfg(target_os = "linux")]
fn read_trimmed_sysfs(path: &std::path::Path) -> Option<String> {
    std::fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(target_os = "linux")]
fn detect_linux_audio_env() -> LinuxAudioEnv {
    let xdg_runtime = std::env::var_os("XDG_RUNTIME_DIR").map(std::path::PathBuf::from);
    let pipewire_running = std::env::var_os("PIPEWIRE_REMOTE").is_some()
        || xdg_runtime
            .as_ref()
            .is_some_and(|dir| dir.join("pipewire-0").exists());
    let ld_preload = std::env::var("LD_PRELOAD").unwrap_or_default();
    let jack_active = std::env::var_os("JACK_DEFAULT_SERVER").is_some()
        || ld_preload.contains("pw-jack")
        || ld_preload.contains("libjack");
    LinuxAudioEnv {
        pipewire_running,
        jack_active,
    }
}

/// Enumerates live OS audio devices via `cpal` (or `AVAudioSession` on iOS) and returns a clean,
/// deduplicated catalog prioritizing connected USB amp modelers and audio interfaces.
pub fn enumerate_audio_devices() -> AudioDeviceCatalog {
    use cpal::traits::HostTrait;

    #[cfg(target_os = "ios")]
    if let Some(ios_catalog) = crate::mobile_audio::enumerate_ios_audio_ports()
        && (!ios_catalog.inputs.is_empty() || !ios_catalog.outputs.is_empty())
    {
        return ios_catalog;
    }

    let host = cpal::default_host();
    let default_in_key = host
        .default_input_device()
        .and_then(|d| device_match_key(&d));
    let default_out_key = host
        .default_output_device()
        .and_then(|d| device_match_key(&d));

    let raw_inputs = collect_raw_candidates(host.input_devices(), true, default_in_key.as_deref());
    let raw_outputs =
        collect_raw_candidates(host.output_devices(), false, default_out_key.as_deref());

    #[cfg(target_os = "linux")]
    {
        let cards = read_linux_alsa_cards();
        let env = detect_linux_audio_env();
        build_linux_device_catalog(&raw_inputs, &raw_outputs, &cards, env)
    }

    #[cfg(not(target_os = "linux"))]
    {
        build_standard_device_catalog(native_driver_name(), &raw_inputs, &raw_outputs)
    }
}

/// Returns the canonical selection identifier for a `cpal::Device`, matching
/// `CatalogAudioDevice::name` across platforms (ALSA PCM ID on Linux, device name elsewhere).
pub fn device_selection_id(dev: &cpal::Device) -> Option<String> {
    use cpal::traits::DeviceTrait;
    if let Ok(desc) = dev.description() {
        #[cfg(target_os = "linux")]
        if let Some(drv) = desc.driver()
            && !drv.trim().is_empty()
        {
            return Some(drv.to_string());
        }
        return Some(desc.name().to_string());
    }
    dev.id().ok().map(|id| id.id().to_string())
}

fn device_match_key(dev: &cpal::Device) -> Option<String> {
    device_selection_id(dev)
}

fn collect_raw_candidates<I, E>(
    iter: Result<I, E>,
    is_input: bool,
    default_key: Option<&str>,
) -> Vec<RawAudioDeviceCandidate>
where
    I: Iterator<Item = cpal::Device>,
{
    use cpal::traits::DeviceTrait;

    let Ok(devs) = iter else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for dev in devs {
        let Ok(desc) = dev.description() else {
            continue;
        };
        let driver_id = desc
            .driver()
            .map(ToString::to_string)
            .or_else(|| dev.id().ok().map(|id| id.id().to_string()));
        let channels = if is_input {
            dev.default_input_config().map_or(1, |c| c.channels())
        } else {
            dev.default_output_config().map_or(2, |c| c.channels())
        };
        let key = device_match_key(&dev);
        let mut extended: Vec<String> = desc.extended().map(ToString::to_string).collect();
        if matches!(desc.interface_type(), cpal::InterfaceType::Usb) {
            extended.push("usb-audio".to_string());
        }
        out.push(RawAudioDeviceCandidate {
            desc_name: desc.name().to_string(),
            driver_id,
            manufacturer: desc.manufacturer().map(ToString::to_string),
            extended,
            channels,
            is_default: default_key.is_some() && key.as_deref() == default_key,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const ISSUE_23_CARDS: &str = "\
 0 [Device         ]: USB-Audio - USB Composite Device
                      Jieli Technology USB Composite Device at usb-0000:00:14.0-2, full speed
 1 [Controller     ]: USB-Audio - Wireless Controller
                      Sony Interactive Entertainment Wireless Controller at usb-0000:00:14.0-5, full speed
 3 [PCH            ]: HDA-Intel - HDA Intel PCH
                      HDA Intel PCH at 0xdf320000 irq 142
";

    fn cand(
        desc_name: &str,
        pcm_id: &str,
        channels: u16,
        is_default: bool,
    ) -> RawAudioDeviceCandidate {
        RawAudioDeviceCandidate {
            desc_name: desc_name.to_string(),
            driver_id: Some(pcm_id.to_string()),
            manufacturer: None,
            extended: Vec::new(),
            channels,
            is_default,
        }
    }

    #[test]
    fn parses_proc_asound_cards_with_vendor_and_long_names() {
        let cards = parse_proc_asound_cards(ISSUE_23_CARDS);
        assert_eq!(cards.len(), 3);
        assert_eq!(cards[0].card_index, 0);
        assert_eq!(cards[0].card_id, "Device");
        assert_eq!(cards[0].driver, "USB-Audio");
        assert_eq!(cards[0].short_name, "USB Composite Device");
        assert!(cards[0].long_name.contains("Jieli Technology"));
        assert_eq!(cards[2].card_index, 3);
        assert_eq!(cards[2].card_id, "PCH");
        assert_eq!(cards[2].short_name, "HDA Intel PCH");
    }

    fn build_issue_23_catalog() -> AudioDeviceCatalog {
        let cards = parse_proc_asound_cards(ISSUE_23_CARDS);
        let raw_inputs = vec![
            cand(
                "Playback/recording through the PulseAudio sound server",
                "pulse",
                2,
                false,
            ),
            cand("PipeWire Sound Server", "pipewire", 2, true),
            cand("JACK Audio Connection Kit", "jack", 2, false),
            cand("Default Audio Device", "default", 2, false),
            cand(
                "USB Composite Device, USB Audio",
                "usbstream:CARD=Device",
                2,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "front:CARD=Device,DEV=0",
                2,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "sysdefault:CARD=Device",
                1,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "dsnoop:CARD=Device,DEV=0",
                1,
                false,
            ),
            cand(
                "HDA Intel PCH, ALC256 Analog",
                "sysdefault:CARD=PCH",
                2,
                false,
            ),
            cand(
                "Discard all samples (playback) or generate zero samples (capture)",
                "null",
                2,
                false,
            ),
        ];
        let raw_outputs = vec![
            cand("PipeWire Sound Server", "pipewire", 2, true),
            cand("JACK Audio Connection Kit", "jack", 2, false),
            cand(
                "USB Composite Device, USB Audio",
                "surround21:CARD=Device,DEV=0",
                4,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "surround40:CARD=Device,DEV=0",
                4,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "surround51:CARD=Device,DEV=0",
                6,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "surround71:CARD=Device,DEV=0",
                8,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "usbstream:CARD=Device",
                2,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "front:CARD=Device,DEV=0",
                2,
                false,
            ),
            cand(
                "USB Composite Device, USB Audio",
                "sysdefault:CARD=Device",
                2,
                false,
            ),
            cand(
                "HDA Intel PCH, ALC256 Analog",
                "sysdefault:CARD=PCH",
                2,
                false,
            ),
            cand("HDA Intel PCH, HDMI 0", "hdmi:CARD=PCH,DEV=0", 2, false),
        ];
        build_linux_device_catalog(
            &raw_inputs,
            &raw_outputs,
            &cards,
            LinuxAudioEnv {
                pipewire_running: true,
                jack_active: false,
            },
        )
    }

    #[test]
    fn deduplicates_jieli_alsa_pcm_aliases_and_names_hardware_clearly() {
        let catalog = build_issue_23_catalog();
        assert_eq!(catalog.driver_backend, "PipeWire (ALSA)");

        let primary_jieli_outputs: Vec<&CatalogAudioDevice> = catalog
            .outputs
            .iter()
            .filter(|d| !d.is_advanced && d.name.contains("CARD=Device"))
            .collect();
        assert_eq!(primary_jieli_outputs.len(), 1);
        assert_eq!(primary_jieli_outputs[0].name, "sysdefault:CARD=Device");
        assert_eq!(
            primary_jieli_outputs[0].display_name,
            "USB Composite Device (Jieli Technology)"
        );
        assert_eq!(primary_jieli_outputs[0].direction, "duplex");
        assert_eq!(primary_jieli_outputs[0].backend, "ALSA");
        assert!(!primary_jieli_outputs[0].is_virtual);

        let advanced_jieli_outputs: Vec<&CatalogAudioDevice> = catalog
            .outputs
            .iter()
            .filter(|d| d.is_advanced && d.name.contains("CARD=Device"))
            .collect();
        assert_eq!(advanced_jieli_outputs.len(), 6);
        assert!(
            advanced_jieli_outputs
                .iter()
                .any(|d| d.display_name.contains("[surround51]"))
        );
        assert!(
            advanced_jieli_outputs
                .iter()
                .any(|d| d.display_name.contains("[usbstream]"))
        );
        let surround51 = catalog
            .outputs
            .iter()
            .find(|d| d.name == "surround51:CARD=Device,DEV=0")
            .expect("surround51 should be preserved in advanced list");
        assert!(surround51.is_advanced);
        assert_eq!(surround51.direction, "output");

        let dsnoop_in = catalog
            .inputs
            .iter()
            .find(|d| d.name == "dsnoop:CARD=Device,DEV=0")
            .expect("dsnoop should be preserved in advanced list");
        assert!(dsnoop_in.is_advanced);
        assert_eq!(dsnoop_in.direction, "input");

        assert_eq!(catalog.recommended_input.as_deref(), Some("pipewire"));
        assert_eq!(catalog.recommended_output.as_deref(), Some("pipewire"));
    }

    #[test]
    fn deduplicates_hdmi_and_plughw_digital_aliases_by_subdevice() {
        let cards = parse_proc_asound_cards(ISSUE_23_CARDS);
        let raw_outputs = vec![
            cand("HDA Intel PCH, HDMI 0", "plughw:CARD=PCH,DEV=3", 2, false),
            cand("HDA Intel PCH, HDMI 0", "hdmi:CARD=PCH,DEV=0", 2, false),
        ];
        let catalog =
            build_linux_device_catalog(&[], &raw_outputs, &cards, LinuxAudioEnv::default());
        let primary_hdmi: Vec<&CatalogAudioDevice> =
            catalog.outputs.iter().filter(|d| !d.is_advanced).collect();
        assert_eq!(primary_hdmi.len(), 1);
        assert_eq!(primary_hdmi[0].name, "hdmi:CARD=PCH,DEV=0");
        assert_eq!(primary_hdmi[0].direction, "output");
    }

    #[test]
    fn separates_hdmi_output_from_analog_duplex_and_hides_null_plugin() {
        let catalog = build_issue_23_catalog();
        let pch_hdmi = catalog
            .outputs
            .iter()
            .find(|d| d.name == "hdmi:CARD=PCH,DEV=0")
            .expect("HDMI output should be preserved");
        assert!(!pch_hdmi.is_advanced);
        assert_eq!(pch_hdmi.direction, "output");
        assert!(pch_hdmi.display_name.contains("HDMI"));

        let pch_analog = catalog
            .inputs
            .iter()
            .find(|d| d.name == "sysdefault:CARD=PCH")
            .expect("PCH analog input should be present");
        assert_eq!(pch_analog.direction, "duplex");
        assert_eq!(pch_analog.display_name, "HDA Intel PCH — ALC256 Analog");

        let null_in = catalog
            .inputs
            .iter()
            .find(|d| d.name == "null")
            .expect("null entry preserved for advanced");
        assert!(null_in.is_advanced);
    }

    #[test]
    fn prioritizes_jack_when_launched_under_pw_jack() {
        let raw = vec![
            cand("PipeWire Sound Server", "pipewire", 2, true),
            cand("JACK Audio Connection Kit", "jack", 2, false),
            cand(
                "HDA Intel PCH, ALC256 Analog",
                "sysdefault:CARD=PCH",
                2,
                false,
            ),
        ];
        let catalog = build_linux_device_catalog(
            &raw,
            &raw,
            &[],
            LinuxAudioEnv {
                pipewire_running: true,
                jack_active: true,
            },
        );
        assert_eq!(catalog.driver_backend, "JACK (ALSA)");
        assert_eq!(catalog.recommended_input.as_deref(), Some("jack"));
    }

    #[test]
    fn never_promotes_usbstream_only_endpoint_to_primary() {
        let cards = parse_proc_asound_cards(ISSUE_23_CARDS);
        let raw = vec![cand(
            "USB Composite Device, USB Audio",
            "usbstream:CARD=Device",
            2,
            false,
        )];
        let catalog = build_linux_device_catalog(&raw, &raw, &cards, LinuxAudioEnv::default());
        assert_eq!(catalog.inputs.len(), 1);
        assert!(catalog.inputs[0].is_advanced);
    }

    #[test]
    fn standard_catalog_marks_duplex_and_preserves_names() {
        let raw_in = vec![
            cand(
                "Focusrite Scarlett 2i2 USB",
                "Focusrite Scarlett 2i2 USB",
                2,
                false,
            ),
            cand("MacBook Pro Microphone", "MacBook Pro Microphone", 1, true),
        ];
        let raw_out = vec![
            cand(
                "Focusrite Scarlett 2i2 USB",
                "Focusrite Scarlett 2i2 USB",
                2,
                false,
            ),
            cand("MacBook Pro Speakers", "MacBook Pro Speakers", 2, true),
        ];
        let catalog = build_standard_device_catalog("CoreAudio", &raw_in, &raw_out);
        assert_eq!(
            catalog.recommended_input.as_deref(),
            Some("Focusrite Scarlett 2i2 USB")
        );
        assert_eq!(catalog.inputs[0].direction, "duplex");
        assert_eq!(catalog.inputs[1].direction, "input");
        assert_eq!(catalog.outputs[1].direction, "output");
        assert!(!catalog.inputs.iter().any(|d| d.is_advanced));
    }
}
