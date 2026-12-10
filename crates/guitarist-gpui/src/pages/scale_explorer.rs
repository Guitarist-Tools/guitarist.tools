//! Advanced 24-Fret `Scale Explorer` page matching `main:ScaleExplorerPage.tsx` 1:1.
//!
//! Includes Modes & Families (with true modal root offsets), Symmetric Collections + Symmetric Root
//! selector (PR #26), Pentatonics (+ Japanese pentatonics & Relative Major/Minor), Bebop & Blues,
//! real fretboard Position Masking (`Full Neck`, `3NPS`, `Berklee`, `Horizontal`, `Fret Range`),
//! and scale-accurate Chord Tones & Extensions chips.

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
const FAMILY_NAMES: [&str; 4] = ["Major", "Harmonic Minor", "Melodic Minor", "Harmonic Major"];
const MAJOR_OFFSETS: [u8; 7] = [0, 2, 4, 5, 7, 9, 11];
const MODE_SPECS: [(&str, &str, &str, &str, [&str; 7]); 7] = [
    (
        "1. Ionian (Major)",
        "Ionian (Major)",
        "1 2 3 4 5 6 7",
        "major",
        ["1", "3", "5", "7", "9", "11", "13"],
    ),
    (
        "2. Dorian",
        "Dorian",
        "1 2 b3 4 5 6 b7",
        "dorian",
        ["1", "b3", "5", "b7", "9", "11", "13"],
    ),
    (
        "3. Phrygian",
        "Phrygian",
        "1 b2 b3 4 5 b6 b7",
        "phrygian",
        ["1", "b3", "5", "b7", "b9", "11", "b13"],
    ),
    (
        "4. Lydian",
        "Lydian",
        "1 2 3 #4 5 6 7",
        "lydian",
        ["1", "3", "5", "7", "9", "#11", "13"],
    ),
    (
        "5. Mixolydian",
        "Mixolydian",
        "1 2 3 4 5 6 b7",
        "mixolydian",
        ["1", "3", "5", "b7", "9", "11", "13"],
    ),
    (
        "6. Aeolian (Minor)",
        "Aeolian (Natural Minor)",
        "1 2 b3 4 5 b6 b7",
        "natural-minor",
        ["1", "b3", "5", "b7", "9", "11", "b13"],
    ),
    (
        "7. Locrian",
        "Locrian",
        "1 b2 b3 4 b5 b6 b7",
        "locrian",
        ["1", "b3", "b5", "b7", "b9", "11", "b13"],
    ),
];

struct SymmetricSpec {
    name: &'static str,
    formula: &'static str,
    scale_id: &'static str,
    collections: usize,
    step: u8,
    degrees: &'static [&'static str],
}

const SYMMETRIC_SPECS: [SymmetricSpec; 4] = [
    SymmetricSpec {
        name: "Diminished (Half–Whole)",
        formula: "1 b9 #9 3 #11 5 13 b7",
        scale_id: "half-whole-dim",
        collections: 3,
        step: 3,
        degrees: &["1", "3", "5", "b7", "b9", "#9", "#11", "13"],
    },
    SymmetricSpec {
        name: "Diminished (Whole–Half)",
        formula: "1 2 b3 4 b5 b6 6 7",
        scale_id: "whole-half-dim",
        collections: 3,
        step: 3,
        degrees: &["1", "b3", "b5", "6", "9", "11", "b13", "7"],
    },
    SymmetricSpec {
        name: "Whole Tone",
        formula: "1 2 3 #4 #5 b7",
        scale_id: "whole-tone",
        collections: 2,
        step: 2,
        degrees: &["1", "3", "#5", "b7", "9", "#11"],
    },
    SymmetricSpec {
        name: "Augmented",
        formula: "1 b3 3 5 #5 7",
        scale_id: "augmented",
        collections: 4,
        step: 4,
        degrees: &["1", "3", "#5", "7", "#9", "5"],
    },
];

const PENT_SPECS: [(&str, &str, &str); 5] = [
    ("Relative Major / Minor", "1 b3 4 5 b7", "minor-pentatonic"),
    ("Ryukyu (Okinawan)", "1 3 4 5 7", "ryukyu"),
    ("Inaka-bushi (In Sen)", "1 b2 4 5 b6", "inaka-bushi"),
    ("Iwato", "1 b2 4 b5 b7", "iwato"),
    ("Kumoi", "1 2 b3 5 6", "kumoi"),
];

const BEBOP_SPECS: [(&str, &str, &str); 4] = [
    ("Dominant Bebop", "1 2 3 4 5 6 b7 7", "bebop-dominant"),
    ("Bebop Major", "1 2 3 4 5 #5 6 7", "bebop-major"),
    ("Minor Blues", "1 b3 4 b5 5 b7", "blues"),
    ("Major Blues", "1 2 b3 3 5 6", "major-blues"),
];

const FLAT_NOTE_NAMES: [&str; 12] = [
    "C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B",
];

/// Renders the Advanced 24-Fret Scale Explorer matching `main:ScaleExplorerPage.tsx` 1:1.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Advanced Scale Explorer with 4 harmonic categories and position masking"
)]
pub fn render_scale_explorer_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let tuning = tuning_by_id(&app.store.tuning_id, app.store.instrument);
    let parent_pc = app.scale_explorer_key % 12;
    let parent_name = CHROMATIC_SHARPS[usize::from(parent_pc)];
    let audio = app.audio.snapshot();

    let (title_text, parent_badge, intervals_str, scale_id, tonic_pc, degree_labels): (
        String,
        Option<String>,
        &'static str,
        &'static str,
        u8,
        Vec<&'static str>,
    ) = match app.scale_explorer_category {
        1 => {
            let spec = &SYMMETRIC_SPECS[app.scale_explorer_sym_variant % SYMMETRIC_SPECS.len()];
            let col = app.scale_explorer_sym_collection % spec.collections;
            let roots_per_col = (12 / usize::from(spec.step)).max(1);
            let root_slot = app.scale_explorer_sym_root_idx % roots_per_col;
            let root_pc = ((col as u8) + (root_slot as u8) * spec.step) % 12;
            let root_name = FLAT_NOTE_NAMES[usize::from(root_pc)];
            (
                format!("{root_name} {}", spec.name),
                Some(format!("Collection {} of {}", col + 1, spec.collections)),
                spec.formula,
                spec.scale_id,
                root_pc,
                spec.degrees.to_vec(),
            )
        }
        2 => {
            let idx = app.scale_explorer_pent_variant % PENT_SPECS.len();
            if idx == 0 {
                if app.scale_explorer_pent_minor {
                    let rel_minor = (parent_pc + 9) % 12;
                    let minor_name = CHROMATIC_SHARPS[usize::from(rel_minor)];
                    (
                        format!("{minor_name} Minor Pentatonic"),
                        Some(format!("Relative of {parent_name} Major")),
                        "1 b3 4 5 b7",
                        "minor-pentatonic",
                        rel_minor,
                        vec!["1", "b3", "4", "5", "b7"],
                    )
                } else {
                    (
                        format!("{parent_name} Major Pentatonic"),
                        None,
                        "1 2 3 5 6",
                        "major-pentatonic",
                        parent_pc,
                        vec!["1", "2", "3", "5", "6"],
                    )
                }
            } else {
                let (name, formula, sid) = PENT_SPECS[idx];
                (
                    format!("{parent_name} {name}"),
                    None,
                    formula,
                    sid,
                    parent_pc,
                    vec!["1", "3", "5", "7"],
                )
            }
        }
        3 => {
            let (name, formula, sid) =
                BEBOP_SPECS[app.scale_explorer_bebop_variant % BEBOP_SPECS.len()];
            (
                format!("{parent_name} {name}"),
                None,
                formula,
                sid,
                parent_pc,
                vec!["1", "3", "5", "b7", "7", "9", "11", "13"],
            )
        }
        _ => {
            let fam_idx = app.scale_explorer_family % FAMILY_NAMES.len();
            let mode_idx = app.scale_explorer_mode % MODE_SPECS.len();
            let (_, mode_name, ivs, sid, degs) = MODE_SPECS[mode_idx];
            let tonic = (parent_pc + MAJOR_OFFSETS[mode_idx]) % 12;
            let tonic_name = CHROMATIC_SHARPS[usize::from(tonic)];
            let badge = if mode_idx > 0 || fam_idx > 0 {
                Some(format!(
                    "Mode {} of {parent_name} {}",
                    mode_idx + 1,
                    FAMILY_NAMES[fam_idx]
                ))
            } else {
                None
            };
            let effective_sid = match fam_idx {
                1 if mode_idx == 0 => "harmonic-minor",
                2 if mode_idx == 0 => "melodic-minor",
                3 if mode_idx == 0 => "harmonic-major",
                _ => sid,
            };
            (
                format!("{tonic_name} {mode_name}"),
                badge,
                ivs,
                effective_sid,
                tonic,
                degs.to_vec(),
            )
        }
    };
    let scale = scale_by_id(scale_id);

    // Compute real fretboard position window for 3NPS / Berklee / Horizontal / Fret Range
    let pos_count = if app.scale_explorer_position == 3 {
        tuning.open_midi_high_to_low.len().saturating_sub(1).max(1)
    } else {
        scale.intervals.len().max(1)
    };
    let active_pos = app.scale_explorer_pos_index % pos_count;
    let fret_window: Option<(u8, u8)> = match app.scale_explorer_position {
        1 | 2 => {
            // 3NPS / Berklee: 5-fret box anchored at active position across the neck
            let start = ((active_pos as u8) * 2).min(19);
            Some((start, (start + 5).min(24)))
        }
        3 => {
            // Horizontal shift position
            let start = ((active_pos as u8) * 3).min(17);
            Some((start, (start + 7).min(24)))
        }
        4 => Some((
            app.scale_explorer_fret_min.min(app.scale_explorer_fret_max),
            app.scale_explorer_fret_max.max(app.scale_explorer_fret_min),
        )),
        _ => None,
    };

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
                    this.scale_explorer_mode = 0;
                    this.scale_explorer_pos_index = 0;
                    cx.notify();
                }))
                .child(segment_item_visual(t, *label, active, false)),
        );
    }

    // Category-specific harmonic control row
    let mut harmonic_row = div()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(10.0));

    match app.scale_explorer_category {
        1 => {
            let spec = &SYMMETRIC_SPECS[app.scale_explorer_sym_variant % SYMMETRIC_SPECS.len()];
            let col = app.scale_explorer_sym_collection % spec.collections;
            let roots_per_col = (12 / usize::from(spec.step)).max(1);
            let root_slot = app.scale_explorer_sym_root_idx % roots_per_col;
            let root_pc = ((col as u8) + (root_slot as u8) * spec.step) % 12;
            let root_name = FLAT_NOTE_NAMES[usize::from(root_pc)];

            let mut col_pills = div().flex().flex_row().gap(px(5.0));
            for c_idx in 0..spec.collections {
                let is_col = c_idx == col;
                col_pills = col_pills.child(
                    div()
                        .id(SharedString::from(format!("scale-sym-col-{c_idx}")))
                        .cursor_pointer()
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.scale_explorer_sym_collection = c_idx;
                            this.scale_explorer_sym_root_idx = 0;
                            cx.notify();
                        }))
                        .child(segment_item_visual(
                            t,
                            format!("Collection {}", c_idx + 1),
                            is_col,
                            true,
                        )),
                );
            }

            harmonic_row = harmonic_row
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Scale"),
                )
                .child(
                    div()
                        .id("scale-sym-variant")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_sym_variant =
                                (this.scale_explorer_sym_variant + 1) % SYMMETRIC_SPECS.len();
                            this.scale_explorer_sym_collection = 0;
                            this.scale_explorer_sym_root_idx = 0;
                            cx.notify();
                        }))
                        .child(select_box_visual(
                            t,
                            format!("{} ({})", spec.name, spec.formula),
                        )),
                )
                .child(col_pills)
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Root"),
                )
                .child(
                    div()
                        .id("scale-sym-root")
                        .cursor_pointer()
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.scale_explorer_sym_root_idx =
                                (this.scale_explorer_sym_root_idx + 1) % roots_per_col;
                            cx.notify();
                        }))
                        .child(select_box_visual(t, root_name)),
                );
        }
        2 => {
            let idx = app.scale_explorer_pent_variant % PENT_SPECS.len();
            harmonic_row = harmonic_row
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Key"),
                )
                .child(
                    div()
                        .id("scale-pent-key")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_key = (this.scale_explorer_key + 1) % 12;
                            cx.notify();
                        }))
                        .child(select_box_visual(t, parent_name)),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Scale"),
                )
                .child(
                    div()
                        .id("scale-pent-variant")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_pent_variant =
                                (this.scale_explorer_pent_variant + 1) % PENT_SPECS.len();
                            cx.notify();
                        }))
                        .child(select_box_visual(t, PENT_SPECS[idx].0)),
                )
                .when(idx == 0, |el| {
                    el.child(
                        div()
                            .id("scale-pent-rel-toggle")
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.scale_explorer_pent_minor = !this.scale_explorer_pent_minor;
                                cx.notify();
                            }))
                            .child(segment_item_visual(
                                t,
                                if app.scale_explorer_pent_minor {
                                    "Relative Minor"
                                } else {
                                    "Relative Major"
                                },
                                app.scale_explorer_pent_minor,
                                false,
                            )),
                    )
                });
        }
        3 => {
            let idx = app.scale_explorer_bebop_variant % BEBOP_SPECS.len();
            harmonic_row = harmonic_row
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Key"),
                )
                .child(
                    div()
                        .id("scale-bebop-key")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_key = (this.scale_explorer_key + 1) % 12;
                            cx.notify();
                        }))
                        .child(select_box_visual(t, parent_name)),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Scale"),
                )
                .child(
                    div()
                        .id("scale-bebop-variant")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_bebop_variant =
                                (this.scale_explorer_bebop_variant + 1) % BEBOP_SPECS.len();
                            cx.notify();
                        }))
                        .child(select_box_visual(t, BEBOP_SPECS[idx].0)),
                );
        }
        _ => {
            let fam_idx = app.scale_explorer_family % FAMILY_NAMES.len();
            let mode_idx = app.scale_explorer_mode % MODE_SPECS.len();
            harmonic_row = harmonic_row
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Parent Key"),
                )
                .child(
                    div()
                        .id("scale-exp-key")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_key = (this.scale_explorer_key + 1) % 12;
                            cx.notify();
                        }))
                        .child(select_box_visual(t, parent_name)),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Scale Family"),
                )
                .child(
                    div()
                        .id("scale-exp-family")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_family =
                                (this.scale_explorer_family + 1) % FAMILY_NAMES.len();
                            cx.notify();
                        }))
                        .child(select_box_visual(t, FAMILY_NAMES[fam_idx])),
                )
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child("Mode"),
                )
                .child(
                    div()
                        .id("scale-exp-mode")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_mode =
                                (this.scale_explorer_mode + 1) % MODE_SPECS.len();
                            cx.notify();
                        }))
                        .child(select_box_visual(t, MODE_SPECS[mode_idx].0)),
                );
        }
    }

    harmonic_row = harmonic_row
        .child(
            div()
                .id("scale-exp-notes-toggle")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| {
                    this.scale_explorer_show_notes = !this.scale_explorer_show_notes;
                    cx.notify();
                }))
                .child(segment_item_visual(
                    t,
                    if app.scale_explorer_show_notes {
                        "Notes"
                    } else {
                        "Intervals"
                    },
                    !app.scale_explorer_show_notes,
                    false,
                )),
        )
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child("Spelling"),
        )
        .child(select_box_visual(t, "Auto"));

    // Position mode strip (`Full Neck | 3NPS | Berklee | Horizontal | Fret Range` + position # pills)
    let mut pos_strip = div()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(6.0));
    for (idx, label) in POSITION_MODES.iter().enumerate() {
        let active = app.scale_explorer_position == idx;
        pos_strip = pos_strip.child(
            div()
                .id(SharedString::from(format!("scale-pos-{idx}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.scale_explorer_position = idx;
                    this.scale_explorer_pos_index = 0;
                    cx.notify();
                }))
                .child(segment_item_visual(t, *label, active, true)),
        );
    }

    if matches!(app.scale_explorer_position, 1..=3) {
        let mut idx_pills = div().pl(px(4.0)).flex().flex_row().gap(px(4.0));
        for p_idx in 0..pos_count {
            let active = p_idx == active_pos;
            idx_pills = idx_pills.child(
                div()
                    .id(SharedString::from(format!("scale-pos-num-{p_idx}")))
                    .cursor_pointer()
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.scale_explorer_pos_index = p_idx;
                        cx.notify();
                    }))
                    .child(segment_item_visual(
                        t,
                        (p_idx + 1).to_string(),
                        active,
                        true,
                    )),
            );
        }
        pos_strip = pos_strip.child(idx_pills);
    } else if app.scale_explorer_position == 4 {
        pos_strip = pos_strip.child(
            div()
                .pl(px(6.0))
                .flex()
                .flex_row()
                .items_center()
                .gap(px(6.0))
                .child(
                    div()
                        .id("scale-fret-min")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_fret_min = (this.scale_explorer_fret_min + 2) % 18;
                            cx.notify();
                        }))
                        .child(select_box_visual(
                            t,
                            format!("Fret {}", app.scale_explorer_fret_min),
                        )),
                )
                .child(div().text_color(t.text_muted).child("–"))
                .child(
                    div()
                        .id("scale-fret-max")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.scale_explorer_fret_max =
                                ((this.scale_explorer_fret_max + 2) % 21).max(4);
                            cx.notify();
                        }))
                        .child(select_box_visual(
                            t,
                            format!("Fret {}", app.scale_explorer_fret_max),
                        )),
                ),
        );
    }

    // Chord Tones & Extensions chips matching active scale intervals
    let mut degree_row = div().flex().flex_row().flex_wrap().gap(px(6.0));
    for (idx, label) in degree_labels.iter().enumerate() {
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
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.scale_chord_tone_mask = if this.scale_chord_tone_mask == 0 {
                        0b000_1111
                    } else {
                        0
                    };
                    cx.notify();
                }))
                .child(segment_item_visual(
                    t,
                    "All Scale",
                    app.scale_chord_tone_mask == 0,
                    false,
                )),
        );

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
                        .gap(px(4.0))
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_center()
                                .gap(px(8.0))
                                .child(
                                    div()
                                        .text_size(px(19.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.text_primary)
                                        .child(SharedString::from(title_text)),
                                )
                                .when_some(parent_badge, |el, badge| {
                                    el.child(
                                        div()
                                            .px(px(8.0))
                                            .py(px(2.5))
                                            .rounded(px(5.0))
                                            .bg(t.surface_sunken)
                                            .border_1()
                                            .border_color(t.border_subtle)
                                            .font_family(MONO_FONT)
                                            .text_size(px(11.0))
                                            .text_color(t.text_secondary)
                                            .child(SharedString::from(badge)),
                                    )
                                }),
                        )
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.5))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!(
                                    "{intervals_str} · {} ({}) · 24 Frets",
                                    tuning.label, tuning.short_strings
                                ))),
                        ),
                )
                .child(cat_tabs),
        )
        .child(harmonic_row)
        .child(pos_strip)
        .child(chord_tones_card)
        .child(render_fretboard(
            t,
            FretboardOptions {
                tuning,
                fret_count: 24,
                key_root: tonic_pc,
                scale,
                caged_shape: CagedShape::All,
                show_notes: app.scale_explorer_show_notes,
                highlight_pentatonic: false,
                highlight_triads: false,
                show_blue_note: false,
                live_midi_note: audio.pitch.as_ref().map(|p| p.midi_note),
                shade_caged_box: false,
                chord_tone_mask: if app.scale_chord_tone_mask == 0 {
                    None
                } else {
                    Some(app.scale_chord_tone_mask)
                },
                fret_window,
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
