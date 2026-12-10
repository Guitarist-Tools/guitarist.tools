//! Dedicated interactive Exercise drill renderers matching `main` 1:1:
//! - Open Chords & Barre Chords Progression Drill (with 4-fret chord box fretboard)
//! - Bend Intonation Drill (Regular/Unison/Curve modes, interval chips, bend fretboard, live cent meter)
//! - CAGED Shapes & Scale Heatmap Drill (Metronome Deck + 5-shape CAGED stepper + box fretboard)
//! - Strumming Patterns, Call & Response, and Legato Practice drills.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px, rgb, rgba};
use guitarist_core::music::{CHROMATIC_SHARPS, tuning_by_id};
use guitarist_core::scales::{CagedShape, scale_by_id};

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    accent_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual, select_box_visual,
    slider_bar_visual,
};
use crate::components::fretboard::{FretboardOptions, render_fretboard};
use crate::theme::{MONO_FONT, ThemeTokens, panel_card};

struct ChordDiagSpec {
    symbol: &'static str,
    notes: &'static str,
    /// Frets from high e (0) to low E (5): `None` = muted, `Some(0)` = open, `Some(n)` = fretted.
    frets_hi_to_lo: [Option<(u8, &'static str)>; 6],
}

const OPEN_CHORD_PROGS: [(&str, &[ChordDiagSpec]); 3] = [
    (
        "1. G – D – Em – C · I – V – vi – IV (Pop / Rock)",
        &[
            ChordDiagSpec {
                symbol: "G",
                notes: "D · G · B",
                frets_hi_to_lo: [
                    Some((3, "G")),
                    Some((0, "B")),
                    Some((0, "G")),
                    Some((0, "D")),
                    Some((2, "B")),
                    Some((3, "G")),
                ],
            },
            ChordDiagSpec {
                symbol: "D",
                notes: "D · F# · A",
                frets_hi_to_lo: [
                    Some((2, "F#")),
                    Some((3, "D")),
                    Some((2, "A")),
                    Some((0, "D")),
                    None,
                    None,
                ],
            },
            ChordDiagSpec {
                symbol: "Em",
                notes: "E · G · B",
                frets_hi_to_lo: [
                    Some((0, "E")),
                    Some((0, "B")),
                    Some((0, "G")),
                    Some((2, "E")),
                    Some((2, "B")),
                    Some((0, "E")),
                ],
            },
            ChordDiagSpec {
                symbol: "C",
                notes: "C · E · G",
                frets_hi_to_lo: [
                    Some((0, "E")),
                    Some((1, "C")),
                    Some((0, "G")),
                    Some((2, "E")),
                    Some((3, "C")),
                    None,
                ],
            },
        ],
    ),
    (
        "2. Am – F – C – G · vi – IV – I – V (Ballad)",
        &[
            ChordDiagSpec {
                symbol: "Am",
                notes: "A · C · E",
                frets_hi_to_lo: [
                    Some((0, "E")),
                    Some((1, "C")),
                    Some((2, "A")),
                    Some((2, "E")),
                    Some((0, "A")),
                    None,
                ],
            },
            ChordDiagSpec {
                symbol: "Fmaj7",
                notes: "F · A · C · E",
                frets_hi_to_lo: [
                    Some((0, "E")),
                    Some((1, "C")),
                    Some((2, "A")),
                    Some((3, "F")),
                    None,
                    None,
                ],
            },
            ChordDiagSpec {
                symbol: "C",
                notes: "C · E · G",
                frets_hi_to_lo: [
                    Some((0, "E")),
                    Some((1, "C")),
                    Some((0, "G")),
                    Some((2, "E")),
                    Some((3, "C")),
                    None,
                ],
            },
            ChordDiagSpec {
                symbol: "G",
                notes: "D · G · B",
                frets_hi_to_lo: [
                    Some((3, "G")),
                    Some((0, "B")),
                    Some((0, "G")),
                    Some((0, "D")),
                    Some((2, "B")),
                    Some((3, "G")),
                ],
            },
        ],
    ),
    (
        "3. Em – C – G – D · Rock Anthems",
        &[
            ChordDiagSpec {
                symbol: "Em",
                notes: "E · G · B",
                frets_hi_to_lo: [
                    Some((0, "E")),
                    Some((0, "B")),
                    Some((0, "G")),
                    Some((2, "E")),
                    Some((2, "B")),
                    Some((0, "E")),
                ],
            },
            ChordDiagSpec {
                symbol: "C",
                notes: "C · E · G",
                frets_hi_to_lo: [
                    Some((0, "E")),
                    Some((1, "C")),
                    Some((0, "G")),
                    Some((2, "E")),
                    Some((3, "C")),
                    None,
                ],
            },
            ChordDiagSpec {
                symbol: "G",
                notes: "D · G · B",
                frets_hi_to_lo: [
                    Some((3, "G")),
                    Some((0, "B")),
                    Some((0, "G")),
                    Some((0, "D")),
                    Some((2, "B")),
                    Some((3, "G")),
                ],
            },
            ChordDiagSpec {
                symbol: "D",
                notes: "D · F# · A",
                frets_hi_to_lo: [
                    Some((2, "F#")),
                    Some((3, "D")),
                    Some((2, "A")),
                    Some((0, "D")),
                    None,
                    None,
                ],
            },
        ],
    ),
];

const BARRE_CHORD_PROGS: [(&str, &[ChordDiagSpec]); 1] = [(
    "1. F – C – Dm – Bb · I – V – vi – IV (Pop / Rock)",
    &[
        ChordDiagSpec {
            symbol: "F",
            notes: "C · F · A",
            frets_hi_to_lo: [
                Some((1, "F")),
                Some((1, "C")),
                Some((2, "A")),
                Some((3, "F")),
                Some((3, "C")),
                Some((1, "F")),
            ],
        },
        ChordDiagSpec {
            symbol: "C",
            notes: "C · E · G",
            frets_hi_to_lo: [
                Some((3, "G")),
                Some((5, "E")),
                Some((5, "C")),
                Some((5, "G")),
                Some((3, "C")),
                None,
            ],
        },
        ChordDiagSpec {
            symbol: "Dm",
            notes: "D · F · A",
            frets_hi_to_lo: [
                Some((5, "A")),
                Some((6, "F")),
                Some((7, "D")),
                Some((7, "A")),
                Some((5, "D")),
                None,
            ],
        },
        ChordDiagSpec {
            symbol: "Bb",
            notes: "Bb · D · F",
            frets_hi_to_lo: [
                Some((1, "F")),
                Some((3, "D")),
                Some((3, "Bb")),
                Some((3, "F")),
                Some((1, "Bb")),
                None,
            ],
        },
    ],
)];

/// Reusable 4-fret horizontal open/barre chord diagram fretboard shared with Strumming Patterns.
pub fn render_chord_box_only(t: &ThemeTokens, is_barre: bool, step_idx: usize) -> Div {
    let progs: &[(&str, &[ChordDiagSpec])] = if is_barre {
        &BARRE_CHORD_PROGS
    } else {
        &OPEN_CHORD_PROGS
    };
    let chords = progs[0].1;
    render_chord_diagram_box(t, &chords[step_idx % chords.len()], is_barre)
}

fn render_chord_diagram_box(t: &ThemeTokens, current: &ChordDiagSpec, is_barre: bool) -> Div {
    let string_names = ["e", "B", "G", "D", "A", "E"];
    let mut diagram_rows = div()
        .w_full()
        .p(px(14.0))
        .rounded(px(8.0))
        .bg(t.fretboard_wood)
        .border_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_col()
        .gap(px(4.0));

    let hdr_labels = if is_barre {
        ["1FR", "1", "2", "3", "4"]
    } else {
        ["OPEN", "1", "2", "3", "4"]
    };
    let mut fret_hdr = div()
        .w_full()
        .flex()
        .flex_row()
        .pb(px(4.0))
        .child(div().w(px(36.0)));
    for label in hdr_labels {
        fret_hdr = fret_hdr.child(
            div()
                .flex_1()
                .flex()
                .justify_center()
                .font_family(MONO_FONT)
                .text_size(px(11.0))
                .text_color(t.text_muted)
                .child(label),
        );
    }
    diagram_rows = diagram_rows.child(fret_hdr);

    for (s_idx, s_name) in string_names.iter().enumerate() {
        let entry = current.frets_hi_to_lo[s_idx];
        let thickness = 1.0 + (s_idx as f32 / 5.0) * 1.4;
        let mut s_row = div()
            .relative()
            .w_full()
            .h(px(36.0))
            .flex()
            .flex_row()
            .items_center()
            .child(
                div()
                    .w(px(36.0))
                    .flex()
                    .justify_center()
                    .font_family(MONO_FONT)
                    .text_size(px(12.0))
                    .text_color(t.text_muted)
                    .child(*s_name),
            )
            .child(
                div()
                    .absolute()
                    .left(px(36.0))
                    .right(px(0.0))
                    .top(px((36.0 - thickness) * 0.5))
                    .h(px(thickness))
                    .bg(t.fretboard_string),
            );

        for fret in 0..=4u8 {
            let is_nut = fret == 0;
            let is_barre_col = is_barre && fret == 1;
            let mut cell = div()
                .relative()
                .flex_1()
                .h_full()
                .flex()
                .items_center()
                .justify_center()
                .when(is_nut && !is_barre, |el| {
                    el.border_r_2().border_color(t.fretboard_nut)
                })
                .when(is_nut && is_barre, |el| {
                    el.border_r_1().border_color(t.fretboard_wire)
                })
                .when(!is_nut, |el| el.border_r_1().border_color(t.fretboard_wire));

            if is_barre_col {
                cell = cell.child(
                    div()
                        .absolute()
                        .top(px(0.0))
                        .bottom(px(0.0))
                        .w(px(22.0))
                        .bg(rgba(0x818c_f824))
                        .border_l_1()
                        .border_r_1()
                        .border_color(rgba(0x818c_f866)),
                );
            }

            if let Some((f, note_name)) = entry
                && f == fret
            {
                cell = cell.child(
                    div()
                        .size(px(26.0))
                        .rounded(px(13.0))
                        .bg(if fret == 0 {
                            t.surface_panel
                        } else {
                            t.accent_soft
                        })
                        .border_2()
                        .border_color(t.accent_primary)
                        .flex()
                        .items_center()
                        .justify_center()
                        .font_family(MONO_FONT)
                        .text_size(px(11.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(t.text_primary)
                        .child(note_name),
                );
            }
            s_row = s_row.child(cell);
        }
        diagram_rows = diagram_rows.child(s_row);
    }

    let footer_text = if is_barre {
        format!("Barre Fret 1 · Notes: {}", current.notes)
    } else {
        format!("Notes: {}", current.notes)
    };
    diagram_rows.child(
        div()
            .pt(px(8.0))
            .w_full()
            .flex()
            .justify_center()
            .font_family(MONO_FONT)
            .text_size(px(12.0))
            .text_color(t.text_secondary)
            .child(SharedString::from(footer_text)),
    )
}

/// Renders the dedicated Open Chords / Barre Chords Progression Drill matching `main:OpenChordProgressionsDrill.tsx`.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Open/Barre Chords progression drill with 4-fret interactive fretboard"
)]
pub fn render_open_chords_drill(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
    is_barre: bool,
) -> Div {
    let progs: &[(&str, &[ChordDiagSpec])] = if is_barre {
        &BARRE_CHORD_PROGS
    } else {
        &OPEN_CHORD_PROGS
    };
    let prog_idx = app.open_chords_prog_idx % progs.len();
    let (prog_title, chords) = progs[prog_idx];
    let step_idx = app.open_chords_step_idx % chords.len();
    let current = &chords[step_idx];
    let next = &chords[(step_idx + 1) % chords.len()];
    let bpm = app.metronome_bpm;

    // Progression pills (`G -> D -> Em -> C`)
    let mut prog_row = div()
        .flex()
        .flex_row()
        .items_center()
        .justify_center()
        .gap(px(8.0));
    for (idx, ch) in chords.iter().enumerate() {
        let active = idx == step_idx;
        if idx > 0 {
            prog_row = prog_row.child(
                div()
                    .text_size(px(12.0))
                    .text_color(t.text_muted)
                    .child("→"),
            );
        }
        prog_row = prog_row.child(
            div()
                .id(SharedString::from(format!("oc-step-{idx}")))
                .px(px(14.0))
                .py(px(5.0))
                .rounded(px(999.0))
                .bg(if active {
                    t.accent_soft
                } else {
                    t.surface_elevated
                })
                .border_1()
                .border_color(if active {
                    t.accent_primary
                } else {
                    t.border_subtle
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.open_chords_step_idx = idx;
                    cx.notify();
                }))
                .text_size(px(13.0))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(t.text_primary)
                .child(ch.symbol),
        );
    }

    // 4-fret horizontal open/barre chord diagram fretboard
    let diagram_rows = render_chord_diagram_box(t, current, is_barre);

    // Beat dots
    let mut beat_dots = div().flex().flex_row().justify_center().gap(px(8.0));
    for b in 0..4usize {
        let lit = app.metronome_playing && (app.metronome_beat % 4) == b;
        beat_dots = beat_dots.child(div().size(px(8.0)).rounded(px(4.0)).bg(if lit {
            t.accent_primary
        } else {
            t.border_strong
        }));
    }

    panel_card(t)
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .id("oc-prog-select")
                .w(px(380.0))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.open_chords_prog_idx = (this.open_chords_prog_idx + 1) % progs.len();
                    this.open_chords_step_idx = 0;
                    cx.notify();
                }))
                .child(select_box_visual(t, prog_title)),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("oc-start-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_metronome(cx)))
                        .child(primary_btn_visual(
                            t,
                            if app.metronome_playing {
                                "■  Stop"
                            } else {
                                "▷  Start"
                            },
                        )),
                )
                .child(
                    div()
                        .h(px(32.0))
                        .px(px(6.0))
                        .rounded(px(6.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(
                            div()
                                .id("oc-bpm-dec")
                                .cursor_pointer()
                                .px(px(4.0))
                                .text_color(t.text_secondary)
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-2, cx)))
                                .child("−"),
                        )
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(12.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(format!("{bpm} BPM"))),
                        )
                        .child(
                            div()
                                .id("oc-bpm-inc")
                                .cursor_pointer()
                                .px(px(4.0))
                                .text_color(t.text_secondary)
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(2, cx)))
                                .child("+"),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(3.0))
                        .p(px(2.0))
                        .rounded(px(6.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .child(
                            div()
                                .id("oc-beats-1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.open_chords_beats_per_chord = 1;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "1b",
                                    app.open_chords_beats_per_chord == 1,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("oc-beats-2")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.open_chords_beats_per_chord = 2;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "2b",
                                    app.open_chords_beats_per_chord == 2,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("oc-beats-4")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.open_chords_beats_per_chord = 4;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "4b",
                                    app.open_chords_beats_per_chord == 4,
                                    false,
                                )),
                        ),
                )
                .child(secondary_btn_visual(t, "↗  Auto Speed"))
                .child(secondary_btn_visual(t, "↗  Ramp ▾")),
        )
        .child(
            div()
                .w_full()
                .py(px(12.0))
                .flex()
                .flex_col()
                .items_center()
                .gap(px(10.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_baseline()
                        .gap(px(12.0))
                        .child(
                            div()
                                .text_size(px(46.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(current.symbol),
                        )
                        .child(
                            div()
                                .text_size(px(13.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!("Next: {}", next.symbol))),
                        ),
                )
                .child(prog_row)
                .child(beat_dots),
        )
        .child(diagram_rows)
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_muted)
                .child(if is_barre {
                    "•  Press Start to play barre chords in beat with the metronome"
                } else {
                    "•  Press Start to play open chords in beat with the metronome"
                }),
        )
}

const BEND_MODES: [&str; 3] = ["Regular Bend", "Unison Bend", "Bend Curve"];
const BEND_INTERVALS: [(&str, &str, u16); 6] = [
    ("¼ Bend +50¢", "QUARTER BEND (+50¢)", 50),
    ("½ Bend +100¢", "HALF-STEP BEND (+100¢)", 100),
    ("Full Bend +200¢", "FULL BEND (+200¢)", 200),
    ("1½ Bend +300¢", "1½-STEP BEND (+300¢)", 300),
    ("2-Step Bend +400¢", "2-STEP BEND (+400¢)", 400),
    ("Random Mix", "FULL BEND (+200¢)", 200),
];
const BEND_STRINGS: [&str; 5] = ["All Strings", "e (1)", "B (2)", "G (3)", "D (4)"];

/// Renders the dedicated Bend Intonation Drill matching `main:BendingDrill.tsx` 1:1.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Bend Intonation drill with mode tabs, bend fretboard, and cent meter"
)]
pub fn render_bend_intonation_drill(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let audio = app.audio.snapshot();
    let iv_idx = app.bend_interval_idx % BEND_INTERVALS.len();
    let (_, iv_upper, target_cents) = BEND_INTERVALS[iv_idx];

    let mut mode_bar = div()
        .flex()
        .flex_row()
        .gap(px(4.0))
        .p(px(3.0))
        .rounded(px(7.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle);
    for (idx, label) in BEND_MODES.iter().enumerate() {
        let active = app.bend_mode_idx == idx;
        mode_bar = mode_bar.child(
            div()
                .id(SharedString::from(format!("bend-mode-{idx}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.bend_mode_idx = idx;
                    cx.notify();
                }))
                .child(segment_item_visual(t, *label, active, false)),
        );
    }

    let mut interval_row = div().flex().flex_row().flex_wrap().gap(px(6.0));
    for (idx, (label, _, _)) in BEND_INTERVALS.iter().enumerate() {
        let active = idx == iv_idx;
        interval_row = interval_row.child(
            div()
                .id(SharedString::from(format!("bend-iv-{idx}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.bend_interval_idx = idx;
                    cx.notify();
                }))
                .child(segment_item_visual(t, *label, active, false)),
        );
    }

    let mut string_row = div()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(6.0));
    for (idx, label) in BEND_STRINGS.iter().enumerate() {
        let active = app.bend_string_filter == idx;
        string_row = string_row.child(
            div()
                .id(SharedString::from(format!("bend-str-{idx}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.bend_string_filter = idx;
                    cx.notify();
                }))
                .child(segment_item_visual(t, *label, active, false)),
        );
    }
    string_row = string_row
        .child(
            div()
                .pl(px(6.0))
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child("Tolerance"),
        )
        .child(select_box_visual(t, "Standard (±15¢)"))
        .child(segment_item_visual(t, "Auto-Next", true, false));

    let controls_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(div().flex().flex_row().child(mode_bar))
        .child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("bend-listen-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_live_audio(cx)))
                        .child(if audio.running {
                            primary_btn_visual(t, "■  Stop Listening")
                        } else {
                            secondary_btn_visual(t, "🎙  Start Listening")
                        }),
                )
                .child(secondary_btn_visual(t, "🔊  Hear Target"))
                .child(secondary_btn_visual(t, "⫼  Target Drone"))
                .child(
                    div()
                        .id("bend-next-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.bend_target_idx = (this.bend_target_idx + 1) % 4;
                            cx.notify();
                        }))
                        .child(secondary_btn_visual(t, "▸|  Next")),
                ),
        )
        .child(interval_row)
        .child(string_row)
        .child(
            div()
                .px(px(10.0))
                .py(px(5.0))
                .rounded(px(6.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(t.border_subtle)
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child(if audio.running {
                    "Listening — bend string smoothly to target pitch"
                } else {
                    "Audio idle — click Start Listening to track bends"
                }),
        );

    let mode_idx = app.bend_mode_idx % 3;
    let (
        eyebrow_prefix,
        src_lbl,
        dst_lbl,
        target_str,
        target_fret,
        hold_note,
        base_fret,
        fret_span,
        tip_text,
    ) = match mode_idx {
        1 => (
            "UNISON DOUBLE-STOP BEND",
            "Hold G-7 + Bend D-10",
            "D4",
            3usize,
            10u8,
            Some((2usize, 7u8)),
            5u8,
            8u8,
            "Strike G-7 and D-10 together. Push the D string up full bend until the acoustic beat wobble completely disappears.",
        ),
        2 => (
            "BEND CURVE",
            "Bend G-14 (A4)",
            "B4",
            2usize,
            14u8,
            None,
            12u8,
            6u8,
            "Bend smoothly up to pitch, hold briefly at the peak, then release with full control back to 0¢. Keep your live trace inside the shaded ±15¢ corridor.",
        ),
        _ => {
            let targets = [
                ("Bend D-15 (F4)", "G4", 3usize, 15u8),
                ("Bend G-12 (G4)", "A4", 2usize, 12u8),
                ("Bend B-15 (D5)", "E5", 1usize, 15u8),
                ("Bend e-15 (G5)", "A5", 0usize, 15u8),
            ];
            let (s, d, ts, tf) = targets[app.bend_target_idx % targets.len()];
            (
                "SINGLE-STRING BEND",
                s,
                d,
                ts,
                tf,
                None,
                tf.saturating_sub(2),
                6u8,
                "Whole-step (+200¢) — the essential rock, blues & metal bend. Reinforce with 2–3 fingers behind the target fret and rotate from the wrist.",
            )
        }
    };

    // Compact bend fretboard diagram (6 or 8 frets)
    let mut bend_neck = div()
        .w_full()
        .p(px(10.0))
        .rounded(px(6.0))
        .bg(t.fretboard_wood)
        .border_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_col();
    for (s_idx, s_name) in ["e", "B", "G", "D", "A", "E"].iter().enumerate() {
        let mut s_row = div()
            .relative()
            .w_full()
            .h(px(22.0))
            .flex()
            .flex_row()
            .items_center()
            .child(
                div()
                    .w(px(22.0))
                    .font_family(MONO_FONT)
                    .text_size(px(10.0))
                    .text_color(t.text_muted)
                    .child(*s_name),
            )
            .child(
                div()
                    .absolute()
                    .left(px(22.0))
                    .right(px(0.0))
                    .top(px(10.5))
                    .h(px(1.2))
                    .bg(t.fretboard_string),
            );
        for offset in 0..fret_span {
            let f = base_fret + offset;
            let is_target = s_idx == target_str && f == target_fret;
            let is_hold = hold_note == Some((s_idx, f));
            let mut cell = div()
                .flex_1()
                .h_full()
                .border_r_1()
                .border_color(t.fretboard_wire)
                .flex()
                .items_center()
                .justify_center();
            if is_hold {
                cell = cell.child(
                    div()
                        .size(px(20.0))
                        .rounded(px(10.0))
                        .bg(rgba(0x38bd_f828))
                        .border_2()
                        .border_color(rgb(0x0038_bdf8))
                        .flex()
                        .items_center()
                        .justify_center()
                        .font_family(MONO_FONT)
                        .text_size(px(9.5))
                        .font_weight(FontWeight::BOLD)
                        .text_color(rgb(0x0038_bdf8))
                        .child(SharedString::from(f.to_string())),
                );
            } else if is_target {
                cell = cell.child(
                    div()
                        .size(px(20.0))
                        .rounded(px(10.0))
                        .bg(t.accent_primary)
                        .flex()
                        .items_center()
                        .justify_center()
                        .font_family(MONO_FONT)
                        .text_size(px(9.5))
                        .font_weight(FontWeight::BOLD)
                        .text_color(rgb(0x00ff_ffff))
                        .child(SharedString::from(format!("{f}↑"))),
                );
            }
            s_row = s_row.child(cell);
        }
        bend_neck = bend_neck.child(s_row);
    }
    let mut fret_foot = div()
        .w_full()
        .flex()
        .flex_row()
        .pt(px(4.0))
        .child(div().w(px(22.0)));
    for offset in 0..fret_span {
        fret_foot = fret_foot.child(
            div()
                .flex_1()
                .flex()
                .justify_center()
                .font_family(MONO_FONT)
                .text_size(px(9.5))
                .text_color(t.text_muted)
                .child(SharedString::from((base_fret + offset).to_string())),
        );
    }
    bend_neck = bend_neck.child(fret_foot);

    let left_target_card = panel_card(t)
        .w_auto()
        .flex_1()
        .min_w_0()
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .flex()
                .flex_row()
                .items_start()
                .justify_between()
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(10.5))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!(
                                    "{eyebrow_prefix} · {iv_upper}"
                                ))),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_baseline()
                                .gap(px(6.0))
                                .child(
                                    div()
                                        .text_size(px(18.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.text_primary)
                                        .child(SharedString::from(format!("{src_lbl} →"))),
                                )
                                .child(
                                    div()
                                        .text_size(px(18.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.accent_primary)
                                        .child(dst_lbl),
                                ),
                        ),
                )
                .child(secondary_btn_visual(t, "Retry")),
        )
        .child(bend_neck)
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child(tip_text),
        );

    let right_meter_card = if mode_idx == 2 {
        panel_card(t)
            .w_auto()
            .flex_1()
            .min_w_0()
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
                            .px(px(10.0))
                            .py(px(5.0))
                            .rounded(px(6.0))
                            .bg(t.surface_sunken)
                            .border_1()
                            .border_color(t.border_subtle)
                            .text_size(px(12.0))
                            .text_color(t.text_secondary)
                            .child("Click Start Listening to track"),
                    )
                    .child(
                        div()
                            .font_family(MONO_FONT)
                            .text_size(px(11.5))
                            .text_color(t.text_muted)
                            .child("—  ±15¢"),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .gap(px(5.0))
                    .children(["Hold", "Bend + Rel", "Pre-Bend", "Vibrato"].into_iter().enumerate().map(
                        |(idx, lbl)| {
                            div()
                                .id(SharedString::from(format!("bend-curve-sh-{idx}")))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.bend_curve_shape_idx = idx;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    lbl,
                                    app.bend_curve_shape_idx == idx,
                                    false,
                                ))
                        },
                    )),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .gap(px(5.0))
                    .children(["2.2s", "3.0s", "4.0s"].into_iter().enumerate().map(|(idx, lbl)| {
                        div()
                            .id(SharedString::from(format!("bend-curve-dur-{idx}")))
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.bend_curve_dur_idx = idx;
                                cx.notify();
                            }))
                            .child(segment_item_visual(
                                t,
                                lbl,
                                app.bend_curve_dur_idx == idx,
                                false,
                            ))
                    })),
            )
            .child(
                div()
                    .w_full()
                    .h(px(140.0))
                    .p(px(10.0))
                    .rounded(px(6.0))
                    .bg(t.surface_sunken)
                    .border_1()
                    .border_color(t.border_subtle)
                    .flex()
                    .flex_col()
                    .justify_between()
                    .child(
                        div()
                            .w_full()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(8.0))
                            .child(
                                div()
                                    .font_family(MONO_FONT)
                                    .text_size(px(10.0))
                                    .text_color(t.accent_primary)
                                    .child(SharedString::from(format!("+{target_cents}¢"))),
                            )
                            .child(div().flex_1().h(px(1.0)).bg(rgba(0x818c_f844))),
                    )
                    .child(
                        div()
                            .w_full()
                            .h(px(66.0))
                            .px(px(28.0))
                            .flex()
                            .flex_row()
                            .items_end()
                            .gap(px(4.0))
                            .children([10.0f32, 10.0, 26.0, 44.0, 62.0, 62.0, 62.0, 62.0, 44.0, 26.0, 10.0, 10.0].into_iter().map(|h| {
                                div()
                                    .flex_1()
                                    .h(px(h))
                                    .rounded_t(px(3.0))
                                    .bg(rgba(0x818c_f828))
                                    .border_t_2()
                                    .border_color(t.accent_primary)
                            })),
                    )
                    .child(
                        div()
                            .w_full()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(8.0))
                            .child(
                                div()
                                    .font_family(MONO_FONT)
                                    .text_size(px(10.0))
                                    .text_color(t.text_muted)
                                    .child("0¢"),
                            )
                            .child(div().flex_1().h(px(1.0)).bg(t.border_subtle)),
                    ),
            )
            .child(
                div()
                    .w_full()
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .gap(px(8.0))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .text_size(px(11.0))
                            .text_color(t.text_muted)
                            .child("Bend smoothly up to pitch, hold briefly at the peak, then release back to 0¢."),
                    )
                    .child(div().flex_shrink_0().child(secondary_btn_visual(t, "Reset Sweep"))),
            )
    } else {
        panel_card(t)
            .w_auto()
            .flex_1()
            .min_w_0()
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
                            .px(px(10.0))
                            .py(px(5.0))
                            .rounded(px(6.0))
                            .bg(t.surface_sunken)
                            .border_1()
                            .border_color(t.border_subtle)
                            .text_size(px(12.0))
                            .text_color(t.text_secondary)
                            .child(if audio.running {
                                "Tracking live pitch..."
                            } else {
                                "Click Start Listening to connect Mic"
                            }),
                    )
                    .child(
                        div()
                            .text_size(px(18.0))
                            .text_color(t.text_primary)
                            .child("—"),
                    ),
            )
            .child(
                div()
                    .w_full()
                    .h(px(160.0))
                    .flex()
                    .flex_row()
                    .gap(px(10.0))
                    .child(
                        div()
                            .w(px(54.0))
                            .h_full()
                            .rounded(px(6.0))
                            .bg(t.surface_sunken)
                            .border_1()
                            .border_color(t.border_subtle)
                            .p(px(6.0))
                            .flex()
                            .flex_col()
                            .justify_between()
                            .child(
                                div()
                                    .font_family(MONO_FONT)
                                    .text_size(px(10.0))
                                    .text_color(t.status_success)
                                    .child(SharedString::from(format!("+{target_cents}¢"))),
                            )
                            .child(
                                div()
                                    .font_family(MONO_FONT)
                                    .text_size(px(10.0))
                                    .text_color(t.text_muted)
                                    .child("0¢"),
                            ),
                    )
                    .child(
                        div()
                            .flex_1()
                            .h_full()
                            .rounded(px(6.0))
                            .bg(t.surface_sunken)
                            .border_1()
                            .border_color(t.border_subtle)
                            .relative()
                            .child(
                                div()
                                    .absolute()
                                    .left(px(0.0))
                                    .right(px(0.0))
                                    .top(px(36.0))
                                    .h(px(18.0))
                                    .bg(rgba(0x22c5_5e18))
                                    .border_t_1()
                                    .border_b_1()
                                    .border_color(t.status_success),
                            ),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .justify_between()
                    .font_family(MONO_FONT)
                    .text_size(px(11.0))
                    .text_color(t.text_muted)
                    .child("Hold target steady to lock")
                    .child("±15¢"),
            )
    };

    let stats_strip = panel_card(t)
        .py(px(10.0))
        .flex()
        .flex_row()
        .justify_between()
        .child(bend_stat_col(t, "NAILED", "0"))
        .child(bend_stat_col(t, "STREAK", "0 (best 0)"))
        .child(bend_stat_col(t, "AVG ERROR", "—"))
        .child(bend_stat_col(t, "INTONATION TENDENCY", "—"));

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(controls_card)
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .gap(px(12.0))
                .child(left_target_card)
                .child(right_meter_card),
        )
        .child(stats_strip)
}

fn bend_stat_col(t: &ThemeTokens, label: &'static str, value: &'static str) -> Div {
    div()
        .flex_1()
        .flex()
        .flex_col()
        .gap(px(3.0))
        .child(
            div()
                .font_family(MONO_FONT)
                .text_size(px(10.0))
                .text_color(t.text_muted)
                .child(label),
        )
        .child(
            div()
                .font_family(MONO_FONT)
                .text_size(px(13.0))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(t.text_primary)
                .child(value),
        )
}

/// Renders the dedicated CAGED Shapes / Scale Heatmap workspace matching `main` `09_exercises_caged.png` 1:1.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI CAGED Shapes / Heatmap workspace with compact Metronome Deck + CAGED Stepper"
)]
pub fn render_caged_drill_workspace(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
    is_heatmap: bool,
) -> Div {
    let bpm = app.metronome_bpm;
    let nps = f64::from(bpm) / 60.0;
    let audio = app.audio.snapshot();
    let tuning = tuning_by_id(&app.store.tuning_id, app.store.instrument);
    let scale = scale_by_id("minor-pentatonic");
    let key_name = CHROMATIC_SHARPS[usize::from(app.selected_key_root % 12)];

    let mut beat_dots = div().flex().flex_row().gap(px(7.0));
    for idx in 0..4usize {
        let lit = app.metronome_playing && (app.metronome_beat % 4) == idx;
        beat_dots = beat_dots.child(div().size(px(10.0)).rounded(px(5.0)).bg(if lit {
            t.accent_primary
        } else {
            t.border_strong
        }));
    }

    let mut subdiv_row = div().flex().flex_row().gap(px(5.0));
    for sub in ["1/4", "1/8", "1/8T", "1/16"] {
        let active = app.metronome_subdiv == sub;
        subdiv_row = subdiv_row.child(
            div()
                .id(SharedString::from(format!("caged-sub-{sub}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| this.set_metronome_subdiv(sub, cx)))
                .child(segment_item_visual(t, sub, active, false)),
        );
    }

    let mut snd_row = div().flex().flex_row().gap(px(5.0));
    for snd in ["Wood", "Click", "Bell"] {
        let active = app.metronome_sound == snd;
        snd_row = snd_row.child(
            div()
                .id(SharedString::from(format!("caged-snd-{snd}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| this.set_metronome_sound(snd, cx)))
                .child(segment_item_visual(t, snd, active, false)),
        );
    }

    let metro_card = panel_card(t)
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
                .child(beat_dots)
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.5))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!("{nps:.1} notes/sec"))),
                        )
                        .child(accent_badge(t, "Target 250")),
                ),
        )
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
                        .flex_row()
                        .gap(px(6.0))
                        .child(
                            div()
                                .id("caged-bpm-m5")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-5, cx)))
                                .child(secondary_btn_visual(t, "-5")),
                        )
                        .child(
                            div()
                                .id("caged-bpm-m1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-1, cx)))
                                .child(secondary_btn_visual(t, "-1")),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .items_center()
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(34.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(bpm.to_string())),
                        )
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(10.5))
                                .text_color(t.text_muted)
                                .child("BPM"),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(6.0))
                        .child(
                            div()
                                .id("caged-bpm-p1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(1, cx)))
                                .child(secondary_btn_visual(t, "+1")),
                        )
                        .child(
                            div()
                                .id("caged-bpm-p5")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(5, cx)))
                                .child(secondary_btn_visual(t, "+5")),
                        ),
                ),
        )
        .child(slider_bar_visual(
            t,
            ((bpm.saturating_sub(40)) as f32 / 220.0).clamp(0.0, 1.0),
        ))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("caged-metro-toggle")
                        .w(px(110.0))
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_metronome(cx)))
                        .child(primary_btn_visual(
                            t,
                            if app.metronome_playing {
                                "■  Stop"
                            } else {
                                "▷  Start"
                            },
                        )),
                )
                .child(
                    div()
                        .id("caged-metro-tap")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.tap_tempo(cx)))
                        .child(secondary_btn_visual(t, "Tap")),
                )
                .child(
                    div()
                        .id("caged-metro-log")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.log_current_exercise(cx)))
                        .child(secondary_btn_visual(t, format!("Log {bpm}"))),
                ),
        )
        .child(
            div()
                .pt(px(8.0))
                .border_t_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(subdiv_row)
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(select_box_visual(t, "4/4"))
                        .child(snd_row),
                ),
        );

    // CAGED Stepper Pills (`All` included in Heatmap mode!)
    let mut shape_pills = div().flex().flex_row().gap(px(5.0));
    let shapes_list: &[CagedShape] = if is_heatmap {
        &[
            CagedShape::All,
            CagedShape::C,
            CagedShape::A,
            CagedShape::G,
            CagedShape::E,
            CagedShape::D,
        ]
    } else {
        &[
            CagedShape::C,
            CagedShape::A,
            CagedShape::G,
            CagedShape::E,
            CagedShape::D,
        ]
    };
    let active_shape = if is_heatmap {
        CagedShape::All
    } else {
        app.caged_drill_shape
    };
    for &sh in shapes_list {
        let active = active_shape == sh;
        shape_pills = shape_pills.child(
            div()
                .id(SharedString::from(format!("ex-caged-sh-{sh:?}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.caged_drill_shape = sh;
                    cx.notify();
                }))
                .child(segment_item_visual(t, sh.label(), active, true)),
        );
    }

    let drill_card = panel_card(t)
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
                                .font_family(MONO_FONT)
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(if is_heatmap {
                                    "Scale Heatmap · Free Play · Full Neck"
                                } else {
                                    "CAGED Shape Drill · 0/5 done · Play highlighted box (Frets 7–11)"
                                }),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .items_baseline()
                                .gap(px(6.0))
                                .child(
                                    div()
                                        .text_size(px(16.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.text_primary)
                                        .child(SharedString::from(format!(
                                            "{key_name} Minor Pentatonic —"
                                        ))),
                                )
                                .child(
                                    div()
                                        .text_size(px(16.0))
                                        .font_weight(FontWeight::BOLD)
                                        .text_color(t.accent_primary)
                                        .child(SharedString::from(if is_heatmap {
                                            "Full Neck Heatmap".to_string()
                                        } else {
                                            format!(
                                                "{} (Frets 7–11)",
                                                app.caged_drill_shape.full_label()
                                            )
                                        })),
                                ),
                        ),
                )
                .child(shape_pills),
        )
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .justify_between()
                .gap(px(8.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .id("caged-audio-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.toggle_live_audio(cx)))
                                .child(primary_btn_visual(
                                    t,
                                    if audio.running {
                                        "🎙  Listening..."
                                    } else {
                                        "🎙  Connect Audio"
                                    },
                                )),
                        )
                        .when(!is_heatmap, |el| {
                            el.child(accent_badge(t, "0/12 notes hit")).child(
                                div()
                                    .id("caged-autonext-btn")
                                    .cursor_pointer()
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        this.caged_drill_auto_next = !this.caged_drill_auto_next;
                                        cx.notify();
                                    }))
                                    .child(segment_item_visual(
                                        t,
                                        "Auto-Next Shape",
                                        app.caged_drill_auto_next,
                                        false,
                                    )),
                            )
                        }),
                )
                .child(secondary_btn_visual(t, "↺ Clear")),
        )
        .child(render_fretboard(
            t,
            FretboardOptions {
                tuning,
                fret_count: 18,
                key_root: app.selected_key_root,
                scale,
                caged_shape: active_shape,
                show_notes: true,
                highlight_pentatonic: true,
                highlight_triads: false,
                show_blue_note: false,
                live_midi_note: audio.pitch.as_ref().map(|p| p.midi_note),
                shade_caged_box: !is_heatmap,
                chord_tone_mask: None,
                fret_window: None,
            },
        ))
        .when(is_heatmap, |el| {
            el.child(
                div()
                    .w_full()
                    .flex()
                    .flex_row()
                    .gap(px(10.0))
                    .children([
                        ("NOTES PLAYED", "0", t.text_primary),
                        ("IN SCALE", "0 (—)", t.status_success),
                        ("OUTSIDE SCALE", "0", t.text_primary),
                        ("SCALE COVERAGE", "0/5", t.text_primary),
                    ].into_iter().map(|(lbl, val, col)| {
                        div()
                            .flex_1()
                            .p(px(10.0))
                            .rounded(px(7.0))
                            .bg(t.surface_sunken)
                            .border_1()
                            .border_color(t.border_subtle)
                            .flex()
                            .flex_col()
                            .gap(px(3.0))
                            .child(
                                div()
                                    .font_family(MONO_FONT)
                                    .text_size(px(9.5))
                                    .text_color(t.text_muted)
                                    .child(lbl),
                            )
                            .child(
                                div()
                                    .font_family(MONO_FONT)
                                    .text_size(px(14.0))
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(col)
                                    .child(val),
                            )
                    })),
            )
        })
        .when(!is_heatmap, |el| {
            el.child(
                div()
                    .w_full()
                    .pt(px(4.0))
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .items_center()
                    .gap(px(8.0))
                    .child(div().text_size(px(11.5)).text_color(t.text_muted).child("Key"))
                    .child(select_box_visual(t, key_name))
                    .child(div().text_size(px(11.5)).text_color(t.text_muted).child("Scale"))
                    .child(select_box_visual(t, "Minor Pentatonic"))
                    .child(secondary_btn_visual(t, "Notes"))
                    .child(segment_item_visual(t, "Pentatonic", true, false))
                    .child(secondary_btn_visual(t, "Triads"))
                    .child(secondary_btn_visual(t, "b5 Blue")),
            )
        });

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(metro_card)
        .child(drill_card)
}
