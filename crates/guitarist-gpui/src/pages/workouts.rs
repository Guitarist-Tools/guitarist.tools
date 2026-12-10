//! Routine Builder (`Builder` / Workouts) page matching `workouts-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::workouts::BUILDER_LIBRARY;

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    accent_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual, success_badge,
};
use crate::theme::{ThemeTokens, eyebrow_text, page_title, panel_card};

/// Renders the Routine Builder screen with saved routine pills, ordered step editor, and Exercise Library.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Routine Builder page tree"
)]
pub fn render_workouts_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let header = div()
        .w_full()
        .flex()
        .flex_row()
        .items_end()
        .justify_between()
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(eyebrow_text(
                    t,
                    "Routine Builder · Configurable Drag & Drop Widgets",
                ))
                .child(page_title(t, "Builder"))
                .child(
                    div()
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .child("Drag widgets here or click + Add to build your session."),
                ),
        )
        .child(
            div()
                .id("builder-new-routine-btn")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.create_new_routine(cx)))
                .child(primary_btn_visual(t, "+  New Routine")),
        );

    // Saved routines selector row
    let selected_id = app
        .builder_routine()
        .map_or_else(String::new, |r| r.id.clone());
    let mut routine_pills = div().flex().flex_row().flex_wrap().gap(px(10.0));
    for r in app
        .store
        .routines
        .iter()
        .filter(|r| r.instrument == app.store.instrument)
    {
        let active = r.id == selected_id;
        let is_today = r.id == app.store.active_routine_id;
        let rid = r.id.clone();
        routine_pills = routine_pills.child(
            div()
                .id(SharedString::from(format!("routine-pill-{}", r.id)))
                .px(px(12.0))
                .py(px(8.0))
                .rounded(px(8.0))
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
                    this.builder_selected_routine_id.clone_from(&rid);
                    cx.notify();
                }))
                .flex()
                .flex_col()
                .gap(px(2.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(6.0))
                        .when(is_today, |el| {
                            el.child(div().size(px(7.0)).rounded(px(3.5)).bg(t.status_success))
                        })
                        .child(
                            div()
                                .text_size(px(12.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(r.name.clone())),
                        ),
                )
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(10.5))
                        .text_color(t.text_muted)
                        .child(SharedString::from(if is_today {
                            format!(
                                "{} min · {} plays · Today",
                                r.total_minutes(),
                                r.times_played
                            )
                        } else {
                            format!("{} min · {} plays", r.total_minutes(), r.times_played)
                        })),
                ),
        );
    }

    // Left column: Active routine canvas
    let left_canvas = app.builder_routine().map_or_else(
        || panel_card(t).flex_1().child("Create a routine to begin"),
        |r| {
            let is_today = r.id == app.store.active_routine_id;
            let rid_for_today = r.id.clone();
            let is_empty = r.steps.is_empty();
            let mut step_cards = div().w_full().flex().flex_col().gap(px(10.0));
            for (idx, step) in r.steps.iter().enumerate() {
                let step_idx = idx;
                step_cards = step_cards.child(
                    div()
                        .w_full()
                        .p(px(12.0))
                        .rounded(px(8.0))
                        .bg(t.surface_elevated)
                        .border_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap(px(6.0))
                                .child(
                                    div()
                                        .flex()
                                        .flex_row()
                                        .items_center()
                                        .gap(px(8.0))
                                        .child(
                                            div()
                                                .text_size(px(13.5))
                                                .font_weight(FontWeight::SEMIBOLD)
                                                .text_color(t.text_primary)
                                                .child(SharedString::from(step.title.clone())),
                                        )
                                        .child(accent_badge(t, step.kind.badge_label())),
                                )
                                .child(
                                    div()
                                        .font_family("JetBrains Mono")
                                        .text_size(px(11.0))
                                        .text_color(t.text_muted)
                                        .child(SharedString::from(step.subtitle.clone())),
                                )
                                .child(
                                    div()
                                        .flex()
                                        .flex_row()
                                        .items_center()
                                        .gap(px(10.0))
                                        .child(metric_box(t, "Min", step.duration_min.to_string()))
                                        .child(metric_box(t, "BPM", step.bpm.to_string())),
                                ),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(6.0))
                                .child(
                                    div()
                                        .id(SharedString::from(format!("step-up-{idx}")))
                                        .px(px(6.0))
                                        .text_color(t.text_secondary)
                                        .cursor_pointer()
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.move_routine_step(step_idx, -1, cx);
                                        }))
                                        .child("↑"),
                                )
                                .child(
                                    div()
                                        .id(SharedString::from(format!("step-dn-{idx}")))
                                        .px(px(6.0))
                                        .text_color(t.text_secondary)
                                        .cursor_pointer()
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.move_routine_step(step_idx, 1, cx);
                                        }))
                                        .child("↓"),
                                )
                                .child(
                                    div()
                                        .id(SharedString::from(format!("step-cfg-{idx}")))
                                        .cursor_pointer()
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.start_session_at(step_idx, cx);
                                        }))
                                        .child(secondary_btn_visual(t, "Configure")),
                                )
                                .child(
                                    div()
                                        .id(SharedString::from(format!("step-rm-{idx}")))
                                        .px(px(6.0))
                                        .text_color(t.text_muted)
                                        .cursor_pointer()
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.remove_routine_step(step_idx, cx);
                                        }))
                                        .child("×"),
                                ),
                        ),
                );
            }

            panel_card(t)
                .flex_1()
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
                        .gap(px(10.0))
                        .child(
                            div()
                                .flex_1()
                                .px(px(10.0))
                                .py(px(7.0))
                                .rounded(px(6.0))
                                .bg(t.surface_sunken)
                                .border_1()
                                .border_color(t.border_subtle)
                                .text_size(px(14.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(r.name.clone())),
                        )
                        .when(!is_today, |el| {
                            el.child(
                                div()
                                    .id("builder-use-today-btn")
                                    .cursor_pointer()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.store.active_routine_id.clone_from(&rid_for_today);
                                        cx.notify();
                                    }))
                                    .child(secondary_btn_visual(t, "Use Today")),
                            )
                        })
                        .child(
                            div()
                                .id("builder-run-btn")
                                .when(!is_empty, |el| {
                                    el.cursor_pointer().on_click(cx.listener(|this, _, _, cx| {
                                        this.store
                                            .active_routine_id
                                            .clone_from(&this.builder_selected_routine_id);
                                        this.start_session_at(0, cx);
                                    }))
                                })
                                .child(if is_empty {
                                    secondary_btn_visual(t, "▷  Run")
                                } else {
                                    primary_btn_visual(
                                        t,
                                        format!("▷  Run ({}m)", r.total_minutes()),
                                    )
                                }),
                        )
                        .child(
                            div()
                                .id("builder-delete-routine-btn")
                                .px(px(8.0))
                                .py(px(6.0))
                                .rounded(px(6.0))
                                .cursor_pointer()
                                .text_size(px(13.0))
                                .text_color(t.text_muted)
                                .hover(|s| s.text_color(t.status_danger))
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.delete_builder_routine(cx);
                                }))
                                .child("🗑"),
                        ),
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
                                .child(SharedString::from(format!(
                                    "{} exercises · {} min · Played {} times",
                                    r.steps.len(),
                                    r.total_minutes(),
                                    r.times_played
                                ))),
                        )
                        .when(is_today, |el| el.child(success_badge(t, "Active Today"))),
                )
                .child(if is_empty {
                    div()
                        .w_full()
                        .h(px(230.0))
                        .rounded(px(8.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_strong)
                        .flex()
                        .flex_col()
                        .items_center()
                        .justify_center()
                        .gap(px(10.0))
                        .child(
                            div()
                                .text_size(px(18.0))
                                .text_color(t.text_muted)
                                .child("✥"),
                        )
                        .child(
                            div()
                                .text_size(px(13.0))
                                .text_color(t.text_secondary)
                                .child("Drag exercises or songs from the Exercise Library on the right, or click + Add."),
                        )
                } else {
                    step_cards
                })
                .child(
                    div()
                        .pt(px(4.0))
                        .text_size(px(11.5))
                        .text_color(t.text_muted)
                        .child("Changes auto-save locally"),
                )
        },
    );

    // Right column: Exercise Library
    let mut lib_cards = div().w_full().flex().flex_col().gap(px(8.0));
    for tmpl in BUILDER_LIBRARY {
        let tmpl_id = tmpl.id;
        lib_cards = lib_cards.child(
            div()
                .w_full()
                .p(px(10.0))
                .rounded(px(7.0))
                .bg(t.surface_elevated)
                .border_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .gap(px(8.0))
                .child(
                    div()
                        .flex_1()
                        .min_w(px(0.0))
                        .flex()
                        .flex_col()
                        .gap(px(2.0))
                        .child(
                            div()
                                .text_size(px(13.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(tmpl.title),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(10.5))
                                .text_color(t.text_muted)
                                .child(tmpl.description),
                        ),
                )
                .child(
                    div()
                        .id(SharedString::from(format!("lib-add-{tmpl_id}")))
                        .flex_shrink_0()
                        .cursor_pointer()
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.add_template_to_active_routine(tmpl_id, cx);
                        }))
                        .child(secondary_btn_visual(t, "+ Add")),
                ),
        );
    }

    let songs_count = if app.capabilities.is_track_extraction_available {
        app.songs.len()
    } else {
        0
    };
    let right_library = panel_card(t)
        .w(px(340.0))
        .flex_shrink_0()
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
                        .text_size(px(14.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Exercise Library"),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(4.0))
                        .child(
                            div()
                                .id("builder-tab-exercises")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.builder_palette_tab = 0;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Exercises",
                                    app.builder_palette_tab == 0,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("builder-tab-songs")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.builder_palette_tab = 1;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    format!("Songs ({songs_count})"),
                                    app.builder_palette_tab == 1,
                                    false,
                                )),
                        ),
                ),
        )
        .child(
            div()
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child("Drag any item into the routine canvas, or click + Add."),
        )
        .child(if app.builder_palette_tab == 1 {
            div()
                .w_full()
                .py(px(36.0))
                .px(px(12.0))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap(px(10.0))
                .child(
                    div()
                        .text_size(px(12.5))
                        .text_color(t.text_muted)
                        .child("No songs extracted yet in Songs."),
                )
                .child(
                    div()
                        .id("builder-open-songs-link")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.set_route(crate::shell::Route::Songs, cx);
                        }))
                        .text_size(px(12.5))
                        .text_color(t.accent_primary)
                        .child("Open Songs to add & extract tracks →"),
                )
        } else {
            lib_cards
        });

    div()
        .w_full()
        .max_w(px(1120.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(header)
        .child(routine_pills)
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_start()
                .gap(px(16.0))
                .child(left_canvas)
                .child(right_library),
        )
}

fn metric_box(t: &ThemeTokens, label: &'static str, value: String) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(6.0))
        .child(
            div()
                .text_size(px(11.5))
                .text_color(t.text_muted)
                .child(label),
        )
        .child(
            div()
                .px(px(10.0))
                .py(px(3.0))
                .rounded(px(5.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(t.border_subtle)
                .font_family("JetBrains Mono")
                .text_size(px(11.5))
                .text_color(t.text_primary)
                .child(SharedString::from(value)),
        )
}
