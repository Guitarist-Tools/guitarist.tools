//! Root `GuitaristGpuiApp` entity coordinating store state, live audio service, navigation,
//! Light/Dark themes, 11-locale i18n, modals, and responsive Desktop/Mobile/Web layout.

use gpui::{Context, Render, Window, div, prelude::*, px};
use guitarist_core::capabilities::{PlatformKind, RuntimeCapabilities};
use guitarist_core::chords::{
    ChordBuildMode, ChordPalette, ChordSequence, ChordSpacing, default_dm_f_sequence,
    example_minor_ii_v_sequence, generate_chord_shapes,
};
use guitarist_core::exercises::{ExerciseId, RhythmPattern, exercise_spec};
use guitarist_core::jam::{JamEngineStatus, JamMetrics};
use guitarist_core::music::{InstrumentKind, default_tuning_for};
use guitarist_core::scales::{CagedShape, SCALE_CATALOG};
use guitarist_core::songs::{SongProject, demo_song_project};
use guitarist_core::statistics::{ActivityKind, StatsRange, StatsTab};
use guitarist_core::storage::{AppearancePreference, PracticeStore};
use guitarist_core::tabs::{NoteDuration, TabBeat, TabDocument, TabFolder, TabMeasure};
use guitarist_core::workouts::{BUILDER_LIBRARY, PracticeRoutine, RoutineStep};

use crate::audio_service::AudioService;
use crate::components::modals::{render_command_palette, render_shortcuts_modal};
use crate::pages::{
    chords::render_chords_page, exercises::render_exercises_page, jam::render_jam_page,
    rig_builder::render_rig_builder_page, scale_explorer::render_scale_explorer_page,
    session::render_session_page, settings::render_settings_page, songs::render_songs_page,
    statistics::render_statistics_page, tabs::render_tabs_page, today::render_today_page,
    tools::render_tools_page, workouts::render_workouts_page,
};
use crate::shell::{Route, render_mobile_bottom_bar, render_mobile_header, render_sidebar};
use crate::theme::{ThemeMode, ThemeTokens};

/// Root GPUI view state for the entire `guitarist.tools` application.
#[expect(
    clippy::struct_excessive_bools,
    reason = "Top-level application state tracks independent UI modal, playback, and fretboard overlay toggles"
)]
pub struct GuitaristGpuiApp {
    pub route: Route,
    pub theme_mode: ThemeMode,
    pub capabilities: RuntimeCapabilities,
    pub store: PracticeStore,
    pub audio: AudioService,
    pub sidebar_collapsed: bool,
    pub palette_open: bool,
    pub shortcuts_open: bool,
    // Exercises & Metronome state
    pub active_exercise: ExerciseId,
    pub rhythm_pattern: RhythmPattern,
    pub metronome_bpm: u32,
    pub metronome_playing: bool,
    pub metronome_sound: &'static str,
    pub metronome_subdiv: &'static str,
    pub metronome_pulses: Vec<u8>,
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
    pub active_tab_id: Option<String>,
    pub tab_cursor_measure: usize,
    pub tab_cursor_beat: usize,
    pub tab_cursor_string: usize,
    pub tab_playing: bool,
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
    pub song_project: SongProject,
    pub songs_mixer_open: bool,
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
    pub scale_explorer_mode: usize,
    pub scale_explorer_position: usize,
    pub scale_chord_tone_mask: u8,
    // Exercises Play/Rest cycle
    pub exercise_cycle_idx: usize,
}

impl GuitaristGpuiApp {
    /// Creates a new `GuitaristGpuiApp` for the given initial route, theme, and platform profile.
    pub fn new(route: Route, theme_mode: ThemeMode, platform: PlatformKind) -> Self {
        let capabilities = RuntimeCapabilities::for_platform(platform);
        let jam_status = JamEngineStatus::detect_local(capabilities.is_track_extraction_available);
        let store = PracticeStore {
            buffer_frames: capabilities.default_buffer_frames,
            appearance: match theme_mode {
                ThemeMode::Dark => AppearancePreference::Dark,
                ThemeMode::Light => AppearancePreference::Light,
            },
            ..PracticeStore::default()
        };

        Self {
            route,
            theme_mode,
            capabilities,
            store,
            audio: AudioService::new(),
            sidebar_collapsed: false,
            palette_open: false,
            shortcuts_open: false,
            active_exercise: ExerciseId::GallopRhythmSync,
            rhythm_pattern: RhythmPattern::Gallop,
            metronome_bpm: 135,
            metronome_playing: false,
            metronome_sound: "Wood",
            metronome_subdiv: "1/4",
            metronome_pulses: vec![3, 2, 2, 2],
            selected_key_root: 4, // E
            selected_scale_id: "natural-minor".to_string(),
            selected_caged_shape: CagedShape::G,
            fretboard_show_notes: true,
            fretboard_highlight_pentatonic: true,
            fretboard_highlight_triads: false,
            fretboard_show_blue_note: false,
            selected_tab_folder: "root".to_string(),
            active_tab_id: None,
            tab_cursor_measure: 0,
            tab_cursor_beat: 0,
            tab_cursor_string: 4,
            tab_playing: false,
            rig_selected_block: 0,
            stats_range: StatsRange::Days30,
            stats_tab: StatsTab::Overview,
            session_step_index: 0,
            session_remaining_secs: 600,
            session_caged_shape: CagedShape::C,
            song_project: demo_song_project(),
            songs_mixer_open: false,
            jam_status,
            jam_metrics: JamMetrics::default(),
            jam_advanced_open: false,
            chord_sequence: default_dm_f_sequence(),
            active_chord_step: 0,
            chord_palette: ChordPalette::Classic,
            chord_mode: ChordBuildMode::Chord,
            scale_explorer_category: 0,
            scale_explorer_key: 0, // C Ionian (Major)
            scale_explorer_mode: 0,
            scale_explorer_position: 0,
            scale_chord_tone_mask: 0b000_1111, // 1 3 5 7
            exercise_cycle_idx: 1,
        }
    }

    pub fn set_route(&mut self, route: Route, cx: &mut Context<'_, Self>) {
        self.route = route;
        if route == Route::Session {
            self.sync_session_step_defaults();
        }
        cx.notify();
    }

    pub fn toggle_palette(&mut self, cx: &mut Context<'_, Self>) {
        self.palette_open = !self.palette_open;
        if self.palette_open {
            self.shortcuts_open = false;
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
        }
        cx.notify();
    }

    pub fn select_exercise(&mut self, id: ExerciseId, cx: &mut Context<'_, Self>) {
        self.active_exercise = id;
        self.metronome_bpm = exercise_spec(id).default_bpm;
        cx.notify();
    }

    pub fn nudge_bpm(&mut self, delta: i32, cx: &mut Context<'_, Self>) {
        let next = (self.metronome_bpm.cast_signed() + delta).clamp(30, 280) as u32;
        self.metronome_bpm = next;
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
        cx.notify();
    }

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

    fn sync_session_step_defaults(&mut self) {
        if let Some(step) = self
            .store
            .active_routine()
            .and_then(|r| r.steps.get(self.session_step_index))
        {
            self.metronome_bpm = step.bpm;
            self.session_remaining_secs = step.duration_min * 60;
        }
    }

    pub fn set_instrument(&mut self, inst: InstrumentKind, cx: &mut Context<'_, Self>) {
        self.store.instrument = inst;
        self.store.tuning_id = default_tuning_for(inst).id.to_string();
        if let Some(r) = self.store.routines.iter().find(|r| r.instrument == inst) {
            self.store.active_routine_id = r.id.clone();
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

    pub fn create_new_routine(&mut self, cx: &mut Context<'_, Self>) {
        let n = self.store.routines.len() + 1;
        let id = format!("custom-routine-{n}");
        self.store.routines.push(PracticeRoutine {
            id: id.clone(),
            name: format!("Custom Practice Routine #{n}"),
            instrument: self.store.instrument,
            times_played: 0,
            steps: vec![RoutineStep {
                id: format!("custom-step-{n}-1"),
                title: "NWOBHM Gallop Endurance".to_string(),
                subtitle: "10m · Gallop (1 · & a) · 135 BPM".to_string(),
                kind: guitarist_core::workouts::RoutineWidgetKind::Gallop,
                duration_min: 10,
                bpm: 135,
                target_bpm: 165,
            }],
        });
        self.store.active_routine_id = id;
        cx.notify();
    }

    pub fn add_template_to_active_routine(&mut self, tmpl_id: &str, cx: &mut Context<'_, Self>) {
        let Some(tmpl) = BUILDER_LIBRARY.iter().find(|t| t.id == tmpl_id) else {
            return;
        };
        let active_id = self.store.active_routine_id.clone();
        if let Some(r) = self.store.routines.iter_mut().find(|r| r.id == active_id) {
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
        let active_id = self.store.active_routine_id.clone();
        if let Some(r) = self.store.routines.iter_mut().find(|r| r.id == active_id) {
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
        let active_id = self.store.active_routine_id.clone();
        if let Some(r) = self.store.routines.iter_mut().find(|r| r.id == active_id)
            && idx < r.steps.len()
            && r.steps.len() > 1
        {
            r.steps.remove(idx);
        }
        cx.notify();
    }

    pub fn create_tab_folder(&mut self, cx: &mut Context<'_, Self>) {
        let n = self.store.tab_folders.len() + 1;
        self.store.tab_folders.push(TabFolder {
            id: format!("folder-{n}"),
            name: format!("Setlist {n}"),
            parent_id: None,
        });
        cx.notify();
    }

    pub fn create_and_open_tab(&mut self, cx: &mut Context<'_, Self>) {
        let n = self.store.tabs.len() + 1;
        let id = format!("tab-custom-{n}");
        let folder_id = if matches!(self.selected_tab_folder.as_str(), "root" | "starred") {
            "songs".to_string()
        } else {
            self.selected_tab_folder.clone()
        };
        let strings = match self.store.instrument {
            InstrumentKind::Guitar => vec!["e", "B", "G", "D", "A", "E"],
            InstrumentKind::Bass => vec!["G", "D", "A", "E"],
        };
        self.store.tabs.push(TabDocument {
            id: id.clone(),
            folder_id,
            title: format!("Untitled Riff #{n}"),
            artist: "My Studio".to_string(),
            bpm: 120,
            time_sig_num: 4,
            time_sig_den: 4,
            string_labels: strings.into_iter().map(String::from).collect(),
            starred: false,
            measures: vec![TabMeasure {
                section: Some("Main Riff".to_string()),
                beats: vec![
                    TabBeat {
                        duration: NoteDuration::Eighth,
                        notes: Vec::new(),
                        palm_mute: false,
                    };
                    8
                ],
            }],
        });
        self.active_tab_id = Some(id);
        cx.notify();
    }

    pub fn append_measure_to_active_tab(&mut self, cx: &mut Context<'_, Self>) {
        let Some(ref id) = self.active_tab_id else {
            return;
        };
        if let Some(doc) = self.store.tabs.iter_mut().find(|tb| &tb.id == id) {
            doc.measures.push(TabMeasure {
                section: None,
                beats: vec![
                    TabBeat {
                        duration: NoteDuration::Eighth,
                        notes: Vec::new(),
                        palm_mute: false,
                    };
                    8
                ],
            });
        }
        cx.notify();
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
        cx.notify();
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
            .px(px(if is_mobile_viewport { 14.0 } else { 28.0 }))
            .py(px(if is_mobile_viewport { 14.0 } else { 22.0 }))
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

        div()
            .relative()
            .size_full()
            .font_family("Inter")
            .text_color(t.text_primary)
            .child(shell)
            .when(self.palette_open, |el| {
                el.child(render_command_palette(&t, cx))
            })
            .when(self.shortcuts_open, |el| {
                el.child(render_shortcuts_modal(&t, cx))
            })
    }
}
