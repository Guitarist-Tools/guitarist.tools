//! Interactive `Chords` studio page (Chord Sequence Bar, Chord Builder, Vertical Chord Box Diagram,
//! Shape Picker, and Chord Scale Overlay) matching `ChordsPage.tsx` (`chords-dark.png`) 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px, rgb};
use guitarist_core::chords::{
    CHORD_NOTE_NAMES, CHORD_QUALITIES, ChordBuildMode, ChordPalette, ChordSpacing,
    SequenceChordStep, generate_chord_shapes,
};
use guitarist_core::music::{InstrumentKind, tuning_by_id};

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    primary_btn_visual, secondary_btn_visual, segment_item_visual, select_box_visual,
};
use crate::theme::{MONO_FONT, ThemeTokens, page_title, panel_card};

/// Renders the full Chords screen matching `main:src/pages/ChordsPage.tsx` 1:1.
#[expect(clippy::too_many_lines, reason = "Declarative GPUI Chords page tree")]
pub fn render_chords_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let seq = &app.chord_sequence;
    let active_idx = app.active_chord_step.min(seq.steps.len().saturating_sub(1));
    let active_step = seq.steps.get(active_idx);

    // Header: Chords + Open sequence... + Save
    let header = div()
        .w_full()
        .flex()
        .flex_row()
        .flex_wrap()
        .items_center()
        .justify_between()
        .gap(px(12.0))
        .child(page_title(t, "Chords"))
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("chords-open-example-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.cycle_chord_example(cx)))
                        .child(select_box_visual(t, "Open sequence...")),
                )
                .child(
                    div()
                        .id("chords-save-seq-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.save_chord_sequence(cx)))
                        .child(primary_btn_visual(t, "Save")),
                ),
        );

    // Sequence Bar Card
    let mut step_chips = div().flex().flex_row().flex_wrap().gap(px(8.0));
    for (idx, step) in seq.steps.iter().enumerate() {
        let is_active = idx == active_idx;
        let sym = step.symbol();
        let tab = step.fret_tab_string();
        step_chips = step_chips.child(
            div()
                .id(SharedString::from(format!("chord-seq-step-{idx}")))
                .min_w(px(110.0))
                .px(px(12.0))
                .py(px(8.0))
                .rounded(px(8.0))
                .bg(if is_active {
                    t.accent_soft
                } else {
                    t.surface_elevated
                })
                .border_1()
                .border_color(if is_active {
                    t.accent_primary
                } else {
                    t.border_subtle
                })
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.active_chord_step = idx;
                    cx.notify();
                }))
                .flex()
                .flex_col()
                .gap(px(3.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_baseline()
                        .gap(px(6.0))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from((idx + 1).to_string())),
                        )
                        .child(
                            div()
                                .text_size(px(13.5))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(sym)),
                        ),
                )
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(10.5))
                        .text_color(t.text_muted)
                        .child(SharedString::from(tab)),
                ),
        );
    }

    let key_label = seq.key_root.map_or_else(
        || "Unset".to_string(),
        |r| CHORD_NOTE_NAMES[usize::from(r % 12)].to_string(),
    );
    let tuning = tuning_by_id(&seq.tuning_id, InstrumentKind::Guitar);

    let sequence_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_end()
                .gap(px(12.0))
                .child(
                    div()
                        .flex_1()
                        .min_w(px(220.0))
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child("Sequence"),
                        )
                        .child(
                            div()
                                .h(px(32.0))
                                .px(px(10.0))
                                .rounded(px(6.0))
                                .bg(t.surface_sunken)
                                .border_1()
                                .border_color(t.border_subtle)
                                .flex()
                                .items_center()
                                .text_size(px(13.0))
                                .text_color(t.text_primary)
                                .child(SharedString::from(seq.name.clone())),
                        ),
                )
                .child(
                    div()
                        .w(px(90.0))
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child("Key"),
                        )
                        .child(select_box_visual(t, key_label)),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(4.0))
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child("Tuning"),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .gap(px(6.0))
                                .child(select_box_visual(t, "6-Str"))
                                .child(select_box_visual(
                                    t,
                                    format!("{} ({})", tuning.label, tuning.short_strings),
                                )),
                        ),
                ),
        )
        .child(step_chips)
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("chords-add-step")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.add_chord_step(cx)))
                        .child(secondary_btn_visual(t, "+  Add chord")),
                )
                .child(
                    div()
                        .id("chords-move-left")
                        .px(px(8.0))
                        .py(px(5.0))
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.move_chord_step(-1, cx)))
                        .child("←"),
                )
                .child(
                    div()
                        .id("chords-move-right")
                        .px(px(8.0))
                        .py(px(5.0))
                        .text_size(px(13.0))
                        .text_color(t.text_secondary)
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.move_chord_step(1, cx)))
                        .child("→"),
                )
                .child(
                    div()
                        .id("chords-remove-step")
                        .px(px(8.0))
                        .py(px(5.0))
                        .text_size(px(13.0))
                        .text_color(t.text_muted)
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.remove_chord_step(cx)))
                        .child("−"),
                ),
        );

    let builder_and_diagram = active_step.map_or_else(
        || panel_card(t).child("Add a chord to begin"),
        |step| {
            let root_name = CHORD_NOTE_NAMES[usize::from(step.root_pc % 12)];
            let mut quality_grid = div().w_full().flex().flex_row().flex_wrap().gap(px(6.0));
            for q in CHORD_QUALITIES
                .iter()
                .filter(|q| app.chord_palette == ChordPalette::Jazz || q.classic)
            {
                let is_sel = step.quality_id == q.id;
                let qid = q.id;
                quality_grid = quality_grid.child(
                    div()
                        .id(SharedString::from(format!("chord-qual-{qid}")))
                        .flex_1()
                        .min_w(px(74.0))
                        .px(px(8.0))
                        .py(px(7.0))
                        .rounded(px(7.0))
                        .bg(if is_sel {
                            t.accent_soft
                        } else {
                            t.surface_elevated
                        })
                        .border_1()
                        .border_color(if is_sel {
                            t.accent_primary
                        } else {
                            t.border_subtle
                        })
                        .cursor_pointer()
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.set_active_chord_quality(qid, cx);
                        }))
                        .flex()
                        .flex_col()
                        .gap(px(2.0))
                        .child(
                            div()
                                .text_size(px(13.5))
                                .font_weight(FontWeight::BOLD)
                                .text_color(if is_sel {
                                    t.accent_primary
                                } else {
                                    t.text_primary
                                })
                                .child(SharedString::from(format!("{root_name}{}", q.symbol))),
                        )
                        .child(
                            div()
                                .text_size(px(10.5))
                                .text_color(t.text_muted)
                                .child(q.label),
                        ),
                );
            }

            let builder_card = panel_card(t)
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
                                .text_size(px(16.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child("Chord builder"),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .gap(px(4.0))
                                .p(px(3.0))
                                .rounded(px(7.0))
                                .bg(t.surface_sunken)
                                .border_1()
                                .border_color(t.border_subtle)
                                .child(
                                    div()
                                        .id("chord-pal-classic")
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.chord_palette = ChordPalette::Classic;
                                            cx.notify();
                                        }))
                                        .child(segment_item_visual(
                                            t,
                                            "Classic",
                                            app.chord_palette == ChordPalette::Classic,
                                            false,
                                        )),
                                )
                                .child(
                                    div()
                                        .id("chord-pal-jazz")
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.chord_palette = ChordPalette::Jazz;
                                            cx.notify();
                                        }))
                                        .child(segment_item_visual(
                                            t,
                                            "Jazz",
                                            app.chord_palette == ChordPalette::Jazz,
                                            false,
                                        )),
                                ),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .flex_wrap()
                        .items_end()
                        .gap(px(12.0))
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap(px(4.0))
                                .child(
                                    div()
                                        .text_size(px(11.5))
                                        .text_color(t.text_secondary)
                                        .child("Root"),
                                )
                                .child(
                                    div()
                                        .id("chord-cycle-root")
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.cycle_active_chord_root(cx);
                                        }))
                                        .child(select_box_visual(t, root_name)),
                                ),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .gap(px(4.0))
                                .p(px(3.0))
                                .rounded(px(7.0))
                                .bg(t.surface_sunken)
                                .border_1()
                                .border_color(t.border_subtle)
                                .child(mode_pill(
                                    t,
                                    "Chord",
                                    ChordBuildMode::Chord,
                                    app.chord_mode,
                                    cx,
                                ))
                                .child(mode_pill(
                                    t,
                                    "Slash chord",
                                    ChordBuildMode::SlashChord,
                                    app.chord_mode,
                                    cx,
                                ))
                                .child(mode_pill(
                                    t,
                                    "Polychord",
                                    ChordBuildMode::Polychord,
                                    app.chord_mode,
                                    cx,
                                )),
                        ),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(6.0))
                        .child(
                            div()
                                .text_size(px(11.5))
                                .text_color(t.text_secondary)
                                .child("Quality"),
                        )
                        .child(quality_grid),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .flex_wrap()
                        .items_end()
                        .gap(px(14.0))
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap(px(4.0))
                                .child(
                                    div()
                                        .text_size(px(11.5))
                                        .text_color(t.text_secondary)
                                        .child("Inversion"),
                                )
                                .child(
                                    div()
                                        .id("chord-cycle-inversion")
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.cycle_active_chord_inversion(cx);
                                        }))
                                        .child(select_box_visual(t, step.inversion_label())),
                                ),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap(px(4.0))
                                .child(
                                    div()
                                        .text_size(px(11.5))
                                        .text_color(t.text_secondary)
                                        .child("Spacing"),
                                )
                                .child(
                                    div()
                                        .flex()
                                        .flex_row()
                                        .gap(px(4.0))
                                        .p(px(3.0))
                                        .rounded(px(7.0))
                                        .bg(t.surface_sunken)
                                        .border_1()
                                        .border_color(t.border_subtle)
                                        .child(spacing_pill(
                                            t,
                                            "Any",
                                            ChordSpacing::Any,
                                            step.spacing,
                                            cx,
                                        ))
                                        .child(spacing_pill(
                                            t,
                                            "Close",
                                            ChordSpacing::Close,
                                            step.spacing,
                                            cx,
                                        ))
                                        .child(spacing_pill(
                                            t,
                                            "Spread",
                                            ChordSpacing::Spread,
                                            step.spacing,
                                            cx,
                                        )),
                                ),
                        ),
                )
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(t.text_muted)
                        .child("Close spans up to one octave. Spread spans more than one octave."),
                );

            let shapes = generate_chord_shapes(step, &seq.tuning_id);
            let diagram_card = render_chord_diagram_card(t, step, &shapes, cx);

            div()
                .w_full()
                .flex()
                .flex_col()
                .gap(px(14.0))
                .child(builder_card)
                .child(diagram_card)
        },
    );

    div()
        .w_full()
        .max_w(px(1080.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(header)
        .child(sequence_card)
        .child(builder_and_diagram)
}

fn mode_pill(
    t: &ThemeTokens,
    label: &'static str,
    mode: ChordBuildMode,
    active: ChordBuildMode,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    div()
        .id(SharedString::from(format!("chord-mode-{mode:?}")))
        .cursor_pointer()
        .on_click(cx.listener(move |this, _, _, cx| {
            this.chord_mode = mode;
            cx.notify();
        }))
        .child(segment_item_visual(t, label, mode == active, false))
}

fn spacing_pill(
    t: &ThemeTokens,
    label: &'static str,
    sp: ChordSpacing,
    active: ChordSpacing,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    div()
        .id(SharedString::from(format!("chord-sp-{sp:?}")))
        .cursor_pointer()
        .on_click(cx.listener(move |this, _, _, cx| {
            this.set_active_chord_spacing(sp, cx);
        }))
        .child(segment_item_visual(t, label, sp == active, false))
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative vertical 6-string chord diagram"
)]
fn render_chord_diagram_card(
    t: &ThemeTokens,
    step: &SequenceChordStep,
    shapes: &[Vec<Option<u8>>],
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let string_names = ["E2", "A2", "D3", "G3", "B3", "E4"];
    let open_midi_low_to_high: [u8; 6] = [40, 45, 50, 55, 59, 64];
    let min_fret = step
        .frets
        .iter()
        .filter_map(|&f| f.filter(|&n| n > 0))
        .min()
        .unwrap_or(1);
    let start_fret = if min_fret <= 2 { 1 } else { min_fret };

    // Top string names + mute/open markers
    let mut header_row = div()
        .flex()
        .flex_row()
        .items_center()
        .pl(px(28.0))
        .gap(px(0.0));
    for (s_idx, name) in string_names.iter().enumerate() {
        let marker = match step.frets.get(s_idx).copied().flatten() {
            None => "×",
            Some(0) => "○",
            Some(_) => " ",
        };
        header_row = header_row.child(
            div()
                .w(px(46.0))
                .flex()
                .flex_col()
                .items_center()
                .gap(px(4.0))
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(11.0))
                        .text_color(t.text_secondary)
                        .child(*name),
                )
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(11.0))
                        .text_color(t.text_muted)
                        .child(marker),
                ),
        );
    }

    // 4 fret rows
    let mut grid = div().flex().flex_col();
    for offset in 0_u8..4 {
        let fret_num = start_fret + offset;
        let mut row = div().flex().flex_row().items_center().h(px(40.0)).child(
            div()
                .w(px(28.0))
                .font_family(MONO_FONT)
                .text_size(px(11.5))
                .text_color(t.text_muted)
                .child(SharedString::from(fret_num.to_string())),
        );

        for (s_idx, &open_m) in open_midi_low_to_high.iter().enumerate() {
            let is_pressed = step.frets.get(s_idx).copied().flatten() == Some(fret_num);
            let pc = (open_m + fret_num) % 12;
            let note_label = CHORD_NOTE_NAMES[usize::from(pc)];
            let is_bass = pc == step.bass_pitch_class();

            row = row.child(
                div()
                    .relative()
                    .w(px(46.0))
                    .h_full()
                    .border_b_1()
                    .border_color(t.border_subtle)
                    .when(offset == 0 && start_fret == 1, |el| {
                        el.border_t_2().border_color(t.text_primary)
                    })
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(div().absolute().w(px(1.5)).h_full().bg(t.border_subtle))
                    .when(is_pressed, |el| {
                        el.child(
                            div()
                                .size(px(26.0))
                                .rounded(px(13.0))
                                .bg(if is_bass {
                                    t.accent_primary
                                } else {
                                    rgb(0x00f4_f4f5).into()
                                })
                                .flex()
                                .items_center()
                                .justify_center()
                                .font_family(MONO_FONT)
                                .text_size(px(11.5))
                                .font_weight(FontWeight::BOLD)
                                .text_color(if is_bass {
                                    rgb(0x00ff_ffff)
                                } else {
                                    rgb(0x000c_0c0e)
                                })
                                .child(note_label),
                        )
                    }),
            );
        }
        grid = grid.child(row);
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
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(18.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(t.text_primary)
                        .child(SharedString::from(step.symbol())),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(10.0))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(12.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!("Shapes · {}", shapes.len()))),
                        )
                        .child(
                            div()
                                .id("chord-strum-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.strum_active_chord(cx)))
                                .child(primary_btn_visual(t, "♪ Strum")),
                        )
                        .child(
                            div()
                                .id("chord-next-shape-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.cycle_chord_shape(cx)))
                                .child(secondary_btn_visual(t, "Next Shape →")),
                        ),
                ),
        )
        .child(
            div()
                .w_full()
                .py(px(18.0))
                .rounded(px(8.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_col()
                .items_center()
                .gap(px(6.0))
                .child(header_row)
                .child(grid),
        )
}
