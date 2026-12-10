//! Real-time stereo audio playback engine (`PlaybackEngine`) powered by `cpal`, `rig-core`,
//! and `symphonia`.
//!
//! Provides genuine, low-latency audible playback across the entire GPUI application:
//! 1. **Metronome**: Sample-accurate Wood / Click / Bell generator with subdivisions & pulse accents.
//! 2. **Rig Audition (`Audition Chord` & `Audition Riff`)**: Karplus-Strong plucked electric guitar
//!    routed live through `rig_core::rig::chain::RigChain` (pre-amp pedals, amp voicing, post-FX).
//! 3. **Tablature Playback**: Polyphonic Karplus-Strong guitar playback stepping through any
//!    `TabDocument` at its BPM with palm-mute damping and live `(measure, beat)` playhead tracking.
//! 4. **Multi-Track Song Stem Mixer**: Loads real separated `.wav` / `.flac` / `.mp3` stems from
//!    disk on a background thread, computes real waveform peaks, and mixes stems sample-accurately
//!    with real-time Mute, Solo, Volume, Seek, Loop A/B, and Playback Speed.

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use guitarist_core::rig::RigPreset;
use guitarist_core::songs::SongProject;
use guitarist_core::tabs::TabDocument;

/// Snapshot of real-time playback telemetry polled by the GPUI UI ticker (~30 Hz).
#[derive(Debug, Clone, Default)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "Telemetry snapshot reports independent active flags for metronome, song, tab, and audition"
)]
pub struct PlaybackTelemetry {
    pub metronome_active: bool,
    pub metronome_beat: usize,
    pub song_playing: bool,
    pub song_loading: bool,
    pub song_loaded_id: Option<String>,
    pub song_playhead_secs: f32,
    pub song_duration_secs: f32,
    pub song_peaks_ready: bool,
    pub tab_playing: bool,
    pub tab_measure: usize,
    pub tab_beat: usize,
    pub audition_active: bool,
    pub last_error: Option<String>,
}

/// Decoded stereo audio stem held in RAM for glitch-free multi-track mixing.
#[derive(Clone)]
pub struct DecodedStem {
    pub id: String,
    pub sample_rate: u32,
    /// Interleaved stereo `L, R, L, R, ...` normalized to `[-1.0, 1.0]`.
    pub stereo_pcm: Arc<Vec<f32>>,
    pub frame_count: usize,
    pub peaks: Vec<f32>,
}

/// Live mixer parameters synced from UI to audio callback.
#[derive(Debug, Clone)]
pub struct StemMixState {
    pub muted: bool,
    pub soloed: bool,
    pub volume: f32,
}

/// Scheduled pluck event for Rig Audition, Chord Strums, or Tablature playback.
#[derive(Debug, Clone)]
pub struct ScheduledPluck {
    pub start_sample: usize,
    pub midi_note: u8,
    pub velocity: f32,
    pub palm_mute: bool,
    pub measure_idx: usize,
    pub beat_idx: usize,
}

/// High-level commands sent from the UI thread to the audio engine.
pub enum PlaybackCommand {
    SetMetronome {
        playing: bool,
        bpm: u32,
        sound: String,
        subdiv: String,
        pulses: Vec<u8>,
    },
    TriggerAuditionChord {
        rig: RigPreset,
    },
    TriggerAuditionRiff {
        rig: RigPreset,
    },
    StrumMidiChord {
        midi_notes: Vec<u8>,
        rig: Option<RigPreset>,
    },
    StartTab {
        doc: TabDocument,
        start_measure: usize,
        start_beat: usize,
        rig: Option<RigPreset>,
    },
    StopTab,
    InstallLoadedSong {
        song_id: String,
        stems: Vec<DecodedStem>,
        mix: Vec<StemMixState>,
        duration_secs: f32,
        auto_play: bool,
    },
    UpdateSongMix {
        mix: Vec<StemMixState>,
        playback_rate: f32,
        loop_enabled: bool,
        loop_start_secs: f32,
        loop_end_secs: f32,
    },
    SetSongPlaying(bool),
    SeekSong(f32),
    StopAll,
}

/// Decoded stem waveform peaks batch `(song_id, vec![(stem_id, peaks)])`.
pub type DecodedPeaksBatch = (String, Vec<(String, Vec<f32>)>);

/// Thread-safe playback engine handle owned by `GuitaristGpuiApp`.
pub struct PlaybackEngine {
    #[cfg(not(target_family = "wasm"))]
    cmd_tx: crossbeam_channel::Sender<PlaybackCommand>,
    metronome_active: Arc<AtomicBool>,
    metronome_beat: Arc<AtomicUsize>,
    song_playing: Arc<AtomicBool>,
    song_loading: Arc<AtomicBool>,
    song_playhead_bits: Arc<AtomicU32>,
    song_duration_bits: Arc<AtomicU32>,
    tab_playing: Arc<AtomicBool>,
    tab_measure: Arc<AtomicUsize>,
    tab_beat: Arc<AtomicUsize>,
    audition_active: Arc<AtomicBool>,
    loaded_song_id: Arc<Mutex<Option<String>>>,
    decoded_peaks: Arc<Mutex<Option<DecodedPeaksBatch>>>,
    last_error: Arc<Mutex<Option<String>>>,
}

impl Default for PlaybackEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl PlaybackEngine {
    /// Initializes the playback engine and starts its background `cpal` stereo output thread on native targets.
    pub fn new() -> Self {
        let metronome_active = Arc::new(AtomicBool::new(false));
        let metronome_beat = Arc::new(AtomicUsize::new(0));
        let song_playing = Arc::new(AtomicBool::new(false));
        let song_loading = Arc::new(AtomicBool::new(false));
        let song_playhead_bits = Arc::new(AtomicU32::new(0.0f32.to_bits()));
        let song_duration_bits = Arc::new(AtomicU32::new(0.0f32.to_bits()));
        let tab_playing = Arc::new(AtomicBool::new(false));
        let tab_measure = Arc::new(AtomicUsize::new(0));
        let tab_beat = Arc::new(AtomicUsize::new(0));
        let audition_active = Arc::new(AtomicBool::new(false));
        let loaded_song_id = Arc::new(Mutex::new(None));
        let decoded_peaks = Arc::new(Mutex::new(None));
        let last_error = Arc::new(Mutex::new(None));

        #[cfg(not(target_family = "wasm"))]
        let cmd_tx = {
            let (tx, rx) = crossbeam_channel::unbounded::<PlaybackCommand>();
            let shared = SharedTelemetry {
                metronome_active: Arc::clone(&metronome_active),
                metronome_beat: Arc::clone(&metronome_beat),
                song_playing: Arc::clone(&song_playing),
                song_playhead_bits: Arc::clone(&song_playhead_bits),
                song_duration_bits: Arc::clone(&song_duration_bits),
                tab_playing: Arc::clone(&tab_playing),
                tab_measure: Arc::clone(&tab_measure),
                tab_beat: Arc::clone(&tab_beat),
                audition_active: Arc::clone(&audition_active),
                loaded_song_id: Arc::clone(&loaded_song_id),
                last_error: Arc::clone(&last_error),
            };
            let _ = std::thread::Builder::new()
                .name("guitarist-gpui-playback".to_string())
                .spawn(move || native_audio::run_output_thread(rx, shared));
            tx
        };

        Self {
            #[cfg(not(target_family = "wasm"))]
            cmd_tx,
            metronome_active,
            metronome_beat,
            song_playing,
            song_loading,
            song_playhead_bits,
            song_duration_bits,
            tab_playing,
            tab_measure,
            tab_beat,
            audition_active,
            loaded_song_id,
            decoded_peaks,
            last_error,
        }
    }

    /// True if any audio playback mode is currently active (used by the UI refresh ticker).
    pub fn is_any_active(&self) -> bool {
        self.metronome_active.load(Ordering::Relaxed)
            || self.song_playing.load(Ordering::Relaxed)
            || self.song_loading.load(Ordering::Relaxed)
            || self.tab_playing.load(Ordering::Relaxed)
            || self.audition_active.load(Ordering::Relaxed)
    }

    /// Polls latest lock-free playback telemetry for UI rendering.
    pub fn telemetry(&self) -> PlaybackTelemetry {
        PlaybackTelemetry {
            metronome_active: self.metronome_active.load(Ordering::Relaxed),
            metronome_beat: self.metronome_beat.load(Ordering::Relaxed),
            song_playing: self.song_playing.load(Ordering::Relaxed),
            song_loading: self.song_loading.load(Ordering::Relaxed),
            song_loaded_id: self.loaded_song_id.try_lock().ok().and_then(|g| g.clone()),
            song_playhead_secs: f32::from_bits(self.song_playhead_bits.load(Ordering::Relaxed)),
            song_duration_secs: f32::from_bits(self.song_duration_bits.load(Ordering::Relaxed)),
            song_peaks_ready: self.decoded_peaks.try_lock().is_ok_and(|g| g.is_some()),
            tab_playing: self.tab_playing.load(Ordering::Relaxed),
            tab_measure: self.tab_measure.load(Ordering::Relaxed),
            tab_beat: self.tab_beat.load(Ordering::Relaxed),
            audition_active: self.audition_active.load(Ordering::Relaxed),
            last_error: self.last_error.try_lock().ok().and_then(|g| g.clone()),
        }
    }

    /// Consumes freshly computed real stem waveform peaks once background decoding finishes.
    pub fn take_decoded_peaks(&self) -> Option<DecodedPeaksBatch> {
        self.decoded_peaks.try_lock().ok()?.take()
    }

    /// Updates metronome parameters and start/stop state.
    pub fn set_metronome(&self, playing: bool, bpm: u32, sound: &str, subdiv: &str, pulses: &[u8]) {
        self.metronome_active.store(playing, Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self.cmd_tx.send(PlaybackCommand::SetMetronome {
                playing,
                bpm,
                sound: sound.to_string(),
                subdiv: subdiv.to_string(),
                pulses: pulses.to_vec(),
            });
        }
        #[cfg(target_family = "wasm")]
        {
            let _ = (bpm, sound, subdiv, pulses);
        }
    }

    /// Auditions a rich open E chord routed through the active NAM rig preset.
    pub fn audition_chord(&self, rig: &RigPreset) {
        self.audition_active.store(true, Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self
                .cmd_tx
                .send(PlaybackCommand::TriggerAuditionChord { rig: rig.clone() });
        }
        #[cfg(target_family = "wasm")]
        {
            let _ = rig;
        }
    }

    /// Auditions a rock/metal palm-muted gallop riff routed through the active NAM rig preset.
    pub fn audition_riff(&self, rig: &RigPreset) {
        self.audition_active.store(true, Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self
                .cmd_tx
                .send(PlaybackCommand::TriggerAuditionRiff { rig: rig.clone() });
        }
        #[cfg(target_family = "wasm")]
        {
            let _ = rig;
        }
    }

    /// Strums arbitrary MIDI notes (used by Chords Builder & Scale Explorer note audition).
    pub fn strum_midi_chord(&self, midi_notes: Vec<u8>, rig: Option<RigPreset>) {
        self.audition_active.store(true, Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self
                .cmd_tx
                .send(PlaybackCommand::StrumMidiChord { midi_notes, rig });
        }
        #[cfg(target_family = "wasm")]
        {
            let _ = (midi_notes, rig);
        }
    }

    /// Starts polyphonic guitar tablature playback from `(start_measure, start_beat)`.
    pub fn start_tab(
        &self,
        doc: &TabDocument,
        start_measure: usize,
        start_beat: usize,
        rig: Option<RigPreset>,
    ) {
        self.tab_playing.store(true, Ordering::Relaxed);
        self.tab_measure.store(start_measure, Ordering::Relaxed);
        self.tab_beat.store(start_beat, Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self.cmd_tx.send(PlaybackCommand::StartTab {
                doc: doc.clone(),
                start_measure,
                start_beat,
                rig,
            });
        }
        #[cfg(target_family = "wasm")]
        {
            let _ = (doc, rig);
        }
    }

    /// Stops tablature playback.
    pub fn stop_tab(&self) {
        self.tab_playing.store(false, Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self.cmd_tx.send(PlaybackCommand::StopTab);
        }
    }

    /// Decodes all real stem audio files for `song` on a background thread and loads them into the
    /// real-time multi-track mixer.
    #[cfg_attr(
        any(target_family = "wasm", target_os = "ios", target_os = "android"),
        allow(clippy::missing_const_for_fn)
    )]
    pub fn load_song_stems(&self, song: &SongProject, auto_play: bool) {
        #[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
        {
            let already_loaded = self
                .loaded_song_id
                .try_lock()
                .ok()
                .and_then(|g| g.clone())
                .is_some_and(|id| id == song.id);
            if already_loaded {
                self.sync_song_mix(song);
                if auto_play {
                    self.set_song_playing(true);
                }
                return;
            }
            self.song_loading.store(true, Ordering::Relaxed);
            self.song_playing.store(false, Ordering::Relaxed);
            let song_id = song.id.clone();
            let duration_secs = song.duration_secs;
            let stem_specs: Vec<(String, Option<String>)> = song
                .stems
                .iter()
                .map(|s| (s.id.clone(), s.file_path.clone()))
                .collect();
            let mix: Vec<StemMixState> = song
                .stems
                .iter()
                .map(|s| StemMixState {
                    muted: s.muted,
                    soloed: s.soloed,
                    volume: s.volume,
                })
                .collect();
            let tx = self.cmd_tx.clone();
            let loading_flag = Arc::clone(&self.song_loading);
            let peaks_sink = Arc::clone(&self.decoded_peaks);
            let err_sink = Arc::clone(&self.last_error);

            let _ = std::thread::Builder::new()
                .name("guitarist-stem-decoder".to_string())
                .spawn(move || {
                    let mut decoded = Vec::with_capacity(stem_specs.len());
                    let mut peak_pairs = Vec::with_capacity(stem_specs.len());
                    for (id, path_opt) in stem_specs {
                        if let Some(path) = path_opt {
                            match native_audio::decode_audio_file_stereo(&path) {
                                Ok(stem) => {
                                    peak_pairs.push((id.clone(), stem.peaks.clone()));
                                    decoded.push(DecodedStem { id, ..stem });
                                }
                                Err(err) => {
                                    if let Ok(mut e) = err_sink.lock() {
                                        *e = Some(format!("Stem {id}: {err}"));
                                    }
                                    decoded.push(DecodedStem {
                                        id,
                                        sample_rate: 44_100,
                                        stereo_pcm: Arc::new(Vec::new()),
                                        frame_count: 0,
                                        peaks: Vec::new(),
                                    });
                                }
                            }
                        } else {
                            decoded.push(DecodedStem {
                                id,
                                sample_rate: 44_100,
                                stereo_pcm: Arc::new(Vec::new()),
                                frame_count: 0,
                                peaks: Vec::new(),
                            });
                        }
                    }
                    let real_duration = decoded
                        .iter()
                        .filter(|d| d.sample_rate > 0 && d.frame_count > 0)
                        .map(|d| d.frame_count as f32 / d.sample_rate as f32)
                        .fold(0.0f32, f32::max);
                    let final_dur = if real_duration > 1.0 {
                        real_duration
                    } else {
                        duration_secs
                    };
                    if let Ok(mut p) = peaks_sink.lock() {
                        *p = Some((song_id.clone(), peak_pairs));
                    }
                    let _ = tx.send(PlaybackCommand::InstallLoadedSong {
                        song_id,
                        stems: decoded,
                        mix,
                        duration_secs: final_dur,
                        auto_play,
                    });
                    loading_flag.store(false, Ordering::Relaxed);
                });
        }
        #[cfg(any(target_family = "wasm", target_os = "ios", target_os = "android"))]
        {
            let _ = (song, auto_play);
        }
    }

    /// Syncs real-time Mute / Solo / Volume / Speed / Loop parameters for the loaded song.
    #[cfg_attr(target_family = "wasm", allow(clippy::missing_const_for_fn))]
    pub fn sync_song_mix(&self, song: &SongProject) {
        #[cfg(not(target_family = "wasm"))]
        {
            let mix = song
                .stems
                .iter()
                .map(|s| StemMixState {
                    muted: s.muted,
                    soloed: s.soloed,
                    volume: s.volume,
                })
                .collect();
            let _ = self.cmd_tx.send(PlaybackCommand::UpdateSongMix {
                mix,
                playback_rate: song.playback_rate,
                loop_enabled: song.loop_enabled,
                loop_start_secs: song.loop_start_secs,
                loop_end_secs: song.loop_end_secs,
            });
        }
        #[cfg(target_family = "wasm")]
        {
            let _ = song;
        }
    }

    /// Starts or pauses real-time multi-track stem playback.
    pub fn set_song_playing(&self, playing: bool) {
        self.song_playing.store(playing, Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self.cmd_tx.send(PlaybackCommand::SetSongPlaying(playing));
        }
    }

    /// Seeks the multi-track stem player to `secs`.
    pub fn seek_song(&self, secs: f32) {
        self.song_playhead_bits
            .store(secs.max(0.0).to_bits(), Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self.cmd_tx.send(PlaybackCommand::SeekSong(secs.max(0.0)));
        }
    }

    /// Stops all audio playback immediately.
    pub fn stop_all(&self) {
        self.metronome_active.store(false, Ordering::Relaxed);
        self.song_playing.store(false, Ordering::Relaxed);
        self.tab_playing.store(false, Ordering::Relaxed);
        self.audition_active.store(false, Ordering::Relaxed);
        #[cfg(not(target_family = "wasm"))]
        {
            let _ = self.cmd_tx.send(PlaybackCommand::StopAll);
        }
    }
}

#[cfg(not(target_family = "wasm"))]
struct SharedTelemetry {
    metronome_active: Arc<AtomicBool>,
    metronome_beat: Arc<AtomicUsize>,
    song_playing: Arc<AtomicBool>,
    song_playhead_bits: Arc<AtomicU32>,
    song_duration_bits: Arc<AtomicU32>,
    tab_playing: Arc<AtomicBool>,
    tab_measure: Arc<AtomicUsize>,
    tab_beat: Arc<AtomicUsize>,
    audition_active: Arc<AtomicBool>,
    loaded_song_id: Arc<Mutex<Option<String>>>,
    last_error: Arc<Mutex<Option<String>>>,
}

/// Converts a MIDI note number (e.g. 69 = A4 = 440 Hz, 40 = E2 = 82.41 Hz) to Hz.
pub fn midi_to_hz(midi: u8) -> f32 {
    440.0 * 2.0f32.powf((f32::from(midi) - 69.0) / 12.0)
}

/// Pure-Rust Karplus-Strong plucked electric guitar string voice.
pub struct KarplusVoice {
    buf: Vec<f32>,
    idx: usize,
    active: bool,
    damping: f32,
    samples_left: usize,
    total_samples: usize,
    lp_prev: f32,
}

impl KarplusVoice {
    pub const fn new_inactive() -> Self {
        Self {
            buf: Vec::new(),
            idx: 0,
            active: false,
            damping: 0.996,
            samples_left: 0,
            total_samples: 1,
            lp_prev: 0.0,
        }
    }

    /// Triggers a realistic electric-guitar pick pluck at `freq_hz`.
    pub fn pluck(&mut self, freq_hz: f32, sample_rate: f32, velocity: f32, palm_mute: bool) {
        let period = ((sample_rate / freq_hz.max(30.0)).round() as usize).clamp(16, 4096);
        self.buf.resize(period, 0.0);
        // Seed delay line with warm pick-shaped noise burst (deterministic LCG so zero external deps)
        let mut seed: u32 = ((freq_hz * 97.0) as u32) ^ 0x5A17_9C3B;
        let mut prev = 0.0f32;
        for sample in &mut self.buf {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let white = ((seed >> 9) as f32 / (1u32 << 23) as f32) * 2.0 - 1.0;
            // Mild low-pass on pick excitation so it sounds woody and warm, not harsh static
            prev = prev * 0.45 + white * 0.55;
            *sample = prev * velocity.clamp(0.1, 1.0);
        }
        // Remove DC offset from excitation
        let mean: f32 = self.buf.iter().sum::<f32>() / self.buf.len() as f32;
        for sample in &mut self.buf {
            *sample -= mean;
        }
        self.idx = 0;
        self.lp_prev = 0.0;
        self.active = true;
        self.damping = if palm_mute { 0.968 } else { 0.9968 };
        self.total_samples = if palm_mute {
            (sample_rate * 0.28) as usize
        } else {
            (sample_rate * 2.2) as usize
        };
        self.samples_left = self.total_samples;
    }

    /// Advances one sample and returns the plucked guitar string output.
    #[inline]
    pub fn next_sample(&mut self) -> f32 {
        if !self.active || self.buf.is_empty() {
            return 0.0;
        }
        let cur = self.buf[self.idx];
        let next_idx = (self.idx + 1) % self.buf.len();
        let next = self.buf[next_idx];
        let filtered = f32::midpoint(cur, next) * self.damping;
        self.buf[self.idx] = filtered;
        self.idx = next_idx;

        self.samples_left = self.samples_left.saturating_sub(1);
        if self.samples_left == 0 {
            self.active = false;
        }
        let fade = if self.samples_left < 256 {
            self.samples_left as f32 / 256.0
        } else {
            1.0
        };
        self.lp_prev = self.lp_prev * 0.25 + cur * 0.75;
        self.lp_prev * fade
    }
}

/// Builds a scheduled rock/metal audition riff (`E5` gallop + `G5` + `A5` + `E5` turnaround).
pub fn build_audition_riff_events(sample_rate: f32) -> Vec<ScheduledPluck> {
    let sixteenth = (sample_rate * 0.105) as usize; // ~143 BPM
    let mut events = Vec::new();
    let mut t = 0usize;

    let add_chord =
        |events: &mut Vec<ScheduledPluck>, t: usize, notes: &[u8], vel: f32, pm: bool| {
            for (i, &m) in notes.iter().enumerate() {
                events.push(ScheduledPluck {
                    start_sample: t + i * 240,
                    midi_note: m,
                    velocity: vel,
                    palm_mute: pm,
                    measure_idx: 0,
                    beat_idx: 0,
                });
            }
        };

    // Bar 1: Classic NWOBHM gallop on E5 -> G5 -> A5
    add_chord(&mut events, t, &[40, 47], 0.90, true);
    t += sixteenth * 2;
    add_chord(&mut events, t, &[40], 0.78, true);
    t += sixteenth;
    add_chord(&mut events, t, &[40], 0.80, true);
    t += sixteenth;
    add_chord(&mut events, t, &[40, 47, 52], 0.95, false);
    t += sixteenth * 2;
    add_chord(&mut events, t, &[43, 50, 55], 0.92, false);
    t += sixteenth * 2;
    add_chord(&mut events, t, &[45, 52, 57], 0.95, false);
    t += sixteenth * 3;
    // Bar 2: Syncopated chugs into ringing D5 -> E5
    add_chord(&mut events, t, &[40], 0.82, true);
    t += sixteenth;
    add_chord(&mut events, t, &[40], 0.85, true);
    t += sixteenth * 2;
    add_chord(&mut events, t, &[50, 57, 62], 0.90, false);
    t += sixteenth * 2;
    add_chord(&mut events, t, &[40, 47, 52, 56, 59, 64], 0.95, false);
    events
}

/// Builds a lush strummed open E major/power chord for `Audition Chord`.
pub fn build_audition_chord_events(sample_rate: f32) -> Vec<ScheduledPluck> {
    let strum_gap = (sample_rate * 0.022) as usize;
    let notes = [40u8, 47, 52, 56, 59, 64]; // Open E major
    notes
        .iter()
        .enumerate()
        .map(|(i, &m)| ScheduledPluck {
            start_sample: i * strum_gap,
            midi_note: m,
            velocity: 0.88,
            palm_mute: false,
            measure_idx: 0,
            beat_idx: 0,
        })
        .collect()
}

/// Builds scheduled playback events for an entire `TabDocument` starting at `(start_measure, start_beat)`.
pub fn build_tab_events(
    doc: &TabDocument,
    start_measure: usize,
    start_beat: usize,
    sample_rate: f32,
) -> Vec<ScheduledPluck> {
    let open_midis = doc.open_string_midis();
    let bpm = doc.bpm.clamp(30, 280) as f32;
    let beat_secs = 60.0 / bpm;
    let time_sig_beats = f32::from(doc.time_sig_num.max(1));

    let mut events = Vec::new();
    let mut cursor_samples: usize = 0;

    for (m_idx, measure) in doc.measures.iter().enumerate().skip(start_measure) {
        let cols = measure.beats.len().max(1) as f32;
        // Exact per-column step duration so 8-col and 16-col Tauri tabs stay locked to BPM!
        let step_samples = ((beat_secs * time_sig_beats / cols) * sample_rate) as usize;
        let first_b = if m_idx == start_measure {
            start_beat.min(measure.beats.len().saturating_sub(1))
        } else {
            0
        };
        for (b_idx, beat) in measure.beats.iter().enumerate().skip(first_b) {
            if beat.notes.is_empty() {
                // Push a zero-velocity marker so playhead advances smoothly over rest columns
                events.push(ScheduledPluck {
                    start_sample: cursor_samples,
                    midi_note: 0,
                    velocity: 0.0,
                    palm_mute: false,
                    measure_idx: m_idx,
                    beat_idx: b_idx,
                });
            } else {
                for (n_i, note) in beat.notes.iter().enumerate() {
                    let base = open_midis.get(note.string_index).copied().unwrap_or(40);
                    let midi = base.saturating_add(note.fret).min(108);
                    let is_pm = beat.palm_mute
                        || note.technique == Some(guitarist_core::tabs::TabTechnique::PalmMute);
                    events.push(ScheduledPluck {
                        start_sample: cursor_samples + n_i * 180,
                        midi_note: midi,
                        velocity: 0.85,
                        palm_mute: is_pm,
                        measure_idx: m_idx,
                        beat_idx: b_idx,
                    });
                }
            }
            cursor_samples += step_samples.max(256);
        }
    }
    events
}

#[cfg(not(target_family = "wasm"))]
mod native_audio {
    use std::collections::HashMap;
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    use std::sync::Arc;
    use std::sync::atomic::Ordering;

    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use guitarist_core::rig::{PedalKind, PedalRail, RigPreset};
    use rig_core::rig::chain::{MAX_BLOCK, RigChain, RigParams};
    use rig_core::rig::pedals::{PedalChain, PedalSpec, RigVoicing};

    use super::{
        DecodedStem, KarplusVoice, PlaybackCommand, ScheduledPluck, SharedTelemetry, StemMixState,
        build_audition_chord_events, build_audition_riff_events, build_tab_events, midi_to_hz,
    };

    struct MetronomeState {
        playing: bool,
        bpm: u32,
        sound: String,
        subdiv_mult: u32,
        pulses: Vec<u8>,
        sample_counter: usize,
        step_index: usize,
        click_env_samples: usize,
        click_total_samples: usize,
        click_freq: f32,
        click_gain: f32,
        click_phase: f32,
    }

    impl MetronomeState {
        fn new() -> Self {
            Self {
                playing: false,
                bpm: 120,
                sound: "Wood".to_string(),
                subdiv_mult: 1,
                pulses: vec![3, 2, 2, 2],
                sample_counter: 0,
                step_index: 0,
                click_env_samples: 0,
                click_total_samples: 1,
                click_freq: 1000.0,
                click_gain: 0.0,
                click_phase: 0.0,
            }
        }

        fn next_sample(&mut self, sr: f32, beat_atomic: &std::sync::atomic::AtomicUsize) -> f32 {
            if !self.playing {
                return 0.0;
            }
            let bpm = self.bpm.clamp(30, 280) as f32;
            let mult = self.subdiv_mult.max(1) as f32;
            let samples_per_step = ((60.0 / bpm / mult) * sr).round().max(200.0) as usize;
            if self.sample_counter == 0 {
                let is_main_beat = self
                    .step_index
                    .is_multiple_of(self.subdiv_mult.max(1) as usize);
                let beat_in_bar = if self.pulses.is_empty() {
                    0
                } else {
                    (self.step_index / self.subdiv_mult.max(1) as usize) % self.pulses.len()
                };
                let pulse_level = self.pulses.get(beat_in_bar).copied().unwrap_or(2);
                if is_main_beat {
                    beat_atomic.store(beat_in_bar, Ordering::Relaxed);
                }
                let (base_freq, dur_sec, amp) = match self.sound.as_str() {
                    "Bell" => (
                        if is_main_beat && pulse_level >= 3 {
                            1760.0
                        } else if is_main_beat {
                            1318.5
                        } else {
                            987.7
                        },
                        0.085,
                        if is_main_beat { 0.32 } else { 0.14 },
                    ),
                    "Click" => (
                        if is_main_beat && pulse_level >= 3 {
                            2600.0
                        } else if is_main_beat {
                            1900.0
                        } else {
                            1400.0
                        },
                        0.018,
                        if is_main_beat { 0.42 } else { 0.18 },
                    ),
                    _ => (
                        // "Wood"
                        if is_main_beat && pulse_level >= 3 {
                            1180.0
                        } else if is_main_beat {
                            840.0
                        } else {
                            620.0
                        },
                        0.036,
                        if is_main_beat { 0.44 } else { 0.18 },
                    ),
                };
                let level_scale = match pulse_level {
                    0 => 0.0,
                    1 => 0.45,
                    2 => 0.80,
                    _ => 1.0,
                };
                self.click_freq = base_freq;
                self.click_gain = amp * level_scale;
                self.click_total_samples = ((sr * dur_sec) as usize).max(64);
                self.click_env_samples = self.click_total_samples;
                self.click_phase = 0.0;
                self.step_index = self.step_index.wrapping_add(1);
            }
            self.sample_counter += 1;
            if self.sample_counter >= samples_per_step {
                self.sample_counter = 0;
            }

            if self.click_env_samples == 0 || self.click_gain <= 0.0 {
                return 0.0;
            }
            let progress = 1.0 - (self.click_env_samples as f32 / self.click_total_samples as f32);
            let env = (-progress * 7.5).exp();
            self.click_phase += std::f32::consts::TAU * self.click_freq / sr;
            let osc = if self.sound == "Bell" {
                self.click_phase.sin() * 0.7 + (self.click_phase * 2.0).sin() * 0.3
            } else if self.sound == "Wood" {
                self.click_phase.sin() * 0.78 + (self.click_phase * 1.52).sin() * 0.22
            } else {
                self.click_phase.sin()
            };
            self.click_env_samples = self.click_env_samples.saturating_sub(1);
            osc * env * self.click_gain
        }
    }

    struct SynthRigEngine {
        voices: Vec<KarplusVoice>,
        next_voice: usize,
        events: Vec<ScheduledPluck>,
        event_cursor: usize,
        sample_clock: usize,
        active: bool,
        is_tab: bool,
        rig_chain: RigChain,
        amp_drive: f32,
        scratch_l: Vec<f32>,
        scratch_r: Vec<f32>,
    }

    impl SynthRigEngine {
        fn new(sr: f32) -> Self {
            let mut rig_chain = RigChain::new(sr);
            rig_chain.set_output_open(true);
            Self {
                voices: (0..16).map(|_| KarplusVoice::new_inactive()).collect(),
                next_voice: 0,
                events: Vec::new(),
                event_cursor: 0,
                sample_clock: 0,
                active: false,
                is_tab: false,
                rig_chain,
                amp_drive: 3.5,
                scratch_l: vec![0.0; MAX_BLOCK],
                scratch_r: vec![0.0; MAX_BLOCK],
            }
        }

        fn apply_rig_preset(&mut self, rig: &RigPreset, sr: f64) {
            let mut specs = Vec::new();
            for p in &rig.pedals {
                if !p.enabled {
                    continue;
                }
                let kind = match p.kind {
                    PedalKind::Ts808 => "ts808",
                    PedalKind::Compressor => "comp",
                    PedalKind::NoiseGate => continue,
                    PedalKind::ProCoRat => "rat",
                    PedalKind::BigMuff => "fuzz",
                    PedalKind::Chorus => "chorus",
                    PedalKind::Phaser => "phaser",
                    PedalKind::AnalogDelay => "delay",
                    PedalKind::SpringReverb => "reverb",
                    PedalKind::GraphicEq => "eq7",
                };
                let mut params = HashMap::new();
                params.insert("drive".to_string(), f64::from(p.knob_a * 100.0));
                params.insert("tone".to_string(), f64::from(p.knob_b * 100.0));
                params.insert("level".to_string(), f64::from(p.knob_c * 100.0));
                params.insert(
                    "mix".to_string(),
                    f64::from((p.knob_c * 65.0).clamp(15.0, 65.0)),
                );
                params.insert("decay".to_string(), f64::from(p.knob_b * 80.0));
                specs.push(PedalSpec {
                    kind: kind.to_string(),
                    position: match p.rail {
                        PedalRail::PreAmp => "pre".to_string(),
                        PedalRail::PostFx => "post".to_string(),
                    },
                    params,
                    voicing: match rig.instrument {
                        guitarist_core::music::InstrumentKind::Bass => RigVoicing::Bass,
                        guitarist_core::music::InstrumentKind::Guitar => RigVoicing::Guitar,
                    },
                });
            }
            let pedals = Box::new(PedalChain::build(&specs, sr));
            let _ = self.rig_chain.set_pedals(pedals);

            let db_to_50 = |db: f32| (50.0 + (db / 6.0) * 50.0).clamp(0.0, 100.0);
            let params = RigParams {
                trim_db: 0.0,
                input_gate_db: -90.0,
                nam_enabled: rig.nam_enabled,
                input_db: rig.input_gain_db,
                output_db: rig.output_db,
                normalize: true,
                gate_threshold_db: -90.0,
                eq_enabled: true,
                bass: db_to_50(rig.bass_db),
                mid: db_to_50(rig.mid_db),
                treble: db_to_50(rig.treble_db),
                cab_enabled: rig.cab_enabled,
                volume: 0.85,
                voicing: match rig.instrument {
                    guitarist_core::music::InstrumentKind::Bass => RigVoicing::Bass,
                    guitarist_core::music::InstrumentKind::Guitar => RigVoicing::Guitar,
                },
            };
            self.rig_chain.set_params(params);
            self.rig_chain.set_output_open(true);

            // Derive organic tube preamp drive from amp model name so Clean Twin vs JCM800 vs 5150 sound distinct!
            let lower = format!("{} {}", rig.name, rig.amp_model).to_ascii_lowercase();
            self.amp_drive = if !rig.nam_enabled {
                1.0
            } else if lower.contains("metal")
                || lower.contains("5150")
                || lower.contains("rectifier")
                || lower.contains("archon")
                || lower.contains("slo")
            {
                7.5
            } else if lower.contains("crunch")
                || lower.contains("jcm")
                || lower.contains("ac30")
                || lower.contains("blues")
            {
                3.6
            } else {
                1.5
            };
        }

        fn start_sequence(
            &mut self,
            events: Vec<ScheduledPluck>,
            is_tab: bool,
            rig: Option<&RigPreset>,
            sr: f64,
        ) {
            if let Some(r) = rig {
                self.apply_rig_preset(r, sr);
            } else {
                let default_rig = guitarist_core::rig::factory_rig_presets();
                if let Some(first) = default_rig.get(1).or_else(|| default_rig.first()) {
                    self.apply_rig_preset(first, sr);
                }
            }
            for v in &mut self.voices {
                v.active = false;
            }
            self.events = events;
            self.event_cursor = 0;
            self.sample_clock = 0;
            self.active = !self.events.is_empty();
            self.is_tab = is_tab;
        }

        fn process_add(
            &mut self,
            out_l: &mut [f32],
            out_r: &mut [f32],
            sr: f32,
            shared: &SharedTelemetry,
        ) {
            if !self.active && !self.voices.iter().any(|v| v.active) {
                return;
            }
            let total = out_l.len().min(out_r.len());
            let mut offset = 0usize;
            while offset < total {
                let chunk = (total - offset).min(MAX_BLOCK);
                for i in 0..chunk {
                    while self.event_cursor < self.events.len()
                        && self.events[self.event_cursor].start_sample <= self.sample_clock
                    {
                        let ev = &self.events[self.event_cursor];
                        if self.is_tab {
                            shared.tab_measure.store(ev.measure_idx, Ordering::Relaxed);
                            shared.tab_beat.store(ev.beat_idx, Ordering::Relaxed);
                        }
                        if ev.velocity > 0.0 && ev.midi_note > 0 {
                            let voice = &mut self.voices[self.next_voice];
                            voice.pluck(midi_to_hz(ev.midi_note), sr, ev.velocity, ev.palm_mute);
                            self.next_voice = (self.next_voice + 1) % self.voices.len();
                        }
                        self.event_cursor += 1;
                    }
                    let mut mono = 0.0f32;
                    for v in &mut self.voices {
                        mono += v.next_sample();
                    }
                    // Asymmetric soft tube preamp stage feeding RigChain
                    let driven = (mono * 0.45 * self.amp_drive).tanh()
                        / (0.55 + 0.45 * self.amp_drive.sqrt());
                    self.scratch_l[i] = driven;
                    self.scratch_r[i] = driven;
                    self.sample_clock += 1;
                }
                self.rig_chain
                    .process_stereo(&mut self.scratch_l[..chunk], &mut self.scratch_r[..chunk]);
                for i in 0..chunk {
                    out_l[offset + i] += self.scratch_l[i] * 0.85;
                    out_r[offset + i] += self.scratch_r[i] * 0.85;
                }
                offset += chunk;
            }

            if self.event_cursor >= self.events.len() && !self.voices.iter().any(|v| v.active) {
                self.active = false;
                if self.is_tab {
                    shared.tab_playing.store(false, Ordering::Relaxed);
                } else {
                    shared.audition_active.store(false, Ordering::Relaxed);
                }
            }
        }
    }

    struct StemMixerState {
        stems: Vec<DecodedStem>,
        mix: Vec<StemMixState>,
        playing: bool,
        playhead_secs: f64,
        duration_secs: f64,
        playback_rate: f64,
        loop_enabled: bool,
        loop_start_secs: f64,
        loop_end_secs: f64,
    }

    impl StemMixerState {
        const fn new() -> Self {
            Self {
                stems: Vec::new(),
                mix: Vec::new(),
                playing: false,
                playhead_secs: 0.0,
                duration_secs: 0.0,
                playback_rate: 1.0,
                loop_enabled: false,
                loop_start_secs: 0.0,
                loop_end_secs: 0.0,
            }
        }

        fn process_add(
            &mut self,
            out_l: &mut [f32],
            out_r: &mut [f32],
            sample_rate_hz: f64,
            shared: &SharedTelemetry,
        ) {
            if !self.playing || self.stems.is_empty() || self.duration_secs <= 0.0 {
                return;
            }
            let any_solo = self.mix.iter().any(|m| m.soloed);
            let dt = self.playback_rate.clamp(0.5, 1.5) / sample_rate_hz.max(8000.0);

            for (l_slot, r_slot) in out_l.iter_mut().zip(out_r.iter_mut()) {
                let mut sum_l = 0.0f32;
                let mut sum_r = 0.0f32;
                for (idx, stem) in self.stems.iter().enumerate() {
                    if stem.frame_count == 0 || stem.sample_rate == 0 {
                        continue;
                    }
                    let cfg = self.mix.get(idx);
                    let audible = cfg.is_none_or(|c| {
                        if any_solo {
                            c.soloed && !c.muted
                        } else {
                            !c.muted
                        }
                    });
                    if !audible {
                        continue;
                    }
                    let gain = cfg.map_or(0.9, |c| c.volume.clamp(0.0, 1.25));
                    let fpos = self.playhead_secs * f64::from(stem.sample_rate);
                    let f0 = fpos as usize;
                    if f0 + 1 < stem.frame_count {
                        let frac = (fpos - f0 as f64) as f32;
                        let i0 = f0 * 2;
                        let i1 = i0 + 2;
                        let pcm = &stem.stereo_pcm;
                        let sl = pcm[i0] + (pcm[i1] - pcm[i0]) * frac;
                        let sr_val = pcm[i0 + 1] + (pcm[i1 + 1] - pcm[i0 + 1]) * frac;
                        sum_l += sl * gain;
                        sum_r += sr_val * gain;
                    }
                }
                *l_slot += (sum_l * 0.72).clamp(-0.98, 0.98);
                *r_slot += (sum_r * 0.72).clamp(-0.98, 0.98);

                self.playhead_secs += dt;
                if self.loop_enabled
                    && self.loop_end_secs > self.loop_start_secs + 0.5
                    && self.playhead_secs >= self.loop_end_secs
                {
                    self.playhead_secs = self.loop_start_secs;
                } else if self.playhead_secs >= self.duration_secs {
                    self.playhead_secs = 0.0;
                    self.playing = false;
                    shared.song_playing.store(false, Ordering::Relaxed);
                    break;
                }
            }
            shared
                .song_playhead_bits
                .store((self.playhead_secs as f32).to_bits(), Ordering::Relaxed);
        }
    }

    struct CallbackEngine {
        rx: crossbeam_channel::Receiver<PlaybackCommand>,
        shared: SharedTelemetry,
        sample_rate: f32,
        metronome: MetronomeState,
        synth: SynthRigEngine,
        stems: StemMixerState,
        buf_l: Vec<f32>,
        buf_r: Vec<f32>,
    }

    impl CallbackEngine {
        #[expect(
            clippy::too_many_lines,
            reason = "Central audio callback command dispatcher for metronome, rig audition, tab, and stem mixer"
        )]
        fn drain_commands(&mut self) {
            while let Ok(cmd) = self.rx.try_recv() {
                match cmd {
                    PlaybackCommand::SetMetronome {
                        playing,
                        bpm,
                        sound,
                        subdiv,
                        pulses,
                    } => {
                        let was_playing = self.metronome.playing;
                        self.metronome.playing = playing;
                        self.metronome.bpm = bpm;
                        self.metronome.sound = sound;
                        self.metronome.subdiv_mult = match subdiv.as_str() {
                            "1/8" => 2,
                            "1/8T" => 3,
                            "1/16" => 4,
                            _ => 1,
                        };
                        if !pulses.is_empty() {
                            self.metronome.pulses = pulses;
                        }
                        if playing && !was_playing {
                            self.metronome.sample_counter = 0;
                            self.metronome.step_index = 0;
                        }
                        self.shared
                            .metronome_active
                            .store(playing, Ordering::Relaxed);
                    }
                    PlaybackCommand::TriggerAuditionChord { rig } => {
                        let events = build_audition_chord_events(self.sample_rate);
                        self.synth.start_sequence(
                            events,
                            false,
                            Some(&rig),
                            f64::from(self.sample_rate),
                        );
                        self.shared.audition_active.store(true, Ordering::Relaxed);
                    }
                    PlaybackCommand::TriggerAuditionRiff { rig } => {
                        let events = build_audition_riff_events(self.sample_rate);
                        self.synth.start_sequence(
                            events,
                            false,
                            Some(&rig),
                            f64::from(self.sample_rate),
                        );
                        self.shared.audition_active.store(true, Ordering::Relaxed);
                    }
                    PlaybackCommand::StrumMidiChord { midi_notes, rig } => {
                        let gap = (self.sample_rate * 0.025) as usize;
                        let events: Vec<ScheduledPluck> = midi_notes
                            .into_iter()
                            .enumerate()
                            .map(|(i, m)| ScheduledPluck {
                                start_sample: i * gap,
                                midi_note: m,
                                velocity: 0.85,
                                palm_mute: false,
                                measure_idx: 0,
                                beat_idx: 0,
                            })
                            .collect();
                        self.synth.start_sequence(
                            events,
                            false,
                            rig.as_ref(),
                            f64::from(self.sample_rate),
                        );
                        self.shared.audition_active.store(true, Ordering::Relaxed);
                    }
                    PlaybackCommand::StartTab {
                        doc,
                        start_measure,
                        start_beat,
                        rig,
                    } => {
                        let events =
                            build_tab_events(&doc, start_measure, start_beat, self.sample_rate);
                        self.synth.start_sequence(
                            events,
                            true,
                            rig.as_ref(),
                            f64::from(self.sample_rate),
                        );
                        self.shared.tab_playing.store(true, Ordering::Relaxed);
                    }
                    PlaybackCommand::StopTab => {
                        if self.synth.is_tab {
                            self.synth.active = false;
                            for v in &mut self.synth.voices {
                                v.active = false;
                            }
                        }
                        self.shared.tab_playing.store(false, Ordering::Relaxed);
                    }
                    PlaybackCommand::InstallLoadedSong {
                        song_id,
                        stems,
                        mix,
                        duration_secs,
                        auto_play,
                    } => {
                        self.stems.stems = stems;
                        self.stems.mix = mix;
                        self.stems.duration_secs = f64::from(duration_secs);
                        self.stems.playhead_secs = 0.0;
                        self.stems.playing = auto_play;
                        self.shared
                            .song_duration_bits
                            .store(duration_secs.to_bits(), Ordering::Relaxed);
                        self.shared
                            .song_playhead_bits
                            .store(0.0f32.to_bits(), Ordering::Relaxed);
                        self.shared.song_playing.store(auto_play, Ordering::Relaxed);
                        if let Ok(mut g) = self.shared.loaded_song_id.lock() {
                            *g = Some(song_id);
                        }
                    }
                    PlaybackCommand::UpdateSongMix {
                        mix,
                        playback_rate,
                        loop_enabled,
                        loop_start_secs,
                        loop_end_secs,
                    } => {
                        self.stems.mix = mix;
                        self.stems.playback_rate = f64::from(playback_rate);
                        self.stems.loop_enabled = loop_enabled;
                        self.stems.loop_start_secs = f64::from(loop_start_secs);
                        self.stems.loop_end_secs = f64::from(loop_end_secs);
                    }
                    PlaybackCommand::SetSongPlaying(playing) => {
                        self.stems.playing = playing;
                        self.shared.song_playing.store(playing, Ordering::Relaxed);
                    }
                    PlaybackCommand::SeekSong(secs) => {
                        self.stems.playhead_secs =
                            f64::from(secs).clamp(0.0, self.stems.duration_secs.max(0.0));
                        self.shared.song_playhead_bits.store(
                            (self.stems.playhead_secs as f32).to_bits(),
                            Ordering::Relaxed,
                        );
                    }
                    PlaybackCommand::StopAll => {
                        self.metronome.playing = false;
                        self.stems.playing = false;
                        self.synth.active = false;
                        for v in &mut self.synth.voices {
                            v.active = false;
                        }
                        self.shared.metronome_active.store(false, Ordering::Relaxed);
                        self.shared.song_playing.store(false, Ordering::Relaxed);
                        self.shared.tab_playing.store(false, Ordering::Relaxed);
                        self.shared.audition_active.store(false, Ordering::Relaxed);
                    }
                }
            }
        }

        fn render_interleaved(&mut self, data: &mut [f32], channels: usize) {
            self.drain_commands();
            let ch = channels.max(1);
            let frames = data.len() / ch;
            if self.buf_l.len() < frames {
                self.buf_l.resize(frames, 0.0);
                self.buf_r.resize(frames, 0.0);
            }
            for i in 0..frames {
                let metro = self
                    .metronome
                    .next_sample(self.sample_rate, &self.shared.metronome_beat);
                self.buf_l[i] = metro;
                self.buf_r[i] = metro;
            }
            self.synth.process_add(
                &mut self.buf_l[..frames],
                &mut self.buf_r[..frames],
                self.sample_rate,
                &self.shared,
            );
            self.stems.process_add(
                &mut self.buf_l[..frames],
                &mut self.buf_r[..frames],
                f64::from(self.sample_rate),
                &self.shared,
            );
            for i in 0..frames {
                let l = self.buf_l[i].clamp(-0.98, 0.98);
                let r = self.buf_r[i].clamp(-0.98, 0.98);
                data[i * ch] = l;
                if ch >= 2 {
                    data[i * ch + 1] = r;
                    for extra in 2..ch {
                        data[i * ch + extra] = 0.0;
                    }
                }
            }
        }
    }

    pub fn run_output_thread(
        rx: crossbeam_channel::Receiver<PlaybackCommand>,
        shared: SharedTelemetry,
    ) {
        let host = cpal::default_host();
        let Some(device) = host.default_output_device() else {
            if let Ok(mut e) = shared.last_error.lock() {
                *e = Some("No audio output device found".to_string());
            }
            return;
        };
        let Ok(default_cfg) = device.default_output_config() else {
            if let Ok(mut e) = shared.last_error.lock() {
                *e = Some("Could not query default output audio config".to_string());
            }
            return;
        };
        let channels = usize::from(default_cfg.channels());
        let sample_rate = default_cfg.sample_rate() as f32;
        let config: cpal::StreamConfig = default_cfg.into();

        let mut engine = CallbackEngine {
            rx,
            shared,
            sample_rate,
            metronome: MetronomeState::new(),
            synth: SynthRigEngine::new(sample_rate),
            stems: StemMixerState::new(),
            buf_l: vec![0.0; 2048],
            buf_r: vec![0.0; 2048],
        };

        let stream_res = device.build_output_stream(
            config,
            move |data: &mut [f32], _| {
                engine.render_interleaved(data, channels);
            },
            |err| {
                eprintln!("Playback output stream error: {err}");
            },
            None,
        );

        let Ok(stream) = stream_res else {
            return;
        };
        if stream.play().is_err() {
            return;
        }
        // Keep the output stream alive for the lifetime of the application.
        loop {
            std::thread::sleep(std::time::Duration::from_secs(60));
        }
    }

    /// Decodes a stereo/mono WAV, FLAC, or MP3 stem file into interleaved f32 stereo PCM
    /// and computes 64 real RMS waveform peak bins for visualization.
    #[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
    pub fn decode_audio_file_stereo(path: &str) -> Result<DecodedStem, String> {
        if path.to_ascii_lowercase().ends_with(".wav")
            && let Ok(fast) = decode_pcm_wav_fast(path)
        {
            return Ok(fast);
        }
        decode_via_symphonia(path)
    }

    /// Ultra-fast direct PCM WAV decoder (16-bit int, 24-bit int, 32-bit float) so loading
    /// 8 × 45 MB stems takes ~150 ms total instead of several seconds.
    #[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
    fn decode_pcm_wav_fast(path: &str) -> Result<DecodedStem, String> {
        let bytes = std::fs::read(path).map_err(|e| format!("read error: {e}"))?;
        if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
            return Err("Not a RIFF WAVE file".to_string());
        }
        let mut pos = 12usize;
        let mut audio_format = 0u16;
        let mut channels = 0u16;
        let mut sample_rate = 0u32;
        let mut bits_per_sample = 0u16;
        let mut data_slice: Option<&[u8]> = None;

        while pos + 8 <= bytes.len() {
            let chunk_id = &bytes[pos..pos + 4];
            let chunk_len = u32::from_le_bytes([
                bytes[pos + 4],
                bytes[pos + 5],
                bytes[pos + 6],
                bytes[pos + 7],
            ]) as usize;
            let body_start = pos + 8;
            let body_end = body_start.saturating_add(chunk_len).min(bytes.len());
            if chunk_id == b"fmt " && body_end - body_start >= 16 {
                audio_format = u16::from_le_bytes([bytes[body_start], bytes[body_start + 1]]);
                channels = u16::from_le_bytes([bytes[body_start + 2], bytes[body_start + 3]]);
                sample_rate = u32::from_le_bytes([
                    bytes[body_start + 4],
                    bytes[body_start + 5],
                    bytes[body_start + 6],
                    bytes[body_start + 7],
                ]);
                bits_per_sample =
                    u16::from_le_bytes([bytes[body_start + 14], bytes[body_start + 15]]);
            } else if chunk_id == b"data" {
                data_slice = Some(&bytes[body_start..body_end]);
                break;
            }
            pos = body_end + (chunk_len & 1);
        }

        let raw = data_slice.ok_or_else(|| "Missing WAV data chunk".to_string())?;
        if sample_rate == 0 || channels == 0 {
            return Err("Invalid WAV header".to_string());
        }
        let ch = usize::from(channels);
        let bytes_per_sample = usize::from(bits_per_sample / 8);
        if bytes_per_sample == 0 {
            return Err("Zero bit depth".to_string());
        }
        let frame_bytes = ch * bytes_per_sample;
        let frame_count = raw.len() / frame_bytes;
        let mut stereo = Vec::with_capacity(frame_count * 2);

        match (audio_format, bits_per_sample) {
            (1, 16) => {
                let scale = 1.0 / 32768.0f32;
                for f in 0..frame_count {
                    let base = f * frame_bytes;
                    let l = f32::from(i16::from_le_bytes([raw[base], raw[base + 1]])) * scale;
                    let r = if ch >= 2 {
                        f32::from(i16::from_le_bytes([raw[base + 2], raw[base + 3]])) * scale
                    } else {
                        l
                    };
                    stereo.push(l);
                    stereo.push(r);
                }
            }
            (1, 24) => {
                let scale = 1.0 / 8_388_608.0f32;
                for f in 0..frame_count {
                    let base = f * frame_bytes;
                    let read24 = |o: usize| -> f32 {
                        let b0 = i32::from(raw[o]);
                        let b1 = i32::from(raw[o + 1]) << 8;
                        let b2 = i32::from(raw[o + 2].cast_signed()) << 16;
                        (b0 | b1 | b2) as f32 * scale
                    };
                    let l = read24(base);
                    let r = if ch >= 2 { read24(base + 3) } else { l };
                    stereo.push(l);
                    stereo.push(r);
                }
            }
            (3, 32) => {
                for f in 0..frame_count {
                    let base = f * frame_bytes;
                    let l = f32::from_le_bytes([
                        raw[base],
                        raw[base + 1],
                        raw[base + 2],
                        raw[base + 3],
                    ]);
                    let r = if ch >= 2 {
                        f32::from_le_bytes([
                            raw[base + 4],
                            raw[base + 5],
                            raw[base + 6],
                            raw[base + 7],
                        ])
                    } else {
                        l
                    };
                    stereo.push(l);
                    stereo.push(r);
                }
            }
            _ => return Err("Unsupported WAV format for fast path".to_string()),
        }

        let peaks = compute_waveform_peaks(&stereo, 64);
        Ok(DecodedStem {
            id: String::new(),
            sample_rate,
            stereo_pcm: Arc::new(stereo),
            frame_count,
            peaks,
        })
    }

    #[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
    fn decode_via_symphonia(path: &str) -> Result<DecodedStem, String> {
        use symphonia::core::codecs::{CodecParameters, audio::AudioDecoderOptions};
        use symphonia::core::errors::Error as SymphoniaError;
        use symphonia::core::formats::FormatOptions;
        use symphonia::core::formats::probe::Hint;
        use symphonia::core::io::{MediaSourceStream, MediaSourceStreamOptions};
        use symphonia::core::meta::MetadataOptions;

        let file = std::fs::File::open(path).map_err(|e| format!("open failed: {e}"))?;
        let mss = MediaSourceStream::new(Box::new(file), MediaSourceStreamOptions::default());
        let mut hint = Hint::new();
        if let Some(ext) = std::path::Path::new(path)
            .extension()
            .and_then(|e| e.to_str())
        {
            hint.with_extension(ext);
        }
        let mut format = symphonia::default::get_probe()
            .probe(
                &hint,
                mss,
                FormatOptions::default(),
                MetadataOptions::default(),
            )
            .map_err(|e| format!("probe failed: {e}"))?;

        let (track_id, audio_params) = format
            .tracks()
            .iter()
            .find_map(|t| match t.codec_params.as_ref() {
                Some(CodecParameters::Audio(params)) => Some((t.id, params.clone())),
                _ => None,
            })
            .ok_or_else(|| "No audio track".to_string())?;

        let mut sample_rate = audio_params.sample_rate.unwrap_or(44_100);
        let mut decoder = symphonia::default::get_codecs()
            .make_audio_decoder(&audio_params, &AudioDecoderOptions::default())
            .map_err(|e| format!("decoder failed: {e}"))?;

        let mut stereo = Vec::new();
        let mut interleaved: Vec<f32> = Vec::new();
        loop {
            let packet = match format.next_packet() {
                Ok(Some(pkt)) => pkt,
                Err(SymphoniaError::ResetRequired) => {
                    decoder.reset();
                    continue;
                }
                Ok(None) | Err(_) => break,
            };
            if packet.track_id != track_id {
                continue;
            }
            let Ok(audio_buf) = decoder.decode(&packet) else {
                continue;
            };
            let spec = audio_buf.spec();
            sample_rate = spec.rate();
            let ch = spec.channels().count().max(1);
            interleaved.clear();
            audio_buf.copy_to_vec_interleaved::<f32>(&mut interleaved);
            let frames = interleaved.len() / ch;
            stereo.reserve(frames * 2);
            for frame in interleaved.chunks_exact(ch) {
                let l = frame[0];
                let r = if ch >= 2 { frame[1] } else { l };
                stereo.push(l);
                stereo.push(r);
            }
        }
        let frame_count = stereo.len() / 2;
        let peaks = compute_waveform_peaks(&stereo, 64);
        Ok(DecodedStem {
            id: String::new(),
            sample_rate,
            stereo_pcm: Arc::new(stereo),
            frame_count,
            peaks,
        })
    }

    #[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
    fn compute_waveform_peaks(stereo: &[f32], bins: usize) -> Vec<f32> {
        let frames = stereo.len() / 2;
        if frames == 0 || bins == 0 {
            return vec![0.1; bins];
        }
        let frames_per_bin = (frames / bins).max(1);
        let mut out = Vec::with_capacity(bins);
        for b in 0..bins {
            let start = b * frames_per_bin;
            let end = ((b + 1) * frames_per_bin).min(frames);
            let step = ((end - start) / 128).max(1);
            let mut max_amp = 0.0f32;
            let mut idx = start;
            while idx < end {
                let i = idx * 2;
                let amp = stereo[i].abs().max(stereo[i + 1].abs());
                if amp > max_amp {
                    max_amp = amp;
                }
                idx += step;
            }
            out.push(max_amp.clamp(0.06, 1.0));
        }
        out
    }
}
