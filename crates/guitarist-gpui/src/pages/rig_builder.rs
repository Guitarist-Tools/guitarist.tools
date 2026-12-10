//! NAM `Rig Builder` page matching `rig-builder-dark.png` 1:1 with live `rig-core` integration.

use gpui::{Context, Div, FontWeight, SharedString, div, prelude::*, px};
use guitarist_core::rig::PedalRail;

use crate::app::GuitaristGpuiApp;
use crate::components::controls::{
    danger_btn_visual, neutral_badge, primary_btn_visual, secondary_btn_visual, select_box_visual,
};
use crate::components::rig_hardware::{
    render_add_slot, render_amp_head, render_speaker_cab, render_stompbox,
};
use crate::theme::{ThemeTokens, eyebrow_text, page_title, panel_card};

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
                            .font_family(crate::theme::MONO_FONT)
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
                    .child(
                        div()
                            .w(px(86.0))
                            .child(crate::components::controls::slider_bar_visual(t, 0.5)),
                    )
                    .child(
                        div()
                            .font_family(crate::theme::MONO_FONT)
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
                    .child(
                        div()
                            .w(px(86.0))
                            .child(crate::components::controls::slider_bar_visual(t, 0.44)),
                    )
                    .child(
                        div()
                            .font_family(crate::theme::MONO_FONT)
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
}
