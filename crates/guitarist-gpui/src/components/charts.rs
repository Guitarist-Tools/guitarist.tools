//! Vector charts, meters, and studio visualizations matching `guitarist.tools` 1:1:
//! - Waveform vs. Metronome 1-Bar Grid (Exercises)
//! - Practice Volume Over Time & 16-Week Consistency Heatmap & N-gon Skill Radar (Statistics)
//! - Chromatic Tuner Needle Gauge (Studio Tools)
//! - Multi-Track Stem Waveform Strip (Songs Studio)

use gpui::{
    Div, FontWeight, PathBuilder, SharedString, canvas, div, point, prelude::*, px, rgb, rgba,
};
use guitarist_core::exercises::RhythmPattern;
use guitarist_core::pitch::DetectedPitch;
use guitarist_core::songs::StemTrack;
use guitarist_core::statistics::PillarMastery;

use crate::theme::ThemeTokens;

/// Renders `Waveform vs. Metronome Grid (1 Bar)` matching `exercises-dark.png`.
pub fn render_waveform_metronome_grid(
    t: &ThemeTokens,
    pattern: RhythmPattern,
    live_rms: f32,
) -> Div {
    let slots = pattern.active_slots();
    let slot_labels = [
        "1", "e", "&", "a", "2", "e", "&", "a", "3", "e", "&", "a", "4", "e", "&", "a",
    ];

    let mut lanes = div()
        .relative()
        .w_full()
        .h(px(120.0))
        .rounded(px(6.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle)
        .px(px(10.0))
        .py(px(8.0))
        .flex()
        .flex_row()
        .items_end()
        .gap(px(4.0));

    for (idx, &lbl) in slot_labels.iter().enumerate() {
        let is_target = slots.contains(&idx);
        let is_beat = idx % 4 == 0;
        let show_label = is_beat || is_target;
        let bar_h = if is_target {
            (72.0 + live_rms * 24.0).min(92.0)
        } else {
            10.0
        };

        lanes = lanes.child(
            div()
                .flex_1()
                .h_full()
                .flex()
                .flex_col()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(10.5))
                        .font_weight(if is_beat {
                            FontWeight::BOLD
                        } else {
                            FontWeight::NORMAL
                        })
                        .text_color(if is_beat {
                            t.accent_primary
                        } else if show_label {
                            t.text_muted
                        } else {
                            rgba(0x0000_0000).into()
                        })
                        .child(lbl),
                )
                .child(
                    div()
                        .w(px(if is_target { 16.0 } else { 1.5 }))
                        .h(px(bar_h))
                        .rounded(px(3.0))
                        .bg(if is_target {
                            t.accent_soft
                        } else {
                            t.border_subtle
                        })
                        .when(is_target, |el| {
                            el.border_1()
                                .border_color(t.accent_primary)
                                .flex()
                                .items_center()
                                .justify_center()
                                .child(div().w(px(2.0)).h_full().bg(t.accent_primary))
                        }),
                ),
        );
    }

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(14.0))
                .child(dot_label(t, t.status_success, "Tight (±25ms)"))
                .child(dot_label(t, t.accent_primary, "Close (±55ms)"))
                .child(dot_label(t, t.status_danger, "Off-Grid")),
        )
        .child(lanes)
}

/// Renders the `Practice Volume Over Time` stacked bar chart matching `statistics-dark.png`.
pub fn render_practice_volume_chart(t: &ThemeTokens, daily_minutes: &[u32]) -> Div {
    let labels = [
        "Nov 10", "Nov 15", "Nov 20", "Nov 25", "Nov 30", "Dec 5", "Dec 9",
    ];
    let max_val = daily_minutes.iter().copied().max().unwrap_or(10).max(10);

    let mut bars = div()
        .w_full()
        .h(px(126.0))
        .flex()
        .flex_row()
        .items_end()
        .gap(px(6.0))
        .border_b_1()
        .border_color(t.border_subtle)
        .pb(px(4.0));

    for i in 0..14 {
        let mins = daily_minutes.get(i).copied().unwrap_or(0);
        let h_px = if mins == 0 {
            0.0
        } else {
            ((mins as f32 / max_val as f32) * 110.0).max(6.0)
        };
        bars = bars.child(
            div()
                .flex_1()
                .h_full()
                .flex()
                .items_end()
                .justify_center()
                .child(
                    div()
                        .w(px(12.0))
                        .h(px(h_px))
                        .rounded_t(px(3.0))
                        .bg(t.accent_primary),
                ),
        );
    }

    let mut x_axis = div()
        .w_full()
        .flex()
        .flex_row()
        .justify_between()
        .pt(px(6.0));
    for lbl in labels {
        x_axis = x_axis.child(
            div()
                .font_family("JetBrains Mono")
                .text_size(px(9.5))
                .text_color(t.text_muted)
                .child(lbl),
        );
    }

    let legend = div()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(14.0))
        .pt(px(12.0))
        .child(square_label(t, t.accent_primary, "Workout"))
        .child(square_label(t, t.status_success, "Exercise"))
        .child(square_label(t, t.status_info, "Tab"))
        .child(square_label(t, t.status_warning, "Song"));

    div()
        .w_full()
        .flex()
        .flex_col()
        .child(
            div()
                .flex()
                .flex_row()
                .gap(px(8.0))
                .child(
                    div()
                        .h(px(126.0))
                        .flex()
                        .flex_col()
                        .justify_between()
                        .font_family("JetBrains Mono")
                        .text_size(px(9.5))
                        .text_color(t.text_muted)
                        .child("10m")
                        .child("5m")
                        .child("0m"),
                )
                .child(div().flex_1().flex().flex_col().child(bars).child(x_axis)),
        )
        .child(legend)
}

/// Renders the 16-week `Consistency Heatmap` grid matching `statistics-dark.png`.
pub fn render_consistency_heatmap(t: &ThemeTokens, active_cells: &[usize]) -> Div {
    let mut grid = div().flex().flex_row().gap(px(4.0));
    for week in 0..16 {
        let mut col = div().flex().flex_col().gap(px(4.0));
        for day in 0..7 {
            let idx = week * 7 + day;
            let is_today = idx == 111;
            let is_active = active_cells.contains(&idx);
            let bg = if is_active {
                t.accent_primary
            } else {
                t.surface_sunken
            };
            col = col.child(
                div()
                    .size(px(14.0))
                    .rounded(px(3.0))
                    .bg(bg)
                    .border_1()
                    .border_color(if is_today {
                        t.text_primary
                    } else {
                        t.border_subtle
                    }),
            );
        }
        grid = grid.child(col);
    }

    div()
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .h(px(116.0))
                        .flex()
                        .flex_col()
                        .justify_around()
                        .font_family("JetBrains Mono")
                        .text_size(px(9.5))
                        .text_color(t.text_muted)
                        .child("M")
                        .child("W")
                        .child("F"),
                )
                .child(grid),
        )
        .child(
            div()
                .w_full()
                .px(px(12.0))
                .py(px(8.0))
                .rounded(px(6.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(t.border_subtle)
                .font_family("JetBrains Mono")
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child("Wed, Dec 9  Ready to log today's practice"),
        )
}

/// Renders the vector N-gon `Skill Balance Radar` chart matching `statistics-dark.png`.
pub fn render_skill_radar(t: &ThemeTokens, pillars: &[PillarMastery]) -> Div {
    let scores: Vec<f32> = pillars
        .iter()
        .map(|p| (p.score as f32 / 100.0).clamp(0.08, 1.0))
        .collect();
    let grid_color = t.border_strong;
    let fill_color = t.accent_soft;
    let stroke_color = t.accent_primary;

    let radar_canvas = canvas(
        |_, _, _| {},
        move |bounds, (), window, _| {
            let n = scores.len().max(3);
            let cx = f32::from(bounds.origin.x) + f32::from(bounds.size.width) * 0.5;
            let cy = f32::from(bounds.origin.y) + f32::from(bounds.size.height) * 0.5;
            let max_r =
                (f32::from(bounds.size.width).min(f32::from(bounds.size.height)) * 0.40).max(20.0);

            // Concentric guide rings
            for ring in 1..=4 {
                let r = max_r * (ring as f32 / 4.0);
                let pts: Vec<_> = (0..n)
                    .map(|i| {
                        let angle = -std::f32::consts::FRAC_PI_2
                            + (i as f32 * std::f32::consts::TAU / n as f32);
                        point(px(cx + r * angle.cos()), px(cy + r * angle.sin()))
                    })
                    .collect();
                let mut pb = PathBuilder::stroke(px(1.0));
                pb.add_polygon(&pts, true);
                if let Ok(path) = pb.build() {
                    window.paint_path(path, grid_color);
                }
            }

            // Mastery polygon
            let poly: Vec<_> = (0..n)
                .map(|i| {
                    let s = scores.get(i).copied().unwrap_or(0.08);
                    let r = max_r * s;
                    let angle = -std::f32::consts::FRAC_PI_2
                        + (i as f32 * std::f32::consts::TAU / n as f32);
                    point(px(cx + r * angle.cos()), px(cy + r * angle.sin()))
                })
                .collect();
            let mut fill_b = PathBuilder::fill();
            fill_b.add_polygon(&poly, true);
            if let Ok(path) = fill_b.build() {
                window.paint_path(path, fill_color);
            }
            let mut stroke_b = PathBuilder::stroke(px(1.8));
            stroke_b.add_polygon(&poly, true);
            if let Ok(path) = stroke_b.build() {
                window.paint_path(path, stroke_color);
            }
        },
    )
    .w(px(220.0))
    .h(px(190.0));

    div()
        .flex()
        .flex_col()
        .items_center()
        .justify_center()
        .child(
            div()
                .text_size(px(11.0))
                .text_color(t.text_secondary)
                .child(
                    pillars
                        .first()
                        .map_or("Chords & Strumming", |p| p.pillar.radar_label()),
                ),
        )
        .child(radar_canvas)
}

/// Renders the Chromatic Tuner live pitch readout & horizontal cents gauge.
pub fn render_tuner_gauge(t: &ThemeTokens, pitch: Option<&DetectedPitch>) -> Div {
    let (note, hz_str, cents, in_tune) = pitch.map_or_else(
        || ("—".to_string(), "Play a string".to_string(), 0.0, false),
        |p| {
            (
                p.note_name.clone(),
                format!("{:.1} Hz", p.frequency),
                p.cents.clamp(-50.0, 50.0),
                p.cents.abs() <= 4.5,
            )
        },
    );
    let needle_pct = ((cents + 50.0) / 100.0).clamp(0.0, 1.0);
    let accent = if in_tune {
        t.status_success
    } else if pitch.is_some() {
        t.accent_primary
    } else {
        t.text_muted
    };

    div()
        .w_full()
        .flex()
        .flex_col()
        .items_center()
        .gap(px(12.0))
        .py(px(10.0))
        .child(
            div()
                .font_family("JetBrains Mono")
                .text_size(px(52.0))
                .font_weight(FontWeight::BOLD)
                .text_color(accent)
                .child(SharedString::from(note)),
        )
        .child(
            div()
                .font_family("JetBrains Mono")
                .text_size(px(13.0))
                .text_color(t.text_secondary)
                .child(SharedString::from(if pitch.is_some() {
                    format!("{hz_str}  ·  {cents:+.1} cents")
                } else {
                    hz_str
                })),
        )
        .child(
            div()
                .relative()
                .w(px(360.0))
                .h(px(20.0))
                .rounded(px(10.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(t.border_subtle)
                .child(
                    div()
                        .absolute()
                        .left(gpui::relative(0.5))
                        .top(px(0.0))
                        .bottom(px(0.0))
                        .w(px(2.0))
                        .bg(t.status_success),
                )
                .child(
                    div()
                        .absolute()
                        .left(gpui::relative(needle_pct))
                        .top(px(2.0))
                        .ml(px(-5.0))
                        .w(px(10.0))
                        .h(px(14.0))
                        .rounded(px(5.0))
                        .bg(accent),
                ),
        )
}

/// Renders a multi-track stem waveform bar strip for Desktop Songs Studio.
pub fn render_stem_waveform(t: &ThemeTokens, stem: &StemTrack, playhead_pct: f32) -> Div {
    let color = if stem.muted {
        t.border_strong
    } else {
        rgb(stem.color_hex).into()
    };
    let mut bars = div()
        .relative()
        .flex_1()
        .h(px(34.0))
        .rounded(px(5.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle)
        .px(px(6.0))
        .flex()
        .flex_row()
        .items_center()
        .gap(px(2.0));

    for &peak in &stem.peaks {
        let h = (peak * 26.0 * stem.volume).clamp(2.0, 28.0);
        bars = bars.child(div().flex_1().h(px(h)).rounded(px(1.5)).bg(color));
    }

    bars.child(
        div()
            .absolute()
            .left(gpui::relative(playhead_pct.clamp(0.0, 1.0)))
            .top(px(0.0))
            .bottom(px(0.0))
            .w(px(1.5))
            .bg(t.text_primary),
    )
}

fn dot_label(t: &ThemeTokens, color: gpui::Hsla, text: &'static str) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(5.0))
        .child(div().size(px(8.0)).rounded(px(4.0)).bg(color))
        .child(
            div()
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child(text),
        )
}

fn square_label(t: &ThemeTokens, color: gpui::Hsla, text: &'static str) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(6.0))
        .child(div().size(px(9.0)).rounded(px(2.0)).bg(color))
        .child(
            div()
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child(text),
        )
}
