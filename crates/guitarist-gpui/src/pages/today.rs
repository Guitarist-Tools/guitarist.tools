//! Daily Practice (`Today`) page matching `today-dark.png` & `today-light.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::statistics::summarize_stats;

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    accent_badge, info_badge, kpi_cell, neutral_badge, primary_btn_visual, secondary_btn_visual,
    success_badge,
};
use crate::shell::Route;
use crate::theme::{ThemeTokens, divider_h, divider_v, eyebrow_text, page_title, panel_card};

/// Renders the Daily Practice (`Today`) screen with Streak/Last 7 Days KPIs, active routine
/// step list, and Routine History selector.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Daily Practice page tree"
)]
pub fn render_today_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let summary = summarize_stats(&app.store.activity_logs, app.store.instrument);
    let routine = app.store.active_routine();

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
                .child(eyebrow_text(t, "Daily Focus & Active Routine"))
                .child(page_title(t, "Daily Practice")),
        )
        .child(
            div()
                .id("today-new-routine-btn")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.set_route(Route::Builder, cx)))
                .child(secondary_btn_visual(t, "+  New Routine")),
        );

    let kpi_strip = div()
        .w_full()
        .bg(t.surface_panel)
        .border_1()
        .border_color(t.border_subtle)
        .rounded(px(8.0))
        .flex()
        .flex_row()
        .items_center()
        .child(div().flex_1().child(kpi_cell(
            t,
            "Practice Streak",
            format!(
                "{} {}",
                summary.streak_days,
                if summary.streak_days == 1 {
                    "day"
                } else {
                    "days"
                }
            ),
            None,
        )))
        .child(divider_v(t, px(64.0)))
        .child(div().flex_1().child(kpi_cell(
            t,
            "Last 7 Days",
            format!("{}m", summary.last_7_days_minutes),
            None,
        )));

    let routine_card = routine.map_or_else(
        || panel_card(t).child("No active routine"),
        |r| {
            let mut steps_list = div().w_full().flex().flex_col();
            for (idx, step) in r.steps.iter().enumerate() {
                let jump_id = SharedString::from(format!("today-jump-{}", step.id));
                let step_idx = idx;
                steps_list = steps_list.child(divider_h(t)).child(
                    div()
                        .w_full()
                        .py(px(12.0))
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .gap(px(10.0))
                        .child(
                            div()
                                .flex_1()
                                .min_w(px(0.0))
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(12.0))
                                .child(
                                    div()
                                        .size(px(26.0))
                                        .flex_shrink_0()
                                        .rounded(px(5.0))
                                        .bg(t.surface_elevated)
                                        .border_1()
                                        .border_color(t.border_subtle)
                                        .flex()
                                        .items_center()
                                        .justify_center()
                                        .font_family("JetBrains Mono")
                                        .text_size(px(11.5))
                                        .text_color(t.text_secondary)
                                        .child(SharedString::from((idx + 1).to_string())),
                                )
                                .child(
                                    div()
                                        .flex_1()
                                        .min_w(px(0.0))
                                        .flex()
                                        .flex_col()
                                        .gap(px(2.0))
                                        .child(
                                            div()
                                                .text_size(px(13.5))
                                                .font_weight(FontWeight::SEMIBOLD)
                                                .text_color(t.text_primary)
                                                .child(SharedString::from(step.title.clone())),
                                        )
                                        .child(
                                            div()
                                                .font_family("JetBrains Mono")
                                                .text_size(px(11.5))
                                                .text_color(t.text_muted)
                                                .child(SharedString::from(step.subtitle.clone())),
                                        ),
                                ),
                        )
                        .child(
                            div()
                                .flex_shrink_0()
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(10.0))
                                .child(accent_badge(t, step.kind.badge_label()))
                                .child(
                                    div()
                                        .id(jump_id)
                                        .text_size(px(12.5))
                                        .text_color(t.text_secondary)
                                        .cursor_pointer()
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.start_session_at(step_idx, cx);
                                        }))
                                        .child("Jump"),
                                ),
                        ),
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
                        .items_center()
                        .justify_between()
                        .gap(px(12.0))
                        .child(
                            div()
                                .flex_1()
                                .min_w(px(220.0))
                                .flex()
                                .flex_col()
                                .gap(px(8.0))
                                .child(
                                    div()
                                        .flex()
                                        .flex_row()
                                        .flex_wrap()
                                        .items_center()
                                        .gap(px(8.0))
                                        .child(accent_badge(t, "Today Focus"))
                                        .child(neutral_badge(
                                            t,
                                            format!("{} min", r.total_minutes()),
                                        ))
                                        .child(neutral_badge(
                                            t,
                                            format!("{} exercises", r.steps.len()),
                                        ))
                                        .child(info_badge(
                                            t,
                                            format!("Played {} times", r.times_played),
                                        )),
                                )
                                .child(
                                    div()
                                        .text_size(px(17.5))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.text_primary)
                                        .child(SharedString::from(r.name.clone())),
                                ),
                        )
                        .child(
                            div()
                                .flex_shrink_0()
                                .flex()
                                .flex_row()
                                .flex_wrap()
                                .items_center()
                                .gap(px(8.0))
                                .child(
                                    div()
                                        .id("today-start-session-btn")
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.start_session_at(0, cx);
                                        }))
                                        .child(primary_btn_visual(t, "▷  Start Session")),
                                )
                                .child(
                                    div()
                                        .id("today-edit-builder-btn")
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.set_route(Route::Builder, cx);
                                        }))
                                        .child(secondary_btn_visual(t, "Edit in Builder")),
                                ),
                        ),
                )
                .child(steps_list)
        },
    );

    // Routine History card
    let mut history_rows = div().w_full().flex().flex_col().gap(px(8.0));
    for r in app
        .store
        .routines
        .iter()
        .filter(|r| r.instrument == app.store.instrument)
    {
        let is_active = r.id == app.store.active_routine_id;
        let run_id = SharedString::from(format!("hist-run-{}", r.id));
        history_rows = history_rows.child(
            div()
                .w_full()
                .p(px(12.0))
                .rounded(px(6.0))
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
                        .gap(px(4.0))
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
                                        .child(SharedString::from(r.name.clone())),
                                )
                                .when(is_active, |el| el.child(success_badge(t, "Active Today"))),
                        )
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
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .id(SharedString::from(format!("hist-edit-{}", r.id)))
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.set_route(Route::Builder, cx);
                                }))
                                .child(secondary_btn_visual(t, "Edit")),
                        )
                        .child(
                            div()
                                .id(run_id)
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.start_session_at(0, cx);
                                }))
                                .child(primary_btn_visual(t, "▷ Run")),
                        ),
                ),
        );
    }

    let history_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_start()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(3.0))
                        .child(
                            div()
                                .text_size(px(14.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child("Routine History"),
                        )
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_secondary)
                                .child("Select any saved routine for Today, fine-tune its widgets in Builder, or inspect play history."),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(12.0))
                        .child(
                            div()
                                .id("hist-open-builder")
                                .text_size(px(12.0))
                                .text_color(t.accent_primary)
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.set_route(Route::Builder, cx);
                                }))
                                .child("Open Builder →"),
                        )
                        .child(
                            div()
                                .id("hist-open-stats")
                                .text_size(px(12.0))
                                .text_color(t.accent_primary)
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.set_route(Route::Statistics, cx);
                                }))
                                .child("Statistics →"),
                        ),
                ),
        )
        .child(history_rows);

    div()
        .w_full()
        .max_w(px(1040.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(header)
        .child(kpi_strip)
        .child(routine_card)
        .child(history_card)
}
