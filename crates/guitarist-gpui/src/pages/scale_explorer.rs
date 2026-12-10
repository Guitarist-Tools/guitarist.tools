//! Advanced 24-Fret `Scale Explorer` page.
//!
//! Matches `main:ScaleExplorerPage.tsx` with Modes & Families, Symmetric, Pentatonics, Bebop & Blues,
//! position views (Full Neck / 3NPS / Berklee / Horizontal / Fret Range), and Chord Tones & Extensions.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px, rgb};
use guitarist_core::music::{CHROMATIC_SHARPS, tuning_by_id};
use guitarist_core::scales::{CagedShape, scale_by_id};

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{segment_item_visual, select_box_visual};
use crate::components::fretboard::{FretboardOptions, render_fretboard};
use crate::theme::{MONO_FONT, ThemeTokens, page_title, panel_card};

const SCALE_CATEGORIES: [&str; 4] = [
    "Modes & Families",
    "Symmetric",
    "Pentatonics",
    "Bebop & Blues",
];
const POSITION_MODES: [&str; 5] = ["Full Neck", "3NPS", "Berklee", "Horizontal", "Fret Range"];
const DEGREE_LABELS: [&str; 7] = ["1", "3", "5", "7", "9", "11", "13"];

const MODE_LABELS: [&str; 7] = [
    "1. Ionian (Major)",
    "2. Dorian",
    "3. Phrygian",
    "4. Lydian",
    "5. Mixolydian",
    "6. Aeolian (Minor)",
    "7. Locrian",
];

const SYMMETRIC_SCALES: [&str; 4] = [
    "Diminished (Half-Whole)",
    "Diminished (Whole-Half)",
    "Whole Tone",
    "Augmented",
];

/// Renders the Advanced 24-Fret Scale Explorer matching `main`'s `scale-explorer-dark.png` 1:1.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Advanced Scale Explorer"
)]
pub fn render_scale_explorer_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let tuning = tuning_by_id(&app.store.tuning_id, app.store.instrument);
    let key_pc = app.scale_explorer_key % 12;
    let key_name = CHROMATIC_SHARPS[usize::from(key_pc)];
    let audio = app.audio.snapshot();

    let (title_text, intervals_str, scale_id) = match app.scale_explorer_category {
        1 => {
            let idx = app.scale_explorer_mode % SYMMETRIC_SCALES.len();
            (
                format!("{key_name} {}", SYMMETRIC_SCALES[idx]),
                "1 b2 b3 3 #4 5 6 b7",
                "natural-minor",
            )
        }
        2 => (
            format!("{key_name} Minor Pentatonic"),
            "1 b3 4 5 b7",
            "minor-pentatonic",
        ),
        3 => (
            format!("{key_name} Minor Blues"),
            "1 b3 4 b5 5 b7",
            "minor-blues",
        ),
        _ => {
            let mode_idx = app.scale_explorer_mode % MODE_LABELS.len();
            let (name, ivs, sid) = match mode_idx {
                0 => ("Ionian (Major)", "1 2 3 4 5 6 7", "major"),
                1 => ("Dorian", "1 2 b3 4 5 6 b7", "dorian"),
                2 => ("Phrygian", "1 b2 b3 4 5 b6 b7", "phrygian"),
                3 => ("Lydian", "1 2 3 #4 5 6 7", "lydian"),
                4 => ("Mixolydian", "1 2 3 4 5 6 b7", "mixolydian"),
                5 => (
                    "Aeolian (Natural Minor)",
                    "1 2 b3 4 5 b6 b7",
                    "natural-minor",
                ),
                _ => ("Locrian", "1 b2 b3 4 b5 b6 b7", "phrygian"),
            };
            (format!("{key_name} {name}"), ivs, sid)
        }
    };
    let scale = scale_by_id(scale_id);

    // Category tabs (Modes & Families | Symmetric | Pentatonics | Bebop & Blues)
    let mut cat_tabs = div()
        .flex()
        .flex_row()
        .flex_wrap()
        .gap(px(4.0))
        .p(px(3.0))
        .rounded(px(7.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle);
    for (idx, label) in SCALE_CATEGORIES.iter().enumerate() {
        let active = app.scale_explorer_category == idx;
        cat_tabs = cat_tabs.child(
            div()
                .id(SharedString::from(format!("scale-cat-{idx}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.scale_explorer_category = idx;
                    cx.notify();
                }))
                .child(segment_item_visual(t, *label, active, false)),
        );
    }

    // Position mode strip (Full Neck | 3NPS | Berklee | Horizontal | Fret Range)
    let mut pos_strip = div().flex().flex_row().flex_wrap().gap(px(6.0));
    for (idx, label) in POSITION_MODES.iter().enumerate() {
        let active = app.scale_explorer_position == idx;
        pos_strip = pos_strip.child(
            div()
                .id(SharedString::from(format!("scale-pos-{idx}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.scale_explorer_position = idx;
                    cx.notify();
                }))
                .child(segment_item_visual(t, *label, active, true)),
        );
    }

    // Chord Tones & Extensions chips (1 3 5 7 9 11 13) + All Scale button
    let mut degree_row = div().flex().flex_row().flex_wrap().gap(px(6.0));
    for (idx, label) in DEGREE_LABELS.iter().enumerate() {
        let active = (app.scale_chord_tone_mask & (1 << idx)) != 0;
        degree_row = degree_row.child(
            div()
                .id(SharedString::from(format!("scale-deg-{idx}")))
                .min_w(px(32.0))
                .h(px(30.0))
                .px(px(10.0))
                .rounded(px(6.0))
                .bg(if active {
                    t.accent_primary
                } else {
                    t.surface_elevated
                })
                .border_1()
                .border_color(if active {
                    t.accent_primary
                } else {
                    t.border_subtle
                })
                .flex()
                .items_center()
                .justify_center()
                .font_family(MONO_FONT)
                .text_size(px(12.0))
                .font_weight(FontWeight::BOLD)
                .text_color(if active {
                    rgb(0x00ff_ffff).into()
                } else {
                    t.text_secondary
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.scale_chord_tone_mask ^= 1 << idx;
                    cx.notify();
                }))
                .child(*label),
        );
    }

    let chord_tones_card = div()
        .w_full()
        .p(px(12.0))
        .rounded(px(8.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .justify_between()
        .gap(px(10.0))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(8.0))
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(t.text_secondary)
                        .child("Chord Tones & Extensions"),
                )
                .child(degree_row),
        )
        .child(
            div()
                .id("scale-all-toggle")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| {
                    this.scale_chord_tone_mask = if this.scale_chord_tone_mask == 0b111_1111 {
                        0b000_1111
                    } else {
                        0b111_1111
                    };
                    cx.notify();
                }))
                .child(segment_item_visual(
                    t,
                    "All Scale",
                    app.scale_chord_tone_mask == 0b111_1111,
                    false,
                )),
        );

    let mode_text = if app.scale_explorer_category == 1 {
        SYMMETRIC_SCALES[app.scale_explorer_mode % SYMMETRIC_SCALES.len()]
    } else {
        MODE_LABELS[app.scale_explorer_mode % MODE_LABELS.len()]
    };

    let main_card = panel_card(t)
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
                .gap(px(12.0))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(3.0))
                        .child(
                            div()
                                .text_size(px(19.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(title_text)),
                        )
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.5))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!(
                                    "{intervals_str}  ·  {} ({})  ·  24 Frets",
                                    tuning.label, tuning.short_strings
                                ))),
                        ),
                )
                .child(cat_tabs),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(10.0))
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Parent Key"),
                )
                .child(
                    div()
                        .id("scale-cycle-parent-key")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_key = (this.scale_explorer_key + 1) % 12;
                            cx.notify();
                        }))
                        .child(select_box_visual(t, key_name)),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Scale Family"),
                )
                .child(select_box_visual(
                    t,
                    match app.scale_explorer_category {
                        1 => "Symmetric",
                        2 => "Pentatonic",
                        3 => "Blues / Bebop",
                        _ => "Major",
                    },
                ))
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Mode"),
                )
                .child(
                    div()
                        .id("scale-cycle-mode")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_mode = (this.scale_explorer_mode + 1) % 7;
                            cx.notify();
                        }))
                        .child(select_box_visual(t, mode_text)),
                )
                .child(
                    div()
                        .id("scale-notes-toggle")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.fretboard_show_notes = !this.fretboard_show_notes;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            "Notes",
                            app.fretboard_show_notes,
                            false,
                        )),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Spelling"),
                )
                .child(select_box_visual(t, "Auto")),
        )
        .child(pos_strip)
        .child(chord_tones_card)
        .child(render_fretboard(
            t,
            FretboardOptions {
                tuning,
                fret_count: 24,
                key_root: key_pc,
                scale,
                caged_shape: CagedShape::All,
                show_notes: app.fretboard_show_notes,
                highlight_pentatonic: false,
                highlight_triads: true,
                show_blue_note: app.scale_explorer_category == 3,
                live_midi_note: audio.pitch.as_ref().map(|p| p.midi_note),
                shade_caged_box: false,
                chord_tone_mask: Some(app.scale_chord_tone_mask),
            },
        ));

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(16.0))
        .child(page_title(t, "Scale Explorer"))
        .child(main_card)
}
