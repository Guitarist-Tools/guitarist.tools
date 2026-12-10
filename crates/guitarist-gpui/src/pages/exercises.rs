//! Interactive Exercises workspace matching `exercises-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::exercises::{
    ExerciseId, ExercisePillar, RhythmPattern, exercise_spec, exercises_for_instrument,
};
use guitarist_core::music::tuning_by_id;
use guitarist_core::scales::{CagedShape, scale_by_id};

use crate::app::GuitaristGpuiApp;
use crate::components::charts::{render_tuner_gauge, render_waveform_metronome_grid};
use crate::components::controls::{
    accent_badge, neutral_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual,
    select_box_visual, slider_bar_visual,
};
use crate::components::fretboard::{FretboardOptions, render_fretboard};
use crate::theme::{ThemeTokens, eyebrow_text, page_title, panel_card};

/// Renders the two-column Exercises workspace (nested pillar sidebar + interactive live audio drill).
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Exercises page tree"
)]
pub fn render_exercises_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let active_spec = exercise_spec(app.active_exercise);
    let catalog = exercises_for_instrument(app.store.instrument);
    let audio = app.audio.snapshot();

    // Left nested EXERCISES sidebar
    let pillars: &[ExercisePillar] = match app.store.instrument {
        guitarist_core::music::InstrumentKind::Guitar => &[
            ExercisePillar::ChordsAndStrumming,
            ExercisePillar::RhythmAndTiming,
            ExercisePillar::LeadTechnique,
            ExercisePillar::FretboardAndScales,
        ],
        guitarist_core::music::InstrumentKind::Bass => &[ExercisePillar::BassGroove],
    };

    let mut left_list = panel_card(t)
        .w(px(230.0))
        .flex_shrink_0()
        .p(px(12.0))
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(11.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_secondary)
                        .child("EXERCISES"),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_muted)
                        .child("◧"),
                ),
        );

    for &pillar in pillars {
        let mut group = div().flex().flex_col().gap(px(3.0)).child(
            div()
                .px(px(6.0))
                .pb(px(3.0))
                .font_family("JetBrains Mono")
                .text_size(px(9.5))
                .text_color(t.text_muted)
                .child(pillar.header_label()),
        );
        for spec in catalog.iter().filter(|s| s.pillar == pillar) {
            let is_active = spec.id == app.active_exercise;
            let ex_id = spec.id;
            group = group.child(
                div()
                    .id(SharedString::from(format!("ex-item-{ex_id:?}")))
                    .h(px(32.0))
                    .px(px(10.0))
                    .rounded(px(6.0))
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.0))
                    .when(is_active, |el| {
                        el.bg(t.accent_soft)
                            .border_1()
                            .border_color(t.accent_primary)
                    })
                    .cursor_pointer()
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.select_exercise(ex_id, cx);
                    }))
                    .child(
                        div()
                            .text_size(px(12.5))
                            .font_weight(if is_active {
                                FontWeight::SEMIBOLD
                            } else {
                                FontWeight::NORMAL
                            })
                            .text_color(if is_active {
                                t.text_primary
                            } else {
                                t.text_secondary
                            })
                            .child(spec.title),
                    ),
            );
        }
        left_list = left_list.child(group);
    }

    // Right main drill panel
    let header = div()
        .flex()
        .flex_col()
        .gap(px(4.0))
        .child(eyebrow_text(t, active_spec.eyebrow))
        .child(page_title(t, active_spec.title))
        .child(
            div()
                .text_size(px(13.0))
                .text_color(t.text_secondary)
                .child(active_spec.subtitle),
        );

    // Pattern selector hero card (for Rhythm Sync) or Exercise brief card
    let mut pattern_tabs = div()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(6.0))
        .p(px(4.0))
        .rounded(px(6.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle);
    for pat in RhythmPattern::ALL {
        let active = pat == app.rhythm_pattern;
        pattern_tabs = pattern_tabs.child(
            div()
                .id(SharedString::from(format!("rhythm-pat-{pat:?}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.rhythm_pattern = pat;
                    cx.notify();
                }))
                .child(segment_item_visual(t, pat.tab_label(), active, false)),
        );
    }

    let hero_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(if app.capabilities.is_native_audio {
                    crate::components::controls::success_badge(
                        t,
                        format!("Native Rust {}", app.capabilities.platform.driver_label()),
                    )
                } else {
                    accent_badge(t, active_spec.badge)
                })
                .child(neutral_badge(
                    t,
                    format!("Goal {} BPM", active_spec.goal_bpm),
                )),
        )
        .child(
            div()
                .text_size(px(17.0))
                .font_weight(FontWeight::BOLD)
                .text_color(t.text_primary)
                .child(if app.active_exercise == ExerciseId::GallopRhythmSync {
                    app.rhythm_pattern.headline()
                } else {
                    active_spec.title
                }),
        )
        .child(
            div()
                .text_size(px(12.5))
                .text_color(t.text_secondary)
                .child(if app.active_exercise == ExerciseId::GallopRhythmSync {
                    app.rhythm_pattern.description()
                } else {
                    active_spec.subtitle
                }),
        )
        .when(app.active_exercise == ExerciseId::GallopRhythmSync, |el| {
            el.child(div().pt(px(2.0)).child(pattern_tabs))
        });

    // Two-column deck: Left = Guitar Audio Input | Right = Metronome Lock
    let audio_btn_label = if audio.running {
        "■  Stop Audio"
    } else if app.capabilities.is_native_audio {
        "🎙  Enable Interface"
    } else {
        "🎙  Enable Mic"
    };

    let audio_card = panel_card(t)
        .flex_1()
        .min_w(px(0.0))
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_start()
                .justify_between()
                .gap(px(8.0))
                .child(
                    div()
                        .flex_1()
                        .min_w(px(140.0))
                        .flex()
                        .flex_col()
                        .gap(px(2.0))
                        .child(
                            div()
                                .text_size(px(14.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(if app.capabilities.is_native_audio {
                                    "Audio Interface Routing"
                                } else {
                                    "Guitar Audio Input"
                                }),
                        )
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child(if app.capabilities.is_native_audio {
                                    "Direct native CoreAudio — works with any amp modeler or USB interface."
                                } else {
                                    "Connect USB-C interface, amp modeler, or mic."
                                }),
                        ),
                )
                .child(
                    div()
                        .id("ex-toggle-audio-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_live_audio(cx)))
                        .child(primary_btn_visual(t, audio_btn_label)),
                ),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .gap(px(10.0))
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Input Device"),
                )
                .child(
                    div()
                        .flex_1()
                        .child(select_box_visual(t, audio.input_device_name.clone())),
                ),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_secondary)
                                .child("Input Level vs. Pick Gate"),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(11.5))
                                .text_color(if audio.running {
                                    t.status_success
                                } else {
                                    t.text_muted
                                })
                                .child(SharedString::from(if let Some(ref p) = audio.pitch {
                                    format!("{} ({:.1} Hz)", p.note_name, p.frequency)
                                } else if audio.running {
                                    format!(
                                        "{} · {:.1} ms",
                                        audio.driver_backend, audio.round_trip_ms
                                    )
                                } else {
                                    "Idle".to_string()
                                })),
                        ),
                )
                .child(slider_bar_visual(t, (audio.rms * 4.5).clamp(0.05, 1.0))),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_secondary)
                                .child("Pick Sensitivity Gate"),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child("45"),
                        ),
                )
                .child(slider_bar_visual(t, 0.45)),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_secondary)
                                .child("Latency Offset"),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child(SharedString::from(format!(
                                    "+{} ms",
                                    app.store.latency_offset_ms
                                ))),
                        ),
                )
                .child(slider_bar_visual(t, 0.42)),
        )
        .child(secondary_btn_visual(t, "◎  Auto-Calibrate Latency"));

    // Right Metronome Lock card
    let mut sound_pills = div().flex().flex_row().gap(px(4.0));
    for snd in ["Wood", "Click", "Bell"] {
        let active = app.metronome_sound == snd;
        sound_pills = sound_pills.child(
            div()
                .id(SharedString::from(format!("ex-snd-{snd}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.set_metronome_sound(snd, cx);
                }))
                .child(segment_item_visual(t, snd, active, false)),
        );
    }

    let mut subdiv_pills = div().flex().flex_row().gap(px(4.0));
    for sub in ["1/2", "1/4", "1/8", "1/16"] {
        let active = app.metronome_subdiv == sub;
        subdiv_pills = subdiv_pills.child(
            div()
                .id(SharedString::from(format!("ex-sub-{sub}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.set_metronome_subdiv(sub, cx);
                }))
                .child(segment_item_visual(t, sub, active, false)),
        );
    }

    let bpm = app.metronome_bpm;
    let bpm_frac = ((bpm.saturating_sub(30)) as f32 / 250.0).clamp(0.0, 1.0);
    let metronome_card = panel_card(t)
        .flex_1()
        .min_w(px(0.0))
        .flex()
        .flex_col()
        .justify_between()
        .gap(px(12.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_start()
                .justify_between()
                .gap(px(8.0))
                .child(
                    div()
                        .flex_1()
                        .min_w(px(120.0))
                        .flex()
                        .flex_col()
                        .gap(px(2.0))
                        .child(
                            div()
                                .text_size(px(14.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(if app.capabilities.is_native_audio {
                                    "Hardware Metronome Lock"
                                } else {
                                    "Metronome Lock"
                                }),
                        )
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child(if app.capabilities.is_native_audio {
                                    "Rendered sample-accurately inside the native Rust audio callback."
                                } else {
                                    "Press Spacebar to start/stop click."
                                }),
                        ),
                )
                .child(sound_pills),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(5.0))
                        .child(bpm_step_btn(t, "ex-bpm-m5", "-5", -5, cx))
                        .child(bpm_step_btn(t, "ex-bpm-m1", "-1", -1, cx)),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .items_center()
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(24.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(bpm.to_string())),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(10.0))
                                .text_color(t.text_muted)
                                .child("BPM"),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(5.0))
                        .child(bpm_step_btn(t, "ex-bpm-p1", "+1", 1, cx))
                        .child(bpm_step_btn(t, "ex-bpm-p5", "+5", 5, cx)),
                ),
        )
        .child(slider_bar_visual(t, bpm_frac))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Click Subdivision"),
                )
                .child(subdiv_pills),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_col()
                .gap(px(6.0))
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(t.text_secondary)
                        .child("Play / Rest Cycle"),
                )
                .child(
                    div()
                        .w_full()
                        .flex()
                        .flex_row()
                        .flex_wrap()
                        .gap(px(5.0))
                        .child(
                            div()
                                .id("ex-cycle-0")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.exercise_cycle_idx = 0;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Continuous",
                                    app.exercise_cycle_idx == 0,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("ex-cycle-1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.exercise_cycle_idx = 1;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "2 Play · 1 Rest",
                                    app.exercise_cycle_idx == 1,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("ex-cycle-2")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.exercise_cycle_idx = 2;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "2 Play · 2 Rest",
                                    app.exercise_cycle_idx == 2,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("ex-cycle-3")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.exercise_cycle_idx = 3;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "4 Play · 1 Rest",
                                    app.exercise_cycle_idx == 3,
                                    false,
                                )),
                        ),
                ),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .gap(px(8.0))
                .child(
                    div()
                        .id("ex-metro-toggle-btn")
                        .flex_1()
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.toggle_metronome(cx);
                        }))
                        .child(primary_btn_visual(
                            t,
                            if app.metronome_playing {
                                "■  Stop"
                            } else {
                                "▷  Start"
                            },
                        )),
                )
                .child(
                    div()
                        .id("ex-log-bpm-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.log_current_exercise(cx)))
                        .child(secondary_btn_visual(t, format!("Log {bpm}"))),
                ),
        );

    // Bottom live visualization card (context-aware per selected exercise!)
    let visual_card = match app.active_exercise {
        ExerciseId::CagedShapes | ExerciseId::ScaleHeatmap => {
            let tuning = tuning_by_id(&app.store.tuning_id, app.store.instrument);
            let scale = scale_by_id(&app.selected_scale_id);
            panel_card(t)
                .flex()
                .flex_col()
                .gap(px(10.0))
                .child(
                    div()
                        .text_size(px(14.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Live Fretboard Note Tracker"),
                )
                .child(render_fretboard(
                    t,
                    FretboardOptions {
                        tuning,
                        fret_count: app.store.fret_count,
                        key_root: app.selected_key_root,
                        scale,
                        caged_shape: CagedShape::G,
                        show_notes: true,
                        highlight_pentatonic: true,
                        highlight_triads: false,
                        show_blue_note: false,
                        live_midi_note: audio.pitch.as_ref().map(|p| p.midi_note),
                        shade_caged_box: true,
                        chord_tone_mask: None,
                    },
                ))
        }
        ExerciseId::BendIntonation => panel_card(t)
            .flex()
            .flex_col()
            .gap(px(10.0))
            .child(
                div()
                    .text_size(px(14.5))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(t.text_primary)
                    .child("Live Pitch Bend Intonation Gauge"),
            )
            .child(render_tuner_gauge(t, audio.pitch.as_ref())),
        _ => panel_card(t)
            .flex()
            .flex_col()
            .gap(px(8.0))
            .child(
                div()
                    .text_size(px(14.5))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(t.text_primary)
                    .child("Waveform vs. Metronome Grid (1 Bar)"),
            )
            .child(
                div()
                    .text_size(px(12.0))
                    .text_color(t.text_secondary)
                    .child("Watch your waveform peaks align on slots 1, &, and a — keep the gap after beat 1 clean and snappy."),
            )
            .child(render_waveform_metronome_grid(
                t,
                app.rhythm_pattern,
                audio.rms,
            )),
    };

    let main_col = div()
        .flex_1()
        .min_w(px(0.0))
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(header)
        .child(hero_card)
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .gap(px(14.0))
                .child(audio_card)
                .child(metronome_card),
        )
        .child(visual_card);

    div()
        .w_full()
        .max_w(px(1140.0))
        .mx_auto()
        .flex()
        .flex_row()
        .items_start()
        .gap(px(16.0))
        .child(left_list)
        .child(main_col)
}

fn bpm_step_btn(
    t: &ThemeTokens,
    id: &'static str,
    label: &'static str,
    delta: i32,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    div()
        .id(id)
        .cursor_pointer()
        .on_click(cx.listener(move |this, _, _, cx| this.nudge_bpm(delta, cx)))
        .child(secondary_btn_visual(t, label))
}
