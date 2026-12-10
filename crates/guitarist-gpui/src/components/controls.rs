//! Studio Precision primitive controls: primary/secondary buttons, status pills, segmented bars,
//! toggle switches, sliders, dropdown badges, and KPI stat cards.

use gpui::{Div, FontWeight, Hsla, SharedString, div, prelude::*, px};

use crate::theme::ThemeTokens;

/// High-contrast inverted primary button (`Start Session`, `+ New Tab`, `Run`).
pub fn primary_btn_visual(t: &ThemeTokens, label: impl Into<SharedString>) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .justify_center()
        .gap(px(6.0))
        .h(px(32.0))
        .px(px(14.0))
        .rounded(px(6.0))
        .bg(t.btn_primary_bg)
        .text_color(t.btn_primary_text)
        .text_size(px(13.0))
        .font_weight(FontWeight::SEMIBOLD)
        .child(label.into())
}

/// Secondary subtle bordered button (`Edit in Builder`, `New Routine`, `Import Tab`).
pub fn secondary_btn_visual(t: &ThemeTokens, label: impl Into<SharedString>) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .justify_center()
        .gap(px(6.0))
        .h(px(32.0))
        .px(px(12.0))
        .rounded(px(6.0))
        .bg(t.surface_elevated)
        .border_1()
        .border_color(t.border_subtle)
        .text_color(t.text_primary)
        .text_size(px(12.5))
        .font_weight(FontWeight::MEDIUM)
        .child(label.into())
}

/// Compact pill badge with tinted fill and crisp border (`Today Focus`, `CAGED Shapes`, `Active Today`).
pub fn tint_badge(bg: Hsla, border: Hsla, fg: Hsla, label: impl Into<SharedString>) -> Div {
    div()
        .px(px(8.0))
        .py(px(2.5))
        .rounded(px(5.0))
        .bg(bg)
        .border_1()
        .border_color(border)
        .font_family("JetBrains Mono")
        .text_size(px(11.0))
        .font_weight(FontWeight::MEDIUM)
        .text_color(fg)
        .child(label.into())
}

/// Neutral subtle pill badge (`55 min`, `5 exercises`, `Goal 165 BPM`).
pub fn neutral_badge(t: &ThemeTokens, label: impl Into<SharedString>) -> Div {
    tint_badge(t.surface_elevated, t.border_subtle, t.text_secondary, label)
}

/// Accent indigo pill badge (`Today Focus`, `CAGED Shapes`, `Live Audio Rhythm Sync`).
pub fn accent_badge(t: &ThemeTokens, label: impl Into<SharedString>) -> Div {
    tint_badge(t.accent_soft, t.accent_primary, t.accent_primary, label)
}

/// Info cyan pill badge (`Played 0 times`, `Desktop Only`).
pub fn info_badge(t: &ThemeTokens, label: impl Into<SharedString>) -> Div {
    tint_badge(t.status_info_soft, t.status_info, t.status_info, label)
}

/// Success emerald pill badge (`Active Today`, `In Tune`).
pub fn success_badge(t: &ThemeTokens, label: impl Into<SharedString>) -> Div {
    tint_badge(
        t.status_success_soft,
        t.status_success,
        t.status_success,
        label,
    )
}

/// Danger crimson button/badge (`Delete`).
pub fn danger_btn_visual(t: &ThemeTokens, label: impl Into<SharedString>) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .justify_center()
        .gap(px(5.0))
        .h(px(32.0))
        .px(px(12.0))
        .rounded(px(6.0))
        .bg(t.status_danger_soft)
        .border_1()
        .border_color(t.status_danger)
        .text_color(t.status_danger)
        .text_size(px(12.5))
        .font_weight(FontWeight::MEDIUM)
        .child(label.into())
}

/// Segmented control pill item (`active` highlights with subtle accent/raised fill).
pub fn segment_item_visual(
    t: &ThemeTokens,
    label: impl Into<SharedString>,
    active: bool,
    inverted: bool,
) -> Div {
    let (bg, fg, border) = if active && inverted {
        (t.btn_primary_bg, t.btn_primary_text, t.btn_primary_bg)
    } else if active {
        (t.accent_soft, t.accent_primary, t.accent_primary)
    } else {
        (t.surface_elevated, t.text_secondary, t.border_subtle)
    };
    div()
        .flex()
        .items_center()
        .justify_center()
        .h(px(28.0))
        .px(px(10.0))
        .rounded(px(5.0))
        .bg(bg)
        .border_1()
        .border_color(border)
        .text_size(px(12.0))
        .font_weight(FontWeight::MEDIUM)
        .text_color(fg)
        .child(label.into())
}

/// Compact toggle switch pill matching Settings > App Updates.
pub fn toggle_switch_visual(t: &ThemeTokens, on: bool) -> Div {
    let track_bg = if on {
        t.accent_primary
    } else {
        t.border_strong
    };
    div()
        .w(px(38.0))
        .h(px(22.0))
        .rounded(px(11.0))
        .bg(track_bg)
        .p(px(2.0))
        .flex()
        .flex_row()
        .items_center()
        .when(on, Styled::justify_end)
        .child(
            div()
                .size(px(18.0))
                .rounded(px(9.0))
                .bg(gpui::rgb(0x00ff_ffff)),
        )
}

/// Horizontal range slider track with filled progress bar and tactile circular thumb.
pub fn slider_bar_visual(t: &ThemeTokens, fraction: f32) -> Div {
    let pct = fraction.clamp(0.0, 1.0);
    div().w_full().h(px(16.0)).flex().items_center().child(
        div()
            .relative()
            .w_full()
            .h(px(4.0))
            .rounded(px(2.0))
            .bg(t.border_strong)
            .child(
                div()
                    .h(px(4.0))
                    .w(gpui::relative(pct))
                    .rounded(px(2.0))
                    .bg(t.accent_primary),
            )
            .child(
                div()
                    .absolute()
                    .left(gpui::relative(pct))
                    .top(px(-5.0))
                    .ml(px(-7.0))
                    .size(px(14.0))
                    .rounded(px(7.0))
                    .bg(t.text_primary)
                    .border_2()
                    .border_color(t.surface_panel),
            ),
    )
}

/// Dropdown selector box matching Studio Precision `<select>`.
pub fn select_box_visual(t: &ThemeTokens, value: impl Into<SharedString>) -> Div {
    div()
        .flex()
        .flex_row()
        .items_center()
        .justify_between()
        .gap(px(10.0))
        .h(px(32.0))
        .px(px(10.0))
        .rounded(px(6.0))
        .bg(t.surface_elevated)
        .border_1()
        .border_color(t.border_subtle)
        .text_size(px(12.5))
        .text_color(t.text_primary)
        .child(value.into())
        .child(
            div()
                .text_size(px(11.0))
                .text_color(t.text_muted)
                .child("▾"),
        )
}

/// Studio Precision KPI metric cell used on Today and Statistics.
pub fn kpi_cell(
    t: &ThemeTokens,
    label: impl Into<SharedString>,
    value: impl Into<SharedString>,
    subtext: Option<SharedString>,
) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(px(6.0))
        .p(px(14.0))
        .child(
            div()
                .text_size(px(12.0))
                .text_color(t.text_secondary)
                .child(label.into()),
        )
        .child(
            div()
                .font_family("JetBrains Mono")
                .text_size(px(22.0))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(t.text_primary)
                .child(value.into()),
        )
        .when_some(subtext, |el, s| {
            el.child(div().text_size(px(11.0)).text_color(t.text_muted).child(s))
        })
}
