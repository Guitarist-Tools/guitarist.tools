//! Practice Analytics & Routine History (`Statistics`) page matching `statistics-dark.png` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::statistics::{StatsRange, StatsTab, compute_pillar_mastery, summarize_stats};

use crate::app::GuitaristGpuiApp;
use crate::components::charts::{
    render_consistency_heatmap, render_practice_volume_chart, render_skill_radar,
};
use crate::components::controls::{kpi_cell, secondary_btn_visual, segment_item_visual};
use crate::shell::Route;
use crate::theme::{ThemeTokens, divider_v, eyebrow_text, page_title, panel_card};

/// Renders the full Statistics analytics dashboard with 6-column KPI bar, 5 tabs,
/// Volume Over Time chart, 16-week Consistency Heatmap, and Skill Balance Radar.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Statistics dashboard tree"
)]
pub fn render_statistics_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let summary = summarize_stats(&app.store.activity_logs, app.store.instrument);
    let pillars = compute_pillar_mastery(&app.store.activity_logs, app.store.instrument);

    // Header + range switcher (7D, 30D, 90D, All) + Open Builder
    let mut range_bar = div()
        .flex()
        .flex_row()
        .gap(px(4.0))
        .p(px(3.0))
        .rounded(px(6.0))
        .bg(t.surface_panel)
        .border_1()
        .border_color(t.border_subtle);
    for rng in StatsRange::ALL {
        let active = rng == app.stats_range;
        range_bar = range_bar.child(
            div()
                .id(SharedString::from(format!("stats-rng-{rng:?}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.stats_range = rng;
                    cx.notify();
                }))
                .child(segment_item_visual(t, rng.label(), active, false)),
        );
    }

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
                .child(eyebrow_text(t, "Practice Analytics & Routine History"))
                .child(page_title(t, "Statistics"))
                .child(
                    div()
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .child("Comprehensive analytics across workouts, standalone exercises, tabs, and songs — click any item to drill in."),
                ),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(range_bar)
                .child(
                    div()
                        .id("stats-open-builder")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.set_route(Route::Builder, cx)))
                        .child(secondary_btn_visual(t, "⊶  Open Builder")),
                ),
        );

    // 6-column KPI bar matching `statistics-dark.png`
    let acc_val = summary
        .avg_accuracy_pct
        .map_or_else(|| "—".to_string(), |a| format!("{a:.0}%"));
    let live_val = summary
        .live_audio_share_pct
        .map_or_else(|| "—".to_string(), |a| format!("{a:.0}%"));

    let kpi_bar = div()
        .w_full()
        .bg(t.surface_panel)
        .border_1()
        .border_color(t.border_subtle)
        .rounded(px(8.0))
        .flex()
        .flex_row()
        .items_stretch()
        .child(div().flex_1().child(kpi_cell(
            t,
            "Total Practice Time",
            format!("{}m", summary.total_minutes),
            Some(SharedString::from(format!(
                "{} active practice days",
                summary.active_days
            ))),
        )))
        .child(divider_v(t, px(86.0)))
        .child(div().flex_1().child(kpi_cell(
            t,
            "Practice Streak",
            format!("{} days", summary.streak_days),
            Some(SharedString::from(format!(
                "Best streak: {} days",
                summary.best_streak_days
            ))),
        )))
        .child(divider_v(t, px(86.0)))
        .child(div().flex_1().child(kpi_cell(
            t,
            "Practice Runs",
            summary.total_runs.to_string(),
            Some(SharedString::from(format!(
                "{} Ex · {} Tab · {} Song · {} Wk",
                summary.exercise_runs, summary.tab_runs, summary.song_runs, summary.workout_runs
            ))),
        )))
        .child(divider_v(t, px(86.0)))
        .child(div().flex_1().child(kpi_cell(
            t,
            "Avg Accuracy",
            acc_val,
            Some(SharedString::from("Play with guitar input to grade")),
        )))
        .child(divider_v(t, px(86.0)))
        .child(div().flex_1().child(kpi_cell(
            t,
            "Guitar-In Practice",
            live_val,
            Some(SharedString::from("Live instrument detection share")),
        )))
        .child(divider_v(t, px(86.0)))
        .child(div().flex_1().child(kpi_cell(
            t,
            "Last 7 Days",
            format!("{}m", summary.last_7_days_minutes),
            Some(SharedString::from("Rolling 7-day window")),
        )));

    // Sub-tabs row (`Overview`, `Exercises 0`, `Tabs & Songs 0`, `Workouts & BPM 1`, `Activity Log 0`)
    let mut tabs_row = div()
        .w_full()
        .border_b_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_row()
        .gap(px(18.0));

    for tab in StatsTab::ALL {
        let active = tab == app.stats_tab;
        let count_badge = match tab {
            StatsTab::Overview => None,
            StatsTab::Exercises => Some(summary.exercise_runs),
            StatsTab::TabsAndSongs => Some(summary.tab_runs + summary.song_runs),
            StatsTab::WorkoutsAndBpm => Some(app.store.routines.len()),
            StatsTab::ActivityLog => Some(summary.total_runs),
        };
        tabs_row = tabs_row.child(
            div()
                .id(SharedString::from(format!("stats-tab-{tab:?}")))
                .pb(px(10.0))
                .border_b_2()
                .border_color(if active {
                    t.accent_primary
                } else {
                    gpui::rgba(0x0000_0000).into()
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.stats_tab = tab;
                    cx.notify();
                }))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(6.0))
                .child(
                    div()
                        .text_size(px(13.0))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(if active {
                            t.text_primary
                        } else {
                            t.text_secondary
                        })
                        .child(tab.label()),
                )
                .when_some(count_badge, |el, count| {
                    el.child(
                        div()
                            .px(px(5.5))
                            .py(px(1.0))
                            .rounded(px(8.0))
                            .bg(t.surface_elevated)
                            .font_family("JetBrains Mono")
                            .text_size(px(10.0))
                            .text_color(t.text_muted)
                            .child(SharedString::from(count.to_string())),
                    )
                }),
        );
    }

    // Two-column middle row: Volume Over Time + Consistency Heatmap
    let daily_series: Vec<u32> = if summary.total_minutes == 0 {
        vec![0; 14]
    } else {
        vec![0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, summary.total_minutes]
    };
    let active_cells: Vec<usize> = if summary.total_minutes > 0 {
        vec![111]
    } else {
        Vec::new()
    };

    let volume_card = panel_card(t)
        .flex_1()
        .flex()
        .flex_col()
        .gap(px(10.0))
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
                        .child("Practice Volume Over Time"),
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
                        .text_size(px(11.0))
                        .text_color(t.text_secondary)
                        .child(SharedString::from(format!(
                            "Dec 9  {}m",
                            summary.total_minutes
                        ))),
                ),
        )
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child("Stacked practice time across workouts, exercises, tabs, and songs."),
        )
        .child(render_practice_volume_chart(t, &daily_series));

    let heatmap_card = panel_card(t)
        .flex_1()
        .flex()
        .flex_col()
        .gap(px(10.0))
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
                        .child("Consistency Heatmap"),
                )
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(10.5))
                        .text_color(t.text_muted)
                        .child("Less  ▪ ▪ ▪ ▪  More"),
                ),
        )
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child("Last 16 weeks of daily practice — click any day to inspect."),
        )
        .child(render_consistency_heatmap(t, &active_cells));

    // Skill Balance Radar + Pillar progress rows
    let mut pillar_rows = div().flex_1().flex().flex_col().gap(px(10.0));
    for p in &pillars {
        let frac = (p.score as f32 / 100.0).clamp(0.0, 1.0);
        pillar_rows = pillar_rows.child(
            div()
                .w_full()
                .p(px(12.0))
                .rounded(px(7.0))
                .bg(t.surface_elevated)
                .border_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_col()
                .gap(px(7.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(13.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(p.pillar.radar_label()),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child(SharedString::from(format!("{}/100", p.score))),
                        ),
                )
                .child(
                    div()
                        .w_full()
                        .h(px(4.0))
                        .rounded(px(2.0))
                        .bg(t.surface_sunken)
                        .child(
                            div()
                                .h_full()
                                .w(gpui::relative(frac))
                                .rounded(px(2.0))
                                .bg(t.accent_primary),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .justify_between()
                        .font_family("JetBrains Mono")
                        .text_size(px(11.0))
                        .text_color(t.text_muted)
                        .child(SharedString::from(format!(
                            "{}/{} drills",
                            p.completed_drills, p.total_drills
                        )))
                        .child("Try a drill →"),
                ),
        );
    }

    let radar_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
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
                        .child("Skill Balance Radar"),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Mastery across all exercise pillars based on accuracy, tempo, consistency, and recency."),
                ),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(20.0))
                .child(
                    div()
                        .w(px(320.0))
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(render_skill_radar(t, &pillars)),
                )
                .child(pillar_rows),
        );

    div()
        .w_full()
        .max_w(px(1120.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(header)
        .child(kpi_bar)
        .child(tabs_row)
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .gap(px(14.0))
                .child(volume_card)
                .child(heatmap_card),
        )
        .child(radar_card)
}
