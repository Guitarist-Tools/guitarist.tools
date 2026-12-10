//! Root `GuitaristGpuiApp` entity coordinating store state, real desktop data, audio, and UI.

use std::time::{Duration, Instant};

use gpui::{Context, FocusHandle, KeyDownEvent, Render, Window, div, prelude::*, px};
use guitarist_core::capabilities::{PlatformKind, RuntimeCapabilities};
use guitarist_core::chords::{
    ChordBuildMode, ChordPalette, ChordSequence, ChordSpacing, default_dm_f_sequence,
    example_minor_ii_v_sequence, generate_chord_shapes,
};
use guitarist_core::exercises::{ExerciseId, RhythmPattern, exercise_spec};
use guitarist_core::jam::{JamEngineStatus, JamMetrics};
use guitarist_core::music::{InstrumentKind, default_tuning_for, tuning_by_id};
use guitarist_core::scales::{CagedShape, SCALE_CATALOG};
use guitarist_core::songs::{SongProject, demo_song_project};
use guitarist_core::statistics::{ActivityKind, StatsRange, StatsTab};
use guitarist_core::storage::{AppearancePreference, PracticeStore};
#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
use guitarist_core::tabs::parse_ascii_tab;
use guitarist_core::tabs::{
    NoteDuration, TabBeat, TabDocument, TabFolder, TabMeasure, TabTechnique,
};
use guitarist_core::workouts::{BUILDER_LIBRARY, PracticeRoutine, RoutineStep};

use crate::audio_service::AudioService;
use crate::components::modals::{render_command_palette, render_shortcuts_modal};
#[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
use crate::desktop_data::parse_tauri_tab_value;
use crate::desktop_data::{DesktopPersistenceState, hydrate_from_desktop, save_tab_library_atomic};
use crate::pages::{
    chords::render_chords_page, exercises::render_exercises_page, jam::render_jam_page,
    rig_builder::render_rig_builder_page, scale_explorer::render_scale_explorer_page,
    session::render_session_page, settings::render_settings_page, songs::render_songs_page,
    statistics::render_statistics_page, tabs::render_tabs_page, today::render_today_page,
    tools::render_tools_page, workouts::render_workouts_page,
};
use crate::playback_engine::PlaybackEngine;
use crate::shell::{Route, render_mobile_bottom_bar, render_mobile_header, render_sidebar};
use crate::theme::{ThemeMode, ThemeTokens};

/// Number of bars shown per page in the Tab Editor so 100–259 bar songs stay snappy and readable.
pub const TAB_BARS_PER_PAGE: usize = 8;

/// Root GPUI view state for the entire `guitarist.tools` application.
#[expect(
    clippy::struct_excessive_bools,
    reason = "Top-level application state tracks independent UI modal, playback, and fretboard overlay toggles"
)]
pub struct GuitaristGpuiApp {
    pub focus_handle: FocusHandle,
    pub route: Route,
    pub theme_mode: ThemeMode,
    pub capabilities: RuntimeCapabilities,
    pub store: PracticeStore,
    pub audio: AudioService,
    pub playback: PlaybackEngine,
    pub desktop_persistence: DesktopPersistenceState,
    pub sandbox_mode: bool,
    pub ticker_active: bool,
    pub status_toast: Option<String>,
    pub sidebar_collapsed: bool,
    pub palette_open: bool,
    pub palette_query: String,
    pub palette_selected_idx: usize,
    pub shortcuts_open: bool,
    pub builder_selected_routine_id: String,
    pub builder_palette_tab: usize,
    // Exercises & Metronome state
    pub exercises_rail_collapsed: bool,
    pub active_exercise: ExerciseId,
    pub rhythm_pattern: RhythmPattern,
    pub open_chords_prog_idx: usize,
    pub open_chords_step_idx: usize,
    pub open_chords_beats_per_chord: u8,
    pub strum_pattern_idx: usize,
    pub strum_mode_idx: usize,
    pub strum_barre: bool,
    pub call_resp_diff_idx: usize,
    pub call_resp_bars: usize,
    pub call_resp_motif_idx: usize,
    pub call_resp_click_pulse: bool,
    pub call_resp_ear_mode: bool,
    pub call_resp_auto_next: bool,
    pub legato_pattern_idx: usize,
    pub legato_position_fret: u8,
    pub bend_mode_idx: usize,
    pub bend_interval_idx: usize,
    pub bend_string_filter: usize,
    pub bend_target_idx: usize,
    pub bend_curve_shape_idx: usize,
    pub bend_curve_dur_idx: usize,
    pub caged_drill_shape: CagedShape,
    pub caged_drill_auto_next: bool,
    pub metronome_bpm: u32,
    pub metronome_playing: bool,
    pub metronome_beat: usize,
    pub metronome_sound: &'static str,
    pub metronome_subdiv: &'static str,
    pub metronome_pulses: Vec<u8>,
    pub tap_tempo_times: Vec<Instant>,
    // Fretboard / Scale Explorer state
    pub selected_key_root: u8,
    pub selected_scale_id: String,
    pub selected_caged_shape: CagedShape,
    pub fretboard_show_notes: bool,
    pub fretboard_highlight_pentatonic: bool,
    pub fretboard_highlight_triads: bool,
    pub fretboard_show_blue_note: bool,
    // Tabs state
    pub selected_tab_folder: String,
    pub tab_search_query: String,
    pub active_tab_id: Option<String>,
    pub tab_cursor_measure: usize,
    pub tab_cursor_beat: usize,
    pub tab_cursor_string: usize,
    pub tab_page_start: usize,
    pub tab_active_duration: NoteDuration,
    pub tab_last_digit: Option<(Instant, u8)>,
    pub tab_playing: bool,
    pub tab_loop_enabled: bool,
    pub tab_metronome_enabled: bool,
    pub tab_speed_pct: u32,
    // Rig Builder state
    pub rig_selected_block: usize,
    // Statistics state
    pub stats_range: StatsRange,
    pub stats_tab: StatsTab,
    // Session state
    pub session_step_index: usize,
    pub session_remaining_secs: u32,
    pub session_caged_shape: CagedShape,
    // Desktop Songs Studio state
    pub songs: Vec<SongProject>,
    pub active_song_index: usize,
    pub songs_mixer_open: bool,
    pub song_loading: bool,
    // AI Jam Mode state (Google Magenta RealTime 3)
    pub jam_status: JamEngineStatus,
    pub jam_metrics: JamMetrics,
    pub jam_advanced_open: bool,
    // Chords Builder & Sequence state
    pub chord_sequence: ChordSequence,
    pub active_chord_step: usize,
    pub chord_palette: ChordPalette,
    pub chord_mode: ChordBuildMode,
    // Advanced 24-Fret Scale Explorer state
    pub scale_explorer_category: usize,
    pub scale_explorer_key: u8,
    pub scale_explorer_family: usize,
    pub scale_explorer_mode: usize,
    pub scale_explorer_position: usize,
    pub scale_explorer_pos_index: usize,
    pub scale_explorer_show_notes: bool,
    pub scale_explorer_sym_variant: usize,
    pub scale_explorer_sym_collection: usize,
    pub scale_explorer_sym_root_idx: usize,
    pub scale_explorer_pent_variant: usize,
    pub scale_explorer_pent_minor: bool,
    pub scale_explorer_bebop_variant: usize,
    pub scale_explorer_fret_min: u8,
    pub scale_explorer_fret_max: u8,
    pub scale_chord_tone_mask: u8,
    // Exercises Play/Rest cycle
    pub exercise_cycle_idx: usize,
}

impl GuitaristGpuiApp {
    /// Creates a new `GuitaristGpuiApp`, hydrating real desktop data (`jobs.sqlite3`,
    /// `tab-library.json`, `practice.json`, `models_cache/`) when available on desktop.
    pub fn new(
        route: Route,
        theme_mode: ThemeMode,
        platform: PlatformKind,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        let capabilities = RuntimeCapabilities::for_platform(platform);
        let jam_status = JamEngineStatus::detect_local(capabilities.is_track_extraction_available);
        let mut store = PracticeStore {
            buffer_frames: capabilities.default_buffer_frames,
            appearance: match theme_mode {
                ThemeMode::Dark => AppearancePreference::Dark,
                ThemeMode::Light => AppearancePreference::Light,
            },
            ..PracticeStore::default()
        };

        let hydrated = if capabilities.is_track_extraction_available {
            hydrate_from_desktop(&mut store)
        } else {
            crate::desktop_data::HydratedDesktopData {
                songs: Vec::new(),
                persistence: DesktopPersistenceState::default(),
            }
        };

        let songs = if hydrated.songs.is_empty() {
            vec![demo_song_project()]
        } else {
            hydrated.songs
        };
        let builder_selected_routine_id = store.active_routine_id.clone();

        let mut app = Self {
            focus_handle: cx.focus_handle(),
            route,
            theme_mode,
            capabilities,
            store,
            audio: AudioService::new(),
            playback: PlaybackEngine::new(),
            desktop_persistence: hydrated.persistence,
            sandbox_mode: false,
            ticker_active: false,
            status_toast: None,
            sidebar_collapsed: false,
            palette_open: false,
            palette_query: String::new(),
            palette_selected_idx: 0,
            shortcuts_open: false,
            builder_selected_routine_id,
            builder_palette_tab: 0,
            exercises_rail_collapsed: false,
            active_exercise: ExerciseId::GallopRhythmSync,
            rhythm_pattern: RhythmPattern::Gallop,
            open_chords_prog_idx: 0,
            open_chords_step_idx: 0,
            open_chords_beats_per_chord: 4,
            strum_pattern_idx: 0,
            strum_mode_idx: 2,
            strum_barre: false,
            call_resp_diff_idx: 1,
            call_resp_bars: 1,
            call_resp_motif_idx: 0,
            call_resp_click_pulse: true,
            call_resp_ear_mode: false,
            call_resp_auto_next: true,
            legato_pattern_idx: 0,
            legato_position_fret: 7,
            bend_mode_idx: 0,
            bend_interval_idx: 2,
            bend_string_filter: 0,
            bend_target_idx: 0,
            bend_curve_shape_idx: 1,
            bend_curve_dur_idx: 1,
            caged_drill_shape: CagedShape::C,
            caged_drill_auto_next: true,
            metronome_bpm: 135,
            metronome_playing: false,
            metronome_beat: 0,
            metronome_sound: "Wood",
            metronome_subdiv: "1/4",
            metronome_pulses: vec![3, 2, 2, 2],
            tap_tempo_times: Vec::new(),
            selected_key_root: 4, // E
            selected_scale_id: "natural-minor".to_string(),
            selected_caged_shape: CagedShape::G,
            fretboard_show_notes: true,
            fretboard_highlight_pentatonic: true,
            fretboard_highlight_triads: false,
            fretboard_show_blue_note: false,
            selected_tab_folder: "root".to_string(),
            tab_search_query: String::new(),
            active_tab_id: None,
            tab_cursor_measure: 0,
            tab_cursor_beat: 0,
            tab_cursor_string: 4,
            tab_page_start: 0,
            tab_active_duration: NoteDuration::Eighth,
            tab_last_digit: None,
            tab_playing: false,
            tab_loop_enabled: true,
            tab_metronome_enabled: false,
            tab_speed_pct: 100,
            rig_selected_block: 0,
            stats_range: StatsRange::Days30,
            stats_tab: StatsTab::Overview,
            session_step_index: 0,
            session_remaining_secs: 600,
            session_caged_shape: CagedShape::C,
            songs,
            active_song_index: 0,
            songs_mixer_open: false,
            song_loading: false,
            jam_status,
            jam_metrics: JamMetrics::default(),
            jam_advanced_open: false,
            chord_sequence: default_dm_f_sequence(),
            active_chord_step: 0,
            chord_palette: ChordPalette::Classic,
            chord_mode: ChordBuildMode::Chord,
            scale_explorer_category: 0,
            scale_explorer_key: 0, // C Ionian (Major)
            scale_explorer_family: 0,
            scale_explorer_mode: 0,
            scale_explorer_position: 0,
            scale_explorer_pos_index: 0,
            scale_explorer_show_notes: true,
            scale_explorer_sym_variant: 0,
            scale_explorer_sym_collection: 0,
            scale_explorer_sym_root_idx: 0,
            scale_explorer_pent_variant: 0,
            scale_explorer_pent_minor: false,
            scale_explorer_bebop_variant: 0,
            scale_explorer_fret_min: 0,
            scale_explorer_fret_max: 12,
            scale_chord_tone_mask: 0b000_1111, // 1 3 5 7
            exercise_cycle_idx: 1,
        };
        if route == Route::Session {
            app.sync_session_step_defaults();
        }
        app
    }

    /// Returns the currently selected song project (guaranteed non-empty).
    pub fn active_song(&self) -> &SongProject {
        let idx = self
            .active_song_index
            .min(self.songs.len().saturating_sub(1));
        &self.songs[idx]
    }

    /// Returns a mutable reference to the currently selected song project.
    pub fn active_song_mut(&mut self) -> &mut SongProject {
        let idx = self
            .active_song_index
            .min(self.songs.len().saturating_sub(1));
        &mut self.songs[idx]
    }

    /// Ensures the lightweight ~25 Hz reactive UI refresh loop runs while any audio or loading
    /// activity is active, automatically parking itself once idle.
    pub fn ensure_ticker_running(&mut self, cx: &mut Context<'_, Self>) {
        if self.ticker_active {
            return;
        }
        self.ticker_active = true;
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(40))
                    .await;
                let keep_going = this
                    .update(cx, |app, cx| {
                        let tel = app.playback.telemetry();
                        app.metronome_beat = tel.metronome_beat;
                        app.metronome_playing = tel.metronome_active;
                        app.song_loading = tel.song_loading;

                        // Apply freshly decoded real stem waveform peaks
                        if let Some((song_id, peak_pairs)) = app.playback.take_decoded_peaks()
                            && let Some(song) = app.songs.iter_mut().find(|s| s.id == song_id)
                        {
                            for (stem_id, peaks) in peak_pairs {
                                if let Some(st) = song.stems.iter_mut().find(|s| s.id == stem_id)
                                    && !peaks.is_empty()
                                {
                                    st.peaks = peaks;
                                }
                            }
                            if tel.song_duration_secs > 1.0 {
                                song.duration_secs = tel.song_duration_secs;
                            }
                            app.status_toast = Some(format!("Loaded {} stems", song.stems.len()));
                        }

                        if tel
                            .song_loaded_id
                            .as_deref()
                            .is_some_and(|id| id == app.active_song().id)
                        {
                            let song = app.active_song_mut();
                            song.playing = tel.song_playing;
                            song.playhead_secs = tel.song_playhead_secs;
                        }

                        if app.tab_playing || tel.tab_playing {
                            app.tab_playing = tel.tab_playing;
                            if tel.tab_playing {
                                app.tab_cursor_measure = tel.tab_measure;
                                app.tab_cursor_beat = tel.tab_beat;
                                app.ensure_cursor_bar_visible();
                            }
                        }

                        cx.notify();
                        let active = app.playback.is_any_active() || app.audio.is_running();
                        if !active {
                            app.ticker_active = false;
                        }
                        active
                    })
                    .unwrap_or(false);
                if !keep_going {
                    break;
                }
            }
        })
        .detach();
    }

    pub fn set_route(&mut self, route: Route, cx: &mut Context<'_, Self>) {
        self.route = route;
        self.status_toast = None;
        if route == Route::Session {
            self.sync_session_step_defaults();
        }
        cx.notify();
    }

    pub fn toggle_palette(&mut self, cx: &mut Context<'_, Self>) {
        self.palette_open = !self.palette_open;
        if self.palette_open {
            self.shortcuts_open = false;
            self.palette_query.clear();
            self.palette_selected_idx = 0;
        }
        cx.notify();
    }

    pub fn toggle_shortcuts(&mut self, cx: &mut Context<'_, Self>) {
        self.shortcuts_open = !self.shortcuts_open;
        if self.shortcuts_open {
            self.palette_open = false;
        }
        cx.notify();
    }

    pub fn toggle_sidebar(&mut self, cx: &mut Context<'_, Self>) {
        self.sidebar_collapsed = !self.sidebar_collapsed;
        cx.notify();
    }

    pub fn toggle_live_audio(&mut self, cx: &mut Context<'_, Self>) {
        if self.audio.is_running() {
            self.audio.stop_monitoring();
        } else {
            self.audio.start_monitoring(
                self.store.preferred_input_device.clone(),
                self.store.buffer_frames,
                self.store.instrument.min_pitch_hz(),
            );
            self.ensure_ticker_running(cx);
        }
        cx.notify();
    }

    // ── Metronome Controls ──────────────────────────────────────────────────────────────────────

    pub fn toggle_metronome(&mut self, cx: &mut Context<'_, Self>) {
        self.metronome_playing = !self.metronome_playing;
        self.sync_metronome_engine(cx);
        cx.notify();
    }

    pub fn sync_metronome_engine(&mut self, cx: &mut Context<'_, Self>) {
        self.playback.set_metronome(
            self.metronome_playing,
            self.metronome_bpm,
            self.metronome_sound,
            self.metronome_subdiv,
            &self.metronome_pulses,
        );
        if self.metronome_playing {
            self.ensure_ticker_running(cx);
        }
    }

    pub fn set_metronome_sound(&mut self, snd: &'static str, cx: &mut Context<'_, Self>) {
        self.metronome_sound = snd;
        self.sync_metronome_engine(cx);
        cx.notify();
    }

    pub fn set_metronome_subdiv(&mut self, sub: &'static str, cx: &mut Context<'_, Self>) {
        self.metronome_subdiv = sub;
        self.sync_metronome_engine(cx);
        cx.notify();
    }

    pub fn cycle_metronome_pulse(&mut self, idx: usize, cx: &mut Context<'_, Self>) {
        if let Some(slot) = self.metronome_pulses.get_mut(idx) {
            *slot = (*slot + 1) % 4;
        }
        self.sync_metronome_engine(cx);
        cx.notify();
    }

    pub fn tap_tempo(&mut self, cx: &mut Context<'_, Self>) {
        let now = Instant::now();
        self.tap_tempo_times
            .retain(|t| now.duration_since(*t) < Duration::from_secs(3));
        self.tap_tempo_times.push(now);
        if self.tap_tempo_times.len() >= 2 {
            let mut sum_secs = 0.0f64;
            let count = self.tap_tempo_times.len() - 1;
            for pair in self.tap_tempo_times.windows(2) {
                sum_secs += pair[1].duration_since(pair[0]).as_secs_f64();
            }
            let avg = sum_secs / count as f64;
            if avg > 0.15 {
                let bpm = (60.0 / avg).round().clamp(30.0, 280.0) as u32;
                self.metronome_bpm = bpm;
                self.sync_metronome_engine(cx);
            }
        }
        cx.notify();
    }

    pub fn select_exercise(&mut self, id: ExerciseId, cx: &mut Context<'_, Self>) {
        self.active_exercise = id;
        self.metronome_bpm = match id {
            ExerciseId::GallopRhythmSync => self.rhythm_pattern.default_bpm(),
            ExerciseId::OpenChords => 72,
            ExerciseId::BarreChords => 64,
            ExerciseId::StrummingPatterns => 84,
            ExerciseId::CallAndResponse => 96,
            ExerciseId::CagedShapes | ExerciseId::ScaleHeatmap => 210,
            _ => exercise_spec(id).default_bpm,
        };
        self.sync_metronome_engine(cx);
        cx.notify();
    }

    pub fn select_rhythm_pattern(&mut self, pat: RhythmPattern, cx: &mut Context<'_, Self>) {
        self.rhythm_pattern = pat;
        self.metronome_bpm = pat.default_bpm();
        self.sync_metronome_engine(cx);
        cx.notify();
    }

    pub fn nudge_bpm(&mut self, delta: i32, cx: &mut Context<'_, Self>) {
        let next = (self.metronome_bpm.cast_signed() + delta).clamp(30, 280) as u32;
        self.metronome_bpm = next;
        self.sync_metronome_engine(cx);
        cx.notify();
    }

    pub fn log_current_exercise(&mut self, cx: &mut Context<'_, Self>) {
        let spec = exercise_spec(self.active_exercise);
        self.store.log_practice_run(
            spec.title.to_string(),
            ActivityKind::Exercise,
            300,
            Some(self.metronome_bpm),
            Some(91.0),
            self.audio.is_running(),
        );
        self.status_toast = Some(format!(
            "Logged {} @ {} BPM",
            spec.title, self.metronome_bpm
        ));
        cx.notify();
    }

    // ── Songs Studio Multi-Track Stem Controls ──────────────────────────────────────────────────

    pub fn open_song_mixer(&mut self, song_idx: usize, cx: &mut Context<'_, Self>) {
        if song_idx >= self.songs.len() {
            return;
        }
        if self.active_song_index != song_idx {
            self.playback.set_song_playing(false);
            self.active_song_mut().playing = false;
            self.active_song_index = song_idx;
        }
        self.songs_mixer_open = true;
        let song_clone = self.active_song().clone();
        if song_clone.stems.iter().any(|s| s.file_path.is_some()) {
            self.song_loading = true;
            self.playback.load_song_stems(&song_clone, false);
            self.ensure_ticker_running(cx);
        }
        cx.notify();
    }

    pub fn close_song_mixer(&mut self, cx: &mut Context<'_, Self>) {
        self.playback.set_song_playing(false);
        self.active_song_mut().playing = false;
        self.songs_mixer_open = false;
        cx.notify();
    }

    pub fn toggle_song_playing(&mut self, cx: &mut Context<'_, Self>) {
        let tel = self.playback.telemetry();
        let song = self.active_song().clone();
        let has_files = song.stems.iter().any(|s| s.file_path.is_some());
        if !has_files {
            self.status_toast =
                Some("No local WAV/MP3 stem files found for this demo track".to_string());
            cx.notify();
            return;
        }
        let loaded_matches = tel.song_loaded_id.as_deref() == Some(song.id.as_str());
        if loaded_matches {
            let next_playing = !song.playing;
            self.active_song_mut().playing = next_playing;
            self.playback.sync_song_mix(self.active_song());
            self.playback.set_song_playing(next_playing);
            if next_playing {
                self.ensure_ticker_running(cx);
            }
        } else {
            self.song_loading = true;
            self.playback.load_song_stems(&song, true);
            self.ensure_ticker_running(cx);
        }
        cx.notify();
    }

    pub fn seek_song_to_secs(&mut self, secs: f32, cx: &mut Context<'_, Self>) {
        let dur = self.active_song().duration_secs.max(1.0);
        let clamped = secs.clamp(0.0, dur);
        self.active_song_mut().playhead_secs = clamped;
        self.playback.seek_song(clamped);
        cx.notify();
    }

    pub fn toggle_stem_mute(&mut self, stem_idx: usize, cx: &mut Context<'_, Self>) {
        if let Some(st) = self.active_song_mut().stems.get_mut(stem_idx) {
            st.muted = !st.muted;
        }
        self.playback.sync_song_mix(self.active_song());
        cx.notify();
    }

    pub fn toggle_stem_solo(&mut self, stem_idx: usize, cx: &mut Context<'_, Self>) {
        if let Some(st) = self.active_song_mut().stems.get_mut(stem_idx) {
            st.soloed = !st.soloed;
        }
        self.playback.sync_song_mix(self.active_song());
        cx.notify();
    }

    pub fn nudge_stem_volume(&mut self, stem_idx: usize, delta: f32, cx: &mut Context<'_, Self>) {
        if let Some(st) = self.active_song_mut().stems.get_mut(stem_idx) {
            st.volume = (st.volume + delta).clamp(0.0, 1.2);
        }
        self.playback.sync_song_mix(self.active_song());
        cx.notify();
    }

    pub fn cycle_song_speed(&mut self, cx: &mut Context<'_, Self>) {
        let rates = [0.50f32, 0.75, 0.85, 1.00, 1.10, 1.25];
        let cur = self.active_song().playback_rate;
        let idx = rates
            .iter()
            .position(|&r| (r - cur).abs() < 0.03)
            .unwrap_or(3);
        let next = rates[(idx + 1) % rates.len()];
        self.active_song_mut().playback_rate = next;
        self.playback.sync_song_mix(self.active_song());
        cx.notify();
    }

    pub fn activate_song_section(&mut self, start: f32, end: f32, cx: &mut Context<'_, Self>) {
        {
            let song = self.active_song_mut();
            song.loop_start_secs = start;
            song.loop_end_secs = end;
            song.playhead_secs = start;
            song.loop_enabled = true;
        }
        self.playback.sync_song_mix(self.active_song());
        self.playback.seek_song(start);
        cx.notify();
    }

    pub fn toggle_song_loop(&mut self, cx: &mut Context<'_, Self>) {
        let song = self.active_song_mut();
        song.loop_enabled = !song.loop_enabled;
        self.playback.sync_song_mix(self.active_song());
        cx.notify();
    }

    // ── Session & Instrument Controls ───────────────────────────────────────────────────────────

    pub fn start_session_at(&mut self, step_idx: usize, cx: &mut Context<'_, Self>) {
        self.session_step_index = step_idx;
        self.route = Route::Session;
        self.sync_session_step_defaults();
        cx.notify();
    }

    pub fn advance_session_step(&mut self, cx: &mut Context<'_, Self>) {
        let total = self.store.active_routine().map_or(0, |r| r.steps.len());
        if self.session_step_index + 1 < total {
            self.session_step_index += 1;
            self.sync_session_step_defaults();
        } else {
            self.store.log_practice_run(
                self.store
                    .active_routine()
                    .map_or_else(|| "Daily Routine".to_string(), |r| r.name.clone()),
                ActivityKind::Workout,
                1800,
                Some(self.metronome_bpm),
                Some(94.0),
                self.audio.is_running(),
            );
            self.route = Route::Today;
        }
        cx.notify();
    }

    pub fn sync_session_step_defaults(&mut self) {
        if let Some(step) = self
            .store
            .active_routine()
            .and_then(|r| r.steps.get(self.session_step_index))
        {
            self.metronome_bpm = step.bpm;
            self.session_remaining_secs = step.duration_min * 60;
            if step.kind == guitarist_core::workouts::RoutineWidgetKind::Gallop {
                self.rhythm_pattern = RhythmPattern::Gallop;
            }
            if step.title.contains("G-Shape") {
                self.session_caged_shape = CagedShape::G;
            } else if step.kind == guitarist_core::workouts::RoutineWidgetKind::CagedShapes {
                self.session_caged_shape = CagedShape::C;
            }
        }
    }

    pub fn set_instrument(&mut self, inst: InstrumentKind, cx: &mut Context<'_, Self>) {
        self.store.instrument = inst;
        self.store.tuning_id = default_tuning_for(inst).id.to_string();
        if let Some(r) = self.store.routines.iter().find(|r| r.instrument == inst) {
            self.store.active_routine_id = r.id.clone();
            self.builder_selected_routine_id = r.id.clone();
        }
        if let Some(rig) = self.store.rig_presets.iter().find(|r| r.instrument == inst) {
            self.store.active_rig_id = rig.id.clone();
        }
        if inst == InstrumentKind::Bass {
            self.active_exercise = ExerciseId::BassGrooveLock;
        } else {
            self.active_exercise = ExerciseId::GallopRhythmSync;
        }
        cx.notify();
    }

    /// Returns the routine currently selected in the Builder canvas (independent from Today's active routine).
    pub fn builder_routine(&self) -> Option<&PracticeRoutine> {
        self.store
            .routines
            .iter()
            .find(|r| r.id == self.builder_selected_routine_id)
            .or_else(|| self.store.active_routine())
    }

    pub fn create_new_routine(&mut self, cx: &mut Context<'_, Self>) {
        let n = self.store.routines.len() + 1;
        let id = format!("custom-routine-{n}");
        self.store.routines.insert(
            0,
            PracticeRoutine {
                id: id.clone(),
                name: "New Practice Routine".to_string(),
                instrument: self.store.instrument,
                times_played: 0,
                steps: Vec::new(),
            },
        );
        self.builder_selected_routine_id = id;
        cx.notify();
    }

    pub fn delete_builder_routine(&mut self, cx: &mut Context<'_, Self>) {
        let target_id = self.builder_selected_routine_id.clone();
        let same_inst_count = self
            .store
            .routines
            .iter()
            .filter(|r| r.instrument == self.store.instrument)
            .count();
        if same_inst_count <= 1 {
            return;
        }
        self.store.routines.retain(|r| r.id != target_id);
        if let Some(first) = self
            .store
            .routines
            .iter()
            .find(|r| r.instrument == self.store.instrument)
        {
            self.builder_selected_routine_id = first.id.clone();
            if self.store.active_routine_id == target_id {
                self.store.active_routine_id = first.id.clone();
            }
        }
        cx.notify();
    }

    pub fn add_template_to_active_routine(&mut self, tmpl_id: &str, cx: &mut Context<'_, Self>) {
        let Some(tmpl) = BUILDER_LIBRARY.iter().find(|t| t.id == tmpl_id) else {
            return;
        };
        let target_id = self.builder_selected_routine_id.clone();
        if let Some(r) = self.store.routines.iter_mut().find(|r| r.id == target_id) {
            let idx = r.steps.len() + 1;
            r.steps.push(RoutineStep {
                id: format!("{}-{idx}", tmpl.id),
                title: tmpl.title.to_string(),
                subtitle: tmpl.description.to_string(),
                kind: tmpl.kind,
                duration_min: tmpl.duration_min,
                bpm: tmpl.default_bpm,
                target_bpm: tmpl.default_bpm + 25,
            });
        }
        cx.notify();
    }

    pub fn move_routine_step(&mut self, idx: usize, dir: isize, cx: &mut Context<'_, Self>) {
        let target_id = self.builder_selected_routine_id.clone();
        if let Some(r) = self.store.routines.iter_mut().find(|r| r.id == target_id) {
            let target = idx.checked_add_signed(dir);
            if let Some(t_idx) = target
                && t_idx < r.steps.len()
            {
                r.steps.swap(idx, t_idx);
            }
        }
        cx.notify();
    }

    pub fn remove_routine_step(&mut self, idx: usize, cx: &mut Context<'_, Self>) {
        let target_id = self.builder_selected_routine_id.clone();
        if let Some(r) = self.store.routines.iter_mut().find(|r| r.id == target_id)
            && idx < r.steps.len()
        {
            r.steps.remove(idx);
        }
        cx.notify();
    }

    // ── Tabs Drive, Folder Navigation, Importer & Interactive Editor ────────────────────────────

    pub fn navigate_tab_folder(&mut self, folder_id: String, cx: &mut Context<'_, Self>) {
        self.selected_tab_folder = folder_id;
        cx.notify();
    }

    pub fn navigate_tab_folder_up(&mut self, cx: &mut Context<'_, Self>) {
        if self.selected_tab_folder == "root" || self.selected_tab_folder == "starred" {
            self.selected_tab_folder = "root".to_string();
        } else if let Some(cur) = self
            .store
            .tab_folders
            .iter()
            .find(|f| f.id == self.selected_tab_folder)
        {
            self.selected_tab_folder = cur.parent_id.clone().unwrap_or_else(|| "root".to_string());
        } else {
            self.selected_tab_folder = "root".to_string();
        }
        cx.notify();
    }

    pub fn create_tab_folder(&mut self, cx: &mut Context<'_, Self>) {
        let n = self.store.tab_folders.len() + 1;
        let parent_id = if matches!(self.selected_tab_folder.as_str(), "root" | "starred") {
            None
        } else {
            Some(self.selected_tab_folder.clone())
        };
        let id = format!("folder-gpui-{n}");
        let name = format!("New Folder {n}");
        self.store.tab_folders.push(TabFolder {
            id,
            name: name.clone(),
            parent_id,
        });
        let _ = save_tab_library_atomic(
            &self.store.tab_folders,
            &self.store.tabs,
            &mut self.desktop_persistence,
        );
        self.status_toast = Some(format!("Created folder \"{name}\""));
        cx.notify();
    }

    pub fn open_tab_document(
        &mut self,
        tab_id: String,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.playback.stop_tab();
        self.tab_playing = false;
        self.active_tab_id = Some(tab_id);
        self.tab_cursor_measure = 0;
        self.tab_cursor_beat = 0;
        self.tab_cursor_string = 0;
        self.tab_page_start = 0;
        self.tab_last_digit = None;
        window.focus(&self.focus_handle, cx);
        cx.notify();
    }

    pub fn close_tab_editor(&mut self, cx: &mut Context<'_, Self>) {
        self.playback.stop_tab();
        self.tab_playing = false;
        if !self.sandbox_mode && !self.desktop_persistence.dirty_tab_ids.is_empty() {
            let _ = save_tab_library_atomic(
                &self.store.tab_folders,
                &self.store.tabs,
                &mut self.desktop_persistence,
            );
        }
        self.active_tab_id = None;
        cx.notify();
    }

    pub fn create_and_open_tab(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let n = self.store.tabs.len() + 1;
        let id = format!("tabdoc-gpui-{n}");
        let folder_id = if matches!(self.selected_tab_folder.as_str(), "root" | "starred") {
            String::new()
        } else {
            self.selected_tab_folder.clone()
        };
        let strings = match self.store.instrument {
            InstrumentKind::Guitar => vec!["e", "B", "G", "D", "A", "E"],
            InstrumentKind::Bass => vec!["G", "D", "A", "E"],
        };
        self.store.tabs.insert(
            0,
            TabDocument {
                id: id.clone(),
                folder_id,
                title: format!("Untitled Riff #{n}"),
                artist: "Original".to_string(),
                bpm: 120,
                time_sig_num: 4,
                time_sig_den: 4,
                string_labels: strings.into_iter().map(String::from).collect(),
                starred: self.selected_tab_folder == "starred",
                measures: vec![
                    TabMeasure {
                        section: Some("Main Riff".to_string()),
                        beats: vec![
                            TabBeat {
                                duration: NoteDuration::Eighth,
                                notes: Vec::new(),
                                palm_mute: false,
                            };
                            8
                        ],
                    },
                    TabMeasure {
                        section: None,
                        beats: vec![
                            TabBeat {
                                duration: NoteDuration::Eighth,
                                notes: Vec::new(),
                                palm_mute: false,
                            };
                            8
                        ],
                    },
                ],
            },
        );
        self.desktop_persistence.dirty_tab_ids.insert(id.clone());
        if !self.sandbox_mode {
            let _ = save_tab_library_atomic(
                &self.store.tab_folders,
                &self.store.tabs,
                &mut self.desktop_persistence,
            );
        }
        self.status_toast =
            Some("Created new tab — click any cell and type 0–9 to edit".to_string());
        self.open_tab_document(id, window, cx);
    }

    /// Opens native OS file dialog (`rfd`) to import ASCII (`.txt`, `.tab`, `.ascii`) or JSON tab files.
    pub fn import_tab_from_disk(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        #[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
        {
            let picked = rfd::FileDialog::new()
                .set_title("Import Guitar Tab (ASCII .txt/.tab or JSON)")
                .add_filter("Guitar Tabs", &["txt", "tab", "ascii", "json"])
                .pick_file();
            let Some(path) = picked else {
                return;
            };
            let Ok(raw) = std::fs::read_to_string(&path) else {
                self.status_toast = Some("Could not read selected file as UTF-8 text".to_string());
                cx.notify();
                return;
            };
            let folder_id = if matches!(self.selected_tab_folder.as_str(), "root" | "starred") {
                String::new()
            } else {
                self.selected_tab_folder.clone()
            };
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Imported Tab")
                .to_string();
            let new_id = format!("tabdoc-import-{}", self.store.tabs.len() + 1);

            let imported = if path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("json"))
            {
                serde_json::from_str::<serde_json::Value>(&raw)
                    .ok()
                    .and_then(|v| parse_tauri_tab_value(&v))
                    .map_or_else(
                        || {
                            parse_ascii_tab(
                                new_id.clone(),
                                folder_id.clone(),
                                stem.clone(),
                                "Imported".to_string(),
                                &raw,
                            )
                        },
                        |mut d| {
                            d.id.clone_from(&new_id);
                            d.folder_id.clone_from(&folder_id);
                            d
                        },
                    )
            } else {
                parse_ascii_tab(
                    new_id.clone(),
                    folder_id,
                    stem,
                    "Imported".to_string(),
                    &raw,
                )
            };

            let title = imported.title.clone();
            let bar_count = imported.measures.len();
            self.store.tabs.insert(0, imported);
            self.desktop_persistence
                .dirty_tab_ids
                .insert(new_id.clone());
            let _ = save_tab_library_atomic(
                &self.store.tab_folders,
                &self.store.tabs,
                &mut self.desktop_persistence,
            );
            self.status_toast = Some(format!("Imported \"{title}\" ({bar_count} bars)"));
            self.open_tab_document(new_id, window, cx);
        }
        #[cfg(any(target_family = "wasm", target_os = "ios", target_os = "android"))]
        {
            let _ = window;
            self.status_toast = Some("File import requires Desktop OS file dialogs".to_string());
            cx.notify();
        }
    }

    pub fn select_tab_cell(
        &mut self,
        measure_idx: usize,
        beat_idx: usize,
        string_idx: usize,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.tab_cursor_measure = measure_idx;
        self.tab_cursor_beat = beat_idx;
        self.tab_cursor_string = string_idx;
        self.tab_last_digit = None;
        window.focus(&self.focus_handle, cx);

        // Soft audition pluck if the clicked cell has a note!
        let mut preview_midi = None;
        let mut clicked_dur = None;
        if let Some(doc) = self.active_tab_doc()
            && let Some(beat) = doc
                .measures
                .get(measure_idx)
                .and_then(|m| m.beats.get(beat_idx))
        {
            clicked_dur = Some(beat.duration);
            if let Some(note) = beat.notes.iter().find(|n| n.string_index == string_idx) {
                let open_midis = doc.open_string_midis();
                let base = open_midis.get(string_idx).copied().unwrap_or(40);
                preview_midi = Some(base.saturating_add(note.fret).min(108));
            }
        }
        if let Some(dur) = clicked_dur {
            self.tab_active_duration = dur;
        }
        if let Some(midi) = preview_midi {
            let rig = self.store.active_rig().cloned();
            self.playback.strum_midi_chord(vec![midi], rig);
            self.ensure_ticker_running(cx);
        }
        cx.notify();
    }

    pub fn active_tab_doc(&self) -> Option<&TabDocument> {
        let id = self.active_tab_id.as_deref()?;
        self.store.tabs.iter().find(|tb| tb.id == id)
    }

    pub fn set_tab_note_digit(&mut self, digit: u8, cx: &mut Context<'_, Self>) {
        let now = Instant::now();
        let fret = if let Some((prev_time, prev_d)) = self.tab_last_digit
            && now.duration_since(prev_time) < Duration::from_millis(650)
        {
            let combined = prev_d.saturating_mul(10).saturating_add(digit);
            if combined <= 24 {
                self.tab_last_digit = None;
                combined
            } else {
                self.tab_last_digit = Some((now, digit));
                digit
            }
        } else {
            self.tab_last_digit = Some((now, digit));
            digit
        };

        let Some(id) = self.active_tab_id.clone() else {
            return;
        };
        let m = self.tab_cursor_measure;
        let b = self.tab_cursor_beat;
        let s = self.tab_cursor_string;
        let preview_midi = self
            .store
            .tabs
            .iter_mut()
            .find(|tb| tb.id == id)
            .map(|doc| {
                doc.set_note(m, b, s, fret);
                let open_midis = doc.open_string_midis();
                let base = open_midis.get(s).copied().unwrap_or(40);
                base.saturating_add(fret).min(108)
            });
        self.desktop_persistence.dirty_tab_ids.insert(id);
        if let Some(midi) = preview_midi {
            let rig = self.store.active_rig().cloned();
            self.playback.strum_midi_chord(vec![midi], rig);
            self.ensure_ticker_running(cx);
        }
        cx.notify();
    }

    pub fn clear_tab_cell(&mut self, cx: &mut Context<'_, Self>) {
        let Some(id) = self.active_tab_id.clone() else {
            return;
        };
        let m = self.tab_cursor_measure;
        let b = self.tab_cursor_beat;
        let s = self.tab_cursor_string;
        if let Some(doc) = self.store.tabs.iter_mut().find(|tb| tb.id == id) {
            doc.clear_note(m, b, s);
        }
        self.tab_last_digit = None;
        self.desktop_persistence.dirty_tab_ids.insert(id);
        cx.notify();
    }

    pub fn set_active_tab_duration(&mut self, dur: NoteDuration, cx: &mut Context<'_, Self>) {
        self.tab_active_duration = dur;
        let Some(id) = self.active_tab_id.clone() else {
            return;
        };
        let m = self.tab_cursor_measure;
        let b = self.tab_cursor_beat;
        if let Some(doc) = self.store.tabs.iter_mut().find(|tb| tb.id == id) {
            doc.set_beat_duration(m, b, dur);
        }
        self.desktop_persistence.dirty_tab_ids.insert(id);
        cx.notify();
    }

    pub fn toggle_active_tab_technique(&mut self, tech: TabTechnique, cx: &mut Context<'_, Self>) {
        let Some(id) = self.active_tab_id.clone() else {
            return;
        };
        let m = self.tab_cursor_measure;
        let b = self.tab_cursor_beat;
        let s = self.tab_cursor_string;
        if let Some(doc) = self.store.tabs.iter_mut().find(|tb| tb.id == id) {
            doc.toggle_technique(m, b, s, tech);
        }
        self.desktop_persistence.dirty_tab_ids.insert(id);
        cx.notify();
    }

    pub fn nudge_active_tab_bpm(&mut self, delta: i32, cx: &mut Context<'_, Self>) {
        let Some(id) = self.active_tab_id.clone() else {
            return;
        };
        if let Some(doc) = self.store.tabs.iter_mut().find(|tb| tb.id == id) {
            doc.bpm = (doc.bpm.cast_signed() + delta).clamp(30, 280) as u32;
        }
        self.desktop_persistence.dirty_tab_ids.insert(id);
        cx.notify();
    }

    pub fn toggle_active_tab_star(&mut self, cx: &mut Context<'_, Self>) {
        let Some(id) = self.active_tab_id.clone() else {
            return;
        };
        if let Some(doc) = self.store.tabs.iter_mut().find(|tb| tb.id == id) {
            doc.starred = !doc.starred;
        }
        self.desktop_persistence.dirty_tab_ids.insert(id);
        let _ = save_tab_library_atomic(
            &self.store.tab_folders,
            &self.store.tabs,
            &mut self.desktop_persistence,
        );
        cx.notify();
    }

    pub fn append_measure_to_active_tab(&mut self, cx: &mut Context<'_, Self>) {
        let Some(id) = self.active_tab_id.clone() else {
            return;
        };
        if let Some(doc) = self.store.tabs.iter_mut().find(|tb| tb.id == id) {
            let cols = doc
                .measures
                .last()
                .map_or(8, |m| m.beats.len().clamp(8, 16));
            doc.measures.push(TabMeasure {
                section: None,
                beats: vec![
                    TabBeat {
                        duration: self.tab_active_duration,
                        notes: Vec::new(),
                        palm_mute: false,
                    };
                    cols
                ],
            });
            self.tab_cursor_measure = doc.measures.len().saturating_sub(1);
            self.tab_cursor_beat = 0;
            self.ensure_cursor_bar_visible();
        }
        self.desktop_persistence.dirty_tab_ids.insert(id);
        cx.notify();
    }

    pub fn save_active_tab_now(&mut self, cx: &mut Context<'_, Self>) {
        if let Some(ref id) = self.active_tab_id {
            self.desktop_persistence.dirty_tab_ids.insert(id.clone());
        }
        match save_tab_library_atomic(
            &self.store.tab_folders,
            &self.store.tabs,
            &mut self.desktop_persistence,
        ) {
            Ok(()) => self.status_toast = Some("Saved tab library to disk".to_string()),
            Err(err) => self.status_toast = Some(err),
        }
        cx.notify();
    }

    pub fn toggle_tab_playback(&mut self, cx: &mut Context<'_, Self>) {
        if self.tab_playing {
            self.playback.stop_tab();
            self.tab_playing = false;
        } else if let Some(doc) = self.active_tab_doc().cloned() {
            let rig = self.store.active_rig().cloned();
            self.playback
                .start_tab(&doc, self.tab_cursor_measure, self.tab_cursor_beat, rig);
            self.tab_playing = true;
            self.ensure_ticker_running(cx);
        }
        cx.notify();
    }

    pub fn page_tab_bars(&mut self, delta_pages: isize, cx: &mut Context<'_, Self>) {
        let total = self.active_tab_doc().map_or(0, |d| d.measures.len());
        if total == 0 {
            return;
        }
        let max_start = ((total.saturating_sub(1)) / TAB_BARS_PER_PAGE) * TAB_BARS_PER_PAGE;
        let delta = delta_pages * TAB_BARS_PER_PAGE.cast_signed();
        let next = self
            .tab_page_start
            .saturating_add_signed(delta)
            .min(max_start);
        self.tab_page_start = next;
        self.tab_cursor_measure = next.min(total.saturating_sub(1));
        self.tab_cursor_beat = 0;
        cx.notify();
    }

    const fn ensure_cursor_bar_visible(&mut self) {
        if self.tab_cursor_measure < self.tab_page_start
            || self.tab_cursor_measure >= self.tab_page_start + TAB_BARS_PER_PAGE
        {
            self.tab_page_start = (self.tab_cursor_measure / TAB_BARS_PER_PAGE) * TAB_BARS_PER_PAGE;
        }
    }

    fn move_tab_cursor(&mut self, d_beat: isize, d_string: isize, cx: &mut Context<'_, Self>) {
        let Some(doc) = self.active_tab_doc() else {
            return;
        };
        let total_measures = doc.measures.len();
        let total_strings = doc.string_labels.len().clamp(4, 8);
        if total_measures == 0 {
            return;
        }
        let mut m = self.tab_cursor_measure.min(total_measures - 1);
        let cur_beats = doc.measures[m].beats.len().max(1);
        let mut b = self.tab_cursor_beat.min(cur_beats - 1);
        let s = self
            .tab_cursor_string
            .saturating_add_signed(d_string)
            .min(total_strings - 1);

        if d_beat > 0 {
            if b + 1 < cur_beats {
                b += 1;
            } else if m + 1 < total_measures {
                m += 1;
                b = 0;
            }
        } else if d_beat < 0 {
            if b > 0 {
                b -= 1;
            } else if m > 0 {
                m -= 1;
                b = doc.measures[m].beats.len().saturating_sub(1);
            }
        }
        self.tab_cursor_measure = m;
        self.tab_cursor_beat = b;
        self.tab_cursor_string = s;
        self.tab_last_digit = None;
        self.ensure_cursor_bar_visible();
        cx.notify();
    }

    // ── Rig Builder Controls & Real Audition ────────────────────────────────────────────────────

    pub fn audition_rig_chord(&mut self, cx: &mut Context<'_, Self>) {
        if let Some(rig) = self.store.active_rig().cloned() {
            self.playback.audition_chord(&rig);
            self.status_toast = Some(format!("Auditioning E chord through {}", rig.name));
            self.ensure_ticker_running(cx);
            cx.notify();
        }
    }

    pub fn audition_rig_riff(&mut self, cx: &mut Context<'_, Self>) {
        if let Some(rig) = self.store.active_rig().cloned() {
            self.playback.audition_riff(&rig);
            self.status_toast = Some(format!("Auditioning riff through {}", rig.name));
            self.ensure_ticker_running(cx);
            cx.notify();
        }
    }

    pub fn save_active_rig(&mut self, cx: &mut Context<'_, Self>) {
        let Some(rig) = self.store.active_rig() else {
            return;
        };
        if !rig.id.starts_with("custom-rig-") && !rig.id.starts_with("imported-rig-") {
            self.status_toast = Some("Factory presets are read-only — use Save As New".to_string());
            cx.notify();
            return;
        }
        let name = rig.name.clone();
        #[cfg(not(target_family = "wasm"))]
        if !self.sandbox_mode {
            let _ = self.store.save_native();
        }
        self.status_toast = Some(format!("Saved rig preset \"{name}\""));
        cx.notify();
    }

    pub fn save_rig_as_new(&mut self, cx: &mut Context<'_, Self>) {
        let Some(mut cloned) = self.store.active_rig().cloned() else {
            return;
        };
        let n = self.store.rig_presets.len() + 1;
        cloned.id = format!("custom-rig-{n}");
        if !cloned.name.ends_with(" Custom") {
            cloned.name = format!("{} Custom", cloned.name);
        }
        let new_id = cloned.id.clone();
        let new_name = cloned.name.clone();
        self.store.rig_presets.push(cloned);
        self.store.active_rig_id = new_id;
        #[cfg(not(target_family = "wasm"))]
        if !self.sandbox_mode {
            let _ = self.store.save_native();
        }
        self.status_toast = Some(format!("Created new user preset \"{new_name}\"."));
        cx.notify();
    }

    pub fn delete_active_rig(&mut self, cx: &mut Context<'_, Self>) {
        let active_id = self.store.active_rig_id.clone();
        if !active_id.starts_with("custom-rig-") && !active_id.starts_with("imported-rig-") {
            self.status_toast = Some("Factory presets cannot be deleted".to_string());
            cx.notify();
            return;
        }
        if self.store.rig_presets.len() <= 1 {
            self.status_toast = Some("Cannot delete the last remaining rig preset".to_string());
            cx.notify();
            return;
        }
        self.store.rig_presets.retain(|r| r.id != active_id);
        if let Some(first) = self
            .store
            .rig_presets
            .iter()
            .find(|r| r.instrument == self.store.instrument)
            .or_else(|| self.store.rig_presets.first())
        {
            self.store.active_rig_id = first.id.clone();
        }
        self.status_toast = Some("Deleted rig preset".to_string());
        cx.notify();
    }

    #[cfg_attr(
        any(target_family = "wasm", target_os = "ios", target_os = "android"),
        allow(clippy::missing_const_for_fn)
    )]
    pub fn export_active_rig(&mut self, cx: &mut Context<'_, Self>) {
        #[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
        if let Some(rig) = self.store.active_rig()
            && let Ok(json) = serde_json::to_string_pretty(rig)
            && let Some(path) = rfd::FileDialog::new()
                .set_file_name(format!("{}.rig.json", rig.id))
                .add_filter("Rig Preset JSON", &["json"])
                .save_file()
        {
            match std::fs::write(&path, json) {
                Ok(()) => {
                    self.status_toast = Some(format!("Exported rig to {}", path.display()));
                }
                Err(err) => self.status_toast = Some(format!("Export failed: {err}")),
            }
            cx.notify();
        }
        #[cfg(any(target_family = "wasm", target_os = "ios", target_os = "android"))]
        {
            let _ = cx;
        }
    }

    #[cfg_attr(
        any(target_family = "wasm", target_os = "ios", target_os = "android"),
        allow(clippy::missing_const_for_fn)
    )]
    pub fn import_rig_from_disk(&mut self, cx: &mut Context<'_, Self>) {
        #[cfg(not(any(target_family = "wasm", target_os = "ios", target_os = "android")))]
        if let Some(path) = rfd::FileDialog::new()
            .set_title("Import Rig Preset (.json)")
            .add_filter("Rig Preset JSON", &["json"])
            .pick_file()
            && let Ok(raw) = std::fs::read_to_string(&path)
        {
            if let Ok(mut preset) = serde_json::from_str::<guitarist_core::rig::RigPreset>(&raw) {
                preset.id = format!("imported-rig-{}", self.store.rig_presets.len() + 1);
                let name = preset.name.clone();
                let id = preset.id.clone();
                self.store.rig_presets.push(preset);
                self.store.active_rig_id = id;
                self.status_toast = Some(format!("Imported rig \"{name}\""));
            } else {
                self.status_toast = Some("Invalid rig preset JSON file".to_string());
            }
            cx.notify();
        }
        #[cfg(any(target_family = "wasm", target_os = "ios", target_os = "android"))]
        {
            let _ = cx;
        }
    }

    pub fn cycle_rig_preset(&mut self, cx: &mut Context<'_, Self>) {
        let ids: Vec<String> = self
            .store
            .rig_presets
            .iter()
            .filter(|r| r.instrument == self.store.instrument)
            .map(|r| r.id.clone())
            .collect();
        if let Some(pos) = ids.iter().position(|id| id == &self.store.active_rig_id) {
            let next = (pos + 1) % ids.len();
            self.store.active_rig_id.clone_from(&ids[next]);
        }
        cx.notify();
    }

    pub fn toggle_active_rig_amp(&mut self, cx: &mut Context<'_, Self>) {
        self.rig_selected_block = 0;
        let active_id = self.store.active_rig_id.clone();
        if let Some(rig) = self
            .store
            .rig_presets
            .iter_mut()
            .find(|r| r.id == active_id)
        {
            rig.nam_enabled = !rig.nam_enabled;
        }
        cx.notify();
    }

    pub fn toggle_active_rig_cab(&mut self, cx: &mut Context<'_, Self>) {
        self.rig_selected_block = 1;
        let active_id = self.store.active_rig_id.clone();
        if let Some(rig) = self
            .store
            .rig_presets
            .iter_mut()
            .find(|r| r.id == active_id)
        {
            rig.cab_enabled = !rig.cab_enabled;
        }
        cx.notify();
    }

    pub fn toggle_rig_pedal(&mut self, pedal_id: &str, cx: &mut Context<'_, Self>) {
        let active_id = self.store.active_rig_id.clone();
        if let Some(rig) = self
            .store
            .rig_presets
            .iter_mut()
            .find(|r| r.id == active_id)
            && let Some(p) = rig.pedals.iter_mut().find(|p| p.id == pedal_id)
        {
            p.enabled = !p.enabled;
        }
        cx.notify();
    }

    pub fn cycle_scale(&mut self, cx: &mut Context<'_, Self>) {
        let pos = SCALE_CATALOG
            .iter()
            .position(|s| s.id == self.selected_scale_id)
            .unwrap_or(0);
        let next = (pos + 1) % SCALE_CATALOG.len();
        self.selected_scale_id = SCALE_CATALOG[next].id.to_string();
        cx.notify();
    }

    pub fn toggle_jam_running(&mut self, cx: &mut Context<'_, Self>) {
        self.jam_status.running = !self.jam_status.running;
        if self.jam_status.running {
            self.jam_status.worker_warm = true;
            self.jam_metrics = JamMetrics {
                input_rms_db: -31.8,
                output_rms_db: -18.4,
                step_ms: 21.4,
                rtf: 0.54,
                frames_generated: 48,
                underruns: 0,
            };
        } else {
            self.jam_metrics = JamMetrics::default();
        }
        cx.notify();
    }

    // ── Chords Builder & Audition Controls ──────────────────────────────────────────────────────

    pub fn strum_active_chord(&mut self, cx: &mut Context<'_, Self>) {
        if self.sandbox_mode {
            return;
        }
        let idx = self
            .active_chord_step
            .min(self.chord_sequence.steps.len().saturating_sub(1));
        if let Some(step) = self.chord_sequence.steps.get(idx) {
            let tuning = tuning_by_id(&self.chord_sequence.tuning_id, self.store.instrument);
            // Tuning `open_midi_high_to_low` is high-to-low, while `step.frets` is low-to-high
            let n = tuning.open_midi_high_to_low.len();
            let mut midis = Vec::new();
            for (s_idx, &fret_opt) in step.frets.iter().enumerate() {
                let rev_idx = n.saturating_sub(1 + s_idx);
                if let Some(fret) = fret_opt
                    && let Some(&open_m) = tuning.open_midi_high_to_low.get(rev_idx)
                {
                    midis.push(open_m.saturating_add(fret));
                }
            }
            if !midis.is_empty() {
                let rig = self.store.active_rig().cloned();
                self.playback.strum_midi_chord(midis, rig);
                self.ensure_ticker_running(cx);
            }
        }
    }

    pub fn cycle_chord_example(&mut self, cx: &mut Context<'_, Self>) {
        if self.chord_sequence.id == "seq-dm-f" {
            self.chord_sequence = example_minor_ii_v_sequence();
        } else {
            self.chord_sequence = default_dm_f_sequence();
        }
        self.active_chord_step = 0;
        cx.notify();
    }

    pub fn save_chord_sequence(&mut self, cx: &mut Context<'_, Self>) {
        let seq = self.chord_sequence.clone();
        if let Some(existing) = self
            .store
            .chord_sequences
            .iter_mut()
            .find(|s| s.id == seq.id)
        {
            *existing = seq;
        } else {
            self.store.chord_sequences.push(seq);
        }
        self.status_toast = Some("Saved chord sequence".to_string());
        cx.notify();
    }

    pub fn add_chord_step(&mut self, cx: &mut Context<'_, Self>) {
        let idx = self
            .active_chord_step
            .min(self.chord_sequence.steps.len().saturating_sub(1));
        if let Some(mut cloned) = self.chord_sequence.steps.get(idx).cloned() {
            cloned.id = format!("step-{}", self.chord_sequence.steps.len() + 1);
            self.chord_sequence.steps.insert(idx + 1, cloned);
            self.active_chord_step = idx + 1;
        }
        cx.notify();
    }

    pub fn move_chord_step(&mut self, delta: isize, cx: &mut Context<'_, Self>) {
        let len = self.chord_sequence.steps.len();
        if len < 2 {
            return;
        }
        let target = self.active_chord_step.saturating_add_signed(delta);
        if target < len && target != self.active_chord_step {
            self.chord_sequence
                .steps
                .swap(self.active_chord_step, target);
            self.active_chord_step = target;
        }
        cx.notify();
    }

    pub fn remove_chord_step(&mut self, cx: &mut Context<'_, Self>) {
        if self.chord_sequence.steps.len() < 2 {
            return;
        }
        if self.active_chord_step < self.chord_sequence.steps.len() {
            self.chord_sequence.steps.remove(self.active_chord_step);
            self.active_chord_step = self
                .active_chord_step
                .min(self.chord_sequence.steps.len().saturating_sub(1));
        }
        cx.notify();
    }

    pub fn set_active_chord_quality(&mut self, quality_id: &str, cx: &mut Context<'_, Self>) {
        let tuning_id = self.chord_sequence.tuning_id.clone();
        if let Some(step) = self.chord_sequence.steps.get_mut(self.active_chord_step) {
            step.quality_id = quality_id.to_string();
            step.inversion = 0;
            step.shape_index = 0;
            let shapes = generate_chord_shapes(step, &tuning_id);
            if let Some(first) = shapes.first() {
                step.frets.clone_from(first);
            }
        }
        self.strum_active_chord(cx);
        cx.notify();
    }

    pub fn cycle_active_chord_root(&mut self, cx: &mut Context<'_, Self>) {
        let tuning_id = self.chord_sequence.tuning_id.clone();
        if let Some(step) = self.chord_sequence.steps.get_mut(self.active_chord_step) {
            step.root_pc = (step.root_pc + 1) % 12;
            step.shape_index = 0;
            let shapes = generate_chord_shapes(step, &tuning_id);
            if let Some(first) = shapes.first() {
                step.frets.clone_from(first);
            }
        }
        self.strum_active_chord(cx);
        cx.notify();
    }

    pub fn cycle_active_chord_inversion(&mut self, cx: &mut Context<'_, Self>) {
        let tuning_id = self.chord_sequence.tuning_id.clone();
        if let Some(step) = self.chord_sequence.steps.get_mut(self.active_chord_step) {
            step.inversion = (step.inversion + 1) % 3;
            step.shape_index = 0;
            let shapes = generate_chord_shapes(step, &tuning_id);
            if let Some(first) = shapes.first() {
                step.frets.clone_from(first);
            }
        }
        self.strum_active_chord(cx);
        cx.notify();
    }

    pub fn set_active_chord_spacing(&mut self, spacing: ChordSpacing, cx: &mut Context<'_, Self>) {
        if let Some(step) = self.chord_sequence.steps.get_mut(self.active_chord_step) {
            step.spacing = spacing;
        }
        cx.notify();
    }

    pub fn cycle_chord_shape(&mut self, cx: &mut Context<'_, Self>) {
        let tuning_id = self.chord_sequence.tuning_id.clone();
        if let Some(step) = self.chord_sequence.steps.get_mut(self.active_chord_step) {
            let shapes = generate_chord_shapes(step, &tuning_id);
            if !shapes.is_empty() {
                step.shape_index = (step.shape_index + 1) % shapes.len();
                step.frets.clone_from(&shapes[step.shape_index]);
            }
        }
        self.strum_active_chord(cx);
        cx.notify();
    }

    // ── Global + Tab Editor Keyboard Handler ────────────────────────────────────────────────────

    pub fn handle_key_down(
        &mut self,
        event: &KeyDownEvent,
        _window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let key = event.keystroke.key.as_str();
        let mods = &event.keystroke.modifiers;

        if (mods.platform || mods.control) && key.eq_ignore_ascii_case("k") {
            self.toggle_palette(cx);
            return;
        }
        if (mods.platform || mods.control) && key == "\\" {
            self.toggle_sidebar(cx);
            return;
        }
        if (mods.platform || mods.control)
            && key.eq_ignore_ascii_case("s")
            && self.route == Route::Tabs
            && self.active_tab_id.is_some()
        {
            self.save_active_tab_now(cx);
            return;
        }
        if key == "escape" {
            if self.palette_open || self.shortcuts_open {
                self.palette_open = false;
                self.shortcuts_open = false;
                cx.notify();
                return;
            }
            self.playback.stop_all();
            self.metronome_playing = false;
            self.tab_playing = false;
            self.active_song_mut().playing = false;
            cx.notify();
            return;
        }
        if key == "?" {
            self.toggle_shortcuts(cx);
            return;
        }

        // Live Quick Command Palette search & arrow/Enter selection
        if self.palette_open {
            match key {
                "backspace" => {
                    self.palette_query.pop();
                    self.palette_selected_idx = 0;
                    cx.notify();
                    return;
                }
                "up" => {
                    self.palette_selected_idx = self.palette_selected_idx.saturating_sub(1);
                    cx.notify();
                    return;
                }
                "down" => {
                    self.palette_selected_idx = (self.palette_selected_idx + 1).min(12);
                    cx.notify();
                    return;
                }
                "enter" => {
                    self.palette_open = false;
                    if self.palette_selected_idx == 0 && self.palette_query.is_empty() {
                        self.start_session_at(0, cx);
                    } else {
                        let q = self.palette_query.to_lowercase();
                        let matches: Vec<Route> = Route::ALL_PRIMARY
                            .into_iter()
                            .filter(|r| q.is_empty() || r.label().to_lowercase().contains(&q))
                            .collect();
                        let route_idx = if self.palette_query.is_empty() {
                            self.palette_selected_idx.saturating_sub(1)
                        } else {
                            self.palette_selected_idx
                        };
                        if let Some(&target) = matches.get(route_idx).or_else(|| matches.first()) {
                            self.set_route(target, cx);
                        }
                    }
                    self.palette_query.clear();
                    return;
                }
                _ => {
                    if !mods.platform
                        && !mods.control
                        && key.len() == 1
                        && let Some(ch) = key.chars().next()
                        && (ch.is_alphanumeric() || ch == ' ')
                    {
                        self.palette_query.push(ch);
                        self.palette_selected_idx = 0;
                        cx.notify();
                        return;
                    }
                }
            }
        }

        // Tab Editor keyboard editing (digits 0-9, arrows, Backspace/Delete/x, Space)
        if self.route == Route::Tabs && self.active_tab_id.is_some() {
            if key.len() == 1
                && let Some(ch) = key.chars().next()
                && let Some(d) = ch.to_digit(10)
            {
                self.set_tab_note_digit(d as u8, cx);
                return;
            }
            match key {
                "backspace" | "delete" | "x" => {
                    self.clear_tab_cell(cx);
                    return;
                }
                "left" => {
                    self.move_tab_cursor(-1, 0, cx);
                    return;
                }
                "right" => {
                    self.move_tab_cursor(1, 0, cx);
                    return;
                }
                "up" => {
                    self.move_tab_cursor(0, -1, cx);
                    return;
                }
                "down" => {
                    self.move_tab_cursor(0, 1, cx);
                    return;
                }
                "space" => {
                    self.toggle_tab_playback(cx);
                    return;
                }
                _ => {}
            }
        }

        // Context-aware Spacebar transport
        if key == "space" {
            match self.route {
                Route::Songs if self.songs_mixer_open => self.toggle_song_playing(cx),
                Route::Exercises | Route::Tools | Route::Session => self.toggle_metronome(cx),
                Route::RigBuilder => self.audition_rig_riff(cx),
                Route::Chords => self.strum_active_chord(cx),
                _ => {}
            }
        }
    }
}

impl Render for GuitaristGpuiApp {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let t = ThemeTokens::for_mode(self.theme_mode);
        let viewport_w = f32::from(window.viewport_size().width);
        let is_mobile_viewport = self.capabilities.is_mobile_layout_default || viewport_w < 860.0;
        let show_desktop_badge = !self.capabilities.is_track_extraction_available;

        let page_body = match self.route {
            Route::Today => render_today_page(&t, self, cx),
            Route::Exercises => render_exercises_page(&t, self, cx),
            Route::Builder => render_workouts_page(&t, self, cx),
            Route::Tabs => render_tabs_page(&t, self, cx),
            Route::Statistics => render_statistics_page(&t, self, cx),
            Route::ScaleExplorer => render_scale_explorer_page(&t, self, cx),
            Route::Chords => render_chords_page(&t, self, cx),
            Route::RigBuilder => render_rig_builder_page(&t, self, cx),
            Route::Songs => render_songs_page(&t, self, cx),
            Route::Jam => render_jam_page(&t, self, cx),
            Route::Tools => render_tools_page(&t, self, cx),
            Route::Settings => render_settings_page(&t, self, cx),
            Route::Session => render_session_page(&t, self, cx),
        };

        let scroll_content = div()
            .id("main-scroll-canvas")
            .flex_1()
            .min_w(px(0.0))
            .h_full()
            .overflow_y_scroll()
            .bg(t.surface_canvas)
            .px(px(if is_mobile_viewport { 14.0 } else { 24.0 }))
            .py(px(if is_mobile_viewport { 14.0 } else { 18.0 }))
            .child(page_body);

        let shell = if is_mobile_viewport {
            div()
                .size_full()
                .flex()
                .flex_col()
                .bg(t.surface_canvas)
                .child(render_mobile_header(&t, cx))
                .child(scroll_content)
                .child(render_mobile_bottom_bar(
                    &t,
                    self.route,
                    self.store.locale,
                    cx,
                ))
        } else {
            div()
                .size_full()
                .flex()
                .flex_row()
                .bg(t.surface_canvas)
                .child(render_sidebar(
                    &t,
                    self.route,
                    self.sidebar_collapsed,
                    show_desktop_badge,
                    self.store.locale,
                    cx,
                ))
                .child(scroll_content)
        };

        let toast_msg = self.status_toast.clone();

        div()
            .id("guitarist-root")
            .track_focus(&self.focus_handle)
            .on_key_down(cx.listener(Self::handle_key_down))
            .relative()
            .size_full()
            .font_family("Inter")
            .text_color(t.text_primary)
            .child(shell)
            .when_some(toast_msg, |el, msg| {
                el.child(
                    div()
                        .id("status-toast-dismiss")
                        .absolute()
                        .bottom(px(18.0))
                        .right(px(22.0))
                        .px(px(14.0))
                        .py(px(8.0))
                        .rounded(px(8.0))
                        .bg(t.surface_elevated)
                        .border_1()
                        .border_color(t.accent_primary)
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.status_toast = None;
                            cx.notify();
                        }))
                        .font_family(crate::theme::MONO_FONT)
                        .text_size(px(11.5))
                        .text_color(t.text_primary)
                        .child(gpui::SharedString::from(msg)),
                )
            })
            .when(self.palette_open, |el| {
                el.child(render_command_palette(&t, self, cx))
            })
            .when(self.shortcuts_open, |el| {
                el.child(render_shortcuts_modal(&t, cx))
            })
    }
}
