//! Multi-measure 4–8 string Guitar Pro tablature canvas with techniques, beat cursor, and stems.

use gpui::{Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::tabs::TabDocument;

use crate::theme::ThemeTokens;

/// Renders an interactive tablature sheet grid for `doc` with highlighted cursor `(measure, beat)`.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI multi-measure guitar tablature canvas"
)]
pub fn render_tab_sheet(
    t: &ThemeTokens,
    doc: &TabDocument,
    cursor_measure: usize,
    cursor_beat: usize,
    cursor_string: usize,
) -> Div {
    let string_count = doc.string_labels.len().clamp(4, 8);
    let mut sheet = div().w_full().flex().flex_row().flex_wrap().gap(px(12.0));

    for (m_idx, measure) in doc.measures.iter().enumerate() {
        let mut bar = div()
            .w(px(450.0))
            .bg(t.surface_panel)
            .border_1()
            .border_color(if m_idx == cursor_measure {
                t.accent_primary
            } else {
                t.border_subtle
            })
            .rounded(px(6.0))
            .p(px(10.0))
            .flex()
            .flex_col()
            .gap(px(4.0));

        // Measure header (bar number + section tag + time signature on bar 1)
        bar = bar.child(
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
                        .gap(px(8.0))
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(10.5))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!("Bar {}", m_idx + 1))),
                        )
                        .when_some(measure.section.clone(), |el, sec| {
                            el.child(
                                div()
                                    .px(px(6.0))
                                    .py(px(1.0))
                                    .rounded(px(4.0))
                                    .bg(t.accent_soft)
                                    .font_family("JetBrains Mono")
                                    .text_size(px(10.0))
                                    .text_color(t.accent_primary)
                                    .child(SharedString::from(sec)),
                            )
                        }),
                )
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(10.0))
                        .text_color(t.text_muted)
                        .child(SharedString::from(format!(
                            "{}/{}",
                            doc.time_sig_num, doc.time_sig_den
                        ))),
                ),
        );

        // String rows
        let mut grid = div()
            .w_full()
            .bg(t.surface_sunken)
            .rounded(px(4.0))
            .py(px(6.0))
            .px(px(6.0))
            .flex()
            .flex_col();

        for s_idx in 0..string_count {
            let s_label = doc.string_labels.get(s_idx).map_or("e", String::as_str);
            let mut row = div()
                .relative()
                .w_full()
                .h(px(20.0))
                .flex()
                .flex_row()
                .items_center();

            // String horizontal wire
            row = row.child(
                div()
                    .absolute()
                    .left(px(20.0))
                    .right(px(0.0))
                    .top(px(9.5))
                    .h(px(1.0))
                    .bg(t.fretboard_wire),
            );

            // String name gutter
            row = row.child(
                div()
                    .w(px(20.0))
                    .font_family("JetBrains Mono")
                    .text_size(px(10.0))
                    .text_color(t.text_muted)
                    .child(SharedString::from(s_label.to_string())),
            );

            for (b_idx, beat) in measure.beats.iter().enumerate() {
                let is_cursor =
                    m_idx == cursor_measure && b_idx == cursor_beat && s_idx == cursor_string;
                let note = beat.notes.iter().find(|n| n.string_index == s_idx);
                let mut cell = div()
                    .flex_1()
                    .h_full()
                    .flex()
                    .items_center()
                    .justify_center()
                    .when(is_cursor, |el| {
                        el.rounded(px(4.0))
                            .bg(t.accent_soft)
                            .border_1()
                            .border_color(t.accent_primary)
                    });

                if let Some(n) = note {
                    let tech = n.technique.map_or("", |tk| tk.badge());
                    cell = cell.child(
                        div()
                            .px(px(4.0))
                            .rounded(px(3.0))
                            .bg(t.surface_panel)
                            .font_family("JetBrains Mono")
                            .text_size(px(11.0))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(if is_cursor {
                                t.accent_primary
                            } else {
                                t.text_primary
                            })
                            .child(SharedString::from(format!("{}{tech}", n.fret))),
                    );
                }
                row = row.child(cell);
            }
            grid = grid.child(row);
        }

        // Rhythm stem duration strip below strings
        let mut dur_row = div().w_full().pl(px(20.0)).pt(px(4.0)).flex().flex_row();
        for beat in &measure.beats {
            dur_row = dur_row.child(
                div()
                    .flex_1()
                    .flex()
                    .justify_center()
                    .font_family("JetBrains Mono")
                    .text_size(px(9.0))
                    .text_color(if beat.palm_mute {
                        t.status_warning
                    } else {
                        t.text_muted
                    })
                    .child(SharedString::from(if beat.palm_mute {
                        format!("PM {}", beat.duration.short_label())
                    } else {
                        beat.duration.short_label().to_string()
                    })),
            );
        }

        bar = bar.child(grid).child(dur_row);
        sheet = sheet.child(bar);
    }

    sheet
}
