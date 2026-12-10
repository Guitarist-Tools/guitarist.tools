//! NAM Rig Builder signal-chain model, Guitar & Bass factory presets, and pedalboard definitions.

use serde::{Deserialize, Serialize};

use crate::music::InstrumentKind;

/// Pedal slot position relative to the NAM amp head.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PedalRail {
    PreAmp,
    PostFx,
}

/// Supported stompbox pedal models in the Rig Builder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PedalKind {
    Ts808,
    Compressor,
    NoiseGate,
    ProCoRat,
    BigMuff,
    Chorus,
    Phaser,
    AnalogDelay,
    SpringReverb,
    GraphicEq,
}

impl PedalKind {
    pub const fn brand(self) -> &'static str {
        match self {
            Self::Ts808 => "IBANEZ",
            Self::Compressor | Self::Phaser | Self::AnalogDelay => "MXR",
            Self::NoiseGate => "ISP",
            Self::ProCoRat => "PRO CO",
            Self::BigMuff => "ELECTRO-HARMONIX",
            Self::Chorus | Self::GraphicEq => "BOSS",
            Self::SpringReverb => "FENDER",
        }
    }

    pub const fn model(self) -> &'static str {
        match self {
            Self::Ts808 => "TUBE SCREAMER",
            Self::Compressor => "DYNA COMP",
            Self::NoiseGate => "DECIMATOR II",
            Self::ProCoRat => "RAT 2",
            Self::BigMuff => "BIG MUFF PI",
            Self::Chorus => "CE-2W CHORUS",
            Self::Phaser => "PHASE 90",
            Self::AnalogDelay => "CARBON COPY",
            Self::SpringReverb => "'63 Reverb",
            Self::GraphicEq => "GE-7 EQ",
        }
    }

    pub const fn code(self) -> &'static str {
        match self {
            Self::Ts808 => "TS808",
            Self::Compressor => "M102",
            Self::NoiseGate => "G-STRING",
            Self::ProCoRat => "RAT2",
            Self::BigMuff => "NYC",
            Self::Chorus => "CE-2W",
            Self::Phaser => "M101",
            Self::AnalogDelay => "M169",
            Self::SpringReverb => "FRV-1",
            Self::GraphicEq => "GE-7",
        }
    }

    pub const fn color_hex(self) -> u32 {
        match self {
            Self::Ts808 => 0x001a_9a48,
            Self::Compressor => 0x00b9_1c1c,
            Self::NoiseGate => 0x0027_272a,
            Self::ProCoRat => 0x0018_181b,
            Self::BigMuff => 0x0064_748b,
            Self::Chorus => 0x0002_84c7,
            Self::Phaser => 0x00d9_7706,
            Self::AnalogDelay => 0x0006_5f46,
            Self::SpringReverb => 0x004e_3a2c,
            Self::GraphicEq => 0x003f_3f46,
        }
    }
}

/// Configurable stompbox instance on the signal chain.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigPedal {
    pub id: String,
    pub kind: PedalKind,
    pub rail: PedalRail,
    pub enabled: bool,
    pub knob_a: f32,
    pub knob_b: f32,
    pub knob_c: f32,
}

/// Complete saved NAM + Cab IR + Pedalboard rig preset.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RigPreset {
    pub id: String,
    pub name: String,
    pub instrument: InstrumentKind,
    pub amp_brand: String,
    pub amp_model: String,
    pub cab_brand: String,
    pub cab_model: String,
    pub nam_enabled: bool,
    pub cab_enabled: bool,
    pub input_gain_db: f32,
    pub output_db: f32,
    pub gate_threshold_db: f32,
    pub bass_db: f32,
    pub mid_db: f32,
    pub treble_db: f32,
    pub presence_db: f32,
    pub pedals: Vec<RigPedal>,
}

impl RigPreset {
    /// Produces the concise signal chain summary bar (`TS808 → 5150 III NAM + Mesa 4×12`).
    pub fn signal_chain_summary(&self) -> String {
        let mut parts: Vec<String> = self
            .pedals
            .iter()
            .filter(|p| p.rail == PedalRail::PreAmp && p.enabled)
            .map(|p| p.kind.code().to_string())
            .collect();
        let amp_part = format!("{} NAM + {}", self.amp_model, self.cab_brand);
        parts.push(amp_part);
        for p in self
            .pedals
            .iter()
            .filter(|p| p.rail == PedalRail::PostFx && p.enabled)
        {
            parts.push(p.kind.code().to_string());
        }
        parts.join(" → ")
    }
}

/// Returns all 8 built-in Guitar & Bass factory rig presets matching `RigBuilderPage`.
#[expect(
    clippy::too_many_lines,
    reason = "Static catalog of 10 factory Guitar and Bass rig presets"
)]
pub fn factory_rig_presets() -> Vec<RigPreset> {
    vec![
        RigPreset {
            id: "modern-metal-5150".to_string(),
            name: "Modern Metal (5150 III + Mesa)".to_string(),
            instrument: InstrumentKind::Guitar,
            amp_brand: "EVH".to_string(),
            amp_model: "5150 III · 100W".to_string(),
            cab_brand: "MESA".to_string(),
            cab_model: "4×12 RECTIFIER".to_string(),
            nam_enabled: true,
            cab_enabled: true,
            input_gain_db: 2.0,
            output_db: -1.5,
            gate_threshold_db: -52.0,
            bass_db: 1.5,
            mid_db: -0.5,
            treble_db: 2.0,
            presence_db: 2.5,
            pedals: vec![
                RigPedal {
                    id: "p-ts808".to_string(),
                    kind: PedalKind::Ts808,
                    rail: PedalRail::PreAmp,
                    enabled: true,
                    knob_a: 0.12,
                    knob_b: 0.62,
                    knob_c: 0.85,
                },
                RigPedal {
                    id: "p-reverb".to_string(),
                    kind: PedalKind::SpringReverb,
                    rail: PedalRail::PostFx,
                    enabled: false,
                    knob_a: 0.35,
                    knob_b: 0.48,
                    knob_c: 0.25,
                },
            ],
        },
        make_simple_rig(
            "british-crunch-jcm800",
            "British Crunch (JCM800 + Greenback)",
            InstrumentKind::Guitar,
            "MARSHALL",
            "JCM800 · 2203",
            "MARSHALL",
            "4×12 GREENBACK",
            PedalKind::Ts808,
        ),
        make_simple_rig(
            "clean-twin-reverb",
            "Studio Clean (Twin Reverb + '63)",
            InstrumentKind::Guitar,
            "FENDER",
            "TWIN REVERB · 85W",
            "FENDER",
            "2×12 JENSEN",
            PedalKind::Compressor,
        ),
        make_simple_rig(
            "edge-of-breakup-ac30",
            "Chime Crunch (AC30 + Alnico Blue)",
            InstrumentKind::Guitar,
            "VOX",
            "AC30 TOP BOOST",
            "VOX",
            "2×12 ALNICO BLUE",
            PedalKind::Compressor,
        ),
        make_simple_rig(
            "lead-solo-slo100",
            "Liquid Lead (SLO-100 + Delay)",
            InstrumentKind::Guitar,
            "SOLDANO",
            "SLO-100 · OVERDRIVE",
            "MESA",
            "4×12 V30",
            PedalKind::Ts808,
        ),
        make_simple_rig(
            "blues-deluxe-tweed",
            "Texas Blues (Deluxe Reverb + TS808)",
            InstrumentKind::Guitar,
            "FENDER",
            "DELUXE REVERB · 22W",
            "FENDER",
            "1×12 OXFORD",
            PedalKind::Ts808,
        ),
        make_simple_rig(
            "prog-djent-7string",
            "Tight 7-String (Archon + Gate)",
            InstrumentKind::Guitar,
            "PRS",
            "ARCHON · 100W",
            "ZILLA",
            "2×12 V30",
            PedalKind::NoiseGate,
        ),
        make_simple_rig(
            "shoegaze-ambient-jc120",
            "Ambient Stereo (JC-120 + Chorus)",
            InstrumentKind::Guitar,
            "ROLAND",
            "JC-120 JAZZ CHORUS",
            "ROLAND",
            "2×12 STEREO",
            PedalKind::Chorus,
        ),
        make_simple_rig(
            "bass-svt-810",
            "Classic Bass (SVT-CL + 8×10 Fridge)",
            InstrumentKind::Bass,
            "AMPEG",
            "SVT CLASSIC · 300W",
            "AMPEG",
            "8×10 FRIDGE",
            PedalKind::Compressor,
        ),
        make_simple_rig(
            "bass-darkglass-modern",
            "Modern Metal Bass (B7K + 4×10)",
            InstrumentKind::Bass,
            "DARKGLASS",
            "MICROTUBES B7K",
            "AMPEG",
            "4×10 HLF",
            PedalKind::NoiseGate,
        ),
    ]
}

#[expect(clippy::too_many_arguments, reason = "Compact factory preset builder")]
fn make_simple_rig(
    id: &str,
    name: &str,
    instrument: InstrumentKind,
    amp_brand: &str,
    amp_model: &str,
    cab_brand: &str,
    cab_model: &str,
    pre_pedal: PedalKind,
) -> RigPreset {
    RigPreset {
        id: id.to_string(),
        name: name.to_string(),
        instrument,
        amp_brand: amp_brand.to_string(),
        amp_model: amp_model.to_string(),
        cab_brand: cab_brand.to_string(),
        cab_model: cab_model.to_string(),
        nam_enabled: true,
        cab_enabled: true,
        input_gain_db: 0.0,
        output_db: 0.0,
        gate_threshold_db: -58.0,
        bass_db: 0.0,
        mid_db: 0.0,
        treble_db: 0.0,
        presence_db: 0.0,
        pedals: vec![
            RigPedal {
                id: format!("p-{id}-pre"),
                kind: pre_pedal,
                rail: PedalRail::PreAmp,
                enabled: true,
                knob_a: 0.35,
                knob_b: 0.55,
                knob_c: 0.70,
            },
            RigPedal {
                id: format!("p-{id}-post"),
                kind: PedalKind::SpringReverb,
                rail: PedalRail::PostFx,
                enabled: true,
                knob_a: 0.30,
                knob_b: 0.45,
                knob_c: 0.28,
            },
        ],
    }
}
