//! Dedicated GPUI renderers for Strumming Patterns, Call & Response, Legato Practice,
//! and Active Session Song coaching steps — matching `main` 1:1.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px, rgb, rgba};

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    accent_badge, primary_btn_visual, secondary_btn_visual, segment_item_visual, select_box_visual,
};
use crate::theme::{MONO_FONT, ThemeTokens, panel_card};

struct StrumPatternSpec {
    label: &'static str,
    short_name: &'static str,
    /// 8 eighth-note slots (`1, &, 2, &, 3, &, 4, &`): `Some("↓")`, `Some("↑")`, or `None` (rest).
    slots: [Option<&'static str>; 8],
}

const STRUM_PATTERNS: [StrumPatternSpec; 3] = [
    StrumPatternSpec {
        label: "1. Island / Pop Strum · ↓ · ↓ ↑ · ↑ ↓ ↑",
        short_name: "Island / Pop Strum",
        slots: [
            Some("↓"),
            None,
            Some("↓"),
            Some("↑"),
            None,
            Some("↑"),
            Some("↓"),
            Some("↑"),
        ],
    },
    StrumPatternSpec {
        label: "2. Driving 8ths · ↓ ↑ ↓ ↑ ↓ ↑ ↓ ↑",
        short_name: "Driving 8ths",
        slots: [
            Some("↓"),
            Some("↑"),
            Some("↓"),
            Some("↑"),
            Some("↓"),
            Some("↑"),
            Some("↓"),
            Some("↑"),
        ],
    },
    StrumPatternSpec {
        label: "3. Folk Boom-Chick · ↓ · ↓ ↑ ↓ · ↓ ↑",
        short_name: "Folk Boom-Chick",
        slots: [
            Some("↓"),
            None,
            Some("↓"),
            Some("↑"),
            Some("↓"),
            None,
            Some("↓"),
            Some("↑"),
        ],
    },
];

/// Renders `Strumming Patterns` matching `main:StrummingPatternsDrill.tsx` 1:1.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Strumming Patterns drill with 8-slot arrow strip and chord diagram"
)]
pub fn render_strumming_patterns_drill(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let pat = &STRUM_PATTERNS[app.strum_pattern_idx % STRUM_PATTERNS.len()];
    let bpm = app.metronome_bpm;
    let chords = if app.strum_barre {
        ["F", "C", "Dm", "Bb"]
    } else {
        ["G", "D", "Em", "C"]
    };
    let prog_label = if app.strum_barre {
        "1. F – C – Dm – Bb"
    } else {
        "1. G – D – Em – C"
    };
    let step_idx = app.open_chords_step_idx % chords.len();
    let cur = chords[step_idx];
    let nxt = chords[(step_idx + 1) % chords.len()];

    let mut prog_row = div()
        .flex()
        .flex_row()
        .items_center()
        .justify_center()
        .gap(px(8.0));
    for (idx, sym) in chords.iter().enumerate() {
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
                .id(SharedString::from(format!("strum-ch-{idx}")))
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
                .text_size(px(12.5))
                .font_weight(if active {
                    FontWeight::BOLD
                } else {
                    FontWeight::MEDIUM
                })
                .text_color(t.text_primary)
                .child(*sym),
        );
    }

    let beat_labels = ["1", "&", "2", "&", "3", "&", "4", "&"];
    let mut arrow_grid = div().w_full().flex().flex_row().items_center().gap(px(8.0));
    for (idx, slot) in pat.slots.iter().enumerate() {
        let has_hit = slot.is_some();
        arrow_grid = arrow_grid.child(
            div()
                .flex_1()
                .h(px(58.0))
                .rounded(px(8.0))
                .bg(if has_hit {
                    t.surface_sunken
                } else {
                    t.surface_canvas
                })
                .border_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap(px(3.0))
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(10.5))
                        .text_color(if has_hit {
                            t.text_secondary
                        } else {
                            t.text_muted
                        })
                        .child(beat_labels[idx]),
                )
                .child(
                    div()
                        .text_size(px(18.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(if has_hit {
                            t.text_primary
                        } else {
                            t.text_muted
                        })
                        .child(slot.unwrap_or("·")),
                ),
        );
    }

    // Reuse the shared 4-fret chord fretboard visualization via render_open_chords_diagram_only
    let chord_diagram =
        crate::pages::exercise_drills::render_chord_box_only(t, app.strum_barre, step_idx);

    panel_card(t)
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("strum-pat-select")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.strum_pattern_idx =
                                (this.strum_pattern_idx + 1) % STRUM_PATTERNS.len();
                            cx.notify();
                        }))
                        .child(select_box_visual(t, pat.label)),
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
                        .children(
                            ["Muted", "Single", "Progression"]
                                .into_iter()
                                .enumerate()
                                .map(|(idx, lbl)| {
                                    div()
                                        .id(SharedString::from(format!("strum-mode-{idx}")))
                                        .cursor_pointer()
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.strum_mode_idx = idx;
                                            cx.notify();
                                        }))
                                        .child(segment_item_visual(
                                            t,
                                            lbl,
                                            app.strum_mode_idx == idx,
                                            false,
                                        ))
                                }),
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
                                .id("strum-open-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.strum_barre = false;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(t, "Open", !app.strum_barre, false)),
                        )
                        .child(
                            div()
                                .id("strum-barre-btn")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.strum_barre = true;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(t, "Barre", app.strum_barre, false)),
                        ),
                )
                .child(select_box_visual(t, prog_label)),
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
                        .id("strum-start-btn")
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
                                .id("strum-bpm-minus")
                                .px(px(6.0))
                                .cursor_pointer()
                                .text_color(t.text_secondary)
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-2, cx)))
                                .child("–"),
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
                                .id("strum-bpm-plus")
                                .px(px(6.0))
                                .cursor_pointer()
                                .text_color(t.text_secondary)
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(2, cx)))
                                .child("+"),
                        ),
                )
                .child(secondary_btn_visual(t, "↗  Auto Speed"))
                .child(secondary_btn_visual(t, "↗  Ramp ▾")),
        )
        .child(
            div()
                .w_full()
                .py(px(8.0))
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
                                .child(cur),
                        )
                        .child(
                            div()
                                .text_size(px(13.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!("Next: {nxt}"))),
                        ),
                )
                .child(prog_row),
        )
        .child(arrow_grid)
        .child(chord_diagram)
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_muted)
                .child(SharedString::from(format!(
                    "•  Press Start to strum {} over {} chords",
                    pat.short_name,
                    if app.strum_barre { "barre" } else { "open" }
                ))),
        )
}

struct CallRespMotif {
    eyebrow: &'static str,
    title: &'static str,
    tip: &'static str,
    /// Active 16th-note slots in Bar 1 (`0..16`).
    hits: &'static [usize],
}

const CALL_RESP_MOTIFS: [CallRespMotif; 3] = [
    CallRespMotif {
        eyebrow: "INTERMEDIATE · 1 BAR · 8",
        title: "Palm-Mute Bounce",
        tip: "Watch the quick pickup on the \"a\" of beat 2 right into beat 3.",
        hits: &[0, 2, 4, 7, 8, 10, 12, 14],
    },
    CallRespMotif {
        eyebrow: "BEGINNER · 1 BAR · 6",
        title: "Downbeat Anchor",
        tip: "Lock every quarter-note downbeat firmly before adding the & off-beats.",
        hits: &[0, 2, 4, 8, 10, 12],
    },
    CallRespMotif {
        eyebrow: "ADVANCED · 1 BAR · 10",
        title: "Syncopated Thrash Push",
        tip: "Accent the anticipated 16th before beats 2 and 4 without rushing.",
        hits: &[0, 2, 3, 4, 6, 8, 10, 11, 12, 14],
    },
];

/// Renders `Call & Response` matching `main:CallResponseDrill.tsx` 1:1.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Call & Response rhythmic ear-training drill"
)]
pub fn render_call_response_drill(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let motif = &CALL_RESP_MOTIFS[app.call_resp_motif_idx % CALL_RESP_MOTIFS.len()];
    let bpm = app.metronome_bpm;
    let audio = app.audio.snapshot();

    let controls_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(10.0))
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
                        .children(
                            ["Beginner", "Intermediate", "Advanced"]
                                .into_iter()
                                .enumerate()
                                .map(|(idx, lbl)| {
                                    div()
                                        .id(SharedString::from(format!("cr-diff-{idx}")))
                                        .cursor_pointer()
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            this.call_resp_diff_idx = idx;
                                            cx.notify();
                                        }))
                                        .child(segment_item_visual(
                                            t,
                                            lbl,
                                            app.call_resp_diff_idx == idx,
                                            false,
                                        ))
                                }),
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
                                .id("cr-bars-1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.call_resp_bars = 1;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "1 Bar",
                                    app.call_resp_bars == 1,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("cr-bars-2")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.call_resp_bars = 2;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "2 Bars",
                                    app.call_resp_bars == 2,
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
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("cr-start-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_metronome(cx)))
                        .child(primary_btn_visual(
                            t,
                            if app.metronome_playing {
                                "■  Stop Call & Response"
                            } else {
                                "▷  Start Call & Response"
                            },
                        )),
                )
                .child(secondary_btn_visual(t, "🔊  Hear Call"))
                .child(
                    div()
                        .id("cr-next-motif")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.call_resp_motif_idx =
                                (this.call_resp_motif_idx + 1) % CALL_RESP_MOTIFS.len();
                            cx.notify();
                        }))
                        .child(secondary_btn_visual(t, "⏭  Next Motif")),
                ),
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
                        .gap(px(6.0))
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_muted)
                                .child("Tempo"),
                        )
                        .child(
                            div()
                                .id("cr-bpm-m5")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-5, cx)))
                                .child(secondary_btn_visual(t, "-5")),
                        )
                        .child(
                            div()
                                .id("cr-bpm-m1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(-1, cx)))
                                .child(secondary_btn_visual(t, "-1")),
                        )
                        .child(
                            div()
                                .px(px(8.0))
                                .font_family(MONO_FONT)
                                .text_size(px(13.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(format!("{bpm} BPM"))),
                        )
                        .child(
                            div()
                                .id("cr-bpm-p1")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(1, cx)))
                                .child(secondary_btn_visual(t, "+1")),
                        )
                        .child(
                            div()
                                .id("cr-bpm-p5")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| this.nudge_bpm(5, cx)))
                                .child(secondary_btn_visual(t, "+5")),
                        )
                        .child(secondary_btn_visual(t, "↗  Ramp ▾")),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(6.0))
                        .child(
                            div()
                                .id("cr-click-pulse")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.call_resp_click_pulse = !this.call_resp_click_pulse;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Click Pulse",
                                    app.call_resp_click_pulse,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("cr-ear-mode")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.call_resp_ear_mode = !this.call_resp_ear_mode;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Ear Mode",
                                    app.call_resp_ear_mode,
                                    false,
                                )),
                        )
                        .child(
                            div()
                                .id("cr-auto-next")
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.call_resp_auto_next = !this.call_resp_auto_next;
                                    cx.notify();
                                }))
                                .child(segment_item_visual(
                                    t,
                                    "Auto-Next",
                                    app.call_resp_auto_next,
                                    false,
                                )),
                        ),
                ),
        )
        .child(
            div()
                .w_full()
                .pt(px(8.0))
                .border_t_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .id("cr-mic-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_live_audio(cx)))
                        .child(secondary_btn_visual(
                            t,
                            if audio.running {
                                "🎙  Listening"
                            } else {
                                "🎙  Connect Mic"
                            },
                        )),
                )
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(t.text_muted)
                        .child("Tip: Play muted chugs on guitar, or tap Space during Response."),
                ),
        );

    let slot_labels = [
        "1", "e", "&", "a", "2", "e", "&", "a", "3", "e", "&", "a", "4", "e", "&", "a",
    ];
    let mut bar_row = div()
        .w_full()
        .flex()
        .flex_row()
        .items_center()
        .gap(px(5.0))
        .child(
            div()
                .w(px(38.0))
                .font_family(MONO_FONT)
                .text_size(px(11.0))
                .text_color(t.text_muted)
                .child("Bar 1"),
        );
    for (idx, lbl) in slot_labels.iter().enumerate() {
        let hit = motif.hits.contains(&idx);
        let is_downbeat = idx % 4 == 0;
        bar_row = bar_row.child(
            div()
                .flex_1()
                .h(px(64.0))
                .rounded(px(6.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(if is_downbeat {
                    t.border_strong
                } else {
                    t.border_subtle
                })
                .flex()
                .flex_col()
                .items_center()
                .justify_start()
                .pt(px(6.0))
                .gap(px(10.0))
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(10.0))
                        .text_color(if is_downbeat {
                            t.text_primary
                        } else {
                            t.text_muted
                        })
                        .child(*lbl),
                )
                .when(hit, |el| {
                    el.child(
                        div()
                            .size(px(if is_downbeat { 10.0 } else { 8.0 }))
                            .rounded(px(5.0))
                            .bg(t.accent_primary),
                    )
                }),
        );
    }

    let motif_card = panel_card(t)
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
                .gap(px(10.0))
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
                                .child(motif.eyebrow),
                        )
                        .child(
                            div()
                                .text_size(px(18.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(motif.title),
                        ),
                )
                .child(
                    div().flex().flex_row().gap(px(6.0)).children(
                        [
                            "1. Count-In",
                            "2. Listen (Call)",
                            "3. Play Back",
                            "4. Grade",
                        ]
                        .into_iter()
                        .map(|phase| {
                            div()
                                .px(px(10.0))
                                .py(px(5.0))
                                .rounded(px(999.0))
                                .bg(t.surface_sunken)
                                .border_1()
                                .border_color(t.border_subtle)
                                .font_family(MONO_FONT)
                                .text_size(px(10.5))
                                .text_color(t.text_secondary)
                                .child(phase)
                        }),
                    ),
                ),
        )
        .child(bar_row)
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child(motif.tip),
        );

    let stats_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(
            div()
                .w_full()
                .flex()
                .flex_row()
                .justify_between()
                .child(stat_col(t, "PASSED", "0 / 0", t.text_primary))
                .child(stat_col(t, "STREAK", "0 (best 0)", t.text_primary))
                .child(stat_col(t, "AVG ACCURACY", "—", t.text_primary))
                .child(stat_col(t, "TIMING TENDENCY", "—", t.text_primary)),
        )
        .child(
            div()
                .w(px(130.0))
                .child(secondary_btn_visual(t, "Reset Stats")),
        );

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(controls_card)
        .child(motif_card)
        .child(stats_card)
}

struct LegatoPatternSpec {
    tab: &'static str,
    eyebrow: &'static str,
    headline: &'static str,
    next_badge: &'static str,
    tip: &'static str,
    /// `(string_idx_hi_to_lo, fret_offset_from_pos, finger, is_pick, tech_label)`.
    notes: &'static [(usize, u8, &'static str, bool, &'static str)],
}

const LEGATO_PATTERNS: [LegatoPatternSpec; 6] = [
    LegatoPatternSpec {
        tab: "Hammer Climb",
        eyebrow: "HAMMER-ON CLIMB (3NPS) · 9 NOTES · 3 PICKS",
        headline: "Pick only note 1 on each string, then hammer frets 2 & 3 with firm fingertip snap",
        next_badge: "NEXT G-7 (D4) · PICK",
        tip: "Keep your index finger anchored while hammering with middle/ring and pinky — aim for identical volume across all 3 notes.",
        notes: &[
            (2, 0, "1", true, ""),
            (2, 2, "3", false, "H"),
            (2, 3, "4", false, "H"),
            (1, 0, "1", true, ""),
            (1, 1, "2", false, "H"),
            (1, 3, "4", false, "H"),
            (0, 0, "1", true, ""),
            (0, 1, "2", false, "H"),
            (0, 3, "4", false, "H"),
        ],
    },
    LegatoPatternSpec {
        tab: "Pull-Off Cascade",
        eyebrow: "PULL-OFF CASCADE (3NPS) · 9 NOTES · 3 PICKS",
        headline: "Pick the highest note on each string, then snap-pull downward to frets 2 & 1",
        next_badge: "NEXT e-10 (D5) · PICK",
        tip: "Anchor your index finger before plucking downward with your pinky and ring finger so pulled notes ring as loudly as picked ones.",
        notes: &[
            (0, 3, "4", true, ""),
            (0, 1, "2", false, "P"),
            (0, 0, "1", false, "P"),
            (1, 3, "4", true, ""),
            (1, 1, "2", false, "P"),
            (1, 0, "1", false, "P"),
            (2, 3, "4", true, ""),
            (2, 2, "3", false, "P"),
            (2, 0, "1", false, "P"),
        ],
    },
    LegatoPatternSpec {
        tab: "H/P Roll",
        eyebrow: "HAMMER / PULL ROLL · 8 NOTES · 2 PICKS",
        headline: "Alternate rapid hammer-ons and pull-offs smoothly across adjacent strings",
        next_badge: "NEXT G-7 (D4) · PICK",
        tip: "Stay completely relaxed in the fretting thumb — let finger momentum drive the roll.",
        notes: &[
            (2, 0, "1", true, ""),
            (2, 2, "3", false, "H"),
            (2, 3, "4", false, "H"),
            (2, 2, "3", false, "P"),
            (1, 0, "1", true, ""),
            (1, 1, "2", false, "H"),
            (1, 3, "4", false, "H"),
            (1, 1, "2", false, "P"),
        ],
    },
    LegatoPatternSpec {
        tab: "3–4 Trill",
        eyebrow: "RING–PINKY TRILL · 8 NOTES · 1 PICK",
        headline: "Build independent ring and pinky endurance with a single initial pick stroke",
        next_badge: "NEXT B-9 (G#4) · PICK",
        tip: "Keep your wrist neutral and avoid lifting the pinky more than 5mm above the string.",
        notes: &[
            (1, 2, "3", true, ""),
            (1, 3, "4", false, "H"),
            (1, 2, "3", false, "P"),
            (1, 3, "4", false, "H"),
            (1, 2, "3", false, "P"),
            (1, 3, "4", false, "H"),
            (1, 2, "3", false, "P"),
            (1, 3, "4", false, "H"),
        ],
    },
    LegatoPatternSpec {
        tab: "1–2 Trill",
        eyebrow: "INDEX–MIDDLE TRILL · 8 NOTES · 1 PICK",
        headline: "Even 16th-note legato articulation between index and middle fingers",
        next_badge: "NEXT B-7 (F#4) · PICK",
        tip: "Focus on identical attack volume between the hammer-on and pull-off strokes.",
        notes: &[
            (1, 0, "1", true, ""),
            (1, 1, "2", false, "H"),
            (1, 0, "1", false, "P"),
            (1, 1, "2", false, "H"),
            (1, 0, "1", false, "P"),
            (1, 1, "2", false, "H"),
            (1, 0, "1", false, "P"),
            (1, 1, "2", false, "H"),
        ],
    },
    LegatoPatternSpec {
        tab: "6-String 3NPS",
        eyebrow: "6-STRING 3NPS RUN · 9 NOTES · 3 PICKS",
        headline: "Ascend across strings with one pick per string and strict left-hand synchronization",
        next_badge: "NEXT D-7 (A3) · PICK",
        tip: "Mute lower strings lightly with the palm of your picking hand as you cross upward.",
        notes: &[
            (3, 0, "1", true, ""),
            (3, 2, "3", false, "H"),
            (3, 3, "4", false, "H"),
            (2, 0, "1", true, ""),
            (2, 2, "3", false, "H"),
            (2, 3, "4", false, "H"),
            (1, 0, "1", true, ""),
            (1, 1, "2", false, "H"),
            (1, 3, "4", false, "H"),
        ],
    },
];

/// Renders `Legato Practice` matching `main:LegatoDrill.tsx` 1:1.
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Legato Practice drill with 6-string TAB sheet and finger numbers"
)]
pub fn render_legato_drill(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let pat = &LEGATO_PATTERNS[app.legato_pattern_idx % LEGATO_PATTERNS.len()];
    let base_fret = app.legato_position_fret;
    let audio = app.audio.snapshot();

    let mut pattern_tabs = div().flex().flex_row().flex_wrap().gap(px(6.0));
    for (idx, p) in LEGATO_PATTERNS.iter().enumerate() {
        pattern_tabs = pattern_tabs.child(
            div()
                .id(SharedString::from(format!("leg-pat-{idx}")))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.legato_pattern_idx = idx;
                    cx.notify();
                }))
                .child(segment_item_visual(
                    t,
                    p.tab,
                    app.legato_pattern_idx % LEGATO_PATTERNS.len() == idx,
                    false,
                )),
        );
    }

    let controls_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(10.0))
        .child(pattern_tabs)
        .child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    div()
                        .id("leg-listen-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.toggle_live_audio(cx)))
                        .child(secondary_btn_visual(
                            t,
                            if audio.running {
                                "🎙  Listening"
                            } else {
                                "🎙  Start Listening"
                            },
                        )),
                )
                .child(secondary_btn_visual(t, "🔊  Hear Pattern"))
                .child(secondary_btn_visual(t, "↺  Reset")),
        )
        .child(
            div()
                .pt(px(8.0))
                .border_t_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_row()
                .items_center()
                .gap(px(10.0))
                .child(
                    div()
                        .text_size(px(12.0))
                        .text_color(t.text_muted)
                        .child("Position"),
                )
                .child(
                    div()
                        .id("leg-pos-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.legato_position_fret = match this.legato_position_fret {
                                5 => 7,
                                7 => 9,
                                9 => 12,
                                _ => 5,
                            };
                            cx.notify();
                        }))
                        .child(select_box_visual(t, format!("Fret {base_fret}"))),
                ),
        );

    // 6-string TAB sheet with tech header (`⊓`, `H`/`P`), active column highlight, and `Fgr` row
    let mut tech_row = div()
        .w_full()
        .flex()
        .flex_row()
        .items_center()
        .child(div().w(px(52.0)));
    for &(_, _, _, is_pick, tech) in pat.notes {
        tech_row = tech_row.child(
            div()
                .flex_1()
                .flex()
                .justify_center()
                .font_family(MONO_FONT)
                .text_size(px(11.0))
                .text_color(if is_pick {
                    t.accent_primary
                } else {
                    t.text_muted
                })
                .child(if is_pick { "⊓" } else { tech }),
        );
    }

    let string_names = ["e", "B", "G", "D", "A", "E"];
    let mut staff_rows = div()
        .w_full()
        .flex()
        .flex_col()
        .border_l_2()
        .border_r_2()
        .border_color(t.text_secondary);
    for (s_idx, s_lbl) in string_names.iter().enumerate() {
        let mut row = div()
            .w_full()
            .h(px(24.0))
            .relative()
            .flex()
            .flex_row()
            .items_center()
            .child(
                div()
                    .w(px(52.0))
                    .flex()
                    .flex_row()
                    .items_center()
                    .justify_between()
                    .px(px(8.0))
                    .font_family(MONO_FONT)
                    .text_size(px(11.0))
                    .text_color(t.text_secondary)
                    .child(match s_idx {
                        2 => "T",
                        3 => "A",
                        4 => "B",
                        _ => "",
                    })
                    .child(*s_lbl),
            )
            .child(
                div()
                    .absolute()
                    .left(px(52.0))
                    .right(px(0.0))
                    .top(px(11.5))
                    .h(px(1.0))
                    .bg(t.fretboard_string),
            );

        for (n_idx, &(n_str, offset, _, _, _)) in pat.notes.iter().enumerate() {
            let is_active_col = n_idx == 0;
            let mut cell = div()
                .flex_1()
                .h_full()
                .flex()
                .items_center()
                .justify_center()
                .when(is_active_col, |el| el.bg(rgba(0x818c_f81c)));
            if n_str == s_idx {
                let fret_val = base_fret + offset;
                cell = cell.child(
                    div()
                        .px(px(6.0))
                        .py(px(2.0))
                        .rounded(px(4.0))
                        .bg(if is_active_col {
                            t.accent_primary
                        } else {
                            t.surface_sunken
                        })
                        .font_family(MONO_FONT)
                        .text_size(px(12.5))
                        .font_weight(FontWeight::BOLD)
                        .text_color(if is_active_col {
                            gpui::Hsla::from(rgb(0x00ff_ffff))
                        } else {
                            t.text_primary
                        })
                        .child(SharedString::from(fret_val.to_string())),
                );
            }
            row = row.child(cell);
        }
        staff_rows = staff_rows.child(row);
    }

    let mut finger_row = div()
        .w_full()
        .flex()
        .flex_row()
        .items_center()
        .pt(px(6.0))
        .child(
            div()
                .w(px(52.0))
                .px(px(8.0))
                .font_family(MONO_FONT)
                .text_size(px(10.5))
                .text_color(t.text_muted)
                .child("Fgr"),
        );
    for (n_idx, &(_, _, fgr, _, _)) in pat.notes.iter().enumerate() {
        finger_row = finger_row.child(
            div()
                .flex_1()
                .flex()
                .justify_center()
                .font_family(MONO_FONT)
                .text_size(px(11.0))
                .text_color(if n_idx == 0 {
                    t.accent_primary
                } else {
                    t.text_muted
                })
                .child(fgr),
        );
    }

    let tab_card = panel_card(t)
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
                .gap(px(10.0))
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
                                .child(pat.eyebrow),
                        )
                        .child(
                            div()
                                .text_size(px(13.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child(pat.headline),
                        ),
                )
                .child(accent_badge(t, pat.next_badge)),
        )
        .child(
            div()
                .w_full()
                .p(px(14.0))
                .rounded(px(8.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(t.border_subtle)
                .flex()
                .flex_col()
                .gap(px(6.0))
                .child(tech_row)
                .child(staff_rows)
                .child(finger_row)
                .child(
                    div()
                        .pt(px(10.0))
                        .mt(px(4.0))
                        .border_t_1()
                        .border_color(t.border_subtle)
                        .flex()
                        .flex_row()
                        .gap(px(16.0))
                        .font_family(MONO_FONT)
                        .text_size(px(10.5))
                        .text_color(t.text_muted)
                        .child("⊓  Pick once")
                        .child("⌢ H  Hammer-on")
                        .child("⌢ P  Pull-off")
                        .child("Fgr  Fretting finger (1–4)"),
                ),
        )
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child(pat.tip),
        );

    let stats_card = panel_card(t)
        .py(px(10.0))
        .flex()
        .flex_row()
        .justify_between()
        .child(stat_col(t, "REPS COMPLETED", "0", t.text_primary))
        .child(stat_col(t, "LIVE SPEED", "—", t.text_primary))
        .child(stat_col(t, "16TH-NOTE EQUIV", "—", t.text_primary))
        .child(stat_col(t, "LEGATO PURITY", "100%", t.status_success));

    div()
        .w_full()
        .flex()
        .flex_col()
        .gap(px(12.0))
        .child(controls_card)
        .child(tab_card)
        .child(stats_card)
}

/// Renders Active Session Step 5 (`Song` kind) matching `main` `14_session_step5_song.png` 1:1.
pub fn render_session_song_step(t: &ThemeTokens, metro_card: Div, target_bpm: u32) -> Div {
    let coaching_card = panel_card(t)
        .w_auto()
        .flex_1()
        .min_w_0()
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
                        .gap(px(2.0))
                        .child(
                            div()
                                .text_size(px(14.5))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child("Coaching Cues & Reference Tab"),
                        )
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.0))
                                .text_color(t.text_muted)
                                .child(SharedString::from(format!(
                                    "Metallica · Target {target_bpm} BPM"
                                ))),
                        ),
                )
                .child(secondary_btn_visual(t, "≡  Paste UG Tab")),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(8.0))
                .children([
                    "Open-A palm-muted main riff, punchy verse stops, and the ~205 BPM fast bridge sprint.",
                    "Start the main open-A riff at 110 BPM (80%) and lock the 7th/8th-fret hammer-on/pull-off accent.",
                    "Treat the fast bridge section (~205 BPM) as a separate tempo target — start it at 150 BPM.",
                ].into_iter().map(|cue| {
                    div()
                        .flex()
                        .flex_row()
                        .items_start()
                        .gap(px(8.0))
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.accent_primary)
                                .child("✓"),
                        )
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .text_size(px(12.5))
                                .text_color(t.text_secondary)
                                .child(cue),
                        )
                })),
        )
        .child(
            div()
                .w_full()
                .p(px(14.0))
                .rounded(px(8.0))
                .bg(t.surface_sunken)
                .border_1()
                .border_color(t.border_strong)
                .text_size(px(12.0))
                .text_color(t.text_muted)
                .child("No personal tab saved yet. Open Ultimate Guitar or Songsterr below, or paste your ASCII tab here for offline practice."),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .gap(px(8.0))
                .child(secondary_btn_visual(t, "↗  Ultimate Guitar"))
                .child(secondary_btn_visual(t, "↗  Songsterr")),
        );

    div()
        .w_full()
        .flex()
        .flex_row()
        .items_start()
        .gap(px(14.0))
        .child(metro_card.w_auto().flex_1().min_w_0())
        .child(coaching_card)
}

fn stat_col(t: &ThemeTokens, label: &'static str, value: &'static str, color: gpui::Hsla) -> Div {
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
                .text_size(px(13.5))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color)
                .child(value),
        )
}
