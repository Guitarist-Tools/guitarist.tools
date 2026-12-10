//! Interactive Exercises workspace matching `exercises-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::exercises::{
    ExerciseId, ExercisePillar, RhythmPattern, exercise_spec, exercises_for_instrument,
};

use crate::app::GuitaristGpuiApp;
use crate::components::charts::render_waveform_metronome_grid;
use crate::components::controls::{
    accent_badge, neutral_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual,
    select_box_visual, slider_bar_visual,
};
use crate::pages::exercise_drills::{
    render_bend_intonation_drill, render_caged_drill_workspace, render_open_chords_drill,
};
use crate::pages::exercise_drills_extra::{
    render_call_response_drill, render_legato_drill, render_strumming_patterns_drill,
};
use crate::theme::{ThemeTokens, eyebrow_text, page_title, panel_card};

/// Renders the two-column Exercises workspace (nested pillar sidebar + interactive live audio drill).
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI two-column Exercises workspace with collapsible pillar rail"
)]
pub fn render_exercises_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let active_spec = exercise_spec(app.active_exercise);
    let catalog = exercises_for_instrument(app.store.instrument);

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
                        .id("ex-rail-collapse-btn")
                        .px(px(5.0))
                        .py(px(2.0))
                        .rounded(px(4.0))
                        .cursor_pointer()
                        .hover(|s| s.bg(t.surface_elevated))
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.exercises_rail_collapsed = true;
                            cx.notify();
                        }))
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
                            .w(px(14.0))
                            .text_size(px(12.0))
                            .text_color(if is_active {
                                t.accent_primary
                            } else {
                                t.text_muted
                            })
                            .child(spec.icon),
                    )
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
    let header_top = div()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(10.0))
        .when(app.exercises_rail_collapsed, |el| {
            el.child(
                div()
                    .id("ex-rail-expand-btn")
                    .cursor_pointer()
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.exercises_rail_collapsed = false;
                        cx.notify();
                    }))
                    .child(secondary_btn_visual(t, "◧  Exercises")),
            )
        })
        .child(eyebrow_text(t, active_spec.eyebrow));

    let header = div()
        .flex()
        .flex_col()
        .gap(px(4.0))
        .child(header_top)
        .child(page_title(t, active_spec.title))
        .child(
            div()
                .text_size(px(13.0))
                .text_color(t.text_secondary)
                .child(active_spec.subtitle),
        );

    let drill_body = match app.active_exercise {
        ExerciseId::OpenChords => render_open_chords_drill(t, app, cx, false),
        ExerciseId::BarreChords => render_open_chords_drill(t, app, cx, true),
        ExerciseId::StrummingPatterns => render_strumming_patterns_drill(t, app, cx),
        ExerciseId::CallAndResponse => render_call_response_drill(t, app, cx),
        ExerciseId::BendIntonation => render_bend_intonation_drill(t, app, cx),
        ExerciseId::LegatoPractice => render_legato_drill(t, app, cx),
        ExerciseId::CagedShapes => render_caged_drill_workspace(t, app, cx, false),
        ExerciseId::ScaleHeatmap => render_caged_drill_workspace(t, app, cx, true),
        _ => render_gallop_sync_widget(t, app, cx),
    };

    let main_col = div()
        .flex_1()
        .min_w(px(0.0))
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(header)
        .child(drill_body);

    div()
        .w_full()
        .max_w(px(1140.0))
        .mx_auto()
        .flex()
        .flex_row()
        .items_start()
        .gap(px(16.0))
        .when(!app.exercises_rail_collapsed, |el| el.child(left_list))
        .child(main_col)
}

/// Reusable Gallop & Rhythm Sync widget shared by Exercises and Active Session steps.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Gallop & Rhythm Sync drill widget"
)]
pub fn render_gallop_sync_widget(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let active_spec = exercise_spec(app.active_exercise);
    let audio = app.audio.snapshot();
    let is_gallop = app.active_exercise == ExerciseId::GallopRhythmSync
        || app.route == crate::shell::Route::Session;
    let goal_bpm = if is_gallop {
        app.rhythm_pattern.goal_bpm()
    } else {
        active_spec.goal_bpm
    };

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
                    this.select_rhythm_pattern(pat, cx);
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
                    accent_badge(
                        t,
                        if is_gallop {
                            "Live Audio Rhythm Sync"
                        } else {
                            active_spec.badge
                        },
                    )
                })
                .child(neutral_badge(t, format!("Goal {goal_bpm} BPM"))),
        )
        .child(
            div()
                .text_size(px(17.0))
                .font_weight(FontWeight::BOLD)
                .text_color(t.text_primary)
                .child(if is_gallop {
                    app.rhythm_pattern.headline()
                } else {
                    active_spec.title
                }),
        )
        .child(
            div()
                .text_size(px(12.5))
                .text_color(t.text_secondary)
                .child(if is_gallop {
                    app.rhythm_pattern.description()
                } else {
                    active_spec.subtitle
                }),
        )
        .when(is_gallop, |el| {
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

    // Bottom Waveform vs Metronome Grid
    let visual_card = panel_card(t)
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
                .child(app.rhythm_pattern.grid_hint()),
        )
        .child(render_waveform_metronome_grid(
            t,
            app.rhythm_pattern,
            audio.rms,
        ));

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(14.0))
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
        .child(visual_card)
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
