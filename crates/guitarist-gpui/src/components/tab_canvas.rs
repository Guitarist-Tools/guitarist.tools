//! Interactive multi-measure 4–8 string Guitar Pro tablature canvas with clickable cells,
//! keyboard fret cursor, live playhead column, techniques, and bar pagination for 100–259 bar songs.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::tabs::TabDocument;

use crate::app::GuitaristGpuiApp;
use crate::theme::{MONO_FONT, ThemeTokens};

/// Renders an interactive tablature sheet grid for `doc` over bars `page_start .. page_start + page_size`.
#[expect(
    clippy::too_many_lines,
    clippy::too_many_arguments,
    reason = "Declarative GPUI interactive multi-measure guitar tablature canvas"
)]
pub fn render_tab_sheet(
    t: &ThemeTokens,
    doc: &TabDocument,
    page_start: usize,
    page_size: usize,
    cursor_measure: usize,
    cursor_beat: usize,
    cursor_string: usize,
    is_playing: bool,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let string_count = doc.string_labels.len().clamp(4, 8);
    let end = (page_start + page_size).min(doc.measures.len());
    let mut sheet = div().w_full().flex().flex_row().flex_wrap().gap(px(12.0));

    for m_idx in page_start..end {
        let Some(measure) = doc.measures.get(m_idx) else {
            continue;
        };
        let col_count = measure.beats.len().max(1);
        // 16-step bars (from real Guitar Pro / Tauri tab-library.json) get wider clean tracks so
        // 2-digit frets (e.g. `12`, `14b`) never clip or crowd!
        let bar_min_w = if col_count > 10 { 460.0 } else { 380.0 };
        let is_cursor_bar = m_idx == cursor_measure;

        let mut bar = div()
            .flex_1()
            .min_w(px(bar_min_w))
            .bg(t.surface_panel)
            .border_1()
            .border_color(if is_cursor_bar {
                t.accent_primary
            } else {
                t.border_subtle
            })
            .rounded(px(6.0))
            .p(px(10.0))
            .flex()
            .flex_col()
            .gap(px(4.0));

        // Measure header (bar number + section tag + time signature)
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
                                .font_family(MONO_FONT)
                                .text_size(px(10.5))
                                .font_weight(if is_cursor_bar {
                                    FontWeight::BOLD
                                } else {
                                    FontWeight::NORMAL
                                })
                                .text_color(if is_cursor_bar {
                                    t.accent_primary
                                } else {
                                    t.text_muted
                                })
                                .child(SharedString::from(format!("Bar {}", m_idx + 1))),
                        )
                        .when_some(measure.section.clone(), |el, sec| {
                            el.child(
                                div()
                                    .px(px(6.0))
                                    .py(px(1.0))
                                    .rounded(px(4.0))
                                    .bg(t.accent_soft)
                                    .font_family(MONO_FONT)
                                    .text_size(px(10.0))
                                    .text_color(t.accent_primary)
                                    .child(SharedString::from(sec)),
                            )
                        }),
                )
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(10.0))
                        .text_color(t.text_muted)
                        .child(SharedString::from(format!(
                            "{}/{}",
                            doc.time_sig_num, doc.time_sig_den
                        ))),
                ),
        );

        // String rows with clickable cells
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
                .h(px(22.0))
                .flex()
                .flex_row()
                .items_center();

            // String horizontal wire
            row = row.child(
                div()
                    .absolute()
                    .left(px(22.0))
                    .right(px(0.0))
                    .top(px(10.5))
                    .h(px(1.0))
                    .bg(t.fretboard_wire),
            );

            // String name gutter
            row = row.child(
                div()
                    .w(px(22.0))
                    .flex_shrink_0()
                    .font_family(MONO_FONT)
                    .text_size(px(10.5))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(t.text_muted)
                    .child(SharedString::from(s_label.to_string())),
            );

            for (b_idx, beat) in measure.beats.iter().enumerate() {
                let is_active_col = is_cursor_bar && b_idx == cursor_beat;
                let is_cursor = is_active_col && s_idx == cursor_string;
                let note = beat.notes.iter().find(|n| n.string_index == s_idx);
                let cell_id = SharedString::from(format!("tab-cell-{m_idx}-{b_idx}-{s_idx}"));

                let mut cell = div()
                    .id(cell_id)
                    .flex_1()
                    .min_w(px(18.0))
                    .h_full()
                    .cursor_pointer()
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.select_tab_cell(m_idx, b_idx, s_idx, window, cx);
                    }))
                    .flex()
                    .items_center()
                    .justify_center()
                    .when(is_active_col && !is_cursor, |el| {
                        el.bg(if is_playing {
                            t.accent_soft
                        } else {
                            t.surface_elevated
                        })
                    })
                    .when(is_cursor, |el| {
                        el.rounded(px(4.0))
                            .bg(t.accent_soft)
                            .border_1()
                            .border_color(t.accent_primary)
                    });

                if let Some(n) = note {
                    let tech = n.technique.map_or("", |tk| {
                        if tk == guitarist_core::tabs::TabTechnique::PalmMute {
                            ""
                        } else {
                            tk.badge()
                        }
                    });
                    cell = cell.child(
                        div()
                            .px(px(3.0))
                            .rounded(px(3.0))
                            .bg(if is_cursor {
                                t.accent_primary
                            } else {
                                t.surface_panel
                            })
                            .font_family(MONO_FONT)
                            .text_size(px(11.0))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(if is_cursor {
                                gpui::rgb(0x00ff_ffff).into()
                            } else {
                                t.text_primary
                            })
                            .child(SharedString::from(format!("{}{tech}", n.fret))),
                    );
                } else if is_cursor {
                    cell = cell.child(
                        div()
                            .font_family(MONO_FONT)
                            .text_size(px(10.0))
                            .text_color(t.accent_primary)
                            .child("·"),
                    );
                }
                row = row.child(cell);
            }
            grid = grid.child(row);
        }

        // Compact beat/palm-mute indicator row below strings
        let mut dur_row = div().w_full().pl(px(22.0)).pt(px(4.0)).flex().flex_row();
        for (b_idx, beat) in measure.beats.iter().enumerate() {
            let show_marker =
                beat.palm_mute || !beat.notes.is_empty() || b_idx % (col_count / 4).max(1) == 0;
            let label = if beat.palm_mute {
                "PM".to_string()
            } else if !beat.notes.is_empty() {
                beat.duration.short_label().to_string()
            } else if show_marker {
                format!("{}", (b_idx * 4 / col_count) + 1)
            } else {
                String::new()
            };
            dur_row = dur_row.child(
                div()
                    .flex_1()
                    .min_w(px(18.0))
                    .flex()
                    .justify_center()
                    .font_family(MONO_FONT)
                    .text_size(px(9.0))
                    .text_color(if beat.palm_mute {
                        t.status_warning
                    } else if is_cursor_bar && b_idx == cursor_beat {
                        t.accent_primary
                    } else {
                        t.text_muted
                    })
                    .child(SharedString::from(label)),
            );
        }

        bar = bar.child(grid).child(dur_row);
        sheet = sheet.child(bar);
    }

    sheet
}
