//! Shared zero-allocation metronome sample player, master tempo clock, and musical note
//! durations for BPM-synced effects.
//!
//! Used by both `rig-core` (standalone `rig-egui` / native live rig) and `src-tauri`'s rhythm
//! engine so the click voice and tempo math have a single source of truth.

use std::f32::consts::TAU;

use serde::{Deserialize, Serialize};

pub const MIN_BPM: f64 = 30.0;
pub const MAX_BPM: f64 = 300.0;
pub const DEFAULT_BPM: f64 = 120.0;

/// Click timbre options matching the desktop and web metronome.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[repr(u8)]
pub enum ClickSound {
    #[default]
    Wood = 0,
    Synth = 1,
    Cowbell = 2,
    ClaveWarm = 3,
    ClaveLow = 4,
    ClaveAfrican = 5,
    ClaveMeinl = 6,
}

impl ClickSound {
    pub const ALL: &'static [Self] = &[
        Self::Wood,
        Self::Synth,
        Self::Cowbell,
        Self::ClaveWarm,
        Self::ClaveLow,
        Self::ClaveAfrican,
        Self::ClaveMeinl,
    ];

    pub const fn as_code(self) -> u8 {
        self as u8
    }

    /// The web app calls the standalone rig's historic `wood` preset `woodblock`.
    pub const fn web_key(self) -> &'static str {
        match self {
            Self::Wood => "woodblock",
            Self::Synth => "synth",
            Self::Cowbell => "cowbell",
            Self::ClaveWarm => "clave-warm",
            Self::ClaveLow => "clave-low",
            Self::ClaveAfrican => "clave-african",
            Self::ClaveMeinl => "clave-meinl",
        }
    }

    pub fn from_web_key(key: &str) -> Option<Self> {
        Self::ALL
            .iter()
            .copied()
            .find(|sound| sound.web_key() == key)
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::Wood => "Wood",
            Self::Synth => "Synth",
            Self::Cowbell => "Cowbell",
            Self::ClaveWarm => "Clave Warm",
            Self::ClaveLow => "Clave Low",
            Self::ClaveAfrican => "African",
            Self::ClaveMeinl => "Meinl",
        }
    }
}

/// Musical time signature (e.g. `4/4`, `3/4`, `6/8`, `5/4`, `7/8`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimeSignature {
    pub numerator: u8,
    pub denominator: u8,
}

impl Default for TimeSignature {
    fn default() -> Self {
        Self::FOUR_FOUR
    }
}

impl TimeSignature {
    pub const TWO_FOUR: Self = Self {
        numerator: 2,
        denominator: 4,
    };
    pub const THREE_FOUR: Self = Self {
        numerator: 3,
        denominator: 4,
    };
    pub const FOUR_FOUR: Self = Self {
        numerator: 4,
        denominator: 4,
    };
    pub const FIVE_FOUR: Self = Self {
        numerator: 5,
        denominator: 4,
    };
    pub const SIX_EIGHT: Self = Self {
        numerator: 6,
        denominator: 8,
    };
    pub const SEVEN_EIGHT: Self = Self {
        numerator: 7,
        denominator: 8,
    };
    pub const NINE_EIGHT: Self = Self {
        numerator: 9,
        denominator: 8,
    };
    pub const TWELVE_EIGHT: Self = Self {
        numerator: 12,
        denominator: 8,
    };

    pub const PRESETS: &'static [Self] = &[
        Self::TWO_FOUR,
        Self::THREE_FOUR,
        Self::FOUR_FOUR,
        Self::FIVE_FOUR,
        Self::SIX_EIGHT,
        Self::SEVEN_EIGHT,
        Self::NINE_EIGHT,
        Self::TWELVE_EIGHT,
    ];

    pub const fn new(numerator: u8, denominator: u8) -> Self {
        let num = if numerator < 1 {
            1
        } else if numerator > 16 {
            16
        } else {
            numerator
        };
        let den = match denominator {
            2 | 4 | 8 | 16 => denominator,
            _ => 4,
        };
        Self {
            numerator: num,
            denominator: den,
        }
    }

    /// Length of one beat (denominator unit) in quarter notes (`1.0` for x/4, `0.5` for x/8).
    pub fn beat_quarters(self) -> f64 {
        4.0 / f64::from(self.denominator.max(1))
    }

    /// Length of one full bar in quarter notes (e.g. `4.0` for 4/4, `3.0` for 3/4 or 6/8).
    pub fn bar_quarters(self) -> f64 {
        f64::from(self.numerator.max(1)) * self.beat_quarters()
    }

    /// True for compound eighth-note meters (`6/8`, `9/8`, `12/8`) where beats group in threes.
    pub const fn is_compound_eighth(self) -> bool {
        self.denominator == 8 && self.numerator >= 6 && self.numerator.is_multiple_of(3)
    }

    pub const fn label(self) -> &'static str {
        match (self.numerator, self.denominator) {
            (2, 4) => "2/4",
            (3, 4) => "3/4",
            (4, 4) => "4/4",
            (5, 4) => "5/4",
            (6, 8) => "6/8",
            (7, 8) => "7/8",
            (9, 8) => "9/8",
            (12, 8) => "12/8",
            _ => "Custom",
        }
    }
}

/// Click subdivision per beat for the metronome click track.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MetronomeSubdivision {
    #[default]
    Beat,
    Eighth,
    Triplet,
    Sixteenth,
}

impl MetronomeSubdivision {
    pub const ALL: &'static [Self] = &[Self::Beat, Self::Eighth, Self::Triplet, Self::Sixteenth];

    pub const fn clicks_per_beat(self) -> u8 {
        match self {
            Self::Beat => 1,
            Self::Eighth => 2,
            Self::Triplet => 3,
            Self::Sixteenth => 4,
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Self::Beat => "1x",
            Self::Eighth => "2x",
            Self::Triplet => "3x (T)",
            Self::Sixteenth => "4x",
        }
    }
}

/// Musical note durations from 1/16th up to 1 bar, including straight, dotted, and triplet values.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum NoteDuration {
    SixteenthTriplet,
    Sixteenth,
    SixteenthDotted,
    EighthTriplet,
    Eighth,
    EighthDotted,
    QuarterTriplet,
    #[default]
    Quarter,
    QuarterDotted,
    HalfTriplet,
    Half,
    HalfDotted,
    Bar,
}

impl NoteDuration {
    pub const ALL: &'static [Self] = &[
        Self::SixteenthTriplet,
        Self::Sixteenth,
        Self::SixteenthDotted,
        Self::EighthTriplet,
        Self::Eighth,
        Self::EighthDotted,
        Self::QuarterTriplet,
        Self::Quarter,
        Self::QuarterDotted,
        Self::HalfTriplet,
        Self::Half,
        Self::HalfDotted,
        Self::Bar,
    ];

    pub const fn label(self) -> &'static str {
        match self {
            Self::SixteenthTriplet => "1/16 T",
            Self::Sixteenth => "1/16",
            Self::SixteenthDotted => "1/16 .",
            Self::EighthTriplet => "1/8 T",
            Self::Eighth => "1/8",
            Self::EighthDotted => "1/8 .",
            Self::QuarterTriplet => "1/4 T",
            Self::Quarter => "1/4",
            Self::QuarterDotted => "1/4 .",
            Self::HalfTriplet => "1/2 T",
            Self::Half => "1/2",
            Self::HalfDotted => "1/2 .",
            Self::Bar => "1 Bar",
        }
    }

    pub const fn as_index(self) -> usize {
        match self {
            Self::SixteenthTriplet => 0,
            Self::Sixteenth => 1,
            Self::SixteenthDotted => 2,
            Self::EighthTriplet => 3,
            Self::Eighth => 4,
            Self::EighthDotted => 5,
            Self::QuarterTriplet => 6,
            Self::Quarter => 7,
            Self::QuarterDotted => 8,
            Self::HalfTriplet => 9,
            Self::Half => 10,
            Self::HalfDotted => 11,
            Self::Bar => 12,
        }
    }

    pub fn from_index(index: usize) -> Self {
        Self::ALL.get(index).copied().unwrap_or(Self::Quarter)
    }

    /// Duration expressed in quarter notes. `Bar` adapts to the active `TimeSignature`.
    pub fn quarters(self, time_sig: TimeSignature) -> f64 {
        match self {
            Self::SixteenthTriplet => 1.0 / 6.0,
            Self::Sixteenth => 0.25,
            Self::SixteenthDotted => 0.375,
            Self::EighthTriplet => 1.0 / 3.0,
            Self::Eighth => 0.5,
            Self::EighthDotted => 0.75,
            Self::QuarterTriplet => 2.0 / 3.0,
            Self::Quarter => 1.0,
            Self::QuarterDotted => 1.5,
            Self::HalfTriplet => 4.0 / 3.0,
            Self::Half => 2.0,
            Self::HalfDotted => 3.0,
            Self::Bar => time_sig.bar_quarters(),
        }
    }

    /// Duration in seconds at the given `bpm` and `time_sig`.
    pub fn seconds(self, bpm: f64, time_sig: TimeSignature) -> f64 {
        let clamped_bpm = bpm.clamp(MIN_BPM, MAX_BPM);
        (60.0 / clamped_bpm) * self.quarters(time_sig)
    }

    /// LFO frequency in Hz whose cycle period equals this note duration.
    pub fn hz(self, bpm: f64, time_sig: TimeSignature) -> f64 {
        1.0 / self.seconds(bpm, time_sig).max(1e-6)
    }
}

/// Complete metronome & master tempo configuration sent from the UI to the audio thread.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetronomeConfig {
    pub playing: bool,
    pub bpm: f64,
    pub time_sig: TimeSignature,
    pub subdivision: MetronomeSubdivision,
    pub volume: f32,
    pub sound: ClickSound,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent_sound: Option<ClickSound>,
}

impl Default for MetronomeConfig {
    fn default() -> Self {
        Self {
            playing: false,
            bpm: DEFAULT_BPM,
            time_sig: TimeSignature::FOUR_FOUR,
            subdivision: MetronomeSubdivision::Beat,
            volume: 0.7,
            sound: ClickSound::Wood,
            accent_sound: None,
        }
    }
}

impl MetronomeConfig {
    #[must_use]
    pub const fn sanitized(mut self) -> Self {
        self.bpm = if self.bpm.is_finite() {
            self.bpm.clamp(MIN_BPM, MAX_BPM)
        } else {
            DEFAULT_BPM
        };
        self.time_sig = TimeSignature::new(self.time_sig.numerator, self.time_sig.denominator);
        self.volume = if self.volume.is_finite() {
            self.volume.clamp(0.0, 1.0)
        } else {
            0.7
        };
        self
    }
}

/// Lock-free telemetry snapshot exposed from the audio thread to the UI for beat LEDs.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetronomeStatus {
    pub playing: bool,
    pub bpm: f64,
    pub beat_in_bar: u8,
    pub beats_per_bar: u8,
    pub bar_index: u32,
    /// `0.0..1.0` progress through the current beat.
    pub beat_phase: f32,
}

// The web player uses the same mono PCM16 WAVs. Each tier includes its own gain.
const CLICK_WAVS: [[&[u8]; 3]; ClickSound::ALL.len()] = [
    [
        include_bytes!("../assets/metronome/woodblock-subdivision.wav"),
        include_bytes!("../assets/metronome/woodblock-beat.wav"),
        include_bytes!("../assets/metronome/woodblock-accent.wav"),
    ],
    [
        include_bytes!("../assets/metronome/synth-subdivision.wav"),
        include_bytes!("../assets/metronome/synth-beat.wav"),
        include_bytes!("../assets/metronome/synth-accent.wav"),
    ],
    [
        include_bytes!("../assets/metronome/cowbell-subdivision.wav"),
        include_bytes!("../assets/metronome/cowbell-beat.wav"),
        include_bytes!("../assets/metronome/cowbell-accent.wav"),
    ],
    [
        include_bytes!("../assets/metronome/clave-warm-subdivision.wav"),
        include_bytes!("../assets/metronome/clave-warm-beat.wav"),
        include_bytes!("../assets/metronome/clave-warm-accent.wav"),
    ],
    [
        include_bytes!("../assets/metronome/clave-low-subdivision.wav"),
        include_bytes!("../assets/metronome/clave-low-beat.wav"),
        include_bytes!("../assets/metronome/clave-low-accent.wav"),
    ],
    [
        include_bytes!("../assets/metronome/clave-african-subdivision.wav"),
        include_bytes!("../assets/metronome/clave-african-beat.wav"),
        include_bytes!("../assets/metronome/clave-african-accent.wav"),
    ],
    [
        include_bytes!("../assets/metronome/clave-meinl-subdivision.wav"),
        include_bytes!("../assets/metronome/clave-meinl-beat.wav"),
        include_bytes!("../assets/metronome/clave-meinl-accent.wav"),
    ],
];
const CLICK_RATE: f64 = 48_000.0;
const WAV_HEADER: usize = 44;

#[derive(Clone, Copy)]
struct Click {
    frames: &'static [[u8; 2]],
    position: f64,
    step: f64,
}

impl Click {
    const SILENT: Self = Self {
        frames: &[],
        position: 0.0,
        step: 0.0,
    };

    fn next_sample(&mut self) -> Option<f32> {
        let index = self.position as usize;
        let first = f32::from(i16::from_le_bytes(*self.frames.get(index)?));
        let next = self.frames.get(index + 1).copied().unwrap_or_default();
        let second = f32::from(i16::from_le_bytes(next));
        let fraction = (self.position - index as f64) as f32;
        self.position += self.step;
        Some((first + (second - first) * fraction) / 32_768.0)
    }
}

// A 100 ms bell can span 12 ticks of the 96-tick trainer grid at 300 BPM.
const MAX_CLICKS: usize = 12;

/// Mix click tails in the output callback without allocating or reading files.
pub struct ClickVoice {
    clicks: [Click; MAX_CLICKS],
    active: usize,
    ping_remaining: u32,
    ping_total: u32,
    ping_phase: f32,
}

impl Default for ClickVoice {
    fn default() -> Self {
        Self::new()
    }
}

impl ClickVoice {
    pub const fn new() -> Self {
        Self {
            clicks: [Click::SILENT; MAX_CLICKS],
            active: 0,
            ping_remaining: 0,
            ping_total: 0,
            ping_phase: 0.0,
        }
    }

    /// Triggers a click voice with 3-tier dynamic hierarchy: 2 = bar accent, 1 = beat, 0 = subdivision.
    pub fn trigger_click(&mut self, sample_rate: f32, click_tier: u8, sound_kind: u8) {
        let tiers = CLICK_WAVS
            .get(usize::from(sound_kind))
            .unwrap_or(&CLICK_WAVS[0]);
        let wav = tiers.get(usize::from(click_tier)).unwrap_or(&tiers[0]);
        self.ping_remaining = 0;
        // Keep newest first so only the oldest tail is dropped if the pool fills.
        self.active = (self.active + 1).min(MAX_CLICKS);
        self.clicks[..self.active].rotate_right(1);
        self.clicks[0] = Click {
            frames: wav[WAV_HEADER..].as_chunks::<2>().0,
            position: 0.0,
            step: CLICK_RATE / f64::from(sample_rate.max(1.0)),
        };
    }

    /// Fires a razor-sharp 3ms high-frequency impulse burst used by the loopback ping latency test.
    pub fn trigger_loopback_ping(&mut self, sample_rate: f32) {
        self.active = 0;
        self.ping_total = (sample_rate * 0.003).max(24.0) as u32;
        self.ping_remaining = self.ping_total;
        self.ping_phase = 0.0;
    }

    pub fn next_sample(&mut self, sample_rate: f32) -> f32 {
        if self.ping_remaining > 0 {
            let progress = 1.0 - self.ping_remaining as f32 / self.ping_total as f32;
            let freq = 2800.0 + 1400.0 * progress;
            self.ping_phase = (self.ping_phase + TAU * freq / sample_rate) % TAU;
            self.ping_remaining -= 1;
            return self.ping_phase.sin() * (1.0 - progress).powf(0.8) * 0.85;
        }
        let mut mix = 0.0;
        let mut active = 0;
        for (i, click) in self.clicks[..self.active].iter_mut().enumerate() {
            if let Some(sample) = click.next_sample() {
                mix += sample;
                active = i + 1;
            }
        }
        self.active = active;
        mix
    }
}

/// Returns the click tier (`Some(2)` downbeat, `Some(1)` beat, `Some(0)` subdivision) for a 16th-note slot.
/// `subdivision_code`: 0 = half (1/2), 1 = quarter (1/4), 2 = eighth (1/8), 3 = sixteenth (1/16).
pub const fn click_tier_for_slot(slot_in_bar: u32, subdivision_code: u8) -> Option<u8> {
    let step: u32 = match subdivision_code {
        0 => 8,
        2 => 2,
        3 => 1,
        _ => 4,
    };
    if !slot_in_bar.is_multiple_of(step) {
        return None;
    }
    if slot_in_bar == 0 {
        Some(2)
    } else if slot_in_bar.is_multiple_of(4) {
        Some(1)
    } else {
        Some(0)
    }
}

/// Sample-accurate master tempo clock + click generator for real-time audio callbacks.
///
/// Always advances `quarter_pos` at the active BPM (so tempo-synced LFOs stay locked even when
/// the audible click is stopped). Starting playback resets `quarter_pos` to `0.0` so beat 1
/// and all phase-locked FX align cleanly.
pub struct MetronomeEngine {
    sample_rate: f64,
    config: MetronomeConfig,
    voice: ClickVoice,
    /// Continuous monotonic position in quarter notes.
    quarter_pos: f64,
    /// Index of the last triggered click slot while playing (`None` before the first downbeat).
    last_slot_index: Option<u64>,
    bar_index: u32,
    beat_in_bar: u8,
    beat_phase: f32,
}

impl MetronomeEngine {
    pub fn new(sample_rate: f64) -> Self {
        Self {
            sample_rate: sample_rate.max(8_000.0),
            config: MetronomeConfig::default(),
            voice: ClickVoice::new(),
            quarter_pos: 0.0,
            last_slot_index: None,
            bar_index: 0,
            beat_in_bar: 0,
            beat_phase: 0.0,
        }
    }

    pub const fn config(&self) -> MetronomeConfig {
        self.config
    }

    pub const fn quarter_pos(&self) -> f64 {
        self.quarter_pos
    }

    pub fn set_config(&mut self, next: MetronomeConfig) {
        let next = next.sanitized();
        let was_playing = self.config.playing;
        let time_sig_changed = self.config.time_sig != next.time_sig;
        let sub_changed = self.config.subdivision != next.subdivision;
        self.config = next;

        if next.playing && !was_playing {
            // Align beat 1 and phase-locked FX cleanly on Start.
            self.quarter_pos = 0.0;
            self.last_slot_index = None;
            self.bar_index = 0;
            self.beat_in_bar = 0;
            self.beat_phase = 0.0;
        } else if !next.playing && was_playing {
            self.last_slot_index = None;
            self.beat_in_bar = 0;
            self.beat_phase = 0.0;
        } else if next.playing && (time_sig_changed || sub_changed) {
            // Re-anchor slot index to the current position so changing meter/subdivision mid-bar
            // doesn't fire a burst of catch-up clicks.
            let slot_quarters =
                next.time_sig.beat_quarters() / f64::from(next.subdivision.clicks_per_beat());
            self.last_slot_index = Some((self.quarter_pos / slot_quarters).floor() as u64);
        }
    }

    /// Advances the master clock by one sample and returns the metronome click audio sample.
    #[inline]
    pub fn next_sample(&mut self) -> f32 {
        let quarters_per_sample = (self.config.bpm / 60.0) / self.sample_rate;
        let beat_q = self.config.time_sig.beat_quarters();
        let beats_per_bar = u64::from(self.config.time_sig.numerator.max(1));

        if self.config.playing {
            let subs = u64::from(self.config.subdivision.clicks_per_beat());
            let slot_q = beat_q / (subs as f64);
            let slot_idx = (self.quarter_pos / slot_q).floor() as u64;

            if self.last_slot_index != Some(slot_idx) {
                self.last_slot_index = Some(slot_idx);
                let slots_per_bar = beats_per_bar * subs;
                let slot_in_bar = slot_idx % slots_per_bar;
                let beat_idx = (slot_in_bar / subs) as u8;
                let sub_idx = slot_in_bar % subs;

                let tier = if slot_in_bar == 0 {
                    2
                } else if sub_idx == 0 {
                    u8::from(
                        !self.config.time_sig.is_compound_eighth() || beat_idx.is_multiple_of(3),
                    )
                } else {
                    0
                };
                let sound = if tier == 2 {
                    self.config.accent_sound.unwrap_or(self.config.sound)
                } else {
                    self.config.sound
                };
                self.voice
                    .trigger_click(self.sample_rate as f32, tier, sound.as_code());
            }

            let total_beats = self.quarter_pos / beat_q;
            let beat_floor = total_beats.floor() as u64;
            self.bar_index = (beat_floor / beats_per_bar) as u32;
            self.beat_in_bar = (beat_floor % beats_per_bar) as u8;
            self.beat_phase = total_beats.fract() as f32;
        }

        self.quarter_pos += quarters_per_sample;
        // Let any in-flight click tail decay smoothly when stopped.
        self.voice.next_sample(self.sample_rate as f32) * self.config.volume
    }

    pub const fn status(&self) -> MetronomeStatus {
        MetronomeStatus {
            playing: self.config.playing,
            bpm: self.config.bpm,
            beat_in_bar: self.beat_in_bar,
            beats_per_bar: self.config.time_sig.numerator,
            bar_index: self.bar_index,
            beat_phase: self.beat_phase,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn click_choices_keep_their_native_codes_and_saved_keys() {
        for (index, &sound) in ClickSound::ALL.iter().enumerate() {
            assert_eq!(index, usize::from(sound.as_code()));
            assert_eq!(ClickSound::from_web_key(sound.web_key()), Some(sound));
            let preset_key = if sound == ClickSound::Wood {
                "wood"
            } else {
                sound.web_key()
            };
            let saved = serde_json::json!(sound);
            assert_eq!(saved, preset_key);
            assert_eq!(
                serde_json::from_value::<ClickSound>(saved).ok(),
                Some(sound)
            );
        }
        assert_eq!(ClickSound::from_web_key("unknown"), None);
    }

    #[test]
    fn matches_every_pcm_frame_and_level_at_48_khz() {
        for &sound in ClickSound::ALL {
            let length = match sound {
                ClickSound::Wood => 2880,
                ClickSound::Synth => 2400,
                _ => 4800,
            };
            let mut previous_peak = 0.0;
            for tier in 0..=2 {
                let wav = CLICK_WAVS[usize::from(sound.as_code())][usize::from(tier)];
                assert_eq!(&wav[20..24], &[1, 0, 1, 0]); // PCM, mono
                assert_eq!(&wav[24..28], &48_000_u32.to_le_bytes());
                assert_eq!(&wav[34..40], b"\x10\x00data");
                assert_eq!(wav.len(), WAV_HEADER + 2 * length);
                let frames = wav[WAV_HEADER..].as_chunks::<2>().0;
                assert_eq!(frames[0], [0, 0]);
                assert_eq!(frames[length - 1], [0, 0]);

                let mut voice = ClickVoice::new();
                voice.trigger_click(48_000.0, tier, sound.as_code());
                let mut peak = 0.0_f32;
                for &frame in frames {
                    let sample = voice.next_sample(48_000.0);
                    let expected = f32::from(i16::from_le_bytes(frame)) / 32_768.0;
                    assert_eq!(sample.to_bits(), expected.to_bits());
                    peak = peak.max(sample.abs());
                }
                assert!(peak > previous_peak);
                previous_peak = peak;
                assert_eq!(voice.next_sample(48_000.0).to_bits(), 0);
            }
        }
    }

    #[test]
    fn interpolates_between_frames_and_preserves_timing_at_other_device_rates() {
        let render = |rate: u32| {
            let mut voice = ClickVoice::new();
            voice.trigger_click(rate as f32, 1, ClickSound::Synth.as_code());
            (0..=rate / 20)
                .map(|_| voice.next_sample(rate as f32))
                .collect::<Vec<_>>()
        };
        let original = render(48_000);
        let doubled = render(96_000);
        for (i, pair) in original.windows(2).enumerate() {
            assert_eq!(doubled[2 * i].to_bits(), pair[0].to_bits());
            assert!((doubled[2 * i + 1] - pair[0].midpoint(pair[1])).abs() < 1e-6);
        }
        let converted = render(44_100);
        for (i, &sample) in converted.iter().step_by(147).enumerate() {
            assert!((sample - original[160 * i]).abs() < 1e-6);
        }
    }

    #[test]
    fn overlaps_click_tails_but_clears_them_for_the_three_ms_loopback_ping() {
        let mut voice = ClickVoice::new();
        voice.trigger_click(48_000.0, 2, ClickSound::Cowbell.as_code());
        let _ = voice.next_sample(48_000.0);
        voice.trigger_click(48_000.0, 1, ClickSound::Wood.as_code());
        // The new voice starts at zero. Only the previous bell is audible on this frame.
        assert!(voice.next_sample(48_000.0).abs() > 0.01);
        voice.trigger_loopback_ping(48_000.0);
        let first = (TAU * 2800.0 / 48_000.0).sin() * 0.85;
        assert!((voice.next_sample(48_000.0) - first).abs() < 1e-6);
        for _ in 1..144 {
            let _ = voice.next_sample(48_000.0);
        }
        assert_eq!(voice.next_sample(48_000.0).to_bits(), 0);
    }

    #[test]
    fn note_duration_math_matches_expected_milliseconds_at_120_bpm() {
        let ts44 = TimeSignature::FOUR_FOUR;
        let ts34 = TimeSignature::THREE_FOUR;
        let ms = |d: NoteDuration, ts: TimeSignature| d.seconds(120.0, ts) * 1000.0;

        assert!((ms(NoteDuration::Quarter, ts44) - 500.0).abs() < 1e-6);
        assert!((ms(NoteDuration::Eighth, ts44) - 250.0).abs() < 1e-6);
        assert!((ms(NoteDuration::EighthDotted, ts44) - 375.0).abs() < 1e-6);
        assert!((ms(NoteDuration::EighthTriplet, ts44) - (500.0 / 3.0)).abs() < 1e-6);
        assert!((ms(NoteDuration::Sixteenth, ts44) - 125.0).abs() < 1e-6);
        assert!((ms(NoteDuration::SixteenthDotted, ts44) - 187.5).abs() < 1e-6);
        assert!((ms(NoteDuration::SixteenthTriplet, ts44) - (250.0 / 3.0)).abs() < 1e-6);
        assert!((ms(NoteDuration::QuarterDotted, ts44) - 750.0).abs() < 1e-6);
        assert!((ms(NoteDuration::QuarterTriplet, ts44) - (1000.0 / 3.0)).abs() < 1e-6);
        assert!((ms(NoteDuration::Half, ts44) - 1000.0).abs() < 1e-6);
        assert!((ms(NoteDuration::HalfDotted, ts44) - 1500.0).abs() < 1e-6);
        assert!((ms(NoteDuration::HalfTriplet, ts44) - (2000.0 / 3.0)).abs() < 1e-6);
        assert!((ms(NoteDuration::Bar, ts44) - 2000.0).abs() < 1e-6);
        assert!((ms(NoteDuration::Bar, ts34) - 1500.0).abs() < 1e-6);
    }

    #[test]
    fn split_tones_preserve_preset_compatibility_and_use_normal_for_subdivisions() {
        let config = MetronomeConfig {
            playing: true,
            subdivision: MetronomeSubdivision::Eighth,
            sound: ClickSound::ClaveLow,
            ..MetronomeConfig::default()
        };
        let linked = serde_json::json!(config);
        assert!(linked.get("accentSound").is_none());
        assert_eq!(
            serde_json::from_value::<MetronomeConfig>(linked).ok(),
            Some(config)
        );
        let split = MetronomeConfig {
            accent_sound: Some(ClickSound::ClaveAfrican),
            ..config
        };
        assert_eq!(serde_json::json!(split)["accentSound"], "clave-african");
        let mut met = MetronomeEngine::new(48_000.0);
        met.set_config(split);
        let mut reference = MetronomeEngine::new(48_000.0);
        reference.set_config(MetronomeConfig {
            sound: ClickSound::ClaveAfrican,
            ..config
        });
        // At 120 BPM, 12,000 frames separate clicks. Reconfigure the reference
        // between hits to compare the accent, subdivision and next full beat.
        for frame in 0..30_000 {
            if frame == 6000 {
                reference.set_config(config);
            }
            assert_eq!(
                met.next_sample().to_bits(),
                reference.next_sample().to_bits()
            );
        }
    }

    #[test]
    fn metronome_fires_clicks_on_exact_beats_for_3_4_and_4_4() {
        let sr = 48_000.0;
        let mut met = MetronomeEngine::new(sr);
        met.set_config(MetronomeConfig {
            playing: true,
            bpm: 120.0,
            time_sig: TimeSignature::THREE_FOUR,
            subdivision: MetronomeSubdivision::Beat,
            volume: 1.0,
            sound: ClickSound::Wood,
            accent_sound: None,
        });

        // 1.5 seconds at 120 BPM in 3/4 = 1 full bar (beats 0, 1, 2) + start of bar 1.
        let mut peaks = Vec::new();
        let mut quiet_samples = 1_000usize;
        for i in 0..72_100 {
            let y = met.next_sample();
            if y.abs() > 0.05 && quiet_samples >= 500 {
                peaks.push(i);
                quiet_samples = 0;
            } else if y.abs() < 0.005 {
                quiet_samples += 1;
            }
        }
        assert!(peaks.len() >= 3, "expected at least 3 beats, got {peaks:?}");
        assert!(peaks[0] < 20, "beat 1 at start: {:?}", peaks[0]);
        assert!(
            (i64::from(peaks[1]) - 24_000).abs() < 20,
            "beat 2 at 0.5s: {:?}",
            peaks[1]
        );
        assert!(
            (i64::from(peaks[2]) - 48_000).abs() < 20,
            "beat 3 at 1.0s: {:?}",
            peaks[2]
        );
        assert_eq!(met.status().bar_index, 1);
        assert_eq!(met.status().beat_in_bar, 0);
    }

    #[test]
    fn maps_click_subdivisions_for_half_quarter_eighth_and_sixteenth() {
        let count_hits = |code: u8| {
            (0..16)
                .filter(|&slot| click_tier_for_slot(slot, code).is_some())
                .count()
        };
        assert_eq!(count_hits(0), 2);
        assert_eq!(count_hits(1), 4);
        assert_eq!(count_hits(2), 8);
        assert_eq!(count_hits(3), 16);
    }
}
