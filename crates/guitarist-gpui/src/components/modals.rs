//! Global Command Palette (`⌘K`) and Keyboard Shortcuts Help (`?`) modals.

use gpui::{Context, FontWeight, SharedString, div, prelude::*, px, rgba};

use crate::app::GuitaristGpuiApp;
use crate::shell::Route;
use crate::theme::{ThemeTokens, shadow_md};

/// Renders the `⌘K` Quick Jump Command Palette overlay.
pub fn render_command_palette(
    t: &ThemeTokens,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    let mut rows = div().flex().flex_col().gap(px(2.0));
    for route in Route::ALL_PRIMARY {
        let id = SharedString::from(format!("cmd-jump-{}", route.slug()));
        rows = rows.child(
            div()
                .id(id)
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .h(px(34.0))
                .px(px(10.0))
                .rounded(px(6.0))
                .hover(|s| s.bg(t.surface_elevated))
                .cursor_pointer()
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.palette_open = false;
                    this.set_route(route, cx);
                }))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .text_size(px(13.0))
                        .text_color(t.text_primary)
                        .child(route.glyph())
                        .child(route.label()),
                )
                .child(
                    div()
                        .font_family("JetBrains Mono")
                        .text_size(px(10.5))
                        .text_color(t.text_muted)
                        .child(route.group_name()),
                ),
        );
    }

    div()
        .id("palette-backdrop")
        .absolute()
        .inset_0()
        .bg(rgba(0x0506_09bd))
        .flex()
        .items_start()
        .justify_center()
        .pt(px(96.0))
        .on_click(cx.listener(|this, _, _, cx| {
            this.palette_open = false;
            cx.notify();
        }))
        .child(
            div()
                .id("palette-dialog")
                .w(px(480.0))
                .bg(t.surface_panel)
                .border_1()
                .border_color(t.border_strong)
                .rounded(px(10.0))
                .shadow(shadow_md(t.mode))
                .p(px(14.0))
                .flex()
                .flex_col()
                .gap(px(10.0))
                .child(
                    div()
                        .flex()
                        .flex_row()
                        .items_center()
                        .justify_between()
                        .pb(px(8.0))
                        .border_b_1()
                        .border_color(t.border_subtle)
                        .child(
                            div()
                                .text_size(px(13.5))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(t.text_primary)
                                .child("Quick Jump"),
                        )
                        .child(
                            div()
                                .font_family("JetBrains Mono")
                                .text_size(px(10.5))
                                .text_color(t.text_muted)
                                .child("ESC to close"),
                        ),
                )
                .child(rows),
        )
}

/// Renders the `?` Keyboard Shortcuts Help dialog overlay.
pub fn render_shortcuts_modal(
    t: &ThemeTokens,
    cx: &Context<'_, GuitaristGpuiApp>,
) -> impl IntoElement {
    let shortcuts = [
        ("⌘K / Ctrl+K", "Open Quick Jump palette"),
        ("⌘\\ / Ctrl+\\", "Collapse or expand sidebar"),
        ("?", "Toggle keyboard shortcuts help"),
        ("Space", "Start / stop metronome or playback"),
        ("T", "Tap tempo"),
        ("← / →", "Step tab beat or exercise card"),
    ];

    let mut list = div().flex().flex_col().gap(px(8.0));
    for (keys, desc) in shortcuts {
        list = list.child(
            div()
                .flex()
                .flex_row()
                .items_center()
                .justify_between()
                .child(
                    div()
                        .text_size(px(12.5))
                        .text_color(t.text_secondary)
                        .child(desc),
                )
                .child(
                    div()
                        .px(px(7.0))
                        .py(px(2.0))
                        .rounded(px(4.0))
                        .bg(t.surface_sunken)
                        .border_1()
                        .border_color(t.border_subtle)
                        .font_family("JetBrains Mono")
                        .text_size(px(11.0))
                        .text_color(t.text_primary)
                        .child(keys),
                ),
        );
    }

    div()
        .id("shortcuts-backdrop")
        .absolute()
        .inset_0()
        .bg(rgba(0x0506_09bd))
        .flex()
        .items_center()
        .justify_center()
        .on_click(cx.listener(|this, _, _, cx| {
            this.shortcuts_open = false;
            cx.notify();
        }))
        .child(
            div()
                .w(px(440.0))
                .bg(t.surface_panel)
                .border_1()
                .border_color(t.border_strong)
                .rounded(px(10.0))
                .shadow(shadow_md(t.mode))
                .p(px(18.0))
                .flex()
                .flex_col()
                .gap(px(14.0))
                .child(
                    div()
                        .text_size(px(15.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(t.text_primary)
                        .child("Keyboard Shortcuts"),
                )
                .child(list),
        )
}
