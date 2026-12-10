//! Vector hardware enclosures for NAM Rig Builder (EVH 5150 III Amp Head, Mesa 4×12 Cab,
//! Fender '63 Reverb, Ibanez TS808 Tube Screamer, and modular stompboxes) matching `rig-builder-dark.png`.

use gpui::{Div, FontWeight, SharedString, div, prelude::*, px, rgb, rgba};
use guitarist_core::rig::{PedalKind, RigPedal, RigPreset};

use crate::theme::{ThemeTokens, shadow_md};

/// Renders the iconic EVH / Marshall / Fender / Ampeg tube amp head enclosure.
pub fn render_amp_head(t: &ThemeTokens, rig: &RigPreset, selected: bool) -> Div {
    let border_color = if selected {
        t.accent_primary
    } else {
        t.border_strong
    };

    let mut knobs = div().flex().flex_row().items_center().gap(px(10.0));
    for _ in 0..5 {
        knobs = knobs.child(
            div()
                .size(px(14.0))
                .rounded(px(7.0))
                .bg(rgb(0x0018_181d))
                .border_2()
                .border_color(rgb(0x00e4_e4e7))
                .flex()
                .items_center()
                .justify_center()
                .child(div().w(px(2.0)).h(px(6.0)).bg(rgb(0x00e4_e4e7))),
        );
    }

    let power_led_color = if rig.nam_enabled {
        rgb(0x00ef_4444)
    } else {
        rgb(0x003f_3f46)
    };

    div()
        .w(px(248.0))
        .h(px(156.0))
        .rounded(px(12.0))
        .bg(rgb(0x0010_1116))
        .border(px(if selected { 2.5 } else { 1.5 }))
        .border_color(border_color)
        .shadow(shadow_md(t.mode))
        .p(px(10.0))
        .flex()
        .flex_col()
        .justify_between()
        .child(
            // Perforated speaker grille + chrome EVH/Amp logo plaque
            div()
                .w_full()
                .h(px(86.0))
                .rounded(px(6.0))
                .bg(rgb(0x000a_0b0f))
                .border_1()
                .border_color(rgba(0xffff_ff18))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap(px(4.0))
                .child(
                    div()
                        .text_size(px(19.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(rgb(0x00f4_f4f5))
                        .child(SharedString::from(rig.amp_brand.clone())),
                )
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(10.0))
                        .text_color(rgb(0x00a1_a1aa))
                        .child(SharedString::from(rig.amp_model.clone())),
                ),
        )
        .child(
            // Brushed dark aluminum control faceplate with jack, 5 knobs, power jewel, ON badge
            div()
                .w_full()
                .h(px(38.0))
                .rounded(px(5.0))
                .bg(rgb(0x000d_0d11))
                .border_1()
                .border_color(rgba(0xffff_ff14))
                .px(px(10.0))
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .size(px(10.0))
                        .rounded(px(5.0))
                        .border_2()
                        .border_color(rgb(0x00a1_a1aa)),
                )
                .child(knobs)
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(div().size(px(8.0)).rounded(px(4.0)).bg(power_led_color))
                        .child(
                            div()
                                .px(px(7.0))
                                .py(px(2.0))
                                .rounded(px(4.0))
                                .bg(rgb(0x001c_1c22))
                                .border_1()
                                .border_color(rgba(0xffff_ff22))
                                .font_family("JetBrains Mono")
                                .text_size(px(9.5))
                                .text_color(rgb(0x00f4_f4f5))
                                .child(if rig.nam_enabled { "ON" } else { "OFF" }),
                        ),
                ),
        )
}

/// Renders the Mesa / Marshall / Ampeg 4×12 speaker cabinet enclosure.
pub fn render_speaker_cab(t: &ThemeTokens, rig: &RigPreset, selected: bool) -> Div {
    let border_color = if selected {
        t.accent_primary
    } else {
        t.border_strong
    };

    let speaker_cone = || {
        div()
            .size(px(46.0))
            .rounded(px(23.0))
            .bg(rgb(0x0013_1318))
            .border_1()
            .border_color(rgba(0xffff_ff12))
            .flex()
            .items_center()
            .justify_center()
            .child(
                div()
                    .size(px(18.0))
                    .rounded(px(9.0))
                    .bg(rgb(0x000b_0b0e))
                    .border_1()
                    .border_color(rgba(0xffff_ff0c)),
            )
    };

    div()
        .w(px(164.0))
        .h(px(156.0))
        .rounded(px(10.0))
        .bg(rgb(0x0012_1216))
        .border(px(if selected { 2.0 } else { 1.5 }))
        .border_color(border_color)
        .shadow(shadow_md(t.mode))
        .p(px(10.0))
        .flex()
        .flex_col()
        .justify_between()
        .child(
            div()
                .relative()
                .w_full()
                .h(px(104.0))
                .rounded(px(6.0))
                .bg(rgb(0x000b_0b0e))
                .border_1()
                .border_color(rgba(0xffff_ff14))
                .p(px(4.0))
                .flex()
                .flex_col()
                .items_center()
                .justify_center()
                .gap(px(4.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(12.0))
                        .child(speaker_cone())
                        .child(speaker_cone()),
                )
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .gap(px(12.0))
                        .child(speaker_cone())
                        .child(speaker_cone()),
                )
                .child(
                    div()
                        .absolute()
                        .px(px(10.0))
                        .py(px(2.5))
                        .rounded(px(3.0))
                        .bg(rgb(0x000d_0d11))
                        .border_1()
                        .border_color(rgba(0xffff_ff29))
                        .font_family("JetBrains Mono")
                        .text_size(px(10.0))
                        .font_weight(FontWeight::BOLD)
                        .text_color(rgb(0x00f4_f4f5))
                        .child(SharedString::from(rig.cab_brand.clone())),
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
                        .font_family("JetBrains Mono")
                        .text_size(px(8.5))
                        .text_color(rgb(0x008c_8c9c))
                        .child(SharedString::from(rig.cab_model.clone())),
                )
                .child(
                    div()
                        .px(px(6.0))
                        .py(px(2.0))
                        .rounded(px(4.0))
                        .bg(rgb(0x001c_1c22))
                        .border_1()
                        .border_color(rgba(0xffff_ff22))
                        .font_family("JetBrains Mono")
                        .text_size(px(8.5))
                        .text_color(rgb(0x00f4_f4f5))
                        .child(if rig.cab_enabled { "IR ON" } else { "OFF" }),
                ),
        )
}

/// Renders a stompbox pedal enclosure (TS808 emerald, '63 Reverb brown tolex, etc.).
pub fn render_stompbox(t: &ThemeTokens, pedal: &RigPedal, selected: bool) -> Div {
    let body_color = rgb(pedal.kind.color_hex());
    let led_color = if pedal.enabled {
        rgb(0x00ef_4444)
    } else {
        rgb(0x003f_3f46)
    };
    let is_light_ink = !matches!(pedal.kind, PedalKind::SpringReverb);
    let label_color = if is_light_ink {
        rgb(0x00f4_f4f5)
    } else {
        rgb(0x00e6_d3b8)
    };

    let knob = || {
        div()
            .size(px(22.0))
            .rounded(px(11.0))
            .bg(rgb(0x0013_1317))
            .border_2()
            .border_color(rgba(0xffff_ff36))
            .flex()
            .items_start()
            .justify_center()
            .pt(px(2.0))
            .child(div().w(px(2.0)).h(px(6.0)).bg(rgb(0x00f4_f4f5)))
    };

    div()
        .w(px(116.0))
        .h(px(178.0))
        .rounded(px(10.0))
        .bg(body_color)
        .border(px(if selected { 2.5 } else { 1.5 }))
        .border_color(if selected {
            t.accent_primary
        } else {
            rgba(0xffff_ff28).into()
        })
        .shadow(shadow_md(t.mode))
        .p(px(9.0))
        .flex()
        .flex_col()
        .justify_between()
        .items_center()
        .child(
            // LED + 3-knob triangle
            div()
                .w_full()
                .flex()
                .flex_col()
                .items_center()
                .gap(px(5.0))
                .child(div().size(px(6.0)).rounded(px(3.0)).bg(led_color))
                .child(
                    div()
                        .w_full()
                        .flex()
                        .flex_row()
                        .justify_between()
                        .px(px(6.0))
                        .child(knob())
                        .child(knob()),
                )
                .child(knob()),
        )
        .child(
            // Brand + Model typography
            div()
                .flex()
                .flex_col()
                .items_center()
                .gap(px(1.0))
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(8.0))
                        .text_color(rgba(0xffff_ffb0))
                        .child(pedal.kind.brand()),
                )
                .child(
                    div()
                        .text_size(px(10.5))
                        .font_weight(FontWeight::BOLD)
                        .text_color(label_color)
                        .child(pedal.kind.model()),
                )
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(8.0))
                        .text_color(rgba(0xffff_ff90))
                        .child(pedal.kind.code()),
                ),
        )
        .child(
            // Rubber footswitch pad
            div()
                .w_full()
                .h(px(34.0))
                .rounded(px(5.0))
                .bg(rgba(0x0909_0b99))
                .border_1()
                .border_color(rgba(0xffff_ff1a))
                .flex()
                .items_center()
                .justify_center()
                .font_family("JetBrains Mono")
                .text_size(px(8.5))
                .text_color(if pedal.enabled {
                    rgb(0x0034_d399)
                } else {
                    rgb(0x00a1_a1aa)
                })
                .child(if pedal.enabled { "ACTIVE" } else { "BYPASS" }),
        )
}

/// Dashed `+ Add FX` / `+ Add Pedal` slot matching `rig-builder-dark.png`.
pub fn render_add_slot(t: &ThemeTokens, label: &'static str) -> Div {
    div()
        .w(px(106.0))
        .h(px(156.0))
        .rounded(px(10.0))
        .bg(t.surface_sunken)
        .border_1()
        .border_color(t.border_strong)
        .flex()
        .flex_col()
        .items_center()
        .justify_center()
        .gap(px(6.0))
        .child(
            div()
                .size(px(22.0))
                .rounded(px(11.0))
                .border_1()
                .border_color(t.text_muted)
                .flex()
                .items_center()
                .justify_center()
                .text_size(px(13.0))
                .text_color(t.text_secondary)
                .child("+"),
        )
        .child(
            div()
                .text_size(px(11.5))
                .text_color(t.text_secondary)
                .child(label),
        )
}
