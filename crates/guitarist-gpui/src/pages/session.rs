//! Guided Practice `Session` runner page matching `session-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::music::tuning_by_id;
use guitarist_core::scales::{CagedShape, scale_by_id};
use guitarist_core::workouts::RoutineWidgetKind;

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    accent_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual, select_box_visual,
    slider_bar_visual,
};
use crate::components::fretboard::{FretboardOptions, render_fretboard};
use crate::shell::Route;
use crate::theme::{ThemeTokens, panel_card};

/// Renders the focused Session runner with step breadcrumb pills, countdown timer bar,
/// embedded Metronome Lock deck, and live interactive CAGED Shape / Drill fretboard.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Session Runner page tree"
)]
pub fn render_session_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let Some(routine) = app.store.active_routine() else {
        return div().child("No active routine");
    };
    let step_idx = app
        .session_step_index
        .min(routine.steps.len().saturating_sub(1));
    let Some(step) = routine.steps.get(step_idx) else {
        return div().child("Routine has no steps");
    };
    let audio = app.audio.snapshot();
    let tuning = tuning_by_id(&app.store.tuning_id, app.store.instrument);
    let scale = scale_by_id(&app.selected_scale_id);

    // Top bar: `← Exit`, routine eyebrow + step title, category badge, Wake Lock
    let top_header = div()
        .w_full()
        .flex()
        .flex_row()
        .items_center()
        .justify_between()
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(14.0))
                .child(
                    div()
                        .id("session-exit-btn")
                        .text_size(px(12.5))
                        .text_color(t.text_secondary)
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.set_route(Route::Today, cx)))
                        .child("←  Exit"),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(2.0))
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(10.5))
                                .text_color(t.accent_primary)
                                .child(SharedString::from(routine.name.to_uppercase())),
                        )
                        .child(
                            div()
                                .text_size(px(18.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(step.title.clone())),
                        ),
                ),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(accent_badge(t, step.kind.badge_label()))
                .child(secondary_btn_visual(t, "☾ Wake Lock")),
        );

    // Exercise pill stepper row
    let mut pills = div().flex().flex_row().flex_wrap().gap(px(8.0));
    for (idx, s) in routine.steps.iter().enumerate() {
        let active = idx == step_idx;
        pills = pills.child(
            div()
                .id(SharedString::from(format!("session-step-pill-{idx}")))
                .px(px(12.0))
                .py(px(6.0))
                .rounded(px(14.0))
                .bg(if active {
                    t.accent_soft
                } else {
                    t.surface_panel
                })
                .border_1()
                .border_color(if active {
                    t.accent_primary
                } else {
                    t.border_subtle
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.session_step_index = idx;
                    this.sync_session_step_defaults();
                    cx.notify();
                }))
                .text_size(px(12.0))
                .text_color(if active {
                    t.text_primary
                } else {
                    t.text_secondary
                })
                .child(SharedString::from(format!("{}. {}", idx + 1, s.title))),
        );
    }

    // Timer bar
    let mins = app.session_remaining_secs / 60;
    let secs = app.session_remaining_secs % 60;
    let timer_card = panel_card(t)
        .py(px(12.0))
        .flex()
        .flex_row()
        .items_center()
        .justify_between()
        .child(
            div()
                .flex()
                .flex_row()
                .items_baseline()
                .gap(px(10.0))
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(22.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(t.text_primary)
                        .child(SharedString::from(format!("{mins:02}:{secs:02}"))),
                )
                .child(div().text_size(px(12.0)).text_color(t.text_muted).child(
                    SharedString::from(format!("Target {} min", step.duration_min)),
                )),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(secondary_btn_visual(t, "⏸ Pause"))
                .child(
                    div()
                        .id("session-add-min")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.session_remaining_secs += 60;
                            cx.notify();
                        }))
                        .child(secondary_btn_visual(t, "+1m")),
                )
                .child(
                    div()
                        .id("session-done-next")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.advance_session_step(cx)))
                        .child(primary_btn_visual(
                            t,
                            if step_idx + 1 >= routine.steps.len() {
                                "✓  Finish Session"
                            } else {
                                "✓  Done & Next"
                            },
                        )),
                ),
        );

    // Embedded Metronome deck
    let bpm = app.metronome_bpm;
    let nps = f64::from(bpm) / 60.0;
    let metro_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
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
                        .gap(px(8.0))
                        .children((0..4usize).map(|b| {
                            let lit = app.metronome_playing && app.metronome_beat % 4 == b;
                            div().size(px(10.0)).rounded(px(5.0)).bg(if lit {
                                if b == 0 {
                                    t.status_warning
                                } else {
                                    t.accent_primary
                                }
                            } else {
                                t.border_strong
                            })
                        })),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(11.5))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!("{nps:.1} notes/sec"))),
                        )
                        .child(accent_badge(t, format!("Target {}", step.target_bpm))),
                ),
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
                        .gap(px(6.0))
                        .child(
                            div()
                                .id("sess-bpm-m5")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-5, cx)))
                                .child(secondary_btn_visual(t, "-5")),
                        )
                        .child(
                            div()
                                .id("sess-bpm-m1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-1, cx)))
                                .child(secondary_btn_visual(t, "-1")),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .items_center()
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(30.0))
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
                        .gap(px(6.0))
                        .child(
                            div()
                                .id("sess-bpm-p1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(1, cx)))
                                .child(secondary_btn_visual(t, "+1")),
                        )
                        .child(
                            div()
                                .id("sess-bpm-p5")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(5, cx)))
                                .child(secondary_btn_visual(t, "+5")),
                        ),
                ),
        )
        .child(slider_bar_visual(
            t,
            ((bpm.saturating_sub(30)) as f32 / 250.0).clamp(0.0, 1.0),
        ))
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
                        .gap(px(8.0))
                        .child(
                            div()
                                .id("sess-start-click")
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
                                .id("sess-tap-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.tap_tempo(cx)))
                                .child(secondary_btn_visual(t, "Tap")),
                        )
                        .child(
                            div()
                                .id("sess-log-bpm")
                                .cursor_pointer()
                                .on_click(
                                    cx.listener(|this, _, _, cx| this.log_current_exercise(cx)),
                                )
                                .child(secondary_btn_visual(t, format!("Log {bpm}"))),
                        ),
                ),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(8.0))
                .child(div().flex().flex_row().gap(px(4.0)).children(
                    ["1/4", "1/8", "1/8T", "1/16"].into_iter().map(|sub| {
                        div()
                            .id(SharedString::from(format!("sess-sub-{sub}")))
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.set_metronome_subdiv(sub, cx);
                            }))
                            .child(segment_item_visual(
                                t,
                                sub,
                                app.metronome_subdiv == sub,
                                false,
                            ))
                    }),
                ))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(6.0))
                        .child(select_box_visual(t, "4/4"))
                        .children(["Wood", "Click", "Bell"].into_iter().map(|snd| {
                            div()
                                .id(SharedString::from(format!("sess-snd-{snd}")))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.set_metronome_sound(snd, cx);
                                }))
                                .child(segment_item_visual(
                                    t,
                                    snd,
                                    app.metronome_sound == snd,
                                    false,
                                ))
                        })),
                ),
        );

    // Embedded Active Drill Fretboard card
    let mut shape_pills = div().flex().flex_row().gap(px(4.0));
    for sh in [
        CagedShape::C,
        CagedShape::A,
        CagedShape::G,
        CagedShape::E,
        CagedShape::D,
    ] {
        let active = sh == app.session_caged_shape;
        shape_pills = shape_pills.child(
            div()
                .id(SharedString::from(format!("sess-shape-{sh:?}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.session_caged_shape = sh;
                    cx.notify();
                }))
                .child(segment_item_visual(t, sh.label(), active, true)),
        );
    }

    let drill_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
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
                        .flex_col()
                        .gap(px(2.0))
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child("CAGED Shape Drill · 0/5 done · Play highlighted box"),
                        )
                        .child(
                            div()
                                .text_size(px(15.5))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(format!(
                                    "E Natural Minor — {}",
                                    app.session_caged_shape.full_label()
                                ))),
                        ),
                )
                .child(shape_pills),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(
                            div()
                                .id("sess-audio-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.toggle_live_audio(cx)))
                                .child(primary_btn_visual(
                                    t,
                                    if audio.running {
                                        "🎙 Listening..."
                                    } else {
                                        "🎙 Connect Audio"
                                    },
                                )),
                        )
                        .child(accent_badge(t, "0/17 notes hit")),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(8.0))
                        .child(secondary_btn_visual(t, "Auto-Next Shape"))
                        .child(secondary_btn_visual(t, "↺ Clear")),
                ),
        )
        .child(render_fretboard(
            t,
            FretboardOptions {
                tuning,
                fret_count: app.store.fret_count,
                key_root: 4, // E
                scale,
                caged_shape: app.session_caged_shape,
                show_notes: true,
                highlight_pentatonic: true,
                highlight_triads: false,
                show_blue_note: false,
                live_midi_note: audio.pitch.as_ref().map(|p| p.midi_note),
                shade_caged_box: true,
                chord_tone_mask: None,
                fret_window: None,
            },
        ));

    let mut page = div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(top_header)
        .child(pills)
        .child(timer_card);

    match step.kind {
        RoutineWidgetKind::Gallop => {
            page = page.child(crate::pages::exercises::render_gallop_sync_widget(
                t, app, cx,
            ));
        }
        RoutineWidgetKind::Bend => {
            page = page.child(crate::pages::exercise_drills::render_bend_intonation_drill(
                t, app, cx,
            ));
        }
        RoutineWidgetKind::Chords => {
            page = page.child(crate::pages::exercise_drills::render_open_chords_drill(
                t, app, cx, false,
            ));
        }
        RoutineWidgetKind::Song => {
            page = page.child(
                crate::pages::exercise_drills_extra::render_session_song_step(
                    t,
                    metro_card,
                    step.target_bpm,
                ),
            );
        }
        RoutineWidgetKind::CagedShapes
        | RoutineWidgetKind::CagedHeatmap
        | RoutineWidgetKind::Legato
        | RoutineWidgetKind::BassGroove => {
            page = page.child(metro_card).child(drill_card);
        }
    }

    page
}
