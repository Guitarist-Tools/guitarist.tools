//! High-DPI Studio Precision Guitar & Bass Fretboard component matching `Tools` & `Scale Explorer` 1:1.

use gpui::{Div, FontWeight, SharedString, div, prelude::*, px, rgb, rgba};
use guitarist_core::music::{TuningPreset, fret_midi, spell_note};
use guitarist_core::scales::{CagedShape, ScaleDef, interval_label, is_fret_in_caged_box};

use crate::theme::ThemeTokens;

/// Display configuration for the Studio Precision interactive fretboard.
#[derive(Debug, Clone, Copy)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "Independent display overlay toggles matching FretboardExplorer UI controls"
)]
pub struct FretboardOptions<'a> {
    pub tuning: &'a TuningPreset,
    pub fret_count: u8,
    pub key_root: u8,
    pub scale: &'a ScaleDef,
    pub caged_shape: CagedShape,
    pub show_notes: bool,
    pub highlight_pentatonic: bool,
    pub highlight_triads: bool,
    pub show_blue_note: bool,
    pub live_midi_note: Option<i32>,
    pub shade_caged_box: bool,
    /// Optional 7- or 8-bit chord-tone highlight mask (`bit 0=1, 1=3, 2=5, 3=7, 4=9, 5=11, 6=13`)
    /// used by Scale Explorer to render filled indigo circles for active chord tones & extensions.
    pub chord_tone_mask: Option<u8>,
    /// Optional explicit fret window `(min_fret, max_fret)` for 3NPS / Berklee / Horizontal / Fret Range masking.
    pub fret_window: Option<(u8, u8)>,
}

const SINGLE_INLAYS: [u8; 8] = [3, 5, 7, 9, 15, 17, 19, 21];
const DOUBLE_INLAYS: [u8; 2] = [12, 24];

/// Renders the full horizontal Studio Precision fretboard neck with inlays, nut, strings,
/// scale/pentatonic/root/triad/blue-note pills, CAGED box shading, and live pitch highlight.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI multi-string fretboard renderer with CAGED and fret-window overlays"
)]
pub fn render_fretboard(t: &ThemeTokens, opts: FretboardOptions<'_>) -> Div {
    let frets = opts.fret_count.clamp(15, 24);
    let strings = opts.tuning.open_midi_high_to_low.len();
    let row_height = 28.0_f32;

    let mut neck_rows = div()
        .relative()
        .w_full()
        .bg(t.fretboard_wood)
        .border_1()
        .border_color(t.border_subtle)
        .rounded(px(6.0))
        .py(px(8.0))
        .px(px(4.0))
        .flex()
        .flex_col();

    for s_idx in 0..strings {
        let string_thickness = 1.0 + (s_idx as f32 / (strings.max(2) - 1) as f32) * 1.4;
        let mut row = div()
            .relative()
            .w_full()
            .h(px(row_height))
            .flex()
            .flex_row()
            .items_center();

        // Continuous horizontal string line spanning all frets
        row = row.child(
            div()
                .absolute()
                .left(px(0.0))
                .right(px(0.0))
                .top(px((row_height - string_thickness) * 0.5))
                .h(px(string_thickness))
                .bg(t.fretboard_string),
        );

        for fret in 0..=frets {
            let in_box = if let Some((min_f, max_f)) = opts.fret_window {
                fret >= min_f && fret <= max_f
            } else {
                is_fret_in_caged_box(fret, opts.key_root, opts.caged_shape)
            };
            let is_nut = fret == 0;
            let show_single_inlay = s_idx == strings / 2 && SINGLE_INLAYS.contains(&fret);
            let show_double_inlay =
                (s_idx == 1 || s_idx == strings.saturating_sub(2)) && DOUBLE_INLAYS.contains(&fret);

            let should_shade = if opts.fret_window.is_some() {
                in_box
            } else {
                opts.shade_caged_box && in_box && opts.caged_shape != CagedShape::All
            };
            let cell_bg: gpui::Hsla = if should_shade {
                rgba(0x7a85_ff14).into()
            } else {
                rgba(0x0000_0000).into()
            };

            let mut cell = div()
                .relative()
                .flex_1()
                .h_full()
                .bg(cell_bg)
                .flex()
                .items_center()
                .justify_center()
                .when(is_nut, |el| el.border_r_2().border_color(t.fretboard_nut))
                .when(!is_nut, |el| el.border_r_1().border_color(t.fretboard_wire));

            if show_single_inlay || show_double_inlay {
                cell = cell.child(
                    div()
                        .absolute()
                        .size(px(7.0))
                        .rounded(px(3.5))
                        .bg(t.fretboard_inlay),
                );
            }

            if let Some(midi) = fret_midi(opts.tuning, s_idx, fret)
                && in_box
                && let Some(pill) = render_note_marker(t, midi, opts)
            {
                cell = cell.child(pill);
            }

            row = row.child(cell);
        }

        neck_rows = neck_rows.child(row);
    }

    // Fret numbers footer row (`0 1 2 ... 24`)
    let mut fret_nums = div().w_full().flex().flex_row().px(px(4.0)).pt(px(6.0));
    for fret in 0..=frets {
        let in_window = opts
            .fret_window
            .is_some_and(|(min_f, max_f)| fret >= min_f && fret <= max_f);
        fret_nums = fret_nums.child(
            div()
                .flex_1()
                .flex()
                .justify_center()
                .font_family("JetBrains Mono")
                .text_size(px(10.0))
                .text_color(if in_window {
                    t.accent_primary
                } else {
                    t.text_muted
                })
                .child(SharedString::from(fret.to_string())),
        );
    }

    // Legend footer (`1`, `Chord Tones & Extensions`, `All Scale` for Scale Explorer; `Root`, `Scale Note`, `Pentatonic` otherwise)
    let legend = if opts.chord_tone_mask.is_some() {
        div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(16.0))
            .pt(px(10.0))
            .child(legend_dot(t, t.accent_primary, t.text_primary, "1"))
            .child(legend_dot(
                t,
                t.accent_primary,
                t.accent_primary,
                "Chord Tones & Extensions",
            ))
            .child(legend_dot(
                t,
                t.fretboard_scale_bg,
                t.border_strong,
                "All Scale",
            ))
    } else {
        div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(16.0))
            .pt(px(10.0))
            .child(legend_dot(t, t.accent_primary, t.accent_primary, "Root"))
            .child(legend_dot(
                t,
                t.fretboard_scale_bg,
                t.border_strong,
                "Scale Note",
            ))
            .when(opts.highlight_pentatonic, |el| {
                el.child(legend_dot(
                    t,
                    t.fretboard_scale_bg,
                    t.accent_primary,
                    "Pentatonic",
                ))
            })
            .when(opts.show_blue_note, |el| {
                el.child(legend_dot(t, t.status_info, t.status_info, "b5 Blue Note"))
            })
    };

    div()
        .w_full()
        .flex()
        .flex_col()
        .child(neck_rows)
        .child(fret_nums)
        .child(legend)
}

fn render_note_marker(t: &ThemeTokens, midi: u8, opts: FretboardOptions<'_>) -> Option<Div> {
    let pc = midi % 12;
    let rel = (pc + 12 - (opts.key_root % 12)) % 12;
    let is_root = rel == 0;
    let is_blue = opts.show_blue_note && opts.scale.blue_note == Some(rel);
    let in_scale = opts.scale.intervals.contains(&rel);
    let is_live = opts.live_midi_note == Some(i32::from(midi));

    if !in_scale && !is_blue && !is_live {
        return None;
    }

    let in_pent = opts.highlight_pentatonic && opts.scale.pentatonic_subset.contains(&rel);
    let in_triad = opts.highlight_triads && opts.scale.triad_intervals.contains(&rel);
    // Map scale degree index (0..7) to chord-tone mask bit (`1->0, 3->2, 5->4, 7->6, 9->1, 11->3, 13->5`)
    let is_selected_chord_tone = opts.chord_tone_mask.is_some_and(|mask| {
        opts.scale
            .intervals
            .iter()
            .position(|&iv| iv == rel)
            .is_some_and(|deg_idx| {
                let bit = match deg_idx {
                    0 => 0, // 1
                    2 => 1, // 3
                    4 => 2, // 5
                    6 => 3, // 7
                    1 => 4, // 9
                    3 => 5, // 11
                    5 => 6, // 13
                    _ => 7,
                };
                bit < 7 && (mask & (1u8 << bit)) != 0
            })
    });

    let label = if opts.show_notes {
        spell_note(pc, opts.key_root)
    } else if rel == 0 && opts.chord_tone_mask.is_some() {
        "1"
    } else {
        interval_label(rel)
    };

    let (bg, border, text_color) = if is_live {
        (t.status_success, t.status_success, rgb(0x0009_090b).into())
    } else if is_root {
        let ring = if opts.chord_tone_mask.is_some() {
            t.text_primary
        } else {
            t.accent_primary
        };
        (t.accent_primary, ring, t.accent_contrast)
    } else if is_selected_chord_tone {
        (t.accent_primary, t.accent_primary, t.accent_contrast)
    } else if is_blue {
        (t.status_info, t.status_info, rgb(0x0009_090b).into())
    } else if in_triad && opts.chord_tone_mask.is_none() {
        (t.fretboard_scale_bg, t.text_primary, t.text_primary)
    } else if in_pent {
        (t.fretboard_scale_bg, t.accent_primary, t.text_primary)
    } else {
        (t.fretboard_scale_bg, t.border_strong, t.text_secondary)
    };

    let border_w = if (is_root && opts.chord_tone_mask.is_some())
        || in_pent
        || (in_triad && opts.chord_tone_mask.is_none())
        || is_live
    {
        2.0
    } else {
        1.0
    };

    Some(
        div()
            .size(px(23.0))
            .rounded(px(11.5))
            .bg(bg)
            .border(px(border_w))
            .border_color(border)
            .flex()
            .items_center()
            .justify_center()
            .font_family("JetBrains Mono")
            .text_size(px(10.0))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(text_color)
            .child(label),
    )
}

fn legend_dot(t: &ThemeTokens, bg: gpui::Hsla, border: gpui::Hsla, label: &'static str) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(6.0))
        .child(
            div()
                .size(px(11.0))
                .rounded(px(5.5))
                .bg(bg)
                .border(px(1.5))
                .border_color(border),
        )
        .child(
            div()
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child(label),
        )
}
