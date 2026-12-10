//! Studio Tools multi-panel deck (CAGED Fretboard, Editable-Pulse Metronome, Chromatic Tuner)
//! matching `tools-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::music::{CHROMATIC_SHARPS, tuning_by_id};
use guitarist_core::scales::{CagedShape, scale_by_id};

use crate::app::GuitaristGpuiApp;
use crate::components::charts::render_tuner_gauge;
use crate::components::controls::{
    primary_btn_visual, secondary_btn_visual, segment_item_visual, select_box_visual,
    slider_bar_visual,
};
use crate::components::fretboard::{FretboardOptions, render_fretboard};
use crate::theme::{ThemeTokens, page_title, panel_card};

/// Renders the remembered-layout Studio Tools screen with toggleable CAGED Fretboard,
/// Metronome (with editable pulse accents & time signatures), and Chromatic Tuner panels.
pub fn render_tools_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let header = div()
        .w_full()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .justify_between()
        .gap(px(10.0))
        .child(page_title(t, "Studio Tools"))
        .child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .gap(px(6.0))
                .child(
                    div()
                        .id("tools-panel-fretboard")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.store.tools_show_fretboard = !this.store.tools_show_fretboard;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "CAGED Fretboard",
                            app.store.tools_show_fretboard,
                            true,
                        )),
                )
                .child(
                    div()
                        .id("tools-panel-metronome")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.store.tools_show_metronome = !this.store.tools_show_metronome;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "Metronome",
                            app.store.tools_show_metronome,
                            true,
                        )),
                )
                .child(
                    div()
                        .id("tools-panel-tuner")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.store.tools_show_tuner = !this.store.tools_show_tuner;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "Tuner",
                            app.store.tools_show_tuner,
                            true,
                        )),
                ),
        );

    let mut panels = div().w_full().flex().flex_col().gap(px(16.0));

    if app.store.tools_show_fretboard {
        panels = panels.child(render_fretboard_panel(t, app, cx));
    }
    if app.store.tools_show_metronome {
        panels = panels.child(render_metronome_panel(t, app, cx));
    }
    if app.store.tools_show_tuner {
        panels = panels.child(render_tuner_panel(t, app, cx));
    }

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(header)
        .child(panels)
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI CAGED Fretboard panel"
)]
fn render_fretboard_panel(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let tuning = tuning_by_id(&app.store.tuning_id, app.store.instrument);
    let scale = scale_by_id(&app.selected_scale_id);
    let key_name = CHROMATIC_SHARPS[usize::from(app.selected_key_root % 12)];
    let audio = app.audio.snapshot();

    let mut caged_bar = div().flex().flex_row().gap(px(5.0));
    for shape in CagedShape::ALL_VARIANTS {
        let active = shape == app.selected_caged_shape;
        caged_bar = caged_bar.child(
            div()
                .id(SharedString::from(format!("tools-caged-{shape:?}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.selected_caged_shape = shape;
                    cx.notify();
                }))
                .child(segment_item_visual(t, shape.label(), active, true)),
        );
    }

    panel_card(t)
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_start()
                .justify_between()
                .gap(px(10.0))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(2.0))
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_baseline()
                                .gap(px(6.0))
                                .child(
                                    div()
                                        .text_size(px(18.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.text_primary)
                                        .child(SharedString::from(format!(
                                            "{key_name} {}",
                                            scale.name
                                        ))),
                                )
                                .child(
                                    div()
                                        .text_size(px(18.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.accent_primary)
                                        .child(SharedString::from(format!(
                                            "· {}",
                                            app.selected_caged_shape.full_label()
                                        ))),
                                ),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(11.5))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!(
                                    "{} ({}) · {} Frets",
                                    tuning.label, tuning.short_strings, app.store.fret_count
                                ))),
                        ),
                )
                .child(caged_bar),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Key"),
                )
                .child(
                    div()
                        .id("tools-cycle-key")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.selected_key_root = (this.selected_key_root + 1) % 12;
                            cx.notify();
                        }))
                        .child(select_box_visual(t, key_name)),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Scale"),
                )
                .child(
                    div()
                        .id("tools-cycle-scale")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.cycle_scale(cx)))
                        .child(select_box_visual(t, scale.name)),
                )
                .child(
                    div()
                        .id("tools-opt-notes")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.fretboard_show_notes = !this.fretboard_show_notes;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            if app.fretboard_show_notes {
                                "Notes"
                            } else {
                                "Intervals"
                            },
                            !app.fretboard_show_notes,
                            false,
                        )),
                )
                .child(
                    div()
                        .id("tools-opt-pent")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.fretboard_highlight_pentatonic =
                                !this.fretboard_highlight_pentatonic;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "Pentatonic",
                            app.fretboard_highlight_pentatonic,
                            false,
                        )),
                )
                .child(
                    div()
                        .id("tools-opt-triads")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.fretboard_highlight_triads = !this.fretboard_highlight_triads;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "Triads (1-3-5)",
                            app.fretboard_highlight_triads,
                            false,
                        )),
                )
                .child(
                    div()
                        .id("tools-opt-blue")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.fretboard_show_blue_note = !this.fretboard_show_blue_note;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "b5 Blue Note",
                            app.fretboard_show_blue_note,
                            false,
                        )),
                ),
        )
        .child(render_fretboard(
            t,
            FretboardOptions {
                tuning,
                fret_count: app.store.fret_count,
                key_root: app.selected_key_root,
                scale,
                caged_shape: app.selected_caged_shape,
                show_notes: app.fretboard_show_notes,
                highlight_pentatonic: app.fretboard_highlight_pentatonic,
                highlight_triads: app.fretboard_highlight_triads,
                show_blue_note: app.fretboard_show_blue_note,
                live_midi_note: audio.pitch.as_ref().map(|p| p.midi_note),
                shade_caged_box: false,
                chord_tone_mask: None,
                fret_window: None,
            },
        ))
}

fn render_metronome_panel(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let mut pulses = div().flex().flex_row().gap(px(8.0));
    for (idx, &level) in app.metronome_pulses.iter().enumerate() {
        let color = match level {
            3 => t.status_warning,
            2 => t.accent_primary,
            1 => t.status_info,
            _ => t.border_subtle,
        };
        let label = match level {
            3 => "Accent",
            2 => "Beat",
            1 => "Soft",
            _ => "Mute",
        };
        let is_current_beat = app.metronome_playing && app.metronome_beat == idx;
        pulses = pulses.child(
            div()
                .id(SharedString::from(format!("metro-pulse-{idx}")))
                .flex_1()
                .h(px(44.0))
                .rounded(px(6.0))
                .bg(if is_current_beat {
                    t.accent_soft
                } else {
                    t.surface_elevated
                })
                .border_1()
                .border_color(if is_current_beat {
                    t.status_warning
                } else {
                    color
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.cycle_metronome_pulse(idx, cx);
                }))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap(px(2.0))
                .child(div().size(px(8.0)).rounded(px(4.0)).bg(color))
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(10.0))
                        .text_color(t.text_secondary)
                        .child(SharedString::from(format!("{} · {label}", idx + 1))),
                ),
        );
    }

    let bpm = app.metronome_bpm;
    panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(15.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(t.text_primary)
                        .child("Studio Metronome — Editable Pulse Pattern"),
                )
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(18.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(t.text_primary)
                        .child(SharedString::from(format!("{bpm} BPM · 4/4"))),
                ),
        )
        .child(pulses)
        .child(slider_bar_visual(
            t,
            ((bpm.saturating_sub(30)) as f32 / 250.0).clamp(0.0, 1.0),
        ))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("tools-metro-play")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.toggle_metronome(cx);
                        }))
                        .child(primary_btn_visual(
                            t,
                            if app.metronome_playing {
                                "■  Stop Click"
                            } else {
                                "▷  Start Click"
                            },
                        )),
                )
                .child(
                    div()
                        .id("tools-metro-tap")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.tap_tempo(cx)))
                        .child(secondary_btn_visual(t, "Tap")),
                )
                .child(
                    div()
                        .id("tools-bpm-m5")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-5, cx)))
                        .child(secondary_btn_visual(t, "-5 BPM")),
                )
                .child(
                    div()
                        .id("tools-bpm-p5")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(5, cx)))
                        .child(secondary_btn_visual(t, "+5 BPM")),
                ),
        )
}

fn render_tuner_panel(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let audio = app.audio.snapshot();
    let tuning = tuning_by_id(&app.store.tuning_id, app.store.instrument);

    panel_card(t)
        .flex()
        .flex_col()
        .gap(px(10.0))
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
                                .text_size(px(15.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child("Chromatic Tuner"),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!(
                                    "{} ({}) · {} · A4 = 440 Hz",
                                    tuning.label, tuning.short_strings, audio.driver_backend
                                ))),
                        ),
                )
                .child(
                    div()
                        .id("tuner-toggle-audio")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_live_audio(cx)))
                        .child(primary_btn_visual(
                            t,
                            if audio.running {
                                "■  Disconnect"
                            } else {
                                "🎙  Connect Interface"
                            },
                        )),
                ),
        )
        .child(render_tuner_gauge(t, audio.pitch.as_ref()))
}
