//! Interactive 24-Fret `Scale Explorer` page supporting Classic & Advanced theory modes.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::music::{CHROMATIC_SHARPS, tuning_by_id};
use guitarist_core::scales::{CagedShape, SCALE_CATALOG, scale_by_id};

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{segment_item_visual, select_box_visual};
use crate::components::fretboard::{FretboardOptions, render_fretboard};
use crate::theme::{ThemeTokens, eyebrow_text, page_title, panel_card};

/// Renders the dedicated Scale Explorer page with 12-key picker, 3-layer scale selector,
/// CAGED position filter, overlay toggles, and live pitch note lock.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Scale Explorer page tree"
)]
pub fn render_scale_explorer_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let tuning = tuning_by_id(&app.store.tuning_id, app.store.instrument);
    let scale = scale_by_id(&app.selected_scale_id);
    let key_label = CHROMATIC_SHARPS[usize::from(app.selected_key_root % 12)];
    let audio = app.audio.snapshot();

    let mut caged_pills = div().flex().flex_row().gap(px(4.0));
    for shape in CagedShape::ALL_VARIANTS {
        let active = shape == app.selected_caged_shape;
        caged_pills = caged_pills.child(
            div()
                .id(SharedString::from(format!("se-shape-{shape:?}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.selected_caged_shape = shape;
                    cx.notify();
                }))
                .child(segment_item_visual(t, shape.label(), active, true)),
        );
    }

    let mut key_pills = div().flex().flex_row().flex_wrap().gap(px(4.0));
    for (idx, &note) in CHROMATIC_SHARPS.iter().enumerate() {
        let root_u8 = idx as u8;
        let active = root_u8 == app.selected_key_root;
        key_pills = key_pills.child(
            div()
                .id(SharedString::from(format!("se-key-{idx}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.selected_key_root = root_u8;
                    cx.notify();
                }))
                .child(segment_item_visual(t, note, active, false)),
        );
    }

    let mut scale_pills = div().flex().flex_row().flex_wrap().gap(px(5.0));
    for def in SCALE_CATALOG.iter().take(10) {
        let active = def.id == app.selected_scale_id;
        let sid = def.id.to_string();
        scale_pills = scale_pills.child(
            div()
                .id(SharedString::from(format!("se-scale-{}", def.id)))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.selected_scale_id.clone_from(&sid);
                    cx.notify();
                }))
                .child(segment_item_visual(t, def.name, active, false)),
        );
    }

    let toggles = div()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(6.0))
        .child(
            div()
                .id("se-toggle-notes")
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
                    true,
                    false,
                )),
        )
        .child(
            div()
                .id("se-toggle-pent")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| {
                    this.fretboard_highlight_pentatonic = !this.fretboard_highlight_pentatonic;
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
                .id("se-toggle-triads")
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
                .id("se-toggle-blue")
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
        );

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(
            div()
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
                            "Studio · Interactive 24-Fret Scale Explorer",
                        ))
                        .child(page_title(t, "Scale Explorer")),
                )
                .child(select_box_visual(
                    t,
                    format!("{} ({})", tuning.label, tuning.short_strings),
                )),
        )
        .child(
            panel_card(t)
                .flex()
                .flex_col()
                .gap(px(14.0))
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
                                        .flex()
                                        .flex_row()
                                        .items_baseline()
                                        .gap(px(6.0))
                                        .child(
                                            div()
                                                .text_size(px(17.5))
                                                .font_weight(FontWeight::BOLD)
                                                .text_color(t.text_primary)
                                                .child(SharedString::from(format!(
                                                    "{key_label} {}",
                                                    scale.name
                                                ))),
                                        )
                                        .child(
                                            div()
                                                .text_size(px(17.5))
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
                                            tuning.label,
                                            tuning.short_strings,
                                            app.store.fret_count
                                        ))),
                                ),
                        )
                        .child(caged_pills),
                )
                .child(toggles)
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
                    },
                )),
        )
        .child(
            panel_card(t)
                .flex()
                .flex_col()
                .gap(px(10.0))
                .child(
                    div()
                        .text_size(px(12.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_secondary)
                        .child("Key Root"),
                )
                .child(key_pills)
                .child(
                    div()
                        .pt(px(4.0))
                        .text_size(px(12.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_secondary)
                        .child("Scale & Mode Catalog"),
                )
                .child(scale_pills),
        )
}
