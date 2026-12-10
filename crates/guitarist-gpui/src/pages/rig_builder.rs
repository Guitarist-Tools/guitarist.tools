//! NAM `Rig Builder` page matching `rig-builder-dark.png` 1:1 with live `rig-core` integration.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::rig::PedalRail;

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    accent_badge, danger_btn_visual, neutral_badge, primary_btn_visual, secondary_btn_visual,
    segment_item_visual, select_box_visual, slider_bar_visual,
};
use crate::components::rig_hardware::{
    render_add_slot, render_amp_head, render_speaker_cab, render_stompbox,
};
use crate::theme::{MONO_FONT, ThemeTokens, eyebrow_text, page_title, panel_card};

/// Renders the NAM Rig Builder page with Saved Rig Presets bar, Signal Chain summary,
/// TOP RAIL (Amp Head + Cab IR + Post FX), and BOTTOM RAIL (Pre-Amp Pedals).
#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Rig Builder page tree"
)]
pub fn render_rig_builder_page(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let Some(rig) = app.store.active_rig() else {
        return div().child("No rig presets available");
    };
    let audio = app.audio.snapshot();
    let guitar_rigs_count = app
        .store
        .rig_presets
        .iter()
        .filter(|r| r.instrument == app.store.instrument)
        .count();

    let header = div()
        .flex()
        .flex_col()
        .gap(px(8.0))
        .child(eyebrow_text(t, "Studio · Signal Chain, Stompboxes & NAM Amp Rig"))
        .child(page_title(t, "Rig Builder"))
        .child(
            div()
                .text_size(px(13.0))
                .text_color(t.text_secondary)
                .child("Configure your iconic stompboxes, Neural Amp Modeler (NAM) captures, and Cabinet IRs. Saved rigs appear automatically everywhere you play tabs."),
        )
        .child(
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .items_center()
                .gap(px(8.0))
                .pt(px(4.0))
                .child(neutral_badge(t, "NAM Ready"))
                .child(
                    div()
                        .id("rig-audition-chord-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.audition_rig_chord(cx)))
                        .child(secondary_btn_visual(t, "♪  Audition Chord")),
                )
                .child(
                    div()
                        .id("rig-audition-riff-btn")
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.audition_rig_riff(cx)))
                        .child(primary_btn_visual(t, "▸  Audition Riff")),
                ),
        );

    // Live Play Banner matching `main`'s compact single-row Desktop live strip vs Web constrained notice
    let live_banner = if app.capabilities.is_live_rig_available {
        let latency_label = if audio.running {
            format!("{:.1} ms", audio.round_trip_ms)
        } else {
            "— ms".to_string()
        };
        panel_card(t)
            .py(px(10.0))
            .flex()
            .flex_row()
            .flex_wrap()
            .items_center()
            .gap(px(12.0))
            .child(
                div()
                    .id("rig-play-live-btn")
                    .cursor_pointer()
                    .on_click(cx.listener(|this, _, _, cx| this.toggle_live_audio(cx)))
                    .child(if audio.running {
                        primary_btn_visual(t, "■  Stop Live")
                    } else {
                        secondary_btn_visual(t, "▷  Play Live")
                    }),
            )
            .child(
                div()
                    .px(px(10.0))
                    .py(px(4.0))
                    .rounded(px(999.0))
                    .bg(t.surface_sunken)
                    .border_1()
                    .border_color(t.border_subtle)
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(6.0))
                    .child(div().size(px(6.0)).rounded(px(3.0)).bg(if audio.running {
                        t.status_success
                    } else {
                        t.text_muted
                    }))
                    .child(
                        div()
                            .font_family(MONO_FONT)
                            .text_size(px(11.0))
                            .text_color(t.text_secondary)
                            .child(SharedString::from(latency_label)),
                    ),
            )
            .child(
                div()
                    .flex_1()
                    .min_w(px(120.0))
                    .h(px(6.0))
                    .rounded(px(3.0))
                    .bg(t.surface_sunken)
                    .overflow_hidden()
                    .child(
                        div()
                            .h_full()
                            .w(gpui::relative((audio.rms * 4.0).clamp(0.02, 1.0)))
                            .bg(t.status_warning),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.0))
                    .child(
                        div()
                            .text_size(px(11.5))
                            .text_color(t.text_secondary)
                            .child("Trim"),
                    )
                    .child(div().w(px(86.0)).child(slider_bar_visual(t, 0.5)))
                    .child(
                        div()
                            .font_family(MONO_FONT)
                            .text_size(px(11.0))
                            .text_color(t.text_secondary)
                            .child("0.0 dB"),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.0))
                    .child(div().size(px(6.0)).rounded(px(3.0)).bg(t.status_success))
                    .child(
                        div()
                            .text_size(px(11.5))
                            .text_color(t.text_secondary)
                            .child("Gate"),
                    )
                    .child(div().w(px(86.0)).child(slider_bar_visual(t, 0.44)))
                    .child(
                        div()
                            .font_family(MONO_FONT)
                            .text_size(px(11.0))
                            .text_color(t.text_secondary)
                            .child("-56 dB"),
                    ),
            )
            .child(secondary_btn_visual(t, "Audio"))
    } else {
        panel_card(t).py(px(14.0)).child(
            div()
                .text_size(px(13.0))
                .text_color(t.text_secondary)
                .child("Play Live, which runs your guitar through this rig, is available in the desktop & mobile apps."),
        )
    };

    // Saved Rig Presets toolbar
    let is_factory = !rig.id.starts_with("custom-rig-") && !rig.id.starts_with("imported-rig-");
    let preset_dropdown_label = if is_factory {
        rig.name.clone()
    } else {
        format!("★ {}", rig.name)
    };
    let preset_bar = panel_card(t)
        .py(px(12.0))
        .flex()
        .flex_row()
        .items_end()
        .gap(px(12.0))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(t.text_secondary)
                        .child(SharedString::from(format!(
                            "Saved Rig Presets ({guitar_rigs_count})"
                        ))),
                )
                .child(
                    div()
                        .id("rig-cycle-preset-btn")
                        .w_full()
                        .overflow_hidden()
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| this.cycle_rig_preset(cx)))
                        .child(select_box_visual(t, preset_dropdown_label)),
                ),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .flex()
                .flex_col()
                .gap(px(4.0))
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(t.text_secondary)
                        .child("Rig Name"),
                )
                .child(
                    div()
                        .h(px(32.0))
                        .px(px(10.0))
                        .rounded(px(6.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .overflow_hidden()
                        .flex()
                        .items_center()
                        .text_size(px(12.5))
                        .text_color(t.text_primary)
                        .child(SharedString::from(rig.name.clone())),
                ),
        )
        .child(if is_factory {
            div()
                .id("rig-save-btn")
                .flex_shrink_0()
                .opacity(0.45)
                .child(secondary_btn_visual(t, "Save Rig"))
        } else {
            div()
                .id("rig-save-btn")
                .flex_shrink_0()
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.save_active_rig(cx)))
                .child(primary_btn_visual(t, "Save Rig"))
        })
        .child(
            div()
                .id("rig-save-new-btn")
                .flex_shrink_0()
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.save_rig_as_new(cx)))
                .child(secondary_btn_visual(t, "Save As New")),
        )
        .child(
            div()
                .id("rig-import-btn")
                .flex_shrink_0()
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.import_rig_from_disk(cx)))
                .child(secondary_btn_visual(t, "Import")),
        )
        .child(
            div()
                .id("rig-export-btn")
                .flex_shrink_0()
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.export_active_rig(cx)))
                .child(secondary_btn_visual(t, "Export")),
        )
        .child(if is_factory {
            div()
                .id("rig-delete-btn")
                .flex_shrink_0()
                .opacity(0.45)
                .child(danger_btn_visual(t, "Delete"))
        } else {
            div()
                .id("rig-delete-btn")
                .flex_shrink_0()
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.delete_active_rig(cx)))
                .child(danger_btn_visual(t, "Delete"))
        });

    // Signal Chain summary bar
    let chain_bar = panel_card(t)
        .py(px(10.0))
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
                        .text_size(px(12.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Signal Chain:"),
                )
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(12.0))
                        .text_color(t.text_secondary)
                        .child(SharedString::from(rig.signal_chain_summary())),
                ),
        )
        .child(
            div()
                .font_family("JetBrains Mono")
                .text_size(px(11.0))
                .text_color(t.text_muted)
                .child("Click to edit · Click stompboxes to toggle bypass"),
        );

    // TOP RAIL: Amp Head -> Speaker Cab -> Post FX
    let mut top_rail_items = div()
        .w_full()
        .min_h(px(196.0))
        .p(px(18.0))
        .rounded(px(8.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_row()
        .items_center()
        .gap(px(14.0))
        .child(
            div()
                .id("rig-amp-head-block")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.toggle_active_rig_amp(cx)))
                .child(render_amp_head(t, rig, app.rig_selected_block == 0)),
        )
        .child(
            div()
                .text_size(px(15.0))
                .text_color(t.text_muted)
                .child("→"),
        )
        .child(
            div()
                .id("rig-cab-block")
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| this.toggle_active_rig_cab(cx)))
                .child(render_speaker_cab(t, rig, app.rig_selected_block == 1)),
        );

    let pre_count = rig
        .pedals
        .iter()
        .filter(|p| p.rail == PedalRail::PreAmp)
        .count();

    for (post_idx, pedal) in rig
        .pedals
        .iter()
        .filter(|p| p.rail == PedalRail::PostFx)
        .enumerate()
    {
        let pid = pedal.id.clone();
        let block_idx = 2 + pre_count + post_idx;
        let selected = app.rig_selected_block == block_idx;
        top_rail_items = top_rail_items
            .child(
                div()
                    .text_size(px(15.0))
                    .text_color(t.text_muted)
                    .child("→"),
            )
            .child(
                div()
                    .id(SharedString::from(format!("rig-pedal-{}", pedal.id)))
                    .cursor_pointer()
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.rig_selected_block = block_idx;
                        this.toggle_rig_pedal(&pid, cx);
                    }))
                    .child(render_stompbox(t, pedal, selected)),
            );
    }
    top_rail_items = top_rail_items.child(render_add_slot(t, "Add FX"));

    // BOTTOM RAIL: Front of Amp Pre-Amp Pedals
    let mut bottom_rail_items = div()
        .w_full()
        .min_h(px(196.0))
        .p(px(18.0))
        .rounded(px(8.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_subtle)
        .flex()
        .flex_row()
        .items_center()
        .gap(px(14.0));

    for (pre_idx, pedal) in rig
        .pedals
        .iter()
        .filter(|p| p.rail == PedalRail::PreAmp)
        .enumerate()
    {
        let pid = pedal.id.clone();
        let block_idx = 2 + pre_idx;
        let selected = app.rig_selected_block == block_idx;
        bottom_rail_items = bottom_rail_items.child(
            div()
                .id(SharedString::from(format!("rig-pre-pedal-{}", pedal.id)))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.rig_selected_block = block_idx;
                    this.toggle_rig_pedal(&pid, cx);
                }))
                .child(render_stompbox(t, pedal, selected)),
        );
    }
    bottom_rail_items = bottom_rail_items.child(render_add_slot(t, "Add Pedal"));

    let rails_card = panel_card(t)
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(
            div()
                .flex()
                .flex_row()
                .justify_between()
                .font_family("JetBrains Mono")
                .text_size(px(10.5))
                .text_color(t.text_muted)
                .child("TOP RAIL · AMP HEAD, SPEAKER CABINET & FX LOOP (POST)")
                .child("AMP HEAD → SPEAKER CAB → POST FX → STEREO OUT"),
        )
        .child(top_rail_items)
        .child(
            div()
                .pt(px(6.0))
                .flex()
                .flex_row()
                .justify_between()
                .font_family("JetBrains Mono")
                .text_size(px(10.5))
                .text_color(t.text_muted)
                .child("BOTTOM RAIL · FRONT OF AMP (PRE-AMP INPUT)")
                .child("GUITAR IN → DYNAMICS / DRIVE → AMP INPUT"),
        )
        .child(bottom_rail_items);

    let inspector_card = render_block_inspector(t, app, rig, cx);

    div()
        .w_full()
        .max_w(px(1100.0))
        .mx_auto()
        .flex()
        .flex_col()
        .gap(px(14.0))
        .child(header)
        .child(live_banner)
        .child(preset_bar)
        .child(chain_bar)
        .child(rails_card)
        .child(inspector_card)
}

#[expect(
    clippy::too_many_lines,
    reason = "Declarative GPUI Contextual Block Inspector for NAM Amp, Cab IR, and Stompboxes"
)]
fn render_block_inspector(
    t: &ThemeTokens,
    app: &GuitaristGpuiApp,
    rig: &guitarist_core::rig::RigPreset,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> Div {
    let is_bass = app.store.instrument == guitarist_core::music::InstrumentKind::Bass;
    let ordered_pedals: Vec<&guitarist_core::rig::RigPedal> = rig
        .pedals
        .iter()
        .filter(|p| p.rail == PedalRail::PreAmp)
        .chain(rig.pedals.iter().filter(|p| p.rail == PedalRail::PostFx))
        .collect();

    if app.rig_selected_block == 1 {
        // Speaker Cabinet IR Inspector
        let cabs = [
            (
                "MESA",
                "4×12 RECTIFIER",
                "Tight modern low-end punch & V30 upper-mid focus",
            ),
            (
                "MARSHALL",
                "4×12 GREENBACK",
                "Classic British crunch woody midrange resonance",
            ),
            (
                "FENDER",
                "1×12 DELUXE",
                "Open-back American chime & sweet clean sparkle",
            ),
            (
                "EMINENCE",
                "2×12 OPEN-BACK",
                "Wide stereo jazz chorus dispersion & warm lows",
            ),
            (
                "AMPEG",
                "8×10 FRIDGE",
                "Iconic sealed-back rock & studio bass cabinet",
            ),
        ];
        let mut cab_list = div().w_full().flex().flex_col().gap(px(6.0));
        for (brand, model, desc) in cabs {
            let active = rig.cab_brand.eq_ignore_ascii_case(brand);
            cab_list = cab_list.child(
                div()
                    .w_full()
                    .px(px(12.0))
                    .py(px(10.0))
                    .rounded(px(7.0))
                    .bg(if active {
                        t.accent_soft
                    } else {
                        t.surface_sunken
                    })
                    .border_1()
                    .border_color(if active {
                        t.accent_primary
                    } else {
                        t.border_subtle
                    })
                    .flex()
                    .flex_col()
                    .gap(px(2.0))
                    .child(
                        div()
                            .text_size(px(13.0))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(t.text_primary)
                            .child(SharedString::from(format!("{brand} {model}"))),
                    )
                    .child(
                        div()
                            .font_family(MONO_FONT)
                            .text_size(px(11.0))
                            .text_color(t.text_muted)
                            .child(desc),
                    ),
            );
        }
        return panel_card(t)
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
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(3.0))
                            .child(
                                div()
                                    .text_size(px(15.0))
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(t.text_primary)
                                    .child(SharedString::from(format!(
                                        "{} {} — Speaker Cabinet IR",
                                        rig.cab_brand, rig.cab_model
                                    ))),
                            )
                            .child(
                                div()
                                    .text_size(px(12.0))
                                    .text_color(t.text_secondary)
                                    .child("Convolve the amp output with a 48 kHz studio cabinet impulse response (.wav)."),
                            ),
                    )
                    .child(
                        div()
                            .id("rig-insp-cab-toggle")
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| this.toggle_active_rig_cab(cx)))
                            .child(segment_item_visual(
                                t,
                                if rig.cab_enabled { "IR ON" } else { "BYPASSED" },
                                rig.cab_enabled,
                                false,
                            )),
                    ),
            )
            .child(cab_list);
    }

    if app.rig_selected_block >= 2
        && let Some(pedal) = ordered_pedals.get(app.rig_selected_block - 2)
    {
        let pid = pedal.id.clone();
        let rail_lbl = if pedal.rail == PedalRail::PreAmp {
            "Front of Amp (Pre-Amp)"
        } else {
            "FX Loop (Post-Cab)"
        };
        return panel_card(t)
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
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(3.0))
                            .child(
                                div()
                                    .text_size(px(15.0))
                                    .font_weight(FontWeight::BOLD)
                                    .text_color(t.text_primary)
                                    .child(SharedString::from(format!(
                                        "{} {} ({}) — Stompbox Inspector",
                                        pedal.kind.brand(),
                                        pedal.kind.model(),
                                        pedal.kind.code()
                                    ))),
                            )
                            .child(
                                div()
                                    .font_family(MONO_FONT)
                                    .text_size(px(11.5))
                                    .text_color(t.text_muted)
                                    .child(rail_lbl),
                            ),
                    )
                    .child(
                        div()
                            .id("rig-insp-pedal-toggle")
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.toggle_rig_pedal(&pid, cx);
                            }))
                            .child(segment_item_visual(
                                t,
                                if pedal.enabled { "ACTIVE" } else { "BYPASSED" },
                                pedal.enabled,
                                false,
                            )),
                    ),
            )
            .child(
                div()
                    .w_full()
                    .flex()
                    .flex_row()
                    .gap(px(14.0))
                    .child(insp_knob_col(t, "Drive / Depth", pedal.knob_a))
                    .child(insp_knob_col(t, "Tone / Rate", pedal.knob_b))
                    .child(insp_knob_col(t, "Level / Mix", pedal.knob_c)),
            );
    }

    // Default: Amp Head Neural Amp Modeler Inspector (matching `main` `01_rig_amp_inspector.png` 1:1!)
    let pickups = if is_bass {
        ["P-Bass", "J-Bass", "Active HB"]
    } else {
        ["Bridge HB", "Neck HB", "Single Coil"]
    };
    let captures = [
        (
            "Fender Deluxe Reverb (NAM)",
            "NAM A2 · clean · Warm American tube clean with glassy chime & dynamic breakup",
            "FENDER",
        ),
        (
            "Roland JC-120 Clean (NAM)",
            "NAM A2 · clean · Crystal-clear solid-state headroom — iconic metal clean intros",
            "ROLAND",
        ),
        (
            "Vox AC10 Crunch (NAM)",
            "NAM A2 · crunch · Chimey EL84 British breakup with rich midrange sparkle",
            "VOX",
        ),
        (
            "Dumble Overdrive Special (NAM)",
            "NAM A2 · overdrive · Thick, touch-sensitive blues & fusion lead overdrive",
            "DUMBLE",
        ),
        (
            "Marshall JCM800 (NAM)",
            "NAM A2 · crunch · Iconic 80s hard rock & heavy metal upper-mid roar",
            "MARSHALL",
        ),
        (
            "EVH 5150 III 100W (NAM)",
            "NAM A2 · high-gain · Tight modern metal saturation with articulate palm mutes",
            "EVH",
        ),
    ];
    let mut cap_list = div().w_full().flex().flex_col().gap(px(6.0));
    for (title, desc, brand) in captures {
        let active = rig.amp_brand.eq_ignore_ascii_case(brand);
        cap_list = cap_list.child(
            div()
                .w_full()
                .px(px(12.0))
                .py(px(10.0))
                .rounded(px(7.0))
                .bg(if active {
                    t.accent_soft
                } else {
                    t.surface_sunken
                })
                .border_1()
                .border_color(if active {
                    t.accent_primary
                } else {
                    t.border_subtle
                })
                .flex()
                .flex_col()
                .gap(px(2.0))
                .child(
                    div()
                        .text_size(px(13.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child(title),
                )
                .child(
                    div()
                        .font_family(MONO_FONT)
                        .text_size(px(11.0))
                        .text_color(t.text_muted)
                        .child(desc),
                ),
        );
    }

    panel_card(t)
        .flex()
        .flex_col()
        .gap(px(12.0))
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
                        .gap(px(3.0))
                        .child(
                            div()
                                .text_size(px(15.0))
                                .font_weight(FontWeight::BOLD)
                                .text_color(t.text_primary)
                                .child(SharedString::from(format!(
                                    "{} {} — Neural Amp Modeler",
                                    rig.amp_brand, rig.amp_model
                                ))),
                        )
                        .child(
                            div()
                                .text_size(px(12.0))
                                .text_color(t.text_secondary)
                                .child("Select a bundled TONE3000 .nam amp capture, import custom .nam files, and shape gain, gate, EQ, and pickup voicing."),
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
                        .children(pickups.into_iter().enumerate().map(|(i, p)| {
                            segment_item_visual(t, p, i == 0, false)
                        })),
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
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(
                            div()
                                .font_family(MONO_FONT)
                                .text_size(px(11.0))
                                .text_color(t.text_secondary)
                                .child("NEURAL AMP MODELER (NAM)"),
                        )
                        .child(accent_badge(t, "NAM Ready"))
                        .child(neutral_badge(t, "NAM A2")),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(8.0))
                        .child(secondary_btn_visual(t, "☁  TONE3000..."))
                        .child(primary_btn_visual(t, "Load Custom .nam")),
                ),
        )
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child("Real 48 kHz dry electric guitar DI multi-samples feeding NeuralAmpModelerCore & .wav speaker IRs. Import more captures from TONE3000 or ToneHunt."),
        )
        .child(cap_list)
        .child(
            div()
                .w_full()
                .pt(px(6.0))
                .flex()
                .flex_row()
                .gap(px(12.0))
                .child(insp_knob_col(t, "Input Gain", ((rig.input_gain_db + 12.0) / 24.0).clamp(0.0, 1.0)))
                .child(insp_knob_col(t, "Bass", ((rig.bass_db + 12.0) / 24.0).clamp(0.0, 1.0)))
                .child(insp_knob_col(t, "Mid", ((rig.mid_db + 12.0) / 24.0).clamp(0.0, 1.0)))
                .child(insp_knob_col(t, "Treble", ((rig.treble_db + 12.0) / 24.0).clamp(0.0, 1.0)))
                .child(insp_knob_col(t, "Output", ((rig.output_db + 12.0) / 24.0).clamp(0.0, 1.0))),
        )
}

fn insp_knob_col(t: &ThemeTokens, label: &'static str, norm: f32) -> Div {
    let pct = (norm.clamp(0.0, 1.0) * 100.0).round() as u32;
    div()
        .flex_1()
        .min_w_0()
        .flex()
        .flex_col()
        .gap(px(5.0))
        .child(
            div()
                .flex()
                .flex_row()
                .justify_between()
                .font_family(MONO_FONT)
                .text_size(px(10.5))
                .child(div().text_color(t.text_secondary).child(label))
                .child(
                    div()
                        .text_color(t.text_muted)
                        .child(SharedString::from(format!("{pct}%"))),
                ),
        )
        .child(slider_bar_visual(t, norm))
}
